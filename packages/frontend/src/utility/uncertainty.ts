/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[uncertainty R=V/I V=12.0±0.05 I=2.00±0.01]: 測定の不確かさの合成（Mech-Misskey で追加。mech.5）。
// GUM の伝ぱ則（入力どうしは相関なし）。感度係数は数値の中心差分で出す: u_c² = Σ (∂f/∂x_i · u_i)²

import { ExprError, compileExpr, exprVariables, finiteNumber, parseExpr, restoreAsterisks } from '@/utility/mech-expr.js';

export const UNCERTAINTY_MAX_INPUTS = 8;

export type UncertaintyParams = {
	output: string;
	expr: string;
	inputs: { name: string; value: number; u: number }[];
	/** 包含係数 */
	k: number;
};

export type UncertaintyResult = {
	value: number;
	uc: number;
	/** 相対の合成標準不確かさ（値が 0 なら null） */
	relative: number | null;
	expanded: number;
	contributions: { name: string; value: number; u: number; sensitivity: number; part: number; share: number }[];
};

/** 1 語ずつ読む。名前=値±不確かさ が入力、それ以外の 名前=式 が出力（1 つだけ）、k= は包含係数 */
export function parseUncertainty(src: string): UncertaintyParams | null {
	const words = restoreAsterisks(src).trim().split(/\s+/).filter(w => w !== '');
	let output: { name: string; expr: string } | null = null;
	const inputs: UncertaintyParams['inputs'] = [];
	let k = 2;
	for (const word of words) {
		const m = /^([A-Za-z][A-Za-z0-9_]*)=(.+)$/.exec(word);
		if (m == null) return null;
		const [, name, rhs] = m;
		const pm = /^([^±]+?)(?:±|\+-|\+\/-)([^±]+)$/.exec(rhs);
		if (pm != null) {
			const value = finiteNumber(pm[1]);
			const u = finiteNumber(pm[2]);
			if (value == null || u == null || u < 0 || Math.abs(value) > 1e15 || u > 1e15) return null;
			if (inputs.some(i => i.name === name)) return null;
			inputs.push({ name, value, u });
			if (inputs.length > UNCERTAINTY_MAX_INPUTS) return null;
			continue;
		}
		if (name === 'k') {
			const kv = finiteNumber(rhs);
			if (kv == null || !(kv > 0) || kv > 10) return null;
			k = kv;
			continue;
		}
		if (output != null) return null;
		output = { name, expr: rhs };
	}
	if (output == null || inputs.length === 0) return null;
	return { output: output.name, expr: output.expr, inputs, k };
}

/** 合成できない入力（edge: 値が式の使える範囲の端にあり、中心差分が範囲の外に出る） */
export class UncertaintyError extends Error {
	constructor(public code: 'edge') {
		super(`uncertainty: ${code}`);
	}
}

export function combineUncertainty(p: UncertaintyParams): UncertaintyResult {
	const names = p.inputs.map(i => i.name);
	const root = parseExpr(p.expr, names);
	for (const v of exprVariables(root)) if (!names.includes(v)) throw new ExprError('unknown');
	const f = compileExpr(root);
	const env: Record<string, number> = Object.fromEntries(p.inputs.map(i => [i.name, i.value]));
	const value = f(env);
	if (!Number.isFinite(value)) throw new ExprError('syntax');
	const parts = p.inputs.map((inp) => {
		// ステップは不確かさの 1/1000（不確かさが 0 なら値の 1e-6）
		const h = inp.u > 0 ? inp.u * 1e-3 : Math.max(Math.abs(inp.value) * 1e-6, 1e-12);
		const plus = f({ ...env, [inp.name]: inp.value + h });
		const minus = f({ ...env, [inp.name]: inp.value - h });
		// 片側でも式の使える範囲の外に出るなら、値が範囲の端（sqrt(0) など）にあり、感度が無限大になりうるので 1 次の近似は使えない
		if (!Number.isFinite(plus) || !Number.isFinite(minus)) throw new UncertaintyError('edge');
		const sensitivity = (plus - minus) / (2 * h);
		if (!Number.isFinite(sensitivity)) throw new UncertaintyError('edge');
		return { name: inp.name, value: inp.value, u: inp.u, sensitivity, part: Math.abs(sensitivity * inp.u) };
	});
	const uc = Math.sqrt(parts.reduce((s, c) => s + c.part ** 2, 0));
	return {
		value,
		uc,
		relative: value === 0 ? null : uc / Math.abs(value),
		expanded: p.k * uc,
		contributions: parts.map(c => ({ ...c, share: uc === 0 ? 0 : c.part ** 2 / uc ** 2 })),
	};
}
