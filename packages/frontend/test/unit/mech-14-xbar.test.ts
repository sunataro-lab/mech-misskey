/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { XBAR_MAX_LENGTH, parseXbar, solveXbar, splitQualitySource } from '@/utility/xbar.js';

function solve(src: string) {
	const p = parseXbar(src);
	if (p.kind !== 'ok') throw new Error(JSON.stringify(p.error));
	return solveXbar(p.groups);
}

function rows(groups: number[][]): string {
	return '\n' + groups.map(g => g.join(' ')).join('\n');
}

describe('xbar: 計算', () => {
	test('n = 2・3 群を手で計算した値と合う', () => {
		// 群の平均 2, 2, 5、範囲 2, 0, 2 → X̄̄ = 3、R̄ = 4/3
		const r = solve('\n1 3\n2 2\n4 6');
		expect(r.n).toBe(2);
		expect(r.k).toBe(3);
		expect(r.means).toEqual([2, 2, 5]);
		expect(r.ranges).toEqual([2, 0, 2]);
		expect(r.grandMean).toBeCloseTo(3, 12);
		expect(r.rBar).toBeCloseTo(4 / 3, 12);
		// A2 = 1.880、D3 = 0、D4 = 3.267、d2 = 1.128（n = 2）
		expect(r.xbar.cl).toBeCloseTo(3, 12);
		expect(r.xbar.ucl).toBeCloseTo(3 + 1.880 * 4 / 3, 12);
		expect(r.xbar.lcl).toBeCloseTo(3 - 1.880 * 4 / 3, 12);
		expect(r.r.cl).toBeCloseTo(4 / 3, 12);
		expect(r.r.ucl).toBeCloseTo(3.267 * 4 / 3, 12);
		expect(r.r.lcl).toBe(0);
		expect(r.sigma).toBeCloseTo((4 / 3) / 1.128, 12);
		expect(r.xOut).toEqual([]);
		expect(r.rOut).toEqual([]);
		expect(r.zeroRange).toBe(false);
	});

	test('n = 7 では R 管理図の LCL が D3 R̄（0 でない）', () => {
		const g = [[1, 2, 3, 4, 5, 6, 7], [2, 3, 4, 5, 6, 7, 8]];
		const r = solve(rows(g));
		expect(r.rBar).toBe(6);
		expect(r.r.lcl).toBeCloseTo(0.076 * 6, 12);
		expect(r.r.ucl).toBeCloseTo(1.924 * 6, 12);
	});

	test('X̄ 管理図の外の点（群の番号は 0 から）', () => {
		// 9 群が平均 10.5、最後が 13.5 → X̄̄ = 10.8、R̄ = 1、UCL = 12.68、LCL = 8.92
		const g = [...Array.from({ length: 9 }, () => [10, 11]), [13, 14]];
		const r = solve(rows(g));
		expect(r.grandMean).toBeCloseTo(10.8, 12);
		expect(r.xbar.ucl).toBeCloseTo(12.68, 12);
		expect(r.xOut).toEqual([9]);
		expect(r.rOut).toEqual([]);
	});

	test('R 管理図の外の点', () => {
		// 13 群が範囲 1、最後が範囲 4（平均は同じ 10.5）→ R̄ = 17/14、UCL = 3.267 R̄ ≈ 3.967
		const g = [...Array.from({ length: 13 }, () => [10, 11]), [8.5, 12.5]];
		const r = solve(rows(g));
		expect(r.rBar).toBeCloseTo(17 / 14, 12);
		expect(r.rOut).toEqual([13]);
		expect(r.xOut).toEqual([]);
	});

	test('R̄ = 0（全部同じ値）は限界が CL と重なり、外の点は無い', () => {
		const r = solve('\n0.1 0.1 0.1\n0.1 0.1 0.1\n0.1 0.1 0.1');
		expect(r.zeroRange).toBe(true);
		expect(r.rBar).toBe(0);
		expect(r.sigma).toBe(0);
		expect(r.xbar.ucl).toBe(r.xbar.cl);
		expect(r.xbar.lcl).toBe(r.xbar.cl);
		expect(r.xOut).toEqual([]);
		expect(r.rOut).toEqual([]);
	});

	test('R̄ = 0 で群どうしの値が違えば、ずれた群は外', () => {
		const r = solve('\n10 10\n10 10\n11 11');
		expect(r.zeroRange).toBe(true);
		expect(r.xOut).toEqual([0, 1, 2]);
	});

	test('区切りは , と ; も使える', () => {
		const r = solve('1,3;2,2\n4, 6');
		expect(r.k).toBe(3);
		expect(r.grandMean).toBeCloseTo(3, 12);
	});
});

describe('xbar: 読めない・範囲の外', () => {
	const code = (src: string) => {
		const p = parseXbar(src);
		return p.kind === 'error' ? p.error : null;
	};

	test('群の大きさがそろわないと、どの群が何個かを返す', () => {
		expect(code('\n1 2 3\n1 2 3\n1 2')).toEqual({ code: 'uneven', group: 3, count: 2, expected: 3 });
	});

	test('1 群・26 群は断る、2 群・25 群は通る', () => {
		expect(code('\n1 2 3')).toEqual({ code: 'groups', count: 1, min: 2, max: 25 });
		const g = (k: number) => rows(Array.from({ length: k }, (_, i) => [i, i + 1]));
		expect(code(g(26))).toEqual({ code: 'groups', count: 26, min: 2, max: 25 });
		expect(code(g(25))).toBeNull();
		expect(code(g(2))).toBeNull();
	});

	test('群の大きさ 1 と 11 は断る、10 は通る', () => {
		expect(code('\n1\n2\n3')).toEqual({ code: 'size', size: 1, min: 2, max: 10 });
		const g = (n: number) => rows([Array.from({ length: n }, (_, i) => i), Array.from({ length: n }, (_, i) => i + 1)]);
		expect(code(g(11))).toEqual({ code: 'size', size: 11, min: 2, max: 10 });
		expect(code(g(10))).toBeNull();
	});

	test('引数は取らない（知らない引数は名前を返す）', () => {
		expect(code('lsl=1\n1 2\n3 4')).toEqual({ code: 'args', name: 'lsl' });
		expect(code('n=5 foo=1\n1 2\n3 4')).toEqual({ code: 'args', name: 'n' });
	});

	test('数でない語・空・NaN・Infinity・大きすぎる値', () => {
		expect(code('\n1 2\n3 x')).toEqual({ code: 'invalid' });
		expect(code('\n1 2\n3 NaN')).toEqual({ code: 'invalid' });
		expect(code('\n1 2\n3 Infinity')).toEqual({ code: 'invalid' });
		expect(code('')).toEqual({ code: 'empty' });
		expect(code('\n  \n')).toEqual({ code: 'empty' });
		expect(code('\n1 2\n3 1e300')).toEqual({ code: 'value', max: 1e12 });
		expect(code('\n1 2\n3 1e999')).toEqual({ code: 'invalid' });
	});

	test('原文の上限の字数', () => {
		const line = '1 2\n';
		const ok = '\n' + line.repeat(10) + ' '.repeat(XBAR_MAX_LENGTH - 1 - line.length * 10);
		expect(ok.length).toBe(XBAR_MAX_LENGTH);
		expect(code(ok)).toBeNull();
		expect(code(ok + ' ')).toEqual({ code: 'tooLong', max: XBAR_MAX_LENGTH });
		// 例外を投げない
		expect(code(undefined as unknown as string)).toEqual({ code: 'invalid' });
	});
});

describe('品質工学の原文の分け方', () => {
	test('最初の空でない行が名前=値だけなら引数の行', () => {
		const s = splitQualitySource('\n  lsl=1 USL=2\n1 2', 100);
		expect(s?.args).toEqual(new Map([['lsl', '1'], ['usl', '2']]));
		expect(s?.body.trim()).toBe('1 2');
		const t = splitQualitySource('1 2\nlsl=1', 100);
		expect(t?.args.size).toBe(0);
	});

	test('同じ引数が 2 回なら名前 空 の印', () => {
		expect(splitQualitySource('lsl=1 lsl=2\n1', 100)?.args.has('')).toBe(true);
	});
});
