/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 線形時不変の系の共通の芯（lti.ts）の試験（Mech-Misskey 2026.12.0-mech.7）

import { describe, expect, test } from 'vitest';
import { c2dTustin, c2dZoh, charPoly, expm, polyFromRoots, polyOfMatrix, simulateContinuous, ssToTf, tfToSs, zoh } from '@/utility/lti.js';

/** 分母の最高次の係数で割ってそろえる */
function monic(tf: { num: number[]; den: number[] }): { num: number[]; den: number[] } {
	const lead = tf.den[tf.den.length - 1];
	return { num: tf.num.map(c => c / lead), den: tf.den.map(c => c / lead) };
}

describe('行列の指数関数', () => {
	test('対角の行列は成分ごとの e^x', () => {
		const e = expm([[1, 0], [0, -2]])!;
		expect(e[0][0]).toBeCloseTo(Math.E, 13);
		expect(e[1][1]).toBeCloseTo(Math.exp(-2), 14);
		expect(e[0][1]).toBe(0);
	});

	test('べき零の行列 [[0, t], [0, 0]] は [[1, t], [0, 1]]', () => {
		const e = expm([[0, 3.5], [0, 0]])!;
		expect(e).toEqual([[1, 3.5], [0, 1]]);
	});

	test('回転の行列（ノルムが大きくスケーリングと二乗を通る）', () => {
		const w = 20;
		const e = expm([[0, w], [-w, 0]])!;
		expect(e[0][0]).toBeCloseTo(Math.cos(w), 10);
		expect(e[0][1]).toBeCloseTo(Math.sin(w), 10);
		expect(e[1][0]).toBeCloseTo(-Math.sin(w), 10);
	});

	test('あふれるときは null', () => {
		expect(expm([[1e6, 0], [0, 0]])).toBeNull();
		expect(expm([[Number.NaN]])).toBeNull();
	});
});

describe('離散化', () => {
	test('1 次遅れ 1/(s+a) の ZOH は (1 − e^{−aT})/(a(z − e^{−aT}))', () => {
		for (const [a, t] of [[2, 0.1], [0.5, 1], [10, 0.05]]) {
			const g = monic(c2dZoh({ num: [1], den: [a, 1] }, t)!);
			const e = Math.exp(-a * t);
			expect(g.den[0]).toBeCloseTo(-e, 12);
			expect(g.num[0]).toBeCloseTo((1 - e) / a, 12);
			expect(g.num.length).toBe(1);
		}
	});

	test('ZOH の極は e^{pT}、DC ゲインは変わらない', () => {
		// 10/((s+1)(s+5)) = 10/(s² + 6s + 5)、DC ゲイン 2
		const t = 0.2;
		const g = c2dZoh({ num: [10], den: [5, 6, 1] }, t)!;
		const { poly } = charPoly(tfToSs({ num: [10], den: [5, 6, 1] }).a);
		expect(poly).toEqual([5, 6, 1]);
		// z 平面の分母の根を、係数から確かめる: (z − e^{−T})(z − e^{−5T})
		const p1 = Math.exp(-t);
		const p2 = Math.exp(-5 * t);
		const m = monic(g);
		expect(m.den[1]).toBeCloseTo(-(p1 + p2), 12);
		expect(m.den[0]).toBeCloseTo(p1 * p2, 12);
		const at1 = (p: number[]) => p.reduce((s, c) => s + c, 0);
		expect(at1(g.num) / at1(g.den)).toBeCloseTo(2, 10);
	});

	test('Tustin の 1/(s+1) は T(z+1)/((2+T)z − (2−T))', () => {
		const t = 0.3;
		const g = monic(c2dTustin({ num: [1], den: [1, 1] }, t));
		expect(g.den[0]).toBeCloseTo(-(2 - t) / (2 + t), 13);
		expect(g.num[1]).toBeCloseTo(t / (2 + t), 13);
		expect(g.num[0]).toBeCloseTo(t / (2 + t), 13);
	});

	test('分子と分母の次数が同じなら直達項に分ける', () => {
		const ss = tfToSs({ num: [1, 2], den: [3, 1] });
		expect(ss.d).toBe(2);
		expect(ss.c).toEqual([1 - 2 * 3]);
		const back = ssToTf(ss);
		expect(back.num).toEqual([1, 2]);
		expect(back.den).toEqual([3, 1]);
	});

	test('improper は断る', () => {
		expect(() => tfToSs({ num: [0, 0, 1], den: [1, 1] })).toThrow();
		expect(() => c2dTustin({ num: [0, 0, 1], den: [1, 1] }, 0.1)).toThrow();
	});

	test('zoh の Γ: 2 重積分 1/s² で Γ = [T²/2, T]', () => {
		const z = zoh([[0, 1], [0, 0]], [0, 1], 0.4)!;
		expect(z.gamma[0]).toBeCloseTo(0.08, 14);
		expect(z.gamma[1]).toBeCloseTo(0.4, 14);
	});
});

describe('時間の応答と多項式', () => {
	test('連続のステップ応答は刻みに関係なく解析解に一致（1 − e^{−t}）', () => {
		const ss = tfToSs({ num: [1], den: [1, 1] });
		for (const dt of [0.01, 0.5]) {
			const r = simulateContinuous(ss, dt, Math.round(3 / dt), 1)!;
			const last = r.y[r.y.length - 1];
			expect(last).toBeCloseTo(1 - Math.exp(-3), 12);
		}
	});

	test('根から多項式（共役の対）と、行列への代入', () => {
		expect(polyFromRoots([[-2, 2], [-2, -2]])).toEqual([8, 4, 1]);
		const a = [[0, 1], [-2, -3]];
		// Cayley–Hamilton: 特性多項式 s² + 3s + 2 を代入すると 0
		const z = polyOfMatrix([2, 3, 1], a);
		for (const row of z) for (const v of row) expect(Math.abs(v)).toBeLessThan(1e-12);
	});
});
