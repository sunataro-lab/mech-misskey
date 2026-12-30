/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の面の上の積分と、色を付けて見せるための面の分割（Mech-Misskey で追加）。
// 三角形を格子の平面で切り、1 つの升に入った多角形ごとに積分する

import { NODES, PACKED, shape27 } from '@/utility/cae3/element.js';
import { locate } from '@/utility/cae3/grid.js';
import type { Grid } from '@/utility/cae3/grid.js';
import type { Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';

/** 多角形 p（3 つずつ）を、軸 d の座標が at 以下（keepLow）か以上の側だけにする */
function clip(p: number[], d: number, at: number, keepLow: boolean): number[] {
	const out: number[] = [];
	const n = p.length / 3;
	for (let i = 0; i < n; i++) {
		const a = 3 * i; const b = 3 * ((i + 1) % n);
		const da = keepLow ? at - p[a + d] : p[a + d] - at;
		const db = keepLow ? at - p[b + d] : p[b + d] - at;
		if (da >= 0) out.push(p[a], p[a + 1], p[a + 2]);
		if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
			// 隣の三角形と同じ点になるよう、いつも座標の小さい側の端から数える
			const low = p[a + d] < p[b + d];
			const u = low ? a : b; const v = low ? b : a;
			const k = (at - p[u + d]) / (p[v + d] - p[u + d]);
			for (let c = 0; c < 3; c++) out.push(c === d ? at : p[u + c] + k * (p[v + c] - p[u + c]));
		}
	}
	return out;
}

/** 三角形を、間隔 step の格子の平面で切り分けて、凸の多角形ごとに f を呼ぶ */
export function splitByGrid(s: Cae3Shape, t: number, lo: Vec3, step: Vec3, f: (polygon: number[]) => void): void {
	const start: number[] = [];
	for (let i = 0; i < 3; i++) for (let d = 0; d < 3; d++) start.push(s.vertices[3 * s.tri[3 * t + i] + d]);
	const cut = (p: number[], d: number) => {
		if (p.length < 9) return;
		if (d === 3) {
			f(p);
			return;
		}
		let a = Infinity; let b = -Infinity;
		for (let i = d; i < p.length; i += 3) {
			a = Math.min(a, p[i]);
			b = Math.max(b, p[i]);
		}
		const eps = 1e-7 * step[d];
		const i0 = Math.floor((a - lo[d] + eps) / step[d]) + 1;
		let rest = p;
		for (let i = i0; lo[d] + i * step[d] < b - eps; i++) {
			const at = lo[d] + i * step[d];
			cut(clip(rest, d, at, true), d + 1);
			rest = clip(rest, d, at, false);
			if (rest.length < 9) return;
		}
		cut(rest, d + 1);
	};
	cut(start, 0);
}

/** 三角形の積分点（重心座標 2 つと、面積に対する重み）。正方形の n × n のガウス点を三角形につぶしたもの */
function collapsed(x: readonly number[], w: readonly number[]): number[][] {
	const out: number[][] = [];
	for (let i = 0; i < x.length; i++) for (let j = 0; j < x.length; j++) {
		const u = (1 + x[i]) / 2; const v = (1 + x[j]) / 2;
		out.push([u, (1 - u) * v, w[i] * w[j] / 2 * (1 - u)]);
	}
	return out;
}

const G4 = [Math.sqrt(3 / 7 - 2 / 7 * Math.sqrt(1.2)), Math.sqrt(3 / 7 + 2 / 7 * Math.sqrt(1.2))];
const W4 = [(18 + Math.sqrt(30)) / 36, (18 - Math.sqrt(30)) / 36];
const FINE = collapsed([-G4[1], -G4[0], G4[0], G4[1]], [W4[1], W4[0], W4[0], W4[1]]);
/** 3 点（2 次まで正確） */
const COARSE = [[1 / 6, 1 / 6, 1 / 3], [2 / 3, 1 / 6, 1 / 3], [1 / 6, 2 / 3, 1 / 3]];

export type SurfacePoint = (cell: number, local: Float64Array, weight: number, normal: Vec3, p: Vec3) => void;

/** 面（三角形の番号の列）の上の積分点ごとに f を呼ぶ。weight は面積 [mm²] */
export function integrateSurface(s: Cae3Shape, g: Grid, tris: ArrayLike<number>, f: SurfacePoint): void {
	const local = new Float64Array(3);
	const inward: Vec3 = [0, 0, 0];
	const normal: Vec3 = [0, 0, 0];
	const p: Vec3 = [0, 0, 0];
	const small = 0.25 * Math.min(g.h[0], g.h[1], g.h[2]);
	for (let i = 0; i < tris.length; i++) {
		const t = tris[i];
		if (s.area[t] === 0) continue;
		for (let d = 0; d < 3; d++) {
			normal[d] = s.normal[3 * t + d];
			inward[d] = -normal[d];
		}
		splitByGrid(s, t, g.lo, g.h, q => {
			for (let k = 3; k + 5 < q.length; k += 3) {
				const ux = q[k] - q[0]; const uy = q[k + 1] - q[1]; const uz = q[k + 2] - q[2];
				const vx = q[k + 3] - q[0]; const vy = q[k + 4] - q[1]; const vz = q[k + 5] - q[2];
				const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
				if (area === 0) continue;
				const size = Math.max(Math.abs(ux), Math.abs(uy), Math.abs(uz), Math.abs(vx), Math.abs(vy), Math.abs(vz));
				for (const [a, b, w] of size < small ? COARSE : FINE) {
					p[0] = q[0] + a * ux + b * vx; p[1] = q[1] + a * uy + b * vy; p[2] = q[2] + a * uz + b * vz;
					const c = locate(g, p, inward, local);
					if (c >= 0) f(c, local, w * area, normal, p);
				}
			}
		});
	}
}

const N = new Float64Array(NODES);

/** 面に、単位面積あたりの力 traction(法線, 位置) [MPa] をかける。f は自由度ごとの力 [N] に足す */
export function addTraction(s: Cae3Shape, g: Grid, tris: ArrayLike<number>, traction: (normal: Vec3, p: Vec3) => Vec3, f: Float64Array): void {
	integrateSurface(s, g, tris, (c, x, w, normal, p) => {
		const t = traction(normal, p);
		shape27(x[0], x[1], x[2], N);
		for (let i = 0; i < NODES; i++) {
			const v = 3 * g.nodes[c * NODES + i];
			for (let d = 0; d < 3; d++) f[v + d] += w * N[i] * t[d];
		}
	});
}

/**
 * 支えのばねの強さの係数。面の単位面積あたり PENALTY × E / h のばねで支える（弱い形での固定。ペナルティ法）。
 *   I. Babuška, "The finite element method with penalty," Mathematics of Computation, vol. 27, pp. 221–228, 1973.
 *   doi:10.1090/S0025-5718-1973-0351118-5
 * ばねの縮みは、引っ張りの棒なら伸びの h / (PENALTY × 長さ) 倍。1000 なら、要素 10 個の長さの棒で 1 万分の 1 になる。
 * 面にかかる升では Nitsche の方法の係数が升の切れ方しだいで際限なく大きくなり、そのままでは精度が落ちるため
 *   F. de Prenter, C. Lehrenfeld, A. Massing, "A note on the stability parameter in Nitsche's method for unfitted boundary value problems," arXiv:1709.05832
 * 係数が一定で、行列がいつも正定値になるペナルティ法にした
 */
export const PENALTY = 1000;

export type SupportFace = { tris: Int32Array; fix: 'all' | 'normal' };

/** 支えのばねの剛性を、升ごとに作る。物の剛性とは別に持つ（桁が大きく違い、足すと物の側の桁が落ちるため） */
export function addSupports(s: Cae3Shape, g: Grid, supports: SupportFace[], E: number, penalty = PENALTY): void {
	const beta = penalty * E / Math.min(g.h[0], g.h[1], g.h[2]);
	const extra = new Map<number, Float64Array>();
	for (const sup of supports) {
		integrateSurface(s, g, sup.tris, (c, x, w, normal) => {
			let k = extra.get(c);
			if (k == null) extra.set(c, k = new Float64Array(PACKED));
			shape27(x[0], x[1], x[2], N);
			for (let i = 0; i < NODES; i++) for (let j = 0; j <= i; j++) {
				const v = beta * w * N[i] * N[j];
				for (let p = 0; p < 3; p++) {
					const row = 3 * i + p;
					const at = row * (row + 1) / 2 + 3 * j;
					if (sup.fix === 'all') k[at + p] += v;
					else for (let q = 0; q < (i === j ? p + 1 : 3); q++) k[at + q] += v * normal[p] * normal[q];
				}
			}
		});
	}
	g.held.fill(-1);
	g.springs = new Float64Array(extra.size * PACKED);
	let i = 0;
	for (const [c, k] of extra) {
		g.springs.set(k, i * PACKED);
		g.held[c] = i++;
	}
}

/** 支えの反力 [N]（物が支えから受ける力）を、支えごとに返す */
export function supportReactions(s: Cae3Shape, g: Grid, supports: SupportFace[], E: number, u: Float64Array, penalty = PENALTY): Vec3[] {
	const beta = penalty * E / Math.min(g.h[0], g.h[1], g.h[2]);
	return supports.map(sup => {
		const r: Vec3 = [0, 0, 0];
		integrateSurface(s, g, sup.tris, (c, x, w, normal) => {
			shape27(x[0], x[1], x[2], N);
			const v: Vec3 = [0, 0, 0];
			for (let i = 0; i < NODES; i++) for (let d = 0; d < 3; d++) v[d] += N[i] * u[3 * g.nodes[c * NODES + i] + d];
			const vn = v[0] * normal[0] + v[1] * normal[1] + v[2] * normal[2];
			for (let d = 0; d < 3; d++) r[d] -= beta * w * (sup.fix === 'all' ? v[d] : vn * normal[d]);
		});
		return r;
	});
}

/** 支えで止まらない剛体の動き。translation は動く向き、rotation は回る軸の向き（どちらも単位ベクトルか 0）、center は回転の中心 [mm] */
export type FreeMotion = { translation: Vec3; rotation: Vec3; center: Vec3 };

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

/**
 * 支えで止まらない剛体の動き（平行移動と回転の 6 つの組み合わせ）を、解く前に面の形だけから探す。無ければ空。
 * 回転は、形の大きさの半分を掛けて、平行移動と同じ長さの単位にそろえる
 */
export function freeMotions(s: Cae3Shape, supports: SupportFace[]): FreeMotion[] {
	const center = s.lo.map((v, d) => (v + s.hi[d]) / 2) as Vec3;
	const L = Math.hypot(s.hi[0] - s.lo[0], s.hi[1] - s.lo[1], s.hi[2] - s.lo[2]) / 2;
	const m = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
	const row = new Array<number>(6).fill(0);
	const add = (x: Vec3, dir: Vec3, w: number) => {
		// 剛体の動き t + ω × x の、向き dir の成分
		row[0] = dir[0]; row[1] = dir[1]; row[2] = dir[2];
		row[3] = (x[1] * dir[2] - x[2] * dir[1]) / L; row[4] = (x[2] * dir[0] - x[0] * dir[2]) / L; row[5] = (x[0] * dir[1] - x[1] * dir[0]) / L;
		for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) m[i][j] += w * row[i] * row[j];
	};
	for (const sup of supports) {
		for (const t of sup.tris) {
			if (s.area[t] === 0) continue;
			const v = [0, 1, 2].map(i => [0, 1, 2].map(d => s.vertices[3 * s.tri[3 * t + i] + d] - center[d]));
			const n: Vec3 = [s.normal[3 * t], s.normal[3 * t + 1], s.normal[3 * t + 2]];
			// 辺の中点の 3 点で、2 次まで正確
			for (let e = 0; e < 3; e++) {
				const x = [0, 1, 2].map(d => (v[e][d] + v[(e + 1) % 3][d]) / 2) as Vec3;
				if (sup.fix === 'normal') add(x, n, s.area[t] / 3);
				else for (const dir of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) add(x, dir, s.area[t] / 3);
			}
		}
	}
	const { values, vectors } = jacobiEigen(m);
	const top = Math.max(...values);
	const free = values.map((v, k) => (v > 1e-7 * top ? null : vectors.map(r => r[k]))).filter(v => v != null);
	if (free.length === 0) return [];
	// 止まらない動きの組み合わせ方は 1 通りではないので、回転を含まない平行移動を先に取り出す
	const turn = jacobiEigen(free.map(p => free.map(q => p[3] * q[3] + p[4] * q[4] + p[5] * q[5])));
	const out: FreeMotion[] = [];
	for (let k = 0; k < free.length; k++) {
		const w = [0, 1, 2, 3, 4, 5].map(i => free.reduce((sum, v, j) => sum + v[i] * turn.vectors[j][k], 0));
		const t: Vec3 = [w[0], w[1], w[2]];
		const r: Vec3 = [w[3] / L, w[4] / L, w[5] / L];
		const rl = Math.hypot(...r);
		if (rl * L < 1e-3) {
			const tl = Math.hypot(...t);
			out.push({ translation: t.map(c => c / tl) as Vec3, rotation: [0, 0, 0], center });
			continue;
		}
		// 軸の通る点は x = ω × t / |ω|²。軸に沿った移動が残れば、それも返す
		const axis = r.map(c => c / rl) as Vec3;
		const slide = t[0] * axis[0] + t[1] * axis[1] + t[2] * axis[2];
		out.push({
			translation: Math.abs(slide) > 1e-3 ? axis.map(c => c * Math.sign(slide)) as Vec3 : [0, 0, 0],
			rotation: axis,
			center: [r[1] * t[2] - r[2] * t[1], r[2] * t[0] - r[0] * t[2], r[0] * t[1] - r[1] * t[0]].map((c, d) => center[d] + c / (rl * rl)) as Vec3,
		});
	}
	return out;
}
