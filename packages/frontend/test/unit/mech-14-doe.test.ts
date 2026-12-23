/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { analyzeDoe, DOE_MAX_LENGTH, DOE_TABLES, parseDoe, runDoe, snRatio } from '@/utility/doe.js';
import type { DoeError, DoeResult, DoeTableName } from '@/utility/doe.js';

function ok(src: string): DoeResult {
	const r = runDoe(src);
	if ('code' in r) throw new Error(`error ${JSON.stringify(r)}`);
	return r;
}

function err(src: string): DoeError {
	const r = runDoe(src);
	if (!('code' in r)) throw new Error('解けてしまった');
	return r;
}

/** 直交表の行ごとに、加法モデルの値を作る（effects[因子][水準]） */
function additive(name: DoeTableName, effects: number[][], noise: (i: number, j: number) => number = () => 0, reps = 1): string {
	const t = DOE_TABLES[name];
	const lines = t.rows.map((row, i) => {
		const base = 10 + effects.reduce((s, e, f) => s + e[row[f] - 1], 0);
		return Array.from({ length: reps }, (_, j) => base + noise(i, j)).join(',');
	});
	return lines.join('\n');
}

describe('doe: 直交表', () => {
	for (const name of ['L4', 'L8', 'L9'] as const) {
		test(`${name} の直交性（各列の水準の数と、2 列の水準の組の数がそろう）`, () => {
			const t = DOE_TABLES[name];
			const n = t.rows.length;
			const cols = t.rows[0].length;
			for (const row of t.rows) {
				expect(row.length).toBe(cols);
				for (const v of row) expect(v >= 1 && v <= t.levels).toBe(true);
			}
			for (let c = 0; c < cols; c++) {
				const count = new Array(t.levels).fill(0);
				for (const row of t.rows) count[row[c] - 1]++;
				for (const x of count) expect(x).toBe(n / t.levels);
			}
			for (let a = 0; a < cols; a++) {
				for (let b = a + 1; b < cols; b++) {
					const pair = new Map<string, number>();
					for (const row of t.rows) {
						const key = `${row[a]}${row[b]}`;
						pair.set(key, (pair.get(key) ?? 0) + 1);
					}
					expect(pair.size).toBe(t.levels * t.levels);
					for (const x of pair.values()) expect(x).toBe(n / (t.levels * t.levels));
				}
			}
		});
	}

	test('列の数・行の数', () => {
		expect([DOE_TABLES.L4.rows.length, DOE_TABLES.L4.rows[0].length]).toEqual([4, 3]);
		expect([DOE_TABLES.L8.rows.length, DOE_TABLES.L8.rows[0].length]).toEqual([8, 7]);
		expect([DOE_TABLES.L9.rows.length, DOE_TABLES.L9.rows[0].length]).toEqual([9, 4]);
	});
});

describe('doe: 主効果と分散分析', () => {
	test('L8・加法モデル（誤差なし）: 主効果が効果どおり、空き列の変動は 0、寄与率の和は 1', () => {
		const eff = [[-2, 2], [1, -1], [0.5, -0.5]];
		const r = ok(`L8 k=3 names=温度,圧力,時間\n${additive('L8', eff)}`);
		expect(r.grandMean).toBeCloseTo(10, 12);
		for (let f = 0; f < 3; f++) {
			for (let l = 0; l < 2; l++) expect(r.effects[f].means[l]).toBeCloseTo(10 + eff[f][l], 12);
		}
		expect(r.effects.map(e => e.pick)).toEqual([1, 0, 0]);
		expect(r.pickKind).toBe('valueMax');
		// S = N/2 · (差/2)²·… : 2 水準・各 4 回なら S = 4·(e1² + e2²)
		expect(r.anova.factors[0].S).toBeCloseTo(4 * (4 + 4), 10);
		expect(r.anova.factors[1].S).toBeCloseTo(8, 10);
		expect(r.anova.factors[2].S).toBeCloseTo(2, 10);
		expect(r.anova.error.S).toBeCloseTo(0, 10);
		expect(r.anova.error.dof).toBe(4);
		expect(r.anova.error.columns).toEqual([3, 4, 5, 6]);
		expect(r.anova.total.dof).toBe(7);
		const sum = r.anova.factors.reduce((s, f) => s + f.contrib, 0) + r.anova.error.contrib;
		expect(sum).toBeCloseTo(1, 12);
		// 誤差の分散が 0 なので F は出さない
		expect(r.fState).toBe('zeroError');
		expect(r.anova.factors[0].F).toBe(null);
	});

	test('L9・3 水準の加法モデルと、空き列の雑音で F・p が出る', () => {
		const eff = [[-3, 0, 3], [2, -1, -1]];
		// 4 列目（空き）に沿う雑音
		const noise = (i: number) => [0.2, -0.1, -0.1][DOE_TABLES.L9.rows[i][3] - 1];
		const r = ok(`L9 k=2\n${additive('L9', eff, noise)}`);
		expect(r.input.names).toEqual(['A', 'B']);
		for (let l = 0; l < 3; l++) expect(r.effects[0].means[l]).toBeCloseTo(10 + eff[0][l], 12);
		expect(r.anova.error.dof).toBe(4);
		expect(r.fState).toBe('ok');
		const fa = r.anova.factors[0];
		expect(fa.dof).toBe(2);
		expect(fa.S).toBeCloseTo(3 * (9 + 0 + 9), 10);
		expect(fa.F).toBeCloseTo(fa.V / (r.anova.error.S / 4), 10);
		expect(fa.p).not.toBe(null);
		expect(fa.p!).toBeGreaterThan(0);
		expect(fa.p!).toBeLessThan(0.01);
		// ST = Σ 列の変動（飽和した直交表）
		const sumS = r.anova.factors.reduce((s, f) => s + f.S, 0) + r.anova.error.S;
		expect(sumS).toBeCloseTo(r.anova.total.S, 10);
	});

	test('繰り返しありの値そのもの: 純誤差が誤差に入る（自由度 行×(繰り返し−1)）', () => {
		const eff = [[-1, 1], [0.5, -0.5], [0, 0]];
		const noise = (_i: number, j: number) => (j === 0 ? 0.1 : -0.1);
		const r = ok(`L4 k=3\n${additive('L4', eff, noise, 2)}`);
		expect(r.reps).toBe(2);
		expect(r.anova.error.pureDof).toBe(4);
		expect(r.anova.error.columns).toEqual([]);
		expect(r.anova.error.dof).toBe(4);
		expect(r.anova.error.S).toBeCloseTo(8 * 0.01, 12);
		expect(r.anova.total.dof).toBe(7);
		expect(r.fState).toBe('ok');
		const sum = r.anova.factors.reduce((s, f) => s + f.S, 0) + r.anova.error.S;
		expect(sum).toBeCloseTo(r.anova.total.S, 10);
	});

	test('誤差の自由度が 0: 寄与率だけ（F・p は null）', () => {
		const r = ok(`L4\n1\n3\n4\n8`);
		expect(r.input.k).toBe(3);
		expect(r.anova.error.dof).toBe(0);
		expect(r.anova.error.V).toBe(null);
		expect(r.fState).toBe('noErrorDof');
		for (const f of r.anova.factors) {
			expect(f.F).toBe(null);
			expect(f.p).toBe(null);
		}
		expect(r.anova.factors.reduce((s, f) => s + f.contrib, 0)).toBeCloseTo(1, 12);
	});

	test('SN 比を解析すると、行ごとの SN 比が値になり、最適水準は SN 比の大きいほう', () => {
		const r = ok(`L4 k=2 sn=larger\n10,11\n20,21\n12,12\n30,29`);
		expect(r.analyzed).toBe('sn');
		expect(r.snValues!.length).toBe(4);
		expect(r.snValues![0]).toBeCloseTo(snRatio([10, 11], 'larger', 1) as number, 14);
		expect(r.anova.total.dof).toBe(3);
		expect(r.anova.error.pureDof).toBe(0);
		expect(r.pickKind).toBe('snMax');
		// B の 2 水準（行 2・4）が大きい
		expect(r.effects[1].pick).toBe(1);
	});
});

describe('doe: SN 比', () => {
	test('望大・望小・望目の式', () => {
		const ys = [2, 4];
		expect(snRatio(ys, 'larger', 1)).toBeCloseTo(-10 * Math.log10((1 / 4 + 1 / 16) / 2), 13);
		expect(snRatio(ys, 'smaller', 1)).toBeCloseTo(-10 * Math.log10((4 + 16) / 2), 13);
		// ȳ = 3、s² = 2
		expect(snRatio(ys, 'nominal', 1)).toBeCloseTo(10 * Math.log10(9 / 2), 13);
		expect(snRatio([5], 'larger', 1)).toBeCloseTo(20 * Math.log10(5), 13);
	});

	test('解けない SN 比の理由', () => {
		expect(snRatio([0, 1], 'larger', 3)).toEqual({ code: 'snZero', row: 3 });
		expect(snRatio([0, 0], 'smaller', 2)).toEqual({ code: 'snZero', row: 2 });
		expect(snRatio([5], 'nominal', 1)).toEqual({ code: 'snReps' });
		expect(snRatio([5, 5], 'nominal', 4)).toEqual({ code: 'snSpread', row: 4 });
		expect(snRatio([-1, 1], 'nominal', 2)).toEqual({ code: 'snMean', row: 2 });
		expect(err('L4 sn=nominal\n1\n2\n3\n4')).toEqual({ code: 'snReps' });
		expect(err('L4 sn=larger\n1\n0\n3\n4')).toEqual({ code: 'snZero', row: 2 });
	});
});

describe('doe: 原文を読む', () => {
	test('読める形', () => {
		const r = parseDoe('L8 k=3 names=温度,圧力,時間 sn=larger\n12.1,12.5\n11.8 11.9\n1,2\n3,4\n5,6\n7,8\n9,10\n11,12');
		expect('code' in r).toBe(false);
		if ('code' in r) return;
		expect(r.table).toBe('L8');
		expect(r.k).toBe(3);
		expect(r.names).toEqual(['温度', '圧力', '時間']);
		expect(r.sn).toBe('larger');
		expect(r.data[1]).toEqual([11.8, 11.9]);
	});

	test('k を省いて names を書くと、names の数が k', () => {
		const r = parseDoe('L8 names=a,b\n1\n2\n3\n4\n5\n6\n7\n8');
		expect('code' in r ? null : r.k).toBe(2);
	});

	test('断る入力', () => {
		expect(err('')).toEqual({ code: 'empty' });
		expect(err('L16\n1')).toEqual({ code: 'table' });
		expect(err('k=3\n1')).toEqual({ code: 'table' });
		expect(err('L4 q=1\n1\n2\n3\n4')).toEqual({ code: 'option', name: 'q' });
		expect(err('L4 k=4\n1\n2\n3\n4')).toEqual({ code: 'k', max: 3 });
		expect(err('L4 k=0\n1\n2\n3\n4')).toEqual({ code: 'k', max: 3 });
		expect(err('L4 k=1.5\n1\n2\n3\n4')).toEqual({ code: 'k', max: 3 });
		expect(err('L4 k=2 names=a,b,c\n1\n2\n3\n4')).toEqual({ code: 'names', k: 2 });
		expect(err('L4 k=2 names=a,\n1\n2\n3\n4')).toEqual({ code: 'names', k: 2 });
		expect(err(`L4 k=1 names=${'あ'.repeat(21)}\n1\n2\n3\n4`)).toEqual({ code: 'nameLong', max: 20 });
		expect(err('L4 sn=big\n1\n2\n3\n4')).toEqual({ code: 'sn' });
		expect(err('L4\n1\n2\nx\n4')).toEqual({ code: 'data' });
		expect(err('L4')).toEqual({ code: 'empty' });
		expect(err('L4\n1\n2\n3')).toEqual({ code: 'rows', expected: 4, got: 3 });
		expect(err('L4\n1,2\n2,3\n3\n4,5')).toEqual({ code: 'reps', row: 3, expected: 2, got: 1 });
		expect(err(`L4\n${Array(4).fill('1 2 3 4 5 6 7 8 9 10 11').join('\n')}`)).toEqual({ code: 'repRange', max: 10 });
		expect(err('L4\n1\n2\n3\n1e13')).toEqual({ code: 'big', max: 1e12 });
		expect(err('L4\n5\n5\n5\n5')).toEqual({ code: 'constant' });
		expect(err('L4 k=2 k=2\n1\n2\n3\n4')).toEqual({ code: 'option', name: 'k' });
	});

	test('上限の字数', () => {
		const pad = ' '.repeat(DOE_MAX_LENGTH);
		expect(err(`L4\n1\n2\n3\n4${pad}`)).toEqual({ code: 'tooLong', max: DOE_MAX_LENGTH });
		const fit = `L4\n1\n2\n3\n4`;
		expect('code' in runDoe(fit + ' '.repeat(DOE_MAX_LENGTH - fit.length))).toBe(false);
	});

	test('NaN・Infinity・極端な値で例外を投げない', () => {
		expect(() => runDoe('L4\nNaN\n1\n2\n3')).not.toThrow();
		expect(err('L4\nInfinity\n1\n2\n3')).toEqual({ code: 'data' });
		expect(() => runDoe('L9\n1e-300\n1e-300\n2e-300\n1\n1\n1\n1\n1\n1')).not.toThrow();
		const r = analyzeDoe({ table: 'L4', k: 3, names: ['A', 'B', 'C'], sn: null, data: [[1e12], [-1e12], [1e12], [1e-12]] });
		expect('code' in r).toBe(false);
	});
});

describe('doe: names の区切り', () => {
	test('全角の 、 でも区切れる', () => {
		const r = parseDoe('L4 names=温度、圧力\n1\n2\n3\n4');
		expect('code' in r).toBe(false);
		if ('code' in r) return;
		expect(r.names).toEqual(['温度', '圧力']);
		expect(r.k).toBe(2);
	});
});
