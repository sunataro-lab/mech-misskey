/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 線形時不変の系の共通の芯（lti.ts）の試験（Mech-Misskey 2026.12.0-mech.7）

import { describe, expect, test } from 'vitest';
import { c2dTustin, c2dZoh, charPoly, expm, polyFromRoots, polyOfMatrix, scaledRoots, simulateContinuous, solveMat, ssToTf, tfToSs, zoh } from '@/utility/lti.js';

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

describe('桁の離れた系（釣り合わせと尺度合わせ）', () => {
	/** 1/(s+p)^n のステップ応答の解析解 1 − e^{−pt} Σ_{k<n} (pt)^k/k!（DC ゲイン 1/pⁿ で割った値） */
	function stepNorm(p: number, n: number, t: number): number {
		let s = 0;
		let term = 1;
		for (let k = 0; k < n; k++) {
			s += term;
			term *= p * t / (k + 1);
		}
		return 1 - Math.exp(-p * t) * s;
	}

	test('1/(s+p)^n の ZOH の離散の応答が解析解に一致（n 4〜6、p 100〜1000）', () => {
		for (const [n, p, t] of [[4, 1000, 0.0001], [5, 300, 0.001], [6, 100, 0.001], [6, 1000, 0.0002]]) {
			const den = polyFromRoots(Array.from({ length: n }, (): [number, number] => [-p, 0]));
			const ss = tfToSs({ num: [1], den });
			const steps = 50;
			const r = simulateContinuous(ss, t, steps, 1)!;
			const dc = 1 / p ** n;
			for (const k of [10, 25, 50]) {
				expect(Math.abs(r.y[k] / dc - stepNorm(p, n, k * t))).toBeLessThan(1e-8);
			}
			// 離散の極は e^{−pT}。n 重根は係数の丸め ε から ε^{1/n}（6 重根で約 2.5e-3）ほど散るので、相対 5e-3 で比べる
			const g = c2dZoh({ num: [1], den }, t)!;
			for (const [re, im] of scaledRoots(g.den)) {
				expect(Math.abs(Math.hypot(re, im) / Math.exp(-p * t) - 1)).toBeLessThan(5e-3);
			}
		}
	});

	test('(s + 1000)^6 の根は −1000 のまわり（係数の桁が 18 離れる）', () => {
		const roots = scaledRoots(polyFromRoots(Array.from({ length: 6 }, (): [number, number] => [-1000, 0])));
		expect(roots.length).toBe(6);
		// 6 重根なので根は (ε)^{1/6} ほど散る。実部の平均は −1000 に近く、どれも左半面
		const mean = roots.reduce((s, r) => s + r[0], 0) / 6;
		expect(Math.abs(mean + 1000)).toBeLessThan(1);
		for (const r of roots) expect(Math.hypot(r[0] + 1000, r[1])).toBeLessThan(20);
	});

	test('定数の係数がサブノーマルでも数を返す（尺度合わせがあふれるとき）', () => {
		const roots = scaledRoots([-2.6e-320, 0, 0, 0, 0, 0, 1]);
		expect(roots.length).toBe(6);
		for (const [re, im] of roots) expect(Number.isFinite(re) && Number.isFinite(im)).toBe(true);
	});

	test('0 の根を取り出す', () => {
		expect(scaledRoots([0, 0, 2, 1]).map(r => Math.round(r[0] * 1e9) / 1e9)).toEqual([0, 0, -2]);
	});

	test('成分の桁が離れているだけの行列は特異と見なさない', () => {
		const x = solveMat([[1, 0], [0, 1e-20]], [[1], [1]])!;
		expect(x[1][0]).toBeCloseTo(1e20, -6);
		expect(solveMat([[1, 2], [2, 4]], [[1], [1]])).toBeNull();
	});
});
