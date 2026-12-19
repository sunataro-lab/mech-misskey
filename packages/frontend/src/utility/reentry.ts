/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[reentry v=7 gamma=30 beta=500]: 大気圏への再突入の減速と加熱（Mech-Misskey で追加。mech.13）。
//
// 解析解は Allen–Eggers の弾道突入（Allen & Eggers, NACA Report 1381, 1958）。
//   仮定: 指数大気 ρ = ρ0 e^(−y/H)（ρ0 = 1.225 kg/m³）、重力なし、経路角 θ 一定、揚力なし
//   V(y) = V_E exp[−(ρ0 H)/(2β sinθ) · e^(−y/H)]
//   減速度 a = ρV²/(2β)。u = ρH/(β sinθ) とおくと a ∝ u e^(−u) なので、最大は u = 1 で
//   a_max = V_E² sinθ/(2eH)、そのときの速度 V_E e^(−1/2)、高度 y_m = H ln(ρ0 H/(β sinθ))
//   よどみ点の加熱率 q ∝ √ρ V³ ∝ √u e^(−3u/2) は u = 1/3 で最大（速度 V_E e^(−1/6)、高度 H ln(3ρ0 H/(β sinθ))）
//   最大の高度が 0 以下になるとき（海面でも u が足りない）は、海面で最大になるので海面の値を出す
//
// 数値解は点質量の 2 次元（大円の面の中）の運動方程式。γ は経路角で、下向きを正にする（入力の gamma と同じ向き）。
//   dV/dt = −D/m + g sinγ
//   dγ/dt = −[L/m − (g − V²/r) cosγ]/V   （揚力は経路角を持ち上げる、つまり γ を小さくする向き）
//   dh/dt = −V sinγ
//   ds/dt = V cosγ · R/r                  （s は地表に沿った距離、r = R + h）
//   D/m = ρV²/(2β)、L/m = (L/D)·D/m
//   重力 g(h) = g0 (R/(R+h))²。g0 = 9.80665 m/s²（標準の重力加速度、1901 年の国際度量衡総会）、
//   R = 6371 km（地球の平均半径。IUGG の平均半径 R1 = 6371.0088 km を丸めた値）
//   大気は U.S. Standard Atmosphere 1976 の 86 km まで（aerospace.ts の atmosphere）。86 km より上は、86 km で密度が
//   等しく、尺度高さが 85.9〜86 km の密度の比から決めた値（約 6.0 km）の指数の延長。0 m より下は海面の値
//   解き方は 4 次の Runge–Kutta 法で、刻み幅は 1 歩で高度が 50 m・速度が 1 %・経路角が 0.01 rad より大きく変わらないように選ぶ
//   主スレッドで動くので、時間（100 ms）と刻みの数（10 万）で止め、そこまでを描く
//
// よどみ点の加熱率は Sutton & Graves の式（K. Sutton and R. A. Graves, Jr., "A General Stagnation-Point
// Convective-Heating Equation for Arbitrary Gas Mixtures", NASA TR R-376, 1971）を簡単にしたもの:
//   q = K √(p_s/r_n) (h_s − h_w)。空気の K は、計算機で求めた値（表 II・III）が 0.1112、式 (43) の値が 0.1117 kg/(s·m^1.5·atm^0.5)
//   よどみ点の圧力を p_s ≈ ρV²（Pa。atm に直すには 101325 で割る）、全エンタルピーを h_s ≈ V²/2、壁のエンタルピー h_w を 0 とおくと
//   q = K/(2√101325) · √(ρ/r_n) · V³ = k √(ρ/r_n) V³
//   表の値 0.1112 から k = 0.1112 / 636.63 = 1.747×10⁻⁴ を使う（式 (43) の 0.1117 なら 1.755×10⁻⁴ で、0.4 % 大きい）
//   放射加熱は入れていない（速度が 10 km/s を超えると無視できなくなる）

import { G0, atmosphere, ATM_MAX_ALTITUDE } from '@/utility/aerospace.js';
import { finiteNumber } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

/** 解析解の海面の密度 [kg/m³] */
export const REENTRY_RHO0 = 1.225;
/** 地球の平均半径 [m] */
export const REENTRY_EARTH_R = 6371000;
/** Sutton–Graves の空気の K [kg/(s·m^1.5·atm^0.5)]（TR R-376 の表 II・III の計算機の値） */
export const SUTTON_GRAVES_K = 0.1112;
/** 1 気圧 [Pa] */
export const ATM_PA = 101325;
/** 加熱の式 q = k √(ρ/r_n) V³ の k [kg^0.5/m]（SI）。SUTTON_GRAVES_K を換算した値 */
export const REENTRY_HEAT_K = 1.747e-4;

/** K [kg/(s·m^1.5·atm^0.5)] を、p_s ≈ ρV²・h_s ≈ V²/2・h_w = 0 として SI の k に直す */
export function suttonGravesSI(K: number): number {
	return K / (2 * Math.sqrt(ATM_PA));
}

/** 原文の長さの上限（文字） */
export const REENTRY_MAX_LENGTH = 400;
/** 刻みの数の上限 */
export const REENTRY_MAX_STEPS = 100000;
/** 1 回の計算の時間の上限（ms）。mech-ode.ts の ODE_TIME_LIMIT_MS と同じ */
export const REENTRY_TIME_LIMIT_MS = 100;
/** 刻み幅の上限と下限 [s] */
export const REENTRY_DT_MAX = 1;
export const REENTRY_DT_MIN = 1e-5;
/** 描く点の数の上限（数値解）と、解析解の点の数 */
export const REENTRY_SAMPLES = 600;
export const REENTRY_ANALYTIC_SAMPLES = 300;
/** これより遅くなったら「速度がほぼ 0」として止める [m/s] */
export const REENTRY_V_STOP = 1;

/** 引数の範囲（単位は書くときのもの。open なら min ちょうどは許さない） */
export const REENTRY_RANGES = {
	/** 入口の速度 [km/s] */
	v: { def: 7.8, min: 0.1, max: 12 },
	/** 入口の経路角 [°]（下向きが正） */
	gamma: { def: 5, min: 1, max: 90 },
	/** 弾道係数 m/(C_D A) [kg/m²] */
	beta: { def: 300, min: 10, max: 1e4 },
	/** 質量 [kg]・抗力係数・基準面積 [m²]（3 つ組で β の代わり） */
	m: { def: 0, min: 0, max: 1e7, open: true },
	cd: { def: 0, min: 0, max: 10, open: true },
	A: { def: 0, min: 0, max: 1e4, open: true },
	/** よどみ点の曲率半径 [m]（閉区間。0 に近いと √(ρ/r_n) があふれて加熱率が出ないので、0.01 m を下限にする） */
	rn: { def: 1, min: 0.01, max: 100 },
	/** 入口の高度 [km] */
	h0: { def: 120, min: 10, max: 200 },
	/** 揚抗比 */
	ld: { def: 0, min: 0, max: 3 },
	/** 解析解の尺度高さ [km] */
	H: { def: 7.2, min: 1, max: 20 },
} as const satisfies Record<string, { def: number; min: number; max: number; open?: boolean }>;

export type ReentryKey = keyof typeof REENTRY_RANGES;

export type ReentryErrorCode =
	| 'tooLong' // 長すぎる
	| 'syntax' // 名前=値 の形でない語がある・同じ名前が 2 つ
	| 'option' // 知らない名前・数として読めない（detail に名前）
	| 'range' // 範囲の外（detail に名前）
	| 'mass' // beta= と m=・cd=・A= を両方書いた、または 3 つ組がそろっていない
	| 'betaRange'; // m/(cd·A) が beta の範囲の外（detail に値）

export class ReentryError extends Error {
	constructor(public code: ReentryErrorCode, public detail = '') {
		super(`reentry: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

/** 読んだ引数（SI に直したもの） */
export type ReentryInput = {
	/** 入口の速度 [m/s] */
	v: number;
	/** 入口の経路角 [rad]（下向きが正）と、書いた値 [°] */
	gamma: number;
	gammaDeg: number;
	/** 弾道係数 [kg/m²] */
	beta: number;
	/** よどみ点の曲率半径 [m] */
	rn: number;
	/** 入口の高度 [m] */
	h0: number;
	/** 揚抗比 */
	ld: number;
	/** 解析解の尺度高さ [m] */
	H: number;
};

const KNOWN = Object.keys(REENTRY_RANGES) as ReentryKey[];

/** `$[reentry …]` の中身を読む。読めなければ ReentryError */
export function parseReentry(src: string): ReentryInput {
	if (src.length > REENTRY_MAX_LENGTH) throw new ReentryError('tooLong');
	const a = splitArgs(src);
	if (a == null) throw new ReentryError('tooLong');
	if (a.rest.length > 0 || a.dup.length > 0) throw new ReentryError('syntax');
	const val = {} as Record<ReentryKey, number>;
	for (const key of a.kv.keys()) {
		if (!(KNOWN as string[]).includes(key)) throw new ReentryError('option', key);
	}
	for (const key of KNOWN) {
		const s: { def: number; min: number; max: number; open?: boolean } = REENTRY_RANGES[key];
		const raw = a.kv.get(key);
		const v = raw == null ? s.def : finiteNumber(raw);
		if (v == null) throw new ReentryError('option', key);
		if (raw != null && (v > s.max || v < s.min || (s.open === true && v === s.min))) throw new ReentryError('range', key);
		val[key] = v;
	}
	const massKeys = (['m', 'cd', 'A'] as const).filter(k => a.kv.has(k));
	let beta = val.beta;
	if (massKeys.length > 0) {
		if (massKeys.length !== 3 || a.kv.has('beta')) throw new ReentryError('mass');
		beta = val.m / (val.cd * val.A);
		if (!(beta >= REENTRY_RANGES.beta.min && beta <= REENTRY_RANGES.beta.max)) throw new ReentryError('betaRange', String(beta));
	}
	return {
		v: val.v * 1000,
		gamma: val.gamma * Math.PI / 180,
		gammaDeg: val.gamma,
		beta,
		rn: val.rn,
		h0: val.h0 * 1000,
		ld: val.ld,
		H: val.H * 1000,
	};
}

// ---- 解析解（Allen–Eggers） ----

export type AllenEggers = {
	/** 最大減速度 [m/s²]・その高度 [m]（0 以上）・そのときの速度 [m/s] */
	maxDecel: number;
	yMaxDecel: number;
	vMaxDecel: number;
	/** 最大加熱率 [W/m²]・その高度 [m]（0 以上）・そのときの速度 [m/s] */
	maxHeat: number;
	yMaxHeat: number;
	vMaxHeat: number;
	/** 高度 y [m] での速度 [m/s]・減速度 [m/s²]・加熱率 [W/m²] */
	at: (y: number) => { v: number; a: number; q: number };
};

/**
 * Allen–Eggers の解析解。vE [m/s]、theta [rad]（下向きが正）、beta [kg/m²]、H [m]、rn [m]。
 * k は加熱の式の係数（既定は REENTRY_HEAT_K）、rho0 は海面の密度
 */
export function allenEggers(vE: number, theta: number, beta: number, H: number, rn: number, k = REENTRY_HEAT_K, rho0 = REENTRY_RHO0): AllenEggers {
	const s = Math.sin(theta);
	const c = rho0 * H / (beta * s); // 海面の u
	const at = (y: number): { v: number; a: number; q: number } => {
		const rho = rho0 * Math.exp(-y / H);
		const v = vE * Math.exp(-(c / 2) * Math.exp(-y / H));
		return { v, a: rho * v * v / (2 * beta), q: k * Math.sqrt(rho / rn) * v ** 3 };
	};
	// 減速度: u = 1 で最大。海面の u が 1 に届かなければ海面で最大
	const yD = H * Math.log(c);
	let maxDecel: number; let yMaxDecel: number; let vMaxDecel: number;
	if (yD > 0) {
		maxDecel = vE * vE * s / (2 * Math.E * H);
		yMaxDecel = yD;
		vMaxDecel = vE * Math.exp(-0.5);
	} else {
		const p = at(0);
		maxDecel = p.a; yMaxDecel = 0; vMaxDecel = p.v;
	}
	// 加熱率: u = 1/3 で最大
	const yQ = H * Math.log(3 * c);
	let maxHeat: number; let yMaxHeat: number; let vMaxHeat: number;
	if (yQ > 0) {
		yMaxHeat = yQ;
		const p = at(yQ);
		maxHeat = p.q; vMaxHeat = p.v;
	} else {
		const p = at(0);
		maxHeat = p.q; yMaxHeat = 0; vMaxHeat = p.v;
	}
	return { maxDecel, yMaxDecel, vMaxDecel, maxHeat, yMaxHeat, vMaxHeat, at };
}

/**
 * 解析解の最大減速度・最大加熱率の点が、それぞれ入口の高度 h0 [m] より上か。
 * 上なら、その値は突入を始める前の高度の値になるので文には出さない（図の線はそのまま描く）。
 * 最大加熱率の点は最大減速度の点より H ln 3 だけ上にあるので、2 つは別々に判定する
 */
export function analyticPeakAbove(ae: Pick<AllenEggers, 'yMaxDecel' | 'yMaxHeat'>, h0: number): { decel: boolean; heat: boolean } {
	return { decel: ae.yMaxDecel > h0, heat: ae.yMaxHeat > h0 };
}

// ---- 数値解の大気（US76 と 86 km より上の延長） ----

const RHO_86 = atmosphere(ATM_MAX_ALTITUDE)!.rho;
/** 86 km より上の延長の尺度高さ [m]（85.9〜86 km の密度の比から） */
export const REENTRY_EXT_SCALE = 100 / Math.log(atmosphere(ATM_MAX_ALTITUDE - 100)!.rho / RHO_86);
const RHO_SEA = atmosphere(0)!.rho;

/** 数値解の大気の密度 [kg/m³]。h [m] は幾何高度 */
export function reentryDensity(h: number): number {
	if (!(h > 0)) return RHO_SEA;
	if (h > ATM_MAX_ALTITUDE) return RHO_86 * Math.exp(-(h - ATM_MAX_ALTITUDE) / REENTRY_EXT_SCALE);
	return atmosphere(h)!.rho;
}

/** 重力加速度 [m/s²]（逆 2 乗） */
export function reentryGravity(h: number): number {
	const r = REENTRY_EARTH_R / (REENTRY_EARTH_R + Math.max(h, 0));
	return G0 * r * r;
}

// ---- 数値解 ----

/** 止まった理由: 地表に着いた・速度がほぼ 0・大気の外へ出た・刻みの数・時間・数を返さない */
export type ReentryStop = 'ground' | 'stopped' | 'skip' | 'steps' | 'time' | 'diverged';

export type ReentryPoint = {
	/**
	 * 時刻 [s]・高度 [m]・速度 [m/s]・経路角 [rad]・地表の距離 [m]・減速度 [m/s²]・加熱率 [W/m²]。
	 * a は抗力と揚力を合わせた空力の加速度の大きさ（D/m·√(1+(L/D)²)）。L/D = 0 のときは抗力の減速度と同じ
	 */
	t: number;
	h: number;
	v: number;
	gamma: number;
	s: number;
	a: number;
	q: number;
};

export type ReentryResult = {
	/** 描く点（REENTRY_SAMPLES 点まで。最大の点と最後の点は必ず含む） */
	points: ReentryPoint[];
	/** 最後の点 */
	end: ReentryPoint;
	/** 最大減速度の点と最大加熱率の点 */
	maxDecel: ReentryPoint;
	maxHeat: ReentryPoint;
	steps: number;
	stop: ReentryStop;
};

export type ReentryOptions = {
	/** 密度 [kg/m³]（試験で指数大気に差し替える） */
	density?: (h: number) => number;
	/** 重力加速度 [m/s²]（試験で 0 にする） */
	gravity?: (h: number) => number;
	/** 地球の半径 [m]。Infinity なら平らな地面（遠心の項と距離の補正が無い） */
	radius?: number;
	/** 加熱の式の係数 */
	k?: number;
	timeLimitMs?: number;
	maxSteps?: number;
	samples?: number;
	/** 時間を測る関数（試験で差し替える） */
	now?: () => number;
};

/** 数値解。input の v・gamma・beta・rn・h0・ld を使う（H は解析解だけ） */
export function solveReentry(input: Pick<ReentryInput, 'v' | 'gamma' | 'beta' | 'rn' | 'h0' | 'ld'>, opts: ReentryOptions = {}): ReentryResult {
	const density = opts.density ?? reentryDensity;
	const gravity = opts.gravity ?? reentryGravity;
	const R = opts.radius ?? REENTRY_EARTH_R;
	const k = opts.k ?? REENTRY_HEAT_K;
	const timeLimit = opts.timeLimitMs ?? REENTRY_TIME_LIMIT_MS;
	const maxSteps = opts.maxSteps ?? REENTRY_MAX_STEPS;
	// 間引きは始めと終わりと最大点の 4 つに等間隔の点を足すので、6 点より少なくはしない
	const samples = Math.max(6, opts.samples ?? REENTRY_SAMPLES);
	const now = opts.now ?? (() => performance.now());
	const { beta, rn, h0, ld } = input;
	const aeroFactor = Math.sqrt(1 + ld * ld);

	// y = [V, γ, h, s]
	const deriv = (y: number[], out: number[]): void => {
		const v = Math.max(y[0], 1e-6);
		const g = y[1];
		const h = y[2];
		const rho = density(h);
		const grav = gravity(h);
		const r = R + h;
		const dm = rho * v * v / (2 * beta);
		const sg = Math.sin(g);
		const cg = Math.cos(g);
		const centri = Number.isFinite(r) ? v * v / r : 0;
		out[0] = -dm + grav * sg;
		out[1] = -(ld * dm - (grav - centri) * cg) / v;
		out[2] = -v * sg;
		out[3] = v * cg * (Number.isFinite(R) ? R / r : 1);
	};
	const pointOf = (t: number, y: number[]): ReentryPoint => {
		const rho = density(y[2]);
		const v = y[0];
		return { t, h: y[2], v, gamma: y[1], s: y[3], a: aeroFactor * rho * v * v / (2 * beta), q: k * Math.sqrt(rho / rn) * v ** 3 };
	};

	// 刻みごとの状態は数値の配列（1 点 5 つ: t・V・γ・h・s）に持ち、オブジェクトは間引いたあとの点だけ作る。
	// 最大値は全部の点から取る（減速度と加熱率は刻みごとに計算して比べる）
	const W = 5;
	let buf = new Float64Array(W * Math.min(1024, maxSteps + 1));
	let n = 0;
	const record = (tt: number, yy: number[]): void => {
		if ((n + 1) * W > buf.length) {
			const grown = new Float64Array(Math.min(buf.length * 2, W * (maxSteps + 1)));
			grown.set(buf);
			buf = grown;
		}
		const o = n * W;
		buf[o] = tt; buf[o + 1] = yy[0]; buf[o + 2] = yy[1]; buf[o + 3] = yy[2]; buf[o + 4] = yy[3];
		n++;
	};
	const pointAt = (i: number): ReentryPoint => {
		const o = i * W;
		return pointOf(buf[o], [buf[o + 1], buf[o + 2], buf[o + 3], buf[o + 4]]);
	};

	let t = 0;
	let y = [input.v, input.gamma, h0, 0];
	record(t, y);
	const p0 = pointOf(0, y);
	let maxA = p0.a;
	let maxQ = p0.q;
	let iMaxDecel = 0;
	let iMaxHeat = 0;
	let stop: ReentryStop | null = null;
	let steps = 0;
	const d0 = [0, 0, 0, 0]; const d1 = [0, 0, 0, 0]; const d2 = [0, 0, 0, 0]; const d3 = [0, 0, 0, 0];
	const tmp = [0, 0, 0, 0];
	const start = now();

	while (stop == null) {
		if (steps >= maxSteps) { stop = 'steps'; break; }
		if (steps % 64 === 0 && now() - start > timeLimit) { stop = 'time'; break; }
		deriv(y, d0);
		// 刻み幅: 高度 50 m、速度 1 %、経路角 0.01 rad
		let dt = REENTRY_DT_MAX;
		if (Math.abs(d0[2]) > 0) dt = Math.min(dt, 50 / Math.abs(d0[2]));
		if (Math.abs(d0[0]) > 0) dt = Math.min(dt, 0.01 * y[0] / Math.abs(d0[0]));
		if (Math.abs(d0[1]) > 0) dt = Math.min(dt, 0.01 / Math.abs(d0[1]));
		dt = Math.max(dt, REENTRY_DT_MIN);
		for (let i = 0; i < 4; i++) tmp[i] = y[i] + dt / 2 * d0[i];
		deriv(tmp, d1);
		for (let i = 0; i < 4; i++) tmp[i] = y[i] + dt / 2 * d1[i];
		deriv(tmp, d2);
		for (let i = 0; i < 4; i++) tmp[i] = y[i] + dt * d2[i];
		deriv(tmp, d3);
		const yn = y.map((v, i) => v + dt / 6 * (d0[i] + 2 * d1[i] + 2 * d2[i] + d3[i]));
		steps++;
		if (!yn.every(Number.isFinite)) { stop = 'diverged'; break; }
		let tn = t + dt;
		if (yn[2] <= 0) {
			// 地表を横切った。高度で線形に補間して h = 0 の点にする
			const f = y[2] / (y[2] - yn[2]);
			for (let i = 0; i < 4; i++) yn[i] = y[i] + f * (yn[i] - y[i]);
			yn[2] = 0;
			tn = t + f * dt;
			stop = 'ground';
		} else if (yn[2] > h0) {
			stop = 'skip';
		} else if (yn[0] < REENTRY_V_STOP) {
			stop = 'stopped';
		}
		t = tn;
		y = yn;
		record(t, y);
		const p = pointOf(t, y);
		if (p.a > maxA) { maxA = p.a; iMaxDecel = n - 1; }
		if (p.q > maxQ) { maxQ = p.q; iMaxHeat = n - 1; }
	}

	// 描く点を間引く（刻みは変化の速いところで細かいので、番号で等間隔に取れば山は残る）。最大の点と最後の点は残す
	const last = n - 1;
	const keep = new Set<number>([0, last, iMaxDecel, iMaxHeat]);
	if (n > samples) {
		for (let j = 0; j < samples - 4; j++) keep.add(Math.round(j * last / (samples - 5)));
	} else {
		for (let i = 0; i <= last; i++) keep.add(i);
	}
	const made = new Map<number, ReentryPoint>();
	const points = [...keep].sort((p, q) => p - q).map(i => {
		const pt = pointAt(i);
		made.set(i, pt);
		return pt;
	});
	return { points, end: made.get(last)!, maxDecel: made.get(iMaxDecel)!, maxHeat: made.get(iMaxHeat)!, steps, stop: stop ?? 'steps' };
}
