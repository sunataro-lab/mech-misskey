/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 試験の無かった図の部品（目盛り・軸の範囲・物差し・粒子法の色の段）の試験（mech.11 の整備）

import { describe, expect, test } from 'vitest';
import { decadeTicks, formatTick, niceRange, niceTicks, SERIES_DASH } from '@/utility/control-plot.js';
import { axesOf } from '@/utility/mech-plot.js';
import { lengthLabel, niceLength, niceTicks as barTicks, pressureUnit, rangeTicks } from '@/utility/scale-bar.js';

const isNice = (step: number) => {
	const m = step / 10 ** Math.floor(Math.log10(step) + 1e-12);
	return [1, 2, 2.5, 5, 10].some(f => Math.abs(m - f) < 1e-9);
};

describe('線形の軸の目盛り', () => {
	test('範囲の中だけで、刻みは 1・2・5 × 10ⁿ で等間隔', () => {
		for (const [a, b] of [[0, 1], [-3.7, 12.2], [0.0012, 0.0094], [-1e5, 3e5], [97, 103]] as const) {
			const t = niceTicks(a, b);
			expect(t.length).toBeGreaterThanOrEqual(2);
			expect(t.length).toBeLessThanOrEqual(11);
			for (const k of t) {
				expect(k.v).toBeGreaterThanOrEqual(a - 1e-9 * (b - a));
				expect(k.v).toBeLessThanOrEqual(b + 1e-9 * (b - a));
			}
			const step = t[1].v - t[0].v;
			expect(isNice(step)).toBe(true);
			for (let i = 2; i < t.length; i++) expect(t[i].v - t[i - 1].v).toBeCloseTo(step, 9);
		}
	});

	test('0 をまたぐときは 0 がちょうど 0 になる', () => {
		const t = niceTicks(-0.3, 0.7);
		const zero = t.find(k => Math.abs(k.v) < 1e-12);
		expect(zero).toBeDefined();
		expect(Object.is(zero!.v, -0)).toBe(false);
		expect(zero!.label).toBe('0');
	});

	test('幅が 0・逆向き・数でないときは 1 本だけ', () => {
		expect(niceTicks(5, 5)).toEqual([{ v: 5, label: '5' }]);
		expect(niceTicks(5, 1).length).toBe(1);
		expect(niceTicks(0, Number.NaN).length).toBe(1);
	});

	test('目盛りの数には上限がある', () => {
		expect(niceTicks(0, 1, 1000).length).toBeLessThanOrEqual(21);
	});

	test('数の書き方', () => {
		expect(formatTick(0)).toBe('0');
		expect(formatTick(1234)).toBe('1230');
		expect(formatTick(12345)).toBe('1e+4');
		expect(formatTick(0.0005)).toBe('5e-4');
		expect(formatTick(-0.25)).toBe('-0.25');
	});

	test('範囲の広げ方', () => {
		expect(niceRange(Number.NaN, 1)).toEqual([0, 1]);
		const [a, b] = niceRange(2, 2);
		expect(a).toBeLessThan(2);
		expect(b).toBeGreaterThan(2);
		expect(niceRange(0.3, 9.1, 2)).toEqual([0, 10]);
		const [c, d] = niceRange(0, 100);
		expect(c).toBeCloseTo(-8, 9);
		expect(d).toBeCloseTo(108, 9);
	});

	test('対数の軸は 1 桁ごと、7 桁を超えると 2 桁ごと', () => {
		expect(decadeTicks(-1.5, 2.2).map(t => t.label)).toEqual(['0.1', '1', '10', '100']);
		expect(decadeTicks(0, 10).map(t => t.v)).toEqual([0, 2, 4, 6, 8, 10]);
		expect(decadeTicks(4, 5).map(t => t.label)).toEqual(['1e4', '1e5']);
		expect(decadeTicks(1.2, 1.8)).toEqual([]);
	});

	test('線の形は 4 つで、1 本目は実線', () => {
		expect(SERIES_DASH.length).toBe(4);
		expect(SERIES_DASH[0]).toBeUndefined();
	});
});

describe('点の並びに合う軸', () => {
	test('数でない点は飛ばし、zero なら 0 を含める', () => {
		const ax = axesOf([[[1, 5], [2, Number.NaN], [3, 9]], [[Number.POSITIVE_INFINITY, 0], [4, 7]]], { zero: true });
		expect(ax.xRange).toEqual([1, 4]);
		expect(ax.yRange[0]).toBeLessThanOrEqual(0);
		expect(ax.yRange[1]).toBeGreaterThanOrEqual(9);
		expect(ax.xTicks.length).toBeGreaterThan(1);
	});

	test('点が 1 つでも幅のある範囲になる', () => {
		const ax = axesOf([[[2, 3]]]);
		expect(ax.xRange[1]).toBeGreaterThan(ax.xRange[0]);
		expect(ax.yRange[1]).toBeGreaterThan(ax.yRange[0]);
	});

	test('横の範囲を渡せばそれを使う', () => {
		expect(axesOf([[[0, 1], [10, 2]]], { xRange: [0, 20] }).xRange).toEqual([0, 20]);
	});
});

describe('物差しと色の帯の目盛り', () => {
	test('物差しは上限以下で一番長い 1・2・5 × 10ⁿ', () => {
		expect(niceLength(0.37)).toEqual({ m: 0.2, label: '200 mm' });
		expect(niceLength(1)).toEqual({ m: 1, label: '1 m' });
		expect(niceLength(0.00071)).toEqual({ m: 0.0005, label: '500 µm' });
		expect(niceLength(73)!.m).toBe(50);
		expect(niceLength(0)).toBeNull();
		expect(niceLength(Number.POSITIVE_INFINITY)).toBeNull();
		expect(niceLength(-1)).toBeNull();
	});

	test('長さの書き方', () => {
		expect(lengthLabel(2.5)).toBe('2.5 m');
		expect(lengthLabel(0.015)).toBe('15 mm');
		expect(lengthLabel(2e-5)).toBe('20 µm');
	});

	test('色の帯は 0 から max まで、3〜6 本、きりのよい刻み', () => {
		for (const max of [1, 3.7, 0.042, 250, 1e9]) {
			const t = barTicks(max);
			expect(t[0]).toBe(0);
			expect(t.length).toBeGreaterThanOrEqual(3);
			expect(t.length).toBeLessThanOrEqual(6);
			expect(t[t.length - 1]).toBeLessThanOrEqual(max * (1 + 1e-9));
			expect(isNice(t[1] - t[0])).toBe(true);
		}
		expect(barTicks(0)).toEqual([0]);
		expect(barTicks(Number.NaN)).toEqual([0]);
	});

	test('範囲の目盛りは範囲の中で 3〜6 本', () => {
		for (const [lo, hi] of [[-2, 7], [0.13, 0.91], [100, 1000]] as const) {
			const t = rangeTicks(lo, hi);
			expect(t.length).toBeGreaterThanOrEqual(3);
			expect(t.length).toBeLessThanOrEqual(6);
			for (const v of t) {
				expect(v).toBeGreaterThanOrEqual(lo);
				expect(v).toBeLessThanOrEqual(hi * (1 + 1e-9));
			}
		}
		expect(rangeTicks(3, 3)).toEqual([]);
		expect(rangeTicks(0, Number.NaN)).toEqual([]);
	});

	test('圧力の単位', () => {
		expect(pressureUnit(5e9)).toEqual({ div: 1e9, unit: 'GPa' });
		expect(pressureUnit(2.4e8)).toEqual({ div: 1e6, unit: 'MPa' });
		expect(pressureUnit(1500)).toEqual({ div: 1e3, unit: 'kPa' });
		expect(pressureUnit(12)).toEqual({ div: 1, unit: 'Pa' });
	});
});

describe('粒子法の小さな部品', async () => {
	const { quantize, VAL_MAX } = await import('@/utility/sph-impact-common.js');
	const { STEEL4340 } = await import('@/utility/sph-steel.js');

	test('色の段は 0〜255 に収まり、数でないものは 0', () => {
		expect(quantize(0)).toBe(0);
		expect(quantize(-1)).toBe(0);
		expect(quantize(Number.NaN)).toBe(0);
		expect(quantize(VAL_MAX)).toBe(255);
		expect(quantize(VAL_MAX * 10)).toBe(255);
		expect(quantize(VAL_MAX / 2)).toBe(128);
	});

	test('鉄の Hugoniot の一次の当てはめは、Marsh の二次の式との差が最小二乗の一次の差の上限 |Q|·Δup²/6 以内（端で約 3%）', () => {
		const bound = 0.068e-3 * (4070 - 573) ** 2 / 6;
		let worst = 0;
		for (let up = 573; up <= 4070; up += 50) {
			const quad = 3574 + 1.920 * up - 0.068e-3 * up * up;
			const lin = STEEL4340.c0 + STEEL4340.s * up;
			worst = Math.max(worst, Math.abs(lin - quad));
			expect(Math.abs(lin - quad)).toBeLessThanOrEqual(bound * (1 + 1e-9));
		}
		// 端では上限に近くなる（二次の項を一次に置き換えた式が合っている印）
		expect(worst).toBeGreaterThan(bound * 0.9);
	});

	test('4340 鋼の値の向き（融ける < 気化し始め < 気化、G は 80 GPa 台）', () => {
		const [melt, vapStart, vap] = STEEL4340.phaseE!;
		expect(melt).toBeGreaterThan(0);
		expect(vapStart).toBeGreaterThan(melt);
		expect(vap).toBeGreaterThan(vapStart);
		expect(STEEL4340.G).toBeGreaterThan(80e9);
		expect(STEEL4340.G).toBeLessThan(90e9);
		expect(STEEL4340.Y).toBe(STEEL4340.jc!.A);
	});
});
