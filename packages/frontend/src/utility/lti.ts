/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 線形時不変の系の共通の芯（Mech-Misskey で追加。$[place] / $[c2d] / $[dcmotor] から使う）
// 行列の指数関数（Padé 近似とスケーリング・二乗）、ZOH の離散化、可制御正準形、特性多項式、
// 双一次変換（Tustin）、離散の時間の応答。状態の数は 1〜6 を想定（MAX_ORDER）。
// 多項式は control.ts と同じく、係数を次数の低い順に並べた配列。

import type { Complex, Poly, TransferFunction } from '@/utility/control.js';
import { ControlError, addPoly, degree, mulPoly, polyRoots, scalePoly, trimPoly } from '@/utility/control.js';

export type Mat = number[][];

/** 状態の数の上限 */
export const MAX_ORDER = 6;

export type StateSpace = { a: Mat; b: number[]; c: number[]; d: number };

//#region 行列の基本

export function identity(n: number): Mat {
	return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
}

export function matMul(x: Mat, y: Mat): Mat {
	const n = x.length;
	const m = y[0].length;
	const k = y.length;
	const out: Mat = Array.from({ length: n }, () => new Array<number>(m).fill(0));
	for (let i = 0; i < n; i++) {
		for (let p = 0; p < k; p++) {
			const v = x[i][p];
			if (v === 0) continue;
			for (let j = 0; j < m; j++) out[i][j] += v * y[p][j];
		}
	}
	return out;
}

export function matVec(x: Mat, v: number[]): number[] {
	return x.map(row => row.reduce((s, c, j) => s + c * v[j], 0));
}

export function matAdd(x: Mat, y: Mat, ky = 1): Mat {
	return x.map((row, i) => row.map((c, j) => c + ky * y[i][j]));
}

export function matScale(x: Mat, k: number): Mat {
	return x.map(row => row.map(c => c * k));
}

/** 1 ノルム（列の絶対値の和の最大） */
export function norm1(x: Mat): number {
	let best = 0;
	for (let j = 0; j < x[0].length; j++) {
		let s = 0;
		for (let i = 0; i < x.length; i++) s += Math.abs(x[i][j]);
		best = Math.max(best, s);
	}
	return best;
}

/**
 * X = A⁻¹ B（部分ピボットのガウスの消去）。特異なら null。
 * 行ごとに最大の成分で割ってそろえてから解く（成分の桁が離れているだけの行列を特異と見なさないため）
 */
export function solveMat(a: Mat, b: Mat): Mat | null {
	const n = a.length;
	const m = b[0].length;
	const x: Mat = [];
	for (let i = 0; i < n; i++) {
		const r = Math.max(...a[i].map(Math.abs));
		if (!(r > 0) || !Number.isFinite(r)) return null;
		x.push([...a[i], ...b[i]].map(v => v / r));
	}
	for (let col = 0; col < n; col++) {
		let piv = col;
		for (let r = col + 1; r < n; r++) if (Math.abs(x[r][col]) > Math.abs(x[piv][col])) piv = r;
		if (Math.abs(x[piv][col]) <= 1e-14) return null;
		[x[col], x[piv]] = [x[piv], x[col]];
		for (let r = 0; r < n; r++) {
			if (r === col) continue;
			const f = x[r][col] / x[col][col];
			if (f === 0) continue;
			for (let c = col; c < n + m; c++) x[r][c] -= f * x[col][c];
		}
	}
	return x.map((row, i) => row.slice(n).map(v => v / x[i][i]));
}

//#endregion

//#region 行列の指数関数

// Padé (13, 13) の係数（Higham 2005, "The scaling and squaring method for the matrix exponential revisited"）
const PADE13 = [
	64764752532480000, 32382376266240000, 7771770303897600, 1187353796428800, 129060195264000,
	10559470521600, 670442572800, 33522128640, 1323241920, 40840800, 960960, 16380, 182, 1,
];
/** Padé (13, 13) をそのまま使える 1 ノルムの上限 θ13 */
const THETA13 = 5.371920351148152;

/**
 * 釣り合わせ（Parlett–Reinsch。2 のべきの対角 D で D⁻¹AD の行と列の大きさをそろえる。2 のべきなので丸めは入らない）。
 * 可制御正準形のように成分の桁が大きく離れた行列で、指数関数の誤差を抑えるため
 */
export function balance(a: Mat): { m: Mat; d: number[] } {
	const n = a.length;
	const m = a.map(row => [...row]);
	const d = new Array<number>(n).fill(1);
	for (let iter = 0, done = false; !done && iter < 100; iter++) {
		done = true;
		for (let i = 0; i < n; i++) {
			let c = 0;
			let r = 0;
			for (let j = 0; j < n; j++) {
				if (j === i) continue;
				c += Math.abs(m[j][i]);
				r += Math.abs(m[i][j]);
			}
			if (c === 0 || r === 0 || !Number.isFinite(c + r)) continue;
			const sum = c + r;
			let f = 1;
			while (c < r / 2) { f *= 2; c *= 4; }
			while (c > r * 2) { f /= 2; c /= 4; }
			if ((c + r) / f < 0.95 * sum) {
				done = false;
				d[i] *= f;
				for (let j = 0; j < n; j++) {
					m[i][j] /= f;
					m[j][i] *= f;
				}
			}
		}
	}
	return { m, d };
}

/**
 * 行列の指数関数 e^A。釣り合わせ（e^A = D e^{D⁻¹AD} D⁻¹）のあと、1 ノルムが θ13 を超えるときは 2^s で割ってから
 * Padé (13, 13)、そのあと s 回二乗する。数を返さないとき（あふれ）は null
 */
export function expm(a: Mat): Mat | null {
	if (!a.every(row => row.every(Number.isFinite))) return null;
	const { m, d } = balance(a);
	const e = expmRaw(m);
	if (e == null) return null;
	const out = e.map((row, i) => row.map((v, j) => v * d[i] / d[j]));
	return out.every(row => row.every(Number.isFinite)) ? out : null;
}

function expmRaw(a: Mat): Mat | null {
	const n = a.length;
	const nrm = norm1(a);
	if (!Number.isFinite(nrm)) return null;
	const s = nrm > THETA13 ? Math.max(0, Math.ceil(Math.log2(nrm / THETA13))) : 0;
	if (s > 1000) return null;
	const x = matScale(a, 2 ** -s);
	const I = identity(n);
	const x2 = matMul(x, x);
	const x4 = matMul(x2, x2);
	const x6 = matMul(x4, x2);
	const b = PADE13;
	// U = X (X6 (b13 X6 + b11 X4 + b9 X2) + b7 X6 + b5 X4 + b3 X2 + b1 I)
	const u1 = matAdd(matAdd(matScale(x6, b[13]), matScale(x4, b[11])), matScale(x2, b[9]));
	const u2 = matAdd(matAdd(matAdd(matMul(x6, u1), matScale(x6, b[7])), matAdd(matScale(x4, b[5]), matScale(x2, b[3]))), matScale(I, b[1]));
	const u = matMul(x, u2);
	// V = X6 (b12 X6 + b10 X4 + b8 X2) + b6 X6 + b4 X4 + b2 X2 + b0 I
	const v1 = matAdd(matAdd(matScale(x6, b[12]), matScale(x4, b[10])), matScale(x2, b[8]));
	const v = matAdd(matAdd(matAdd(matMul(x6, v1), matScale(x6, b[6])), matAdd(matScale(x4, b[4]), matScale(x2, b[2]))), matScale(I, b[0]));
	// (V − U) R = V + U
	let r = solveMat(matAdd(v, u, -1), matAdd(v, u));
	if (r == null) return null;
	for (let i = 0; i < s; i++) r = matMul(r, r);
	return r.every(row => row.every(Number.isFinite)) ? r : null;
}

//#endregion

//#region 離散化

/**
 * ZOH の離散化。Φ = e^{AT}、Γ = ∫₀ᵀ e^{Aτ} dτ B を、拡大した行列 [[A, B], [0, 0]] T の指数関数の
 * 左上と右上から取る（X. Chen, ME547 "Discretization of State-Space System Models"）
 */
export function zoh(a: Mat, b: number[], t: number): { phi: Mat; gamma: number[] } | null {
	const n = a.length;
	const m: Mat = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => {
		if (i === n) return 0;
		return (j < n ? a[i][j] : b[i]) * t;
	}));
	const e = expm(m);
	if (e == null) return null;
	return { phi: e.slice(0, n).map(row => row.slice(0, n)), gamma: e.slice(0, n).map(row => row[n]) };
}

/**
 * 伝達関数から可制御正準形（分母を最高次の係数 1 にそろえる）。
 * 分子の次数が分母より高ければ improper で断る。同じなら直達項 D を分ける
 */
export function tfToSs(tf: TransferFunction): StateSpace {
	const den0 = trimPoly(tf.den);
	const num0 = trimPoly(tf.num);
	const n = degree(den0);
	if (!Number.isFinite(n) || n < 1) throw new ControlError('zeroDenominator');
	if (n > MAX_ORDER) throw new ControlError('degree');
	if (degree(num0) > n) throw new ControlError('improper');
	const lead = den0[n];
	const den = den0.map(c => c / lead);
	const num = num0.map(c => c / lead);
	const d = num.length > n ? num[n] : 0;
	const a: Mat = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => {
		if (i < n - 1) return j === i + 1 ? 1 : 0;
		return -den[j];
	}));
	const b = Array.from({ length: n }, (_, i) => (i === n - 1 ? 1 : 0));
	const c = Array.from({ length: n }, (_, j) => (num[j] ?? 0) - d * den[j]);
	return { a, b, c, d };
}

/**
 * 特性多項式 det(zI − A) と、余因子 adj(zI − A) = Σ_{k=1}^{n} M_k z^{n−k} の M_k
 * （Faddeev–LeVerrier。n ≤ 6 では桁落ちは小さい）
 */
export function charPoly(a: Mat): { poly: Poly; adj: Mat[] } {
	const n = a.length;
	const coef = new Array<number>(n + 1).fill(0);
	coef[n] = 1;
	const adj: Mat[] = [];
	let mk = identity(n);
	for (let k = 1; k <= n; k++) {
		adj.push(mk);
		const am = matMul(a, mk);
		let tr = 0;
		for (let i = 0; i < n; i++) tr += am[i][i];
		const ck = -tr / k;
		coef[n - k] = ck;
		mk = matAdd(am, matScale(identity(n), ck));
	}
	return { poly: coef, adj };
}

/** 状態空間 (Φ, Γ, C, D) の伝達関数 C (zI − Φ)⁻¹ Γ + D（変数は z でも s でも同じ形） */
export function ssToTf(sys: StateSpace): TransferFunction {
	const n = sys.a.length;
	const { poly, adj } = charPoly(sys.a);
	const num = new Array<number>(n + 1).fill(0);
	for (let k = 1; k <= n; k++) {
		const v = matVec(adj[k - 1], sys.b);
		num[n - k] = sys.c.reduce((s, c, i) => s + c * v[i], 0);
	}
	return { num: trimPoly(addPoly(num, scalePoly(poly, sys.d))), den: poly };
}

/** ZOH で離散化した伝達関数 G(z) */
export function c2dZoh(tf: TransferFunction, t: number): TransferFunction | null {
	const ss = tfToSs(tf);
	const z = zoh(ss.a, ss.b, t);
	if (z == null) return null;
	return ssToTf({ a: z.phi, b: z.gamma, c: ss.c, d: ss.d });
}

function powPoly(p: Poly, k: number): Poly {
	let out: Poly = [1];
	for (let i = 0; i < k; i++) out = mulPoly(out, p);
	return out;
}

/**
 * 双一次変換（Tustin）: s = (2/T)(z − 1)/(z + 1) を代入し、分子と分母に (z + 1)^n を掛ける（n は分母の次数）。
 * 分子の次数が分母より高ければ improper で断る
 */
export function c2dTustin(tf: TransferFunction, t: number): TransferFunction {
	const den = trimPoly(tf.den);
	const num = trimPoly(tf.num);
	const n = degree(den);
	if (!Number.isFinite(n) || n < 1) throw new ControlError('zeroDenominator');
	if (degree(num) > n) throw new ControlError('improper');
	const k = 2 / t;
	const sub = (p: Poly): Poly => {
		let out: Poly = [0];
		p.forEach((c, i) => {
			if (c === 0) return;
			out = addPoly(out, scalePoly(mulPoly(powPoly([-1, 1], i), powPoly([1, 1], n - i)), c * k ** i));
		});
		return out;
	};
	return { num: sub(num), den: sub(den) };
}

//#endregion

//#region 時間の応答

/**
 * 離散の系 x[k+1] = Φ x[k] + Γ u[k]、y[k] = C x[k] + D u[k] を steps 段進める（u は一定）。
 * y を返す。数を返さなくなったらそこで打ち切る
 */
export function simulateDiscrete(sys: StateSpace, steps: number, u: number, x0?: number[]): number[] {
	const n = sys.a.length;
	let x = x0 != null ? [...x0] : new Array<number>(n).fill(0);
	const out: number[] = [];
	for (let k = 0; k <= steps; k++) {
		const y = sys.c.reduce((s, c, i) => s + c * x[i], 0) + sys.d * u;
		if (!Number.isFinite(y)) break;
		out.push(y);
		const nx = matVec(sys.a, x);
		for (let i = 0; i < n; i++) nx[i] += sys.b[i] * u;
		x = nx;
	}
	return out;
}

/**
 * 連続の系の時間の応答を、刻み dt の ZOH で厳密に求める（入力が一定なら刻みに関係なく正確）。
 * 状態も返す（place の初期値応答で状態ごとに描くため）。数を返さなくなったらそこで打ち切る
 */
export function simulateContinuous(sys: StateSpace, dt: number, steps: number, u: number, x0?: number[]): { t: number[]; y: number[]; x: number[][] } | null {
	const z = zoh(sys.a, sys.b, dt);
	if (z == null) return null;
	const n = sys.a.length;
	let x = x0 != null ? [...x0] : new Array<number>(n).fill(0);
	const t: number[] = [];
	const y: number[] = [];
	const xs: number[][] = [];
	for (let k = 0; k <= steps; k++) {
		const yk = sys.c.reduce((s, c, i) => s + c * x[i], 0) + sys.d * u;
		if (!Number.isFinite(yk) || !x.every(Number.isFinite)) break;
		t.push(k * dt);
		y.push(yk);
		xs.push(x);
		const nx = matVec(z.phi, x);
		for (let i = 0; i < n; i++) nx[i] += z.gamma[i] * u;
		x = nx;
	}
	return { t, y, x: xs };
}

//#endregion

//#region 根と多項式

/**
 * 多項式の根。s = ω₀σ（ω₀ = |a₀/aₙ|^{1/n}）で係数の大きさをそろえてから求め、ω₀ を掛けて戻す
 * （(s + 1000)⁶ のように係数の桁が離れた多項式で、根が大きくずれないため）。0 の根は先に取り出す
 */
export function scaledRoots(p: Poly): Complex[] {
	let q = trimPoly(p);
	const zeros: Complex[] = [];
	while (q.length > 1 && q[0] === 0) {
		zeros.push([0, 0]);
		q = q.slice(1);
	}
	const n = q.length - 1;
	if (n < 1) return zeros;
	const w0 = Math.abs(q[0] / q[n]) ** (1 / n);
	const scaled0 = Number.isFinite(w0) && w0 > 0 ? q.map((c, i) => c * w0 ** (i - n) / q[n]) : null;
	// 定数の係数がとても小さいと w0^{−n} があふれるので、そのときは尺度をそろえずに求める
	const ok = scaled0 != null && scaled0.every(Number.isFinite);
	const scaled = ok ? scaled0 : q;
	const k = ok ? w0 : 1;
	return [...zeros, ...polyRoots(scaled).map(([re, im]): Complex => [re * k, im * k])];
}

/** 根から実係数の多項式 Π (s − r)（複素の根は共役と対で渡す。虚部の残りは捨てる） */
export function polyFromRoots(roots: Complex[]): Poly {
	let re: Poly = [1];
	let im: Poly = [0];
	for (const [rr, ri] of roots) {
		// (re + i im)(s − rr − i ri)
		const nre = addPoly(mulPoly(re, [-rr, 1]), scalePoly(im, ri));
		const nim = addPoly(mulPoly(im, [-rr, 1]), scalePoly(re, -ri));
		re = nre;
		im = nim;
	}
	return re;
}

/** 多項式に行列を代入 p(A) = Σ p_i A^i（Ackermann の式の φ(A)） */
export function polyOfMatrix(p: Poly, a: Mat): Mat {
	const n = a.length;
	let out = matScale(identity(n), 0);
	// ホーナー法
	for (let i = p.length - 1; i >= 0; i--) {
		out = matAdd(matMul(out, a), matScale(identity(n), p[i]));
	}
	return out;
}

//#endregion
