/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 形を直方体の格子に埋め込む（有限セル法。Mech-Misskey で追加）。
//   J. Parvizian, A. Düster, E. Rank, "Finite cell method: h- and p-extension for embedded domain problems in solid mechanics,"
//   Computational Mechanics, vol. 41, pp. 121–133, 2007. doi:10.1007/s00466-007-0173-y
// 升を「形の中」「面にかかる」「外」に分け、面にかかる升の体積の積分は、面にいちばん垂直に近い軸の向きの直線の束で行う
// （直線ごとに、形の中の区間だけを正確に積分する）。形の外には、行列が解けるだけの弱い剛性 ALPHA を残す

import { GAUSS3_W, GAUSS3_X, GAUSS5_W, NODES, PACKED, Q1, Q3, lagrange5, stiffness, volumeLoads } from '@/utility/cae3/element.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { STRIP, castLines, insideAt, strip } from '@/utility/cae3/lines.js';
import type { LineSet } from '@/utility/cae3/lines.js';
import type { Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';

/** 形の外に残す剛性の割合。大きいと形がかたく見え、小さいと単精度の丸めに負ける */
export const ALPHA = 1e-6;

/** 面にかかる升の、1 つの向きの直線の数（2 点のガウス積分 × LINES / 2 区間） */
export const LINES = 48;

/** 形の占める割合がこれより小さい升は、外とみなす（変形にほとんど効かず、行列の性質だけを悪くするため） */
const MIN_FRACTION = 1e-4;

/** 厚み・すき間を見るとき、向かい合う面とみなす法線の内積の上限 */
const FACING = -0.95;

export type Grid = {
	/** 升の数・大きさ [mm]・格子の始まり [mm] */
	n: Vec3;
	h: Vec3;
	lo: Vec3;
	/** 使う升の数と、そのうち面にかかる升の数 */
	cells: number;
	cut: number;
	/** 格子の位置（i + n0 * (j + n1 * k)）→ 升の番号（無ければ −1） */
	cellAt: Int32Array;
	/** 升の番号 → 格子の位置 */
	place: Int32Array;
	/** 升ごとの節点 27 個の番号 */
	nodes: Int32Array;
	nodeCount: number;
	/** 節点の位置（i + (2 n0 + 1) * (j + (2 n1 + 1) * k)。半分の升の刻み） */
	nodePlace: Int32Array;
	/** 升ごとの、自分の剛性の番号（−1 なら、形の中の升に共通の剛性） */
	own: Int32Array;
	/** 自分の剛性（下三角。1 つ PACKED 個） */
	stiff: Float32Array;
	/** 升ごとの、支えのばねの番号（−1 なら支えが付いていない）と、ばねの剛性（下三角。1 つ PACKED 個） */
	held: Int32Array;
	springs: Float64Array;
	/** 形の中の升に共通の剛性 */
	full: Float64Array;
	/** 面にかかる升（own の順）の、形の中の ∫N dV。残りは fullLoads */
	cutLoads: Float64Array;
	fullLoads: Float64Array;
	/** 升ごとの、形の占める割合 */
	fraction: Float64Array;
	/** 応力を読む点（面にかかる升だけ）。升（own の順）ごとの始まりと、局所座標 3 つ・体積 [mm³] の組 */
	sampleStart: Int32Array;
	samples: Float64Array;
	/** 積分した体積 [mm³] */
	volume: number;
	/** 面の間の厚みと、すき間の、いちばん小さい所（要素の大きさに対する割合）と、その場所。無ければ null */
	thin: { ratio: number; at: Vec3 } | null;
	gap: { ratio: number; at: Vec3 } | null;
	lam: number;
	mu: number;
};

export class GridError extends Error {
	constructor(public readonly code: 'overlap' | 'tooMany' | 'tooSlender' | 'memory') {
		super(code);
	}
}

/** 三角形と直方体（中心 c、半分の大きさ r）が重なるか（分離軸で確かめる） */
function triangleInBox(v: Float64Array, a: number, b: number, c: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): boolean {
	const ax = v[a] - cx; const ay = v[a + 1] - cy; const az = v[a + 2] - cz;
	const bx = v[b] - cx; const by = v[b + 1] - cy; const bz = v[b + 2] - cz;
	const dx = v[c] - cx; const dy = v[c + 1] - cy; const dz = v[c + 2] - cz;
	if (Math.min(ax, bx, dx) >= rx || Math.max(ax, bx, dx) <= -rx) return false;
	if (Math.min(ay, by, dy) >= ry || Math.max(ay, by, dy) <= -ry) return false;
	if (Math.min(az, bz, dz) >= rz || Math.max(az, bz, dz) <= -rz) return false;
	const e = [bx - ax, by - ay, bz - az, dx - bx, dy - by, dz - bz, ax - dx, ay - dy, az - dz];
	const nx = e[1] * e[5] - e[2] * e[4]; const ny = e[2] * e[3] - e[0] * e[5]; const nz = e[0] * e[4] - e[1] * e[3];
	const dist = nx * ax + ny * ay + nz * az;
	if (Math.abs(dist) >= rx * Math.abs(nx) + ry * Math.abs(ny) + rz * Math.abs(nz)) return false;
	for (let i = 0; i < 9; i += 3) {
		const ex = e[i]; const ey = e[i + 1]; const ez = e[i + 2];
		let p = ez * ay - ey * az; let q = ez * by - ey * bz; let s = ez * dy - ey * dz;
		let r = ry * Math.abs(ez) + rz * Math.abs(ey);
		if (Math.min(p, q, s) >= r && r > 0 || Math.max(p, q, s) <= -r && r > 0) return false;
		p = ex * az - ez * ax; q = ex * bz - ez * bx; s = ex * dz - ez * dx;
		r = rx * Math.abs(ez) + rz * Math.abs(ex);
		if (Math.min(p, q, s) >= r && r > 0 || Math.max(p, q, s) <= -r && r > 0) return false;
		p = ey * ax - ex * ay; q = ey * bx - ex * by; s = ey * dx - ex * dy;
		r = rx * Math.abs(ey) + ry * Math.abs(ex);
		if (Math.min(p, q, s) >= r && r > 0 || Math.max(p, q, s) <= -r && r > 0) return false;
	}
	return true;
}

/** 面がかかる升ごとに、軸の向きごとの面積の目安（法線の成分の絶対値 × 面積）を足す。返すのは、かかる升の印 */
function markTouched(s: Cae3Shape, n: Vec3, h: Vec3, weight: Float64Array | null): Uint8Array {
	const mark = new Uint8Array(n[0] * n[1] * n[2]);
	const v = s.vertices;
	// 升の面にちょうど乗っている三角形は、どちらの升にもかからないとみなす
	const eps = 1e-6;
	const r = h.map(x => x * (0.5 - eps));
	const cellArea = Math.max(h[0] * h[1], h[1] * h[2], h[2] * h[0]);
	const range = [0, 0, 0, 0, 0, 0];
	for (let t = 0; t < s.area.length; t++) {
		if (s.area[t] === 0) continue;
		const a = 3 * s.tri[3 * t]; const b = 3 * s.tri[3 * t + 1]; const c = 3 * s.tri[3 * t + 2];
		for (let d = 0; d < 3; d++) {
			range[2 * d] = Math.max(0, Math.floor((Math.min(v[a + d], v[b + d], v[c + d]) - s.lo[d]) / h[d] - eps));
			range[2 * d + 1] = Math.min(n[d] - 1, Math.floor((Math.max(v[a + d], v[b + d], v[c + d]) - s.lo[d]) / h[d] + eps));
		}
		const share = Math.min(s.area[t], cellArea);
		const visit = (i: number, j: number, k: number) => {
			const at = i + n[0] * (j + n[1] * k);
			if (mark[at] === 1 && weight == null) return;
			if (!triangleInBox(v, a, b, c, s.lo[0] + (i + 0.5) * h[0], s.lo[1] + (j + 0.5) * h[1], s.lo[2] + (k + 0.5) * h[2], r[0], r[1], r[2])) return;
			mark[at] = 1;
			if (weight != null) for (let d = 0; d < 3; d++) weight[3 * at + d] += share * Math.abs(s.normal[3 * t + d]);
		};
		if ((range[1] - range[0] + 1) * (range[3] - range[2] + 1) * (range[5] - range[4] + 1) <= 12) {
			for (let k = range[4]; k <= range[5]; k++) for (let j = range[2]; j <= range[3]; j++) for (let i = range[0]; i <= range[1]; i++) visit(i, j, k);
			continue;
		}
		// 大きい三角形は、面にいちばん垂直に近い軸 d から見て、かかる列だけを調べる。列の中の深さは、三角形の平面から決まる
		const N = [Math.abs(s.normal[3 * t]), Math.abs(s.normal[3 * t + 1]), Math.abs(s.normal[3 * t + 2])];
		const d = N[0] >= N[1] && N[0] >= N[2] ? 0 : N[1] >= N[2] ? 1 : 2;
		const da = (d + 1) % 3; const db = (d + 2) % 3;
		const ga = -s.normal[3 * t + da] / s.normal[3 * t + d]; const gb = -s.normal[3 * t + db] / s.normal[3 * t + d];
		const deep = (Math.abs(ga) * h[da] + Math.abs(gb) * h[db]) / 2 / h[d] + eps;
		const at = [0, 0, 0];
		for (at[db] = range[2 * db]; at[db] <= range[2 * db + 1]; at[db]++) {
			const row = s.lo[db] + at[db] * h[db];
			if (!strip(v[a + da], v[a + db], v[b + da], v[b + db], v[c + da], v[c + db], row - eps * h[db], row + (1 + eps) * h[db])) continue;
			const i0 = Math.max(range[2 * da], Math.floor((STRIP[0] - s.lo[da]) / h[da] - eps));
			const i1 = Math.min(range[2 * da + 1], Math.floor((STRIP[1] - s.lo[da]) / h[da] + eps));
			for (at[da] = i0; at[da] <= i1; at[da]++) {
				const mid = (v[a + d] + ga * (s.lo[da] + (at[da] + 0.5) * h[da] - v[a + da]) + gb * (row + 0.5 * h[db] - v[a + db]) - s.lo[d]) / h[d];
				const k1 = Math.min(range[2 * d + 1], Math.floor(mid + deep));
				for (at[d] = Math.max(range[2 * d], Math.floor(mid - deep)); at[d] <= k1; at[d]++) visit(at[0], at[1], at[2]);
			}
		}
	}
	return mark;
}

function sizes(s: Cae3Shape, h: number): { n: Vec3; h: Vec3 } {
	const n = [0, 1, 2].map(d => Math.max(1, Math.round((s.hi[d] - s.lo[d]) / h))) as Vec3;
	return { n, h: n.map((c, d) => (s.hi[d] - s.lo[d]) / c) as Vec3 };
}

function middles(lo: number, n: number, h: number): Float64Array {
	return new Float64Array(n).map((_, i) => lo + (i + 0.5) * h);
}

/** 升の大きさ h [mm] のときの、使う升の数（形の占める割合が小さくて外す分は引かない） */
export function countCells(s: Cae3Shape, target: number): { total: number; cut: number; grid: number; h: Vec3 } {
	const { n, h } = sizes(s, target);
	const grid = n[0] * n[1] * n[2];
	if (grid > CAE3_LIMITS.gridCells) return { total: Infinity, cut: Infinity, grid, h };
	const mark = markTouched(s, n, h, null);
	const set = castLines(s, 2, middles(s.lo[0], n[0], h[0]), middles(s.lo[1], n[1], h[1]));
	let cut = 0;
	let total = 0;
	for (let k = 0; k < n[2]; k++) for (let l = 0; l < n[0] * n[1]; l++) {
		if (mark[l + n[0] * n[1] * k] === 1) {
			cut++;
			total++;
		} else if (insideAt(set, l, s.lo[2] + (k + 0.5) * h[2])) {
			total++;
		}
	}
	return { total, cut, grid, h };
}

/** 使う升の数が cells を超えない範囲で、いちばん細かい升の大きさ [mm] を探す */
export function chooseCellSize(s: Cae3Shape, cells: number): number {
	let hi = Math.max(...s.hi.map((v, d) => v - s.lo[d]));
	let lo = Math.cbrt(s.volume / cells) * 0.5;
	// 粗い側から始めて、数が収まる最小の大きさを挟み込む
	let h = Math.min(hi, Math.cbrt(s.volume / cells) * 1.3);
	// 大きさが違っても、格子の数が同じなら同じ格子になる
	const known = new Map<string, number>();
	for (let i = 0; i < 12; i++) {
		const key = sizes(s, h).n.join();
		const total = known.get(key) ?? countCells(s, h).total;
		known.set(key, total);
		if (total > cells) lo = h; else hi = h;
		if (total <= cells && total > 0.93 * cells) break;
		h = Math.sqrt(lo * hi);
	}
	return hi;
}

/** 1 つの向きの、升ごとに LINES 本の直線の位置（升の中の局所座標は LINE_X）と重み */
const LINE_X = new Float64Array(LINES);
{
	const g = 1 / Math.sqrt(3);
	for (let i = 0; i < LINES / 2; i++) {
		LINE_X[2 * i] = -1 + (2 * i + 1 - g) / (LINES / 2);
		LINE_X[2 * i + 1] = -1 + (2 * i + 1 + g) / (LINES / 2);
	}
}

/** lo から始まる、大きさ h の升の中の直線の位置 */
function linePositions(lo: number, h: number): Float64Array {
	return LINE_X.map(x => lo + (x + 1) / 2 * h);
}

/** 応力を読む点に使う直線（升ごとに 4 × 4 本。だいたい等間隔） */
const SAMPLE_LINES = [5, 17, 30, 42];

/**
 * 形を格子に埋め込む。cellSize は chooseCellSize の値。supports は、支えの付く升に自分の剛性を持たせるための余りの数（あとで足す分）
 */
export function buildGrid(s: Cae3Shape, cellSize: number, elastic: { lam: number; mu: number }, maxCells: number): Grid {
	const { n, h } = sizes(s, cellSize);
	const lo = s.lo;
	const gridCells = n[0] * n[1] * n[2];
	if (gridCells > CAE3_LIMITS.gridCells) throw new GridError('tooSlender');
	const weight = new Float64Array(3 * gridCells);
	const touched = markTouched(s, n, h, weight);
	// 升ごとに 1 本、真ん中を通る直線。面にかからない升が、形の中か外かを見る
	const middle = [0, 1, 2].map(d => middles(lo[d], n[d], h[d]));
	const sets = [0, 1, 2].map(d => castLines(s, d, middle[(d + 1) % 3], middle[(d + 2) % 3]));
	if (sets.some(set => set.reversed > 0 || set.doubled > 0)) throw new GridError('overlap');

	const cellVolume = h[0] * h[1] * h[2];
	const fullWeight = new Float64Array(Q3);
	for (let z = 0; z < Q1; z++) for (let y = 0; y < Q1; y++) for (let x = 0; x < Q1; x++) fullWeight[x + Q1 * (y + Q1 * z)] = GAUSS5_W[x] * GAUSS5_W[y] * GAUSS5_W[z] * cellVolume / 8;
	const full = new Float64Array(PACKED);
	stiffness(fullWeight, h, elastic.lam, elastic.mu, full);
	const fullLoads = new Float64Array(NODES);
	volumeLoads(fullWeight, fullLoads);

	// 直線の位置の値を、5×5 の点に移す係数
	const lineBasis = new Float64Array(LINES * Q1);
	for (let m = 0; m < LINES; m++) lagrange5(LINE_X[m], lineBasis, m * Q1);

	// 面にかかる升を先に積分する。面にいちばん垂直に近い向きを升ごとに選び、その向きに並ぶ升の列ごとに直線の束を作る
	const parts = new Map<number, CutCell>();
	const narrow: Narrow = { thin: null, gap: null };
	const strides = [1, Q1, Q1 * Q1];
	for (let d = 0; d < 3; d++) {
		const da = (d + 1) % 3; const db = (d + 2) % 3;
		const step = [1, n[0], n[0] * n[1]];
		const list = binTriangles(s, d, n, h);
		for (let ib = 0; ib < n[db]; ib++) for (let ia = 0; ia < n[da]; ia++) {
			const column: number[] = [];
			for (let i = 0; i < n[d]; i++) {
				const at = i * step[d] + ia * step[da] + ib * step[db];
				if (touched[at] === 1 && steepest(weight, at) === d) column.push(i);
			}
			if (column.length === 0) continue;
			const set = castLines(s, d, linePositions(lo[da] + ia * h[da], h[da]), linePositions(lo[db] + ib * h[db], h[db]), list(ia, ib));
			if (set.reversed > 0 || set.doubled > 0) throw new GridError('overlap');
			narrowest(s, set, Math.min(...h), narrow);
			for (const i of column) {
				const part = integrateCell(set, lo[d] + i * h[d], h[d], cellVolume, strides, lineBasis);
				if (part.fraction >= MIN_FRACTION) parts.set(i * step[d] + ia * step[da] + ib * step[db], part);
			}
		}
	}

	const cellAt = new Int32Array(gridCells).fill(-1);
	const place: number[] = [];
	const own: number[] = [];
	const fraction: number[] = [];
	const weights: Float64Array[] = [];
	const samples: number[] = [];
	const sampleStart: number[] = [0];
	const ijk = [0, 0, 0];
	let volume = 0;
	for (ijk[2] = 0; ijk[2] < n[2]; ijk[2]++) for (ijk[1] = 0; ijk[1] < n[1]; ijk[1]++) for (ijk[0] = 0; ijk[0] < n[0]; ijk[0]++) {
		const at = ijk[0] + n[0] * (ijk[1] + n[1] * ijk[2]);
		let part: CutCell | undefined;
		if (touched[at] === 0) {
			let votes = 0;
			for (let d = 0; d < 3; d++) if (insideAt(sets[d], ijk[(d + 1) % 3] + n[(d + 1) % 3] * ijk[(d + 2) % 3], middle[d][ijk[d]])) votes++;
			// 3 つの向きで答えが割れるのは、形が閉じていないか、重なっているとき
			if (votes === 1 || votes === 2) throw new GridError('overlap');
			if (votes === 0) continue;
		} else {
			part = parts.get(at);
			if (part == null) continue;
		}
		cellAt[at] = place.length;
		place.push(at);
		fraction.push(part?.fraction ?? 1);
		volume += (part?.fraction ?? 1) * cellVolume;
		if (part == null || part.fraction > 1 - 1e-9) {
			own.push(-1);
		} else {
			own.push(weights.length);
			weights.push(part.weight);
			for (const v of part.samples) samples.push(v);
			sampleStart.push(samples.length / 4);
		}
		if (place.length > maxCells) throw new GridError('tooMany');
	}

	const cells = place.length;
	const cut = weights.length;
	const stiff = new Float32Array(cut * PACKED);
	const cutLoads = new Float64Array(cut * NODES);
	const packed = new Float64Array(PACKED);
	for (let c = 0; c < cut; c++) {
		volumeLoads(weights[c], cutLoads, c * NODES);
		for (let q = 0; q < Q3; q++) weights[c][q] = (1 - ALPHA) * weights[c][q] + ALPHA * fullWeight[q];
		stiffness(weights[c], h, elastic.lam, elastic.mu, packed);
		stiff.set(packed, c * PACKED);
	}

	// 節点の番号。格子の順に付けるので、近い節点は近い番号になる
	const m0 = 2 * n[0] + 1; const m1 = 2 * n[1] + 1; const m2 = 2 * n[2] + 1;
	const number = new Int32Array(m0 * m1 * m2).fill(-1);
	const nodes = new Int32Array(cells * NODES);
	const nodePlace: number[] = [];
	for (let e = 0; e < cells; e++) {
		const i = place[e] % n[0]; const j = ((place[e] / n[0]) | 0) % n[1]; const k = (place[e] / (n[0] * n[1])) | 0;
		for (let c = 0; c < 3; c++) for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) {
			const p = 2 * i + a + m0 * (2 * j + b + m1 * (2 * k + c));
			if (number[p] < 0) {
				number[p] = nodePlace.length;
				nodePlace.push(p);
			}
			nodes[e * NODES + a + 3 * b + 9 * c] = number[p];
		}
	}
	return {
		n, h, lo, cells, cut, cellAt, place: Int32Array.from(place), nodes, nodeCount: nodePlace.length, nodePlace: Int32Array.from(nodePlace),
		own: Int32Array.from(own), stiff, held: new Int32Array(cells).fill(-1), springs: new Float64Array(0), full, cutLoads, fullLoads, fraction: Float64Array.from(fraction),
		sampleStart: Int32Array.from(sampleStart), samples: Float64Array.from(samples), volume,
		thin: narrow.thin, gap: narrow.gap, lam: elastic.lam, mu: elastic.mu,
	};
}

/** 升にかかる面に、いちばん垂直に近い軸の向き */
function steepest(weight: Float64Array, at: number): number {
	const [x, y, z] = [weight[3 * at], weight[3 * at + 1], weight[3 * at + 2]];
	return x >= y && x >= z ? 0 : y >= z ? 1 : 2;
}

/** 升の列ごとの三角形の一覧を、1 度に持つ数（4 byte ずつ。1 行だけで超えるときは、その 1 行の分） */
const BIN_LIMIT = 4_000_000;

/**
 * 向き d に見たときに、升の列 (ia, ib) にかかる三角形の番号を返す関数を作る。ib は小さい順に聞くこと。
 * 一覧は、数を先に数えてから、BIN_LIMIT に収まる行の数ずつ作る
 */
function binTriangles(s: Cae3Shape, d: number, n: Vec3, h: Vec3): (ia: number, ib: number) => Int32Array {
	const da = (d + 1) % 3; const db = (d + 2) % 3;
	const v = s.vertices;
	const nt = s.area.length;
	const eps = 1e-6;
	const start = new Float64Array(n[da] * n[db] + 1);
	const cell = (x: number, e: number) => Math.max(0, Math.min(n[e] - 1, Math.floor((x - s.lo[e]) / h[e])));
	/** 行 j0〜j1 の、三角形 t のかかる列ごとに f を呼ぶ */
	const each = (t: number, j0: number, j1: number, f: (c: number) => void) => {
		const a = 3 * s.tri[3 * t]; const b = 3 * s.tri[3 * t + 1]; const c = 3 * s.tri[3 * t + 2];
		const lo = Math.max(j0, cell(Math.min(v[a + db], v[b + db], v[c + db]) - eps * h[db], db));
		const hi = Math.min(j1, cell(Math.max(v[a + db], v[b + db], v[c + db]) + eps * h[db], db));
		for (let j = lo; j <= hi; j++) {
			const row = s.lo[db] + j * h[db];
			if (!strip(v[a + da], v[a + db], v[b + da], v[b + db], v[c + da], v[c + db], row - eps * h[db], row + (1 + eps) * h[db])) continue;
			const i1 = cell(STRIP[1] + eps * h[da], da);
			for (let i = cell(STRIP[0] - eps * h[da], da); i <= i1; i++) f(i + n[da] * j);
		}
	};
	for (let t = 0; t < nt; t++) each(t, 0, n[db] - 1, c => { start[c + 1]++; });
	for (let c = 0; c + 1 < start.length; c++) start[c + 1] += start[c];
	let list = new Int32Array(0);
	let from = 0; let to = 0;
	return (ia, ib) => {
		if (ib >= to) {
			from = ib;
			to = ib + 1;
			while (to < n[db] && start[n[da] * (to + 1)] - start[n[da] * from] <= BIN_LIMIT) to++;
			const base = start[n[da] * from];
			const fill = Int32Array.from(start.subarray(n[da] * from, n[da] * to), x => x - base);
			list = new Int32Array(start[n[da] * to] - base);
			for (let t = 0; t < nt; t++) each(t, from, to - 1, c => { list[fill[c - n[da] * from]++] = t; });
		}
		const base = start[n[da] * from];
		return list.subarray(start[ia + n[da] * ib] - base, start[ia + n[da] * ib + 1] - base);
	};
}

type CutCell = {
	/** まとめた 5×5×5 の点の重み [mm³] */
	weight: Float64Array;
	/** 応力を読む点（局所座標 3 つ・体積 [mm³]） */
	samples: number[];
	fraction: number;
};

const LAG = new Float64Array(Q1);
const ALONG = new Float64Array(Q1);
const PLANE = new Float64Array(Q1 * Q1);

/** 直線の束で、向き set.dir の座標が c0〜c0 + size の升の、形の中を積分する */
function integrateCell(set: LineSet, c0: number, size: number, cellVolume: number, strides: number[], lineBasis: Float64Array): CutCell {
	const d = set.dir; const da = (d + 1) % 3; const db = (d + 2) % 3;
	const lineWeight = cellVolume / 8 * (2 / LINES) ** 2;
	const weight = new Float64Array(Q3);
	const samples: number[] = [];
	let v = 0;
	for (let mb = 0; mb < LINES; mb++) {
		PLANE.fill(0);
		let row = 0;
		for (let ma = 0; ma < LINES; ma++) {
			const l = ma + LINES * mb;
			let used = 0;
			for (let i = set.start[l]; i < set.start[l + 1]; i++) {
				const t0 = Math.max(-1, 2 * (set.from[i] - c0) / size - 1);
				const t1 = Math.min(1, 2 * (set.to[i] - c0) / size - 1);
				if (!(t1 > t0)) continue;
				if (used === 0) ALONG.fill(0);
				const half = (t1 - t0) / 2; const mid = (t1 + t0) / 2;
				for (let g = 0; g < 3; g++) {
					lagrange5(mid + half * GAUSS3_X[g], LAG);
					for (let q = 0; q < Q1; q++) ALONG[q] += half * GAUSS3_W[g] * LAG[q];
				}
				used += 2 * half;
				if (SAMPLE_LINES.includes(ma) && SAMPLE_LINES.includes(mb)) {
					for (const g of [-1, 1]) {
						const p = [0, 0, 0];
						p[d] = mid + g * half / Math.sqrt(3); p[da] = LINE_X[ma]; p[db] = LINE_X[mb];
						samples.push(p[0], p[1], p[2], half * cellVolume / 2 / (SAMPLE_LINES.length ** 2));
					}
				}
			}
			if (used === 0) continue;
			row += used;
			for (let qa = 0; qa < Q1; qa++) for (let q = 0; q < Q1; q++) PLANE[qa * Q1 + q] += lineBasis[ma * Q1 + qa] * ALONG[q];
		}
		if (row === 0) continue;
		v += row;
		for (let qb = 0; qb < Q1; qb++) {
			const w = lineBasis[mb * Q1 + qb] * lineWeight;
			for (let qa = 0; qa < Q1; qa++) for (let q = 0; q < Q1; q++) weight[q * strides[d] + qa * strides[da] + qb * strides[db]] += w * PLANE[qa * Q1 + q];
		}
	}
	return { weight, samples, fraction: v * lineWeight / cellVolume };
}

type Narrow = { thin: { ratio: number; at: Vec3 } | null; gap: { ratio: number; at: Vec3 } | null };

/**
 * 向かい合う 2 つの面の間が、要素 1 つ（大きさ h）より狭い所を探して、いちばん狭いものを out に残す。
 * 直線に沿った長さに、面の傾きを掛けて厚みにする。角の所は向かい合わないので数えない
 */
function narrowest(s: Cae3Shape, set: LineSet, h: number, out: Narrow): void {
	const d = set.dir;
	const check = (gap: boolean, l: number, x0: number, x1: number, t0: number, t1: number) => {
		const cos = s.normal[3 * t0] * s.normal[3 * t1] + s.normal[3 * t0 + 1] * s.normal[3 * t1 + 1] + s.normal[3 * t0 + 2] * s.normal[3 * t1 + 2];
		if (cos > FACING) return;
		const ratio = (x1 - x0) * (Math.abs(s.normal[3 * t0 + d]) + Math.abs(s.normal[3 * t1 + d])) / 2 / h;
		const key = gap ? 'gap' : 'thin';
		if (!(ratio < (out[key]?.ratio ?? 1 - 1e-6)) || ratio <= 0) return;
		const at: Vec3 = [0, 0, 0];
		at[d] = (x0 + x1) / 2; at[(d + 1) % 3] = set.a[l % set.a.length]; at[(d + 2) % 3] = set.b[(l / set.a.length) | 0];
		out[key] = { ratio, at };
	};
	for (let l = 0; l < set.start.length - 1; l++) for (let i = set.start[l]; i < set.start[l + 1]; i++) {
		check(false, l, set.from[i], set.to[i], set.fromTri[i], set.toTri[i]);
		if (i + 1 < set.start[l + 1]) check(true, l, set.to[i], set.from[i + 1], set.toTri[i], set.fromTri[i + 1]);
	}
}

/**
 * 升の数から見積もった、計算の配列の合計 [byte]。cut は面にかかる升、held は支えの付く升、grid は格子の升、coarse は粗い格子の三角行列の数、
 * triangles は形の三角形、pieces は結果の表面を切り分けた多角形の数（surface.ts の countPieces）
 */
export function estimateMemory(cells: number, cut: number, held: number, grid: number, coarse: number, triangles = 0, pieces = 0): number {
	const nodes = cells * 9 + 2000;
	const solving = Math.min(cells, cut + held) * PACKED * 4 // 前処理の三角行列（単精度）
		+ nodes * 3 * 8 * 6 + nodes * 9 * 8 // 反復のベクトルと、節点ごとの前処理
		+ coarse * 8; // 粗い格子の三角行列
	return cut * PACKED * 4 // 面にかかる升の剛性（単精度）
		+ held * PACKED * 8 // 支えのばね（倍精度）
		+ cells * NODES * 4 // 節点の番号
		+ grid * (4 + 1 + 24) + grid * 8 * 4 // 格子の表と、節点の番号付け
		+ triangles * 120 // 元の三角形・形・隣の表
		+ Math.max(solving, pieces * 150); // 表面は解き終わってから作る。多角形 1 つに、頂点が 1 つと三角形が 2 つ
}

/** 点の値を読むのに要る、格子の部分 */
export type FieldGrid = Pick<Grid, 'n' | 'h' | 'lo' | 'cellAt' | 'place' | 'nodes'>;

/** 点 p [mm] の入る升と、局所座標。升が無い所では、inward の向きに少しずつ寄せて探す。見つからなければ −1 */
export function locate(g: FieldGrid, p: readonly number[], inward: readonly number[], out: Float64Array): number {
	for (let step = 0; step <= 10; step++) {
		const move = step === 0 ? 1e-6 : 0.1 * step;
		let at = 0;
		let ok = true;
		for (let d = 2; d >= 0; d--) {
			const x = (p[d] - g.lo[d]) / g.h[d] + move * inward[d];
			const i = Math.min(g.n[d] - 1, Math.max(0, Math.floor(x)));
			if (x < -1 || x > g.n[d] + 1) ok = false;
			at = at * g.n[d] + i;
			out[d] = 2 * ((p[d] - g.lo[d]) / g.h[d] - i) - 1;
		}
		const c = ok ? g.cellAt[at] : -1;
		if (c >= 0) return c;
	}
	return -1;
}
