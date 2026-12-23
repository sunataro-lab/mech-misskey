/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2026.12.0-mech.5 の版全体の審査で見つかった所の試験

import { describe, expect, test } from 'vitest';
import { autoFrequencyRange, bode, parseTransferFunction } from '@/utility/control.js';
import { parseCam, solveCam } from '@/utility/cam.js';
import { eigen } from '@/utility/mech-matrix.js';
import { formatUse } from '@/utility/bridge.js';
import { formatLoadFactor } from '@/utility/laminate-puzzles.js';

const margins = (src: string) => {
	const tf = parseTransferFunction(src)!;
	return bode(tf, autoFrequencyRange(tf));
};

describe('ボード線図のゲイン余裕', () => {
	test.each([
		['10/(s^2-1)', 10],
		['20/(s^2-9.81)', 20 / 9.81],
		['15/(s^2-4)', 15 / 4],
		['0.3/(s^2-2)', 0.15],
	])('位相がずっと −180° の %s は、ω = 0 の大きさから出す', (src, dc) => {
		const { gainMargin } = margins(src);
		expect(gainMargin?.w).toBe(0);
		expect(gainMargin?.db).toBeCloseTo(-20 * Math.log10(dc), 9);
	});

	test('ω = 0 で負の実数になる 1 次の系（閉ループの極は s = −1 + K）', () => {
		// −K/(s+1) に負帰還をかけると、K = 1 が安定の限界
		expect(margins('-0.5/(s+1)').gainMargin?.db).toBeCloseTo(20 * Math.log10(2), 9);
	});

	test('原点に極があって位相がずっと −180° の 1/s^2 は、余裕が決まらない', () => {
		expect(margins('1/s^2').gainMargin).toBeNull();
	});

	test('虚軸の上の極が等間隔の標本に当たっても −∞', () => {
		for (const w of [0.1, 1, 10, 100]) {
			for (const p of [0.2, 1, 5, 10, 50]) {
				// 位相は極の手前で −atan(1/p)、先で −180° − atan(1/p)。必ず −180° をまたぐ
				const src = `1/((s^2+${w * w})(s+${p * w}))`;
				expect([src, margins(src).gainMargin?.db]).toEqual([src, -Infinity]);
			}
		}
	});

	test('−∞ と有限の交差があれば −∞ を出す（右半面に開ループの極が無いとき）', () => {
		expect(margins('1000000/((s^2+1)(s+10)^5)').gainMargin?.db).toBe(-Infinity);
	});

	test('−∞ と出すときも、位相余裕は全部の交差から選ぶ', () => {
		// |G| = 1 は (ω² − 1)·√(ω² + 100) = 10 の正の根。位相は極の先なので −180° − atan(ω/10)
		const { gainMargin, phaseMargin } = margins('10/((s^2+1)(s+10))');
		expect(gainMargin?.db).toBe(-Infinity);
		const w = phaseMargin!.w;
		expect(Math.abs(w * w - 1) * Math.hypot(w, 10)).toBeCloseTo(10, 6);
		expect(phaseMargin!.deg).toBeCloseTo((w < 1 ? 180 : 0) - Math.atan(w / 10) * 180 / Math.PI, 6);
		expect(Math.abs(phaseMargin!.deg)).toBeLessThan(10);
	});

	test('右半面の零点の所を、虚軸の上の極と取り違えない', () => {
		const { gainMargin } = margins('6.5(s^2-2.4s+36)/((s+17.5)(s+15.4))');
		// 閉ループの分母 (1 + 6.5K)s² + (32.9 − 15.6K)s + … の s の係数が 0 になるゲイン
		expect(gainMargin?.db).toBeCloseTo(20 * Math.log10(32.9 / 15.6), 6);
	});

	test('ふつうの系は今までどおり', () => {
		// 1/(s(s+1)(s+2)): ω = √2 で |G| = 1/6
		const { gainMargin } = margins('1/(s(s+1)(s+2))');
		expect(gainMargin?.w).toBeCloseTo(Math.SQRT2, 6);
		expect(gainMargin?.db).toBeCloseTo(20 * Math.log10(6), 6);
	});
});

describe('板カムの計算の手間', () => {
	test('狭い区間に点を足す最悪の形でも、続けて 5 回で 1 秒以内', () => {
		const input = parseCam('uniform h=721.145 rise=0.01817 top=98.83875 fall=3.97465 rb=1766.0941 rr=0.45331 e=0')!;
		const start = performance.now();
		for (let i = 0; i < 5; i++) expect(solveCam(input).outline.length).toBeGreaterThan(100);
		expect(performance.now() - start).toBeLessThan(1000);
	});
});

describe('行列の固有値: とても大きい・小さい成分', () => {
	test.each([1e200, 1e154, 1, 1e-170])('[[1,2],[3,4]] × %s', (k) => {
		const { values } = eigen([[k, 2 * k], [3 * k, 4 * k]]);
		// (5 ± √33)/2
		expect(values[0].re / k).toBeCloseTo((5 - Math.sqrt(33)) / 2, 12);
		expect(values[1].re / k).toBeCloseTo((5 + Math.sqrt(33)) / 2, 12);
	});

	test('対称でも同じ', () => {
		const { values, vectors } = eigen([[2e200, 1e200], [1e200, 2e200]]);
		expect(values.map(v => v.re / 1e200)).toEqual([expect.closeTo(1, 12), expect.closeTo(3, 12)]);
		expect(vectors?.[1][0]).toBeCloseTo(Math.SQRT1_2, 12);
	});
});

describe('倍率と使用率の表示の丸め', () => {
	test('ちょうど 2 桁の値は、丸めの誤差で動かない', () => {
		expect([1.1, 1.15, 2.3].map(formatUse)).toEqual(['1.10', '1.15', '2.30']);
		expect([0.29, 0.57, 0.58].map(formatLoadFactor)).toEqual(['0.29', '0.57', '0.58']);
	});

	test('1 をわずかに外れた値は 1.00 と出さない', () => {
		expect(formatUse(1 + 1e-12)).toBe('1.01');
		expect(formatLoadFactor(1 - 1e-12)).toBe('0.99');
		expect([formatUse(1), formatLoadFactor(1)]).toEqual(['1.00', '1.00']);
	});
});
