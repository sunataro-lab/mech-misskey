/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[xbar …]: X̄-R 管理図（Mech-Misskey で追加。2026.12.0-mech.7）。
// 原文の 1 行が 1 つの群（値は , か空白で区切る）。群の大きさ n は全部同じで 2〜10、群の数 k は 2〜25。
// 計算（NIST/SEMATECH e-Handbook §6.3.2.1）:
//   各群の平均 X̄ᵢ と範囲 Rᵢ、総平均 X̄̄ = ΣX̄ᵢ/k、範囲の平均 R̄ = ΣRᵢ/k
//   X̄ 管理図: CL = X̄̄、UCL = X̄̄ + A2 R̄、LCL = X̄̄ − A2 R̄
//   R 管理図: CL = R̄、UCL = D4 R̄、LCL = D3 R̄
//   σ の推定: R̄/d2
// 判定は管理限界の外の点だけ（連の規則などは入れない）。限界の上ちょうどの点は外にしない。
// 係数と群の読み方は stats.ts（CONTROL_CHART_CONSTANTS・readGroups）。

import { CONTROL_CHART_CONSTANTS, GROUP_SIZE_MAX, GROUP_SIZE_MIN, mean, range, readGroups } from '@/utility/stats.js';

/** 原文の長さの上限（文字） */
export const XBAR_MAX_LENGTH = 2000;
/** 群の数の範囲 */
export const XBAR_GROUPS_MIN = 2;
export const XBAR_GROUPS_MAX = 25;
/** 値の大きさの上限（これを超える値は断る。和があふれないように） */
export const QUALITY_VALUE_MAX = 1e12;

// ---- 品質工学の MFM（xbar・cpk）の原文の分け方 ----

/** 最初の空でない行が `名前=値` だけなら引数の行（gcode.ts の argsLine と同じ形） */
function argsLine(line: string): Map<string, string> | null {
	const tokens = line.trim().split(/\s+/).filter(x => x !== '');
	if (tokens.length === 0) return null;
	const kv = new Map<string, string>();
	for (const t of tokens) {
		const m = /^([A-Za-z][A-Za-z0-9_]*)=(\S*)$/.exec(t);
		if (m == null) return null;
		const name = m[1].toLowerCase();
		// 同じ名前が 2 回あれば読めない
		if (kv.has(name)) return new Map([['', '']]);
		kv.set(name, m[2]);
	}
	return kv;
}

/**
 * 原文を引数の行とデータに分ける。長すぎれば null。
 * args の中に名前 '' があれば同じ引数が 2 回書かれている（呼び出し側で読めない扱いにする）
 */
export function splitQualitySource(src: string, maxLength: number): { args: Map<string, string>; body: string } | null {
	if (typeof src !== 'string' || src.length > maxLength) return null;
	const lines = src.split(/\r\n|\r|\n/);
	const first = lines.findIndex(l => l.trim() !== '');
	if (first < 0) return { args: new Map(), body: '' };
	const kv = argsLine(lines[first]);
	if (kv == null) return { args: new Map(), body: lines.join('\n') };
	lines[first] = '';
	return { args: kv, body: lines.join('\n') };
}

/** 引数の値の数（符号・小数・指数を許す）。読めなければ NaN */
export function readArgNumber(raw: string): number {
	if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(raw)) return NaN;
	return Number(raw);
}

// ---- $[xbar …] ----

export type XbarError =
	| { code: 'invalid' | 'empty' }
	| { code: 'tooLong'; max: number }
	| { code: 'args'; name: string }
	| { code: 'value'; max: number }
	| { code: 'groups'; count: number; min: number; max: number }
	| { code: 'size'; size: number; min: number; max: number }
	| { code: 'uneven'; group: number; count: number; expected: number };

export type XbarLimits = { cl: number; ucl: number; lcl: number };

export type XbarResult = {
	/** 群の大きさ */
	n: number;
	/** 群の数 */
	k: number;
	/** 各群の平均と範囲 */
	means: number[];
	ranges: number[];
	grandMean: number;
	rBar: number;
	/** σ の推定 R̄/d2 */
	sigma: number;
	xbar: XbarLimits;
	r: XbarLimits;
	/** 管理限界の外の群の番号（0 から） */
	xOut: number[];
	rOut: number[];
	constants: { A2: number; D3: number; D4: number; d2: number };
	/** R̄ = 0（どの群の値も全部同じ）。限界が CL と重なる */
	zeroRange: boolean;
};

export type XbarParse = { kind: 'ok'; groups: number[][] } | { kind: 'error'; error: XbarError };

/** 原文を読む（上限・引数・群の形）。例外は投げない */
export function parseXbar(source: string): XbarParse {
	const err = (error: XbarError): XbarParse => ({ kind: 'error', error });
	const split = splitQualitySource(source, XBAR_MAX_LENGTH);
	if (split == null) return err(typeof source === 'string' ? { code: 'tooLong', max: XBAR_MAX_LENGTH } : { code: 'invalid' });
	for (const name of split.args.keys()) {
		if (name === '') return err({ code: 'invalid' });
		return err({ code: 'args', name });
	}
	const groups = readGroups(split.body);
	if (groups == null) return err({ code: 'invalid' });
	if (groups.length === 0) return err({ code: 'empty' });
	for (const g of groups) {
		for (const v of g) {
			if (Math.abs(v) > QUALITY_VALUE_MAX) return err({ code: 'value', max: QUALITY_VALUE_MAX });
		}
	}
	const n = groups[0].length;
	for (let i = 1; i < groups.length; i++) {
		if (groups[i].length !== n) return err({ code: 'uneven', group: i + 1, count: groups[i].length, expected: n });
	}
	if (n < GROUP_SIZE_MIN || n > GROUP_SIZE_MAX) return err({ code: 'size', size: n, min: GROUP_SIZE_MIN, max: GROUP_SIZE_MAX });
	if (groups.length < XBAR_GROUPS_MIN || groups.length > XBAR_GROUPS_MAX) {
		return err({ code: 'groups', count: groups.length, min: XBAR_GROUPS_MIN, max: XBAR_GROUPS_MAX });
	}
	return { kind: 'ok', groups };
}

/**
 * 限界の外かどうかの幅。値の大きさの丸め（平均の計算で数 ulp ずれる）を外と見ないため。
 * R̄ = 0 で群どうしの値が違うとき（限界が CL に重なる）は、ずれた群を外とする
 */
function outsideTolerance(groups: readonly number[][]): number {
	let scale = 0;
	for (const g of groups) {
		for (const v of g) scale = Math.max(scale, Math.abs(v));
	}
	return scale * 1e-12;
}

function outside(values: readonly number[], lim: XbarLimits, tol: number): number[] {
	const out: number[] = [];
	values.forEach((v, i) => {
		if (v > lim.ucl + tol || v < lim.lcl - tol) out.push(i);
	});
	return out;
}

/** X̄-R 管理図を計算する（groups は parseXbar が通したもの） */
export function solveXbar(groups: readonly number[][]): XbarResult {
	const n = groups[0].length;
	const k = groups.length;
	const c = CONTROL_CHART_CONSTANTS[n];
	const means = groups.map(g => mean(g));
	const ranges = groups.map(g => range(g));
	const grandMean = mean(means);
	const rBar = mean(ranges);
	const xbar: XbarLimits = { cl: grandMean, ucl: grandMean + c.A2 * rBar, lcl: grandMean - c.A2 * rBar };
	const r: XbarLimits = { cl: rBar, ucl: c.D4 * rBar, lcl: c.D3 * rBar };
	const tol = outsideTolerance(groups);
	return {
		n,
		k,
		means,
		ranges,
		grandMean,
		rBar,
		sigma: rBar / c.d2,
		xbar,
		r,
		xOut: outside(means, xbar, tol),
		rOut: outside(ranges, r, tol),
		constants: { ...c },
		zeroRange: rBar === 0,
	};
}
