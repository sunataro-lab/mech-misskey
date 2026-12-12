/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.6 の MFM の引数を読む小物（Mech-Misskey で追加）。
// 知らない名前・範囲の外の値・長すぎる原文は読めないとして null を返す（部品はエラーと原文を出す）

import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';

/** 原文の長さの上限（文字） */
export const ARGS_MAX_LENGTH = 400;

export type NumSpec = {
	def: number;
	min: number;
	max: number;
	/** true なら min ちょうどは許さない（正の値など） */
	open?: boolean;
};

/** 数の引数をまとめて読む。spec に無い名前は、words に挙げたもの（文字の引数）でなければ null */
export function readNumbers<K extends string>(kv: Map<string, string>, spec: Record<K, NumSpec>, words: readonly string[] = []): Record<K, number> | null {
	const out = {} as Record<K, number>;
	for (const key of kv.keys()) {
		if (!Object.hasOwn(spec, key) && !words.includes(key)) return null;
	}
	for (const key of Object.keys(spec) as K[]) {
		const s = spec[key];
		const raw = kv.get(key);
		const v = raw == null ? s.def : finiteNumber(raw);
		if (v == null || v > s.max || v < s.min || (s.open === true && v === s.min)) return null;
		out[key] = v;
	}
	return out;
}

/** `a,b,c;d,e,f` を数の組の並びにする（組の数 1〜maxItems、どの組も width 個）。読めなければ null */
export function readTuples(s: string | undefined, width: number, maxItems: number): number[][] | null {
	if (s == null || s === '') return null;
	const items = s.split(';').filter(x => x !== '');
	if (items.length === 0 || items.length > maxItems) return null;
	const out: number[][] = [];
	for (const item of items) {
		const parts = item.split(',');
		if (parts.length !== width) return null;
		const nums = parts.map(p => finiteNumber(p));
		if (nums.some(v => v == null)) return null;
		out.push(nums as number[]);
	}
	return out;
}

/** 原文を分ける（長すぎるものは null） */
export function splitArgs(src: string): ReturnType<typeof splitKeyValues> | null {
	if (src.length > ARGS_MAX_LENGTH) return null;
	return splitKeyValues(src);
}

/** 区間を n 等分した n + 1 点 */
export function linspace(a: number, b: number, n: number): number[] {
	return Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
}
