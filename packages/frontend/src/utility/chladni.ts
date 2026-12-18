/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[chladni] の計算（Mech-Misskey で追加。mech.12）。
// 4 辺とも自由の長方形の板（a × b、ポアソン比 ν）の曲げの固有振動を、両端自由のはりの固有関数の積を使う
// Rayleigh–Ritz 法で解く。はりの関数は剛体の 2 つ（1 と一次式）と弾性の固有関数で、どれも [0, 1] で正規直交。
// 板の中心について対称・反対称の 4 つの組は互いに連成しないので、組ごとに対称な固有値問題を解く。
// 無次元の固有値 λ = ω a² √(ρh/D)、D = E h³ / 12(1 − ν²)。剛体の 3 つ（λ = 0）は番号に入れない。
// 正方形の板では、x と y を入れ替えた 2 つの組（SA と AS）が同じ λ になる。そのときは対角について
// 対称・反対称の組み合わせ（Chladni の図でよく見る形）を出す。

import { symmetricEigen } from '@/utility/mech-linear.js';
import { readNumbers, splitArgs } from '@/utility/mech-args.js';
import { finiteNumber } from '@/utility/mech-expr.js';

/** 各向きのはりの関数の数（剛体 2 + 弾性 8） */
export const CHLADNI_TERMS = 10;
/** 選べるモードの番号の上限（項の数に対して精度が保てる範囲） */
export const CHLADNI_MAX_MODE = 20;
/** 辺の長さの比の上限 */
export const CHLADNI_MAX_RATIO = 10;

export const CHLADNI_RANGES = {
	a: { def: 1, min: 0, max: 100, open: true },
	nu: { def: 0.3, min: 0, max: 0.49 },
	mode: { def: 1, min: 1, max: CHLADNI_MAX_MODE },
} as const;

/** 材料（3 つとも書いたときだけ Hz を出す） */
export type ChladniMaterial = {
	/** ヤング率 [GPa] */
	E: number;
	/** 厚さ [mm] */
	h: number;
	/** 密度 [kg/m³] */
	rho: number;
};

export type ChladniInput = {
	a: number;
	b: number;
	nu: number;
	/** 1 から。f を書いたときは解いてから決める */
	mode: number;
	/** 目標の振動数 [Hz]（書いたときだけ） */
	f: number | null;
	material: ChladniMaterial | null;
};

const MATERIAL_RANGES = {
	E: { min: 0.001, max: 2000 },
	h: { min: 0.01, max: 1000 },
	rho: { min: 1, max: 30000 },
} as const;

/** `$[chladni a=1 b=1 mode=5]` の中身。読めなければ null */
export function parseChladni(src: string): ChladniInput | null {
	const args = splitArgs(src);
	if (args == null || args.dup.length > 0 || args.rest.length > 0) return null;
	const n = readNumbers(args.kv, CHLADNI_RANGES, ['b', 'f', 'E', 'h', 'rho']);
	if (n == null || !Number.isInteger(n.mode)) return null;
	let b = n.a;
	const rawB = args.kv.get('b');
	if (rawB != null) {
		const v = finiteNumber(rawB);
		if (v == null || !(v > 0) || v > 100) return null;
		b = v;
	}
	if (Math.max(n.a, b) / Math.min(n.a, b) > CHLADNI_MAX_RATIO) return null;
	// 材料は 3 つそろって書くか、どれも書かないか
	const keys = ['E', 'h', 'rho'] as const;
	const given = keys.filter(k => args.kv.has(k));
	let material: ChladniMaterial | null = null;
	if (given.length === 3) {
		const m = {} as ChladniMaterial;
		for (const k of keys) {
			const v = finiteNumber(args.kv.get(k)!);
			if (v == null || v < MATERIAL_RANGES[k].min || v > MATERIAL_RANGES[k].max) return null;
			m[k] = v;
		}
		material = m;
	} else if (given.length !== 0) {
		return null;
	}
	let f: number | null = null;
	const rawF = args.kv.get('f');
	if (rawF != null) {
		// 振動数で選ぶには材料が要る。mode と同時には書けない
		if (material == null || args.kv.has('mode')) return null;
		const v = finiteNumber(rawF);
		if (v == null || !(v > 0) || v > 1e7) return null;
		f = v;
	}
	return { a: n.a, b, nu: n.nu, mode: n.mode, f, material };
}

// ---- 両端自由のはりの関数 ----

/** cos β cosh β = 1 の根（k = 2, 3, …。k = 2 が 4.7300…） */
export function freeFreeBeta(k: number): number {
	let beta = (2 * k - 1) * Math.PI / 2;
	for (let it = 0; it < 50; it++) {
		// g = cos β − 1/cosh β（大きい β でも桁があふれない形）
		const g = Math.cos(beta) - 1 / Math.cosh(beta);
		const dg = -Math.sin(beta) + Math.tanh(beta) / Math.cosh(beta);
		const step = g / dg;
		beta -= step;
		if (Math.abs(step) < 1e-15 * beta) break;
	}
	return beta;
}

type BeamFn = {
	/** 値・1 階・2 階の微分を [0, 1] の点 ξ で */
	eval(xi: number): [number, number, number];
	/** 板の中心について対称なら 0、反対称なら 1 */
	parity: 0 | 1;
};

function beamFunctions(count: number): BeamFn[] {
	const out: BeamFn[] = [
		{ eval: () => [1, 0, 0], parity: 0 },
		{ eval: (xi) => [Math.sqrt(3) * (2 * xi - 1), 2 * Math.sqrt(3), 0], parity: 1 },
	];
	for (let k = 2; k < count; k++) {
		const beta = freeFreeBeta(k);
		const sb = Math.sin(beta);
		const cb = Math.cos(beta);
		const em = Math.exp(-beta);
		// σ = (cosh β − cos β)/(sinh β − sin β)。分母と分子を e^β/2 で割って桁落ちを避ける
		const den = 1 - em * em - 2 * em * sb;
		const sigma = (1 + em * em - 2 * em * cb) / den;
		// cosh u − σ sinh u = P e^{u−β} + Q e^{−u}
		const P = (cb - sb - em) / den;
		const Q = (1 + sigma) / 2;
		out.push({
			eval: (xi) => {
				const u = beta * xi;
				const cu = Math.cos(u);
				const su = Math.sin(u);
				const ep = P * Math.exp(u - beta);
				const eq = Q * Math.exp(-u);
				return [
					cu - sigma * su + ep + eq,
					beta * (-su - sigma * cu + ep - eq),
					beta * beta * (-cu + sigma * su + ep + eq),
				];
			},
			parity: (k % 2) as 0 | 1,
		});
	}
	return out;
}

/** [0, 1] の Gauss–Legendre の点と重み（区間を分けて） */
function gaussLegendre01(points: number, parts: number): { x: number[]; w: number[] } {
	const xs: number[] = [];
	const ws: number[] = [];
	const nodes: number[] = [];
	const weights: number[] = [];
	for (let i = 0; i < points; i++) {
		let x = Math.cos(Math.PI * (i + 0.75) / (points + 0.5));
		let dp = 0;
		for (let it = 0; it < 100; it++) {
			let p0 = 1;
			let p1 = x;
			for (let k = 2; k <= points; k++) {
				const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
				p0 = p1;
				p1 = p2;
			}
			dp = points * (x * p1 - p0) / (x * x - 1);
			const dx = p1 / dp;
			x -= dx;
			if (Math.abs(dx) < 1e-15) break;
		}
		nodes.push(x);
		weights.push(2 / ((1 - x * x) * dp * dp));
	}
	const h = 1 / parts;
	for (let p = 0; p < parts; p++) {
		for (let i = 0; i < points; i++) {
			xs.push(h * (p + (nodes[i] + 1) / 2));
			ws.push(h * weights[i] / 2);
		}
	}
	return { x: xs, w: ws };
}

type BeamIntegrals = {
	/** ∫φi'' φj'' */
	E: number[][];
	/** ∫φi φj'' */
	C: number[][];
	/** ∫φi' φj' */
	F: number[][];
};

function beamIntegrals(fns: BeamFn[], norm: number[]): BeamIntegrals {
	const n = fns.length;
	const q = gaussLegendre01(16, 6);
	const vals = q.x.map(x => fns.map(f => f.eval(x)));
	const mk = () => Array.from({ length: n }, () => new Array<number>(n).fill(0));
	const E = mk();
	const C = mk();
	const F = mk();
	for (let g = 0; g < q.x.length; g++) {
		const w = q.w[g];
		for (let i = 0; i < n; i++) {
			const [vi, di, ddi] = vals[g][i];
			for (let j = 0; j < n; j++) {
				const [, dj, ddj] = vals[g][j];
				const s = w * norm[i] * norm[j];
				E[i][j] += s * ddi * ddj;
				C[i][j] += s * vi * ddj;
				F[i][j] += s * di * dj;
			}
		}
	}
	return { E, C, F };
}

let cache: { fns: BeamFn[]; norm: number[]; I: BeamIntegrals } | null = null;

function beamSet() {
	if (cache == null) {
		const fns = beamFunctions(CHLADNI_TERMS);
		const q = gaussLegendre01(16, 6);
		// 数値で正規化する（解析的には 1 だが、丸めをそろえる）
		const norm = fns.map(f => {
			let s = 0;
			for (let g = 0; g < q.x.length; g++) s += q.w[g] * f.eval(q.x[g])[0] ** 2;
			return 1 / Math.sqrt(s);
		});
		cache = { fns, norm, I: beamIntegrals(fns, norm) };
	}
	return cache;
}

/** 1 つのモード。coef[m][n] が φm(x/a) ψn(y/b) の係数 */
export type ChladniMode = {
	lambda: number;
	coef: number[][];
	/** 中心について x・y の向きの対称（0）・反対称（1）。正方形の組み合わせでは null */
	sym: [0 | 1, 0 | 1] | null;
};

export type ChladniResult = {
	/** λ の小さい順（剛体を除く） */
	modes: ChladniMode[];
};

/** 板を解く（ν と辺の比だけで決まる） */
export function solveChladni(a: number, b: number, nu: number): ChladniResult {
	const { fns, I } = beamSet();
	const r = a / b;
	const r2 = r * r;
	const r4 = r2 * r2;
	const modes: ChladniMode[] = [];
	for (const px of [0, 1] as const) {
		for (const py of [0, 1] as const) {
			const ix = fns.map((f, i) => (f.parity === px ? i : -1)).filter(i => i >= 0);
			const iy = fns.map((f, i) => (f.parity === py ? i : -1)).filter(i => i >= 0);
			const pairs: [number, number][] = [];
			for (const m of ix) for (const n of iy) pairs.push([m, n]);
			const K = pairs.map(([m, n]) => pairs.map(([p, q]) => {
				const dmp = m === p ? 1 : 0;
				const dnq = n === q ? 1 : 0;
				return I.E[m][p] * dnq
					+ r4 * dmp * I.E[n][q]
					+ r2 * (nu * (I.C[p][m] * I.C[n][q] + I.C[m][p] * I.C[q][n]) + 2 * (1 - nu) * I.F[m][p] * I.F[n][q]);
			}));
			// 丸めの非対称を消す
			for (let i = 0; i < K.length; i++) for (let j = 0; j < i; j++) K[i][j] = K[j][i] = (K[i][j] + K[j][i]) / 2;
			const eig = symmetricEigen(K);
			eig.values.forEach((v, k) => {
				const coef = Array.from({ length: fns.length }, () => new Array<number>(fns.length).fill(0));
				pairs.forEach(([m, n], i) => { coef[m][n] = eig.vectors[k][i]; });
				modes.push({ lambda: Math.sqrt(Math.max(0, v)), coef, sym: [px, py] });
			});
		}
	}
	modes.sort((p, q) => p.lambda - q.lambda);
	// 剛体の 3 つ（λ ≈ 0）を除く
	const scale = modes[modes.length - 1].lambda;
	const elastic = modes.filter(m => m.lambda > 1e-6 * scale);
	if (Math.abs(a - b) <= 1e-12 * Math.max(a, b)) combineSquare(elastic);
	return { modes: elastic };
}

/** 正方形で SA と AS が同じ λ の組を、対角について対称・反対称の組み合わせにする */
function combineSquare(modes: ChladniMode[]) {
	for (let i = 0; i + 1 < modes.length; i++) {
		const p = modes[i];
		const q = modes[i + 1];
		if (p.sym == null || q.sym == null) continue;
		if (p.sym[0] === p.sym[1] || q.sym[0] === q.sym[1] || p.sym[0] === q.sym[0]) continue;
		if (Math.abs(p.lambda - q.lambda) > 1e-7 * p.lambda) continue;
		const n = p.coef.length;
		// q の代わりに p を対角で写したもの（x と y を入れ替える）を使う
		const sw = Array.from({ length: n }, (_, m) => Array.from({ length: n }, (_, k) => p.coef[k][m]));
		const plus = p.coef.map((row, m) => row.map((v, k) => (v + sw[m][k]) / Math.SQRT2));
		const minus = p.coef.map((row, m) => row.map((v, k) => (v - sw[m][k]) / Math.SQRT2));
		const lam = (p.lambda + q.lambda) / 2;
		modes[i] = { lambda: lam, coef: plus, sym: null };
		modes[i + 1] = { lambda: lam, coef: minus, sym: null };
		i++;
	}
}

/** 振動数 [Hz]。λ = ω a² √(ρh/D) から */
export function chladniHz(lambda: number, a: number, nu: number, m: ChladniMaterial): number {
	const h = m.h * 1e-3;
	const D = m.E * 1e9 * h ** 3 / (12 * (1 - nu * nu));
	return lambda / (2 * Math.PI * a * a) * Math.sqrt(D / (m.rho * h));
}

/** 振幅を格子で（gx × gy 点、x が a の向き）。値は最大の絶対値で 1 にそろえる */
export function chladniGrid(mode: ChladniMode, gx: number, gy: number): number[][] {
	const { fns, norm } = beamSet();
	const n = fns.length;
	const px = Array.from({ length: gx }, (_, i) => fns.map((f, k) => norm[k] * f.eval(i / (gx - 1))[0]));
	const py = Array.from({ length: gy }, (_, j) => fns.map((f, k) => norm[k] * f.eval(j / (gy - 1))[0]));
	const grid: number[][] = [];
	let max = 0;
	for (let i = 0; i < gx; i++) {
		const row: number[] = [];
		// t[k] = Σm coef[m][k] φm(x)
		const t = new Array<number>(n).fill(0);
		for (let m = 0; m < n; m++) {
			const v = px[i][m];
			if (v === 0) continue;
			for (let k = 0; k < n; k++) t[k] += mode.coef[m][k] * v;
		}
		for (let j = 0; j < gy; j++) {
			let w = 0;
			for (let k = 0; k < n; k++) w += t[k] * py[j][k];
			row.push(w);
			max = Math.max(max, Math.abs(w));
		}
		grid.push(row);
	}
	if (max > 0) for (const row of grid) for (let j = 0; j < row.length; j++) row[j] /= max;
	return grid;
}

/** 節線（振幅 0 の線）を格子の上の線分で。座標は格子の番号（i が x、j が y） */
export function nodalSegments(grid: number[][]): [number, number, number, number][] {
	const out: [number, number, number, number][] = [];
	const gx = grid.length;
	const gy = grid[0].length;
	const cross = (i0: number, j0: number, i1: number, j1: number): [number, number] | null => {
		const v0 = grid[i0][j0];
		const v1 = grid[i1][j1];
		if ((v0 > 0) === (v1 > 0)) return null;
		const t = v0 / (v0 - v1);
		return [i0 + t * (i1 - i0), j0 + t * (j1 - j0)];
	};
	for (let i = 0; i + 1 < gx; i++) {
		for (let j = 0; j + 1 < gy; j++) {
			const pts = [cross(i, j, i + 1, j), cross(i + 1, j, i + 1, j + 1), cross(i, j + 1, i + 1, j + 1), cross(i, j, i, j + 1)]
				.filter((p): p is [number, number] => p != null);
			if (pts.length === 2) {
				out.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]]);
			} else if (pts.length === 4) {
				// 鞍点のセルは真ん中の符号で組を決める
				const c = (grid[i][j] + grid[i + 1][j] + grid[i + 1][j + 1] + grid[i][j + 1]) / 4;
				const firstPos = grid[i][j] > 0;
				if ((c > 0) === firstPos) {
					out.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]], [pts[2][0], pts[2][1], pts[3][0], pts[3][1]]);
				} else {
					out.push([pts[0][0], pts[0][1], pts[3][0], pts[3][1]], [pts[1][0], pts[1][1], pts[2][0], pts[2][1]]);
				}
			}
		}
	}
	return out;
}

/** 格子の値を (x, y)（格子の番号の連続値）で双一次の補間 */
export function sampleGrid(grid: number[][], x: number, y: number): number {
	const gx = grid.length;
	const gy = grid[0].length;
	const i = Math.min(gx - 2, Math.max(0, Math.floor(x)));
	const j = Math.min(gy - 2, Math.max(0, Math.floor(y)));
	const u = Math.min(1, Math.max(0, x - i));
	const v = Math.min(1, Math.max(0, y - j));
	return (1 - u) * (1 - v) * grid[i][j] + u * (1 - v) * grid[i + 1][j] + u * v * grid[i + 1][j + 1] + (1 - u) * v * grid[i][j + 1];
}

/** 乱数（決まった種から。毎回同じ砂の並び） */
export function lcg(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 4294967296;
	};
}

/** 砂の粒（格子の番号の座標）。振幅の大きい所ほど大きく揺らし、振幅の坂を下る向きに寄せるので、節線に集まる（見た目のための動き） */
export class ChladniSand {
	readonly xs: Float64Array;
	readonly ys: Float64Array;
	private rand: () => number;
	/** 寄せる強さ（坂の二乗の平均で決め、どのモードでも同じくらいの速さで集まるように） */
	private mu: number;
	constructor(private grid: number[][], count: number, seed = 12345) {
		this.rand = lcg(seed);
		this.xs = new Float64Array(count);
		this.ys = new Float64Array(count);
		const gx = grid.length - 1;
		const gy = grid[0].length - 1;
		for (let k = 0; k < count; k++) {
			this.xs[k] = this.rand() * gx;
			this.ys[k] = this.rand() * gy;
		}
		let g2 = 0;
		let c = 0;
		for (let i = 0; i < gx; i++) {
			for (let j = 0; j < gy; j++) {
				const dx = (grid[i + 1][j] + grid[i + 1][j + 1] - grid[i][j] - grid[i][j + 1]) / 2;
				const dy = (grid[i][j + 1] + grid[i + 1][j + 1] - grid[i][j] - grid[i + 1][j]) / 2;
				g2 += dx * dx + dy * dy;
				c++;
			}
		}
		this.mu = 0.03 / Math.max(1e-12, g2 / c);
	}

	/** 1 段進める。jitter は振幅 1 の所での揺れの大きさ（格子の番号の単位） */
	step(jitter = 0.6) {
		const gx = this.grid.length - 1;
		const gy = this.grid[0].length - 1;
		for (let k = 0; k < this.xs.length; k++) {
			let x = this.xs[k];
			let y = this.ys[k];
			const w = sampleGrid(this.grid, x, y);
			const wx = sampleGrid(this.grid, x + 0.5, y) - sampleGrid(this.grid, x - 0.5, y);
			const wy = sampleGrid(this.grid, x, y + 0.5) - sampleGrid(this.grid, x, y - 0.5);
			const gn = Math.hypot(wx, wy);
			if (gn > 1e-12) {
				// 節線へ寄せる。節線までの距離の見積もり |w|/|∇w| の半分を超えて動かさない
				const len = Math.min(this.mu * Math.abs(w) * gn, 0.5 * Math.abs(w) / gn);
				const sgn = w > 0 ? -1 : 1;
				x += sgn * len * wx / gn;
				y += sgn * len * wy / gn;
			}
			const r = jitter * Math.abs(w);
			const t = 2 * Math.PI * this.rand();
			x += r * Math.cos(t);
			y += r * Math.sin(t);
			// 縁で跳ね返す
			if (x < 0) x = -x;
			if (x > gx) x = 2 * gx - x;
			if (y < 0) y = -y;
			if (y > gy) y = 2 * gy - y;
			this.xs[k] = Math.min(gx, Math.max(0, x));
			this.ys[k] = Math.min(gy, Math.max(0, y));
		}
	}

	/** 節線から（振幅で測って）近い粒の割合 */
	gatheredRatio(threshold = 0.15): number {
		let c = 0;
		for (let k = 0; k < this.xs.length; k++) {
			if (Math.abs(sampleGrid(this.grid, this.xs[k], this.ys[k])) < threshold) c++;
		}
		return c / this.xs.length;
	}
}
