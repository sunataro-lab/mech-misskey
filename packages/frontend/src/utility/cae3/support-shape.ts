/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 選んだ三角形を、もとの形（平面・円筒・円すい・球・そのほかの曲面）ごとに分ける（Mech-Misskey で追加）。
// STL は曲面の種類を持たないが、頂点はもとの面の上にある。頂点が全部、座標の丸めの範囲で 1 つの円筒などに乗るかを当てはめで見る

import type { Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';

/**
 * なめらかにつながっているとみなす、隣の三角形どうしの角度の上限 [°]。正七角形（隣との角度 51.4°）より細かい多角形は円とみなし、
 * 正六角形（60°）や直方体の角は、角として残す
 */
export const SMOOTH_TURN = 52;

/** 単精度の座標の丸め（最後の桁の半分）の割合 */
export const ROUND = 2 ** -24;

//#region 座標の丸め

/** far は座標の絶対値の最大 [mm]。width は、10 進数で書かれた桁から分かる座標ごとの丸めの幅（最後の桁の半分）[mm]。分からなければ null */
export type Rounding = { far: number; width: Float32Array | null };

/** 小数の桁と有効数字の、試す範囲。これより少ない桁で書けるものは、切りのよい寸法とみなす */
const DECIMALS = [3, 7];
const DIGITS = [5, 7];

/** 桁を見分けるのに使う、違う値の数の上限 */
const VALUES = 2000;

/** 偶然その桁で書けてしまう割合の上限（10 の何乗分の 1 か） */
const CHANCE = 6;

/**
 * 小数の最後の桁がこれ [mm] より粗ければ、m で書いた切りのよい寸法（20 mm を 0.020 など）かもしれない。
 * m の小数 4 桁が 0.1 mm、inch の小数 3 桁が 0.025 mm なので、その間に置く。細かい桁では、切りのよい寸法を丸めとみなしても、支えの判定は変わらない
 */
const COARSE = 0.05;

/** 曲面を分けた辺とみなす、隣の面との折れ角の範囲の余弦（2〜44°）と、曲面があるとみなす面の数 */
const BEND = [Math.cos(44 * Math.PI / 180), Math.cos(2 * Math.PI / 180)];
const BENT = 3;

/** 曲面を分けた帯らしい面の数。1 つの平らな面の三角形をまとめ、2 つ以上の面と、曲面を分けたくらいに折れて隣り合うものを数える（面取りは、ふつう片側しか当たらない） */
function bentFaces(s: Cae3Shape): number {
	const nv = s.vertices.length / 3;
	const up = Int32Array.from(s.area, (_, i) => i);
	const root = (i: number) => {
		while (up[i] !== i) i = up[i] = up[up[i]];
		return i;
	};
	const first = new Map<number, number>();
	const bends: [number, number][] = [];
	for (let t = 0; t < s.area.length; t++) {
		if (s.area[t] === 0) continue;
		for (let k = 0; k < 3; k++) {
			const a = s.tri[3 * t + k]; const b = s.tri[3 * t + (k + 1) % 3];
			const key = Math.min(a, b) * nv + Math.max(a, b);
			const o = first.get(key);
			if (o == null) {
				first.set(key, t);
				continue;
			}
			const c = s.normal[3 * t] * s.normal[3 * o] + s.normal[3 * t + 1] * s.normal[3 * o + 1] + s.normal[3 * t + 2] * s.normal[3 * o + 2];
			if (c >= BEND[1]) up[root(t)] = root(o);
			else if (c > BEND[0]) bends.push([t, o]);
		}
	}
	const near = new Map<number, Set<number>>();
	for (const pair of bends) {
		const [a, b] = pair.map(root);
		for (const [f, g] of [[a, b], [b, a]]) {
			const own = near.get(f) ?? new Set<number>();
			near.set(f, own.add(g));
		}
	}
	return [...near.values()].filter(g => g.size >= 2).length;
}

const rounded = new WeakMap<Cae3Shape, Rounding>();

/** 全部の座標が、小数 k 桁か有効数字 n 桁で書いたものを単精度で読んだ値かを見て、丸めの幅を決める */
export function roundingOf(s: Cae3Shape): Rounding {
	const known = rounded.get(s);
	if (known != null) return known;
	const v = s.vertices;
	let far = 0;
	for (let i = 0; i < v.length; i++) far = Math.max(far, Math.abs(v[i]));
	const top = (x: number) => Math.floor(Math.log10(x) + 1e-9);
	const steps = {
		decimal: (_: number, k: number) => 10 ** -k,
		digit: (x: number, n: number) => 10 ** (top(x) + 1 - n),
	};
	/** 全部の座標が書ける、いちばん少ない桁。無ければ null */
	const fewest = (step: (x: number, n: number) => number, max: number): number | null => {
		let n = 0;
		for (let i = 0; i < v.length; i++) {
			const x = Math.abs(v[i] / s.scale);
			if (x === 0) continue;
			for (; n <= max; n++) {
				// 割り算は 10 の整数乗で行う（0.001 などは 2 進数でちょうどにならないため）
				const u = Math.round(1 / step(x, n));
				const near = u >= 1 ? Math.round(x * u) / u : Math.round(x / step(x, n)) * step(x, n);
				if (Math.abs(x - near) <= 1.001 * ROUND * x) break;
			}
			if (n > max) return null;
		}
		return n;
	};
	const k = fewest(steps.decimal, DECIMALS[1]);
	const n = fewest(steps.digit, DIGITS[1]);
	const values = new Set<number>();
	for (let i = 0; i < v.length && values.size < VALUES; i++) if (v[i] !== 0) values.add(Math.abs(v[i] / s.scale));
	/**
	 * 切りのよい寸法でなく、丸めた座標らしいか。次のどちらかなら、丸めとみなす。
	 * - 違う値が 16 以上あり、最後の桁が 0 と 5 以外のものが半分以上ある（丸めた座標なら 8 割ほどになる）
	 * - 曲面を分けた帯がある（切りのよい寸法だけでは、円の上の点を書けない）
	 */
	const uneven = (digits: number) => {
		const half = 10 ** (digits - 1) * 2;
		const odd = [...values].filter(x => Math.abs(x * half - Math.round(x * half)) > 0.1).length;
		return values.size >= 16 && odd >= 0.5 * values.size || bentFaces(s) >= BENT;
	};
	let best: { step: (x: number) => number; sum: number } | null = null;
	for (const [step, digits, least] of [[steps.decimal, k, DECIMALS[0]], [steps.digit, n, DIGITS[0]]] as const) {
		if (digits == null || digits < least) continue;
		if (step === steps.decimal && 10 ** -digits * s.scale > COARSE && !uneven(digits)) continue;
		let chance = 0; let sum = 0;
		for (const x of values) {
			const l = Math.log10(step(x, digits));
			sum += l;
			chance += Math.max(0, l - Math.log10(2 * ROUND * x));
		}
		// 両方で書けるときは、粗いほうで書かれたとみなす
		if (chance >= CHANCE && (best == null || sum > best.sum)) best = { step: x => step(x, digits), sum };
	}
	const step = best?.step;
	const width = step == null ? null : Float32Array.from(v, x => step(Math.max(Math.abs(x) / s.scale, 1e-30)) / 2 * s.scale);
	const out = { far, width };
	rounded.set(s, out);
	return out;
}

/** 頂点 v の丸めで、向き m（単位ベクトル）へどれだけ動きうるか [mm]。単精度の丸めは含まない */
export function writtenSlip(r: Rounding, v: number, m: ArrayLike<number>): number {
	return r.width == null ? 0 : Math.abs(m[0]) * r.width[3 * v] + Math.abs(m[1]) * r.width[3 * v + 1] + Math.abs(m[2]) * r.width[3 * v + 2];
}

//#endregion

/** 円筒などの上の平らな面を、円を分けたものとみなす幅の上限（ほかの分割の幅に対する割合）。これより広い面は、削った平面とみなす */
const WIDE = 3.2;

/** 面の真ん中が、もとの曲面からこれ（乗っているとみなす距離の何倍か）より離れていなければ、広すぎるかを見ない。細かく分けた面は、隣どうしが丸めの範囲で 1 つの平面にまとまるため */
const FINE = 10;

/** 円とみなすのに要る、違う向きの頂点の数 */
const STEPS = 4;

/** 当てはめを試す、始まりの面の数の上限 */
const SEEDS = 300;

/** 円筒・円すい（axis）か、球（ball） */
export type RoundShape = {
	kind: 'axis' | 'ball';
	/** 軸の上の点か、球の中心 [mm] */
	c: Vec3;
	/** 軸の向き。法線は cos × 軸から離れる向き − sin × a（円筒なら cos = 1、sin = 0） */
	a: Vec3;
	cos: number;
	sin: number;
	/** 頂点の丸めで動きうる量。1 組 7 つ: 軸の傾き 3 つ [rad]・中心のずれ 3 つ [mm]・sin の変わる量 */
	slack: Float64Array;
};

export type SupportPart =
	| { kind: 'round'; tris: number[]; shape: RoundShape }
	/** motion は、面が変わらない剛体の動き（移動 3 つと角速度 3 つ。原点まわり）。分からなければ null */
	| { kind: 'curve'; tris: number[]; motion: number[] | null }
	/** 2 枚以上の三角形でできた平らな面。normal は面としての法線 */
	| { kind: 'flat'; tris: number[]; normal: Vec3 };

/** 同じ平面の三角形を合わせた面 */
type Facets = {
	/** 選んだ三角形 */
	source: Int32Array;
	/** 選んだ三角形（tris の順）→ 面。面積 0 なら −1 */
	of: Int32Array;
	tris: number[][];
	vertices: number[][];
	normal: Vec3[];
	middle: Vec3[];
	area: number[];
	/** 辺の向こうの面と、なめらかにつながっているか */
	next: Map<number, boolean>[];
};

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const at = (s: Cae3Shape, v: number): Vec3 => [s.vertices[3 * v], s.vertices[3 * v + 1], s.vertices[3 * v + 2]];
const unit = (a: Vec3): Vec3 => {
	const l = Math.hypot(a[0], a[1], a[2]);
	return [a[0] / l, a[1] / l, a[2] / l];
};

/** a に垂直な、互いに垂直な単位ベクトル 2 つ */
function sides(a: Vec3): [Vec3, Vec3] {
	const e: Vec3 = Math.abs(a[0]) <= Math.abs(a[1]) && Math.abs(a[0]) <= Math.abs(a[2]) ? [1, 0, 0] : Math.abs(a[1]) <= Math.abs(a[2]) ? [0, 1, 0] : [0, 0, 1];
	const u = unit(cross(a, e));
	return [u, cross(a, u)];
}

/** 対称な行列の固有値と固有ベクトル（ヤコビ法）。v の列が固有ベクトル */
export function jacobiEigen(a: number[][]): { values: number[]; vectors: number[][] } {
	const n = a.length;
	const m = a.map(r => [...r]);
	const v: number[][] = m.map((_, i) => m.map((__, j) => (i === j ? 1 : 0)));
	for (let sweep = 0; sweep < 60; sweep++) {
		let off = 0; let diag = 0;
		for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i === j) diag += m[i][i] ** 2; else off += m[i][j] ** 2;
		if (off <= 1e-30 * diag || off === 0) break;
		for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
			if (m[p][q] === 0) continue;
			const th = (m[q][q] - m[p][p]) / (2 * m[p][q]);
			const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.hypot(th, 1));
			const c = 1 / Math.hypot(t, 1); const s = t * c;
			for (let k = 0; k < n; k++) {
				const x = m[k][p]; const y = m[k][q];
				m[k][p] = c * x - s * y; m[k][q] = s * x + c * y;
			}
			for (let k = 0; k < n; k++) {
				const x = m[p][k]; const y = m[q][k];
				m[p][k] = c * x - s * y; m[q][k] = s * x + c * y;
			}
			for (let k = 0; k < n; k++) {
				const x = v[k][p]; const y = v[k][q];
				v[k][p] = c * x - s * y; v[k][q] = s * x + c * y;
			}
		}
	}
	return { values: m.map((r, i) => r[i]), vectors: v };
}

/** 固有値が k 番目に小さい固有ベクトル */
function smallest(a: number[][]): number[] {
	const e = jacobiEigen(a);
	const i = e.values.indexOf(Math.min(...e.values));
	return e.vectors.map(r => r[i]);
}

/** 点 p での外向き（か内向き）の単位法線。軸や中心の上なら false */
export function roundNormal(r: RoundShape, p: ArrayLike<number>, out: Vec3): boolean {
	let x = p[0] - r.c[0]; let y = p[1] - r.c[1]; let z = p[2] - r.c[2];
	if (r.kind === 'axis') {
		const h = x * r.a[0] + y * r.a[1] + z * r.a[2];
		x -= h * r.a[0]; y -= h * r.a[1]; z -= h * r.a[2];
	}
	const l = Math.sqrt(x * x + y * y + z * z);
	if (!(l > 0)) return false;
	const k = r.cos / l;
	out[0] = k * x - r.sin * r.a[0]; out[1] = k * y - r.sin * r.a[1]; out[2] = k * z - r.sin * r.a[2];
	return true;
}

//#region 平らな面に分ける

/** 3 点を通る平面。has は、頂点が丸めの範囲でその上にあるか。height は、3 点の三角形のいちばん短い高さ */
type Plane = { height: number; has: (v: number) => boolean };

/** 平面を延ばした先では、3 点の丸めが何倍にも効く。点と 3 点の丸めの重みの和がこれを超える所は、乗っているかを決めない */
const REACH = 12;

/** 頂点 3 つを通る平面。一直線に並んでいれば null。m は向きのめやす */
function planeOf(s: Cae3Shape, written: Rounding, corner: number[], m: Vec3): Plane | null {
	const [p, q, r] = corner.map(v => at(s, v));
	const u = q.map((v, d) => v - p[d]); const w = r.map((v, d) => v - p[d]);
	const c = cross(u, w);
	const twice = Math.hypot(...c);
	if (!(twice > 0)) return null;
	const edge = Math.max(Math.hypot(...u), Math.hypot(...w), Math.hypot(u[0] - w[0], u[1] - w[1], u[2] - w[2]));
	const k = dot(c, m) < 0 ? -twice : twice;
	const n = c.map(v => v / k) as Vec3;
	// 点の重心座標
	const gu = cross(w, n).map(v => v / k); const gw = cross(n, u).map(v => v / k);
	const [hp, hq, hr] = corner.map(v => writtenSlip(written, v, n));
	const top = Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
	return {
		height: twice / edge,
		has: v => {
			const x = 3 * v;
			const [x0, x1, x2] = [s.vertices[x], s.vertices[x + 1], s.vertices[x + 2]];
			const d = [x0 - p[0], x1 - p[1], x2 - p[2]];
			const lu = Math.abs(dot(gu, d)); const lw = Math.abs(dot(gw, d)); const lp = Math.abs(1 - dot(gu, d) - dot(gw, d));
			const reach = 1 + lu + lw + lp;
			const slip = ROUND * (Math.abs(n[0] * x0) + Math.abs(n[1] * x1) + Math.abs(n[2] * x2) + top);
			return reach <= REACH && Math.abs(dot(n, d)) <= 2 * slip * reach + writtenSlip(written, v, n) + lu * hq + lw * hr + lp * hp;
		},
	};
}

/** 三角形の集まり own の頂点から、離れた 3 つを選んだ平面。高さが height からあまり広がらないか、乗らない頂点があれば null（もう広げない） */
function widerPlane(s: Cae3Shape, written: Rounding, own: number[], m: Vec3, height: number): Plane | null {
	const list = [...new Set(own.flatMap(t => [s.tri[3 * t], s.tri[3 * t + 1], s.tri[3 * t + 2]]))];
	const farthest = (size: (x: Vec3) => number) => {
		let best = list[0]; let most = -1;
		for (const v of list) {
			const l = size(at(s, v));
			if (l > most) [best, most] = [v, l];
		}
		return best;
	};
	const from = (o: Vec3) => (x: Vec3) => Math.hypot(x[0] - o[0], x[1] - o[1], x[2] - o[2]);
	const a = farthest(from(at(s, list[0])));
	const b = farthest(from(at(s, a)));
	const [p, q] = [at(s, a), at(s, b)];
	const line: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
	const c = farthest(x => Math.hypot(...cross([x[0] - p[0], x[1] - p[1], x[2] - p[2]], line)));
	const plane = planeOf(s, written, [a, b, c], m);
	return plane != null && plane.height > 1.5 * height && list.every(plane.has) ? plane : null;
}

function makeFacets(s: Cae3Shape, tris: Int32Array): Facets {
	const nv = s.vertices.length / 3;
	const n = tris.length;
	const written = roundingOf(s);
	/** 辺の向こうの三角形（tris の順の番号）。3 つ以上が共有する辺は −1 */
	const beside = new Int32Array(3 * n).fill(-1);
	const seen = new Map<number, number>();
	for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
		const a = s.tri[3 * tris[i] + k]; const b = s.tri[3 * tris[i] + (k + 1) % 3];
		const key = Math.min(a, b) * nv + Math.max(a, b);
		const e = seen.get(key);
		if (e == null) {
			seen.set(key, 3 * i + k);
		} else if (e >= 0 && beside[e] < 0) {
			beside[e] = i;
			beside[3 * i + k] = (e / 3) | 0;
		} else {
			if (e >= 0) {
				beside[3 * beside[e] + [0, 1, 2].find(q => beside[3 * beside[e] + q] === ((e / 3) | 0))!] = -1;
				beside[e] = -1;
			}
			seen.set(key, -1);
		}
	}
	const f: Facets = { source: tris, of: new Int32Array(n).fill(-1), tris: [], vertices: [], normal: [], middle: [], area: [], next: [] };
	const order = Array.from({ length: n }, (_, i) => i).filter(i => s.area[tris[i]] > 0).sort((a, b) => s.area[tris[b]] - s.area[tris[a]]);
	for (const first of order) {
		if (f.of[first] >= 0) continue;
		const id = f.tris.length;
		const t0 = tris[first];
		const m: Vec3 = [s.normal[3 * t0], s.normal[3 * t0 + 1], s.normal[3 * t0 + 2]];
		let plane = planeOf(s, written, [s.tri[3 * t0], s.tri[3 * t0 + 1], s.tri[3 * t0 + 2]], m);
		f.of[first] = id;
		const queue = [first];
		while (plane != null) {
			const { has } = plane;
			const before = queue.length;
			for (let k = 0; k < queue.length; k++) for (let e = 0; e < 3; e++) {
				const j = beside[3 * queue[k] + e];
				if (j < 0 || f.of[j] >= 0) continue;
				const t = tris[j];
				if (!(s.area[t] > 0) || s.normal[3 * t] * m[0] + s.normal[3 * t + 1] * m[1] + s.normal[3 * t + 2] * m[2] < 0.5) continue;
				if (!has(s.tri[3 * t]) || !has(s.tri[3 * t + 1]) || !has(s.tri[3 * t + 2])) continue;
				f.of[j] = id;
				queue.push(j);
			}
			if (queue.length === before) break;
			// 集めた頂点のうち、広く離れた 3 つで平面を決め直して、先へ広げる
			plane = widerPlane(s, written, queue.map(i => tris[i]), m, plane.height);
		}
		const sum: Vec3 = [0, 0, 0]; const mid: Vec3 = [0, 0, 0];
		let area = 0;
		const own = new Set<number>();
		for (const i of queue) {
			const t = tris[i];
			area += s.area[t];
			for (let d = 0; d < 3; d++) sum[d] += s.area[t] * s.normal[3 * t + d];
			for (let c = 0; c < 3; c++) {
				own.add(s.tri[3 * t + c]);
				for (let d = 0; d < 3; d++) mid[d] += s.area[t] / 3 * s.vertices[3 * s.tri[3 * t + c] + d];
			}
		}
		f.tris.push(queue);
		f.vertices.push([...own]);
		f.normal.push(unit(sum));
		f.middle.push([mid[0] / area, mid[1] / area, mid[2] / area]);
		f.area.push(area);
		f.next.push(new Map());
	}
	const limit = Math.cos(SMOOTH_TURN * Math.PI / 180);
	const link = (i: number, j: number) => {
		const [a, b] = [f.of[i], f.of[j]];
		if (a === b) return;
		const smooth = s.normal[3 * tris[i]] * s.normal[3 * tris[j]] + s.normal[3 * tris[i] + 1] * s.normal[3 * tris[j] + 1] + s.normal[3 * tris[i] + 2] * s.normal[3 * tris[j] + 2] >= limit;
		f.next[a].set(b, smooth || f.next[a].get(b) === true);
		f.next[b].set(a, smooth || f.next[b].get(a) === true);
	};
	const passed = new Uint8Array(n);
	for (let i = 0; i < n; i++) {
		if (f.of[i] >= 0) {
			for (let e = 0; e < 3; e++) if (beside[3 * i + e] > i && f.of[beside[3 * i + e]] >= 0) link(i, beside[3 * i + e]);
		} else if (passed[i] === 0) {
			// 面積 0 の三角形は通り抜ける
			passed[i] = 1;
			const queue = [i];
			const rim: number[] = [];
			for (let k = 0; k < queue.length; k++) for (let e = 0; e < 3; e++) {
				const j = beside[3 * queue[k] + e];
				if (j < 0) continue;
				if (f.of[j] >= 0) {
					rim.push(j);
				} else if (passed[j] === 0) {
					passed[j] = 1;
					queue.push(j);
				}
			}
			for (let a = 0; a < rim.length; a++) for (let b = a + 1; b < Math.min(rim.length, a + 8); b++) link(rim[a], rim[b]);
		}
	}
	return f;
}

/** 面の集まり list を、つながったものごとに分ける。any でなければ、なめらかなつながりだけをたどる */
function connected(f: Facets, list: number[], any = false): number[][] {
	const left = new Set(list);
	const out: number[][] = [];
	for (const first of list) {
		if (!left.delete(first)) continue;
		const group = [first];
		for (let k = 0; k < group.length; k++) for (const [j, smooth] of f.next[group[k]]) if ((smooth || any) && left.delete(j)) group.push(j);
		out.push(group);
	}
	return out;
}

//#endregion

//#region 円筒・円すい・球の当てはめ

/** 点の座標（中心 o を引き、大きさ size で割ったもの）と、乗っているとみなす距離 tol */
type Cloud = { p: Float64Array; o: Vec3; size: number; tol: number; round: number };

function cloudOf(s: Cae3Shape, vertices: number[]): Cloud {
	const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
	const written = roundingOf(s);
	let far = 0; let width = 0;
	for (const v of vertices) for (let d = 0; d < 3; d++) {
		const x = s.vertices[3 * v + d];
		lo[d] = Math.min(lo[d], x); hi[d] = Math.max(hi[d], x);
		far = Math.max(far, Math.abs(x));
		if (written.width != null) width = Math.max(width, written.width[3 * v + d]);
	}
	const o = lo.map((x, d) => (x + hi[d]) / 2) as Vec3;
	const size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
	const p = new Float64Array(3 * vertices.length);
	vertices.forEach((v, i) => {
		for (let d = 0; d < 3; d++) p[3 * i + d] = (s.vertices[3 * v + d] - o[d]) / size;
	});
	const round = 4 * ROUND * far / size;
	// CAD の近似や、有効数字 6 桁で書いてから動かした分まで。書かれた桁が分かれば、3 つの座標の丸めが重なった分（√3 倍）も入れる
	const tol = Math.max(round, Math.min(1e-5 * written.far / size, 1e-3), Math.min(round + 2 * width / size, 5e-3));
	return { p, o, size, round, tol };
}

/** 対称な正定値の行列の連立方程式（ガウスの消去法）。解けなければ null */
function solveSmall(a: number[][], b: number[], damp: number): number[] | null {
	const n = b.length;
	const m = a.map((r, i) => [...r.map((v, j) => (i === j ? v * (1 + damp) + 1e-300 : v)), b[i]]);
	for (let k = 0; k < n; k++) {
		let best = k;
		for (let i = k + 1; i < n; i++) if (Math.abs(m[i][k]) > Math.abs(m[best][k])) best = i;
		[m[k], m[best]] = [m[best], m[k]];
		if (!(Math.abs(m[k][k]) > 0)) return null;
		for (let i = k + 1; i < n; i++) {
			const q = m[i][k] / m[k][k];
			for (let j = k; j <= n; j++) m[i][j] -= q * m[k][j];
		}
	}
	const x = new Array<number>(n).fill(0);
	for (let k = n - 1; k >= 0; k--) {
		let v = m[k][n];
		for (let j = k + 1; j < n; j++) v -= m[k][j] * x[j];
		x[k] = v / m[k][k];
	}
	return x.every(Number.isFinite) ? x : null;
}

/** 当てはめに使う点の数の上限 */
const SAMPLE = 600;

/** 0〜total − 1 から、かたよりなく SAMPLE 個までを選ぶ（頂点は規則的に並んでいるので、等間隔には取らない） */
function sampled(total: number): number[] {
	if (total <= SAMPLE) return Array.from({ length: total }, (_, i) => i);
	return Array.from({ length: SAMPLE }, (_, i) => Math.floor((i * 0.6180339887498949 % 1) * total));
}

/** 当てはめの途中の形（Cloud の座標）。軸の向き a・軸の上の点 c・z = 0 での半径 r・z に対する半径の傾き k。球なら a と k は使わない */
type Guess = { a: Vec3; c: Vec3; r: number; k: number };

/** 点からの距離（符号付き）を out に入れ、傾き（軸の傾き 2・中心のずれ 2・半径・半径の傾き。球は中心 3・半径）を row に入れる */
function residual(g: Guess, ball: boolean, uv: [Vec3, Vec3], p: Float64Array, i: number, row: number[] | null): number {
	const x = p[3 * i] - g.c[0]; const y = p[3 * i + 1] - g.c[1]; const z = p[3 * i + 2] - g.c[2];
	if (ball) {
		const l = Math.sqrt(x * x + y * y + z * z);
		if (row != null) {
			row[0] = -x / l; row[1] = -y / l; row[2] = -z / l; row[3] = -1;
		}
		return l - g.r;
	}
	const h = x * g.a[0] + y * g.a[1] + z * g.a[2];
	const ex = x - h * g.a[0]; const ey = y - h * g.a[1]; const ez = z - h * g.a[2];
	const l = Math.sqrt(ex * ex + ey * ey + ez * ez);
	const cos = 1 / Math.sqrt(1 + g.k * g.k);
	if (row != null) {
		const [u, v] = uv;
		const eu = l > 1e-5 ? (ex * u[0] + ey * u[1] + ez * u[2]) / l : 0; const ev = l > 1e-5 ? (ex * v[0] + ey * v[1] + ez * v[2]) / l : 0;
		// z の変わり方は、軸の傾き × 軸からの距離
		row[0] = -cos * (h * eu + g.k * l * eu); row[1] = -cos * (h * ev + g.k * l * ev);
		row[2] = -cos * eu; row[3] = -cos * ev; row[4] = -cos; row[5] = -cos * h;
	}
	return cos * (l - g.r - g.k * h);
}

/** 最小二乗の当てはめ（レーベンバーグ・マルカート法）。count は動かす量の数（円筒 5・円すい 6・球 4） */
function refine(cloud: Cloud, start: Guess, ball: boolean, count: number): { g: Guess; uv: [Vec3, Vec3]; normalEq: number[][]; n: number } | null {
	const some = sampled(cloud.p.length / 3);
	let g = start;
	let uv = sides(g.a);
	const row = new Array<number>(6).fill(0);
	const collect = (q: Guess, axes: [Vec3, Vec3], full: boolean) => {
		const A = Array.from({ length: count }, () => new Array<number>(count).fill(0));
		const b = new Array<number>(count).fill(0);
		let cost = 0;
		for (const i of some) {
			const f = residual(q, ball, axes, cloud.p, i, full ? row : null);
			cost += f * f;
			if (!full) continue;
			if (!ball && row[2] === 0 && row[3] === 0) {
				// 円すいの頂点は、横のどちらへもずれない
				const h = row[5] / row[4];
				for (const d of [0, 1]) {
					A[d][d] += h * h; A[2 + d][d] += h; A[2 + d][2 + d] += 1;
				}
			}
			for (let j = 0; j < count; j++) {
				b[j] -= row[j] * f;
				for (let k = 0; k <= j; k++) A[j][k] += row[j] * row[k];
			}
		}
		for (let j = 0; j < count; j++) for (let k = 0; k < j; k++) A[k][j] = A[j][k];
		return { A, b, cost };
	};
	let now = collect(g, uv, true);
	let damp = 1e-9;
	for (let round = 0; round < 40 && damp < 1e6; round++) {
		const x = solveSmall(now.A, now.b, damp);
		if (x == null) return null;
		let next: Guess;
		if (ball) {
			next = { ...g, c: [g.c[0] + x[0], g.c[1] + x[1], g.c[2] + x[2]], r: g.r + x[3] };
		} else {
			const [u, v] = uv;
			next = {
				a: unit([0, 1, 2].map(d => g.a[d] + x[0] * u[d] + x[1] * v[d]) as Vec3),
				c: [0, 1, 2].map(d => g.c[d] + x[2] * u[d] + x[3] * v[d]) as Vec3,
				r: g.r + x[4], k: g.k + (count > 5 ? x[5] : 0),
			};
		}
		const axes = sides(next.a);
		const cost = collect(next, axes, false).cost;
		if (!(cost <= now.cost)) {
			damp = Math.max(damp * 30, 1e-6);
			continue;
		}
		const done = Math.max(...x.map(Math.abs)) < 1e-13 || cost > 0.999 * now.cost;
		g = next; uv = axes;
		now = collect(g, uv, true);
		damp /= 30;
		if (done) break;
	}
	return { g, uv, normalEq: now.A, n: some.length };
}

/** 軸の向きを決めたときの、円筒・円すいの当てはめの始まり */
function startAxis(cloud: Cloud, a: Vec3, cone: boolean): Guess | null {
	const [u, v] = sides(a);
	const n = cone ? 5 : 3;
	const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
	const b = new Array<number>(n).fill(0);
	const some = sampled(cloud.p.length / 3);
	for (const i of some) {
		const q = cloud.p.subarray(3 * i, 3 * i + 3);
		const x = dot(q, u); const y = dot(q, v); const z = dot(q, a);
		// x² + y² = 2 cx x + 2 cy y + A + B z + C z²
		const row = [x, y, 1, z, z * z];
		for (let j = 0; j < n; j++) {
			b[j] += row[j] * (x * x + y * y);
			for (let k = 0; k < n; k++) A[j][k] += row[j] * row[k];
		}
	}
	const x = solveSmall(A, b, 1e-12);
	if (x == null) return null;
	const [cx, cy] = [x[0] / 2, x[1] / 2];
	const c = [0, 1, 2].map(d => cx * u[d] + cy * v[d]) as Vec3;
	// 半径を z の 1 次式にする
	let s0 = 0; let sz = 0; let szz = 0; let sr = 0; let srz = 0;
	for (const i of some) {
		const q = cloud.p.subarray(3 * i, 3 * i + 3);
		const z = dot(q, a);
		const r = Math.hypot(dot(q, u) - cx, dot(q, v) - cy);
		s0++; sz += z; szz += z * z; sr += r; srz += r * z;
	}
	const det = s0 * szz - sz * sz;
	const k = cone && det > 1e-12 * s0 * s0 ? (s0 * srz - sz * sr) / det : 0;
	return { a, c, r: (sr - k * sz) / s0, k };
}

function startBall(cloud: Cloud): Guess | null {
	const A = Array.from({ length: 4 }, () => new Array<number>(4).fill(0));
	const b = new Array<number>(4).fill(0);
	for (const i of sampled(cloud.p.length / 3)) {
		const row = [...cloud.p.subarray(3 * i, 3 * i + 3), 1];
		const h = dot(row, row);
		for (let j = 0; j < 4; j++) {
			b[j] += row[j] * h;
			for (let k = 0; k < 4; k++) A[j][k] += row[j] * row[k];
		}
	}
	const x = solveSmall(A, b, 1e-13);
	if (x == null) return null;
	const c: Vec3 = [x[0] / 2, x[1] / 2, x[2] / 2];
	const r2 = x[3] + dot(c, c);
	return r2 > 0 ? { a: [0, 0, 1], c, r: Math.sqrt(r2), k: 0 } : null;
}

type Kind = 'cylinder' | 'cone' | 'ball';
const COUNT = { cylinder: 5, cone: 6, ball: 4 };

/** 面の法線の集まりから、軸の向きを決める。円すいなら、法線と軸の角度が一定になる向き */
function axisOf(f: Facets, facets: number[], cone: boolean): Vec3 {
	const list = sampled(facets.length).map(k => facets[k]);
	const mean = [0, 0, 0];
	let area = 0;
	if (cone) for (const i of list) {
		area += f.area[i];
		for (let d = 0; d < 3; d++) mean[d] += f.area[i] * f.normal[i][d];
	}
	if (cone) for (let d = 0; d < 3; d++) mean[d] /= area;
	const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
	for (const i of list) for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) m[p][q] += f.area[i] * (f.normal[i][p] - mean[p]) * (f.normal[i][q] - mean[q]);
	return unit(smallest(m) as Vec3);
}

function verticesOf(f: Facets, list: number[]): number[] {
	const out = new Set<number>();
	for (const i of list) for (const v of f.vertices[i]) out.add(v);
	return [...out];
}

/** 当てはめた形と、乗っているとみなした距離 [mm] と、面がそれに乗っているか（頂点が全部乗り、向きも合うか）を見る関数 */
type Fit = { shape: RoundShape; tol: number; on: (i: number) => boolean };

/** 乗っている面の向きと、面の真ん中での形の法線の、内積の下限 */
const FACING = 0.3;

/** 面の集まり list の頂点が、全部 1 つの円筒・円すい・球に乗るか */
function fitRound(s: Cae3Shape, f: Facets, list: number[], kind: Kind): Fit | null {
	const vertices = verticesOf(f, list);
	if (vertices.length < COUNT[kind] + 2) return null;
	const cloud = cloudOf(s, vertices);
	const ball = kind === 'ball';
	const start = ball ? startBall(cloud) : startAxis(cloud, axisOf(f, list, kind === 'cone'), kind === 'cone');
	if (start == null) return null;
	const fit = refine(cloud, start, ball, COUNT[kind]);
	if (fit == null) return null;
	const { g, uv } = fit;
	let worst = 0;
	for (let i = 0; i < vertices.length; i++) worst = Math.max(worst, Math.abs(residual(g, ball, uv, cloud.p, i, null)));
	if (!(worst <= cloud.tol) || !(g.r < 1e4)) return null;
	const cos = 1 / Math.sqrt(1 + g.k * g.k);
	// 頂点のずれが、形をどれだけ動かしうるか
	const slip = Math.max(cloud.round, 2 * worst);
	const e = jacobiEigen(fit.normalEq.map(r => r.map(v => v / fit.n)));
	const slack: number[] = [];
	e.values.forEach((value, q) => {
		const size = Math.min(1, slip / Math.sqrt(Math.max(value, 1e-300)));
		const x = e.vectors.map(r => size * r[q]);
		if (ball) {
			slack.push(0, 0, 0, x[0] * cloud.size, x[1] * cloud.size, x[2] * cloud.size, 0);
		} else {
			// 軸を u・v の向きへ傾ける回転は、a × (その向き)
			const turn = cross(g.a, [0, 1, 2].map(d => x[0] * uv[0][d] + x[1] * uv[1][d]));
			slack.push(...turn, ...[0, 1, 2].map(d => (x[2] * uv[0][d] + x[3] * uv[1][d]) * cloud.size), kind === 'cone' ? x[5] * cos ** 3 : 0);
		}
	});
	const shape: RoundShape = {
		kind: ball ? 'ball' : 'axis', c: g.c.map((x, d) => x * cloud.size + cloud.o[d]) as Vec3, a: ball ? [0, 0, 0] : g.a,
		cos: ball ? 1 : cos, sin: ball ? 0 : g.k * cos, slack: Float64Array.from(slack),
	};
	const n: Vec3 = [0, 0, 0];
	const p = new Float64Array(3);
	/** 面の傾きと、円筒や円すいの傾きの差。軸に垂直な面は無限大 */
	const cutAngle = (i: number) => {
		const k = Math.abs(dot(f.normal[i], shape.a));
		return k > 1 - 1e-6 ? Infinity : Math.abs(k - Math.abs(shape.sin));
	};
	return {
		shape, tol: cloud.tol * cloud.size,
		on: i => roundNormal(shape, f.middle[i], n) && Math.abs(dot(n, f.normal[i])) >= FACING
			// 円筒や円すいを切った平面も、頂点は全部乗っている
			&& (ball || cutAngle(i) < (f.vertices[i].length < 5 ? 2 : 0.05))
			&& f.vertices[i].every(v => {
				for (let d = 0; d < 3; d++) p[d] = (s.vertices[3 * v + d] - cloud.o[d]) / cloud.size;
				return Math.abs(residual(g, ball, uv, p, 0, null)) <= 1.5 * cloud.tol;
			}),
	};
}

/** 軸のまわりの向き [rad]。軸の上の点なら null */
function azimuth(c: Vec3, a: Vec3, uv: [Vec3, Vec3], p: Vec3, near: number): number | null {
	const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
	const x = dot(d, uv[0]); const y = dot(d, uv[1]);
	return Math.hypot(x, y) > near ? Math.atan2(y, x) : null;
}

/**
 * 隣り合う面 i と j の頂点が、near の範囲で 1 つの平面に乗るか。
 * 幅が near の 100 倍に届かない細い面は、曲面を分けたものでも乗ってしまうので、false
 */
function flatPair(s: Cae3Shape, f: Facets, i: number, j: number, near: number): boolean {
	const n = f.normal[i];
	if (dot(n, f.normal[j]) < 0.99) return false;
	const o = at(s, f.vertices[i][0]);
	const from = (v: number): Vec3 => [s.vertices[3 * v] - o[0], s.vertices[3 * v + 1] - o[1], s.vertices[3 * v + 2] - o[2]];
	if (!f.vertices[j].every(v => Math.abs(dot(n, from(v))) <= near)) return false;
	return [i, j].every(k => f.area[k] >= 100 * near * Math.max(...f.vertices[k].map(v => Math.hypot(...from(v)))) / 2);
}

const BINS = 1440;

/**
 * 円を分けた面にしては広すぎる面（削った平面など）を除く。向きごとにいちばん広い面の幅を見て、狭いほうの幅の WIDE 倍までを円とみなす。
 * ただし、三角形（隣と 1 つの平らな面になるものは別）と、広い辺の向こうにも同じ円筒などの面が続くものは、メッシュを作るソフトが入れた広い三角形とみて除かない。
 * 残った面の、違う向きの頂点の数が steps に足りなければ空。exact は、面の頂点が全部、もとの曲面に乗っていると分かっているか
 */
function keepSteps(s: Cae3Shape, f: Facets, list: number[], c: Vec3, a: Vec3, tol: number, steps: number, exact: (i: number) => boolean): number[] {
	const uv = sides(a);
	const widest = new Float64Array(BINS);
	/** 面 i の頂点 vertices の、軸のまわりの向きの範囲 [rad] */
	const span = (i: number, vertices: ArrayLike<number>): [number, number] | null => {
		let from: number | null = null; let lo = 0; let hi = 0;
		for (let k = 0; k < vertices.length; k++) {
			const q = azimuth(c, a, uv, at(s, vertices[k]), 1e-6 * Math.sqrt(f.area[i]));
			if (q == null) continue;
			from ??= q;
			const t = q - from - 2 * Math.PI * Math.round((q - from) / (2 * Math.PI));
			lo = Math.min(lo, t); hi = Math.max(hi, t);
		}
		return from == null ? null : [from + lo, from + hi];
	};
	const width = list.map(i => {
		// 軸に垂直な面には、幅が無い
		if (Math.abs(dot(f.normal[i], a)) > 1 - 1e-6) return 0;
		const range = span(i, f.vertices[i]);
		if (range == null) return 0;
		const [lo, hi] = range;
		const b0 = Math.floor(lo / (2 * Math.PI) * BINS + 0.5); const b1 = Math.max(b0 + 1, Math.floor(hi / (2 * Math.PI) * BINS + 0.5));
		for (let b = b0; b < b1; b++) {
			const k = ((b % BINS) + BINS) % BINS;
			widest[k] = Math.max(widest[k], hi - lo);
		}
		return hi - lo;
	});
	const used = widest.filter(w => w > 0).sort();
	if (used.length === 0) return [];
	const limit = WIDE * used[Math.floor(0.05 * (used.length - 1))];
	const inside = new Set(list);
	const goesOn = (i: number) => [...f.next[i].keys()].some(j => {
		if (!inside.has(j) || flatPair(s, f, i, j, 4 * tol)) return false;
		const [p, q] = f.vertices[i].filter(v => f.vertices[j].includes(v)).map(v => azimuth(c, a, uv, at(s, v), 0) ?? 0);
		return q != null && 2 * Math.abs(Math.asin(Math.sin((p - q) / 2))) > limit;
	});
	/** 隣と 1 つの平らな面になる三角形か。頂点が丸めで動き、別々の面に分かれたもの */
	const halfOfFlat = (i: number) => [...f.next[i].keys()].some(j => flatPair(s, f, i, j, 4 * tol));
	/** 真ん中が p、軸のまわりの幅が w の平らな面が、もとの曲面から離れる距離。軸から離れる向きの r w² / 8 の、面に垂直な成分 */
	const sag = (i: number, p: Vec3, w: number) => Math.hypot(...cross([p[0] - c[0], p[1] - c[1], p[2] - c[2]], a)) * w * w / 8 * Math.hypot(...cross(f.normal[i], a));
	// 細く分けた輪の一部は、丸めの範囲で 1 つの平面にまとまって広く見えるので、三角形ごとに見る。削った平面なら、どう分けても、頂点が曲面に乗った広い三角形がある
	const shallow = (i: number, w: number) => (exact(i) ? f.tris[i].every(j => {
		const corner = s.tri.subarray(3 * f.source[j], 3 * f.source[j] + 3);
		const [lo, hi] = span(i, corner) ?? [0, 0];
		const [p, q, r] = [at(s, corner[0]), at(s, corner[1]), at(s, corner[2])];
		return sag(i, p.map((x, d) => (x + q[d] + r[d]) / 3) as Vec3, hi - lo) <= FINE * tol;
	}) : sag(i, f.middle[i], w) <= FINE * tol);
	const kept = list.filter((i, k) => width[k] <= limit || (f.vertices[i].length < 4 && !halfOfFlat(i)) || shallow(i, width[k]) || goesOn(i));
	const turns: number[] = [];
	for (const i of kept) {
		for (const v of f.vertices[i]) {
			const q = azimuth(c, a, uv, at(s, v), 1e-6 * Math.sqrt(f.area[i]));
			if (q != null && !turns.some(t => Math.abs(Math.sin((t - q) / 2)) < 5e-6)) turns.push(q);
		}
		if (turns.length >= steps) return kept;
	}
	return [];
}

/** keepSteps の球の場合。球を分けた面は三角形か四角形なので、頂点が 5 つ以上あって、ほかの面より深く切り込んでいるものを、平らに切った面とみなす */
function keepBall(s: Cae3Shape, f: Facets, list: number[], c: Vec3, tol: number): number[] {
	// 頂点と真ん中の、球の中心からの距離の差。細い三角形では法線が丸めで大きく傾くので、法線は使わない
	const depth = list.map(i => {
		const [p, q] = [at(s, f.vertices[i][0]), f.middle[i]];
		return Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]);
	});
	const order = list.map((_, k) => k).sort((p, q) => depth[p] - depth[q]);
	let left = 0.4 * list.reduce((sum, i) => sum + f.area[i], 0);
	let k = 0;
	while (k + 1 < order.length && (left -= f.area[list[order[k]]]) > 0) k++;
	const limit = Math.max(3 * depth[order[k]], FINE * tol);
	return list.filter((i, j) => depth[j] <= limit || f.vertices[i].length < 5);
}

function keep(s: Cae3Shape, f: Facets, list: number[], fit: Fit, steps = STEPS): number[] {
	const { kind, c, a } = fit.shape;
	const on = list.filter(fit.on);
	const kept = on.length === 0 ? [] : kind === 'ball' ? keepBall(s, f, on, c, fit.tol) : keepSteps(s, f, on, c, a, fit.tol, steps, () => true);
	return verticesOf(f, kept).length >= 7 ? kept : [];
}

//#endregion

//#region 一般の回転面と、同じ断面を延ばした面

/** 面の辺の両端の、頂点の番号の組 */
function edgesOf(s: Cae3Shape, tris: Int32Array, f: Facets, i: number): number[] {
	return f.tris[i].flatMap(j => {
		const [a, b, c] = s.tri.subarray(3 * tris[j], 3 * tris[j] + 3);
		return [a, b, b, c, c, a];
	});
}

/** 動きに沿って見たときに、断面の線の真ん中がもとの曲線から離れてよい量（線の長さに対する割合）。隣の線との角度が SMOOTH_TURN なら 0.11 */
const SAG = 0.12;

/**
 * 動きに沿って見た頂点（flat で 2 つの座標にする）が、1 本の線の上に並ぶか。
 * 線は、動きに沿って同じ所に重なる頂点（paired）どうしの辺で決める。穴のまわりなど、重ならない頂点は、その線の両端を通る弧の範囲にあればよい
 */
function onProfile(edges: number[][], paired: Set<number>, flat: (v: number) => [number, number], near: number): boolean {
	const loose = new Set<number>();
	const joined = new Map<string, number[]>();
	for (const own of edges) for (let e = 0; e < own.length; e += 2) {
		const v = own[e]; const w = own[e + 1];
		if (!paired.has(v)) loose.add(v);
		if (!paired.has(v) || !paired.has(w)) continue;
		const line = [...flat(v), ...flat(w)];
		// 動きに沿って同じ線になるものは、1 つだけ残す
		const key = line.map(x => Math.round(x / near / 4)).join();
		if (!joined.has(key)) joined.set(key, line);
	}
	const lines = [...joined.values()];
	// 1 つずつ比べるので、多すぎれば、そろわない曲面とみなす
	if (loose.size * lines.length > 2e7) return false;
	return [...loose].every(v => {
		const [x, y] = flat(v);
		return lines.some(([x0, y0, x1, y1]) => {
			const dx = x1 - x0; const dy = y1 - y0;
			const l2 = dx * dx + dy * dy;
			if (l2 === 0) return Math.hypot(x - x0, y - y0) <= near;
			const k = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / l2));
			return Math.hypot(x - x0 - k * dx, y - y0 - k * dy) <= near + SAG * 4 * k * (1 - k) * Math.sqrt(l2);
		});
	});
}

/** 三角形の並びが、ある軸のまわりの回転面を、軸のまわりの円ごとに分けたものか。そうなら、軸のまわりの回転を返す */
function revolution(s: Cae3Shape, tris: Int32Array, f: Facets, list: number[]): number[] | null {
	if (list.length < 3) return null;
	const cloud = cloudOf(s, verticesOf(f, list));
	const local = (v: number) => [0, 1, 2].map(d => (s.vertices[3 * v + d] - cloud.o[d]) / cloud.size) as Vec3;
	// 面の真ん中を通る法線が、どれも通る軸
	const m = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
	for (const i of sampled(list.length).map(k => list[k])) {
		const row = [...f.normal[i], ...cross(f.middle[i].map((x, d) => (x - cloud.o[d]) / cloud.size), f.normal[i])];
		for (let p = 0; p < 6; p++) for (let q = 0; q < 6; q++) m[p][q] += f.area[i] * row[p] * row[q];
	}
	const w = smallest(m);
	const turn = Math.hypot(w[3], w[4], w[5]);
	if (turn < 1e-3) return null;
	let a: Vec3 = [w[3] / turn, w[4] / turn, w[5] / turn];
	let c = cross([w[3], w[4], w[5]], w).map(v => v / turn ** 2) as Vec3;
	const place = (v: number): [number, number] => {
		const x = (s.vertices[3 * v] - cloud.o[0]) / cloud.size - c[0]; const y = (s.vertices[3 * v + 1] - cloud.o[1]) / cloud.size - c[1]; const z = (s.vertices[3 * v + 2] - cloud.o[2]) / cloud.size - c[2];
		const h = x * a[0] + y * a[1] + z * a[2];
		const ex = x - h * a[0]; const ey = y - h * a[1]; const ez = z - h * a[2];
		return [Math.sqrt(ex * ex + ey * ey + ez * ez), h];
	};
	const along = (v: number, q: number, near: number) => {
		const [r0, h0] = place(v); const [r1, h1] = place(q);
		return Math.abs(h1 - h0) <= near && Math.abs(r1 - r0) <= near;
	};
	const some = sampled(list.length).map(k => edgesOf(s, tris, f, list[k]));
	for (const share of [0.05, 5e-3, 5e-4, 0]) {
		// 円に沿う辺は軸に垂直で、辺の真ん中を通って辺に垂直な平面が軸を含む
		const e2 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
		const used: [Vec3, number][] = [];
		let hit = 0;
		for (const own of some) {
			const before = used.length;
			for (let k = 0; k < own.length; k += 2) {
				const p = local(own[k]); const q = local(own[k + 1]);
				const e: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
				if (!along(own[k], own[k + 1], Math.max(share * Math.hypot(...e), 4 * cloud.tol))) continue;
				used.push([e, (dot(e, p) + dot(e, q)) / 2]);
				for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) e2[i][j] += e[i] * e[j];
			}
			if (used.length > before) hit++;
		}
		const spread = jacobiEigen(e2).values.sort((p, q) => p - q);
		// 辺が 1 つの向きにしか並ばなければ、軸が決まらない（同じ断面を延ばした面の、延ばした向きの辺など）
		if (hit < 0.2 * some.length || !(spread[1] > 1e-4 * spread[2])) return null;
		a = unit(smallest(e2) as Vec3);
		const b = [0, 0, 0];
		for (const [e, mid] of used) for (let d = 0; d < 3; d++) b[d] += e[d] * mid;
		const x = solveSmall(e2.map((r, i) => r.map((v, j) => v + a[i] * a[j])), b, 0);
		if (x == null) return null;
		c = x as Vec3;
	}
	// 円に沿う辺でつながった頂点。1 つの円に 3 つ以上並んでいなければ、円とはみなさない（軸に垂直な平面の辺は見ない）
	const near = 4 * cloud.tol;
	const edges = list.map(i => edgesOf(s, tris, f, i));
	const beside = (i: number) => Math.abs(dot(f.normal[i], a)) > 1 - 1e-6;
	const ring = new Map<number, Set<number>>();
	const own = edges.map((e, k) => {
		const out: number[] = [];
		if (!beside(list[k])) for (let q = 0; q < e.length; q += 2) if (along(e[q], e[q + 1], near)) out.push(e[q], e[q + 1]);
		return out;
	});
	for (const e of own) for (let q = 0; q < e.length; q += 2) {
		const x = ring.get(e[q]) ?? new Set([e[q]]); const y = ring.get(e[q + 1]) ?? new Set([e[q + 1]]);
		const [small, large] = x.size < y.size ? [x, y] : [y, x];
		for (const v of small) {
			large.add(v);
			ring.set(v, large);
		}
		ring.set(e[q], large).set(e[q + 1], large);
	}
	const paired = new Set([...ring].filter(([, r]) => r.size >= 3).map(([v]) => v));
	let good = 0; let all = 0;
	list.forEach((i, k) => {
		if (beside(i)) return;
		all += f.area[i];
		if (own[k].some(v => paired.has(v))) good += f.area[i];
	});
	// 軸の上の点も、動かない
	for (const e of edges) for (const v of e) if (!paired.has(v) && place(v)[0] <= near) paired.add(v);
	if (!(good >= 0.5 * all) || !onProfile(edges, paired, place, near)) return null;
	const center = c.map((v, d) => v * cloud.size + cloud.o[d]) as Vec3;
	return keepSteps(s, f, list, center, a, cloud.tol * cloud.size, STEPS, i => f.vertices[i].every(v => paired.has(v))).length === list.length ? [...cross(center, a), ...a] : null;
}

/** 延ばした向きの辺を集めるときの、向きのずれの上限（辺の長さに対する割合）。広いほうから順に狭める */
const SHARES = [0.1, 0.01, 1e-3, 0];

/** 三角形の並びが、同じ断面を 1 つの向きに延ばした面か。そうなら、その向きの移動を返す */
function extrusion(s: Cae3Shape, tris: Int32Array, f: Facets, list: number[]): number[] | null {
	const vertices = verticesOf(f, list);
	const cloud = cloudOf(s, vertices);
	const start = axisOf(f, list, false);
	let off = 0; let all = 0;
	// 数の少ない広い面を見落とさないよう、全部の面で見る
	for (const i of list) {
		off += f.area[i] * dot(f.normal[i], start) ** 2;
		all += f.area[i];
	}
	if (off > 0.05 * all) return null;
	const some = sampled(list.length).map(k => edgesOf(s, tris, f, list[k]));
	/** start に近い向きの辺の平均を、shares の順に絞って求める */
	const direction = (shares: number[]): Vec3 | null => {
		let a = start;
		for (const share of shares) {
			const sum: Vec3 = [0, 0, 0];
			for (const own of some) for (let j = 0; j < own.length; j += 2) {
				const e = [0, 1, 2].map(d => (s.vertices[3 * own[j + 1] + d] - s.vertices[3 * own[j] + d]) / cloud.size) as Vec3;
				const l = Math.hypot(...e);
				const k = dot(e, a);
				if (l < 100 * cloud.tol || Math.hypot(...cross(e, a)) > Math.max(share * l, 4 * cloud.tol)) continue;
				for (let d = 0; d < 3; d++) sum[d] += k * e[d];
			}
			if (!(Math.hypot(...sum) > 0)) return null;
			a = unit(sum);
		}
		return a;
	};
	const near = 4 * cloud.tol;
	const edges = list.map(i => edgesOf(s, tris, f, i));
	const holds = (a: Vec3) => {
		const [u, v] = sides(a);
		const flat = (id: number): [number, number] => {
			const p = [0, 1, 2].map(d => (s.vertices[3 * id + d] - cloud.o[d]) / cloud.size);
			return [dot(p, u), dot(p, v)];
		};
		// 延ばした向きに見て、同じ所に重なる頂点
		const seen = new Map<string, { id: number; x: number; y: number; h: number }[]>();
		const paired = new Set<number>();
		vertices.forEach((id, i) => {
			const [x, y] = flat(id);
			const h = dot(cloud.p.subarray(3 * i, 3 * i + 3), a);
			const cx = Math.floor(x / near); const cy = Math.floor(y / near);
			for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const o of seen.get(`${cx + dx},${cy + dy}`) ?? []) {
				if (Math.hypot(o.x - x, o.y - y) <= near && Math.abs(o.h - h) >= 100 * cloud.tol) paired.add(id).add(o.id);
			}
			const key = `${cx},${cy}`;
			const cell = seen.get(key);
			if (cell == null) seen.set(key, [{ id, x, y, h }]); else if (cell.length < 4) cell.push({ id, x, y, h });
		});
		return paired.size >= 0.2 * vertices.length && onProfile(edges, paired, flat, near);
	};
	const tried: Vec3[] = [];
	// 細長い四角形の対角線は、延ばした向きとほとんど変わらず、平均に混じると向きがずれる。そのときは、より狭い範囲から集め直す
	for (let k = 0; k < SHARES.length; k++) {
		const a = direction(SHARES.slice(k));
		if (a == null || tried.some(b => Math.hypot(...cross(a, b)) < cloud.tol)) continue;
		if (holds(a)) return [...a, 0, 0, 0];
		tried.push(a);
	}
	return null;
}

//#endregion

/** seed のまわりの面を、なめらかなつながりのうち角度の小さいものからたどって集める（頂点が count 個になるまで） */
function around(f: Facets, seed: number, free: (i: number) => boolean, count: number): number[] {
	const out = [seed];
	const seen = new Set(out);
	const vertices = new Set(f.vertices[seed]);
	const edge: { j: number; turn: number }[] = [];
	const reach = (i: number) => {
		for (const [j, smooth] of f.next[i]) if (smooth && !seen.has(j) && free(j)) edge.push({ j, turn: -dot(f.normal[i], f.normal[j]) });
	};
	reach(seed);
	while (edge.length > 0 && (vertices.size < count || out.length < 3)) {
		let best = 0;
		for (let k = 1; k < edge.length; k++) if (edge[k].turn < edge[best].turn) best = k;
		const { j } = edge.splice(best, 1)[0];
		if (seen.has(j)) continue;
		seen.add(j);
		out.push(j);
		for (const v of f.vertices[j]) vertices.add(v);
		reach(j);
	}
	return out;
}

const KINDS = ['cylinder', 'cone', 'ball'] as const;

type Round = { list: number[]; shape: RoundShape };

/** 円筒・円すいを 1 段だけに分けた面の頂点は、2 つの円の上にあり、いつも 1 つの球にも乗る。球とみなさない */
const oneBand = (s: Cae3Shape, f: Facets, list: number[]) => fitRound(s, f, list, 'cylinder') != null || fitRound(s, f, list, 'cone') != null;

/** 形に乗る面を、list から辺をたどって広げる */
function grow(f: Facets, list: number[], fit: Fit, free: (i: number) => boolean): number[] {
	const out = list.filter(fit.on);
	const seen = new Set(out);
	for (let k = 0; k < out.length; k++) for (const j of f.next[out[k]].keys()) {
		if (seen.has(j) || !free(j) || !fit.on(j)) continue;
		seen.add(j);
		out.push(j);
	}
	return out;
}

/**
 * 円筒・円すいの帯が、なめらかな回転面（丸みなど）を分けた 1 段らしいか。
 * 帯の端の円の向こうに、同じくらいの長さの面が小さな角度でつながっていれば、そうみなす
 */
function belongsToCurve(s: Cae3Shape, f: Facets, list: number[], shape: RoundShape, free: (i: number) => boolean): boolean {
	const inside = new Set(list);
	const place = (v: number) => {
		const p = at(s, v);
		const d: Vec3 = [p[0] - shape.c[0], p[1] - shape.c[1], p[2] - shape.c[2]];
		const h = dot(d, shape.a);
		return [Math.sqrt(Math.max(0, dot(d, d) - h * h)), h];
	};
	const long = (i: number) => {
		const p = f.vertices[i].map(place);
		return Math.max(...p.map(([r, h]) => Math.hypot(r - p[0][0], h - p[0][1])));
	};
	for (const i of list) for (const [j, smooth] of f.next[i]) {
		if (!smooth || inside.has(j) || !free(j) || dot(f.normal[i], f.normal[j]) < Math.cos(Math.PI / 6)) continue;
		const own = long(i);
		const shared = f.vertices[i].filter(v => f.vertices[j].includes(v)).map(place);
		if (shared.length === 2 && Math.abs(shared[0][1] - shared[1][1]) < 1e-4 * own && long(j) * WIDE > own) return true;
	}
	return false;
}

/** group の一部だけが円筒などに乗るものを探す。seed のまわりの当てはめを、乗る面がある限り広げる */
function part(s: Cae3Shape, f: Facets, seed: number, free: (i: number) => boolean, kinds: readonly Kind[]): Round | null {
	const start = around(f, seed, free, 8);
	if (start.length < 3) return null;
	let best: Round | null = null;
	let most = 0;
	for (const kind of kinds) {
		let list = start;
		let fit = fitRound(s, f, list, kind);
		for (let round = 0; round < 4 && fit != null; round++) {
			const grown = grow(f, list, fit, free);
			const same = grown.length === list.length;
			list = grown;
			if (same) break;
			fit = list.length > 0 ? fitRound(s, f, list, kind) : null;
		}
		if (fit == null) continue;
		const kept = keep(s, f, list, fit);
		// 細かく分けた自由な曲面の狭い所は、小さい円すいや球に乗ってしまう
		if (kind !== 'cylinder' && verticesOf(f, kept).length < 14) continue;
		const area = kept.reduce((sum, i) => sum + f.area[i], 0);
		if (area > 1.001 * most && !(kind === 'ball' ? oneBand(s, f, kept) : belongsToCurve(s, f, kept, fit.shape, free))) {
			best = { list: kept, shape: fit.shape };
			most = area;
		}
	}
	return best;
}

/** 円筒などの軸を、まとまり全体の回転の軸か、延ばした向きに合わせる。もとから大きくずれていれば false */
function align(r: RoundShape, round: number[] | null, straight: number[] | null, size: number): boolean {
	const a = (round?.slice(3) ?? straight?.slice(0, 3)) as Vec3 | undefined;
	if (a == null) return true;
	if (r.kind === 'axis') {
		const k = dot(r.a, a);
		if (Math.abs(k) < 1 - 1e-4) return false;
		r.a = a.map(x => x * Math.sign(k)) as Vec3;
	}
	if (round != null) {
		// 回転の軸の上の、いちばん近い点へ動かす
		const v = [round[0], round[1], round[2]].map((x, d) => x + cross(a, r.c)[d]) as Vec3;
		const off = cross(a, v);
		if (Math.hypot(...off) > 0.01 * size) return false;
		r.c = r.c.map((x, d) => x + off[d]) as Vec3;
	}
	return true;
}

/** 選んだ三角形（tris の順の番号）を、もとの形ごとに分ける。どれにも入らない三角形は、平らな面 */
export function splitSupport(s: Cae3Shape, tris: Int32Array): SupportPart[] {
	const f = makeFacets(s, tris);
	const near = 4e-5 * roundingOf(s).far;
	const all = f.tris.map((_, i) => i);
	const used = new Uint8Array(all.length);
	const free = (i: number) => used[i] === 0;
	const own = (facets: number[]) => facets.flatMap(i => f.tris[i]);
	const out: SupportPart[] = [];
	const take = (r: Round) => {
		for (const i of r.list) used[i] = 1;
		out.push({ kind: 'round', tris: own(r.list), shape: r.shape });
	};
	const curve = (list: number[], motion: number[] | null) => {
		for (const i of list) used[i] = 1;
		out.push({ kind: 'curve', tris: own(list), motion });
	};
	// まとまりの全部が 1 つの形に乗るもの。分け方が不ぞろいで角ができた粗い円も、なめらかな所が混じっていれば円とみなす
	for (const any of [false, true]) for (const group of connected(f, all.filter(free), any)) {
		if (group.length < 3 || (any && !group.some(i => [...f.next[i]].some(([j, smooth]) => smooth && !flatPair(s, f, i, j, near))))) continue;
		for (const kind of KINDS) {
			const fit = fitRound(s, f, group, kind);
			if (fit == null) continue;
			// 円筒か円すいに乗れば、削った平面があっても、球ではない
			if (keep(s, f, group, fit, any ? STEPS + 1 : STEPS).length !== group.length) break;
			const wide = grow(f, group, fit, free);
			const kept = wide.length > group.length ? keep(s, f, wide, fit) : group;
			take({ list: kept.length > group.length ? kept : group, shape: fit.shape });
			break;
		}
	}
	for (const group of connected(f, all.filter(free))) {
		if (group.length < 2) continue;
		// 全体が回転面か、延ばした面なら、その一部の円筒なども軸がそろう
		const round = revolution(s, tris, f, group);
		const straight = round == null ? extrusion(s, tris, f, group) : null;
		const step = Math.max(1, Math.floor(group.length / (round == null ? SEEDS : SEEDS / 5)));
		const inside = new Set(group);
		for (let g = 0; g < group.length; g += step) {
			if (!free(group[g])) continue;
			const r = part(s, f, group[g], i => free(i) && inside.has(i), straight != null ? ['cylinder'] : KINDS);
			if (r != null && align(r.shape, round, straight, Math.sqrt(s.area[tris[f.tris[group[g]][0]]]))) take(r);
		}
		for (const rest of connected(f, group.filter(free))) {
			if (rest.length > 1) curve(rest, round ?? straight ?? revolution(s, tris, f, rest) ?? extrusion(s, tris, f, rest));
		}
	}
	for (const i of all) {
		if (free(i) && f.tris[i].length > 1) out.push({ kind: 'flat', tris: f.tris[i], normal: f.normal[i] });
	}
	return out;
}
