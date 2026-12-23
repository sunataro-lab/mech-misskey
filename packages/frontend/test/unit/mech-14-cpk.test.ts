/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { CPK_MAX_LENGTH, binCount, capability, densityCurve, formatPpm, parseCpk, solveCpk, subgroupSize } from '@/utility/cpk.js';

function solve(src: string) {
	const p = parseCpk(src);
	if (p.kind !== 'ok') throw new Error(JSON.stringify(p.error));
	return solveCpk(p.input);
}

function code(src: string) {
	const p = parseCpk(src);
	return p.kind === 'error' ? p.error : null;
}

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

// 3 群 × 2 個、どの群も 9 と 11 → μ = 10、R̄ = 2、σ_w = 2/1.128、s = √(6/5)
const DATA = '\n9 11\n9 11\n9 11';
const SW = 2 / 1.128;
const S = Math.sqrt(6 / 5);

describe('cpk: 指数', () => {
	test('両側の規格で Cp・Cpk・Pp・Ppk', () => {
		const r = solve('lsl=7 usl=13' + DATA);
		expect(r.count).toBe(6);
		expect(r.mu).toBeCloseTo(10, 12);
		expect(r.s).toBeCloseTo(S, 12);
		expect(r.n).toBe(2);
		expect(r.sigmaW).toBeCloseTo(SW, 12);
		expect(r.within?.cp).toBeCloseTo(6 / (6 * SW), 12);
		expect(r.within?.cpk).toBeCloseTo(3 / (3 * SW), 12);
		expect(r.overall?.cp).toBeCloseTo(6 / (6 * S), 12);
		expect(r.overall?.cpk).toBeCloseTo(3 / (3 * S), 12);
		expect(r.outUpper).toBe(0);
		expect(r.outLower).toBe(0);
	});

	test('規格の中心がずれると Cpk は近い側（CPL）', () => {
		const r = solve('lsl=7 usl=14' + DATA);
		const w = r.within!;
		expect(w.cp).toBeCloseTo(7 / (6 * SW), 12);
		expect(w.cpu).toBeCloseTo(4 / (3 * SW), 12);
		expect(w.cpl).toBeCloseTo(3 / (3 * SW), 12);
		expect(w.cpk).toBe(w.cpl);
		expect(r.overall!.cpk).toBeCloseTo(3 / (3 * S), 12);
	});

	test('片側の規格なら Cp・Pp は出さず、ある側だけ', () => {
		const u = solve('usl=13' + DATA);
		expect(u.within?.cp).toBeNull();
		expect(u.within?.cpl).toBeNull();
		expect(u.within?.cpk).toBeCloseTo(3 / (3 * SW), 12);
		expect(u.overall?.cp).toBeNull();
		expect(u.overall?.ppmLower).toBeNull();
		const l = solve('lsl=9.5' + DATA);
		expect(l.overall?.cpu).toBeNull();
		expect(l.overall?.cpk).toBeCloseTo(0.5 / (3 * S), 12);
		expect(l.outLower).toBe(3);
		expect(l.outUpper).toBe(0);
	});

	test('群に分けていなければ Cp・Cpk は出さない', () => {
		const one = solve('lsl=7 usl=13\n9 11 9 11 9 11');
		expect(one.n).toBeNull();
		expect(one.sigmaW).toBeNull();
		expect(one.within).toBeNull();
		expect(one.overall?.cpk).toBeCloseTo(3 / (3 * S), 12);
		// 行ごとに個数が違う
		expect(solve('lsl=7 usl=13\n9 11 9\n11 9 11 10').within).toBeNull();
		// 1 行に 1 個ずつ（群の大きさ 1）
		expect(subgroupSize([[1], [2], [3]])).toBeNull();
		expect(subgroupSize([[1, 2], [3, 4]])).toBe(2);
		expect(subgroupSize([Array(11).fill(1), Array(11).fill(2)])).toBeNull();
	});

	test('実際に規格の外にある個数（上ちょうどは中）', () => {
		const r = solve('lsl=9 usl=10.5\n8.9 9 10 10.5 10.6 11');
		expect(r.outLower).toBe(1);
		expect(r.outUpper).toBe(2);
	});
});

describe('cpk: 規格の外の割合（ppm）', () => {
	test('Cpk = 1（片側 3σ）で約 1,350 ppm', () => {
		const c = capability(10, 1, { lsl: null, usl: 13 });
		expect(c.cpk).toBeCloseTo(1, 12);
		expect(rel(c.ppmUpper!, 1349.898)).toBeLessThan(1e-5);
		expect(c.ppmTotal).toBe(c.ppmUpper);
		expect(formatPpm(c.ppmTotal)).toBe('1350');
	});

	test('Cpk = 2（片側 6σ）で約 0.000987 ppm は相対で正しく、表示は 0.001 ppm 未満', () => {
		const c = capability(10, 1, { lsl: null, usl: 16 });
		// P(Z > 6) = 9.8658765e-10
		expect(rel(c.ppmUpper!, 9.8658765e-4)).toBeLessThan(1e-6);
		expect(formatPpm(c.ppmUpper!)).toBeNull();
	});

	test('両側は上側と下側の和', () => {
		const c = capability(10, 1, { lsl: 7, usl: 13 });
		expect(c.cp).toBeCloseTo(1, 12);
		expect(c.ppmTotal).toBeCloseTo(2 * c.ppmUpper!, 9);
		expect(formatPpm(c.ppmTotal)).toBe('2700');
	});

	test('極端に離れた規格でも 0 や NaN にならない範囲では相対で正しい', () => {
		// P(Z > 10) = 7.6198530e-24
		const c = capability(0, 1, { lsl: -10, usl: null });
		expect(rel(c.ppmLower!, 7.6198530e-18)).toBeLessThan(1e-6);
	});

	test('有効数字 3 桁', () => {
		expect(formatPpm(123456)).toBe('123000');
		expect(formatPpm(0.0012345)).toBe('0.00123');
		expect(formatPpm(0.001)).toBe('0.001');
		expect(formatPpm(0)).toBeNull();
	});
});

describe('cpk: σ = 0・ヒストグラム', () => {
	test('全部同じ値なら指数を出さない', () => {
		const r = solve('lsl=9 usl=11\n10 10\n10 10');
		expect(r.s).toBe(0);
		expect(r.overall).toBeNull();
		expect(r.within).toBeNull();
		expect(r.histogram).toBeNull();
	});

	test('群の中が全部同じ（σ_w = 0）なら Cp・Cpk だけ出さない', () => {
		const r = solve('lsl=9 usl=12\n10 10\n11 11');
		expect(r.sigmaW).toBe(0);
		expect(r.within).toBeNull();
		expect(r.overall).not.toBeNull();
	});

	test('区間の数は √N を丸めて 5〜20、度数の和は N', () => {
		expect(binCount(2)).toBe(5);
		expect(binCount(50)).toBe(7);
		expect(binCount(200)).toBe(14);
		const values = Array.from({ length: 50 }, (_, i) => 10 + Math.sin(i) * 0.3);
		const r = solve('lsl=9 usl=11\n' + values.join(' '));
		const h = r.histogram!;
		expect(h.counts.length).toBe(7);
		expect(h.counts.reduce((a, b) => a + b, 0)).toBe(50);
		expect(h.edges[0]).toBe(Math.min(...values));
		expect(h.edges[7]).toBe(Math.max(...values));
	});

	test('密度の曲線の面積は N × 区間の幅（度数の尺度）', () => {
		const curve = densityCurve(0, 1, 100, 0.5, -8, 8, 1600);
		let area = 0;
		for (let i = 1; i < curve.length; i++) area += (curve[i][0] - curve[i - 1][0]) * (curve[i][1] + curve[i - 1][1]) / 2;
		expect(area).toBeCloseTo(50, 6);
	});
});

describe('cpk: 読めない・範囲の外', () => {
	test('規格が無い・lsl ≥ usl・読めない値・知らない引数', () => {
		expect(code(DATA)).toEqual({ code: 'spec' });
		expect(code('lsl=10 usl=10' + DATA)).toEqual({ code: 'specOrder' });
		expect(code('lsl=11 usl=10' + DATA)).toEqual({ code: 'specOrder' });
		expect(code('lsl=abc usl=10' + DATA)).toEqual({ code: 'specValue', name: 'lsl' });
		expect(code('usl=1e999' + DATA)).toEqual({ code: 'specValue', name: 'usl' });
		expect(code('lsl=1 tol=2' + DATA)).toEqual({ code: 'args', name: 'tol' });
		expect(code('lsl=1 lsl=2' + DATA)).toEqual({ code: 'invalid' });
		expect(code('lsl=-1.5e1 usl=+2E1' + DATA)).toBeNull();
	});

	test('値の個数: 1 個・201 個は断る、2 個・200 個は通る', () => {
		const vals = (n: number) => 'usl=1000\n' + Array.from({ length: n }, (_, i) => String(i % 7)).join(' ');
		expect(code(vals(1))).toEqual({ code: 'count', count: 1, min: 2, max: 200 });
		expect(code(vals(201))).toEqual({ code: 'count', count: 201, min: 2, max: 200 });
		expect(code(vals(2))).toBeNull();
		expect(code(vals(200))).toBeNull();
		expect(code('usl=1')).toEqual({ code: 'empty' });
	});

	test('数でない語・大きすぎる値・長すぎる原文・例外を投げない', () => {
		expect(code('usl=1\n1 2 x')).toEqual({ code: 'invalid' });
		expect(code('usl=1\n1 2 NaN')).toEqual({ code: 'invalid' });
		expect(code('usl=1\n1 2 1e13')).toEqual({ code: 'value', max: 1e12 });
		const ok = 'usl=10\n1 2' + ' '.repeat(CPK_MAX_LENGTH - 10);
		expect(ok.length).toBe(CPK_MAX_LENGTH);
		expect(code(ok)).toBeNull();
		expect(code(ok + ' ')).toEqual({ code: 'tooLong', max: CPK_MAX_LENGTH });
		expect(code(null as unknown as string)).toEqual({ code: 'invalid' });
	});
});

describe('cpk: 丸めだけの s', () => {
	test('同じ値を並べると s は 0 として扱う', () => {
		const p = parseCpk('lsl=0 usl=1\n0.1 0.1 0.1');
		expect(p.kind).toBe('ok');
		if (p.kind !== 'ok') return;
		const r = solveCpk(p.input);
		expect(r.s).toBe(0);
		expect(r.overall).toBeNull();
		expect(r.histogram).toBeNull();
	});
});
