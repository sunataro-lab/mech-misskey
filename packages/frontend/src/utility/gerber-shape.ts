/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Gerber の開口（標準の 4 種類とマクロ）の形（Mech-Misskey で追加。mech.16）。
// 形は輪郭の並びで持ち、外側は左回り、穴は右回りにそろえる。どの輪郭も同じ向きなので、
// たくさんの形を 1 つのパスに入れて nonzero で塗れば、重なりも穴も正しい和になる

import type { Affine } from '@/utility/drawing-file.js';

/**
 * 輪郭。[x, y, cx, cy, sweep] の並びで、1 つ目は始点（後ろの 3 つは 0）、2 つ目からは辺の終点。
 * sweep が 0 なら直線、そうでなければ (cx, cy) を中心に sweep [rad] だけ回る円弧（正なら左回り）
 */
export type Contour = number[];

/** マクロの式の、かっこの入れ子の深さの上限 */
export const MACRO_MAX_DEPTH = 20;
/** 穴のあるマクロで、和と差を計算する辺の数の上限 */
export const MACRO_MAX_EDGES = 3000;
/** 和と差の計算で、円 1 周を何本の線分にするか */
export const MACRO_CIRCLE_STEPS = 128;
/** 開口の大きさの上限 [mm] */
export const APERTURE_MAX_SIZE = 1e5;
/** マクロの輪郭（コード 4）の頂点の数の上限（Gerber の仕様の値） */
export const MACRO_MAX_VERTICES = 5000;
/** マクロ 1 つの文の数の上限 */
export const MACRO_MAX_STATEMENTS = 10000;
/** マクロの文 1 つの字数の上限（頂点 5,000 の輪郭が収まる大きさ） */
export const MACRO_MAX_STATEMENT_LENGTH = 200000;
/** マクロの式 1 つの字数の上限 */
export const MACRO_MAX_EXPR_LENGTH = 1000;
/** マクロの式を計算した字数の合計の上限。同じマクロを、数を変えて使った分も足す。短い式も手間が掛かるので、1 つにつき 5 字を足す */
export const MACRO_MAX_EVALUATED = 20000000;
/** マクロの式を何文字計算するごとに、時計を見に戻るか */
const EVAL_CHUNK = 20000;

export type ApertureErrorCode = 'macro' | 'macroDepth' | 'macroHeavy' | 'aperture';

export class ApertureError extends Error {
	constructor(public code: ApertureErrorCode) {
		super(`bad aperture: ${code}`);
	}
}

// ---- 輪郭 ----

export function polygonContour(pts: readonly (readonly [number, number])[]): Contour {
	const c: Contour = [pts[0][0], pts[0][1], 0, 0, 0];
	for (let i = 1; i <= pts.length; i++) {
		const p = pts[i % pts.length];
		c.push(p[0], p[1], 0, 0, 0);
	}
	return c;
}

export function circleContour(cx: number, cy: number, r: number): Contour {
	return [cx + r, cy, 0, 0, 0, cx + r, cy, cx, cy, Math.PI * 2];
}

/** 符号つきの面積（左回りが正） */
export function contourArea(c: Contour): number {
	let a = 0;
	for (let i = 5; i < c.length; i += 5) {
		const x0 = c[i - 5];
		const y0 = c[i - 4];
		// 桁落ちを避けるため、始点から見た三角形で足す
		a += ((x0 - c[0]) * (c[i + 1] - c[1]) - (c[i] - c[0]) * (y0 - c[1])) / 2;
		const s = c[i + 4];
		if (s !== 0) a += (x0 - c[i + 2]) ** 2 / 2 * (s - Math.sin(s)) + (y0 - c[i + 3]) ** 2 / 2 * (s - Math.sin(s));
	}
	return a;
}

export function reverseContour(c: Contour): Contour {
	const n = c.length / 5 - 1;
	const out: Contour = [c[n * 5], c[n * 5 + 1], 0, 0, 0];
	for (let i = n; i >= 1; i--) out.push(c[i * 5 - 5], c[i * 5 - 4], c[i * 5 + 2], c[i * 5 + 3], c[i * 5 + 4] === 0 ? 0 : -c[i * 5 + 4]);
	return out;
}

/** 向きをそろえる。面積の無いものは null */
export function orientContour(c: Contour, hole = false): Contour | null {
	const a = contourArea(c);
	if (!Number.isFinite(a) || a === 0) return null;
	return (a > 0) === hole ? reverseContour(c) : c;
}

/** 回転・裏返し・一様な拡大・移動だけの変換を掛ける。裏返しても輪郭の向きは変えない */
export function transformContour(c: Contour, m: Affine): Contour {
	const mirror = m[0] * m[3] - m[1] * m[2] < 0;
	const src = mirror ? reverseContour(c) : c;
	const out: Contour = new Array(src.length);
	for (let i = 0; i < src.length; i += 5) {
		out[i] = m[0] * src[i] + m[2] * src[i + 1] + m[4];
		out[i + 1] = m[1] * src[i] + m[3] * src[i + 1] + m[5];
		out[i + 2] = m[0] * src[i + 2] + m[2] * src[i + 3] + m[4];
		out[i + 3] = m[1] * src[i + 2] + m[3] * src[i + 3] + m[5];
		out[i + 4] = mirror && src[i + 4] !== 0 ? -src[i + 4] : src[i + 4];
	}
	return out;
}

/**
 * 辺を折れ線の点にする（始点は含まない）。始点と終点で半径が違うときは、間をなめらかにつなぐ
 */
export function arcPoints(x0: number, y0: number, x1: number, y1: number, cx: number, cy: number, sweep: number, n: number, add: (x: number, y: number) => void): void {
	const r0 = Math.hypot(x0 - cx, y0 - cy);
	const r1 = Math.hypot(x1 - cx, y1 - cy);
	const a0 = Math.atan2(y0 - cy, x0 - cx);
	for (let k = 1; k < n; k++) {
		const f = k / n;
		const r = r0 + (r1 - r0) * f;
		add(cx + r * Math.cos(a0 + sweep * f), cy + r * Math.sin(a0 + sweep * f));
	}
	add(x1, y1);
}

export function flattenContour(c: Contour, circleSteps = MACRO_CIRCLE_STEPS): [number, number][] {
	const out: [number, number][] = [[c[0], c[1]]];
	for (let i = 5; i < c.length; i += 5) {
		const s = c[i + 4];
		const n = s === 0 ? 1 : Math.max(1, Math.ceil(Math.abs(s) / (Math.PI * 2) * circleSteps - 1e-9));
		arcPoints(c[i - 5], c[i - 4], c[i], c[i + 1], c[i + 2], c[i + 3], s, n, (x, y) => out.push([x, y]));
	}
	return out;
}

/** 点の集まりを囲む凸多角形（左回り） */
export function convexHull(points: [number, number][]): [number, number][] {
	const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const half = (list: [number, number][]) => {
		const h: [number, number][] = [];
		for (const q of list) {
			while (h.length >= 2) {
				const a = h[h.length - 2];
				const b = h[h.length - 1];
				if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0) break;
				h.pop();
			}
			h.push(q);
		}
		h.pop();
		return h;
	};
	return [...half(p), ...half(p.reverse())];
}

// ---- 標準の開口 ----

function regularPolygon(cx: number, cy: number, dia: number, n: number, deg: number): Contour {
	const pts: [number, number][] = [];
	for (let i = 0; i < n; i++) {
		const a = deg * Math.PI / 180 + i * 2 * Math.PI / n;
		pts.push([cx + dia / 2 * Math.cos(a), cy + dia / 2 * Math.sin(a)]);
	}
	return polygonContour(pts);
}

function rectContour(x0: number, y0: number, x1: number, y1: number): Contour {
	return polygonContour([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
}

function obround(w: number, h: number): Contour {
	if (w === h) return circleContour(0, 0, w / 2);
	const r = Math.min(w, h) / 2;
	const d = Math.abs(w - h) / 2;
	return w > h
		? [-d, -r, 0, 0, 0, d, -r, 0, 0, 0, d, r, d, 0, Math.PI, -d, r, 0, 0, 0, -d, -r, -d, 0, Math.PI]
		: [r, -d, 0, 0, 0, r, d, 0, 0, 0, -r, d, 0, d, Math.PI, -r, -d, 0, 0, 0, r, -d, 0, -d, Math.PI];
}

/**
 * 標準の開口（C・R・O・P）の形。長さは mm に直したもの（scale は 1 単位が何 mm か）。
 * 後ろに数が 2 つあるときは、いまは廃止された四角い穴
 */
export function standardShape(template: string, params: number[], scale: number): Contour[] {
	const fail = (): never => {
		throw new ApertureError('aperture');
	};
	if (params.length === 0 || params.some(v => !Number.isFinite(v))) return fail();
	const p = params.map((v, i) => template === 'P' && (i === 1 || i === 2) ? v : v * scale);
	const outer: Contour[] = [];
	let hole: number[] = [];
	/** 穴が収まる円の直径と、四角い穴の幅・高さの上限 */
	let room = 0;
	if (template === 'C') {
		if (p[0] < 0 || p[0] > APERTURE_MAX_SIZE) return fail();
		// 直径 0 の円は、点や線としてだけ使う
		if (p[0] === 0) return [];
		outer.push(circleContour(0, 0, p[0] / 2));
		room = p[0];
		hole = p.slice(1);
	} else if (template === 'R' || template === 'O') {
		if (!(p[0] > 0 && p[1] > 0 && p[0] <= APERTURE_MAX_SIZE && p[1] <= APERTURE_MAX_SIZE)) return fail();
		outer.push(template === 'R' ? rectContour(-p[0] / 2, -p[1] / 2, p[0] / 2, p[1] / 2) : obround(p[0], p[1]));
		room = Math.min(p[0], p[1]);
		hole = p.slice(2);
	} else {
		if (!(p[0] > 0 && p[0] <= APERTURE_MAX_SIZE && Number.isInteger(p[1]) && p[1] >= 3 && p[1] <= 12)) return fail();
		outer.push(regularPolygon(0, 0, p[0], p[1], p[2] ?? 0));
		room = p[0] * Math.cos(Math.PI / p[1]);
		hole = p.slice(3);
	}
	if (hole.length > 2 || hole.some(v => v < 0)) return fail();
	if (hole.length === 1 && hole[0] > 0) {
		if (hole[0] >= room) return fail();
		outer.push(reverseContour(circleContour(0, 0, hole[0] / 2)));
	} else if (hole.length === 2 && hole[0] > 0 && hole[1] > 0) {
		const fits = template === 'R' ? hole[0] < p[0] && hole[1] < p[1] : Math.hypot(hole[0], hole[1]) < room;
		if (!fits) return fail();
		outer.push(reverseContour(rectContour(-hole[0] / 2, -hole[1] / 2, hole[0] / 2, hole[1] / 2)));
	}
	return outer;
}

// ---- マクロ ----

export type MacroStatement =
	| { kind: 'set'; index: number; expr: string }
	| { kind: 'primitive'; code: number; args: string[] };

export type Macro = {
	statements: MacroStatement[];
	/** 図形の数（描く数の見積もりに使う） */
	primitives: number;
};

/** マクロの文 1 つ（空白を詰める前のもの）を足す */
export function addMacroStatement(macro: Macro, raw: string): void {
	// 0 は注釈。「0 21,…」のように数字で始まることもあるので、空白を詰める前に見る
	if (/^\s*0(?:\D|$)/.test(raw)) return;
	const b = raw.replace(/\s+/g, '');
	if (b === '') return;
	if (macro.statements.length >= MACRO_MAX_STATEMENTS || b.length > MACRO_MAX_STATEMENT_LENGTH) throw new ApertureError('macroHeavy');
	const set = /^\$(\d{1,6})=(.+)$/.exec(b);
	if (set != null) {
		if (set[2].length > MACRO_MAX_EXPR_LENGTH) throw new ApertureError('macroHeavy');
		macro.statements.push({ kind: 'set', index: Number(set[1]), expr: set[2] });
		return;
	}
	const args = b.split(',');
	if (!/^\d{1,3}$/.test(args[0])) throw new ApertureError('macro');
	if (args.some(a => a.length > MACRO_MAX_EXPR_LENGTH)) throw new ApertureError('macroHeavy');
	macro.statements.push({ kind: 'primitive', code: Number(args[0]), args: args.slice(1) });
	macro.primitives++;
}

/** マクロの本体（* で区切った文）を読む */
export function parseMacro(blocks: string[]): Macro {
	const macro: Macro = { statements: [], primitives: 0 };
	for (const b of blocks) addMacroStatement(macro, b);
	return macro;
}

/** マクロの式。+ − x / とかっこ、$n（決まっていなければ 0） */
export function evalMacroExpr(src: string, vars: ReadonlyMap<number, number>): number {
	let i = 0;
	const fail = (): never => {
		throw new ApertureError('macro');
	};
	const number = /(?:\d+\.?\d*|\.\d+)/y;
	const variable = /\$(\d{1,6})/y;
	const unary = (depth: number): number => {
		let sign = 1;
		while (src[i] === '+' || src[i] === '-') {
			if (src[i] === '-') sign = -sign;
			i++;
		}
		if (src[i] === '(') {
			if (depth >= MACRO_MAX_DEPTH) throw new ApertureError('macroDepth');
			i++;
			const v = sum(depth + 1);
			if (src[i] !== ')') return fail();
			i++;
			return sign * v;
		}
		variable.lastIndex = i;
		const m = variable.exec(src);
		if (m != null) {
			i += m[0].length;
			return sign * (vars.get(Number(m[1])) ?? 0);
		}
		number.lastIndex = i;
		const n = number.exec(src);
		if (n == null) return fail();
		i += n[0].length;
		return sign * Number(n[0]);
	};
	const product = (depth: number): number => {
		let v = unary(depth);
		while (src[i] === 'x' || src[i] === 'X' || src[i] === '/') {
			const op = src[i++];
			const w = unary(depth);
			v = op === '/' ? v / w : v * w;
		}
		return v;
	};
	const sum = (depth: number): number => {
		let v = product(depth);
		while (src[i] === '+' || src[i] === '-') {
			const op = src[i++];
			const w = product(depth);
			v = op === '-' ? v - w : v + w;
		}
		return v;
	};
	const v = sum(0);
	if (i !== src.length || !Number.isFinite(v)) return fail();
	return v;
}

type Layer = { on: boolean; contours: Contour[] };

function rotation(deg: number): Affine {
	const a = deg * Math.PI / 180;
	return [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
}

/** 図形 1 つの形。thermal は穴と切り欠きがあるので、和と差を計算した形で返す */
function* primitiveLayer(code: number, v: number[]): Generator<number, Layer | null, boolean> {
	const fail = (): never => {
		throw new ApertureError('macro');
	};
	const place = (on: boolean, list: (Contour | null)[], deg: number, dx = 0, dy = 0): Layer => {
		const m = rotation(deg);
		const at: Affine = [m[0], m[1], m[2], m[3], m[0] * dx + m[2] * dy, m[1] * dx + m[3] * dy];
		return { on, contours: list.filter(c => c != null).map(c => transformContour(c, at)) };
	};
	const need = (min: number, max: number) => {
		if (v.length < min || v.length > max) fail();
	};
	switch (code) {
		case 1: {
			need(4, 5);
			if (v[1] < 0) return fail();
			return place(v[0] !== 0, [orientContour(circleContour(v[2], v[3], v[1] / 2))], v[4] ?? 0);
		}
		case 2:
		case 20: {
			need(7, 7);
			if (v[1] < 0) return fail();
			const dx = v[4] - v[2];
			const dy = v[5] - v[3];
			const l = Math.hypot(dx, dy);
			if (l === 0) return null;
			const nx = -dy / l * v[1] / 2;
			const ny = dx / l * v[1] / 2;
			return place(v[0] !== 0, [orientContour(polygonContour([[v[2] - nx, v[3] - ny], [v[4] - nx, v[5] - ny], [v[4] + nx, v[5] + ny], [v[2] + nx, v[3] + ny]]))], v[6]);
		}
		case 21: {
			need(6, 6);
			if (v[1] < 0 || v[2] < 0) return fail();
			return place(v[0] !== 0, [orientContour(rectContour(v[3] - v[1] / 2, v[4] - v[2] / 2, v[3] + v[1] / 2, v[4] + v[2] / 2))], v[5]);
		}
		case 22: {
			need(6, 6);
			if (v[1] < 0 || v[2] < 0) return fail();
			return place(v[0] !== 0, [orientContour(rectContour(v[3], v[4], v[3] + v[1], v[4] + v[2]))], v[5]);
		}
		case 4: {
			const n = v[1];
			if (!Number.isInteger(n) || n < 2 || n > MACRO_MAX_VERTICES || (v.length !== 2 + (n + 1) * 2 && v.length !== 3 + (n + 1) * 2)) return fail();
			const pts: [number, number][] = [];
			// 最後の点は始点と同じ
			for (let i = 0; i < n; i++) pts.push([v[2 + i * 2], v[3 + i * 2]]);
			return place(v[0] !== 0, [orientContour(polygonContour(pts))], v[4 + n * 2] ?? 0);
		}
		case 5: {
			need(5, 6);
			if (!Number.isInteger(v[1]) || v[1] < 3 || v[1] > 12 || v[4] < 0) return fail();
			return place(v[0] !== 0, [orientContour(regularPolygon(v[2], v[3], v[4], v[1], 0))], v[5] ?? 0);
		}
		case 6: {
			// 同心円と十字（廃止された図形）
			need(9, 9);
			const [x, y, dia, thick, gap, max, crossWidth, crossLength, deg] = v;
			if (dia < 0 || thick <= 0 || gap < 0 || max < 0 || crossWidth < 0 || crossLength < 0) return fail();
			const list: (Contour | null)[] = [];
			for (let i = 0, d = dia; i < Math.min(max, 200) && d > 0; i++, d -= 2 * (thick + gap)) {
				list.push(orientContour(circleContour(0, 0, d / 2)));
				if (d - 2 * thick > 0) list.push(orientContour(circleContour(0, 0, d / 2 - thick), true));
			}
			list.push(orientContour(rectContour(-crossLength / 2, -crossWidth / 2, crossLength / 2, crossWidth / 2)));
			list.push(orientContour(rectContour(-crossWidth / 2, -crossLength / 2, crossWidth / 2, crossLength / 2)));
			return place(true, list, deg, x, y);
		}
		case 7: {
			need(5, 6);
			const [x, y, outer, inner, gap] = v;
			if (!(outer > inner) || inner < 0 || gap < 0 || gap >= outer / Math.SQRT2) return fail();
			const layers: Layer[] = [{ on: true, contours: [circleContour(0, 0, outer / 2)] }];
			if (inner > 0) layers.push({ on: false, contours: [circleContour(0, 0, inner / 2)] });
			if (gap > 0) {
				layers.push({ on: false, contours: [rectContour(-outer, -gap / 2, outer, gap / 2)] });
				layers.push({ on: false, contours: [rectContour(-gap / 2, -outer, gap / 2, outer)] });
			}
			return place(true, yield* combineLayers(layers), v[5] ?? 0, x, y);
		}
		default: return fail();
	}
}

/**
 * 図形を順に足し（on）引き（off）した結果を、重ならない台形の並びにする。
 * 全部の頂点と交点の高さで水平に切り、切った帯の中で、左から順に中か外かを決める
 */
export function* combineLayers(layers: Layer[]): Generator<number, Contour[], boolean> {
	type Edge = { x0: number; y0: number; x1: number; y1: number; dir: number; layer: number };
	const edges: Edge[] = [];
	layers.forEach((l, layer) => {
		for (const c of l.contours) {
			const pts = flattenContour(c);
			for (let i = 1; i < pts.length; i++) {
				const [ax, ay] = pts[i - 1];
				const [bx, by] = pts[i];
				if (ay === by) continue;
				edges.push(ay < by ? { x0: ax, y0: ay, x1: bx, y1: by, dir: 1, layer } : { x0: bx, y0: by, x1: ax, y1: ay, dir: -1, layer });
			}
			if (edges.length > MACRO_MAX_EDGES) throw new ApertureError('macroHeavy');
		}
	});
	edges.sort((a, b) => a.y0 - b.y0);
	const xAt = (e: Edge, y: number) => e.x0 + (e.x1 - e.x0) * ((y - e.y0) / (e.y1 - e.y0));

	const ys: number[] = [];
	for (const e of edges) ys.push(e.y0, e.y1);
	for (let i = 0; i < edges.length; i++) {
		const a = edges[i];
		for (let j = i + 1; j < edges.length && edges[j].y0 < a.y1; j++) {
			const b = edges[j];
			const lo = b.y0;
			const hi = Math.min(a.y1, b.y1);
			const d0 = xAt(a, lo) - xAt(b, lo);
			const d1 = xAt(a, hi) - xAt(b, hi);
			if (d0 * d1 < 0) ys.push(lo + (hi - lo) * (d0 / (d0 - d1)));
		}
		if (ys.length > MACRO_MAX_EDGES * 10) throw new ApertureError('macroHeavy');
		if (i % 64 === 63 && (yield 0)) throw new ApertureError('macroHeavy');
	}
	ys.sort((a, b) => a - b);
	const span = ys.length > 0 ? ys[ys.length - 1] - ys[0] : 0;

	const out: Contour[] = [];
	type Open = { left: Edge; right: Edge; y0: number; y1: number };
	let open = new Map<Edge, Open>();
	const close = (o: Open) => {
		const c = orientContour(polygonContour([[xAt(o.left, o.y0), o.y0], [xAt(o.right, o.y0), o.y0], [xAt(o.right, o.y1), o.y1], [xAt(o.left, o.y1), o.y1]]));
		if (c != null) out.push(c);
	};
	let prev = ys[0];
	let from = 0;
	let work = 0;
	const winding = new Int32Array(layers.length);
	for (let k = 1; k < ys.length; k++) {
		if (work > 100000) {
			work = 0;
			if (yield 0) throw new ApertureError('macroHeavy');
		}
		const y = ys[k];
		if (y - prev <= span * 1e-12) continue;
		const mid = (prev + y) / 2;
		while (from < edges.length && edges[from].y1 <= prev) from++;
		const cut: { e: Edge; x: number }[] = [];
		for (let i = from; i < edges.length && edges[i].y0 < mid; i++) if (edges[i].y1 > mid) cut.push({ e: edges[i], x: xAt(edges[i], mid) });
		cut.sort((a, b) => a.x - b.x);
		work += edges.length + cut.length * layers.length;
		winding.fill(0);
		let inside = false;
		let left: Edge | null = null;
		const next = new Map<Edge, Open>();
		for (const { e } of cut) {
			winding[e.layer] += e.dir;
			let now = false;
			for (let l = layers.length - 1; l >= 0; l--) {
				if (winding[l] === 0) continue;
				now = layers[l].on;
				break;
			}
			if (now === inside) continue;
			inside = now;
			if (now) {
				left = e;
			} else if (left != null) {
				// 上の帯と左右の辺が同じなら、1 つの台形につなげる
				const o = open.get(left);
				if (o != null && o.right === e && o.y1 === prev) {
					o.y1 = y;
					open.delete(left);
					next.set(left, o);
				} else {
					next.set(left, { left, right: e, y0: prev, y1: y });
				}
			}
		}
		for (const o of open.values()) close(o);
		open = next;
		prev = y;
	}
	for (const o of open.values()) close(o);
	return out;
}

/** マクロの式を計算した字数と、最後に時計を見たときのその値。1 つのファイルの中で使い回す */
export type MacroMeter = { evaluated: number; rested: number };

/** マクロの形。params は AD で渡された数、scale は 1 単位が何 mm か */
export function* macroShape(macro: Macro, params: number[], scale: number, meter: MacroMeter = { evaluated: 0, rested: 0 }): Generator<number, Contour[], boolean> {
	const vars = new Map<number, number>(params.map((v, i) => [i + 1, v]));
	const layers: Layer[] = [];
	const evaluate = (expr: string) => {
		meter.evaluated += expr.length + 5;
		if (meter.evaluated > MACRO_MAX_EVALUATED) throw new ApertureError('macroHeavy');
		return evalMacroExpr(expr, vars);
	};
	for (const s of macro.statements) {
		if (meter.evaluated - meter.rested > EVAL_CHUNK) {
			meter.rested = meter.evaluated;
			if (yield 0) throw new ApertureError('macroHeavy');
		}
		if (s.kind === 'set') {
			vars.set(s.index, evaluate(s.expr));
			continue;
		}
		const layer = yield* primitiveLayer(s.code, s.args.map(evaluate));
		// まだ何も無いところから引いても、変わらない
		if (layer == null || layer.contours.length === 0 || (!layer.on && layers.length === 0)) continue;
		layers.push(layer);
		if (layers.length % 16 === 0 && (yield 0)) throw new ApertureError('macroHeavy');
	}
	const contours = layers.some(l => !l.on) ? yield* combineLayers(layers) : layers.flatMap(l => l.contours);
	const m: Affine = [scale, 0, 0, scale, 0, 0];
	const out = contours.map(c => transformContour(c, m));
	for (const c of out) {
		for (let i = 0; i < c.length; i += 5) {
			if (!(Math.abs(c[i]) <= APERTURE_MAX_SIZE && Math.abs(c[i + 1]) <= APERTURE_MAX_SIZE)) throw new ApertureError('aperture');
		}
	}
	return out;
}
