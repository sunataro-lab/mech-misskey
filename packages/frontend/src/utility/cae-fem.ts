/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の有限要素法（Mech-Misskey で追加。mech.5）。
// 6 節点の三角形（2 次のアイソパラメトリック要素）で、平面応力・平面ひずみ・軸対称（2026.12.0-mech.8）の線形弾性を解く。
// 熱応力（一様な温度変化。mech.11 から熱伝導の温度の分布も）、固有振動（部分空間法）、トポロジー最適化（SIMP 法・密度フィルタ・最適性規準法）も扱う。
// 単位は mm・N・MPa。質量は t（= 1000 kg）にして、振動数が Hz で出るようにする

import type { CaeMesh } from '@/utility/cae-mesh.js';
import type { CaeModel, CaePlane } from '@/utility/cae-model.js';
import type { V3 } from '@/utility/composite.js';
import { PIVOT_TOL_LOOSE, SingularError, SparseSolver, SparseSym, symmetricEigen } from '@/utility/mech-linear.js';
import { assertNever, axisTolerance, bodyInSolverUnits, densityOf, hasBody, isAxisym, orthoLamina, orthoLaminate, signedArea } from '@/utility/cae-model.js';
import { loadFactor, toMaterial } from '@/utility/composite.js';

export class CaeSolveError extends Error {
	constructor(public code: 'unstable' | 'noSupport' | 'noLoad' | 'tempMismatch' | 'bodyTopology' | 'axisymOnly') {
		super(code);
	}
}

// 三角形の 3 点の積分（2 次まで正確）
export const GAUSS3: [number, number, number][] = [
	[1 / 6, 1 / 6, 1 / 6],
	[2 / 3, 1 / 6, 1 / 6],
	[1 / 6, 2 / 3, 1 / 6],
];

// 三角形の 6 点の積分（4 次まで正確。Dunavant）。重みは面積 1/2 に合わせてある
export const GAUSS6: [number, number, number][] = (() => {
	const a1 = 0.445948490915965; const w1 = 0.223381589678011;
	const a2 = 0.091576213509771; const w2 = 0.109951743655322;
	const pts: [number, number, number][] = [];
	for (const [a, w] of [[a1, w1], [a2, w2]]) {
		const b = 1 - 2 * a;
		pts.push([a, a, w / 2], [b, a, w / 2], [a, b, w / 2]);
	}
	return pts;
})();

/** 自然座標 (ξ, η) での形状関数と、その ξ・η での微分。並びは隅 1, 2, 3、中点 12, 23, 31 */
export function shape(xi: number, eta: number): { n: number[]; dxi: number[]; deta: number[] } {
	const l1 = 1 - xi - eta;
	const l2 = xi;
	const l3 = eta;
	return {
		n: [l1 * (2 * l1 - 1), l2 * (2 * l2 - 1), l3 * (2 * l3 - 1), 4 * l1 * l2, 4 * l2 * l3, 4 * l3 * l1],
		dxi: [-(4 * l1 - 1), 4 * l2 - 1, 0, 4 * (l1 - l2), 4 * l3, -4 * l3],
		deta: [-(4 * l1 - 1), 0, 4 * l3 - 1, -4 * l2, 4 * l2, 4 * (l1 - l3)],
	};
}

/** 弾性の行列 D（σ = D ε、行の順）。成分の並びは平面が x, y, xy の 3 つ、軸対称が r, z, rz, θ の 4 つ */
export function elasticity(E: number, nu: number, plane: CaePlane): number[] {
	switch (plane) {
		case 'stress': {
			const c = E / (1 - nu * nu);
			return [c, c * nu, 0, c * nu, c, 0, 0, 0, c * (1 - nu) / 2];
		}
		case 'strain': {
			const c = E / ((1 + nu) * (1 - 2 * nu));
			return [c * (1 - nu), c * nu, 0, c * nu, c * (1 - nu), 0, 0, 0, c * (1 - 2 * nu) / 2];
		}
		case 'axisym': {
			const c = E / ((1 + nu) * (1 - 2 * nu));
			const a = c * (1 - nu);
			const b = c * nu;
			return [
				a, b, 0, b,
				b, a, 0, b,
				0, 0, c * (1 - 2 * nu) / 2, 0,
				b, b, 0, a,
			];
		}
		default: return assertNever(plane);
	}
}

/**
 * 断面の積分のしかた（2026.12.0-mech.8）。面積 dA にかける重みは t × ring(x) で、
 * 平面なら板の厚さ × 1、軸対称なら 2π × r（1 周分）
 */
export type CaeSection = {
	/** ひずみと応力の成分の数 */
	nc: 3 | 4;
	t: number;
	ring: (x: number) => number;
	/** 剛性と熱伝導の積分の点。軸対称は r がかかって次数が上がるので増やす */
	gauss: readonly (readonly [number, number, number])[];
	/** 軸対称なら、軸の上とみなす半径の上限 [mm]。平面なら null */
	axis: number | null;
};

export function sectionOf(m: CaeModel): CaeSection {
	switch (m.plane) {
		case 'stress':
		case 'strain':
			return { nc: 3, t: m.thickness, ring: () => 1, gauss: GAUSS3, axis: null };
		case 'axisym':
			return { nc: 4, t: 2 * Math.PI, ring: x => x, gauss: GAUSS6, axis: axisTolerance(m) };
		default: return assertNever(m.plane);
	}
}

/** 要素の中の点の x 座標（軸対称では半径） */
export function xAt(xy: Float64Array, nodes: ArrayLike<number>, n: ArrayLike<number>): number {
	let x = 0;
	for (let k = 0; k < 6; k++) x += n[k] * xy[nodes[k] * 2];
	return x;
}

/**
 * ひずみの行列 B（成分の数 × 12）。初めの 3 行は bMatrix と同じ。軸対称の 4 行目は周方向のひずみ εθ = u_r / r で、
 * 軸の上では r → 0 の極限の εr にする
 */
export function strainMatrix(sec: CaeSection, xy: Float64Array, nodes: ArrayLike<number>, xi: number, eta: number): { b: Float64Array; det: number; n: number[]; x: number } {
	const p = bMatrix(xy, nodes, xi, eta);
	const x = xAt(xy, nodes, p.n);
	if (sec.axis == null) return { ...p, x };
	const b = new Float64Array(48);
	b.set(p.b);
	for (let k = 0; k < 6; k++) b[36 + k * 2] = x <= sec.axis ? p.b[k * 2] : p.n[k] / x;
	return { ...p, b, x };
}

/** 要素の点 (ξ, η) でのひずみの行列 B（3 × 12）と、ヤコビアンの行列式 */
export function bMatrix(xy: Float64Array, nodes: ArrayLike<number>, xi: number, eta: number): { b: Float64Array; det: number; n: number[] } {
	const s = shape(xi, eta);
	let j11 = 0; let j12 = 0; let j21 = 0; let j22 = 0;
	for (let k = 0; k < 6; k++) {
		const x = xy[nodes[k] * 2];
		const y = xy[nodes[k] * 2 + 1];
		j11 += s.dxi[k] * x; j12 += s.dxi[k] * y;
		j21 += s.deta[k] * x; j22 += s.deta[k] * y;
	}
	const det = j11 * j22 - j12 * j21;
	const b = new Float64Array(36);
	for (let k = 0; k < 6; k++) {
		const dx = (j22 * s.dxi[k] - j12 * s.deta[k]) / det;
		const dy = (-j21 * s.dxi[k] + j11 * s.deta[k]) / det;
		b[k * 2] = dx; // εx
		b[12 + k * 2 + 1] = dy; // εy
		b[24 + k * 2] = dy; // γxy
		b[24 + k * 2 + 1] = dx;
	}
	return { b, det, n: s.n };
}

/**
 * 要素の剛性の行列（12 × 12、弾性の行列 D）と、熱のひずみ ε0（成分ごと）による節点の力。
 * dTn（要素の 6 つの節点の温度の変化 [K]。mech.11）があれば、ε0 は 1 K あたりの熱のひずみとして読み、
 * 積分の点ごとに形状関数で補間した温度の変化を掛ける
 */
export function elementStiffness(xy: Float64Array, nodes: ArrayLike<number>, d: number[], sec: CaeSection, eps0: readonly number[], dTn?: ArrayLike<number>): { k: Float64Array; fth: Float64Array; area: number } {
	const k = new Float64Array(144);
	const fth = new Float64Array(12);
	let area = 0;
	const { nc } = sec;
	let hasTh = eps0.some(v => v !== 0);
	if (hasTh && dTn != null) {
		hasTh = false;
		for (let i = 0; i < 6; i++) if (dTn[i] !== 0) hasTh = true;
	}
	const sig0 = mulD(d, eps0);
	const db = new Float64Array(nc);
	for (const [xi, eta, w] of sec.gauss) {
		const { b, det, n, x } = strainMatrix(sec, xy, nodes, xi, eta);
		const f = w * det * sec.t * sec.ring(x);
		area += w * det;
		for (let j = 0; j < 12; j++) {
			// DB の j 列
			for (let r = 0; r < nc; r++) {
				let s = 0;
				for (let c = 0; c < nc; c++) s += d[r * nc + c] * b[c * 12 + j];
				db[r] = s;
			}
			for (let i = 0; i < 12; i++) {
				let s = 0;
				for (let r = 0; r < nc; r++) s += b[r * 12 + i] * db[r];
				k[i * 12 + j] += f * s;
			}
		}
		if (hasTh) {
			let g = 1;
			if (dTn != null) {
				g = 0;
				for (let a = 0; a < 6; a++) g += n[a] * dTn[a];
			}
			const fg = f * g;
			for (let i = 0; i < 12; i++) {
				let s = 0;
				for (let r = 0; r < nc; r++) s += b[r * 12 + i] * sig0[r];
				fth[i] += fg * s;
			}
		}
	}
	return { k, fth, area };
}

/** 要素の質量の行列（12 × 12、整合質量） */
function elementMass(xy: Float64Array, nodes: ArrayLike<number>, rhoT: number): Float64Array {
	const m = new Float64Array(144);
	for (const [xi, eta, w] of GAUSS6) {
		const { n, det } = bMatrix(xy, nodes, xi, eta);
		const f = w * det * rhoT;
		for (let a = 0; a < 6; a++) {
			for (let c = 0; c < 6; c++) {
				const v = f * n[a] * n[c];
				m[(a * 2) * 12 + c * 2] += v;
				m[(a * 2 + 1) * 12 + c * 2 + 1] += v;
			}
		}
	}
	return m;
}

/**
 * 弾性の行列 D と、熱のひずみ [εx, εy, γxy]（軸対称は [εr, εz, γrz, εθ]。eps1 は 1 K あたり、eps0 は一様な ΔT のとき）。
 * 直交異方性（mech.8）は繊維の向きに回した Q̄ と ᾱ·ΔT（平面応力だけ）
 */
export function materialParams(m: CaeModel): { d: number[]; eps1: number[]; eps0: number[] } {
	if (m.ortho != null) {
		// 一方向材は 1 枚の積層と同じ（A/h = Q̄、A⁻¹·N_T = ᾱ）。積層（mech.2）は面内の剛性 A/h と、A⁻¹·N_T·ΔT
		const L = orthoLaminate(m.ortho);
		if (L == null) throw new Error('ortho');
		const eT = mulM3(L.AhInv, [L.r.NT1[0] / L.r.h, L.r.NT1[1] / L.r.h, L.r.NT1[2] / L.r.h]);
		return { d: L.Ah, eps1: eT, eps0: [eT[0] * m.dT, eT[1] * m.dT, eT[2] * m.dT] };
	}
	const { E, nu, alpha } = m.material;
	const d = elasticity(E, nu, m.plane);
	const eps1 = thermalStrain(m.plane, nu, alpha);
	return { d, eps1, eps0: eps1.map(v => v * m.dT) };
}

/** 等方の材料の、1 K あたりの熱のひずみ */
function thermalStrain(plane: CaePlane, nu: number, alpha: number): number[] {
	switch (plane) {
		case 'stress': return [alpha, alpha, 0];
		// 厚さの向きの伸びが拘束されるぶん、面内の熱ひずみが (1 + ν) 倍になる
		case 'strain': return [alpha * (1 + nu), alpha * (1 + nu), 0];
		// 周方向にも同じだけ伸びる
		case 'axisym': return [alpha, alpha, 0, alpha];
		default: return assertNever(plane);
	}
}

/** 正方の行列（行の順）× ベクトル */
function mulD(d: readonly number[], v: readonly number[]): number[] {
	const n = v.length;
	return v.map((_, r) => {
		let s = 0;
		for (let c = 0; c < n; c++) s += d[r * n + c] * v[c];
		return s;
	});
}

/** 要素の 6 つの節点の温度の変化（温度の分布が無ければ undefined） */
export function elementDT(temp: Float64Array | null | undefined, nodes: ArrayLike<number>): number[] | undefined {
	if (temp == null) return undefined;
	return [temp[nodes[0]], temp[nodes[1]], temp[nodes[2]], temp[nodes[3]], temp[nodes[4]], temp[nodes[5]]];
}

function mulM3(m: readonly number[], v: readonly number[]): V3 {
	return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

export type CaeBc = {
	/** 固定する自由度（節点 × 2 + 0 が x、+ 1 が y） */
	fixed: Uint8Array;
	/** 外から加える節点の力 [N] */
	force: Float64Array;
};

/** 2 次の線分（a, 中点, b）の 3 点のガウス積分。f(形状関数 [a, 中点, b], 位置, 線分の向きの微分 [dx, dy], 重み) を呼ぶ */
function edgeIntegral(xy: Float64Array, a: number, mid: number, b: number, f: (n: [number, number, number], p: [number, number], d: [number, number], w: number) => void): void {
	for (const [s, gw] of [[0.5 - Math.sqrt(15) / 10, 5 / 18], [0.5, 8 / 18], [0.5 + Math.sqrt(15) / 10, 5 / 18]]) {
		const na = (1 - s) * (1 - 2 * s); const nm = 4 * s * (1 - s); const nb = s * (2 * s - 1);
		const da = 4 * s - 3; const dm = 4 - 8 * s; const db = 4 * s - 1;
		f([na, nm, nb],
			[na * xy[a * 2] + nm * xy[mid * 2] + nb * xy[b * 2], na * xy[a * 2 + 1] + nm * xy[mid * 2 + 1] + nb * xy[b * 2 + 1]],
			[da * xy[a * 2] + dm * xy[mid * 2] + db * xy[b * 2], da * xy[a * 2 + 1] + dm * xy[mid * 2 + 1] + db * xy[b * 2 + 1]], gw);
	}
}

/** 圧力を節点の力にして足す（2026.12.0-mech.8）。面に垂直に、形を押す向きが正 */
function addPressures(model: CaeModel, mesh: CaeMesh, force: Float64Array): void {
	if (model.pressures == null || model.pressures.length === 0) return;
	// 境界の線分は、反時計回りの外形と時計回りの穴の縁を、形の内側が左になるようにたどる。
	// 編集ページで外形が時計回りになったときは、外形の線分だけ向きが逆になる
	const outer = signedArea(model.outline) >= 0 ? 1 : -1;
	const sec = sectionOf(model);
	for (const { target, p } of model.pressures) {
		if (target.kind === 'vertex' || p === 0) continue;
		const kind = target.kind === 'edge' ? 0 : 1;
		const sign = kind === 0 ? outer : 1;
		for (const [a, mid, b, k, i] of mesh.boundary) {
			if (k !== kind || i !== target.i) continue;
			const ids = [a, mid, b];
			edgeIntegral(mesh.xy, a, mid, b, (n, [x], [dx, dy], w) => {
				// 外向きの法線 × 長さ = (dy, −dx)。押す力はその逆
				const c = -p * sign * sec.t * sec.ring(x) * w;
				for (let q = 0; q < 3; q++) {
					force[ids[q] * 2] += c * n[q] * dy;
					force[ids[q] * 2 + 1] -= c * n[q] * dx;
				}
			});
		}
	}
}

/** 体積力（重力・加速度・遠心力）を節点の力にして足す（2026.12.0-mech.8） */
function addBodyForce(model: CaeModel, mesh: CaeMesh, force: Float64Array): void {
	const body = bodyInSolverUnits(model);
	if (body == null) return;
	const sec = sectionOf(model);
	// 軸対称の回転は z 軸のまわりだけなので、遠心力は半径の向きだけ
	const omega2y = isAxisym(model) ? 0 : body.omega2;
	const ne = mesh.tri.length / 6;
	for (let e = 0; e < ne; e++) {
		const nodes = mesh.tri.subarray(e * 6, e * 6 + 6);
		for (const [xi, eta, w] of GAUSS6) {
			const { n, det } = bMatrix(mesh.xy, nodes, xi, eta);
			let x = 0; let y = 0;
			for (let k = 0; k < 6; k++) { x += n[k] * mesh.xy[nodes[k] * 2]; y += n[k] * mesh.xy[nodes[k] * 2 + 1]; }
			const c = w * det * sec.t * sec.ring(x) * body.rho;
			const fx = c * (body.ax + body.omega2 * (x - body.cx));
			const fy = c * (body.ay + omega2y * (y - body.cy));
			for (let k = 0; k < 6; k++) {
				force[nodes[k] * 2] += fx * n[k];
				force[nodes[k] * 2 + 1] += fy * n[k];
			}
		}
	}
}

/**
 * 支えと荷重（圧力と体積力も。2026.12.0-mech.8）を、節点の自由度と節点の力にする。
 * 軸対称では、軸の上の節点を半径方向に動かないようにし、節点の力は 1 周分で持つ
 */
export function applyBoundary(model: CaeModel, mesh: CaeMesh): CaeBc {
	const nn = mesh.xy.length / 2;
	const fixed = new Uint8Array(nn * 2);
	const force = new Float64Array(nn * 2);
	const sec = sectionOf(model);
	if (sec.axis != null) for (let n = 0; n < nn; n++) if (mesh.xy[n * 2] <= sec.axis) fixed[n * 2] = 1;
	const nodesOf = (t: CaeModel['supports'][number]['target']): number[] =>
		t.kind === 'edge' ? mesh.edgeNodes[t.i] : t.kind === 'hole' ? mesh.holeNodes[t.i] : [mesh.vertexNodes[t.i]];
	for (const s of model.supports) {
		for (const n of nodesOf(s.target)) {
			if (s.fix !== 'y') fixed[n * 2] = 1;
			if (s.fix !== 'x') fixed[n * 2 + 1] = 1;
		}
	}
	for (const l of model.loads) {
		const add = new Float64Array(nn * 2);
		if (l.target.kind === 'vertex') {
			const n = mesh.vertexNodes[l.target.i];
			add[n * 2] = l.fx;
			add[n * 2 + 1] = l.fy;
		} else {
			const kind = l.target.kind === 'edge' ? 0 : 1;
			const segs = mesh.boundary.filter(b => b[3] === kind && b[4] === l.target.i);
			// 線分ごとの重み（2 次の線分の整合な節点の力。辺は一様（軸対称では面積あたりで一様）、穴はピンが押す向きの cos の分布）
			let fdir = [0, 0];
			let hole = null as CaeModel['holes'][number] | null;
			if (kind === 1) {
				hole = model.holes[l.target.i];
				const len = Math.hypot(l.fx, l.fy);
				fdir = len > 0 ? [l.fx / len, l.fy / len] : [0, 0];
			}
			let total = 0;
			const w = new Float64Array(nn);
			for (const [a, mid, b] of segs) {
				const pa = [mesh.xy[a * 2], mesh.xy[a * 2 + 1]];
				const pb = [mesh.xy[b * 2], mesh.xy[b * 2 + 1]];
				const pm = [mesh.xy[mid * 2], mesh.xy[mid * 2 + 1]];
				// 2 次の線分を 3 点のガウス積分で
				for (const [s, gw] of [[0.5 - Math.sqrt(15) / 10, 5 / 18], [0.5, 8 / 18], [0.5 + Math.sqrt(15) / 10, 5 / 18]]) {
					const na = (1 - s) * (1 - 2 * s); const nm = 4 * s * (1 - s); const nb = s * (2 * s - 1);
					const dna = 4 * s - 3; const dnm = 4 - 8 * s; const dnb = 4 * s - 1;
					const px = na * pa[0] + nm * pm[0] + nb * pb[0];
					const py = na * pa[1] + nm * pm[1] + nb * pb[1];
					const jl = Math.hypot(dna * pa[0] + dnm * pm[0] + dnb * pb[0], dna * pa[1] + dnm * pm[1] + dnb * pb[1]);
					let q = 1;
					if (hole != null) {
						const ex = (px - hole.x) / hole.r;
						const ey = (py - hole.y) / hole.r;
						q = Math.max(0, ex * fdir[0] + ey * fdir[1]);
					}
					const v = q * jl * gw * sec.ring(px);
					w[a] += na * v; w[mid] += nm * v; w[b] += nb * v;
					total += v;
				}
			}
			if (total <= 0) continue;
			if (hole == null) {
				// 辺: 一様な分布。合計が (fx, fy) になるように
				for (let n = 0; n < nn; n++) {
					if (w[n] === 0) continue;
					add[n * 2] = l.fx * w[n] / total;
					add[n * 2 + 1] = l.fy * w[n] / total;
				}
			} else {
				// 穴: 縁を押す力（半径の向き）。合計の力が (fx, fy) になるよう大きさをそろえる
				let sx = 0; let sy = 0;
				const dirs: [number, number, number][] = [];
				for (let n = 0; n < nn; n++) {
					if (w[n] === 0) continue;
					const ex = (mesh.xy[n * 2] - hole.x) / hole.r;
					const ey = (mesh.xy[n * 2 + 1] - hole.y) / hole.r;
					dirs.push([n, ex * w[n], ey * w[n]]);
					sx += ex * w[n]; sy += ey * w[n];
				}
				const proj = sx * fdir[0] + sy * fdir[1];
				const len = Math.hypot(l.fx, l.fy);
				if (proj <= 0) continue;
				for (const [n, dx, dy] of dirs) {
					add[n * 2] = dx / proj * len;
					add[n * 2 + 1] = dy / proj * len;
				}
			}
		}
		for (let i = 0; i < nn * 2; i++) force[i] += add[i];
	}
	addPressures(model, mesh, force);
	addBodyForce(model, mesh, force);
	return { fixed, force };
}

export type CaeField = {
	/** 変位 [mm]（x, y の順） */
	u: Float64Array;
	/** 節点の応力 [MPa]（要素の値を節点で平均したもの） */
	sx: Float64Array;
	sy: Float64Array;
	txy: Float64Array;
	/** 周方向の応力 σθ [MPa]（軸対称だけ。sx・sy・txy は σr・σz・τrz になる。2026.12.0-mech.8） */
	st?: Float64Array;
	mises: Float64Array;
	/** 節点のミーゼス応力（上の節点で平均した応力から出したもの）の最大と、その節点 */
	maxMises: number;
	maxMisesNode: number;
	/**
	 * 直交異方性のとき（mech.8）だけ。節点ごとの Tsai-Wu の強度比の逆数 1/R（R は、その点の応力 [σ1, σ2, τ12] を何倍すると
	 * Tsai-Wu の式の左辺が 1 になるか。1 以上で壊れる）。F12 は composite.ts と同じ −1/2·√(F11·F22)
	 */
	strength?: Float64Array;
	maxStrength?: number;
	maxStrengthNode?: number;
	maxDisp: number;
	/** 支えの反力の合計 [N]（軸対称では 1 周分。半径方向の合力は 0） */
	reaction: [number, number];
};

export type Assembled = {
	k: SparseSym;
	m: SparseSym | null;
	fth: Float64Array;
	/** 自由度 → 自由な自由度の番号（固定は −1） */
	map: Int32Array;
	nFree: number;
	ke: Float64Array[];
};

/** 剛性（と質量）を組み立てる。density があれば要素の剛性に density^p を掛ける（トポロジー最適化） */
export function assemble(model: CaeModel, mesh: CaeMesh, bc: CaeBc, opts: { mass?: boolean; density?: Float64Array; penal?: number; ke?: Float64Array[]; temp?: Float64Array | null } = {}): Assembled {
	const nn = mesh.xy.length / 2;
	const ne = mesh.tri.length / 6;
	const map = new Int32Array(nn * 2).fill(-1);
	let nFree = 0;
	for (let i = 0; i < nn * 2; i++) if (!bc.fixed[i]) map[i] = nFree++;
	const k = new SparseSym(nFree);
	const m = opts.mass ? new SparseSym(nFree) : null;
	const fth = new Float64Array(nn * 2);
	const { d, eps0, eps1 } = materialParams(model);
	const sec = sectionOf(model);
	// 質量は t/mm³（kg/m³ × 1e-12）
	const rhoT = densityOf(model) * 1e-12 * model.thickness;
	const keList: Float64Array[] = opts.ke ?? [];
	const dofs = new Int32Array(12);
	for (let e = 0; e < ne; e++) {
		const nodes = mesh.tri.subarray(e * 6, e * 6 + 6);
		let ke = keList[e] as Float64Array | undefined;
		if (ke == null) {
			const r = opts.temp != null ? elementStiffness(mesh.xy, nodes, d, sec, eps1, elementDT(opts.temp, nodes)) : elementStiffness(mesh.xy, nodes, d, sec, eps0);
			ke = r.k;
			keList[e] = ke;
			for (let i = 0; i < 12; i++) fth[nodes[i >> 1] * 2 + (i & 1)] += r.fth[i];
		}
		const scale = opts.density != null ? Math.max(1e-9, opts.density[e] ** (opts.penal ?? 3)) : 1;
		for (let i = 0; i < 12; i++) dofs[i] = map[nodes[i >> 1] * 2 + (i & 1)];
		for (let i = 0; i < 12; i++) {
			const gi = dofs[i];
			if (gi < 0) continue;
			for (let j = 0; j < 12; j++) {
				const gj = dofs[j];
				if (gj < 0) continue;
				k.add(gi, gj, scale * ke[i * 12 + j]);
			}
		}
		if (m != null) {
			const me = elementMass(mesh.xy, nodes, rhoT);
			for (let i = 0; i < 12; i++) {
				const gi = dofs[i];
				if (gi < 0) continue;
				for (let j = 0; j < 12; j++) {
					const gj = dofs[j];
					if (gj >= 0) m.add(gi, gj, me[i * 12 + j]);
				}
			}
		}
	}
	return { k, m, fth, map, nFree, ke: keList };
}

export function expand(x: Float64Array, map: Int32Array): Float64Array {
	const u = new Float64Array(map.length);
	for (let i = 0; i < map.length; i++) if (map[i] >= 0) u[i] = x[map[i]];
	return u;
}

/**
 * 変位から応力を出す（要素の節点で求め、節点で平均）。
 * temp（節点の温度の変化 [K]。mech.11）があれば、一様な model.dT の代わりにそれを使う
 */
export function stresses(model: CaeModel, mesh: CaeMesh, u: Float64Array, temp: Float64Array | null = null): Omit<CaeField, 'u' | 'maxDisp' | 'reaction'> {
	const nn = mesh.xy.length / 2;
	const ne = mesh.tri.length / 6;
	const { d, eps1 } = materialParams(model);
	const sec = sectionOf(model);
	const { nc } = sec;
	const dTof = (n: number) => (temp != null ? temp[n] : model.dT);
	const sum = Array.from({ length: nc }, () => new Float64Array(nn));
	const [sx, sy, txy] = sum;
	const st = nc === 4 ? sum[3] : undefined;
	const cnt = new Float64Array(nn);
	const natural: [number, number][] = [[0, 0], [1, 0], [0, 1], [0.5, 0], [0.5, 0.5], [0, 0.5]];
	for (let e = 0; e < ne; e++) {
		const nodes = mesh.tri.subarray(e * 6, e * 6 + 6);
		for (let a = 0; a < 6; a++) {
			const { b } = strainMatrix(sec, mesh.xy, nodes, natural[a][0], natural[a][1]);
			const n = nodes[a];
			const dt = dTof(n);
			const eps = eps1.map(v => -v * dt);
			for (let i = 0; i < 12; i++) {
				const ui = u[nodes[i >> 1] * 2 + (i & 1)];
				for (let r = 0; r < nc; r++) eps[r] += b[r * 12 + i] * ui;
			}
			const sig = mulD(d, eps);
			for (let r = 0; r < nc; r++) sum[r][n] += sig[r];
			cnt[n]++;
		}
	}
	const mises = new Float64Array(nn);
	let maxMises = 0;
	let maxMisesNode = 0;
	const { E, nu, alpha } = model.material;
	/** 断面に垂直な向きの応力（ミーゼスに入れる）。平面ひずみは σz = ν(σx + σy) − EαΔT、軸対称は σθ */
	const normalStress = (n: number): number => {
		switch (model.plane) {
			case 'stress': return 0;
			case 'strain': return nu * (sx[n] + sy[n]) - E * alpha * dTof(n);
			case 'axisym': return sum[3][n];
			default: return assertNever(model.plane);
		}
	};
	for (let n = 0; n < nn; n++) {
		if (cnt[n] === 0) continue;
		for (const s of sum) s[n] /= cnt[n];
		const sz = normalStress(n);
		const v = Math.sqrt(((sx[n] - sy[n]) ** 2 + (sy[n] - sz) ** 2 + (sz - sx[n]) ** 2) / 2 + 3 * txy[n] ** 2);
		mises[n] = v;
		if (v > maxMises) { maxMises = v; maxMisesNode = n; }
	}
	if (model.ortho == null) return { sx, sy, txy, ...(st != null ? { st } : {}), mises, maxMises, maxMisesNode };
	// 強さ（Tsai-Wu の強度比の逆数）。積層（mech.2）は、平均の応力 σ̄ からひずみ ε = (A/h)⁻¹σ̄ + ε_T を出し、
	// 層ごとの応力 Q̄ₖ(ε − ᾱₖΔT) で見て、一番弱い層の値にする。一方向材ではこれが今までの σ̄ そのものになる
	const lam = orthoLamina(model.ortho);
	const L = orthoLaminate(model.ortho)!;
	const h = L.r.h;
	const eT1 = mulM3(L.AhInv, [L.r.NT1[0] / h, L.r.NT1[1] / h, L.r.NT1[2] / h]);
	const strength = new Float64Array(nn);
	let maxStrength = 0;
	let maxStrengthNode = 0;
	for (let n = 0; n < nn; n++) {
		if (cnt[n] === 0) continue;
		const e = mulM3(L.AhInv, [sx[n], sy[n], txy[n]]);
		const dt = dTof(n);
		const eT = [eT1[0] * dt, eT1[1] * dt, eT1[2] * dt];
		let v = 0;
		for (let k = 0; k < L.plies.length; k++) {
			const al = L.r.alphas[k];
			const sk = mulM3(L.r.qbars[k], [e[0] + eT[0] - al[0] * dt, e[1] + eT[1] - al[1] * dt, e[2] + eT[2] - al[2] * dt]);
			const r = loadFactor([0, 0, 0], toMaterial(sk, L.plies[k]), lam, 'tsaiwu');
			v = Math.max(v, r === Infinity ? 0 : 1 / r);
		}
		strength[n] = v;
		if (v > maxStrength) { maxStrength = v; maxStrengthNode = n; }
	}
	return { sx, sy, txy, mises, maxMises, maxMisesNode, strength, maxStrength, maxStrengthNode };
}

/**
 * 支えが剛体の 3 つの動き（x・y の平行移動と回転）を止めているかを、形だけで確かめる（丸めの誤差に頼らない）。
 * 支えは x か y の向きだけなので、止まらないのは「x の支えが無い」「y の支えが無い」か、
 * 「x の支えがみな同じ高さ y0 にあり、y の支えがみな同じ横の位置 x0 にある」（点 (x0, y0) の周りに回れる）ときだけ
 */
export function supportsHoldRigid(mesh: CaeMesh, fixed: Uint8Array): boolean {
	const nn = mesh.xy.length / 2;
	let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
	for (let n = 0; n < nn; n++) {
		x0 = Math.min(x0, mesh.xy[n * 2]); x1 = Math.max(x1, mesh.xy[n * 2]);
		y0 = Math.min(y0, mesh.xy[n * 2 + 1]); y1 = Math.max(y1, mesh.xy[n * 2 + 1]);
	}
	const tol = 1e-9 * Math.max(x1 - x0, y1 - y0, 1e-300);
	let xFixY: number | null = null;
	let yFixX: number | null = null;
	let xSpread = false;
	let ySpread = false;
	for (let n = 0; n < nn; n++) {
		if (fixed[n * 2]) {
			const y = mesh.xy[n * 2 + 1];
			if (xFixY == null) xFixY = y;
			else if (Math.abs(y - xFixY) > tol) xSpread = true;
		}
		if (fixed[n * 2 + 1]) {
			const x = mesh.xy[n * 2];
			if (yFixX == null) yFixX = x;
			else if (Math.abs(x - yFixX) > tol) ySpread = true;
		}
	}
	if (xFixY == null || yFixX == null) return false;
	return xSpread || ySpread;
}

/** 支えが剛体の動きを止めているか。軸対称（2026.12.0-mech.8）で残る剛体の動きは、軸の向き（z）の平行移動だけ */
function holdsRigid(model: CaeModel, mesh: CaeMesh, fixed: Uint8Array): boolean {
	switch (model.plane) {
		case 'stress':
		case 'strain':
			return supportsHoldRigid(mesh, fixed);
		case 'axisym': return fixed.some((v, i) => (i & 1) === 1 && v === 1);
		default: return assertNever(model.plane);
	}
}

/**
 * 静解析。temp（節点ごとの温度の変化 [K]。熱伝導の温度 − 基準温度。mech.11）があれば、一様な model.dT は使わず、
 * その分布を熱のひずみにする（片方だけ。両方を足さない）。temp の長さが節点の数と合わなければ解かない
 */
export function solveStatic(model: CaeModel, mesh: CaeMesh, bc: CaeBc = applyBoundary(model, mesh), temp: Float64Array | null = null): CaeField {
	if (temp != null) {
		if (temp.length !== mesh.xy.length / 2 || !temp.every(Number.isFinite)) throw new CaeSolveError('tempMismatch');
		model = { ...model, dT: 0 };
	}
	const thermal = temp != null ? temp.some(v => v !== 0) : model.dT !== 0;
	// 軸対称では、軸の上の節点を自動で止めているので、支えの数でも見る
	if (!bc.fixed.some(v => v === 1) || (isAxisym(model) && model.supports.length === 0)) throw new CaeSolveError('noSupport');
	if (!bc.force.some(v => v !== 0) && !thermal) throw new CaeSolveError('noLoad');
	if (!holdsRigid(model, mesh, bc.fixed)) throw new CaeSolveError('unstable');
	const asm = assemble(model, mesh, bc, { temp });
	const f = new Float64Array(asm.nFree);
	for (let i = 0; i < asm.map.length; i++) if (asm.map[i] >= 0) f[asm.map[i]] = bc.force[i] + asm.fth[i];
	let x: Float64Array;
	try {
		x = new SparseSolver(asm.k).solve(f);
	} catch (err) {
		if (err instanceof SingularError) throw new CaeSolveError('unstable');
		throw err;
	}
	const u = expand(x, asm.map);
	let maxDisp = 0;
	for (let n = 0; n < u.length / 2; n++) maxDisp = Math.max(maxDisp, Math.hypot(u[n * 2], u[n * 2 + 1]));
	// 反力 = 拘束した自由度での K u − F（組み立て直さず、要素ごとに）
	const reaction: [number, number] = [0, 0];
	const { d, eps0, eps1 } = materialParams(model);
	const sec = sectionOf(model);
	const ne = mesh.tri.length / 6;
	for (let e = 0; e < ne; e++) {
		const nodes = mesh.tri.subarray(e * 6, e * 6 + 6);
		let touches = false;
		for (let i = 0; i < 12; i++) if (bc.fixed[nodes[i >> 1] * 2 + (i & 1)]) touches = true;
		if (!touches) continue;
		const { k, fth } = temp != null ? elementStiffness(mesh.xy, nodes, d, sec, eps1, elementDT(temp, nodes)) : elementStiffness(mesh.xy, nodes, d, sec, eps0);
		for (let i = 0; i < 12; i++) {
			const gi = nodes[i >> 1] * 2 + (i & 1);
			if (!bc.fixed[gi]) continue;
			let s = -fth[i];
			for (let j = 0; j < 12; j++) s += k[i * 12 + j] * u[nodes[j >> 1] * 2 + (j & 1)];
			reaction[i & 1] += s;
		}
	}
	for (let i = 0; i < bc.fixed.length; i++) if (bc.fixed[i]) reaction[i & 1] -= bc.force[i];
	// 半径方向の反力は、1 周の合力では打ち消し合う
	if (isAxisym(model)) reaction[0] = 0;
	return { u, ...stresses(model, mesh, u, temp), maxDisp, reaction };
}

export type CaeMode = {
	/** 固有振動数 [Hz] */
	freq: number;
	/** モードの形（最大の変位が 1 になるようにそろえたもの） */
	shape: Float64Array;
	/** 繰り返しの最後の 1 回での固有値の変わり方が MODE_TOL より小さいか（小さくなければ、繰り返しの上限で止めた途中の値） */
	converged: boolean;
};

/** 収束したとみなす、固有値の相対の変わり方 */
export const MODE_TOL = 1e-6;

/**
 * 固有振動（K φ = ω² M φ）。小さいほうから count 個。
 * 部分空間法（シフトつきの逆反復＋小さな固有値問題）。支えが無くても、シフトで解く（剛体のモードは 0 Hz で出る）。
 * 繰り返しは iters 回まで
 */
export function solveModes(model: CaeModel, mesh: CaeMesh, count = 4, onProgress?: (p: number) => void, iters = 30): CaeMode[] {
	// 質量の行列は平面のものだけ。軸対称は静解析と熱伝導だけを扱う（2026.12.0-mech.8）
	if (isAxisym(model)) throw new CaeSolveError('axisymOnly');
	const bc = applyBoundary(model, mesh);
	const asm = assemble(model, mesh, bc, { mass: true });
	const n = asm.nFree;
	const mm = asm.m!;
	const q = Math.min(n, Math.max(2 * count, count + 8));
	// シフト: 剛性と質量の対角の比から小さめに決める（剛体のモードがあっても分解できるように）
	let ratio = Infinity;
	for (let i = 0; i < n; i++) {
		const mi = mm.get(i, i);
		if (mi > 0) ratio = Math.min(ratio, asm.k.get(i, i) / mi);
	}
	// 支えが剛体の動きを止めきれないとき（ピン 1 つだけなど）も、支えが無いときと同じくシフトで解く（剛体のモードは 0 Hz で出る）
	const sigma = supportsHoldRigid(mesh, bc.fixed) ? 0 : -1e-4 * ratio;
	let solver: SparseSolver;
	try {
		solver = new SparseSolver(asm.k, sigma === 0 ? undefined : { m: mm, s: -sigma });
	} catch (err) {
		if (err instanceof SingularError) throw new CaeSolveError('unstable');
		throw err;
	}
	// 初めのベクトル: 質量の対角と、ばらばらの成分
	let x: Float64Array[] = [];
	let seed = 12345;
	const rand = () => {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return seed / 2147483648 - 0.5;
	};
	for (let j = 0; j < q; j++) {
		const v = new Float64Array(n);
		for (let i = 0; i < n; i++) v[i] = j === 0 ? mm.get(i, i) : rand();
		x.push(v);
	}
	const dot = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
	let values: number[] = [];
	let vecs: Float64Array[] = [];
	// 直前の 1 回での固有値の変わり方（剛体のモードは 0 に近いので、対角の比で決めた下限で割る）
	let change: number[] = [];
	for (let it = 0; it < iters; it++) {
		// Y = (K − σM)^-1 M X
		const y = x.map(v => solver.solve(mm.mul(v)));
		// 小さな問題 Kr z = λ Mr z（K は K − σM として扱う）
		const ky = y.map(v => asm.k.mul(v));
		const my = y.map(v => mm.mul(v));
		const kr = y.map((_, a) => y.map((__, b) => dot(y[a], ky[b]) - sigma * dot(y[a], my[b])));
		const mr = y.map((_, a) => y.map((__, b) => dot(y[a], my[b])));
		// Mr = L Lᵀ（コレスキー）で標準の固有値問題にする
		const qn = y.length;
		const l = mr.map(r => r.map(() => 0));
		for (let i = 0; i < qn; i++) {
			for (let j = 0; j <= i; j++) {
				let s = mr[i][j];
				for (let k2 = 0; k2 < j; k2++) s -= l[i][k2] * l[j][k2];
				l[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-300)) : s / l[j][j];
			}
		}
		// A = L^-1 Kr L^-T
		const linv = l.map(r => r.map(() => 0));
		for (let i = 0; i < qn; i++) {
			linv[i][i] = 1 / l[i][i];
			for (let j = 0; j < i; j++) {
				let s = 0;
				for (let k2 = j; k2 < i; k2++) s -= l[i][k2] * linv[k2][j];
				linv[i][j] = s / l[i][i];
			}
		}
		const tmp = kr.map(() => new Array(qn).fill(0));
		for (let i = 0; i < qn; i++) for (let j = 0; j < qn; j++) { let s = 0; for (let k2 = 0; k2 <= i; k2++) s += linv[i][k2] * kr[k2][j]; tmp[i][j] = s; }
		const a = kr.map(() => new Array(qn).fill(0));
		for (let i = 0; i < qn; i++) for (let j = 0; j < qn; j++) { let s = 0; for (let k2 = 0; k2 <= j; k2++) s += tmp[i][k2] * linv[j][k2]; a[i][j] = s; }
		const eig = symmetricEigen(a);
		// z = L^-T v
		const zs = eig.vectors.map(v => {
			const z = new Array(qn).fill(0);
			for (let i = qn - 1; i >= 0; i--) {
				let s = v[i];
				for (let k2 = i + 1; k2 < qn; k2++) s -= l[k2][i] * z[k2];
				z[i] = s / l[i][i];
			}
			return z;
		});
		x = zs.map(z => {
			const v = new Float64Array(n);
			for (let b = 0; b < qn; b++) if (z[b] !== 0) for (let i = 0; i < n; i++) v[i] += z[b] * y[b][i];
			return v;
		});
		const nextValues = eig.values.map(v => v + sigma);
		change = nextValues.slice(0, count).map((v, i) => (values.length > 0 ? Math.abs(v - values[i]) / Math.max(Math.abs(v), 1e-6 * Math.abs(ratio)) : Infinity));
		const converged = change.every(c => c <= 1e-9);
		values = nextValues;
		vecs = x;
		onProgress?.((it + 1) / iters);
		if (converged) break;
	}
	return values.slice(0, count).map((lam, i) => {
		const shape = expand(vecs[i], asm.map);
		let maxV = 0;
		for (let k2 = 0; k2 < shape.length / 2; k2++) maxV = Math.max(maxV, Math.hypot(shape[k2 * 2], shape[k2 * 2 + 1]));
		if (maxV > 0) for (let k2 = 0; k2 < shape.length; k2++) shape[k2] /= maxV;
		return { freq: Math.sqrt(Math.max(lam, 0)) / (2 * Math.PI), shape, converged: change[i] <= MODE_TOL };
	});
}

export type TopoStep = {
	iteration: number;
	/** 要素の密度（0〜1） */
	density: Float64Array;
	compliance: number;
	volume: number;
};

/**
 * トポロジー最適化（SIMP 法）。体積の割合 volFrac のもとで、コンプライアンス（荷重 × 変位）を小さくする。
 * 密度は要素ごと、感度に密度のフィルタ（半径 rmin）をかけ、最適性規準法で更新する。熱の荷重は使わない
 */
export function optimizeTopology(model: CaeModel, mesh: CaeMesh, opts: { volFrac?: number; iterations?: number; penal?: number; rmin?: number; onStep?: (s: TopoStep) => void } = {}): TopoStep {
	const volFrac = Math.min(0.9, Math.max(0.1, opts.volFrac ?? 0.4));
	const iterations = Math.min(80, Math.max(1, opts.iterations ?? 40));
	const penal = opts.penal ?? 3;
	if (isAxisym(model)) throw new CaeSolveError('axisymOnly');
	// 体積力は密度と一緒に変わるので、荷重が変わらないとした下の感度の式が合わない（2026.12.0-mech.8）
	if (hasBody(model)) throw new CaeSolveError('bodyTopology');
	const ne = mesh.tri.length / 6;
	const bc = applyBoundary(model, mesh);
	if (!bc.fixed.some(v => v === 1)) throw new CaeSolveError('noSupport');
	if (!bc.force.some(v => v !== 0)) throw new CaeSolveError('noLoad');
	if (!supportsHoldRigid(mesh, bc.fixed)) throw new CaeSolveError('unstable');
	// 熱は使わないので、ΔT を 0 にした形で解く（熱伝導の温度の分布（mech.11）も渡さない）
	const m0: CaeModel = { ...model, dT: 0 };
	// 要素の中心と面積
	const cx = new Float64Array(ne);
	const cy = new Float64Array(ne);
	const area = new Float64Array(ne);
	for (let e = 0; e < ne; e++) {
		const [a, b, c] = [mesh.tri[e * 6], mesh.tri[e * 6 + 1], mesh.tri[e * 6 + 2]];
		const xa = mesh.xy[a * 2]; const ya = mesh.xy[a * 2 + 1];
		const xb = mesh.xy[b * 2]; const yb = mesh.xy[b * 2 + 1];
		const xc = mesh.xy[c * 2]; const yc = mesh.xy[c * 2 + 1];
		cx[e] = (xa + xb + xc) / 3;
		cy[e] = (ya + yb + yc) / 3;
		area[e] = Math.abs((xb - xa) * (yc - ya) - (xc - xa) * (yb - ya)) / 2;
	}
	const totalArea = area.reduce((s, v) => s + v, 0);
	const rmin = opts.rmin ?? mesh.size * 1.5;
	// フィルタの近いもの（升目で探す）
	const cell = rmin;
	const grid = new Map<string, number[]>();
	for (let e = 0; e < ne; e++) {
		const key = `${Math.floor(cx[e] / cell)},${Math.floor(cy[e] / cell)}`;
		const list = grid.get(key);
		if (list) list.push(e); else grid.set(key, [e]);
	}
	const nbr: { j: Int32Array; w: Float64Array; sum: number }[] = [];
	for (let e = 0; e < ne; e++) {
		const js: number[] = [];
		const ws: number[] = [];
		const gx = Math.floor(cx[e] / cell);
		const gy = Math.floor(cy[e] / cell);
		for (let i = -1; i <= 1; i++) {
			for (let j = -1; j <= 1; j++) {
				for (const f of grid.get(`${gx + i},${gy + j}`) ?? []) {
					const w = rmin - Math.hypot(cx[e] - cx[f], cy[e] - cy[f]);
					if (w > 0) { js.push(f); ws.push(w * area[f]); }
				}
			}
		}
		nbr.push({ j: Int32Array.from(js), w: Float64Array.from(ws), sum: ws.reduce((s, v) => s + v, 0) });
	}
	const filter = (x: Float64Array) => {
		const out = new Float64Array(ne);
		for (let e = 0; e < ne; e++) {
			const { j, w, sum } = nbr[e];
			let s = 0;
			for (let k = 0; k < j.length; k++) s += w[k] * x[j[k]];
			out[e] = s / sum;
		}
		return out;
	};
	// フィルタの転置（感度に使う）
	const filterT = (g: Float64Array) => {
		const out = new Float64Array(ne);
		for (let e = 0; e < ne; e++) {
			const { j, w, sum } = nbr[e];
			for (let k = 0; k < j.length; k++) out[j[k]] += w[k] * g[e] / sum;
		}
		return out;
	};
	let x = new Float64Array(ne).fill(volFrac);
	let keList: Float64Array[] | undefined;
	let last: TopoStep = { iteration: 0, density: x, compliance: 0, volume: volFrac };
	for (let it = 1; it <= iterations; it++) {
		const rho = filter(x);
		const asm = assemble(m0, mesh, bc, { density: rho, penal, ke: keList });
		keList = asm.ke;
		const f = new Float64Array(asm.nFree);
		for (let i = 0; i < asm.map.length; i++) if (asm.map[i] >= 0) f[asm.map[i]] = bc.force[i];
		// 荷重がとても小さいと要素のひずみエネルギーが下にあふれるので、最大の力を 1 にそろえて解く
		// （線形なので最適な置き方は変わらない。コンプライアンスはあとで fMax² を掛けて戻す）
		let fMax = 0;
		for (let i = 0; i < f.length; i++) fMax = Math.max(fMax, Math.abs(f[i]));
		if (!(fMax > 0) || !Number.isFinite(fMax)) fMax = 1;
		for (let i = 0; i < f.length; i++) f[i] /= fMax;
		let xs: Float64Array;
		try {
			// 抜けた要素（剛さ 1e-9 倍）だけでつながる所はピボットが小さくなるので、2 回目からは緩い目安で解く。
			// 支えの足りなさは supportsHoldRigid で、メッシュのつながりは 1 回目（密度がそろった形）で確かめてある
			xs = new SparseSolver(asm.k, undefined, it === 1 ? {} : { pivotTol: PIVOT_TOL_LOOSE }).solve(f);
		} catch (err) {
			if (err instanceof SingularError) throw new CaeSolveError('unstable');
			throw err;
		}
		const u = expand(xs, asm.map);
		let c = 0;
		const dc = new Float64Array(ne);
		for (let e = 0; e < ne; e++) {
			const nodes = mesh.tri.subarray(e * 6, e * 6 + 6);
			const ke = keList[e];
			let ue = 0;
			for (let i = 0; i < 12; i++) {
				const ui = u[nodes[i >> 1] * 2 + (i & 1)];
				let s = 0;
				for (let j = 0; j < 12; j++) s += ke[i * 12 + j] * u[nodes[j >> 1] * 2 + (j & 1)];
				ue += ui * s;
			}
			c += Math.max(1e-9, rho[e] ** penal) * ue;
			dc[e] = -penal * rho[e] ** (penal - 1) * ue;
		}
		const dcx = filterT(dc);
		const dvx = filterT(area);
		// 最適性規準法（体積が volFrac になる乗数を二分法で探す）
		const move = 0.2;
		const trial = (mid: number): { cand: Float64Array<ArrayBuffer>; vol: number } => {
			const cand = new Float64Array(ne);
			for (let e = 0; e < ne; e++) {
				const be = Math.sqrt(Math.max(0, -dcx[e]) / (mid * dvx[e]));
				cand[e] = Math.max(0, Math.max(x[e] - move, Math.min(1, Math.min(x[e] + move, x[e] * be))));
			}
			let vol = 0;
			const rc = filter(cand);
			for (let e = 0; e < ne; e++) vol += rc[e] * area[e];
			return { cand, vol };
		};
		// 乗数の大きさは感度（荷重²/E に比例）で決まるので、上限は決め打ちにせず感度から決める。
		// max(-dc/dv) で全要素の倍率が 1 以下になり、体積が目標を下回るまで倍にしていく
		let hi = 0;
		for (let e = 0; e < ne; e++) hi = Math.max(hi, Math.max(0, -dcx[e]) / dvx[e]);
		if (!(hi > 0) || !Number.isFinite(hi)) hi = 1;
		// 動ける幅（move）のせいで目標に届かないときは、体積が減らなくなったところでやめる
		for (let j = 0, prev = Number.POSITIVE_INFINITY; j < 200; j++) {
			const v = trial(hi).vol;
			if (v <= volFrac * totalArea || v >= prev) break;
			prev = v;
			hi *= 2;
		}
		let lo = 0;
		let next = x;
		for (let k = 0; k < 80 && (hi - lo) / (hi + lo + 1e-300) > 1e-4; k++) {
			const mid = (lo + hi) / 2;
			const { cand, vol } = trial(mid);
			if (vol > volFrac * totalArea) lo = mid; else hi = mid;
			next = cand;
		}
		x = next;
		const rhoNow = filter(x);
		let vol = 0;
		for (let e = 0; e < ne; e++) vol += rhoNow[e] * area[e];
		last = { iteration: it, density: rhoNow, compliance: c * fMax * fMax, volume: vol / totalArea };
		opts.onStep?.(last);
	}
	return last;
}
