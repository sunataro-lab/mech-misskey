/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[chladni …]（自由な長方形の板の固有振動）の試験

import { describe, expect, test } from 'vitest';
import { MFM_TAGS } from '@@/js/const.js';
import { MECH_MFM_LIMITS } from '@@/js/mfm-extra.js';
import { MFM_CATALOG, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { ChladniSand, chladniGrid, chladniHz, freeFreeBeta, nodalSegments, parseChladni, sampleGrid, solveChladni } from '@/utility/chladni.js';

describe('はりの関数', () => {
	test('cos β cosh β = 1 の根', () => {
		// よく知られた値 4.7300, 7.8532, 10.9956, 14.1372
		expect(freeFreeBeta(2)).toBeCloseTo(4.730041, 5);
		expect(freeFreeBeta(3)).toBeCloseTo(7.853205, 5);
		expect(freeFreeBeta(4)).toBeCloseTo(10.995608, 5);
		expect(freeFreeBeta(5)).toBeCloseTo(14.137165, 5);
		for (let k = 2; k <= 9; k++) {
			const b = freeFreeBeta(k);
			expect(Math.abs(Math.cos(b) * Math.cosh(b) - 1) / Math.cosh(b)).toBeLessThan(1e-12);
		}
	});
});

describe('固有値', () => {
	test('正方形・ν = 0.3 の λ が文献の値と 1% 以内（Rayleigh–Ritz なので上から）', () => {
		// Apaipong・Sompornjaroensuk（2015）の表 A1（F-F-F-F、ν = 0.3、λ = ωa²√(ρh/D)）
		const ref = [13.463, 19.596, 24.270, 34.788, 34.788, 61.090, 61.090, 63.655, 69.241, 77.154, 105.409, 105.409, 117.101, 122.439];
		const res = solveChladni(1, 1, 0.3);
		ref.forEach((v, i) => {
			const lam = res.modes[i].lambda;
			expect(lam).toBeGreaterThan(v * 0.999);
			expect(lam / v - 1).toBeLessThan(0.01);
		});
	});

	test('剛体の 3 つを除き、小さい順に 20 以上', () => {
		const res = solveChladni(1, 0.6, 0.25);
		expect(res.modes.length).toBeGreaterThanOrEqual(20);
		expect(res.modes[0].lambda).toBeGreaterThan(1);
		for (let i = 1; i < res.modes.length; i++) expect(res.modes[i].lambda).toBeGreaterThanOrEqual(res.modes[i - 1].lambda);
	});

	test('a と b を入れ替えると λ は (b/a)² 倍', () => {
		const p = solveChladni(1, 2, 0.3);
		const q = solveChladni(2, 1, 0.3);
		for (let i = 0; i < 10; i++) expect(q.modes[i].lambda / 4).toBeCloseTo(p.modes[i].lambda, 6);
	});

	test('寸法の大きさによらない（比だけで決まる）', () => {
		const p = solveChladni(1, 1.5, 0.3);
		const q = solveChladni(0.2, 0.3, 0.3);
		for (let i = 0; i < 10; i++) expect(q.modes[i].lambda).toBeCloseTo(p.modes[i].lambda, 8);
	});

	test('最初のモード（ねじれ）は中心線 2 本が節線', () => {
		const grid = chladniGrid(solveChladni(1, 1, 0.3).modes[0], 41, 41);
		for (let k = 0; k < 41; k++) {
			expect(Math.abs(grid[20][k])).toBeLessThan(1e-9);
			expect(Math.abs(grid[k][20])).toBeLessThan(1e-9);
		}
	});

	test('正方形の重なった 2 つは、対角について対称と反対称', () => {
		const res = solveChladni(1, 1, 0.3);
		const pair = res.modes.slice(3, 5);
		expect(pair[0].lambda).toBeCloseTo(pair[1].lambda, 6);
		const g0 = chladniGrid(pair[0], 21, 21);
		const g1 = chladniGrid(pair[1], 21, 21);
		for (let i = 0; i < 21; i++) {
			for (let j = 0; j < 21; j++) {
				expect(g0[i][j]).toBeCloseTo(g0[j][i], 8);
				expect(g1[i][j]).toBeCloseTo(-g1[j][i], 8);
			}
		}
	});
});

describe('振動数', () => {
	test('f = λ/(2πa²)·√(D/ρh)', () => {
		// 鋼の 1 m 角・厚さ 1 mm: D = 200e9·1e-9/(12·0.91)
		const D = 200e9 * 1e-9 / (12 * (1 - 0.09));
		const want = 13.47 / (2 * Math.PI) * Math.sqrt(D / (7850 * 1e-3));
		expect(chladniHz(13.47, 1, 0.3, { E: 200, h: 1, rho: 7850 })).toBeCloseTo(want, 8);
	});
});

describe('図', () => {
	test('節線が出る・格子の補間', () => {
		const res = solveChladni(1, 1, 0.3);
		for (let i = 0; i < 20; i++) {
			const grid = chladniGrid(res.modes[i], 41, 41);
			expect(nodalSegments(grid).length).toBeGreaterThan(10);
			expect(Math.max(...grid.map(r => Math.max(...r.map(Math.abs))))).toBeCloseTo(1, 12);
		}
		const g = [[0, 1], [2, 3]];
		expect(sampleGrid(g, 0.5, 0.5)).toBeCloseTo(1.5, 12);
		expect(sampleGrid(g, 1, 1)).toBeCloseTo(3, 12);
	});

	test('砂は節線に集まる', () => {
		const res = solveChladni(1, 1, 0.3);
		for (const i of [0, 4, 9]) {
			const grid = chladniGrid(res.modes[i], 61, 61);
			const sand = new ChladniSand(grid, 800);
			const before = sand.gatheredRatio();
			for (let k = 0; k < 300; k++) sand.step();
			const after = sand.gatheredRatio();
			expect(after).toBeGreaterThan(Math.max(0.7, 2 * before));
			// 板の外に出ない
			for (let k = 0; k < 800; k++) {
				expect(sand.xs[k]).toBeGreaterThanOrEqual(0);
				expect(sand.xs[k]).toBeLessThanOrEqual(60);
			}
		}
	});
});

describe('読み取り', () => {
	test('既定と書いた値', () => {
		expect(parseChladni('')).toEqual({ a: 1, b: 1, nu: 0.3, mode: 1, f: null, material: null });
		expect(parseChladni('a=0.3 b=0.2 nu=0.33 mode=7')).toEqual({ a: 0.3, b: 0.2, nu: 0.33, mode: 7, f: null, material: null });
		expect(parseChladni('a=0.3 E=70 h=1.5 rho=2700 f=400')).toEqual({ a: 0.3, b: 0.3, nu: 0.3, mode: 1, f: 400, material: { E: 70, h: 1.5, rho: 2700 } });
	});

	test('読めない書き方', () => {
		for (const s of [
			'mode=0', 'mode=21', 'mode=2.5', 'nu=0.5', 'a=0', 'b=-1', 'a=1 b=5.1', 'a=1 b=0.19',
			'E=200', 'E=200 h=1', 'f=100', 'E=200 h=1 rho=7850 f=100 mode=3', 'E=0 h=1 rho=7850',
			'foo=1', 'a=1 a=2', 'square', 'a=x',
		]) {
			expect(parseChladni(s)).toBeNull();
		}
		expect(parseChladni('a=1 '.repeat(200))).toBeNull();
		// 縦横比は 5 倍まで（それより細長いと、10 項では高い次のモードの精度が保てない）
		expect(parseChladni('a=1 b=5')?.b).toBe(5);
		expect(parseChladni('a=0.2 b=1')?.a).toBe(0.2);
	});
});

describe('登録', () => {
	test('MFM の名前・上限・工房のサンプル', () => {
		expect(MFM_TAGS).toContain('chladni');
		expect(MECH_MFM_LIMITS.chladni).toBe(2);
		const e = MFM_CATALOG.find(x => x.name === 'chladni')!;
		expect(e.field).toBe('dynamics');
		const input = parseChladni(exampleBody(e)!)!;
		expect(input).not.toBeNull();
		expect(input.mode).toBeLessThanOrEqual(solveChladni(input.a, input.b, input.nu).modes.length);
	});
});
