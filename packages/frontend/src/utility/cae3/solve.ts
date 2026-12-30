/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 格子に埋め込んだ形の剛性の方程式を、前処理付き共役勾配法で解く（Mech-Misskey で追加）。
// 前処理は 2 つの和:
//   1. 重なりのある加法シュワルツ。面にかかる升ごとの 81 自由度のまとまりを直接解く。形が少しだけかかる升で行列の性質が悪くなるのを抑える。
//      F. de Prenter, C. V. Verhoosel, E. H. van Brummelen, "Preconditioning immersed isogeometric finite element methods with application to flow problems," arXiv:1708.03519
//      まとまりに入らない節点は、節点ごとの 3×3 を解く
//   2. 粗い格子（8 節点の 1 次の形状関数）の補正。細長い形の曲げのような、なめらかで広い変形を直接解く

import { DOFS, NODES, PACKED } from '@/utility/cae3/element.js';
import type { Grid } from '@/utility/cae3/grid.js';

export class Cae3SolveError extends Error {
	constructor(public readonly code: 'notConverged' | 'failed') {
		super(code);
	}
}

export type SolveOptions = {
	/** 残差（前処理の長さで測る）を、はじめのこの割合まで減らす */
	tol?: number;
	maxIterations?: number;
	/** 途中の様子（反復の数と、終わりまでの割合の目安 0〜1） */
	onProgress?: (iteration: number, p: number) => void;
	/** 前処理。試験で比べるためのもので、ふだんは指定しない */
	blocks?: boolean;
	coarse?: boolean;
};

export type SolveResult = { u: Float64Array; iterations: number; residual: number };

/** 粗い格子の三角行列の大きさの上限（倍精度の数。32 MB） */
export const COARSE_ENTRIES = 4_000_000;

/** y += K x（下三角を詰めた 81×81。x・y は要素の自由度の並び） */
function multiplyPacked(k: Float32Array | Float64Array, at: number, x: Float64Array, y: Float64Array): void {
	let o = at;
	for (let i = 0; i < DOFS; i++) {
		const xi = x[i];
		let s = 0;
		for (let j = 0; j < i; j++, o++) {
			const v = k[o];
			s += v * x[j];
			y[j] += v * xi;
		}
		y[i] += s + k[o++] * xi;
	}
}

/** 節点の並びを、要素の値に集める */
function gather(nodes: Int32Array, at: number, x: Float64Array, out: Float64Array): void {
	for (let i = 0, o = 0; i < NODES; i++) {
		const v = 3 * nodes[at + i];
		out[o++] = x[v];
		out[o++] = x[v + 1];
		out[o++] = x[v + 2];
	}
}

function scatter(nodes: Int32Array, at: number, x: Float64Array, y: Float64Array): void {
	for (let i = 0, o = 0; i < NODES; i++) {
		const v = 3 * nodes[at + i];
		y[v] += x[o++];
		y[v + 1] += x[o++];
		y[v + 2] += x[o++];
	}
}

const XE = new Float64Array(DOFS);
const YE = new Float64Array(DOFS);

/** 要素の真ん中の節点の、自由度の始まり */
const CENTER = 3 * 13;

/**
 * 全体の剛性と x の積。単精度の丸めで「全体が同じだけ動いても力は出ない」が崩れると、細長い形の先で力のつり合いがずれるので、
 * 面にかかる升では、真ん中の節点の動きを引いてから掛け、力の合計が 0 になるように真ん中の節点へ戻す（対称のまま）
 */
export function applyStiffness(g: Grid, x: Float64Array, y: Float64Array): void {
	y.fill(0);
	for (let e = 0; e < g.cells; e++) {
		gather(g.nodes, e * NODES, x, XE);
		YE.fill(0);
		if (g.held[e] >= 0) multiplyPacked(g.springs, g.held[e] * PACKED, XE, YE);
		if (g.own[e] < 0) {
			multiplyPacked(g.full, 0, XE, YE);
		} else {
			const a = XE[CENTER]; const b = XE[CENTER + 1]; const c = XE[CENTER + 2];
			let p = 0; let q = 0; let r = 0;
			for (let i = 0; i < DOFS; i += 3) {
				XE[i] -= a; XE[i + 1] -= b; XE[i + 2] -= c;
				p += YE[i]; q += YE[i + 1]; r += YE[i + 2];
			}
			multiplyPacked(g.stiff, g.own[e] * PACKED, XE, YE);
			for (let i = 0; i < DOFS; i += 3) {
				p -= YE[i]; q -= YE[i + 1]; r -= YE[i + 2];
			}
			YE[CENTER] += p; YE[CENTER + 1] += q; YE[CENTER + 2] += r;
		}
		scatter(g.nodes, e * NODES, YE, y);
	}
}

/** 升 e の剛性（物の分と、支えのばね）ごとに f を呼ぶ */
function eachStiffness(g: Grid, e: number, f: (k: Float32Array | Float64Array, base: number) => void): void {
	if (g.own[e] < 0) f(g.full, 0); else f(g.stiff, g.own[e] * PACKED);
	if (g.held[e] >= 0) f(g.springs, g.held[e] * PACKED);
}

/** 節点ごとの 3×3 の対角の逆行列（対称なので 6 つ: xx, xy, xz, yy, yz, zz） */
function nodeInverses(g: Grid): Float64Array {
	const d = new Float64Array(6 * g.nodeCount);
	for (let e = 0; e < g.cells; e++) {
		eachStiffness(g, e, (k, base) => {
			for (let i = 0; i < NODES; i++) {
				const v = 6 * g.nodes[e * NODES + i];
				const c = 3 * i;
				const r0 = base + c * (c + 1) / 2 + c; const r1 = base + (c + 1) * (c + 2) / 2 + c; const r2 = base + (c + 2) * (c + 3) / 2 + c;
				d[v] += k[r0]; d[v + 1] += k[r1]; d[v + 2] += k[r2]; d[v + 3] += k[r1 + 1]; d[v + 4] += k[r2 + 1]; d[v + 5] += k[r2 + 2];
			}
		});
	}
	for (let n = 0; n < g.nodeCount; n++) {
		const o = 6 * n;
		const a = d[o]; const b = d[o + 1]; const c = d[o + 2]; const e = d[o + 3]; const f = d[o + 4]; const h = d[o + 5];
		const A = e * h - f * f; const B = c * f - b * h; const C = b * f - c * e;
		const det = a * A + b * B + c * C;
		if (!(det > 0)) throw new Cae3SolveError('failed');
		d[o] = A / det; d[o + 1] = B / det; d[o + 2] = C / det;
		d[o + 3] = (a * h - c * c) / det; d[o + 4] = (b * c - a * f) / det; d[o + 5] = (a * e - b * b) / det;
	}
	return d;
}

/** 下三角を詰めた対称な行列をコレスキー分解する。対角には逆数を入れる */
function choleskyPacked(a: Float64Array): void {
	for (let i = 0; i < DOFS; i++) {
		const ri = i * (i + 1) / 2;
		const diag = a[ri + i];
		for (let j = 0; j <= i; j++) {
			const rj = j * (j + 1) / 2;
			let s = a[ri + j];
			for (let k = 0; k < j; k++) s -= a[ri + k] * a[rj + k];
			// 丸めで 0 以下になった向きは、もとの対角の値だけで割る
			a[ri + j] = j < i ? s * a[rj + j] : 1 / Math.sqrt(s > 1e-9 * diag ? s : diag);
		}
	}
}

/** 升ごとのまとまり（まわりの升の分も足した 81×81）のコレスキー分解。list は升の番号 */
function factorBlocks(g: Grid, list: Int32Array): Float32Array {
	const out = new Float32Array(list.length * PACKED);
	const a = new Float64Array(PACKED);
	const mine = new Int32Array(NODES);
	const theirs = new Int32Array(NODES);
	for (let b = 0; b < list.length; b++) {
		const e = list[b];
		const i = g.place[e] % g.n[0]; const j = ((g.place[e] / g.n[0]) | 0) % g.n[1]; const k = (g.place[e] / (g.n[0] * g.n[1])) | 0;
		a.fill(0);
		for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
			if (i + di < 0 || i + di >= g.n[0] || j + dj < 0 || j + dj >= g.n[1] || k + dk < 0 || k + dk >= g.n[2]) continue;
			const f = g.cellAt[i + di + g.n[0] * (j + dj + g.n[1] * (k + dk))];
			if (f < 0) continue;
			let count = 0;
			for (let c = Math.max(0, 2 * dk); c <= Math.min(2, 2 + 2 * dk); c++) for (let q = Math.max(0, 2 * dj); q <= Math.min(2, 2 + 2 * dj); q++) for (let p = Math.max(0, 2 * di); p <= Math.min(2, 2 + 2 * di); p++) {
				mine[count] = 3 * (p + 3 * q + 9 * c);
				theirs[count++] = 3 * (p - 2 * di + 3 * (q - 2 * dj) + 9 * (c - 2 * dk));
			}
			eachStiffness(g, f, (m, base) => {
				for (let u = 0; u < count; u++) for (let p = 0; p < 3; p++) {
					const r = mine[u] + p; const s = theirs[u] + p;
					const ar = r * (r + 1) / 2; const as = base + s * (s + 1) / 2;
					for (let v = 0; v < u; v++) {
						a[ar + mine[v]] += m[as + theirs[v]];
						a[ar + mine[v] + 1] += m[as + theirs[v] + 1];
						a[ar + mine[v] + 2] += m[as + theirs[v] + 2];
					}
					for (let q = 0; q <= p; q++) a[ar + mine[u] + q] += m[as + theirs[u] + q];
				}
			});
		}
		choleskyPacked(a);
		out.set(a, b * PACKED);
	}
	return out;
}

/** L Lᵀ x = b を、x に b を入れて解く（L は choleskyPacked の形） */
function solvePacked(l: Float32Array, at: number, x: Float64Array): void {
	let o = at;
	for (let i = 0; i < DOFS; i++) {
		let s = x[i];
		for (let j = 0; j < i; j++) s -= l[o++] * x[j];
		x[i] = s * l[o++];
	}
	for (let i = DOFS - 1; i >= 0; i--) {
		const r = at + i * (i + 1) / 2;
		const v = x[i] * l[r + i];
		x[i] = v;
		for (let j = 0; j < i; j++) x[j] -= l[r + j] * v;
	}
}

type Coarse = {
	/** 節点ごとの、粗い格子の頂点 8 つの番号と重み */
	index: Int32Array;
	weight: Float64Array;
	/** 縁取りの形（行ごとに、最初の列から対角まで）で持つ三角行列。対角は逆数 */
	first: Int32Array;
	at: Float64Array;
	l: Float64Array;
	size: number;
};

/** 粗い格子の頂点の番号を、いちばん長い向きがいちばん遅く回る順に付けて、行ごとの幅を数える */
function coarseLayout(g: Grid, step: number): { number: Int32Array; m: number[]; first: Int32Array; entries: number; size: number; work: number } {
	const m = g.n.map(v => Math.ceil(v / step) + 1);
	const number = new Int32Array(m[0] * m[1] * m[2]).fill(-1);
	const seen = new Uint8Array(m[0] * m[1] * m[2]);
	const cells: number[][] = [];
	for (let e = 0; e < g.cells; e++) {
		const i = Math.floor(g.place[e] % g.n[0] / step); const j = Math.floor(((g.place[e] / g.n[0]) | 0) % g.n[1] / step); const k = Math.floor(((g.place[e] / (g.n[0] * g.n[1])) | 0) / step);
		const c = i + m[0] * (j + m[1] * k);
		if (seen[c] === 1) continue;
		seen[c] = 1;
		const corners = [];
		for (let q = 0; q < 8; q++) corners.push(i + (q & 1) + m[0] * (j + ((q >> 1) & 1) + m[1] * (k + (q >> 2))));
		for (const v of corners) number[v] = 0;
		cells.push(corners);
	}
	const stride = [1, m[0], m[0] * m[1]];
	const order = [0, 1, 2].sort((a, b) => m[a] - m[b]);
	let count = 0;
	for (let c = 0; c < m[order[2]]; c++) for (let b = 0; b < m[order[1]]; b++) for (let a = 0; a < m[order[0]]; a++) {
		const v = a * stride[order[0]] + b * stride[order[1]] + c * stride[order[2]];
		if (number[v] === 0) number[v] = count++;
	}
	const first = new Int32Array(3 * count).map((_, i) => i);
	for (const corners of cells) {
		const low = 3 * Math.min(...corners.map(v => number[v]));
		for (const v of corners) for (let p = 0; p < 3; p++) first[3 * number[v] + p] = Math.min(first[3 * number[v] + p], low);
	}
	let entries = 0;
	let work = 0;
	for (let i = 0; i < 3 * count; i++) {
		const w = i - first[i] + 1;
		entries += w;
		work += w * w / 2;
	}
	return { number, m, first, entries, size: 3 * count, work };
}

/** 粗い格子の刻み（升の何個分か）。三角行列が大きくなりすぎない、いちばん細かいもの */
export function coarseStep(g: Grid): { step: number; entries: number } {
	for (let step = 1; ; step++) {
		const { entries, work } = coarseLayout(g, step);
		if ((entries <= COARSE_ENTRIES && work <= 1.2e9) || step >= Math.max(...g.n)) return { step, entries };
	}
}

function buildCoarse(g: Grid): Coarse {
	const { step } = coarseStep(g);
	const { number, m, first, entries, size } = coarseLayout(g, step);
	// 節点での、粗い格子の 1 次の形状関数の値
	const index = new Int32Array(8 * g.nodeCount);
	const weight = new Float64Array(8 * g.nodeCount);
	const m0 = 2 * g.n[0] + 1; const m1 = 2 * g.n[1] + 1;
	for (let v = 0; v < g.nodeCount; v++) {
		const p = [g.nodePlace[v] % m0, ((g.nodePlace[v] / m0) | 0) % m1, (g.nodePlace[v] / (m0 * m1)) | 0];
		const i = p.map((x, d) => Math.min(m[d] - 2, Math.floor(x / (2 * step))));
		const f = p.map((x, d) => x / (2 * step) - i[d]);
		for (let q = 0; q < 8; q++) {
			const w = (q & 1 ? f[0] : 1 - f[0]) * (q & 2 ? f[1] : 1 - f[1]) * (q & 4 ? f[2] : 1 - f[2]);
			weight[8 * v + q] = w;
			index[8 * v + q] = w === 0 ? 0 : number[i[0] + (q & 1) + m[0] * (i[1] + ((q >> 1) & 1) + m[1] * (i[2] + (q >> 2)))];
		}
	}
	const at = new Float64Array(size + 1);
	for (let i = 0; i < size; i++) at[i + 1] = at[i] + (i - first[i] + 1);
	const l = new Float64Array(entries);
	// Pᵀ K P を升ごとに作って足す
	const kp = new Float64Array(DOFS * 24);
	const kc = new Float64Array(24 * 24);
	const pe = new Float64Array(NODES * 8);
	const col = new Int32Array(8);
	const shared = new Map<number, Float64Array>();
	for (let e = 0; e < g.cells; e++) {
		const cell = [g.place[e] % g.n[0], ((g.place[e] / g.n[0]) | 0) % g.n[1], (g.place[e] / (g.n[0] * g.n[1])) | 0];
		const big = cell.map(c => Math.floor(c / step));
		for (let q = 0; q < 8; q++) col[q] = number[big[0] + (q & 1) + m[0] * (big[1] + ((q >> 1) & 1) + m[1] * (big[2] + (q >> 2)))];
		const variant = cell.reduce((s, c, d) => s * step + c - big[d] * step, 0);
		const plain = g.own[e] < 0 && g.held[e] < 0;
		let block = plain ? shared.get(variant) : undefined;
		if (block == null) {
			for (let c = 0; c < 3; c++) for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) {
				const f = [a, b, c].map((x, d) => (2 * (cell[d] - big[d] * step) + x) / (2 * step));
				for (let q = 0; q < 8; q++) pe[(a + 3 * b + 9 * c) * 8 + q] = (q & 1 ? f[0] : 1 - f[0]) * (q & 2 ? f[1] : 1 - f[1]) * (q & 4 ? f[2] : 1 - f[2]);
			}
			kc.fill(0);
			eachStiffness(g, e, (k, base) => galerkin(k, base, pe, kp, kc));
			block = kc;
			if (plain) shared.set(variant, kc.slice());
		}
		for (let a = 0; a < 24; a++) for (let b = 0; b < 24; b++) {
			const r = 3 * col[(a / 3) | 0] + a % 3; const c = 3 * col[(b / 3) | 0] + b % 3;
			if (c <= r) l[at[r] + c - first[r]] += block[a * 24 + b];
		}
	}
	// 縁取りの形のままコレスキー分解する
	for (let i = 0; i < size; i++) {
		const ri = at[i] - first[i];
		const diag = l[ri + i];
		for (let j = first[i]; j <= i; j++) {
			const rj = at[j] - first[j];
			let s = l[ri + j];
			for (let k = Math.max(first[i], first[j]); k < j; k++) s -= l[ri + k] * l[rj + k];
			l[ri + j] = j < i ? s * l[rj + j] : 1 / Math.sqrt(s > 1e-10 * diag ? s : diag > 0 ? diag : 1);
		}
	}
	return { index, weight, first, at, l, size };
}

/** out（24×24）に Pᵀ K P を足す。K は下三角を詰めた 81×81、P は 27×8（3 つの向きに共通） */
function galerkin(k: Float32Array | Float64Array, base: number, p: Float64Array, kp: Float64Array, out: Float64Array): void {
	kp.fill(0);
	let o = base;
	for (let i = 0; i < DOFS; i++) {
		const ni = (i / 3) | 0; const ci = i % 3;
		for (let j = 0; j <= i; j++, o++) {
			const nj = (j / 3) | 0; const cj = j % 3;
			const v = k[o];
			for (let q = 0; q < 8; q++) kp[i * 24 + 3 * q + cj] += v * p[nj * 8 + q];
			if (j < i) for (let q = 0; q < 8; q++) kp[j * 24 + 3 * q + ci] += v * p[ni * 8 + q];
		}
	}
	for (let i = 0; i < DOFS; i++) {
		const ni = (i / 3) | 0; const ci = i % 3;
		for (let q = 0; q < 8; q++) {
			const w = p[ni * 8 + q];
			if (w === 0) continue;
			for (let c = 0; c < 24; c++) out[(3 * q + ci) * 24 + c] += w * kp[i * 24 + c];
		}
	}
}

/** z += P (Pᵀ K P)⁻¹ Pᵀ r */
function addCoarse(c: Coarse, r: Float64Array, z: Float64Array, b: Float64Array): void {
	b.fill(0);
	const n = r.length / 3;
	for (let v = 0; v < n; v++) for (let q = 8 * v; q < 8 * v + 8; q++) {
		const w = c.weight[q];
		if (w === 0) continue;
		const j = 3 * c.index[q];
		b[j] += w * r[3 * v]; b[j + 1] += w * r[3 * v + 1]; b[j + 2] += w * r[3 * v + 2];
	}
	for (let i = 0; i < c.size; i++) {
		const ri = c.at[i] - c.first[i];
		let s = b[i];
		for (let j = c.first[i]; j < i; j++) s -= c.l[ri + j] * b[j];
		b[i] = s * c.l[ri + i];
	}
	for (let i = c.size - 1; i >= 0; i--) {
		const ri = c.at[i] - c.first[i];
		const v = b[i] * c.l[ri + i];
		b[i] = v;
		for (let j = c.first[i]; j < i; j++) b[j] -= c.l[ri + j] * v;
	}
	for (let v = 0; v < n; v++) for (let q = 8 * v; q < 8 * v + 8; q++) {
		const w = c.weight[q];
		if (w === 0) continue;
		const j = 3 * c.index[q];
		z[3 * v] += w * b[j]; z[3 * v + 1] += w * b[j + 1]; z[3 * v + 2] += w * b[j + 2];
	}
}

function dot(a: Float64Array, b: Float64Array): number {
	let s = 0;
	for (let i = 0; i < a.length; i++) s += a[i] * b[i];
	return s;
}

/** K u = f を解く。f は自由度ごとの力 [N]、u は変位 [mm] */
export function solveSystem(g: Grid, f: Float64Array, opts: SolveOptions = {}): SolveResult {
	const tol = opts.tol ?? 1e-7;
	const max = opts.maxIterations ?? 1500;
	const n = f.length;
	const diag = nodeInverses(g);
	const list = opts.blocks === false ? new Int32Array(0) : Int32Array.from(g.own.keys()).filter(e => g.own[e] >= 0 || g.held[e] >= 0);
	const blocks = factorBlocks(g, list);
	/** まとまりに入る節点の印。重なる所は、足したままにする（重なりの数で割ると反復が増えた） */
	const covered = new Uint8Array(g.nodeCount);
	for (const e of list) for (let i = 0; i < NODES; i++) covered[g.nodes[e * NODES + i]] = 1;
	const coarse = opts.coarse === false ? null : buildCoarse(g);
	const cb = new Float64Array(coarse?.size ?? 0);
	const precondition = (r: Float64Array, z: Float64Array) => {
		z.fill(0);
		for (let b = 0; b < list.length; b++) {
			gather(g.nodes, list[b] * NODES, r, XE);
			solvePacked(blocks, b * PACKED, XE);
			scatter(g.nodes, list[b] * NODES, XE, z);
		}
		for (let v = 0; v < g.nodeCount; v++) {
			if (covered[v] === 1) continue;
			const a = r[3 * v]; const b = r[3 * v + 1]; const c = r[3 * v + 2]; const o = 6 * v;
			z[3 * v] = diag[o] * a + diag[o + 1] * b + diag[o + 2] * c;
			z[3 * v + 1] = diag[o + 1] * a + diag[o + 3] * b + diag[o + 4] * c;
			z[3 * v + 2] = diag[o + 2] * a + diag[o + 4] * b + diag[o + 5] * c;
		}
		if (coarse != null) addCoarse(coarse, r, z, cb);
	};
	const u = new Float64Array(n);
	const r = f.slice();
	const z = new Float64Array(n);
	const q = new Float64Array(n);
	precondition(r, z);
	const p = z.slice();
	let rz = dot(r, z);
	const start = Math.sqrt(rz);
	if (!(start > 0)) return { u, iterations: 0, residual: 0 };
	for (let it = 1; it <= max; it++) {
		applyStiffness(g, p, q);
		const pq = dot(p, q);
		if (!(pq > 0)) throw new Cae3SolveError('notConverged');
		const a = rz / pq;
		for (let i = 0; i < n; i++) {
			u[i] += a * p[i];
			r[i] -= a * q[i];
		}
		precondition(r, z);
		const next = dot(r, z);
		const res = Math.sqrt(Math.abs(next)) / start;
		if (!Number.isFinite(res)) throw new Cae3SolveError('notConverged');
		opts.onProgress?.(it, Math.min(1, Math.max(0, Math.log(res) / Math.log(tol))));
		if (res <= tol) return { u, iterations: it, residual: res };
		const b = next / rz;
		rz = next;
		for (let i = 0; i < n; i++) p[i] = z[i] + b * p[i];
	}
	throw new Cae3SolveError('notConverged');
}
