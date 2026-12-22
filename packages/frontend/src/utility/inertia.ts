/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[inertia Jm=1e-4 JL=0.01 N=5]: 減速機を通した慣性の換算・慣性比・最適な減速比（Mech-Misskey で追加。2026.12.0-mech.7）
//
// 記号: Jm はモーター側の慣性、JL は負荷側の慣性 [kg·m²]、N は減速比（モーター回転数 / 負荷回転数）、
//   η は減速機の効率、Tm はモーターのトルク、TL は負荷側の一定のトルク [N·m]。
//
// 運動方程式（減速機と軸は剛体、減速機自身の慣性は入れない。モーターが負荷を駆動する向きの力の流れ）:
//   θm = N θL（回転の角度・角速度・角加速度は N 倍）
//   減速機の入力のトルクを Tg とすると、出力のトルクは η N Tg（出力のトルク = 入力のトルク × 減速比 × 効率）
//   モーター側: Jm αm = Tm − Tg
//   負荷側:     JL αL = η N Tg − TL
//   負荷側から Tg = (JL αL + TL) / (η N)。これをモーター側に入れ、αm = N αL を使うと
//     Jm N αL = Tm − (JL αL + TL) / (η N)
//   両辺に η N を掛けて αL についてまとめると
//     αL = (η N Tm − TL) / (JL + η N² Jm)
//   モーター軸で見ると (Jm + JL / (η N²)) αm = Tm − TL / (η N) なので、
//   加速のときモーターから見た負荷の慣性は JL / (η N²)、負荷のトルクは TL / (η N)。
//   効率で割る形は Kollmorgen の Application Sizing Guide（反映した慣性 = J / (減速比² × η)、
//   効率の項は加速の計算に使うと注記）と同じ。減速のとき（負荷がモーターを回す向き）は η の掛かり方が変わるので扱わない。
//   慣性比は η を入れずに JL / (N² Jm) とする。
//
// 最適な減速比:
//   負荷が慣性だけ（TL = 0）で η = 1 のとき、αL = N Tm / (JL + N² Jm) を最大にするのは
//   N* = √(JL / Jm)（Paderborn 大学 LEA "Design of Drives" の式 (12)）。このとき JL / N*² = Jm（慣性比 1）。
//   一般の η・TL では dαL/dN = 0 から
//     η Tm (JL + η N² Jm) − (η N Tm − TL) · 2 η N Jm = 0
//     ⇔ η Jm Tm N² − 2 Jm TL N − JL Tm = 0
//   正の解は a = TL / (η Tm)、b = JL / (η Jm) として N_opt = a + √(a² + b)。
//   TL = 0 なら N_opt = √(JL / (η Jm))（η = 1 で N* に一致）。N_opt ≥ 2a なので、N_opt では必ず η N Tm > TL（加速する）。
//   N → 0 で αL → −TL / JL、N → ∞ で αL → 0 なので、正の解は 1 つで、そこが最大。

import { finiteNumber } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const INERTIA_MAX_LENGTH = 400;

type Range = { min: number; max: number; def?: number; positive?: boolean };

/**
 * 引数の範囲（両端を含む）。positive のものは 0 以下を「0 より大きく」の理由で断る。
 * 下の端は、N*・N_opt・図の範囲があふれないための値（Jm・JL ≥ 1e-12、η ≥ 0.01、Tm ≥ 1e-9 なら
 * a = TL / (η Tm) ≤ 1e20、b = JL / (η Jm) ≤ 1e23 で収まる）。
 * def の無いもののうち Jm・JL・N は必ず書く。Tm は書かなくてよい
 */
export const INERTIA_RANGES = {
	/** モーター側の慣性 [kg·m²] */
	Jm: { min: 1e-12, max: 1e6, positive: true },
	/** 負荷側の慣性 [kg·m²] */
	JL: { min: 1e-12, max: 1e9, positive: true },
	/** 減速比（モーター回転数 / 負荷回転数） */
	N: { min: 1e-3, max: 1e6, positive: true },
	/** 減速機の効率 */
	eff: { min: 0.01, max: 1, def: 1, positive: true },
	/** モーターのトルク [N·m] */
	Tm: { min: 1e-9, max: 1e9, positive: true },
	/** 負荷側の一定のトルク [N·m] */
	TL: { min: 0, max: 1e9, def: 0 },
} as const satisfies Record<string, Range>;

export type InertiaKey = keyof typeof INERTIA_RANGES;

/** 必ず書く引数 */
export const INERTIA_REQUIRED = ['Jm', 'JL', 'N'] as const;

export type InertiaErrorCode =
	| 'tooLong' // 長すぎる
	| 'syntax' // 名前=値 の形でない語がある・同じ名前が 2 つ
	| 'option' // 知らない名前・数として読めない（detail に名前）
	| 'missing' // 必ず書く引数が無い（detail に名前）
	| 'positive' // 0 以下（detail に名前）
	| 'range' // 範囲の外（detail に名前）
	| 'tlNeedsTm'; // TL だけ書いて Tm が無い

export class InertiaError extends Error {
	constructor(public code: InertiaErrorCode, public detail = '') {
		super(`inertia: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

export type InertiaInput = {
	Jm: number;
	JL: number;
	N: number;
	eff: number;
	/** 書かなければ null（角加速度は出さない） */
	Tm: number | null;
	TL: number;
};

const KNOWN = Object.keys(INERTIA_RANGES) as InertiaKey[];

/** `$[inertia …]` の中身を読む。読めなければ InertiaError */
export function parseInertia(src: string): InertiaInput {
	if (src.length > INERTIA_MAX_LENGTH) throw new InertiaError('tooLong');
	const a = splitArgs(src);
	if (a == null) throw new InertiaError('tooLong');
	if (a.rest.length > 0 || a.dup.length > 0) throw new InertiaError('syntax');
	for (const key of a.kv.keys()) {
		if (!(KNOWN as string[]).includes(key)) throw new InertiaError('option', key);
	}
	const val: Partial<Record<InertiaKey, number | null>> = {};
	for (const key of KNOWN) {
		const s: Range = INERTIA_RANGES[key];
		const raw = a.kv.get(key);
		if (raw == null) {
			if ((INERTIA_REQUIRED as readonly string[]).includes(key)) throw new InertiaError('missing', key);
			val[key] = s.def ?? null;
			continue;
		}
		const v = finiteNumber(raw);
		if (v == null) throw new InertiaError('option', key);
		if (s.positive === true && v <= 0) throw new InertiaError('positive', key);
		if (v > s.max || v < s.min) throw new InertiaError('range', key);
		val[key] = v;
	}
	if (val.Tm == null && a.kv.has('TL')) throw new InertiaError('tlNeedsTm');
	return {
		Jm: val.Jm as number,
		JL: val.JL as number,
		N: val.N as number,
		eff: val.eff as number,
		Tm: val.Tm ?? null,
		TL: val.TL as number,
	};
}

/** 負荷側の角加速度 αL(N) = (η N Tm − TL) / (JL + η N² Jm) [rad/s²] */
export function loadAccel(inp: { Jm: number; JL: number; eff: number; Tm: number; TL: number }, n: number): number {
	return (inp.eff * n * inp.Tm - inp.TL) / (inp.JL + inp.eff * n * n * inp.Jm);
}

/** 負荷が慣性だけ・η = 1 のときの最適な減速比 N* = √(JL / Jm)（慣性比が 1 になる減速比） */
export function matchedRatio(Jm: number, JL: number): number {
	return Math.sqrt(JL / Jm);
}

/** αL(N) を最大にする減速比 N_opt = a + √(a² + b)（a = TL / (η Tm)、b = JL / (η Jm)） */
export function optimalRatio(inp: { Jm: number; JL: number; eff: number; Tm: number; TL: number }): number {
	const a = inp.TL / (inp.eff * inp.Tm);
	const b = inp.JL / (inp.eff * inp.Jm);
	return a + Math.sqrt(a * a + b);
}

export type InertiaAccel = {
	/** 今の N での負荷側の角加速度 [rad/s²]（0 以下なら加速しない） */
	alphaL: number;
	/** 今の N でのモーター側の角加速度 N αL [rad/s²] */
	alphaM: number;
	/** η N Tm > TL か */
	accelerates: boolean;
	/** η N Tm [N·m]（加速しないときの説明に使う） */
	drive: number;
	/** 負荷のトルクのモーター軸換算 TL / (η N) [N·m] */
	tlReflected: number;
	/** αL を最大にする減速比 */
	nOpt: number;
	/** そのときの αL [rad/s²] */
	alphaOpt: number;
};

export type InertiaResult = {
	/** 負荷の慣性のモーター軸換算 JL / N² [kg·m²] */
	reflected: number;
	/** 加速のときモーターから見た負荷の慣性 JL / (η N²) [kg·m²] */
	reflectedAcc: number;
	/** 合わせた慣性 Jm + JL / (η N²) [kg·m²] */
	jeq: number;
	/** 慣性比 JL / (N² Jm) */
	ratio: number;
	/** N* = √(JL / Jm) */
	nStar: number;
	/** Tm を書いたときだけ */
	accel: InertiaAccel | null;
};

export function solveInertia(inp: InertiaInput): InertiaResult {
	const { Jm, JL, N, eff } = inp;
	const reflected = JL / (N * N);
	const reflectedAcc = reflected / eff;
	const result: InertiaResult = {
		reflected,
		reflectedAcc,
		jeq: Jm + reflectedAcc,
		ratio: reflected / Jm,
		nStar: matchedRatio(Jm, JL),
		accel: null,
	};
	if (inp.Tm != null) {
		const p = { Jm, JL, eff, Tm: inp.Tm, TL: inp.TL };
		const alphaL = loadAccel(p, N);
		const drive = eff * N * inp.Tm;
		const nOpt = optimalRatio(p);
		result.accel = {
			alphaL,
			alphaM: N * alphaL,
			accelerates: drive > inp.TL,
			drive,
			tlReflected: inp.TL / (eff * N),
			nOpt,
			alphaOpt: loadAccel(p, nOpt),
		};
	}
	return result;
}

/** 図の点の数 */
export const INERTIA_PLOT_POINTS = 240;
/** 横軸の範囲の桁数の上限 */
const MAX_DECADES = 8;

export type InertiaCurve = {
	/** 横軸の範囲（log10 N） */
	xRange: [number, number];
	/** [log10 N, 値] の並び。Tm があれば αL [rad/s²]、無ければ log10（慣性比） */
	points: [number, number][];
	kind: 'accel' | 'ratio';
};

/**
 * 図の曲線。横軸は対数で、N*・今の N・N_opt を含み、両側に 1 桁ずつ余裕を取る（最小で N* の 10 分の 1 から 10 倍まで）。
 * 広がりすぎるときは今の N を中心に MAX_DECADES 桁にする
 */
export function inertiaCurve(inp: InertiaInput, r: InertiaResult): InertiaCurve {
	const logs = [Math.log10(r.nStar), Math.log10(inp.N)];
	if (r.accel != null) logs.push(Math.log10(r.accel.nOpt));
	let lo = Math.min(...logs) - 1;
	let hi = Math.max(...logs) + 1;
	if (hi - lo > MAX_DECADES) {
		const c = Math.log10(inp.N);
		lo = c - MAX_DECADES / 2;
		hi = c + MAX_DECADES / 2;
	}
	const points: [number, number][] = [];
	for (let i = 0; i <= INERTIA_PLOT_POINTS; i++) {
		const x = lo + (hi - lo) * i / INERTIA_PLOT_POINTS;
		const n = 10 ** x;
		if (r.accel != null && inp.Tm != null) {
			points.push([x, loadAccel({ Jm: inp.Jm, JL: inp.JL, eff: inp.eff, Tm: inp.Tm, TL: inp.TL }, n)]);
		} else {
			points.push([x, Math.log10(inp.JL / (n * n * inp.Jm))]);
		}
	}
	return { xRange: [lo, hi], points, kind: r.accel != null ? 'accel' : 'ratio' };
}
