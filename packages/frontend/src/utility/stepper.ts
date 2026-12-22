/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[stepper steps=200 micro=16 pps=3200]: ステッピングモーターのステップ角・分解能・回転数と、励磁の順番（Mech-Misskey で追加。mech.14）。
//
// 式（角度は度。出典: Oriental Motor の技術資料のステップ角・マイクロステップの定義）
//   ステップ角               θ  = 360° / steps
//   マイクロステップの分解能 θμ = θ / micro（ハーフステップは micro = 2 と同じ角度）
//   出力軸の分解能           θo = θμ / gear
//   モーター軸の回転数       n  = pps · θμ / 360 · 60 = pps · θμ / 6 [rpm]（1 秒に pps 回 θμ 進む）
//   出力軸の回転数           no = n / gear
//   送りの速さ（ボールねじのリード L [mm]） v = no / 60 · L [mm/s]、no · L [mm/min]
//   1 パルスあたりの送り     L · θo / 360 [mm]
// 加速のトルク（剛体の回転の運動方程式。減速比 i の歯車の先の慣性は 1/i² 倍でモーター軸に換算する）
//   J_eq = J + JL / gear²
//   α = ω / t_acc（ω = 2π n / 60。止まった状態から目標の回転数まで acc [ms] で一様に加速するとき）
//   T = J_eq · α
//   摩擦・負荷のトルク・自起動の周波数・脱調は入れない。トルク特性の曲線（プルイン・プルアウト）は機種ごとの実測なので描かない
//
// 励磁の順番は 2 相（A・B）のモーターとして描く。電気角 φ と電流（定格を 1 とする）は
//   フル（2 相励磁）  φ = 45° + 90°·k、A = sgn cos φ、B = sgn sin φ（どちらも ±1）
//   ハーフ（1-2 相励磁）φ = 45°·k、A・B は cos φ・sin φ の符号（0 か ±1。定電流で補正しない）
//   マイクロ（正弦）   φ = 90°·k / micro、A = cos φ、B = sin φ
// k はパルスの番号。1 パルスで電気角が 90°/div 進み、ロータは θμ 回る（電気角 360° で 4 ステップ分）。
// steps が 4 の倍数なので、steps·div パルスで電気角も 360° の整数倍になり、励磁の状態が初めに戻る

import { finiteNumber } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const STEPPER_MAX_LENGTH = 400;

type Range = { min: number; max: number; open?: boolean };

/** 数の引数の範囲（open なら min ちょうどは許さない） */
export const STEPPER_RANGES = {
	/** 1 回転のステップ数（4 の倍数の整数） */
	steps: { min: 4, max: 1000 },
	/** マイクロステップの分割数（整数） */
	micro: { min: 1, max: 256 },
	/** パルスの速さ [pulse/s] */
	pps: { min: 0, max: 1e6 },
	/** 減速比（モーター軸の回転数 / 出力軸の回転数） */
	gear: { min: 0.01, max: 1000 },
	/** ボールねじのリード [mm] */
	lead: { min: 0.01, max: 1000 },
	/** ロータの慣性 [kg·m²] */
	J: { min: 0, max: 10, open: true },
	/** 負荷の慣性（出力軸の側）[kg·m²] */
	JL: { min: 0, max: 1000 },
	/** 加速の時間 [ms] */
	acc: { min: 0.1, max: 1e6 },
} as const satisfies Record<string, Range>;

export type StepperKey = keyof typeof STEPPER_RANGES;

export const STEPPER_MODES = ['full', 'half', 'micro'] as const;
export type StepperMode = typeof STEPPER_MODES[number];

export type StepperErrorCode =
	| 'tooLong' // 長すぎる
	| 'syntax' // 名前=値 の形でない語がある・同じ名前が 2 つ
	| 'option' // 知らない名前・数として読めない（detail に名前）
	| 'range' // 範囲の外（detail に名前）
	| 'steps' // steps が 4 の倍数の整数でない
	| 'micro' // micro が整数でない
	| 'mode' // mode が full・half・micro のどれでもない
	| 'modeMicro' // mode と micro が食い違う
	| 'needJ' // JL か acc があるのに J が無い
	| 'needPps'; // acc があるのに pps が無い

export class StepperError extends Error {
	constructor(public code: StepperErrorCode, public detail = '') {
		super(`stepper: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

/** 読んだ引数 */
export type StepperInput = {
	steps: number;
	mode: StepperMode;
	/** 1 ステップの分割数（フル 1、ハーフ 2、マイクロ micro） */
	div: number;
	pps: number | null;
	gear: number;
	lead: number | null;
	J: number | null;
	JL: number;
	/** 加速の時間 [ms] */
	acc: number | null;
};

const KNOWN = [...Object.keys(STEPPER_RANGES), 'mode'];

function readNum(kv: Map<string, string>, key: StepperKey): number | null {
	const raw = kv.get(key);
	if (raw == null) return null;
	const v = finiteNumber(raw);
	if (v == null) throw new StepperError('option', key);
	const r: Range = STEPPER_RANGES[key];
	if (v > r.max || v < r.min || (r.open === true && v === r.min)) throw new StepperError('range', key);
	return v;
}

/** `$[stepper …]` の中身を読む。読めなければ StepperError */
export function parseStepper(src: string): StepperInput {
	if (src.length > STEPPER_MAX_LENGTH) throw new StepperError('tooLong');
	const a = splitArgs(src);
	if (a == null) throw new StepperError('tooLong');
	if (a.rest.length > 0 || a.dup.length > 0) throw new StepperError('syntax');
	for (const key of a.kv.keys()) {
		if (!KNOWN.includes(key)) throw new StepperError('option', key);
	}

	const steps = readNum(a.kv, 'steps') ?? 200;
	if (!Number.isInteger(steps) || steps % 4 !== 0) throw new StepperError('steps');
	const micro = readNum(a.kv, 'micro');
	if (micro != null && !Number.isInteger(micro)) throw new StepperError('micro');

	const modeRaw = a.kv.get('mode');
	if (modeRaw != null && !(STEPPER_MODES as readonly string[]).includes(modeRaw)) throw new StepperError('mode');
	// mode を書かないときは micro で決める（無いか 1 ならフル、2 以上ならマイクロ）。
	// mode を書いたときは micro と合わなければはねる（full は 1、half は 2、micro は 2 以上）
	let mode: StepperMode;
	let div: number;
	switch (modeRaw as StepperMode | undefined) {
		case undefined:
			mode = micro == null || micro === 1 ? 'full' : 'micro';
			div = micro ?? 1;
			break;
		case 'full':
			if (micro != null && micro !== 1) throw new StepperError('modeMicro');
			mode = 'full';
			div = 1;
			break;
		case 'half':
			if (micro != null && micro !== 2) throw new StepperError('modeMicro');
			mode = 'half';
			div = 2;
			break;
		case 'micro':
			if (micro == null || micro < 2) throw new StepperError('modeMicro');
			mode = 'micro';
			div = micro;
			break;
	}

	const pps = readNum(a.kv, 'pps');
	const gear = readNum(a.kv, 'gear') ?? 1;
	const lead = readNum(a.kv, 'lead');
	const J = readNum(a.kv, 'J');
	const JLraw = readNum(a.kv, 'JL');
	const acc = readNum(a.kv, 'acc');
	if (J == null && (JLraw != null || acc != null)) throw new StepperError('needJ');
	if (acc != null && pps == null) throw new StepperError('needPps');
	return { steps, mode, div, pps, gear, lead, J, JL: JLraw ?? 0, acc };
}

// ---- 計算 ----

/** ステップ角 [°] */
export function stepAngle(steps: number): number {
	return 360 / steps;
}

/** パルスの速さ [pulse/s] と 1 パルスの角度 [°] からの回転数 [rpm] */
export function rpmFromPps(pps: number, pulseAngle: number): number {
	return pps * pulseAngle / 6;
}

/** 回転数 [rpm] と 1 パルスの角度 [°] からのパルスの速さ [pulse/s] */
export function ppsFromRpm(rpm: number, pulseAngle: number): number {
	return 6 * rpm / pulseAngle;
}

/** rpm → rad/s */
export function rpmToRadps(rpm: number): number {
	return 2 * Math.PI * rpm / 60;
}

/** モーター軸に換算した慣性 [kg·m²] */
export function equivalentInertia(J: number, JL: number, gear: number): number {
	return J + JL / (gear * gear);
}

export type StepperResult = {
	/** ステップ角 [°] */
	stepAngle: number;
	/** 1 パルスの角度（モーター軸）[°] */
	pulseAngle: number;
	/** 1 パルスの角度（出力軸）[°] */
	outAngle: number;
	/** モーター軸 1 回転のパルス数 */
	pulsesPerRev: number;
	/** 出力軸 1 回転のパルス数 */
	pulsesPerOutRev: number;
	/** モーター軸の回転数（pps が無ければ null） */
	rpm: number | null;
	radps: number | null;
	outRpm: number | null;
	outRadps: number | null;
	/** 送り（lead が無ければ null）。速さは pps が無ければ null */
	feed: { umPerPulse: number; mmps: number | null; mmpmin: number | null } | null;
	/** 慣性と加速（J が無ければ null）。加速は acc が無ければ null */
	inertia: {
		Jeq: number;
		/** 負荷の慣性（モーター軸に換算）/ ロータの慣性 */
		ratio: number;
		accel: { alpha: number; torque: number } | null;
	} | null;
};

export function solveStepper(input: StepperInput): StepperResult {
	const sa = stepAngle(input.steps);
	const pulseAngle = sa / input.div;
	const outAngle = pulseAngle / input.gear;
	const pulsesPerRev = input.steps * input.div;
	const rpm = input.pps == null ? null : rpmFromPps(input.pps, pulseAngle);
	const outRpm = rpm == null ? null : rpm / input.gear;
	const feed = input.lead == null ? null : {
		umPerPulse: input.lead * outAngle / 360 * 1000,
		mmps: outRpm == null ? null : outRpm / 60 * input.lead,
		mmpmin: outRpm == null ? null : outRpm * input.lead,
	};
	let inertia: StepperResult['inertia'] = null;
	if (input.J != null) {
		const Jeq = equivalentInertia(input.J, input.JL, input.gear);
		const accel = input.acc != null && rpm != null
			? (() => {
				const alpha = rpmToRadps(rpm) / (input.acc / 1000);
				return { alpha, torque: Jeq * alpha };
			})()
			: null;
		inertia = { Jeq, ratio: input.JL / (input.gear * input.gear) / input.J, accel };
	}
	return {
		stepAngle: sa,
		pulseAngle,
		outAngle,
		pulsesPerRev,
		pulsesPerOutRev: pulsesPerRev * input.gear,
		rpm,
		radps: rpm == null ? null : rpmToRadps(rpm),
		outRpm,
		outRadps: outRpm == null ? null : rpmToRadps(outRpm),
		feed,
		inertia,
	};
}

// ---- 励磁の順番 ----

export type Excitation = {
	/** A 相・B 相の電流（定格を 1 とする。向きは符号） */
	a: number;
	b: number;
	/** 電気角（A と B の電流の合成の向き）[°]。0 以上 360 未満 */
	phase: number;
};

/** 0 に近い値を 0 に、−0 を 0 にする（cos 90° が 6e-17 になるのを消す） */
function clean(v: number): number {
	return Math.abs(v) < 1e-12 ? 0 : v + 0;
}

/** 整数の k を 0 以上 n 未満に畳む */
function modInt(k: number, n: number): number {
	return ((k % n) + n) % n;
}

/** k 番目のパルスのあとの励磁の状態（k は整数。負でもよい） */
export function excitation(mode: StepperMode, div: number, k: number): Excitation {
	switch (mode) {
		case 'full': {
			// 2 相励磁: A+B+ → A−B+ → A−B− → A+B−
			const m = modInt(k, 4);
			const a = m === 0 || m === 3 ? 1 : -1;
			const b = m === 0 || m === 1 ? 1 : -1;
			return { a, b, phase: 45 + 90 * m };
		}
		case 'half': {
			// 1-2 相励磁: A → AB → B → Ā B → Ā → Ā B̄ → B̄ → A B̄
			const m = modInt(k, 8);
			const A = [1, 1, 0, -1, -1, -1, 0, 1];
			const B = [0, 1, 1, 1, 0, -1, -1, -1];
			return { a: A[m], b: B[m], phase: 45 * m };
		}
		case 'micro': {
			// 正弦の段（1 周 4·div 段）。度のまま畳んでから rad に直す
			const m = modInt(k, 4 * div);
			const phase = 90 * m / div;
			const rad = phase * Math.PI / 180;
			return { a: clean(Math.cos(rad)), b: clean(Math.sin(rad)), phase };
		}
	}
}

/** k 番目のパルスのあとのロータの角度（初めからの回転。モーター軸）[°] */
export function rotorAngle(input: Pick<StepperInput, 'steps' | 'div'>, k: number): number {
	return k * 360 / (input.steps * input.div);
}

/** 励磁の 1 周（電気角 360°）のパルス数 */
export function electricalCycle(div: number): number {
	return 4 * div;
}
