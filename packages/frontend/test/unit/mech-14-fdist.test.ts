/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { betaRegularized, FDIST_DOF_MAX, fTail, lnBetaHalf, lnGammaHalf } from '@/utility/fdist.js';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('fdist: ガンマ関数とベータ関数（半整数）', () => {
	test('Γ(n) = (n−1)!、Γ(1/2) = √π、Γ(5/2) = 3√π/4', () => {
		expect(lnGammaHalf(1)).toBe(0);
		expect(Math.exp(lnGammaHalf(5))).toBeCloseTo(24, 10);
		expect(rel(Math.exp(lnGammaHalf(0.5)), Math.sqrt(Math.PI))).toBeLessThan(1e-15);
		expect(rel(Math.exp(lnGammaHalf(2.5)), 0.75 * Math.sqrt(Math.PI))).toBeLessThan(1e-14);
		// Γ(171) はあふれる大きさ。ln で持てている（Stirling の式と照らす）
		const n = 171;
		const stirling = (n - 0.5) * Math.log(n) - n + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * n) - 1 / (360 * n ** 3);
		expect(rel(lnGammaHalf(n), stirling)).toBeLessThan(1e-13);
	});

	test('B(1/2,1/2) = π、B(1,b) = 1/b', () => {
		expect(rel(Math.exp(lnBetaHalf(0.5, 0.5)), Math.PI)).toBeLessThan(1e-14);
		expect(rel(Math.exp(lnBetaHalf(1, 7)), 1 / 7)).toBeLessThan(1e-14);
	});

	test('半整数でない・範囲の外は NaN', () => {
		expect(Number.isNaN(lnGammaHalf(0.3))).toBe(true);
		expect(Number.isNaN(lnGammaHalf(0))).toBe(true);
		expect(Number.isNaN(lnGammaHalf(-1))).toBe(true);
		expect(Number.isNaN(lnGammaHalf(NaN))).toBe(true);
	});
});

describe('fdist: 不完全ベータ関数', () => {
	test('I_x(1,b) = 1 − (1−x)^b、I_x(a,1) = x^a', () => {
		for (const x of [0.01, 0.2, 0.5, 0.8, 0.99]) {
			expect(betaRegularized(x, 1, 3)).toBeCloseTo(1 - (1 - x) ** 3, 14);
			expect(betaRegularized(x, 2.5, 1)).toBeCloseTo(x ** 2.5, 14);
		}
	});

	test('I_{1/2}(a,a) = 1/2 と対称性 I_x(a,b) = 1 − I_{1−x}(b,a)', () => {
		for (const a of [0.5, 1, 3.5, 20, 100]) expect(betaRegularized(0.5, a, a)).toBeCloseTo(0.5, 12);
		for (const x of [0.05, 0.3, 0.7]) {
			expect(betaRegularized(x, 2.5, 4) + betaRegularized(1 - x, 4, 2.5)).toBeCloseTo(1, 14);
		}
	});

	test('端', () => {
		expect(betaRegularized(0, 2, 3)).toBe(0);
		expect(betaRegularized(1, 2, 3)).toBe(1);
		expect(Number.isNaN(betaRegularized(NaN, 2, 3))).toBe(true);
	});
});

describe('fdist: F 分布の上側の確率', () => {
	test('d1 = 2 の閉じた形 P(F > f) = (1 + 2f/d2)^{−d2/2}', () => {
		for (const d2 of [1, 2, 3, 7, 30, 200]) {
			for (const f of [0.01, 0.5, 1, 3, 10, 50]) {
				const exact = (1 + 2 * f / d2) ** (-d2 / 2);
				expect(rel(fTail(f, 2, d2), exact)).toBeLessThan(1e-12);
			}
		}
	});

	test('d1 = d2 = 1 の閉じた形 P(F > f) = 1 − (2/π) atan(√f)', () => {
		for (const f of [0.001, 0.1, 1, 4, 100, 1e4]) {
			const exact = 1 - (2 / Math.PI) * Math.atan(Math.sqrt(f));
			expect(rel(fTail(f, 1, 1), exact)).toBeLessThan(1e-12);
		}
	});

	test('よく知られた臨界値', () => {
		expect(fTail(7.7086, 1, 4)).toBeCloseTo(0.05, 4);
		expect(fTail(5.1433, 2, 6)).toBeCloseTo(0.05, 4);
		expect(fTail(11.259, 1, 8)).toBeCloseTo(0.01, 4);
		// 自由度の大きい側（F_0.05(10, 20) ≈ 2.3479）
		expect(fTail(2.3479, 10, 20)).toBeCloseTo(0.05, 4);
	});

	test('f について単調に減る', () => {
		for (const [d1, d2] of [[1, 1], [3, 5], [7, 2], [50, 120]]) {
			let prev = 1;
			for (let f = 0.05; f < 40; f *= 1.3) {
				const p = fTail(f, d1, d2);
				expect(p).toBeLessThanOrEqual(prev + 1e-15);
				expect(p).toBeGreaterThanOrEqual(0);
				prev = p;
			}
		}
	});

	test('端と範囲の外', () => {
		expect(fTail(0, 3, 4)).toBe(1);
		expect(fTail(-2, 3, 4)).toBe(1);
		expect(fTail(Infinity, 3, 4)).toBe(0);
		expect(fTail(1e8, 3, 4)).toBeLessThan(1e-9);
		expect(fTail(1e300, 3, 4)).toBeLessThan(1e-200);
		expect(Number.isNaN(fTail(NaN, 3, 4))).toBe(true);
		expect(Number.isNaN(fTail(1, 0, 4))).toBe(true);
		expect(Number.isNaN(fTail(1, 2.5, 4))).toBe(true);
		expect(Number.isNaN(fTail(1, 3, FDIST_DOF_MAX + 1))).toBe(true);
		expect(Number.isFinite(fTail(1.1, FDIST_DOF_MAX, FDIST_DOF_MAX))).toBe(true);
	});
});

describe('fdist: 裏返しの行き来', () => {
	test('x と 1 − x の丸めで両方の条件が成り立つ組でも止まる', () => {
		const p = fTail(2.6842105263157894, 1, 17);
		expect(Number.isFinite(p)).toBe(true);
		expect(p).toBeGreaterThan(0);
		expect(p).toBeLessThan(1);
		for (let d1 = 1; d1 <= 60; d1++) {
			for (let d2 = 1; d2 <= 60; d2++) {
				for (const f of [0.05, 0.5, 1, 2.6842105263157894, 4, 30]) {
					const q = fTail(f, d1, d2);
					expect(q >= 0 && q <= 1).toBe(true);
				}
			}
		}
	});
});
