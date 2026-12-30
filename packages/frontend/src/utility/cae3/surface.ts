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
import { supportNormal, supportNormals, unheldMotions } from '@/utility/cae3/support-normals.js';
import { jacobiEigen } from '@/utility/cae3/support-shape.js';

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

/** 全部の三角形を splitByGrid で切り分けたときの、多角形の数の見積もり。三角形ごとに 1 + 横切る平面の数 + 平面どうしの交わる線が通る数 */
export function countPieces(s: Cae3Shape, step: Vec3): number {
	const v = s.vertices;
	let sum = 0;
	for (let t = 0; t < s.area.length; t++) {
		if (s.area[t] === 0) continue;
		sum++;
		for (let d = 0; d < 3; d++) {
			const a = v[3 * s.tri[3 * t] + d]; const b = v[3 * s.tri[3 * t + 1] + d]; const c = v[3 * s.tri[3 * t + 2] + d];
			sum += (Math.max(a, b, c) - Math.min(a, b, c)) / step[d] + s.area[t] * Math.abs(s.normal[3 * t + d]) / (step[(d + 1) % 3] * step[(d + 2) % 3]);
		}
	}
	return sum;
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

export type SurfacePoint = (cell: number, local: Float64Array, weight: number, normal: Vec3, p: Vec3, i: number) => void;

/** 面（三角形の番号の列）の上の積分点ごとに f を呼ぶ。weight は面積 [mm²]、normal は三角形の法線、i は tris の何番目か */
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
					if (c >= 0) f(c, local, w * area, normal, p, i);
				}
			}
		});
	}
}

const N = new Float64Array(NODES);

/**
 * 面に、単位面積あたりの力 traction(法線, 位置) [MPa] をかける。f は自由度ごとの力 [N] に足す。
 * 法線は三角形のもの。圧力は、閉じた面の合力とモーメントがちょうど 0 になり、円い穴の内圧も軸を回さない
 */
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

/** 支える面。normal は、面に垂直な向きだけの固定（曲面の向きは support-normals.ts で作る） */
export type SupportFace = { tris: Int32Array; fix: 'all' | 'normal' };

/** 支える面の上の積分点ごとに f を呼ぶ。normal は支えの向き（fix が all なら使わない） */
function integrateSupport(s: Cae3Shape, g: Grid, sup: SupportFace, f: (cell: number, local: Float64Array, weight: number, normal: Vec3) => void): void {
	if (sup.fix === 'all') {
		integrateSurface(s, g, sup.tris, f);
		return;
	}
	const normals = supportNormals(s, sup.tris);
	const n: Vec3 = [0, 0, 0];
	integrateSurface(s, g, sup.tris, (c, x, w, _, p, i) => {
		supportNormal(s, normals, i, sup.tris[i], p, n);
		f(c, x, w, n);
	});
}

/** 支えのばねの剛性を、升ごとに作る。物の剛性とは別に持つ（桁が大きく違い、足すと物の側の桁が落ちるため） */
export function addSupports(s: Cae3Shape, g: Grid, supports: SupportFace[], E: number, penalty = PENALTY): void {
	const beta = penalty * E / Math.min(g.h[0], g.h[1], g.h[2]);
	const extra = new Map<number, Float64Array>();
	const pairs = NODES * (NODES + 1) / 2;
	const nn = new Float64Array(6);
	for (const sup of supports) {
		// 升ごとに ∫ Ni Nj を集めて、あとで 3 × 3 に広げる。normal なら、∫ Ni Nj np nq（xx, yy, zz, xy, yz, zx の順）
		const parts = sup.fix === 'all' ? 1 : 6;
		const sums = new Map<number, Float64Array>();
		integrateSupport(s, g, sup, (c, x, w, n) => {
			let k = sums.get(c);
			if (k == null) sums.set(c, k = new Float64Array(parts * pairs));
			shape27(x[0], x[1], x[2], N);
			if (parts === 1) {
				nn[0] = 1;
			} else {
				nn[0] = n[0] * n[0]; nn[1] = n[1] * n[1]; nn[2] = n[2] * n[2]; nn[3] = n[0] * n[1]; nn[4] = n[1] * n[2]; nn[5] = n[2] * n[0];
			}
			for (let q = 0, at = 0; q < parts; q++) {
				const v = beta * w * nn[q];
				for (let i = 0; i < NODES; i++) {
					const vi = v * N[i];
					for (let j = 0; j <= i; j++) k[at++] += vi * N[j];
				}
			}
		});
		for (const [c, sum] of sums) {
			let k = extra.get(c);
			if (k == null) extra.set(c, k = new Float64Array(PACKED));
			for (let i = 0; i < NODES; i++) for (let j = 0; j <= i; j++) {
				const pair = i * (i + 1) / 2 + j;
				for (let p = 0; p < 3; p++) {
					const row = 3 * i + p;
					const at = row * (row + 1) / 2 + 3 * j;
					if (parts === 1) k[at + p] += sum[pair];
					else for (let q = 0; q < (i === j ? p + 1 : 3); q++) k[at + q] += sum[(p === q ? p : p + q === 1 ? 3 : p + q === 3 ? 4 : 5) * pairs + pair];
				}
			}
		}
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
		integrateSupport(s, g, sup, (c, x, w, normal) => {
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

/**
 * 支えで止まらない剛体の動き（平行移動と回転の 6 つの組み合わせ）を、解く前に面の形だけから探す。無ければ空。
 * 回転は、形の大きさの半分を掛けて、平行移動と同じ長さの単位にそろえる。
 * 完全固定の面は、面積があれば、どんなに細くても 6 つの動きを全部止める（広がりのある面の全部の点が動かないため）
 */
export function freeMotions(s: Cae3Shape, supports: SupportFace[]): FreeMotion[] {
	if (supports.some(sup => sup.fix === 'all' && sup.tris.some(t => s.area[t] > 0))) return [];
	const center = s.lo.map((v, d) => (v + s.hi[d]) / 2) as Vec3;
	const L = Math.hypot(s.hi[0] - s.lo[0], s.hi[1] - s.lo[1], s.hi[2] - s.lo[2]) / 2;
	const free = unheldMotions(s, supports.filter(sup => sup.fix === 'normal').map(({ tris }) => ({ tris, normals: supportNormals(s, tris) })), center, L);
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
