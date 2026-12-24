/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の熱伝導（Mech-Misskey で追加。mech.6）。
// 応力と同じ 6 節点の三角形で、板の面内の熱伝導（定常・非定常）を解く。板の面の向きの熱の出入りは無いものとする。
// 軸対称（2026.12.0-mech.8）では、板の厚さの代わりに 2πr をかけ、1 周分の熱で解く。
// 長さは mm のまま、熱伝導率は W/(m·K)、熱流束は W/m²、熱伝達率は W/(m²·K)、密度は kg/m³、比熱は J/(kg·K) で受け取り、ここで換算する。
// 非定常は後退オイラー法（ステップを決めて 1 回だけ分解し、何度も解く）。
// 熱容量は HRZ（行列の対角の比で要素の熱容量を節点に配る）で対角にする。2 次の三角形の一貫した行列のままだと、
// 温度を急に与えた直後に、初めの温度を下回る・境界の温度を超える揺れが出るため（2026-12-15 の見直し）

import { SingularError, SparseSolver, SparseSym } from '@/utility/mech-linear.js';
import { CaeSolveError, GAUSS6, sectionOf, shape, xAt } from '@/utility/cae-fem.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import type { CaeHeat, CaeModel, CaeTarget } from '@/utility/cae-model.js';
import { densityOf } from '@/utility/cae-model.js';

/** 非定常のステップの数と、残す絵の数 */
export const HEAT_STEPS = 40;
export const HEAT_FRAMES = 20;

export type CaeHeatField = {
	/** 節点の温度 [°C]（定常の値、または非定常の終わりの値） */
	T: Float64Array;
	/** 節点の熱流束 [W/m²]（要素の値を節点で平均したもの） */
	qx: Float64Array;
	qy: Float64Array;
	qmag: Float64Array;
	minT: number;
	maxT: number;
	maxFlux: number;
	/** 境界の条件ごとの、そこから入る熱 [W]（出ていくなら負）。温度を決めた所は定常のときだけ（非定常は null） */
	bcHeat: (number | null)[];
	/** 非定常の途中の温度（時刻 [s] と、その時の節点の温度・熱流束の大きさ）。定常なら null */
	frames: { t: number; T: Float64Array; q: Float64Array }[] | null;
	/** 非定常で、全体を通しての温度の範囲（色の段をそろえる） */
	range: [number, number];
};

/** 要素の点 (ξ, η) での、形状関数の x・y での微分とヤコビアンの行列式 */
function gradients(xy: Float64Array, nodes: ArrayLike<number>, xi: number, eta: number): { dx: number[]; dy: number[]; n: number[]; det: number } {
	const s = shape(xi, eta);
	let j11 = 0; let j12 = 0; let j21 = 0; let j22 = 0;
	for (let k = 0; k < 6; k++) {
		const x = xy[nodes[k] * 2];
		const y = xy[nodes[k] * 2 + 1];
		j11 += s.dxi[k] * x; j12 += s.dxi[k] * y;
		j21 += s.deta[k] * x; j22 += s.deta[k] * y;
	}
	const det = j11 * j22 - j12 * j21;
	const dx: number[] = [];
	const dy: number[] = [];
	for (let k = 0; k < 6; k++) {
		dx.push((j22 * s.dxi[k] - j12 * s.deta[k]) / det);
		dy.push((-j21 * s.dxi[k] + j11 * s.deta[k]) / det);
	}
	return { dx, dy, n: s.n, det };
}

/** 2 次の線分（a, 中点, b）の 3 点のガウス積分。f(形状関数の値 [a, 中点, b], 長さの重み, x 座標（軸対称では半径）) を呼ぶ */
function lineIntegral(mesh: CaeMesh, a: number, mid: number, b: number, f: (n: [number, number, number], w: number, x: number) => void): void {
	const pa = [mesh.xy[a * 2], mesh.xy[a * 2 + 1]];
	const pb = [mesh.xy[b * 2], mesh.xy[b * 2 + 1]];
	const pm = [mesh.xy[mid * 2], mesh.xy[mid * 2 + 1]];
	for (const [s, gw] of [[0.5 - Math.sqrt(15) / 10, 5 / 18], [0.5, 8 / 18], [0.5 + Math.sqrt(15) / 10, 5 / 18]]) {
		const na = (1 - s) * (1 - 2 * s); const nm = 4 * s * (1 - s); const nb = s * (2 * s - 1);
		const dna = 4 * s - 3; const dnm = 4 - 8 * s; const dnb = 4 * s - 1;
		const jl = Math.hypot(dna * pa[0] + dnm * pm[0] + dnb * pb[0], dna * pa[1] + dnm * pm[1] + dnb * pb[1]);
		f([na, nm, nb], jl * gw, na * pa[0] + nm * pm[0] + nb * pb[0]);
	}
}

function targetNodes(mesh: CaeMesh, t: CaeTarget): number[] {
	return t.kind === 'edge' ? mesh.edgeNodes[t.i] : t.kind === 'hole' ? mesh.holeNodes[t.i] : [mesh.vertexNodes[t.i]];
}

function targetSegments(mesh: CaeMesh, t: CaeTarget): [number, number, number][] {
	if (t.kind === 'vertex') return [];
	const kind = t.kind === 'edge' ? 0 : 1;
	return mesh.boundary.filter(b => b[3] === kind && b[4] === t.i).map(([a, mid, b]) => [a, mid, b]);
}

type HeatSystem = {
	/** 熱伝導と熱伝達の行列（全部の節点） [W/K] */
	k: SparseSym;
	/** 熱容量の行列（全部の節点） [J/K] */
	c: SparseSym;
	/** 熱流束と熱伝達の、まわりの温度の項 [W] */
	f: Float64Array;
	/** 温度を決めた節点（決めていなければ NaN） */
	fixedT: Float64Array;
	/** 温度を決めた節点が、どの条件のものか（条件の番号。決めていなければ −1） */
	fixedBy: Int32Array;
};

function assembleHeat(model: CaeModel, heat: CaeHeat, mesh: CaeMesh): HeatSystem {
	const nn = mesh.xy.length / 2;
	const ne = mesh.tri.length / 6;
	const { t, ring, gauss } = sectionOf(model);
	// W/(m·K) → W/(mm·K)、kg/m³ × J/(kg·K) → J/(mm³·K)
	const kk = heat.k * 1e-3 * t;
	const rc = densityOf(model) * 1e-9 * heat.c * t;
	const k = new SparseSym(nn);
	const c = new SparseSym(nn);
	const f = new Float64Array(nn);
	for (let e = 0; e < ne; e++) {
		const nodes = mesh.tri.subarray(e * 6, e * 6 + 6);
		// 熱伝導は、平面なら 2 次の積分で足りる（勾配は 1 次）。軸対称は r がかかるので増やす。熱容量は 4 次まで
		for (const [xi, eta, w] of gauss) {
			const g = gradients(mesh.xy, nodes, xi, eta);
			const s = w * g.det * kk * ring(xAt(mesh.xy, nodes, g.n));
			for (let a = 0; a < 6; a++) {
				for (let b = 0; b < 6; b++) k.add(nodes[a], nodes[b], s * (g.dx[a] * g.dx[b] + g.dy[a] * g.dy[b]));
			}
		}
		// HRZ: 一貫した行列の対角 Σ N_a² と、要素の熱容量 Σ 1 を同じ積分で求め、対角の比で配る（どの節点も正になる）
		const diag = [0, 0, 0, 0, 0, 0];
		let total = 0;
		for (const [xi, eta, w] of GAUSS6) {
			const g = gradients(mesh.xy, nodes, xi, eta);
			const s = w * g.det * rc * ring(xAt(mesh.xy, nodes, g.n));
			total += s;
			for (let a = 0; a < 6; a++) diag[a] += s * g.n[a] * g.n[a];
		}
		const sumDiag = diag.reduce((x, y) => x + y, 0);
		for (let a = 0; a < 6; a++) c.add(nodes[a], nodes[a], diag[a] * total / sumDiag);
	}
	const fixedT = new Float64Array(nn).fill(NaN);
	const fixedBy = new Int32Array(nn).fill(-1);
	heat.bcs.forEach((bc, idx) => {
		if (bc.kind === 'temp') {
			for (const n of targetNodes(mesh, bc.target)) { fixedT[n] = bc.T; fixedBy[n] = idx; }
			return;
		}
		for (const [a, mid, b] of targetSegments(mesh, bc.target)) {
			const ids = [a, mid, b];
			lineIntegral(mesh, a, mid, b, (n, w, x) => {
				if (bc.kind === 'flux') {
					// W/m² → W/mm²
					const q = bc.q * 1e-6 * t * w * ring(x);
					for (let i = 0; i < 3; i++) f[ids[i]] += q * n[i];
				} else {
					const h = bc.h * 1e-6 * t * w * ring(x);
					for (let i = 0; i < 3; i++) {
						f[ids[i]] += h * bc.Tinf * n[i];
						for (let j = 0; j < 3; j++) k.add(ids[i], ids[j], h * n[i] * n[j]);
					}
				}
			});
		}
	});
	return { k, c, f, fixedT, fixedBy };
}

/**
 * 節点の熱流束（要素の節点で求めて平均）。q = −k ∇T、W/(m·K) × K/mm × 1000 = W/m²。
 * 温度がほぼ一様なとき（断熱の板に 1 か所だけ温度を決めたときなど）、丸めの誤差の勾配が「熱流束」として色の段いっぱいに塗られるので、
 * 丸めの誤差で出うる大きさ（k × 1e-9 × |T| ÷ 要素の大きさ）より小さいものは 0 にする
 */
function fluxes(heat: CaeHeat, mesh: CaeMesh, T: Float64Array): { qx: Float64Array; qy: Float64Array; qmag: Float64Array; maxFlux: number } {
	const nn = mesh.xy.length / 2;
	const ne = mesh.tri.length / 6;
	const qx = new Float64Array(nn);
	const qy = new Float64Array(nn);
	const cnt = new Float64Array(nn);
	const natural: [number, number][] = [[0, 0], [1, 0], [0, 1], [0.5, 0], [0.5, 0.5], [0, 0.5]];
	const kf = heat.k * 1e3;
	for (let e = 0; e < ne; e++) {
		const nodes = mesh.tri.subarray(e * 6, e * 6 + 6);
		for (let a = 0; a < 6; a++) {
			const g = gradients(mesh.xy, nodes, natural[a][0], natural[a][1]);
			let gx = 0; let gy = 0;
			for (let i = 0; i < 6; i++) { gx += g.dx[i] * T[nodes[i]]; gy += g.dy[i] * T[nodes[i]]; }
			qx[nodes[a]] -= kf * gx;
			qy[nodes[a]] -= kf * gy;
			cnt[nodes[a]] += 1;
		}
	}
	let tAbs = 1;
	for (const v of T) tAbs = Math.max(tAbs, Math.abs(v));
	const noise = kf * 1e-9 * tAbs / Math.max(mesh.size, 1e-9);
	const qmag = new Float64Array(nn);
	let maxFlux = 0;
	for (let n = 0; n < nn; n++) {
		if (cnt[n] > 0) { qx[n] /= cnt[n]; qy[n] /= cnt[n]; }
		qmag[n] = Math.hypot(qx[n], qy[n]);
		if (qmag[n] < noise) { qx[n] = 0; qy[n] = 0; qmag[n] = 0; }
		maxFlux = Math.max(maxFlux, qmag[n]);
	}
	return { qx, qy, qmag, maxFlux };
}

function minMax(v: Float64Array): [number, number] {
	let lo = Infinity; let hi = -Infinity;
	for (const x of v) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
	return [lo, hi];
}

/** 熱伝導を解く。model.heat が無ければ noLoad */
export function solveHeat(model: CaeModel, mesh: CaeMesh, onProgress?: (p: number) => void): CaeHeatField {
	const heat = model.heat;
	if (heat == null || heat.bcs.length === 0) throw new CaeSolveError('noLoad');
	const transient = heat.time != null;
	const hasTemp = heat.bcs.some(b => b.kind === 'temp');
	const hasConv = heat.bcs.some(b => b.kind === 'conv');
	// 定常では、温度を決めた所か熱伝達が無いと温度が決まらない
	if (!transient && !hasTemp && !hasConv) throw new CaeSolveError('noSupport');
	const nn = mesh.xy.length / 2;
	const sys = assembleHeat(model, heat, mesh);
	const map = new Int32Array(nn).fill(-1);
	let nFree = 0;
	for (let i = 0; i < nn; i++) if (Number.isNaN(sys.fixedT[i])) map[i] = nFree++;
	if (nFree === 0) throw new CaeSolveError('noLoad');
	// 自由な節点だけの行列
	const reduce = (a: SparseSym): SparseSym => {
		const r = new SparseSym(nFree);
		for (let i = 0; i < nn; i++) {
			const gi = map[i];
			if (gi < 0) continue;
			for (const [j, v] of a.rows[i]) if (map[j] >= 0) r.add(gi, map[j], v);
		}
		return r;
	};
	// 温度を決めた節点の寄与を右辺へ
	const rhsFrom = (full: Float64Array, a: SparseSym, scaleC: number): Float64Array => {
		const b = new Float64Array(nFree);
		for (let i = 0; i < nn; i++) {
			const gi = map[i];
			if (gi < 0) continue;
			let s = full[i];
			for (const [j, v] of a.rows[i]) if (map[j] < 0) s -= v * sys.fixedT[j];
			if (scaleC !== 0) for (const [j, v] of sys.c.rows[i]) if (map[j] < 0) s -= scaleC * v * sys.fixedT[j];
			b[gi] = s;
		}
		return b;
	};
	const kr = reduce(sys.k);
	const T = new Float64Array(nn);
	for (let i = 0; i < nn; i++) if (map[i] < 0) T[i] = sys.fixedT[i];
	let frames: CaeHeatField['frames'] = null;
	const bcHeat: (number | null)[] = heat.bcs.map(() => null);
	try {
		if (!transient) {
			const x = new SparseSolver(kr).solve(rhsFrom(sys.f, sys.k, 0));
			for (let i = 0; i < nn; i++) if (map[i] >= 0) T[i] = x[map[i]];
			// 温度を決めた節点で、K T − f が外から入る熱
			for (let i = 0; i < nn; i++) {
				if (map[i] >= 0) continue;
				let s = -sys.f[i];
				for (const [j, v] of sys.k.rows[i]) s += v * T[j];
				const b = sys.fixedBy[i];
				bcHeat[b] = (bcHeat[b] ?? 0) + s;
			}
		} else {
			const dt = heat.time! / HEAT_STEPS;
			const cr = reduce(sys.c);
			const solver = new SparseSolver(kr, { m: cr, s: 1 / dt });
			// 0 s の絵は初めの状態（全体が T0、熱流束は 0）。温度を決めた節点を 0 s から決めた温度で描くと、
			// その縁の 1 層の要素だけに大きな段差の「熱流束」が出る（2026-12-15 に穴の縁で見えた）
			frames = [{ t: 0, T: new Float64Array(nn).fill(heat.T0), q: new Float64Array(nn) }];
			// 計算は、温度を決めた節点を 1 ステップ目から決めた温度にして進める
			for (let i = 0; i < nn; i++) if (map[i] >= 0) T[i] = heat.T0;
			const every = HEAT_STEPS / HEAT_FRAMES;
			for (let step = 1; step <= HEAT_STEPS; step++) {
				// (K + C/dt) T₁ = C/dt T₀ + f
				const ct = sys.c.mul(T);
				const full = new Float64Array(nn);
				for (let i = 0; i < nn; i++) full[i] = ct[i] / dt + sys.f[i];
				const x = solver.solve(rhsFrom(full, sys.k, 1 / dt));
				for (let i = 0; i < nn; i++) if (map[i] >= 0) T[i] = x[map[i]];
				if (step % every === 0) frames.push({ t: step * dt, T: T.slice(), q: fluxes(heat, mesh, T).qmag });
				onProgress?.(step / HEAT_STEPS);
			}
		}
	} catch (err) {
		if (err instanceof SingularError) throw new CaeSolveError('unstable');
		throw err;
	}
	for (const v of T) if (!Number.isFinite(v)) throw new CaeSolveError('unstable');
	// 熱流束と熱伝達の条件から入る熱（終わりの温度で）
	const sec = sectionOf(model);
	heat.bcs.forEach((bc, idx) => {
		if (bc.kind === 'temp') return;
		let sum = 0;
		for (const [a, mid, b] of targetSegments(mesh, bc.target)) {
			lineIntegral(mesh, a, mid, b, (n, w, x) => {
				const tw = sec.t * w * 1e-6 * sec.ring(x);
				sum += bc.kind === 'flux' ? bc.q * tw : bc.h * (bc.Tinf - (n[0] * T[a] + n[1] * T[mid] + n[2] * T[b])) * tw;
			});
		}
		bcHeat[idx] = sum;
	});
	const [minT, maxT] = minMax(T);
	let range: [number, number] = [minT, maxT];
	if (frames != null) {
		for (const fr of frames) {
			const [lo, hi] = minMax(fr.T);
			range = [Math.min(range[0], lo), Math.max(range[1], hi)];
		}
	}
	return { T, ...fluxes(heat, mesh, T), minT, maxT, bcHeat, frames, range };
}
