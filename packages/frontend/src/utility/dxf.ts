/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// DXF（テキスト形式）の読み取り（Mech-Misskey で追加。mech.16）。要素を、線分・楕円弧・塗り・文字・ブロックの参照にして持つ。
// グループコードは Autodesk, DXF Reference (AutoCAD 2018) による。ブロックを広げるのは dxf-geom.ts

import { DXF_MTEXT_MAX_LINES, mtextLines, plainText, wrapText } from '@/utility/dxf-text.js';
import type { Affine, Stepper } from '@/utility/drawing-file.js';
import { DrawingTimeoutError, IDENTITY } from '@/utility/drawing-file.js';

/** 要素の数の上限（頂点は数えない） */
export const DXF_MAX_ENTITIES = 50000;
/** 座標の大きさの上限。これを超える数は壊れたファイルとみなす */
export const DXF_MAX_COORD = 1e12;
/** スプラインの次数の上限 */
export const DXF_MAX_DEGREE = 10;
/** スプラインの、節点の間 1 つを何本の線分にするか */
export const DXF_SPLINE_STEPS = 16;
/** 描く線分・弧・塗り・文字の合計の上限（ブロックと行・列の配列を広げたあと） */
export const DXF_MAX_ITEMS = 200000;
/** 広げる前の線分・弧などの合計の上限。使われていないブロックの分も数える */
export const DXF_MAX_RAW_ITEMS = 1000000;
/** レイヤーの数の上限 */
export const DXF_MAX_LAYERS = 5000;
/** レイヤーとブロックの名前の字数の上限（DXF の決まりの値）。超えた分は切る */
const MAX_NAME_LENGTH = 255;
/** 何文字読むごとに、時計を見に戻るか */
const READ_CHUNK = 65536;
/** これより小さい角の差 [rad] は、1 周した円弧の終わりの角の丸めとみなす */
const FULL_TURN_TOLERANCE = 1e-4;

export type DxfErrorCode = 'syntax' | 'coord' | 'entities' | 'inserts' | 'items' | 'layers' | 'groups' | 'depth' | 'degree' | 'empty';

export class DxfError extends Error {
	constructor(public code: DxfErrorCode, public line: number | null = null) {
		super(`DXF ${code}${line != null ? ` at line ${line}` : ''}`);
	}
}

/** 文字 1 行。ex は文字の向き、ey は上向きで、どちらも長さが文字の高さ（大文字の高さ） */
export type DxfText = {
	text: string;
	x: number;
	y: number;
	ex: [number, number];
	ey: [number, number];
	align: 'left' | 'center' | 'right';
	/** 幅を合わせるとき、行の幅を ex の何倍にするか */
	fit: number | null;
};

type Style = {
	/** レイヤーの名前 */
	layer: string;
	/** 色番号。0: ブロックに従う、256: レイヤーに従う */
	color: number;
	/** 24 ビットの色。無ければ null */
	rgb: number | null;
};

export type DxfShape = Style & {
	kind: 'shape';
	/** 線分。x0, y0, x1, y1 の並び */
	lines: number[];
	/** 楕円弧。c + u cos t + v sin t の cx, cy, ux, uy, vx, vy, t0, t1 の並び */
	arcs: number[];
	/** 塗りつぶした四角形。4 点の並び */
	fills: number[];
	texts: DxfText[];
};

export type DxfInsert = Style & {
	kind: 'insert';
	name: string;
	/** 行・列とも 0 番目の配置 */
	m: Affine;
	cols: number;
	rows: number;
	/** 列の間と行の間のずれ */
	col: [number, number];
	row: [number, number];
};

export type DxfEntity = DxfShape | DxfInsert;

/** モデル空間か、ブロック 1 つ分の要素 */
export type DxfContainer = {
	base: [number, number];
	entities: DxfEntity[];
	/** 描かない種類ごとの数 */
	undrawn: Map<string, number>;
	/** 絵のブロックが無い寸法の数 */
	bareDimensions: number;
	/** 中身が足りないなどで読めない要素の数 */
	broken: number;
};

export type DxfLayer = { name: string; color: number; rgb: number | null; off: boolean; frozen: boolean };

export type DxfModel = {
	/** $INSUNITS の番号。書かれていなければ null */
	units: number | null;
	layers: Map<string, DxfLayer>;
	blocks: Map<string, DxfContainer>;
	model: DxfContainer;
	entityCount: number;
	/** EOF まで届いていない */
	incomplete: boolean;
};

function nameOf(s: string): string {
	return s.trim().slice(0, MAX_NAME_LENGTH);
}

export function layerKey(name: string): string {
	return name.trim().toLowerCase();
}

function newContainer(): DxfContainer {
	return { base: [0, 0], entities: [], undrawn: new Map(), bareDimensions: 0, broken: 0 };
}

/** コードと値の組を 1 つずつ読む */
class Pairs {
	private pos = 0;
	private lineNo = 0;
	public code = 0;
	public value = '';
	/** いまの組のコードの行番号 */
	public line = 0;

	constructor(private text: string) {}

	private readLine(): string | null {
		if (this.pos >= this.text.length) return null;
		let end = this.text.indexOf('\n', this.pos);
		if (end < 0) end = this.text.length;
		const s = this.text.slice(this.pos, end > this.pos && this.text.charCodeAt(end - 1) === 13 ? end - 1 : end);
		this.pos = end + 1;
		this.lineNo++;
		return s;
	}

	/** 次の組へ。終わりなら false */
	public next(): boolean {
		for (;;) {
			const c = this.readLine();
			if (c == null) return false;
			this.line = this.lineNo;
			const t = c.trim();
			if (!/^-?\d{1,4}$/.test(t)) {
				// 終わりの空行だけは許す
				if (t === '' && this.text.slice(this.pos, this.pos + 1000).trim() === '') return false;
				throw new DxfError('syntax', this.line);
			}
			const v = this.readLine();
			if (v == null) return false;
			this.code = Number(t);
			this.value = v;
			// 999 は注釈
			if (this.code !== 999) return true;
		}
	}

	/** 読んだ文字の数 */
	public get read(): number {
		return this.pos;
	}

	public get ratio(): number {
		return Math.min(1, this.pos / Math.max(1, this.text.length));
	}
}

/** 要素 1 つ分の組 */
class Groups {
	public codes: number[] = [];
	public values: string[] = [];
	public lines: number[] = [];
	/** 101 から後ろは、埋め込まれた別のオブジェクトで、同じ番号のコードが重なるので読まない */
	public closed = false;

	constructor(public type: string, public line: number) {}

	public add(p: Pairs): void {
		this.codes.push(p.code);
		this.values.push(p.value);
		this.lines.push(p.line);
	}

	/** i 番目の値を有限の数として読む */
	public numAt(i: number): number {
		const s = this.values[i].trim();
		const v = s === '' ? NaN : Number(s);
		if (!Number.isFinite(v) || Math.abs(v) > DXF_MAX_COORD) throw new DxfError('coord', this.lines[i] + 1);
		return v;
	}

	public num(code: number, fallback: number): number {
		const i = this.codes.indexOf(code);
		return i < 0 ? fallback : this.numAt(i);
	}

	public has(code: number): boolean {
		return this.codes.includes(code);
	}

	public str(code: number): string | null {
		const i = this.codes.indexOf(code);
		return i < 0 ? null : this.values[i];
	}

	/** 色番号などの整数。読めなければ fallback */
	public int(code: number, fallback: number): number {
		const v = Number(this.str(code)?.trim() || NaN);
		return Number.isInteger(v) ? v : fallback;
	}
}

type Vec = [number, number, number];

function cross(a: Vec, b: Vec): Vec {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(a: Vec): Vec | null {
	const l = Math.hypot(...a);
	return l > 0 && Number.isFinite(l) ? [a[0] / l, a[1] / l, a[2] / l] : null;
}

function normalOf(g: Groups): Vec {
	return unit([g.num(210, 0), g.num(220, 0), g.num(230, 1)]) ?? [0, 0, 1];
}

/**
 * 要素の座標（OCS）から、上から見た平面への変換。押し出しの向きから軸を決める（DXF の arbitrary axis algorithm）。
 * z は、要素の高さ
 */
export function ocsToPlane(n: Vec, z: number): Affine {
	if (n[0] === 0 && n[1] === 0 && n[2] > 0) return IDENTITY;
	const ax = unit(Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64 ? cross([0, 1, 0], n) : cross([0, 0, 1], n));
	if (ax == null) return IDENTITY;
	const ay = cross(n, ax);
	return [ax[0], ax[1], ay[0], ay[1], n[0] * z, n[1] * z];
}

function apply(m: Affine, x: number, y: number): [number, number] {
	return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function applyVec(m: Affine, x: number, y: number): [number, number] {
	return [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
}

/** 頂点の多い折れ線で何度も通るので、途中の配列を作らない */
function pushArc(out: number[], m: Affine, cx: number, cy: number, ux: number, uy: number, vx: number, vy: number, t0: number, t1: number): void {
	out.push(
		m[0] * cx + m[2] * cy + m[4], m[1] * cx + m[3] * cy + m[5],
		m[0] * ux + m[2] * uy, m[1] * ux + m[3] * uy,
		m[0] * vx + m[2] * vy, m[1] * vx + m[3] * vy,
		t0, t1,
	);
}

/**
 * ふくらみ b（円弧の角の 1/4 の正接。正なら左回り）の付いた 2 点の間を、円弧か線分にして足す
 */
export function pushBulge(shape: Pick<DxfShape, 'lines' | 'arcs'>, m: Affine, x0: number, y0: number, x1: number, y1: number, b: number): void {
	const dx = x1 - x0;
	const dy = y1 - y0;
	if (Math.abs(b) < 1e-9 || (dx === 0 && dy === 0)) {
		shape.lines.push(m[0] * x0 + m[2] * y0 + m[4], m[1] * x0 + m[3] * y0 + m[5], m[0] * x1 + m[2] * y1 + m[4], m[1] * x1 + m[3] * y1 + m[5]);
		return;
	}
	const k = (1 - b * b) / (4 * b);
	const cx = (x0 + x1) / 2 - dy * k;
	const cy = (y0 + y1) / 2 + dx * k;
	const ux = x0 - cx;
	const uy = y0 - cy;
	const s = Math.sign(b);
	pushArc(shape.arcs, m, cx, cy, ux, uy, -uy * s, ux * s, 0, 4 * Math.atan(Math.abs(b)));
}

/**
 * 円弧の角の差（終わり − 始まり）[rad] を 0 より大きく 2π 以下にする。1 周をわずかに超える差も 1 周とみなす。
 * 負の差（359.995° → 0° など）は、わずかでもそのままの短い弧
 */
export function arcSpan(diff: number): number {
	const full = Math.PI * 2;
	const span = ((diff % full) + full) % full;
	return span <= 1e-12 || (span < FULL_TURN_TOLERANCE && diff > Math.PI) ? full : span;
}

type Vertex = { x: number; y: number; b: number };

/** 頂点をいくつ処理するごとに、時計を見に戻るか */
const VERTEX_CHUNK = 10000;

function* pushPolyline(shape: DxfShape, m: Affine, vs: Vertex[], closed: boolean): Generator<void, void> {
	if (vs.length > DXF_MAX_ITEMS + 1) throw new DxfError('items');
	for (let i = 0; i + 1 < vs.length; i++) {
		if (i % VERTEX_CHUNK === VERTEX_CHUNK - 1) yield;
		pushBulge(shape, m, vs[i].x, vs[i].y, vs[i + 1].x, vs[i + 1].y, vs[i].b);
	}
	const last = vs[vs.length - 1];
	if (closed && vs.length > 1) pushBulge(shape, m, last.x, last.y, vs[0].x, vs[0].y, last.b);
}

/**
 * スプラインを折れ線の点（x, y の並び）にする。有理 B スプラインを de Boor の方法で計算する。
 * 節点の数や並びが合わなければ null
 */
export function splinePoints(degree: number, knots: number[], ctrl: number[], weights: number[]): number[] | null {
	const n = ctrl.length / 2;
	if (!Number.isInteger(degree) || degree < 1 || n < degree + 1 || knots.length !== n + degree + 1) return null;
	if (weights.length !== 0 && (weights.length !== n || weights.some(w => !(w > 0)))) return null;
	for (let i = 1; i < knots.length; i++) if (knots[i] < knots[i - 1]) return null;
	const out: number[] = [];
	const px = new Float64Array(degree + 1);
	const py = new Float64Array(degree + 1);
	const pw = new Float64Array(degree + 1);
	const steps = degree === 1 ? 1 : DXF_SPLINE_STEPS;
	const at = (span: number, t: number) => {
		for (let j = 0; j <= degree; j++) {
			const i = span - degree + j;
			const w = weights.length === 0 ? 1 : weights[i];
			px[j] = ctrl[i * 2] * w;
			py[j] = ctrl[i * 2 + 1] * w;
			pw[j] = w;
		}
		for (let r = 1; r <= degree; r++) {
			for (let j = degree; j >= r; j--) {
				const i = span - degree + j;
				const d = knots[i + degree - r + 1] - knots[i];
				const a = d > 0 ? (t - knots[i]) / d : 0;
				px[j] = (1 - a) * px[j - 1] + a * px[j];
				py[j] = (1 - a) * py[j - 1] + a * py[j];
				pw[j] = (1 - a) * pw[j - 1] + a * pw[j];
			}
		}
		out.push(px[degree] / pw[degree], py[degree] / pw[degree]);
	};
	for (let span = degree; span < n; span++) {
		const a = knots[span];
		const b = knots[span + 1];
		if (!(b > a)) continue;
		if (out.length === 0) at(span, a);
		for (let i = 1; i <= steps; i++) at(span, a + (b - a) * (i / steps));
	}
	return out.length >= 4 ? out : null;
}

/** 絵を持たないのが普通で、数えない種類 */
const SILENT = new Set(['VIEWPORT', 'ATTDEF', 'SEQEND', 'VERTEX', 'ENDBLK']);

type OpenPolyline = { g: Groups; vs: Vertex[]; drawable: boolean; space: DxfContainer | null };

class Builder {
	private poly: OpenPolyline | null = null;
	private rawItems = 0;

	private push(space: DxfContainer, e: DxfEntity): void {
		if (e.kind === 'shape') this.rawItems += e.lines.length / 4 + e.arcs.length / 8 + e.fills.length / 8 + e.texts.length;
		if (this.rawItems > DXF_MAX_RAW_ITEMS) throw new DxfError('items');
		space.entities.push(e);
	}

	/** 要素 1 つを読んで space に足す。space が null なら捨てる（紙の空間） */
	public* add(g: Groups, space: DxfContainer | null): Generator<void, void> {
		if (g.type === 'VERTEX') {
			if (this.poly?.drawable) {
				// 16 はスプラインの枠の点
				if ((g.int(70, 0) & 16) === 0) this.poly.vs.push({ x: g.num(10, 0), y: g.num(20, 0), b: g.num(42, 0) });
			}
			return;
		}
		yield* this.flush();
		if (space == null || g.int(67, 0) === 1 || g.int(60, 0) === 1) {
			if (g.type === 'POLYLINE') this.poly = { g, vs: [], drawable: false, space: null };
			return;
		}
		if (g.type === 'POLYLINE') {
			// 16 は格子の面、64 は多面体
			const mesh = (g.int(70, 0) & (16 | 64)) !== 0;
			this.poly = { g, vs: [], drawable: !mesh, space };
			if (mesh) this.count(space, 'POLYLINE');
			return;
		}
		const e = yield* this.build(g, space);
		if (e != null) this.push(space, e);
	}

	/** 開いている POLYLINE を閉じる */
	public* flush(): Generator<void, void> {
		const p = this.poly;
		this.poly = null;
		if (p == null || p.space == null || !p.drawable) return;
		if (p.vs.length < 2) {
			p.space.broken++;
			return;
		}
		const shape = this.shape(p.g);
		// 8 は 3 次元の折れ線で、頂点は図面の座標（WCS）
		const flags = p.g.int(70, 0);
		const m = (flags & 8) !== 0 ? IDENTITY : ocsToPlane(normalOf(p.g), p.g.num(30, 0));
		yield* pushPolyline(shape, m, p.vs, (flags & 1) !== 0);
		this.push(p.space, shape);
	}

	private count(space: DxfContainer, type: string): void {
		const key = /^[A-Z0-9_]{1,32}$/.test(type) ? type : '?';
		space.undrawn.set(key, (space.undrawn.get(key) ?? 0) + 1);
	}

	private style(g: Groups): Style {
		const rgb = g.int(420, -1);
		return {
			layer: nameOf(g.str(8) ?? '0'),
			color: Math.abs(g.int(62, 256)),
			rgb: rgb >= 0 && rgb <= 0xffffff ? rgb : null,
		};
	}

	private shape(g: Groups): DxfShape {
		return { kind: 'shape', ...this.style(g), lines: [], arcs: [], fills: [], texts: [] };
	}

	private* build(g: Groups, space: DxfContainer): Generator<void, DxfEntity | null> {
		const s = this.shape(g);
		switch (g.type) {
			case 'LINE': {
				if (!g.has(10) || !g.has(11)) break;
				s.lines.push(g.num(10, 0), g.num(20, 0), g.num(11, 0), g.num(21, 0));
				return s;
			}
			case 'LWPOLYLINE': {
				const vs: Vertex[] = [];
				for (let i = 0; i < g.codes.length; i++) {
					if (i % VERTEX_CHUNK === VERTEX_CHUNK - 1) yield;
					if (g.codes[i] === 10) vs.push({ x: g.numAt(i), y: 0, b: 0 });
					else if (vs.length > 0 && g.codes[i] === 20) vs[vs.length - 1].y = g.numAt(i);
					else if (vs.length > 0 && g.codes[i] === 42) vs[vs.length - 1].b = g.numAt(i);
				}
				if (vs.length < 2) break;
				yield* pushPolyline(s, ocsToPlane(normalOf(g), g.num(38, 0)), vs, (g.int(70, 0) & 1) !== 0);
				return s;
			}
			case 'CIRCLE':
			case 'ARC': {
				const r = g.num(40, NaN);
				if (!(r >= 0) || !g.has(10)) break;
				let t0 = 0;
				let t1 = Math.PI * 2;
				if (g.type === 'ARC') {
					const a = g.num(50, 0);
					t0 = (a % 360) * Math.PI / 180;
					t1 = t0 + arcSpan((g.num(51, 360) - a) * Math.PI / 180);
				}
				pushArc(s.arcs, ocsToPlane(normalOf(g), g.num(30, 0)), g.num(10, 0), g.num(20, 0), r, 0, 0, r, t0, t1);
				return s;
			}
			case 'ELLIPSE': {
				if (!g.has(10) || !g.has(11)) break;
				const major: Vec = [g.num(11, 0), g.num(21, 0), g.num(31, 0)];
				const ratio = g.num(40, 1);
				const minor = cross(normalOf(g), major);
				const t0 = g.num(41, 0);
				s.arcs.push(g.num(10, 0), g.num(20, 0), major[0], major[1], minor[0] * ratio, minor[1] * ratio, t0, t0 + arcSpan(g.num(42, Math.PI * 2) - t0));
				return s;
			}
			case 'SPLINE': {
				const degree = g.num(71, 3);
				if (degree > DXF_MAX_DEGREE) throw new DxfError('degree', g.line);
				const ctrl: number[] = [];
				const knots: number[] = [];
				const weights: number[] = [];
				let fit = false;
				for (let i = 0; i < g.codes.length; i++) {
					switch (g.codes[i]) {
						case 10: ctrl.push(g.numAt(i), 0); break;
						case 20: if (ctrl.length > 0) ctrl[ctrl.length - 1] = g.numAt(i); break;
						case 40: knots.push(g.numAt(i)); break;
						case 41: weights.push(g.numAt(i)); break;
						case 11: fit = true; break;
					}
				}
				// 通過点だけのものは、曲線の決め方がソフトによって違うので描かない
				if (ctrl.length === 0 && fit) {
					this.count(space, 'SPLINE');
					return null;
				}
				if (ctrl.length / 2 * DXF_SPLINE_STEPS > DXF_MAX_ITEMS + DXF_MAX_DEGREE * DXF_SPLINE_STEPS) throw new DxfError('items');
				const pts = splinePoints(degree, knots, ctrl, weights);
				if (pts == null) break;
				for (let i = 0; i + 3 < pts.length; i += 2) s.lines.push(pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
				return s;
			}
			case 'SOLID':
			case 'TRACE': {
				// 寸法の矢じりに使われる。3 点目と 4 点目は、たすきの順で書かれている
				if (!g.has(10) || !g.has(11) || !g.has(12)) break;
				const m = ocsToPlane(normalOf(g), g.num(30, 0));
				const p3 = apply(m, g.num(12, 0), g.num(22, 0));
				const p4 = g.has(13) ? apply(m, g.num(13, 0), g.num(23, 0)) : p3;
				s.fills.push(...apply(m, g.num(10, 0), g.num(20, 0)), ...apply(m, g.num(11, 0), g.num(21, 0)), ...p4, ...p3);
				return s;
			}
			case 'ATTRIB':
			case 'TEXT': {
				if (g.type === 'ATTRIB' && (g.int(70, 0) & 1) !== 0) return null;
				return this.text(g, s) ? s : null;
			}
			case 'MTEXT': return this.mtext(g, s) ? s : null;
			case 'INSERT': {
				const name = g.str(2);
				if (name == null) break;
				const a = g.num(50, 0) * Math.PI / 180;
				const c = Math.cos(a);
				const n = Math.sin(a);
				const sx = g.num(41, 1);
				const sy = g.num(42, 1);
				const o = ocsToPlane(normalOf(g), g.num(30, 0));
				const [ex, ey] = apply(o, g.num(10, 0), g.num(20, 0));
				const dc = g.num(44, 0);
				const dr = g.num(45, 0);
				return {
					kind: 'insert', layer: s.layer, color: s.color, rgb: s.rgb,
					name: nameOf(name),
					m: [...applyVec(o, c * sx, n * sx), ...applyVec(o, -n * sy, c * sy), ex, ey],
					cols: Math.max(1, g.int(70, 1)),
					rows: Math.max(1, g.int(71, 1)),
					// 間隔は、回転するが縮尺は掛からない
					col: applyVec(o, c * dc, n * dc),
					row: applyVec(o, -n * dr, c * dr),
				};
			}
			case 'DIMENSION': {
				const name = nameOf(g.str(2) ?? '');
				if (name === '') {
					space.bareDimensions++;
					return null;
				}
				return { kind: 'insert', layer: s.layer, color: s.color, rgb: s.rgb, name, m: IDENTITY, cols: 1, rows: 1, col: [0, 0], row: [0, 0] };
			}
			case 'POINT': {
				// 寸法の定義点は、印刷されないレイヤーの点
				if (layerKey(s.layer) !== 'defpoints') this.count(space, g.type);
				return null;
			}
			default:
				if (!SILENT.has(g.type)) this.count(space, g.type);
				return null;
		}
		space.broken++;
		return null;
	}

	private text(g: Groups, s: DxfShape): boolean {
		const text = plainText(g.str(1) ?? '');
		const h = g.num(40, 0);
		if (text.trim() === '' || !(h > 0)) return false;
		const hor = g.int(72, 0);
		const ver = g.int(73, 0);
		const m = ocsToPlane(normalOf(g), g.num(30, 0));
		const x1 = g.num(10, 0);
		const y1 = g.num(20, 0);
		const second = (hor !== 0 || ver !== 0) && g.has(11);
		const x2 = second ? g.num(11, 0) : x1;
		const y2 = second ? g.num(21, 0) : y1;
		// 3（aligned）と 5（fit）は、2 点の間に収める
		const between = second && (hor === 3 || hor === 5) && (x1 !== x2 || y1 !== y2);
		const a = between ? Math.atan2(y2 - y1, x2 - x1) : g.num(50, 0) * Math.PI / 180;
		const flags = g.int(71, 0);
		const wide = g.num(41, 1) * ((flags & 2) !== 0 ? -1 : 1);
		const up = (flags & 4) !== 0 ? -1 : 1;
		const ex: [number, number] = [Math.cos(a) * h * wide, Math.sin(a) * h * wide];
		const ey: [number, number] = [-Math.sin(a) * h * up, Math.cos(a) * h * up];
		// 縦の位置: 1 は文字の下端（ベースラインより少し下）、2 は真ん中、3 は上端
		const lift = hor === 4 || ver === 2 ? -0.5 : ver === 3 ? -1 : ver === 1 ? 0.25 : 0;
		const px = between ? x1 : x2;
		const py = between ? y1 : y2;
		const [x, y] = apply(m, px + ey[0] * lift, py + ey[1] * lift);
		s.texts.push({
			text, x, y,
			ex: applyVec(m, ex[0], ex[1]),
			ey: applyVec(m, ey[0], ey[1]),
			align: between || hor === 0 ? 'left' : hor === 2 ? 'right' : 'center',
			fit: between && wide !== 0 ? Math.hypot(x2 - x1, y2 - y1) / (h * Math.abs(wide)) : null,
		});
		return true;
	}

	private mtext(g: Groups, s: DxfShape): boolean {
		// 長い文字は、3 に分けて書かれ、最後の分が 1
		let src = '';
		for (let i = 0; i < g.codes.length; i++) if (g.codes[i] === 3 || g.codes[i] === 1) src += g.values[i];
		const h = g.num(40, 0);
		if (!(h > 0)) return false;
		const width = g.num(41, 0) / h;
		const lines = mtextLines(src).flatMap(l => wrapText(l, width)).slice(0, DXF_MTEXT_MAX_LINES);
		if (lines.every(l => l.trim() === '')) return false;
		// 向きは、11（文字の向き）があればそれ、無ければ 50。DXF Reference では 50 はラジアンだが、実際のファイルは度で書かれている。
		// 75 より後ろの 50 は、段組みの高さ
		const turn = g.codes.indexOf(50);
		const column = g.codes.indexOf(75);
		const dx = g.num(11, 0);
		const dy = g.num(21, 0);
		const a = g.has(11) && (dx !== 0 || dy !== 0) ? Math.atan2(dy, dx) : turn >= 0 && (column < 0 || turn < column) ? g.numAt(turn) * Math.PI / 180 : 0;
		const mirror = normalOf(g)[2] < 0 ? -1 : 1;
		const ex: [number, number] = [Math.cos(a) * h, Math.sin(a) * h];
		const ey: [number, number] = [-Math.sin(a) * h * mirror, Math.cos(a) * h * mirror];
		// 1〜9: 左上・中上・右上・左中…右下
		const at = Math.min(9, Math.max(1, g.int(71, 1))) - 1;
		const pitch = 5 / 3 * Math.min(4, Math.max(0.25, g.num(44, 1)));
		const total = 1 + (lines.length - 1) * pitch;
		const top = [0, total / 2, total][Math.floor(at / 3)];
		const x = g.num(10, 0);
		const y = g.num(20, 0);
		lines.forEach((text, i) => {
			if (text.trim() === '') return;
			const k = top - 1 - i * pitch;
			s.texts.push({ text, x: x + ey[0] * k, y: y + ey[1] * k, ex, ey, align: (['left', 'center', 'right'] as const)[at % 3], fit: null });
		});
		return true;
	}
}

/** DXF を読む。yield で進み具合を返す。読めなければ DxfError */
export function* parseDxf(text: string): Stepper<DxfModel> {
	// 古い Mac の改行（CR だけ）
	const p = new Pairs(text.includes('\n') ? text : text.replaceAll('\r', '\n'));
	const out: DxfModel = { units: null, layers: new Map(), blocks: new Map(), model: newContainer(), entityCount: 0, incomplete: true };
	const builder = new Builder();
	let section = '';
	let variable = '';
	let block: DxfContainer | null = null;
	let g: Groups | null = null;
	let started = false;
	let count = 0;
	let rested = 0;

	/** 頂点の多い折れ線の途中でも、時計を見る */
	const rest = function* (work: Generator<void, void>): Generator<number, void, boolean> {
		while (!work.next().done) {
			if (yield p.ratio * 0.8) throw new DrawingTimeoutError();
		}
	};

	const finish = function* (): Generator<void, void> {
		const e = g;
		g = null;
		if (e == null) return;
		if (section === 'TABLES') {
			if (e.type !== 'LAYER' || !e.has(2)) return;
			const name = nameOf(e.str(2) ?? '');
			if (out.layers.has(layerKey(name))) return;
			if (out.layers.size >= DXF_MAX_LAYERS) throw new DxfError('layers');
			const color = e.int(62, 7);
			const rgb = e.int(420, -1);
			out.layers.set(layerKey(name), {
				name, color: Math.abs(color), rgb: rgb >= 0 && rgb <= 0xffffff ? rgb : null,
				off: color < 0, frozen: (e.int(70, 0) & 1) !== 0,
			});
		} else if (section === 'BLOCKS') {
			if (e.type === 'BLOCK') {
				yield* builder.flush();
				block = newContainer();
				const name = nameOf(e.str(2) ?? e.str(3) ?? '');
				block.base = [e.num(10, 0), e.num(20, 0)];
				if (!out.blocks.has(layerKey(name))) out.blocks.set(layerKey(name), block);
			} else if (e.type === 'ENDBLK') {
				yield* builder.flush();
				block = null;
			} else if (block != null) {
				yield* builder.add(e, block);
			}
		} else if (section === 'ENTITIES') {
			yield* builder.add(e, out.model);
		}
	};

	while (p.next()) {
		if (++count % 512 === 0 || p.read - rested > READ_CHUNK) {
			rested = p.read;
			if (yield p.ratio * 0.8) throw new DrawingTimeoutError();
		}
		if (p.code === 0) {
			const type = p.value.trim().toUpperCase();
			if (!started && type !== 'SECTION') throw new DxfError('syntax', p.line);
			started = true;
			yield* rest(finish());
			if (type === 'SECTION') {
				section = '';
				variable = '';
				if (p.next() && (p.code as number) === 2) section = p.value.trim().toUpperCase();
			} else if (type === 'ENDSEC') {
				yield* rest(builder.flush());
				block = null;
				section = '';
			} else if (type === 'EOF') {
				out.incomplete = false;
				break;
			} else if (section === 'TABLES' || section === 'BLOCKS' || section === 'ENTITIES') {
				if (section !== 'TABLES' && type !== 'VERTEX' && type !== 'SEQEND' && type !== 'BLOCK' && type !== 'ENDBLK' && ++out.entityCount > DXF_MAX_ENTITIES) {
					throw new DxfError('entities');
				}
				g = new Groups(type, p.line);
			}
			continue;
		}
		if (!started) throw new DxfError('syntax', p.line);
		if (section === 'HEADER') {
			if (p.code === 9) variable = p.value.trim().toUpperCase();
			else if (variable === '$INSUNITS' && p.code === 70) out.units = Number.parseInt(p.value, 10) || 0;
		} else if (g != null && p.code === 101) {
			g.closed = true;
		} else if (g != null && !g.closed && p.code < 1000) {
			g.add(p);
		}
	}
	yield* rest(finish());
	yield* rest(builder.flush());
	if (!started) throw new DxfError('syntax', 1);
	return out;
}
