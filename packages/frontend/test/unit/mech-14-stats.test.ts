/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	CONTROL_CHART_CONSTANTS,
	erf,
	erfc,
	erfcxContinuedFraction,
	erfSeries,
	normalCdf,
	normalTail,
	readGroups,
	sampleStd,
} from '@/utility/stats.js';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('stats: erfc', () => {
	test('端の値と対称', () => {
		expect(erfc(0)).toBe(1);
		expect(erf(0)).toBe(0);
		expect(erfc(-1) + erfc(1)).toBeCloseTo(2, 15);
		expect(erf(-0.7)).toBe(-erf(0.7));
		expect(erfc(30)).toBe(0);
		expect(erfc(-30)).toBe(2);
		expect(Number.isNaN(erfc(NaN))).toBe(true);
	});

	test('級数と連分数が重なる範囲で一致する（相対誤差 1e-13）', () => {
		for (let x = 1.5; x <= 3.5; x += 0.125) {
			const series = 1 - erfSeries(x);
			const cf = erfcxContinuedFraction(x) / Math.sqrt(Math.PI) * Math.exp(-x * x);
			// 級数の側は 1 − erf の桁落ちがあるので、その分の幅をとる
			expect(rel(series, cf)).toBeLessThan(1e-14 / cf + 1e-13);
		}
	});

	test('知られた値（正規分布の裾）', () => {
		// P(Z > 1) = 0.158655253931457、P(Z > 3) = 1.3498980316301e-3、P(Z > 6) = 9.865876450377e-10
		expect(rel(normalTail(1), 0.158655253931457)).toBeLessThan(1e-12);
		expect(rel(normalTail(3), 1.3498980316301e-3)).toBeLessThan(1e-11);
		expect(rel(normalTail(6), 9.865876450377e-10)).toBeLessThan(1e-11);
		expect(normalCdf(0)).toBe(0.5);
	});

	test('導関数が −(2/√π) e^{−x²}（裾でも相対で合う）', () => {
		for (const x of [0.3, 1.9, 2.1, 4, 8, 15]) {
			const h = 1e-4 / Math.max(1, x);
			const d = (erfc(x + h) - erfc(x - h)) / (2 * h);
			const exact = -2 / Math.sqrt(Math.PI) * Math.exp(-x * x);
			expect(rel(d, exact)).toBeLessThan(1e-6);
		}
	});

	test('裾の漸近形 erfc x ≈ e^{−x²}/(x√π)(1 − 1/(2x²) + 3/(4x⁴))', () => {
		const x = 20;
		const asym = Math.exp(-x * x) / (x * Math.sqrt(Math.PI)) * (1 - 1 / (2 * x * x) + 3 / (4 * x ** 4) - 15 / (8 * x ** 6));
		expect(rel(erfc(x), asym)).toBeLessThan(1e-9);
	});
});

describe('stats: 管理図の係数', () => {
	// d2 = ∫ (1 − Φ(x)ⁿ − (1 − Φ(x))ⁿ) dx（範囲の期待値の定義）
	function d2Integral(n: number): number {
		const a = -10;
		const b = 10;
		const steps = 4000;
		const h = (b - a) / steps;
		let s = 0;
		for (let i = 0; i <= steps; i++) {
			const x = a + i * h;
			const p = normalCdf(x);
			const f = 1 - p ** n - (1 - p) ** n;
			s += (i === 0 || i === steps ? 1 : i % 2 === 1 ? 4 : 2) * f;
		}
		return s * h / 3;
	}

	test('d2 が定義の積分と 3 桁で合う', () => {
		for (let n = 2; n <= 10; n++) {
			expect(Math.abs(CONTROL_CHART_CONSTANTS[n].d2 - d2Integral(n))).toBeLessThan(6e-4);
		}
	});

	test('A2 = 3/(d2√n) が表の丸めの幅で合う', () => {
		for (let n = 2; n <= 10; n++) {
			const c = CONTROL_CHART_CONSTANTS[n];
			expect(Math.abs(c.A2 - 3 / (c.d2 * Math.sqrt(n)))).toBeLessThan(1.5e-3);
		}
	});

	test('D3 = max(0, 1 − 3d3/d2)・D4 = 1 + 3d3/d2 が D3 + D4 = 2（D3 > 0 のとき）', () => {
		for (let n = 2; n <= 10; n++) {
			const c = CONTROL_CHART_CONSTANTS[n];
			if (c.D3 > 0) expect(Math.abs(c.D3 + c.D4 - 2)).toBeLessThan(1.5e-3);
			else expect(c.D4).toBeGreaterThanOrEqual(2);
		}
	});
});

describe('stats: 読み取り', () => {
	test('行が群、, と空白で区切る', () => {
		expect(readGroups('1, 2 3\n4,5,6\n\n7 8 9')).toEqual([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
		expect(readGroups('1 2;3 4')).toEqual([[1, 2], [3, 4]]);
		expect(readGroups('1 x 3')).toBeNull();
		expect(readGroups('1e400')).toBeNull();
		expect(readGroups('-1.5 .5 +2e-3')).toEqual([[-1.5, 0.5, 0.002]]);
	});

	test('標本標準偏差', () => {
		expect(sampleStd([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(Math.sqrt(32 / 7), 14);
		expect(Number.isNaN(sampleStd([1]))).toBe(true);
	});
});
