/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[dcmotor V=12 R=1 L=0.5 Kt=0.01 J=0.01 b=0.1 TL=0]: 直流モーターの特性と応答（Mech-Misskey で追加。mech.14）
//
// 模型（Control Tutorials for MATLAB and Simulink, "DC Motor Speed: System Modeling"。SI ではトルク定数 Kt と逆起電力定数 Ke が等しい）:
//   L di/dt = V − R i − Kt ω
//   J dω/dt = Kt i − b ω − TL
// 状態 x = [i, ω]、A = [[−R/L, −Kt/L], [Kt/J, −b/J]]。V と TL は一定なので、入力を u = 1 として
// B = [V/L, −TL/J] にすれば、lti.ts の simulateContinuous（行列の指数関数の ZOH）で刻みに関係なく厳密に解ける。
// 伝達関数 ω(s)/V(s) = Kt / ((Ls + R)(Js + b) + Kt²)（同じ出典。分母 = LJ s² + (Lb + RJ) s + (Rb + Kt²)）。
//
// 定常（di/dt = dω/dt = 0）:
//   i = (V − Kt ω)/R
//   軸の出力トルク T(ω) = Kt i − b ω = Kt (V − Kt ω)/R − b ω（回転数に対して直線。maxon "Motor data and simulation" の
//   トルク-回転数の直線と同じ形。そこでは摩擦を一定の無負荷電流で入れるが、ここでは粘性摩擦 b で入れる）
//   停動トルク T(0) = Kt V / R、無負荷回転数 ω₀ = Kt V / (Kt² + R b)（b = 0 で V / Kt）
//   出力 P = T ω、効率 η = T ω / (V i)
//   P は ω の 2 次式で、最大は ω₀/2（このときトルクは停動トルクの半分）。P_max = T_stall ω₀ / 4
//   効率の最大（導出は下の maxEfficiency）: k = √(R b / (Kt² + R b)) として ω = (V/Kt)(1 − k)、η_max = (1 − k)/(1 + k)
// 負荷トルク TL（一定）との釣り合い: Kt i = b ω + TL → ω = (Kt V − R TL) / (Kt² + R b)
//   TL は止まっていても向きを変えずにかかる負荷（巻き上げの荷のような負荷）とする。TL ≥ 停動トルクなら ω ≤ 0 で回らず、
//   TL が大きいと負荷に逆向きに回される。これは線形の模型の結果で、摩擦のような負荷（止まると消える）とは違う
//
// 時定数:
//   電気的時定数 τe = L / R
//   機械的時定数 τm = J R / (Kt² + R b)（L → 0 としたときの 1 次遅れの時定数。b = 0 で J R / Kt²。
//   maxon の資料は τm を「無負荷で無負荷回転数の 63% に達する時間」と説明するが、式は出典未確認）

import type { Poly } from '@/utility/control.js';
import { splitArgs } from '@/utility/mech-args.js';
import { finiteNumber } from '@/utility/mech-expr.js';
import { simulateContinuous } from '@/utility/lti.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const DCMOTOR_MAX_LENGTH = 400;

/**
 * 引数の範囲（open なら min ちょうどは許さない）。既定の値は Control Tutorials の例（V だけ 1 V）。
 * 範囲は小さなマイクロモーターから大きな産業用モーターまでを含む幅にした（R・L・J の下限は µΩ・µH・g·mm² の手前）
 */
export const DCMOTOR_RANGES = {
	/** 電源電圧 [V] */
	V: { def: 1, min: 0, max: 1000, open: true },
	/** 電機子抵抗 [Ω] */
	R: { def: 1, min: 1e-4, max: 1e4 },
	/** 電機子インダクタンス [H] */
	L: { def: 0.5, min: 1e-7, max: 100 },
	/** トルク定数 = 逆起電力定数 [N·m/A = V·s/rad] */
	Kt: { def: 0.01, min: 1e-5, max: 100 },
	/** 回転子と負荷の慣性モーメント [kg·m²] */
	J: { def: 0.01, min: 1e-10, max: 1e3 },
	/** 粘性摩擦係数 [N·m·s/rad] */
	b: { def: 0.1, min: 0, max: 1e3 },
	/** 一定の負荷トルク [N·m] */
	TL: { def: 0, min: 0, max: 1e5 },
} as const satisfies Record<string, { def: number; min: number; max: number; open?: boolean }>;

export type DcmotorKey = keyof typeof DCMOTOR_RANGES;

/** 表示に使う単位（翻訳しない） */
export const DCMOTOR_UNITS: Record<DcmotorKey, string> = {
	V: 'V',
	R: 'Ω',
	L: 'H',
	Kt: 'N·m/A',
	J: 'kg·m²',
	b: 'N·m·s/rad',
	TL: 'N·m',
};

const KNOWN = Object.keys(DCMOTOR_RANGES) as DcmotorKey[];

export type DcmotorInput = Record<DcmotorKey, number>;

/**
 * 読めないときの理由。tooLong は長すぎる、syntax は 名前=値 の形でない語か同じ名前が 2 つ、
 * option は知らない名前か数として読めない（key に名前）、range は範囲の外（key に名前）
 */
export type DcmotorErrorCode = 'tooLong' | 'syntax' | 'option' | 'range';

export type DcmotorParse = { kind: 'ok'; input: DcmotorInput } | { kind: 'error'; code: DcmotorErrorCode; key?: string };

/** `$[dcmotor …]` の中身を読む。例外は投げない */
export function parseDcmotor(src: string): DcmotorParse {
	if (typeof src !== 'string' || src.length > DCMOTOR_MAX_LENGTH) return { kind: 'error', code: 'tooLong' };
	const a = splitArgs(src);
	if (a == null) return { kind: 'error', code: 'tooLong' };
	if (a.rest.length > 0 || a.dup.length > 0) return { kind: 'error', code: 'syntax' };
	for (const key of a.kv.keys()) {
		if (!(KNOWN as string[]).includes(key)) return { kind: 'error', code: 'option', key };
	}
	const val = {} as DcmotorInput;
	for (const key of KNOWN) {
		const s: { def: number; min: number; max: number; open?: boolean } = DCMOTOR_RANGES[key];
		const raw = a.kv.get(key);
		const v = raw == null ? s.def : finiteNumber(raw);
		if (v == null) return { kind: 'error', code: 'option', key };
		if (v > s.max || v < s.min || (s.open === true && v === s.min)) return { kind: 'error', code: 'range', key };
		// −0 を 0 に
		val[key] = v + 0;
	}
	return { kind: 'ok', input: val };
}

//#region 定常の特性

/** 定常のある回転数での値 */
export type DcmotorPoint = {
	/** 回転数 [rad/s] */
	omega: number;
	/** 電流 [A] */
	current: number;
	/** 軸の出力トルク [N·m] */
	torque: number;
	/** 出力 [W] */
	power: number;
	/** 効率（0〜1。入力が 0 以下なら null） */
	efficiency: number | null;
};

/** 定常で回転数 ω のときの電流・トルク・出力・効率 */
export function steadyAt(input: DcmotorInput, omega: number): DcmotorPoint {
	const { V, R, Kt, b } = input;
	const current = (V - Kt * omega) / R;
	const torque = Kt * current - b * omega;
	const power = torque * omega;
	const pin = V * current;
	return { omega, current, torque, power, efficiency: pin > 0 ? power / pin : null };
}

/** 無負荷回転数 ω₀ = Kt V / (Kt² + R b) [rad/s] */
export function noLoadSpeed(input: DcmotorInput): number {
	const { V, R, Kt, b } = input;
	return Kt * V / (Kt * Kt + R * b);
}

/** 停動トルク Kt V / R [N·m] */
export function stallTorque(input: DcmotorInput): number {
	return input.Kt * input.V / input.R;
}

/**
 * 効率が最大になる回転数。η(ω) = Kt ω / V − R b ω² / (V (V − Kt ω)) を ω で微分して 0 とおくと、
 * u = V − Kt ω（= R i）について Kt² u² = R b (V² − u²)。よって u = k V、k = √(R b / (Kt² + R b))、
 * ω = (V/Kt)(1 − k)。そのときの効率は (1 − k)/(1 + k)（Rb/Kt² = k²/(1 − k²) を代入）。
 * b = 0 では k = 0 で、効率は無負荷の点（トルク 0）で 1 に近づく（損失が銅損だけのため）
 */
export function maxEfficiency(input: DcmotorInput): { k: number; omega: number; efficiency: number } {
	const { V, R, Kt, b } = input;
	const k = Math.sqrt(R * b / (Kt * Kt + R * b));
	// 1 − k = (1 − k²)/(1 + k) = Kt²/((Kt² + R b)(1 + k))。k が 1 に近い（Kt² ≪ R b）ときの桁落ちを避ける
	const oneMinusK = Kt * Kt / ((Kt * Kt + R * b) * (1 + k));
	return { k, omega: (V / Kt) * oneMinusK, efficiency: oneMinusK / (1 + k) };
}

/** 一定の負荷トルク TL と釣り合う回転数 (Kt V − R TL) / (Kt² + R b) [rad/s]（0 以下なら回らない） */
export function loadSpeed(input: DcmotorInput): number {
	const { V, R, Kt, b, TL } = input;
	return (Kt * V - R * TL) / (Kt * Kt + R * b);
}

/** 伝達関数 ω(s)/V(s) の分母 (Ls + R)(Js + b) + Kt²（係数を次数の低い順に） */
export function denominator(input: DcmotorInput): Poly {
	const { R, L, Kt, J, b } = input;
	return [R * b + Kt * Kt, L * b + R * J, L * J];
}

/**
 * 分母の根（2×2 の A の固有値）。判別式で場合を分け、実根は桁落ちしない形（q = −(a1 + √D)/2、r1 = q/a2、r2 = a0/q）で求める。
 * a1 = Lb + RJ > 0 なので q < 0。遅い順（|Re| の小さい順）に並べる
 */
export function poles(input: DcmotorInput): { re: number; im: number }[] {
	const [a0, a1, a2] = denominator(input);
	const disc = a1 * a1 - 4 * a2 * a0;
	if (disc >= 0) {
		const q = -(a1 + Math.sqrt(disc)) / 2;
		const r1 = q / a2;
		const r2 = a0 / q;
		return [{ re: r1, im: 0 }, { re: r2, im: 0 }].sort((x, y) => Math.abs(x.re) - Math.abs(y.re));
	}
	const re = -a1 / (2 * a2);
	const im = Math.sqrt(-disc) / (2 * a2);
	return [{ re, im }, { re, im: -im }];
}

//#endregion

//#region 時間の応答

/** 時間の応答の点の数（刻みの数） */
export const DCMOTOR_STEPS = 500;
/** 最も遅い極の時定数の何倍まで見るか */
const SPAN_TAU = 7;
/** 振動するときに見る周期の数の上限（点の数に対して振動が細かくなりすぎないように） */
const MAX_PERIODS = 25;
/**
 * 速い極と遅い極の比（振動で見る時間を切ったときは、速い極の大きさ × 見る時間 / 7）の上限。行列の指数関数の誤差がおよそ比 × 1e-17 で増える（比 1e12 で最終値の誤差 5e-5、
 * 1e15 で 6e-3、1e17 で桁が合わない。試験で確かめた）。実際のモーターの τe と τm の比はこれよりずっと小さい
 */
export const DCMOTOR_MAX_STIFFNESS = 1e12;

export type DcmotorTransient = {
	t: number[];
	/** 電流 [A] */
	current: number[];
	/** 回転数 [rad/s] */
	omega: number[];
	tEnd: number;
	/** 見ている時間の終わりで、定常の値に ±2% で入っている */
	settled: boolean;
};

/** 時間の応答を出さない理由: stiff は速い極と遅い極の差が大きすぎる、failed は計算が止まった */
export type DcmotorTransientNone = 'stiff' | 'failed';

/** 止まった状態（i = 0、ω = 0）から V と TL をかけたときの応答 */
export function transient(input: DcmotorInput): DcmotorTransient | DcmotorTransientNone {
	const { V, R, L, Kt, J, b, TL } = input;
	const ps = poles(input);
	const sigma = Math.min(...ps.map(p => Math.abs(p.re)));
	const fast = Math.max(...ps.map(p => Math.hypot(p.re, p.im)));
	const wd = Math.max(...ps.map(p => Math.abs(p.im)));
	if (!(sigma > 0) || !Number.isFinite(sigma) || !Number.isFinite(fast)) return 'failed';
	let tEnd = SPAN_TAU / sigma;
	if (wd > 0) tEnd = Math.min(tEnd, MAX_PERIODS * 2 * Math.PI / wd);
	if (!(tEnd > 0) || !Number.isFinite(tEnd)) return 'failed';
	// 誤差は見る時間の中の速い極の大きさで決まる（振動で見る時間を切ったときは、遅い極の比より小さくなる）
	if (fast * tEnd / SPAN_TAU > DCMOTOR_MAX_STIFFNESS) return 'stiff';
	const dt = tEnd / DCMOTOR_STEPS;
	const sim = simulateContinuous({
		a: [[-R / L, -Kt / L], [Kt / J, -b / J]],
		b: [V / L, -TL / J],
		c: [0, 1],
		d: 0,
	}, dt, DCMOTOR_STEPS, 1);
	if (sim == null || sim.t.length < 2) return 'failed';
	const current = sim.x.map(x => x[0]);
	const omega = sim.x.map(x => x[1]);
	const wss = loadSpeed(input);
	const iss = (V - Kt * wss) / R;
	// 定常の値の ±2%。電流は無負荷では定常の値が 0 に近いので、立ち上がりの最大の 2% も許す
	const near = (v: number, ref: number, peak: number) => Math.abs(v - ref) <= 0.02 * Math.max(Math.abs(ref), peak);
	const iScale = Math.max(...current.map(Math.abs));
	const wScale = Math.max(...omega.map(Math.abs));
	const settled = sim.t.length === DCMOTOR_STEPS + 1 && near(omega[omega.length - 1], wss, wScale) && near(current[current.length - 1], iss, iScale);
	return { t: sim.t, current, omega, tEnd: sim.t[sim.t.length - 1], settled };
}

//#endregion

//#region まとめて解く

export type DcmotorResult = {
	den: Poly;
	poles: { re: number; im: number }[];
	/** 電気的時定数 L/R [s] */
	tauE: number;
	/** 機械的時定数 J R / (Kt² + R b) [s] */
	tauM: number;
	/** 無負荷の点 */
	noLoad: DcmotorPoint;
	/** 停動の点（ω = 0） */
	stall: DcmotorPoint;
	/** 出力が最大の点（ω₀/2） */
	maxPower: DcmotorPoint;
	/** 効率が最大の点。b = 0 なら無負荷の点に向かって 1 に近づくので null */
	maxEff: DcmotorPoint | null;
	/** 負荷トルクと釣り合う点（TL = 0 なら null）。running が false なら回らない（ω ≤ 0） */
	load: { point: DcmotorPoint; running: boolean } | null;
	/** トルク-回転数の曲線（回転数 0 から ω₀ まで） */
	curve: DcmotorPoint[];
	transient: DcmotorTransient | null;
	/** 時間の応答を出さない理由（出すときは null） */
	transientNone: DcmotorTransientNone | null;
};

/** トルク-回転数の曲線の点の数 */
const CURVE_POINTS = 120;

export function solveDcmotor(input: DcmotorInput): DcmotorResult | null {
	const w0 = noLoadSpeed(input);
	if (!(w0 > 0) || !Number.isFinite(w0)) return null;
	const den = denominator(input);
	const noLoad = steadyAt(input, w0);
	// 無負荷の点はトルク 0（丸めの残りを消す）
	noLoad.torque = 0;
	noLoad.power = 0;
	noLoad.efficiency = input.b === 0 ? null : 0;
	const stall = steadyAt(input, 0);
	const maxPower = steadyAt(input, w0 / 2);
	let maxEff: DcmotorPoint | null = null;
	if (input.b > 0) {
		const m = maxEfficiency(input);
		maxEff = steadyAt(input, m.omega);
		maxEff.efficiency = m.efficiency;
	}
	let load: DcmotorResult['load'] = null;
	if (input.TL > 0) {
		const w = loadSpeed(input);
		const p = steadyAt(input, w);
		p.torque = input.TL;
		p.power = input.TL * w;
		p.efficiency = w > 0 && p.current > 0 ? p.power / (input.V * p.current) : null;
		load = { point: p, running: w > 0 };
	}
	const tr = transient(input);
	const curve: DcmotorPoint[] = [];
	for (let k = 0; k <= CURVE_POINTS; k++) {
		const p = steadyAt(input, w0 * k / CURVE_POINTS);
		if (k === CURVE_POINTS) {
			p.torque = 0;
			p.power = 0;
			p.efficiency = input.b === 0 ? 1 : 0;
		}
		curve.push(p);
	}
	return {
		den,
		poles: poles(input),
		tauE: input.L / input.R,
		tauM: input.J * input.R / (input.Kt * input.Kt + input.R * input.b),
		noLoad,
		stall,
		maxPower,
		maxEff,
		load,
		curve,
		transient: typeof tr === 'string' ? null : tr,
		transientNone: typeof tr === 'string' ? tr : null,
	};
}

/** rad/s を rpm に */
export function toRpm(omega: number): number {
	return omega * 60 / (2 * Math.PI);
}

//#endregion
