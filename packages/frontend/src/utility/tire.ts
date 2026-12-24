/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[tire Fz=4000 C=60 mu=0.9 Fx=0,1500,3000]: タイヤの滑り角と横力、摩擦円（Mech-Misskey で追加。2026.12.0-mech.8）
//
// Fiala のブラシモデル（V. Zhang, S. M. Thornton, J. C. Gerdes, "Tire Modeling to Enable Model Predictive Control…", AVEC'18 の形）:
//   |α| < α_sl では F = C tanα − C²|tanα|tanα/(3F_max) + C³tan³α/(27F_max²)、それより大きいと F = F_max（全部が滑る）
//   α_sl = arctan(3F_max/C)
// σ = C tanα/(3F_max) と置くと F = F_max(3σ − 3σ² + σ³) = F_max(1 − (1 − σ)³) になり、滑り始め（σ = 1）で F_max に、傾き 0 でつながる。
// 縦の力 Fx があるときは、横に使える力を F_max = √((μFz)² − Fx²) に減らす（摩擦円）。
// 滑り角の符号は、滑り角が正なら横力も正になる向き

import { splitArgs } from '@/utility/mech-args.js';
import { finiteNumber } from '@/utility/mech-expr.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const TIRE_MAX_LENGTH = 400;
/** 縦の力 Fx の数の上限 */
export const TIRE_MAX_FX = 5;

/** 引数の範囲。def が null のものは書かないと断る。小さな模型の車から大きな建設機械までを含む幅にした */
export const TIRE_RANGES = {
	/** 接地荷重 [N] */
	Fz: { def: null, min: 0.1, max: 5e5, unit: 'N' },
	/** コーナリングパワー [kN/rad] */
	C: { def: null, min: 0.001, max: 1e5, unit: 'kN/rad' },
	/** 摩擦係数 */
	mu: { def: 0.9, min: 0.01, max: 5, unit: '' },
} as const satisfies Record<string, { def: number | null; min: number; max: number; unit: string }>;

export type TireKey = keyof typeof TIRE_RANGES;

const KNOWN = Object.keys(TIRE_RANGES) as TireKey[];

export type TireInput = Record<TireKey, number> & {
	/** 縦の力 [N]（駆動が正、制動が負）。1〜5 個 */
	Fx: number[];
};

/**
 * 読めないときの理由。tooLong は長すぎる、syntax は 名前=値 の形でない語か同じ名前が 2 つ、option は知らない名前か数として読めない、
 * missing は要る名前が無い、range は範囲の外、count は Fx の数が多い、limit は Fx の大きさが μFz 以上（value に μFz）
 */
export type TireErrorCode = 'tooLong' | 'syntax' | 'option' | 'missing' | 'range' | 'count' | 'limit';

export type TireParse = { kind: 'ok'; input: TireInput } | { kind: 'error'; code: TireErrorCode; key?: string; value?: number };

/** `$[tire …]` の中身を読む。例外は投げない */
export function parseTire(src: string): TireParse {
	if (typeof src !== 'string' || src.length > TIRE_MAX_LENGTH) return { kind: 'error', code: 'tooLong' };
	const a = splitArgs(src);
	if (a == null) return { kind: 'error', code: 'tooLong' };
	if (a.rest.length > 0 || a.dup.length > 0) return { kind: 'error', code: 'syntax' };
	for (const key of a.kv.keys()) {
		if (key !== 'Fx' && !(KNOWN as string[]).includes(key)) return { kind: 'error', code: 'option', key };
	}
	const val = {} as Record<TireKey, number>;
	for (const key of KNOWN) {
		const s: { def: number | null; min: number; max: number } = TIRE_RANGES[key];
		const raw = a.kv.get(key);
		if (raw == null && s.def == null) return { kind: 'error', code: 'missing', key };
		const v = raw == null ? s.def : finiteNumber(raw);
		if (v == null) return { kind: 'error', code: 'option', key };
		if (v > s.max || v < s.min) return { kind: 'error', code: 'range', key };
		val[key] = v;
	}
	const fxs: number[] = [];
	const limit = val.mu * val.Fz;
	const items = (a.kv.get('Fx') ?? '0').split(',');
	if (items.length > TIRE_MAX_FX) return { kind: 'error', code: 'count', key: 'Fx' };
	for (const item of items) {
		const v = finiteNumber(item);
		if (v == null) return { kind: 'error', code: 'option', key: 'Fx' };
		// ちょうど限界だと横に使える力が 0 になり、滑り角の式が 0 で割る形になる
		if (Math.abs(v) >= limit) return { kind: 'error', code: 'limit', key: 'Fx', value: limit };
		// −0 を 0 に
		fxs.push(v + 0);
	}
	return { kind: 'ok', input: { ...val, Fx: fxs } };
}

/** 縦の力 fx [N] のときに横に使える力 √((μFz)² − Fx²) [N]。限界に近いときの桁落ちを避けて積の形で求める */
export function lateralLimit(input: Pick<TireInput, 'Fz' | 'mu'>, fx: number): number {
	const limit = input.mu * input.Fz;
	return Math.sqrt(Math.max(0, (limit - Math.abs(fx)) * (limit + Math.abs(fx))));
}

/** タイヤの全部が滑り始める滑り角 arctan(3F_max/C) [rad]。c はコーナリングパワー [N/rad] */
export function slideAngle(c: number, fMax: number): number {
	return Math.atan(3 * fMax / c);
}

/** 滑り角 alpha [rad]（−π/2 より大きく π/2 より小さい）のときの横力 [N]。c は [N/rad]、fMax は横に使える力 [N] */
export function fiala(alpha: number, c: number, fMax: number): number {
	const s = c * Math.abs(Math.tan(alpha)) / (3 * fMax);
	const f = s >= 1 ? fMax : fMax * s * (3 - 3 * s + s * s);
	return alpha < 0 ? -f : f;
}

/** 図に描く滑り角の上限 [rad]（ごく柔らかいタイヤでは滑り始めが 90° に近づくので、そこまでは描かない） */
const ALPHA_CAP = 60 * Math.PI / 180;
/** 1 本の曲線の区間の数 */
const CURVE_STEPS = 120;

export type TireCurve = {
	fx: number;
	/** 横に使える力（横力の最大）[N] */
	fMax: number;
	/** 滑り始めの滑り角 [rad] */
	slide: number;
	/** [滑り角 rad, 横力 N] */
	points: [number, number][];
};

export type TireResult = {
	/** 摩擦の限界 μFz [N] */
	limit: number;
	curves: TireCurve[];
	/** 図の右の端の滑り角 [rad] */
	alphaMax: number;
};

export function solveTire(input: TireInput): TireResult {
	const c = input.C * 1000;
	const heads = input.Fx.map((fx) => {
		const fMax = lateralLimit(input, fx);
		return { fx, fMax, slide: slideAngle(c, fMax) };
	});
	const alphaMax = Math.min(ALPHA_CAP, 1.4 * Math.max(...heads.map(h => h.slide)));
	const curves = heads.map((h): TireCurve => {
		const points: [number, number][] = [];
		for (let k = 0; k <= CURVE_STEPS; k++) {
			const alpha = alphaMax * k / CURVE_STEPS;
			points.push([alpha, fiala(alpha, c, h.fMax)]);
		}
		// 滑り始めが 1 区間より小さい所にあっても折れ目が残るように、滑り始めまでも等分して足す
		if (h.slide < alphaMax) {
			for (let k = 1; k <= 12; k++) points.push([h.slide * k / 12, fiala(h.slide * k / 12, c, h.fMax)]);
			points.sort((p, q) => p[0] - q[0]);
		}
		return { ...h, points };
	});
	return { limit: input.mu * input.Fz, curves, alphaMax };
}

/** 摩擦円の上半分の点 [Fx, Fy]（横力は左右で対称なので、正の側だけ） */
export function frictionArc(limit: number, steps = 90): [number, number][] {
	return Array.from({ length: steps + 1 }, (_, k): [number, number] => {
		const th = Math.PI * (1 - k / steps);
		return [limit * Math.cos(th), limit * Math.sin(th)];
	});
}
