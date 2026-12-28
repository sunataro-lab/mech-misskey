/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 点を引っ張って決める翼型（CST の 3 次）の試験

import { describe, expect, test } from 'vitest';
import type { FourPoints } from '@/utility/wing-shape.js';
import { naca4Params, naca4Shape } from '@/utility/naca4.js';
import { solveAirfoil, solveNodes, surfaceAt } from '@/utility/panel.js';
import {
	DEFAULT_LOWER, DEFAULT_UPPER, HANDLE_X, cstCoefficients, cstHeight, measureSection, sectionFromPoints, sectionNodes, sectionProblem,
} from '@/utility/wing-shape.js';

const DEG = Math.PI / 180;
const section = (u: FourPoints, l: FourPoints) => sectionFromPoints(u, l);
const flip = (p: FourPoints) => p.map(v => -v) as unknown as FourPoints;

/** 折れ線の高さを x で読む */
function heightAt(pts: [number, number][], x: number): number {
	const i = pts.findIndex(p => p[0] >= x);
	const [a, b] = [pts[i - 1], pts[i]];
	return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
}

describe('係数', () => {
	test('曲線は 4 つの点を通る', () => {
		const p: FourPoints = [0.05, 0.12, 0.03, 0.04];
		const a = cstCoefficients(p);
		HANDLE_X.forEach((x, i) => expect(cstHeight(a, x)).toBeCloseTo(p[i], 12));
	});

	test('形の関数が 1 なら係数は 4 つとも 1（y = √x (1 − x)）', () => {
		const a = cstCoefficients(HANDLE_X.map(x => Math.sqrt(x) * (1 - x)) as unknown as FourPoints);
		a.forEach(v => expect(v).toBeCloseTo(1, 12));
	});

	test('形の関数が x なら、係数は 0・1/3・2/3・1（バーンスタイン多項式の 1 次の再現）', () => {
		const a = cstCoefficients(HANDLE_X.map(x => x * Math.sqrt(x) * (1 - x)) as unknown as FourPoints);
		[0, 1 / 3, 2 / 3, 1].forEach((v, i) => expect(a[i]).toBeCloseTo(v, 12));
	});
});

describe('輪郭', () => {
	test('後縁から下面・前縁・上面を通って、後縁へ戻って閉じる', () => {
		const n = sectionNodes(section(DEFAULT_UPPER, DEFAULT_LOWER));
		expect(n).toHaveLength(81);
		expect(n[0]).toEqual([1, 0]);
		expect(n[80]).toEqual([1, 0]);
		expect(n[40]).toEqual([0, 0]);
		expect(n[20][1]).toBeLessThan(0);
		expect(n[60][1]).toBeGreaterThan(0);
	});

	test('初めの形は NACA 2412 に近い（輪郭のずれは翼弦の 0.2% 以内、揚力とモーメントも近い）', () => {
		const s = section(DEFAULT_UPPER, DEFAULT_LOWER);
		const naca = naca4Shape(naca4Params('2412')!, 2000);
		for (let x = 0.005; x < 1; x += 0.005) {
			expect(Math.abs(cstHeight(s.upper, x) - heightAt(naca.upper, x))).toBeLessThan(0.002);
			expect(Math.abs(cstHeight(s.lower, x) - heightAt(naca.lower, x))).toBeLessThan(0.002);
		}
		const a = solveNodes(sectionNodes(s));
		const b = solveAirfoil(naca4Params('2412')!);
		expect(Math.abs(a.alphaZeroLift - b.alphaZeroLift)).toBeLessThan(0.15 * DEG);
		expect(Math.abs(surfaceAt(a, 0.07).cl - surfaceAt(b, 0.07).cl)).toBeLessThan(0.02);
	});

	test('上下が対称なら、迎角 0 で揚力 0、反対の迎角で揚力の符号だけが変わる', () => {
		const s = section(DEFAULT_UPPER, flip(DEFAULT_UPPER));
		const sol = solveNodes(sectionNodes(s));
		expect(surfaceAt(sol, 0).cl).toBeCloseTo(0, 9);
		expect(surfaceAt(sol, 0.1).cl).toBeCloseTo(-surfaceAt(sol, -0.1).cl, 9);
	});
});

describe('測る', () => {
	test('NACA 2412 の点から作った形で、厚み 12%（30% の所）、キャンバー 2%（40% の所）', () => {
		const m = measureSection(section(DEFAULT_UPPER, DEFAULT_LOWER));
		expect(m.thickness).toBeCloseTo(0.12, 2);
		expect(m.thicknessAt).toBeCloseTo(0.3, 1);
		expect(m.camber).toBeCloseTo(0.02, 2);
		expect(m.camberAt).toBeCloseTo(0.4, 1);
	});

	test('y = ±0.1 √x (1 − x): 最大の厚みは x = 1/3 で 0.2 × 2/(3√3)、面積は 0.2 × 4/15', () => {
		const p = HANDLE_X.map(x => 0.1 * Math.sqrt(x) * (1 - x)) as unknown as FourPoints;
		const m = measureSection(section(p, flip(p)));
		expect(m.thickness).toBeCloseTo(0.2 * 2 / (3 * Math.sqrt(3)), 6);
		expect(m.thicknessAt).toBeCloseTo(1 / 3, 3);
		expect(m.camber).toBeCloseTo(0, 12);
		expect(m.area).toBeCloseTo(0.2 * 4 / 15, 4);
	});

	test('下に反った形のキャンバーは負', () => {
		expect(measureSection(section(flip(DEFAULT_LOWER), flip(DEFAULT_UPPER))).camber).toBeCloseTo(-0.02, 2);
	});
});

describe('飛ばせない形', () => {
	const at = (k: number) => HANDLE_X.map(x => k * Math.sqrt(x) * (1 - x)) as unknown as FourPoints;
	// 厚みは 2k × 2/(3√3) = 0.7698 k
	test.each([
		['薄すぎる', at(0.05), at(-0.05), 'thin'],
		['4% を少し超える', at(0.0525), at(-0.0525), null],
		['30% を少し下回る', at(0.389), at(-0.389), null],
		['厚すぎる', at(0.395), at(-0.395), 'thick'],
		['真ん中で交わる', [0.05, 0, 0, 0.03], [-0.03, 0.03, 0.03, -0.01], 'cross'],
		['前縁が裏返る', [-0.03, 0.08, 0.06, 0.03], [0.03, -0.04, -0.03, -0.01], 'nose'],
		['後縁で入れ替わる', [0.04, 0.08, 0.06, -0.01], [-0.03, -0.04, -0.03, 0.02], 'tail'],
		['初めの形', DEFAULT_UPPER, DEFAULT_LOWER, null],
	] as const)('%s', (_, u, l, want) => {
		expect(sectionProblem(section(u, l))).toBe(want);
	});
});
