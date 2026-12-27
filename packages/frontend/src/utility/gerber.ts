/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Gerber（RS-274X）の読み取り（Mech-Misskey で追加。mech.16）。1 ファイル 1 層。長さは mm にそろえる。
// 命令は Ucamco, The Gerber Layer Format Specification による。知らない命令では止めて、そこまでを描く

import type { Affine, Bounds, Stepper } from '@/utility/drawing-file.js';
import type { Contour, Macro, MacroMeter } from '@/utility/gerber-shape.js';
import type { PaintResult } from '@/utility/drawing-paint.js';
import type { DrawingTransform } from '@/utility/drawing-view.js';
import { IDENTITY, NumberList, emptyBounds, extendBounds, multiply } from '@/utility/drawing-file.js';
import { FillLoad, PATH_MAX_EDGES, PATH_MAX_ITEMS, PaintMeter, SHAPE_MAX_EDGES, SHAPE_MAX_WORK, STROKE_MAX_EDGES } from '@/utility/drawing-paint.js';
import { ApertureError, addMacroStatement, arcPoints, convexHull, flattenContour, macroShape, orientContour, polygonContour, standardShape, transformContour } from '@/utility/gerber-shape.js';

/** 描く数（繰り返しとマクロを広げたあと）の上限 */
export const GERBER_MAX_ITEMS = 200000;
/** 繰り返し（ブロックの開口を置いた数も含む）の上限 */
export const GERBER_MAX_REPEATS = 10000;
/** ブロックの入れ子の深さの上限 */
export const GERBER_MAX_DEPTH = 32;
/** 座標の大きさの上限 [mm] */
export const GERBER_MAX_COORD = 1e6;
/** 極性の切り替え（LPD・LPC）の回数の上限。繰り返しとブロックを広げたあとで数える */
export const GERBER_MAX_SWITCHES = 5000;
/** 命令 1 つの字数の上限（注釈・属性・マクロの中身は除く） */
export const GERBER_MAX_COMMAND = 10000;
/** マクロから作った輪郭の点の数の合計の上限 */
const MAX_SHAPE_POINTS = 1000000;
/** 何文字読むごとに、時計を見に戻るか */
const READ_CHUNK = 65536;
/** 凸多角形の計算で、点をいくつ処理するごとに、時計を見に戻るか */
const HULL_CHUNK = 5000;
/** 描くものを配列にするとき、点をいくつ写すごとに、時計を見に戻るか。描くもの 1 つは EMIT_ITEM 個の点と数える */
const EMIT_CHUNK = 5000;
const EMIT_ITEM = 40;

export type GerberStopReason =
	| 'unsupported' | 'syntax' | 'format' | 'aperture' | 'macro' | 'macroDepth' | 'macroHeavy'
	| 'coord' | 'items' | 'repeats' | 'depth' | 'switches' | 'long' | 'timeout';

export type GerberStop = { reason: GerberStopReason; line: number; code: string };

class Stop extends Error {
	constructor(public reason: GerberStopReason, public code = '') {
		super(reason);
	}
}

type StandardAperture = { kind: 'shape'; contours: Contour[] | null; dia: number | null; hull: [number, number][] | null; cost: number; build: { macro: Macro; params: number[]; scale: number } | null };
type BlockAperture = { kind: 'block'; block: Block };
type Aperture = StandardAperture | BlockAperture;

type Item =
	/** 円の開口で引いた線か円弧 */
	| { kind: 'stroke'; dark: boolean; width: number; x0: number; y0: number; x1: number; y1: number; cx: number; cy: number; sweep: number }
	/** 塗る形 */
	| { kind: 'fill'; dark: boolean; contours: Contour[]; m: Affine }
	/** ブロックを並べたもの。toggle なら中の極性を反転する */
	| { kind: 'block'; block: Block; toggle: boolean; m: Affine; nx: number; ny: number; dx: number; dy: number };

/** 極性の並び。初めと終わりの極性と、途中で切り替わる回数 */
type Polarity = { first: boolean; last: boolean; switches: number };

type Block = { items: Item[]; count: number; repeats: number; depth: number; polarity: Polarity | null };

function newBlock(): Block {
	return { items: [], count: 0, repeats: 0, depth: 0, polarity: null };
}

/** 同じ極性が続く範囲。strokes と contours の番号で持つ */
export type GerberRun = { dark: boolean; strokeFrom: number; strokeTo: number; contourFrom: number; contourTo: number };

export type GerberDrawing = {
	runs: GerberRun[];
	/** width, x0, y0, x1, y1, cx, cy, sweep の並び。run の中では width の順。座標は origin を引いたもの */
	strokes: Float64Array;
	/** 輪郭の並び（Contour と同じ 5 つ組） */
	points: Float64Array;
	/** 輪郭ごとの始まり（points の 5 つ組の番号）。最後に全体の数 */
	starts: Uint32Array;
	/** 輪郭ごとに、図形 1 つの始まりなら 1（マクロの形は、いくつもの輪郭でできている） */
	heads: Uint8Array;
	/** 輪郭ごとの外形 minX, minY, maxX, maxY */
	boxes: Float64Array;
	origin: [number, number];
	bounds: Bounds;
	/** ファイルの単位 */
	units: 'mm' | 'inch' | null;
	items: number;
	repeats: number;
	apertures: number;
	stop: GerberStop | null;
	/** 終わりの命令（M02）が無い */
	incomplete: boolean;
	/** 円でない開口で引いた円弧など、近似して描いた数 */
	approximated: number;
};

type Mode = 'line' | 'cw' | 'ccw';

function strip(s: string): string {
	return s.replace(/\s+/g, '');
}

/** 中心・始点・終点・向きから、回る角 [rad] を出す。始点と終点が同じなら 1 周 */
export function arcSweep(x0: number, y0: number, x1: number, y1: number, cx: number, cy: number, ccw: boolean): number {
	const full = Math.PI * 2;
	if (x0 === x1 && y0 === y1) return ccw ? full : -full;
	let s = Math.atan2(y1 - cy, x1 - cx) - Math.atan2(y0 - cy, x0 - cx);
	if (ccw && s <= 0) s += full;
	if (!ccw && s >= 0) s -= full;
	return s;
}

class GerberReader {
	private intDigits = 0;
	private decDigits = -1;
	private trailing = false;
	private incremental = false;
	private scale: number | null = null;
	private x = 0;
	private y = 0;
	private mode: Mode = 'line';
	private singleQuadrant = false;
	private dark = true;
	private mirrorX = false;
	private mirrorY = false;
	private rotate = 0;
	private zoom = 1;
	private aperture: Aperture | null = null;
	private lastOp = 0;
	private region: { contours: Contour[]; cur: Contour | null } | null = null;
	private macros = new Map<string, Macro>();
	private macroMeter: MacroMeter = { evaluated: 0, rested: 0 };
	private shapePoints = 0;
	private hullPoints = 0;
	/** 読み取りの進み具合。形を計算している間も、同じ値を返す */
	public ratio = 0;
	public dictionary = new Map<number, Aperture>();
	public root = newBlock();
	/** 開いている AB と SR。いちばん後ろが、いま足す先 */
	private stack: { block: Block; as: 'aperture' | 'repeat'; code: number; nx: number; ny: number; dx: number; dy: number }[] = [];
	public ended = false;
	public approximated = 0;

	public get units(): 'mm' | 'inch' | null {
		return this.scale == null ? null : this.scale === 1 ? 'mm' : 'inch';
	}

	private get target(): Block {
		return this.stack.length > 0 ? this.stack[this.stack.length - 1].block : this.root;
	}

	/** 時計を見に戻る */
	private* rest(): Generator<number, void, boolean> {
		if (yield this.ratio) throw new Stop('timeout');
	}

	private add(item: Exclude<Item, { kind: 'block' }>, count: number): void {
		this.push(item, { first: item.dark, last: item.dark, switches: 0 }, count, 0, 0);
	}

	private push(item: Item, polarity: Polarity | null, count: number, repeats: number, depth: number): void {
		const b = this.target;
		if (b.count + count > GERBER_MAX_ITEMS) throw new Stop('items');
		if (b.repeats + repeats > GERBER_MAX_REPEATS) throw new Stop('repeats');
		if (depth > GERBER_MAX_DEPTH) throw new Stop('depth');
		const p = b.polarity;
		if (p == null) {
			b.polarity = polarity;
		} else if (polarity != null) {
			const switches = p.switches + polarity.switches + (p.last === polarity.first ? 0 : 1);
			if (switches > GERBER_MAX_SWITCHES) throw new Stop('switches');
			b.polarity = { first: p.first, last: polarity.last, switches };
		}
		b.count += count;
		b.repeats += repeats;
		b.depth = Math.max(b.depth, depth);
		b.items.push(item);
	}

	// ---- 数 ----

	private coord(s: string): number {
		if (this.decDigits < 0 || this.scale == null) throw new Stop('format');
		const m = /^([+-]?)(\d+)$/.exec(s);
		if (m == null) throw new Stop('syntax', s);
		// 後ろの 0 を省く形（廃止）は、右に 0 を足して桁をそろえる
		const digits = this.trailing ? m[2].padEnd(this.intDigits + this.decDigits, '0') : m[2];
		const v = Number(digits) / 10 ** this.decDigits * this.scale * (m[1] === '-' ? -1 : 1);
		if (!(Math.abs(v) <= GERBER_MAX_COORD)) throw new Stop('coord');
		return v;
	}

	// ---- 開口 ----

	/** 開口の形（mm、変換なし）を作る。マクロは、はじめて使うときに計算する */
	private* shapeOf(a: StandardAperture): Generator<number, Contour[], boolean> {
		if (a.contours == null && a.build != null) {
			const gen = macroShape(a.build.macro, a.build.params, a.build.scale, this.macroMeter);
			let r = gen.next(false);
			while (!r.done) {
				yield* this.rest();
				r = gen.next(false);
			}
			const contours = r.value;
			const points = contours.reduce((n, c) => n + c.length / 5, 0);
			this.shapePoints += points;
			if (this.shapePoints > MAX_SHAPE_POINTS) throw new Stop('items');
			a.contours = contours;
			// 点の多い形は、その分だけ多く数える
			a.cost = Math.max(a.build.macro.primitives, Math.ceil(points / 8), 1);
		}
		return a.contours ?? [];
	}

	/** LM・LR・LS の変換（裏返し → 回転・拡大の順）に、移動を足したもの */
	private placement(x: number, y: number): Affine {
		const c = Math.cos(this.rotate) * this.zoom;
		const s = Math.sin(this.rotate) * this.zoom;
		const mx = this.mirrorX ? -1 : 1;
		const my = this.mirrorY ? -1 : 1;
		return [c * mx, s * mx, -s * my, c * my, x, y];
	}

	private* flash(x: number, y: number): Generator<number, void, boolean> {
		const a = this.aperture;
		if (a == null) throw new Stop('aperture');
		if (a.kind === 'block') {
			this.addBlock(a.block, this.placement(x, y), 1, 1, 0, 0, !this.dark);
			return;
		}
		const contours = yield* this.shapeOf(a);
		// 直径 0 の円は、位置を示すだけで絵ではない
		if (contours.length === 0) {
			this.add({ kind: 'fill', dark: this.dark, contours: [], m: IDENTITY }, a.cost);
			return;
		}
		this.add({ kind: 'fill', dark: this.dark, contours, m: this.placement(x, y) }, a.cost);
	}

	private addBlock(block: Block, m: Affine, nx: number, ny: number, dx: number, dy: number, toggle: boolean): void {
		const n = nx * ny;
		const p = block.polarity;
		// 並べたものの間でも、終わりと初めの極性が違えば切り替わる
		const switches = p == null ? 0 : n * p.switches + (n - 1) * (p.first === p.last ? 0 : 1);
		if (switches > GERBER_MAX_SWITCHES) throw new Stop('switches');
		this.push(
			{ kind: 'block', block, toggle, m, nx, ny, dx, dy },
			p == null ? null : { first: p.first !== toggle, last: p.last !== toggle, switches },
			n * block.count, n * (1 + block.repeats), block.depth + 1,
		);
	}

	/** 開口の形を囲む凸多角形。点の多い形は、少しずつ囲んでいく */
	private* hullOf(contours: Contour[]): Generator<number, [number, number][], boolean> {
		let pts: [number, number][] = [];
		let limit = HULL_CHUNK;
		for (const c of contours) {
			for (const p of flattenContour(c, 48)) pts.push(p);
			if (pts.length <= limit) continue;
			pts = convexHull(pts);
			limit = Math.max(HULL_CHUNK, pts.length * 2);
			yield* this.rest();
		}
		return convexHull(pts);
	}

	private* draw(x1: number, y1: number, i: number, j: number): Generator<number, void, boolean> {
		const x0 = this.x;
		const y0 = this.y;
		let cx = 0;
		let cy = 0;
		let sweep = 0;
		if (this.mode !== 'line') {
			const ccw = this.mode === 'ccw';
			if (this.singleQuadrant) {
				[cx, cy, sweep] = this.quadrantArc(x0, y0, x1, y1, Math.abs(i), Math.abs(j), ccw);
			} else if (i !== 0 || j !== 0) {
				cx = x0 + i;
				cy = y0 + j;
				sweep = arcSweep(x0, y0, x1, y1, cx, cy, ccw);
			}
		}
		if (this.region != null) {
			const r = this.region;
			this.countRegion();
			r.cur ??= [x0, y0, 0, 0, 0];
			r.cur.push(x1, y1, sweep === 0 ? 0 : cx, sweep === 0 ? 0 : cy, sweep);
			return;
		}
		const a = this.aperture;
		if (a == null) throw new Stop('aperture');
		if (a.kind === 'block') throw new Stop('unsupported', 'D01');
		if (a.dia != null) {
			this.add({ kind: 'stroke', dark: this.dark, width: a.dia * this.zoom, x0, y0, x1, y1, cx, cy, sweep }, 1);
			return;
		}
		// 円でない開口で引いた線は、開口を動かした跡（凸な形なら、両端の形を囲む凸多角形）
		const contours = yield* this.shapeOf(a);
		if (a.build != null) this.approximated++;
		a.hull ??= yield* this.hullOf(contours);
		if (a.hull.length < 3) return;
		const m = this.placement(0, 0);
		const pts = a.hull.map(([u, v]): [number, number] => [m[0] * u + m[2] * v, m[1] * u + m[3] * v]);
		if (sweep !== 0) this.approximated++;
		const n = sweep === 0 ? 1 : Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI * 2) * 48));
		let px = x0;
		let py = y0;
		const steps: [number, number][] = [];
		if (sweep === 0) steps.push([x1, y1]);
		else arcPoints(x0, y0, x1, y1, cx, cy, sweep, n, (x, y) => steps.push([x, y]));
		for (const [x, y] of steps) {
			this.hullPoints += pts.length * 2;
			if (this.hullPoints > HULL_CHUNK) {
				this.hullPoints = 0;
				yield* this.rest();
			}
			const hull = convexHull([...pts.map(([u, v]): [number, number] => [u + px, v + py]), ...pts.map(([u, v]): [number, number] => [u + x, v + y])]);
			this.add({ kind: 'fill', dark: this.dark, contours: [polygonContour(hull)], m: IDENTITY }, Math.max(1, Math.ceil(hull.length / 8)));
			px = x;
			py = y;
		}
	}

	/** 90° までの円弧（G74。廃止）。中心の候補 4 つから、向きが合い 90° を超えないものを選ぶ */
	private quadrantArc(x0: number, y0: number, x1: number, y1: number, i: number, j: number, ccw: boolean): [number, number, number] {
		if (x0 === x1 && y0 === y1) return [0, 0, 0];
		let best: [number, number, number] | null = null;
		let error = Infinity;
		for (const sx of [1, -1]) {
			for (const sy of [1, -1]) {
				const cx = x0 + i * sx;
				const cy = y0 + j * sy;
				const s = arcSweep(x0, y0, x1, y1, cx, cy, ccw);
				const d = Math.abs(Math.hypot(x1 - cx, y1 - cy) - Math.hypot(i, j));
				if (Math.abs(s) <= Math.PI / 2 + 1e-3 && d < error) {
					best = [cx, cy, s];
					error = d;
				}
			}
		}
		if (best == null) throw new Stop('syntax', 'G74');
		return best;
	}

	// ---- 領域 ----

	private regionCount = 0;

	private countRegion(): void {
		if (this.target.count + ++this.regionCount > GERBER_MAX_ITEMS) throw new Stop('items');
	}

	private closeContour(): void {
		const r = this.region;
		if (r?.cur == null) return;
		const c = r.cur;
		r.cur = null;
		// 閉じていない輪郭は、始点まで直線で閉じる
		if (c[c.length - 5] !== c[0] || c[c.length - 4] !== c[1]) c.push(c[0], c[1], 0, 0, 0);
		const o = orientContour(c);
		if (o != null) r.contours.push(o);
	}

	public closeRegion(): void {
		if (this.region == null) return;
		this.closeContour();
		const { contours } = this.region;
		this.region = null;
		if (contours.length > 0) this.add({ kind: 'fill', dark: this.dark, contours, m: IDENTITY }, Math.max(1, this.regionCount));
		this.regionCount = 0;
	}

	// ---- 命令 ----

	/** % の外の命令 1 つ（空白を詰める前のもの） */
	public* word(raw: string): Generator<number, void, boolean> {
		// 注釈。「G04 2025…」のように数字で始まることもあるので、空白を詰める前に見る
		if (/^G(?:04|4(?!\d))/.test(raw)) return;
		const b = strip(raw);
		if (b === '') return;
		if (b.length > GERBER_MAX_COMMAND) throw new Stop('long');
		if (!/^(?:[GDMNXYIJ][+-]?\d+)+$/.test(b)) throw new Stop('syntax', b.slice(0, 20));
		let op = 0;
		let x: string | null = null;
		let y: string | null = null;
		let i = '0';
		let j = '0';
		let hasCoord = false;
		for (const w of b.match(/[A-Z][+-]?\d+/g) ?? []) {
			const v = w.slice(1);
			switch (w[0]) {
				case 'G': this.gCode(Number(v), w); break;
				case 'D': {
					const n = Number(v);
					if (n >= 10) {
						const a = this.dictionary.get(n);
						if (a == null) throw new Stop('aperture', w);
						this.aperture = a;
					} else if (n >= 1 && n <= 3) {
						op = n;
					} else {
						throw new Stop('unsupported', w);
					}
					break;
				}
				case 'M': {
					const n = Number(v);
					if (n === 1) break;
					if (n !== 0 && n !== 2) throw new Stop('unsupported', w);
					this.ended = true;
					return;
				}
				case 'X': x = v; hasCoord = true; break;
				case 'Y': y = v; hasCoord = true; break;
				case 'I': i = v; hasCoord = true; break;
				case 'J': j = v; hasCoord = true; break;
				// N は行の番号（廃止）
			}
		}
		if (op === 0) {
			if (!hasCoord) return;
			// 座標だけの行は、前の操作の続き（廃止）
			if (this.lastOp === 0) throw new Stop('syntax', b.slice(0, 20));
			op = this.lastOp;
		}
		this.lastOp = op;
		const nx = x == null ? this.x : this.coord(x) + (this.incremental ? this.x : 0);
		const ny = y == null ? this.y : this.coord(y) + (this.incremental ? this.y : 0);
		if (Math.abs(nx) > GERBER_MAX_COORD || Math.abs(ny) > GERBER_MAX_COORD) throw new Stop('coord');
		if (op === 1) {
			yield* this.draw(nx, ny, this.mode === 'line' ? 0 : this.coord(i), this.mode === 'line' ? 0 : this.coord(j));
		} else if (op === 2) {
			if (this.region != null) this.closeContour();
		} else {
			if (this.region != null) throw new Stop('syntax', 'D03');
			yield* this.flash(nx, ny);
		}
		this.x = nx;
		this.y = ny;
	}

	private gCode(n: number, w: string): void {
		switch (n) {
			case 1: this.mode = 'line'; break;
			case 2: this.mode = 'cw'; break;
			case 3: this.mode = 'ccw'; break;
			case 36:
				if (this.region != null) throw new Stop('syntax', w);
				this.region = { contours: [], cur: null };
				this.regionCount = 0;
				break;
			case 37: this.closeRegion(); break;
			// 54・55 は、開口の選択と点打ちの前置き（廃止）
			case 54: case 55: break;
			case 70: this.scale = 25.4; break;
			case 71: this.scale = 1; break;
			case 74: this.singleQuadrant = true; break;
			case 75: this.singleQuadrant = false; break;
			case 90: this.incremental = false; break;
			case 91: this.incremental = true; break;
			default: throw new Stop('unsupported', w);
		}
	}

	/** % で囲まれた命令。* で区切って並んでいる */
	public* extended(body: string): Generator<number, void, boolean> {
		let macro: Macro | null = null;
		let rested = 0;
		for (let from = 0; from <= body.length;) {
			const star = body.indexOf('*', from);
			const to = star < 0 ? body.length : star;
			const raw = body.slice(from, to);
			if (macro != null) {
				addMacroStatement(macro, raw);
			} else {
				const b = strip(raw);
				if (from === 0 && b.startsWith('AM')) {
					if (b.length === 2) throw new Stop('macro');
					if (b.length > GERBER_MAX_COMMAND) throw new Stop('long');
					macro = { statements: [], primitives: 0 };
					this.macros.set(b.slice(2), macro);
				} else if (b !== '') {
					this.command(b);
				}
			}
			from = to + 1;
			if (from - rested > READ_CHUNK) {
				rested = from;
				yield* this.rest();
			}
		}
	}

	private command(b: string): void {
		const bad = (): never => {
			throw new Stop('syntax', b.slice(0, 20));
		};
		const unsupported = (): never => {
			throw new Stop('unsupported', b.slice(0, 20));
		};
		// 廃止された命令は、何もしない値のときだけ通す
		const neutral = (re: RegExp) => {
			if (!re.test(b)) unsupported();
		};
		if (this.region != null && !b.startsWith('T')) bad();
		// 属性と名前
		if (/^(?:T[FAOD]|IN|LN)/.test(b)) return;
		if (b.length > GERBER_MAX_COMMAND) throw new Stop('long');
		switch (b.slice(0, 2)) {
			case 'FS': {
				const m = /^FS([LTD]?)([AI]?)(?:N\d)?(?:G\d)?X(\d)(\d)Y(\d)(\d)(?:Z\d\d)?(?:D\d)?(?:M\d)?$/.exec(b);
				if (m == null || m[3] !== m[5] || m[4] !== m[6]) return bad();
				this.trailing = m[1] === 'T';
				this.incremental = m[2] === 'I';
				this.intDigits = Number(m[3]);
				this.decDigits = Number(m[4]);
				return;
			}
			case 'MO':
				if (b === 'MOMM') this.scale = 1;
				else if (b === 'MOIN') this.scale = 25.4;
				else bad();
				return;
			case 'AD': return this.define(b);
			case 'AB': {
				const m = /^ABD0*(\d{2,9})$/.exec(b);
				if (m != null) {
					if (this.stack.length >= GERBER_MAX_DEPTH) throw new Stop('depth');
					this.stack.push({ block: newBlock(), as: 'aperture', code: Number(m[1]), nx: 1, ny: 1, dx: 0, dy: 0 });
					return;
				}
				const top = this.stack[this.stack.length - 1];
				if (b !== 'AB' || top?.as !== 'aperture') return bad();
				this.stack.pop();
				this.dictionary.set(top.code, { kind: 'block', block: top.block });
				return;
			}
			case 'SR': return this.repeat(b);
			case 'LP':
				if (b === 'LPD') this.dark = true;
				else if (b === 'LPC') this.dark = false;
				else bad();
				return;
			case 'LM': {
				if (!/^LM(?:N|X|Y|XY)$/.test(b)) return bad();
				this.mirrorX = b.slice(2).includes('X');
				this.mirrorY = b.slice(2).includes('Y');
				return;
			}
			case 'LR': {
				if (!/^LR[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(b)) return bad();
				this.rotate = Number(b.slice(2)) % 360 * Math.PI / 180;
				return;
			}
			case 'LS': {
				const v = Number(b.slice(2));
				if (!(/^LS(?:\d+(?:\.\d+)?|\.\d+)$/.test(b) && v > 0 && v <= 1e4)) return bad();
				this.zoom = v;
				return;
			}
			case 'IP': return neutral(/^IPPOS$/);
			case 'MI': return neutral(/^MI(?:A0)?(?:B0)?$/);
			case 'OF': return neutral(/^OF(?:A[+-]?0*(?:\.0*)?)?(?:B[+-]?0*(?:\.0*)?)?$/);
			case 'SF': return neutral(/^SF(?:A0*1(?:\.0*)?)?(?:B0*1(?:\.0*)?)?$/);
			case 'AS': return neutral(/^ASAXBY$/);
			case 'IR': return neutral(/^IR0*(?:\.0*)?$/);
			default: return unsupported();
		}
	}

	private define(b: string): void {
		const m = /^ADD0*(\d{2,9})([A-Za-z_.$][^,]*)(?:,(.*))?$/.exec(b);
		if (m == null) throw new Stop('syntax', b.slice(0, 20));
		if (this.scale == null) throw new Stop('format');
		const params = m[3] == null || m[3] === '' ? [] : m[3].split('X').map(s => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s) ? Number(s) : NaN);
		if (params.some(v => !Number.isFinite(v))) throw new Stop('syntax', b.slice(0, 20));
		const code = Number(m[1]);
		if (/^[CROP]$/.test(m[2])) {
			const contours = standardShape(m[2], params, this.scale);
			this.dictionary.set(code, { kind: 'shape', contours, dia: m[2] === 'C' ? params[0] * this.scale : null, hull: null, cost: 1, build: null });
			return;
		}
		const macro = this.macros.get(m[2]);
		if (macro == null) throw new Stop('aperture', b.slice(0, 20));
		this.dictionary.set(code, { kind: 'shape', contours: null, dia: null, hull: null, cost: Math.max(1, macro.primitives), build: { macro, params, scale: this.scale } });
	}

	private repeat(b: string): void {
		const m = /^SR(?:X(\d{1,9}))?(?:Y(\d{1,9}))?(?:I([+-]?(?:\d+(?:\.\d+)?|\.\d+)))?(?:J([+-]?(?:\d+(?:\.\d+)?|\.\d+)))?$/.exec(b);
		if (m == null) throw new Stop('syntax', b.slice(0, 20));
		this.closeRepeat();
		const nx = Number(m[1] ?? 1);
		const ny = Number(m[2] ?? 1);
		if (nx < 1 || ny < 1) throw new Stop('syntax', b.slice(0, 20));
		if (nx * ny === 1) return;
		if (this.scale == null) throw new Stop('format');
		const dx = Number(m[3] ?? 0) * this.scale;
		const dy = Number(m[4] ?? 0) * this.scale;
		if (!(Math.abs(dx * nx) <= GERBER_MAX_COORD && Math.abs(dy * ny) <= GERBER_MAX_COORD)) throw new Stop('coord');
		if (nx * ny > GERBER_MAX_REPEATS) throw new Stop('repeats');
		if (this.stack.length >= GERBER_MAX_DEPTH) throw new Stop('depth');
		this.stack.push({ block: newBlock(), as: 'repeat', code: 0, nx, ny, dx, dy });
	}

	/** いちばん内側が繰り返しなら閉じて、並べる */
	private closeRepeat(): void {
		const top = this.stack[this.stack.length - 1];
		if (top?.as !== 'repeat') return;
		this.stack.pop();
		try {
			this.addBlock(top.block, IDENTITY, top.nx, top.ny, top.dx, top.dy, false);
		} catch (err) {
			// 上限で並べられないときは開いたままに戻し、close が中身を 1 回だけ描く
			this.stack.push(top);
			throw err;
		}
	}

	/** 終わりか、止めたところで、開いているものを閉じる。止めたときは、繰り返しの中身を 1 回だけ描く */
	public close(stopped: boolean): void {
		if (stopped) {
			try {
				this.closeRegion();
			} catch {
				this.region = null;
			}
		} else {
			this.closeRegion();
		}
		while (this.stack.length > 0) {
			const top = this.stack[this.stack.length - 1];
			if (top.as === 'aperture') {
				this.stack.pop();
			} else if (stopped) {
				this.stack.pop();
				try {
					this.addBlock(top.block, IDENTITY, 1, 1, 0, 0, false);
				} catch {
					// 上限いっぱいで足せない分は描かない
				}
			} else {
				this.closeRepeat();
			}
		}
	}
}

/** 描くものの並びを、極性の続く範囲ごとの配列にする */
class Emitter {
	private strokes = new NumberList();
	private points = new NumberList();
	private starts: number[] = [];
	private heads: number[] = [];
	private boxes = new NumberList();
	private runs: GerberRun[] = [];
	private steps = 0;
	/** 前に時計を見てから写した点の数 */
	private work = 0;
	public stopped = false;

	/** late は、読み取りで時間を使い切ったあと。読めた分は描けるように、時間の知らせを見ない */
	constructor(private late: boolean) {}

	private run(dark: boolean): void {
		const last = this.runs[this.runs.length - 1];
		const s = this.strokes.length / 8;
		const c = this.starts.length;
		if (last != null) {
			last.strokeTo = s;
			last.contourTo = c;
			if (last.dark === dark) return;
		}
		// 何も無いところから消しても、変わらない
		if (last == null && !dark) return;
		this.runs.push({ dark, strokeFrom: s, strokeTo: s, contourFrom: c, contourTo: c });
	}

	/** 点を n 個写す。たまったら時計を見る。止めるなら true */
	private* rest(n: number): Generator<number, boolean, boolean> {
		this.work += n;
		if (this.work < EMIT_CHUNK) return false;
		this.work = 0;
		if ((yield 0.7 + 0.25 * Math.min(1, this.steps / 50000)) && !this.late) this.stopped = true;
		return this.stopped;
	}

	public* walk(block: Block, m: Affine, toggle: boolean): Generator<number, void, boolean> {
		for (const e of block.items) {
			if (this.stopped) return;
			this.steps++;
			if (yield* this.rest(EMIT_ITEM)) return;
			if (e.kind === 'block') {
				if (e.block.count === 0) continue;
				// 仕様の順（Y の向きが先、次に X）
				for (let i = 0; i < e.nx; i++) {
					for (let j = 0; j < e.ny; j++) {
						yield* this.walk(e.block, multiply(m, multiply([1, 0, 0, 1, i * e.dx, j * e.dy], e.m)), toggle !== e.toggle);
					}
				}
				continue;
			}
			const dark = e.dark !== toggle;
			this.run(dark);
			if (this.runs.length === 0) continue;
			if (e.kind === 'stroke') {
				const mirror = m[0] * m[3] - m[1] * m[2] < 0;
				const k = Math.hypot(m[0], m[1]);
				this.strokes.push(
					e.width * k,
					m[0] * e.x0 + m[2] * e.y0 + m[4], m[1] * e.x0 + m[3] * e.y0 + m[5],
					m[0] * e.x1 + m[2] * e.y1 + m[4], m[1] * e.x1 + m[3] * e.y1 + m[5],
					m[0] * e.cx + m[2] * e.cy + m[4], m[1] * e.cx + m[3] * e.cy + m[5],
					mirror ? -e.sweep : e.sweep,
				);
				continue;
			}
			const at = multiply(m, e.m);
			let head = 1;
			for (const c of e.contours) {
				if (yield* this.rest(c.length / 5)) return;
				const p = transformContour(c, at);
				this.heads.push(head);
				head = 0;
				this.starts.push(this.points.length / 5);
				this.points.push(...p.slice(0, 5));
				for (let i = 5; i < p.length; i += 5) this.points.push(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4]);
				const b = contourBounds(p);
				this.boxes.push(b.minX, b.minY, b.maxX, b.maxY);
			}
		}
	}

	public result(): Pick<GerberDrawing, 'runs' | 'strokes' | 'points' | 'starts' | 'heads' | 'boxes'> {
		this.run(this.runs[this.runs.length - 1]?.dark ?? true);
		const strokes = this.strokes.toArray();
		// 同じ太さの線をまとめて引けるよう、極性の続く範囲の中で太さの順に並べる
		const sorted = new Float64Array(strokes.length);
		for (const r of this.runs) {
			const index = Array.from({ length: r.strokeTo - r.strokeFrom }, (_, i) => r.strokeFrom + i);
			if (index.length > 1) index.sort((a, b) => strokes[a * 8] - strokes[b * 8] || a - b);
			index.forEach((from, i) => sorted.set(strokes.subarray(from * 8, from * 8 + 8), (r.strokeFrom + i) * 8));
		}
		return {
			runs: this.runs.filter(r => r.strokeTo > r.strokeFrom || r.contourTo > r.contourFrom),
			strokes: sorted,
			points: this.points.toArray(),
			starts: Uint32Array.from([...this.starts, this.points.length / 5]),
			heads: Uint8Array.from(this.heads),
			boxes: this.boxes.toArray(),
		};
	}
}

/** 円弧の外形を b に足す */
function arcExtent(b: Bounds, x0: number, y0: number, x1: number, y1: number, cx: number, cy: number, sweep: number, r = 0): void {
	extendBounds(b, x0, y0, r);
	extendBounds(b, x1, y1, r);
	if (sweep === 0) return;
	const rad = Math.max(Math.hypot(x0 - cx, y0 - cy), Math.hypot(x1 - cx, y1 - cy));
	const a0 = Math.atan2(y0 - cy, x0 - cx);
	for (let k = 0; k < 4; k++) {
		const a = k * Math.PI / 2;
		const d = sweep > 0 ? a - a0 : a0 - a;
		if (((d % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) < Math.abs(sweep)) extendBounds(b, cx + rad * Math.cos(a), cy + rad * Math.sin(a), r);
	}
}

export function contourBounds(c: ArrayLike<number>): Bounds {
	const b = emptyBounds();
	extendBounds(b, c[0], c[1]);
	for (let i = 5; i < c.length; i += 5) arcExtent(b, c[i - 5], c[i - 4], c[i], c[i + 1], c[i + 2], c[i + 3], c[i + 4]);
	return b;
}

/** Gerber を読む。yield で進み具合を返す。止めたところは結果の stop に入る（描くものが無くても返す） */
export function* parseGerber(text: string): Stepper<GerberDrawing> {
	const reader = new GerberReader();
	let stop: GerberStop | null = null;
	let pos = 0;
	let line = 1;
	let counted = 0;
	let steps = 0;
	/** p までの改行を数えて、行番号を進める */
	const lineAt = (p: number) => {
		for (let i = text.indexOf('\n', counted); i >= 0 && i < p; i = text.indexOf('\n', i + 1)) {
			line++;
			counted = i + 1;
		}
		return line;
	};
	const skipSpace = () => {
		while (pos < text.length && text.charCodeAt(pos) <= 32) pos++;
	};
	let start = 0;
	let rested = 0;
	try {
		for (;;) {
			skipSpace();
			if (pos >= text.length || reader.ended) break;
			start = pos;
			reader.ratio = 0.7 * pos / text.length;
			if (++steps % 128 === 0 || pos - rested > READ_CHUNK) {
				rested = pos;
				if (yield reader.ratio) throw new Stop('timeout');
			}
			if (text[pos] === '%') {
				const end = text.indexOf('%', pos + 1);
				if (end < 0) throw new Stop('syntax', '%');
				const body = text.slice(pos + 1, end);
				pos = end + 1;
				yield* reader.extended(body);
			} else {
				const end = text.indexOf('*', pos);
				if (end < 0) throw new Stop('syntax', strip(text.slice(pos, pos + 40)).slice(0, 20));
				const b = text.slice(pos, end);
				pos = end + 1;
				yield* reader.word(b);
			}
		}
		reader.close(false);
	} catch (err) {
		if (err instanceof Stop) stop = { reason: err.reason, code: err.code, line: lineAt(start) };
		else if (err instanceof ApertureError) stop = { reason: err.code, code: '', line: lineAt(start) };
		else throw err;
		reader.close(true);
	}

	const emitter = new Emitter(stop?.reason === 'timeout');
	yield* emitter.walk(reader.root, IDENTITY, false);
	if (emitter.stopped) stop ??= { reason: 'timeout', code: '', line: lineAt(text.length) };
	const out = emitter.result();

	const bounds = emptyBounds();
	for (const r of out.runs) {
		if (!r.dark) continue;
		const s = out.strokes;
		for (let i = r.strokeFrom * 8; i < r.strokeTo * 8; i += 8) arcExtent(bounds, s[i + 1], s[i + 2], s[i + 3], s[i + 4], s[i + 5], s[i + 6], s[i + 7], s[i] / 2);
		for (let i = r.contourFrom * 4; i < r.contourTo * 4; i += 4) {
			extendBounds(bounds, out.boxes[i], out.boxes[i + 1]);
			extendBounds(bounds, out.boxes[i + 2], out.boxes[i + 3]);
		}
	}
	const empty = bounds.minX > bounds.maxX;
	const ox = empty ? 0 : (bounds.minX + bounds.maxX) / 2;
	const oy = empty ? 0 : (bounds.minY + bounds.maxY) / 2;
	for (let i = 0; i < out.strokes.length; i += 8) {
		for (const k of [1, 3, 5]) {
			out.strokes[i + k] -= ox;
			out.strokes[i + k + 1] -= oy;
		}
	}
	for (let i = 0; i < out.points.length; i += 5) {
		out.points[i] -= ox;
		out.points[i + 1] -= oy;
		out.points[i + 2] -= ox;
		out.points[i + 3] -= oy;
	}
	for (let i = 0; i < out.boxes.length; i += 2) {
		out.boxes[i] -= ox;
		out.boxes[i + 1] -= oy;
	}
	return {
		...out,
		origin: [ox, oy],
		bounds: empty ? bounds : { minX: bounds.minX - ox, minY: bounds.minY - oy, maxX: bounds.maxX - ox, maxY: bounds.maxY - oy },
		units: reader.units,
		items: reader.root.count,
		repeats: reader.root.repeats,
		apertures: reader.dictionary.size,
		stop,
		incomplete: stop == null && !reader.ended,
		approximated: reader.approximated,
	};
}

// ---- 描く ----

/** 円弧を折れ線にするときの、ずれの上限 [px] */
const ARC_TOLERANCE = 0.2;
/** 1 回に描く、円弧を分けた線分の数の目安。超えたら粗くする */
const ARC_BUDGET = 1000000;
/** 銅箔や線の、いちばん細い見え方 [px] */
const MIN_STROKE = 0.7;

function arcSteps(r: number, sweep: number, coarse: boolean): number {
	const step = r <= ARC_TOLERANCE ? Math.PI / 2 : 2 * Math.acos(Math.max(0, 1 - ARC_TOLERANCE / r));
	return Math.max(1, Math.min(coarse ? 8 : 4096, Math.ceil(Math.abs(sweep) / step)));
}

/**
 * 1 色で少しずつ描く。消す極性（LPC）は、描いた絵を透明に戻す。
 * 区切るたびに ctx に描き終えさせてから yield し、true を受け取ったら、そこまでで終わる
 */
export function* paintGerber(ctx: CanvasRenderingContext2D, t: DrawingTransform, d: GerberDrawing, color: string): Stepper<PaintResult> {
	const { scale, ox, oy, width, height } = t;
	const meter = new PaintMeter(ctx);
	const total = Math.max(1, d.strokes.length / 8 + d.heads.length);
	let seen = 0;
	let emitted = 0;
	let skipped = 0;
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	const lineTo = (x: number, y: number) => ctx.lineTo(x, y);
	/** 辺 1 つを足して、分けた線分の数を返す */
	const edge = (x0: number, y0: number, x1: number, y1: number, cx: number, cy: number, sweep: number, coarse: boolean): number => {
		if (sweep === 0) {
			ctx.lineTo(x1, y1);
			return 1;
		}
		const n = arcSteps(Math.hypot(x0 - cx, y0 - cy), sweep, coarse);
		emitted += n;
		// 画面は y が下向きなので、回る向きも逆になる
		arcPoints(x0, y0, x1, y1, cx, cy, -sweep, n, lineTo);
		return n;
	};
	const p = d.points;
	const isOutside = (c: number): boolean => {
		const b = c * 4;
		return ox + d.boxes[b + 2] * scale < 0 || ox + d.boxes[b] * scale > width || oy - d.boxes[b + 1] * scale < 0 || oy - d.boxes[b + 3] * scale > height;
	};
	/** 図形 1 つ（輪郭 from〜to）の、円弧を分けたあとの辺の数 */
	const countEdges = (from: number, to: number, coarse: boolean): number => {
		let n = 0;
		for (let c = from; c < to; c++) {
			if (isOutside(c)) continue;
			for (let i = d.starts[c] * 5 + 5; i < d.starts[c + 1] * 5; i += 5) {
				n += p[i + 4] === 0 ? 1 : arcSteps(Math.hypot(p[i - 5] - p[i + 2], p[i - 4] - p[i + 3]) * scale, p[i + 4], coarse);
			}
		}
		return n;
	};
	let load: FillLoad | null = null;
	/** 手間を数えるために見た辺の数 */
	let counted = 0;
	/** 図形 1 つを塗るのに時間が掛かりすぎる。edges は countEdges の値 */
	const isHeavy = (from: number, to: number, coarse: boolean, edges: number): boolean => {
		if (edges > SHAPE_MAX_EDGES) return true;
		if (FillLoad.most(edges, height) <= SHAPE_MAX_WORK) return false;
		counted += edges;
		if (load == null) load = new FillLoad(width, height);
		else load.clear();
		const l = load;
		for (let c = from; c < to; c++) {
			if (isOutside(c)) continue;
			let x0 = ox + p[d.starts[c] * 5] * scale;
			let y0 = oy - p[d.starts[c] * 5 + 1] * scale;
			const add = (x: number, y: number) => {
				l.add(x0, y0, x, y);
				x0 = x;
				y0 = y;
			};
			for (let i = d.starts[c] * 5 + 5; i < d.starts[c + 1] * 5; i += 5) {
				const x1 = ox + p[i] * scale;
				const y1 = oy - p[i + 1] * scale;
				if (p[i + 4] === 0) {
					add(x1, y1);
				} else {
					const cx = ox + p[i + 2] * scale;
					const cy = oy - p[i + 3] * scale;
					arcPoints(x0, y0, x1, y1, cx, cy, -p[i + 4], arcSteps(Math.hypot(x0 - cx, y0 - cy), p[i + 4], coarse), add);
				}
			}
		}
		return l.work() > SHAPE_MAX_WORK;
	};

	for (const r of d.runs) {
		ctx.globalCompositeOperation = r.dark ? 'source-over' : 'destination-out';
		const s = d.strokes;
		for (let i = r.strokeFrom; i < r.strokeTo;) {
			const w = s[i * 8];
			ctx.lineWidth = Math.max(MIN_STROKE, w * scale);
			ctx.beginPath();
			const from = i;
			let edges = 0;
			for (const end = Math.min(r.strokeTo, i + PATH_MAX_ITEMS); i < end && s[i * 8] === w && edges < STROKE_MAX_EDGES; i++) {
				const k = i * 8;
				const x0 = ox + s[k + 1] * scale;
				const y0 = oy - s[k + 2] * scale;
				let x1 = ox + s[k + 3] * scale;
				const y1 = oy - s[k + 4] * scale;
				const cx = ox + s[k + 5] * scale;
				const cy = oy - s[k + 6] * scale;
				const half = ctx.lineWidth / 2 + (s[k + 7] === 0 ? 0 : 2 * Math.max(Math.hypot(x0 - cx, y0 - cy), Math.hypot(x1 - cx, y1 - cy)));
				if (Math.max(x0, x1) + half < 0 || Math.min(x0, x1) - half > width || Math.max(y0, y1) + half < 0 || Math.min(y0, y1) - half > height) continue;
				// 長さの無い線も、丸い端が出るようにする
				if (s[k + 7] === 0 && x0 === x1 && y0 === y1) x1 += 0.001;
				ctx.moveTo(x0, y0);
				edges += edge(x0, y0, x1, y1, cx, cy, s[k + 7], emitted > ARC_BUDGET);
			}
			if (edges > 0) ctx.stroke();
			seen += i - from;
			if (meter.isFull(edges, edges > 0 ? 1 : 0) && (yield seen / total)) return { complete: false, skipped };
		}

		ctx.beginPath();
		let contours = 0;
		let edges = 0;
		for (let c = r.contourFrom; c < r.contourTo;) {
			// パスを分けるのは図形の間だけ。マクロの形の途中で分けると、継ぎ目に細い線が見える
			let next = c + 1;
			while (next < r.contourTo && d.heads[next] === 0) next++;
			let coarse = emitted > ARC_BUDGET;
			let n = countEdges(c, next, coarse);
			let heavy = isHeavy(c, next, coarse, n);
			if (heavy && !coarse) {
				// 円弧があれば、粗く分けて数え直す
				const fewer = countEdges(c, next, true);
				if (fewer < n) {
					coarse = true;
					n = fewer;
					heavy = isHeavy(c, next, coarse, n);
				}
			}
			if (contours > 0 && (contours >= PATH_MAX_ITEMS || edges + n > PATH_MAX_EDGES)) {
				ctx.fill('nonzero');
				ctx.beginPath();
				if (meter.isFull(edges, 1) && (yield seen / total)) return { complete: false, skipped };
				contours = 0;
				edges = 0;
			}
			if (heavy) {
				skipped++;
			} else {
				for (let k = c; k < next; k++) {
					if (isOutside(k)) continue;
					contours++;
					const from = d.starts[k] * 5;
					const to = d.starts[k + 1] * 5;
					let x0 = ox + p[from] * scale;
					let y0 = oy - p[from + 1] * scale;
					ctx.moveTo(x0, y0);
					for (let i = from + 5; i < to; i += 5) {
						const x1 = ox + p[i] * scale;
						const y1 = oy - p[i + 1] * scale;
						edges += edge(x0, y0, x1, y1, ox + p[i + 2] * scale, oy - p[i + 3] * scale, p[i + 4], coarse);
						x0 = x1;
						y0 = y1;
					}
					ctx.closePath();
				}
			}
			seen += next - c;
			c = next;
			// 画面の外か、塗らない形が続くときも、時計を見る
			const looked = counted + Math.ceil(n / 16) + 1;
			counted = 0;
			if (meter.isFull(0, 0, looked) && (yield seen / total)) {
				if (contours > 0) ctx.fill('nonzero');
				return { complete: false, skipped };
			}
		}
		if (contours > 0) {
			ctx.fill('nonzero');
			if (meter.isFull(edges, 1) && (yield seen / total)) return { complete: false, skipped };
		}
	}
	ctx.globalCompositeOperation = 'source-over';
	return { complete: true, skipped };
}
