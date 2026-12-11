/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM（mech.5 の材料力学）$[beam] / $[mohr] / $[truss] / $[buckling] の試験。
// 期待値は教科書の式（手で計算したもの）

import { describe, expect, test } from 'vitest';
import { parseBeam, solveBeam } from '@/utility/beam.js';
import { mohr, parseMohr } from '@/utility/mohr.js';
import { TrussUnstableError, parseTruss, solveTruss } from '@/utility/truss.js';
import { buckling, parseBuckling } from '@/utility/buckling.js';
import { SingularError, solveDense, symmetricEigen } from '@/utility/mech-linear.js';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);

describe('連立方程式と固有値', () => {
	test('密な行列', () => {
		const x = solveDense([[2, 1], [1, 3]], [3, 5]);
		expect(x[0]).toBeCloseTo(0.8, 12);
		expect(x[1]).toBeCloseTo(1.4, 12);
		expect(() => solveDense([[1, 2], [2, 4]], [1, 2])).toThrow(SingularError);
	});
	test('対称行列の固有値（ヤコビ法）', () => {
		const { values, vectors } = symmetricEigen([[2, 1, 0], [1, 2, 1], [0, 1, 2]]);
		// 2 − √2, 2, 2 + √2
		expect(values[0]).toBeCloseTo(2 - Math.SQRT2, 10);
		expect(values[1]).toBeCloseTo(2, 10);
		expect(values[2]).toBeCloseTo(2 + Math.SQRT2, 10);
		const v = vectors[0];
		expect(Math.abs(v[0])).toBeCloseTo(0.5, 8);
		expect(Math.abs(v[1])).toBeCloseTo(Math.SQRT1_2, 8);
	});
});

describe('$[beam]', () => {
	test('書き方', () => {
		const p = parseBeam('simple L=6 P=10@3,5@4.5 w=2 EI=2000');
		expect(p?.support).toBe('simple');
		expect(p?.points).toEqual([{ p: 10, x: 3 }, { p: 5, x: 4.5 }]);
		expect(p?.distributed).toEqual([{ w: 2, x0: 0, x1: 6 }]);
		expect(parseBeam('cantilever L=2 P=5')?.points).toEqual([{ p: 5, x: 2 }]);
		expect(parseBeam('simple L=6 w=2@1-4')?.distributed).toEqual([{ w: 2, x0: 1, x1: 4 }]);
		expect(parseBeam('simple L=8 at=0,6 P=1@8')?.at).toEqual([0, 6]);
	});
	test('読めない・範囲の外', () => {
		for (const s of ['', 'simple', 'simple L=0', 'simple L=-1', 'simple L=NaN', 'simple L=Infinity', 'simple L=6 P=1@7', 'simple L=6 w=2@4-1',
			'hinge L=6', 'cantilever L=6 at=0,3', 'simple L=6 EI=0', `simple L=6 P=${Array(12).fill('1@1').join(',')}`, 'simple L=1e9']) {
			expect(parseBeam(s)).toBeNull();
		}
	});
	test('単純支持・等分布: M = wL²/8、δ = 5wL⁴/(384EI)', () => {
		const r = solveBeam(parseBeam('simple L=6 w=2 EI=2000')!);
		expect(r.maxMoment.v).toBeCloseTo(2 * 36 / 8, 6);
		expect(r.maxMoment.x).toBeCloseTo(3, 6);
		expect(rel(-r.maxDeflection.v, 5 * 2 * 6 ** 4 / (384 * 2000) * 1000)).toBeLessThan(1e-6);
		expect(r.reactions.map(x => x.force)).toEqual([expect.closeTo(6, 6), expect.closeTo(6, 6)]);
		expect(Math.abs(r.maxShear.v)).toBeCloseTo(6, 6);
	});
	test('片持ち・先端の集中荷重: M = −PL、δ = PL³/(3EI)', () => {
		const r = solveBeam(parseBeam('cantilever L=2 P=5 EI=1000')!);
		expect(r.maxMoment.v).toBeCloseTo(-10, 6);
		expect(r.maxMoment.x).toBeCloseTo(0, 6);
		expect(rel(-r.maxDeflection.v, 5 * 8 / 3000 * 1000)).toBeLessThan(1e-6);
		expect(r.reactions[0].force).toBeCloseTo(5, 6);
		expect(r.reactions[0].moment).toBeCloseTo(10, 6);
		expect(r.indeterminate).toBe(false);
	});
	test('両端固定・等分布: 端の M = −wL²/12、中央 wL²/24', () => {
		const r = solveBeam(parseBeam('fixed L=4 w=3')!);
		expect(r.indeterminate).toBe(true);
		const at = (x: number) => r.moment.find(([xx]) => Math.abs(xx - x) < 1e-9)![1];
		expect(at(0)).toBeCloseTo(-3 * 16 / 12, 6);
		expect(at(2)).toBeCloseTo(3 * 16 / 24, 6);
		// EI が無いときは EI·δ [kN·m³]: wL⁴/(384)
		expect(rel(-r.maxDeflection.v, 3 * 256 / 384)).toBeLessThan(1e-6);
	});
	test('一端固定他端支持・等分布: 支点の反力 3wL/8', () => {
		const r = solveBeam(parseBeam('propped L=5 w=4')!);
		expect(r.reactions[1].force).toBeCloseTo(3 * 4 * 5 / 8, 6);
	});
	test('集中モーメント: 単純支持の中央に反時計回りの M0、反力は左が上向き M0/L', () => {
		const r = solveBeam(parseBeam('simple L=4 M=8@2')!);
		expect(r.reactions[0].force).toBeCloseTo(2, 6);
		expect(r.reactions[1].force).toBeCloseTo(-2, 6);
		expect(Math.abs(r.maxMoment.v)).toBeCloseTo(4, 6);
	});
});

describe('$[mohr]', () => {
	test('主応力と向き', () => {
		const r = mohr(parseMohr('sx=80 sy=-20 txy=30')!);
		expect(r.center).toBeCloseTo(30, 10);
		expect(r.radius).toBeCloseTo(Math.hypot(50, 30), 10);
		expect(r.s1).toBeCloseTo(30 + Math.hypot(50, 30), 10);
		expect(r.thetaP).toBeCloseTo(0.5 * Math.atan2(60, 100) * 180 / Math.PI, 10);
		expect(r.mises).toBeCloseTo(Math.sqrt(6400 + 1600 + 400 + 2700), 10);
	});
	test('並べる書き方と、読めないもの', () => {
		expect(parseMohr('80 -20 30')).toEqual({ sx: 80, sy: -20, txy: 30, unit: 'MPa' });
		expect(parseMohr('sx=10')).toEqual({ sx: 10, sy: 0, txy: 0, unit: 'MPa' });
		for (const s of ['80 -20', 'a b c', '80 x 30', 'sx=a', 'sx=1e10', 'sx=1 unit=foo', 'sx=NaN']) expect(parseMohr(s)).toBeNull();
	});
	test('純粋せん断は 45°', () => {
		const r = mohr(parseMohr('txy=50')!);
		expect(r.s1).toBeCloseTo(50, 10);
		expect(r.s2).toBeCloseTo(-50, 10);
		expect(r.thetaP).toBeCloseTo(45, 10);
	});
});

describe('$[truss]', () => {
	test('三角形のトラス: 頂点の鉛直荷重', () => {
		// 底辺 4 m、高さ 3 m の二等辺三角形。頂点に 10 kN 下向き → 斜材は圧縮 10/(2 sin θ)、下弦は引張
		const m = parseTruss('n=0,0;4,0;2,3 m=1-2,2-3,3-1 pin=1 roll=2 load=3,0,-10')!;
		const r = solveTruss(m);
		const sin = 3 / Math.hypot(2, 3);
		const cos = 2 / Math.hypot(2, 3);
		const diag = -10 / (2 * sin);
		expect(r.forces[1]).toBeCloseTo(diag, 8);
		expect(r.forces[2]).toBeCloseTo(diag, 8);
		expect(r.forces[0]).toBeCloseTo(-diag * cos, 8);
		expect(r.reactions.find(x => x.node === 0)!.ry).toBeCloseTo(5, 8);
		expect(r.degree).toBe(0);
	});
	test('ワーレントラスはつり合う（反力の和 = 荷重の和）', () => {
		const m = parseTruss('warren panels=4 span=12 h=3 P=10')!;
		const r = solveTruss(m);
		const sum = r.reactions.reduce((s, x) => s + x.ry, 0);
		expect(sum).toBeCloseTo(30, 6);
		expect(r.degree).toBe(0);
		expect(parseTruss('pratt panels=6')).not.toBeNull();
		expect(solveTruss(parseTruss('howe panels=6')!).degree).toBe(0);
	});
	test('支えが足りないと不安定', () => {
		expect(() => solveTruss(parseTruss('n=0,0;4,0;2,3 m=1-2,2-3,3-1 roll=1,2 load=3,0,-10')!)).toThrow(TrussUnstableError);
		// 四角形（斜材なし）は機構
		expect(() => solveTruss(parseTruss('n=0,0;2,0;2,2;0,2 m=1-2,2-3,3-4,4-1 pin=1 roll=2 load=3,1,0')!)).toThrow(TrussUnstableError);
	});
	test('読めない・上限', () => {
		for (const s of ['', 'n=0,0', 'n=0,0;1,0 m=1-3', 'n=0,0;1,0 m=1-1', 'n=0,0;1,0 m=1-2,2-1', 'n=0,0;0,0 m=1-2', 'n=0,0;1,0 m=1-2 pin=3',
			`n=${Array.from({ length: 41 }, (_, i) => `${i},0`).join(';')} m=1-2`, 'warren panels=40', 'n=0,0;1,0 m=1-2 EA=-1']) {
			expect(parseTruss(s)).toBeNull();
		}
	});
});

describe('$[buckling]', () => {
	test('オイラー: 両端回転の丸棒', () => {
		const p = parseBuckling('L=1000 d=20 E=206 sy=245')!;
		const r = buckling(p);
		const I = Math.PI * 20 ** 4 / 64;
		expect(r.slenderness).toBeCloseTo(1000 / 5, 8);
		expect(r.formula).toBe('euler');
		expect(r.load).toBeCloseTo(Math.PI ** 2 * 206000 * I / 1000 ** 2 / 1000, 8);
	});
	test('ジョンソン: 短い柱', () => {
		const r = buckling(parseBuckling('L=200 d=20 E=206 sy=245 end=fixed')!);
		expect(r.formula).toBe('johnson');
		const lam = 0.5 * 200 / 5;
		expect(r.sigmaCr).toBeCloseTo(245 - 245 ** 2 / (4 * Math.PI ** 2 * 206000) * lam ** 2, 8);
		// 境目でオイラーとジョンソンは同じ値（σy/2）
		const lc = r.transition;
		expect(Math.PI ** 2 * 206000 / lc ** 2).toBeCloseTo(245 / 2, 8);
	});
	test('断面と読めないもの', () => {
		expect(buckling(parseBuckling('L=1000 rect=30x10')!).inertia).toBeCloseTo(30 * 1000 / 12, 8);
		expect(buckling(parseBuckling('L=1000 pipe=30x2 K=0.7')!).slenderness).toBeGreaterThan(0);
		for (const s of ['L=1000', 'd=20', 'L=1000 d=0', 'L=1000 pipe=30x20', 'L=1000 d=20 end=foo', 'L=1000 d=20 K=0', 'L=1000 d=20 E=-1']) {
			expect(parseBuckling(s)).toBeNull();
		}
	});
});
