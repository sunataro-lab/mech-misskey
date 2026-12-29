/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[cpk lsl=… usl=…]: 工程能力指数（Mech-Misskey で追加。2026.12.0-mech.7）。
// 定義は NIST/SEMATECH e-Handbook §6.1.6。呼び方はユーザーの決定で次のとおり:
//   Cp・Cpk は群の中の σ_w = R̄/d2 で、Pp・Ppk は全体の標本標準偏差 s（n − 1 で割る）で求める。
//   Cp = (USL − LSL)/(6σ)、Cpk = min(CPU, CPL)、CPU = (USL − μ)/(3σ)、CPL = (μ − LSL)/(3σ)（μ は全体の平均）
//   片側の規格なら Cp・Pp は出さず、Cpk・Ppk はある側だけ。
// データは、2 行以上で、どの行も同じ個数（2〜10）なら群とみなす。それ以外は全部をひと続きの値として扱い、
// Cp・Cpk は出さない（Pp・Ppk だけ）。
// 規格の外の割合は正規分布の仮定で、上側 P(Z > (USL − μ)/σ)、下側 P(Z > (μ − LSL)/σ)。
// stats.ts の normalTail は裾でも相対誤差が小さいので、極端に小さい割合も相対で正しく出る。

import { CONTROL_CHART_CONSTANTS, GROUP_SIZE_MAX, GROUP_SIZE_MIN, mean, normalPdf, normalTail, range, readGroups, sampleStd } from '@/utility/stats.js';
import { QUALITY_VALUE_MAX, readArgNumber, splitQualitySource } from '@/utility/xbar.js';

/** 原文の長さの上限（文字） */
export const CPK_MAX_LENGTH = 2000;
/** 値の個数（全体）の範囲 */
export const CPK_COUNT_MIN = 2;
export const CPK_COUNT_MAX = 200;
/** 0 でない値の大きさの下限。これより小さいと、ばらつきの 2 乗が桁の下限を割って 0 になる */
export const CPK_VALUE_MIN = 1e-100;
/** 値の大きさに対してこの割合以下の σ は、丸めの誤差とみなして 0 にする */
const SIGMA_ZERO_RATIO = 1e-12;
/** 割合をこれ未満なら「未満」で出す [ppm] */
export const PPM_FLOOR = 0.001;

export type CpkSpec = { lsl: number | null; usl: number | null };

export type CpkError =
	| { code: 'invalid' | 'empty' | 'spec' | 'specOrder' }
	| { code: 'tooLong'; max: number }
	| { code: 'args'; name: string }
	| { code: 'specValue'; name: 'lsl' | 'usl' }
	| { code: 'value'; max: number }
	| { code: 'small'; min: number }
	| { code: 'count'; count: number; min: number; max: number };

export type CpkInput = { spec: CpkSpec; groups: number[][] };

export type CpkParse = { kind: 'ok'; input: CpkInput } | { kind: 'error'; error: CpkError };

/** 原文を読む。例外は投げない */
export function parseCpk(source: string): CpkParse {
	const err = (error: CpkError): CpkParse => ({ kind: 'error', error });
	const split = splitQualitySource(source, CPK_MAX_LENGTH);
	if (split == null) return err(typeof source === 'string' ? { code: 'tooLong', max: CPK_MAX_LENGTH } : { code: 'invalid' });
	const spec: CpkSpec = { lsl: null, usl: null };
	for (const [name, raw] of split.args) {
		if (name === '') return err({ code: 'invalid' });
		if (name !== 'lsl' && name !== 'usl') return err({ code: 'args', name });
		const v = readArgNumber(raw);
		if (!Number.isFinite(v) || Math.abs(v) > QUALITY_VALUE_MAX) return err({ code: 'specValue', name });
		spec[name] = v;
	}
	if (spec.lsl == null && spec.usl == null) return err({ code: 'spec' });
	if (spec.lsl != null && spec.usl != null && spec.lsl >= spec.usl) return err({ code: 'specOrder' });
	const groups = readGroups(split.body);
	if (groups == null) return err({ code: 'invalid' });
	let count = 0;
	for (const g of groups) {
		count += g.length;
		for (const v of g) {
			if (Math.abs(v) > QUALITY_VALUE_MAX) return err({ code: 'value', max: QUALITY_VALUE_MAX });
			if (v !== 0 && Math.abs(v) < CPK_VALUE_MIN) return err({ code: 'small', min: CPK_VALUE_MIN });
		}
	}
	if (count === 0) return err({ code: 'empty' });
	if (count < CPK_COUNT_MIN || count > CPK_COUNT_MAX) return err({ code: 'count', count, min: CPK_COUNT_MIN, max: CPK_COUNT_MAX });
	return { kind: 'ok', input: { spec, groups } };
}

/** 2 行以上で、どの行も同じ個数（2〜10）なら群の大きさ。そうでなければ null */
export function subgroupSize(groups: readonly number[][]): number | null {
	if (groups.length < 2) return null;
	const n = groups[0].length;
	if (n < GROUP_SIZE_MIN || n > GROUP_SIZE_MAX) return null;
	return groups.every(g => g.length === n) ? n : null;
}

export type Capability = {
	/** 両側の規格のときだけ */
	cp: number | null;
	/** USL があるときだけ */
	cpu: number | null;
	/** LSL があるときだけ */
	cpl: number | null;
	/** min(CPU, CPL)（片側ならある側） */
	cpk: number;
	/** 規格の外の割合（正規分布の仮定）[ppm]。規格の無い側は null */
	ppmUpper: number | null;
	ppmLower: number | null;
	ppmTotal: number;
};

/** μ と σ（> 0）から指数と規格の外の割合を出す */
export function capability(mu: number, sigma: number, spec: CpkSpec): Capability {
	const { lsl, usl } = spec;
	const cp = lsl != null && usl != null ? (usl - lsl) / (6 * sigma) : null;
	const cpu = usl != null ? (usl - mu) / (3 * sigma) : null;
	const cpl = lsl != null ? (mu - lsl) / (3 * sigma) : null;
	const cpk = Math.min(cpu ?? Infinity, cpl ?? Infinity);
	const ppmUpper = usl != null ? normalTail((usl - mu) / sigma) * 1e6 : null;
	const ppmLower = lsl != null ? normalTail((mu - lsl) / sigma) * 1e6 : null;
	return { cp, cpu, cpl, cpk, ppmUpper, ppmLower, ppmTotal: (ppmUpper ?? 0) + (ppmLower ?? 0) };
}

export type CpkHistogram = {
	/** 区間の端（bins + 1 個） */
	edges: number[];
	counts: number[];
	width: number;
};

export type CpkResult = {
	count: number;
	mu: number;
	/** 全体の標本標準偏差 */
	s: number;
	/** 群の大きさ（群が無ければ null） */
	n: number | null;
	/** 群の中の σ_w = R̄/d2（群が無ければ null） */
	sigmaW: number | null;
	/** Cp・Cpk（σ_w）。群が無いか σ_w = 0 なら null */
	within: Capability | null;
	/** Pp・Ppk（s）。s = 0 なら null */
	overall: Capability | null;
	/** 実際に規格の外にある個数（上・下） */
	outUpper: number;
	outLower: number;
	/** ヒストグラム（s = 0 なら null） */
	histogram: CpkHistogram | null;
};

/** 区間の数: √N を丸めて 5〜20 */
export function binCount(count: number): number {
	return Math.min(20, Math.max(5, Math.round(Math.sqrt(count))));
}

function histogram(values: readonly number[]): CpkHistogram | null {
	let lo = Infinity;
	let hi = -Infinity;
	for (const v of values) {
		if (v < lo) lo = v;
		if (v > hi) hi = v;
	}
	if (!(hi > lo)) return null;
	const bins = binCount(values.length);
	const width = (hi - lo) / bins;
	const edges = Array.from({ length: bins + 1 }, (_, i) => (i === bins ? hi : lo + width * i));
	const counts = new Array<number>(bins).fill(0);
	for (const v of values) {
		const i = Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / width)));
		counts[i]++;
	}
	return { edges, counts, width };
}

/** 工程能力を計算する（input は parseCpk が通したもの） */
export function solveCpk(input: CpkInput): CpkResult {
	const { spec, groups } = input;
	const values = groups.flat();
	const mu = mean(values);
	// 同じ値を並べても平均や引き算の丸めで s・σ_w がわずかに 0 でなくなるので、値の大きさに比べてごく小さければ 0 とみなす
	const scale = values.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
	const orZero = (sigma: number) => (sigma <= scale * SIGMA_ZERO_RATIO ? 0 : sigma);
	const s = orZero(sampleStd(values));
	const n = subgroupSize(groups);
	const sigmaW = n != null ? orZero(mean(groups.map(g => range(g))) / CONTROL_CHART_CONSTANTS[n].d2) : null;
	let outUpper = 0;
	let outLower = 0;
	for (const v of values) {
		if (spec.usl != null && v > spec.usl) outUpper++;
		if (spec.lsl != null && v < spec.lsl) outLower++;
	}
	return {
		count: values.length,
		mu,
		s,
		n,
		sigmaW,
		within: sigmaW != null && sigmaW > 0 ? capability(mu, sigmaW, spec) : null,
		overall: s > 0 ? capability(mu, s, spec) : null,
		outUpper,
		outLower,
		histogram: s > 0 ? histogram(values) : null,
	};
}

/** 割合 [ppm] の書き方: 有効数字 3 桁。PPM_FLOOR 未満は null（「未満」で出す） */
export function formatPpm(ppm: number): string | null {
	if (!(ppm >= PPM_FLOOR)) return null;
	return Number(ppm.toPrecision(3)).toString();
}

/** 正規分布の密度を度数の尺度にした曲線（ヒストグラムに重ねる） */
export function densityCurve(mu: number, s: number, count: number, width: number, x0: number, x1: number, points = 120): [number, number][] {
	const out: [number, number][] = [];
	for (let i = 0; i <= points; i++) {
		const x = x0 + (x1 - x0) * i / points;
		out.push([x, count * width * normalPdf((x - mu) / s) / s]);
	}
	return out;
}
