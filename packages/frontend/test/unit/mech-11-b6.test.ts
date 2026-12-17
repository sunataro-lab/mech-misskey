/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.11 の総点検で直した値の試験（Mech-Misskey で追加）。utility だけを読み込む

import { describe, expect, test } from 'vitest';
import { cylinderLift } from '@/utility/fluid.js';
import { parseHx, solveHx } from '@/utility/heat-transfer.js';
import { autoTimeSpan, parseTransferFunction, polyRoots, stepResponse } from '@/utility/control.js';
import { groupRoots } from '@/utility/control-complex.js';
import { UncertaintyError, combineUncertainty, parseUncertainty } from '@/utility/uncertainty.js';
import { symmetricEigen } from '@/utility/mech-linear.js';
import { energyDrift, parseDPend } from '@/utility/double-pendulum.js';
import { gearDims, parseGear } from '@/utility/gear.js';
import { abd, failureEnvelope, firstPlyFailure, parsePlyfail, sandwichUnitWarnings } from '@/utility/composite.js';
import { parseBeam } from '@/utility/beam.js';
import { parseBuckling } from '@/utility/buckling.js';
import { parseMohr } from '@/utility/mohr.js';
import { parseTruss } from '@/utility/truss.js';
import { tillotsonPressure } from '@/utility/sph-axi.js';
import { AL_TILLOTSON } from '@/utility/sph-al6061.js';
import { FE_TILLOTSON } from '@/utility/sph-steel.js';

describe('円柱の揚力の向き', () => {
	test('Γ を反時計回りで正とすると、L′/ρ = −UΓ（Kutta–Joukowski は時計回りで正）', () => {
		expect(cylinderLift(10, 2)).toBe(-20);
		expect(cylinderLift(10, -2)).toBe(20);
	});
});

describe('熱交換器の温度の分布', () => {
	for (const UA of [200000, 1e7]) {
		test(`向流で NTU が大きくても（UA ${UA}）有限で、両端が出口の温度に合う`, () => {
			const x = parseHx(`Th=150 Tc=20 Ch=2000 Cc=1000 UA=${UA} flow=counter`)!;
			const r = solveHx(x);
			expect(r.profile.every(p => p.every(Number.isFinite))).toBe(true);
			for (let i = 1; i < r.profile.length; i++) {
				expect(r.profile[i][1]).toBeLessThanOrEqual(r.profile[i - 1][1] + 1e-9);
				expect(r.profile[i][2]).toBeLessThanOrEqual(r.profile[i - 1][2] + 1e-9);
			}
			const first = r.profile[0];
			const last = r.profile[r.profile.length - 1];
			expect(first[1]).toBeCloseTo(150, 6);
			expect(first[2]).toBeCloseTo(r.TcOut, 6);
			expect(last[1]).toBeCloseTo(r.ThOut, 6);
			expect(last[2]).toBeCloseTo(20, 6);
		});
	}
});

describe('伝達関数', () => {
	test('近い 2 つの実根（−1 と −1.05）を、大きい根（−100）があっても 1 つにまとめない', () => {
		const tf = parseTransferFunction('1/((s+1)(s+1.05)(s+100))');
		const g = groupRoots(polyRoots(tf.den));
		expect(g.length).toBe(3);
		expect(g.every(e => e.count === 1)).toBe(true);
	});

	test('ζ が小さいときの行き過ぎ量は exp(−πζ/√(1−ζ²))（ζ 0.05 で 85.4%）', () => {
		const zeta = 0.05;
		const tf = parseTransferFunction(`1/(s^2+${2 * zeta}s+1)`);
		const r = stepResponse(tf, autoTimeSpan(tf));
		expect(r.overshoot).toBeCloseTo(100 * Math.exp(-Math.PI * zeta / Math.sqrt(1 - zeta * zeta)), 0);
	});

	test('ゲインが大きくても（1e7/(s+1)）発散と見なさない', () => {
		const tf = parseTransferFunction('1e7/(s+1)');
		const r = stepResponse(tf, autoTimeSpan(tf));
		expect(r.diverged).toBe(false);
		expect(r.finalValue).toBeCloseTo(1e7, 0);
	});

	test('硬い系でも自動の時間幅は段数の上限に収まる', () => {
		const stiff = parseTransferFunction('1/((s+1000)(s+0.001))');
		expect(() => stepResponse(stiff, autoTimeSpan(stiff))).not.toThrow();
	});
});

describe('不確かさ', () => {
	test('感度が無限になる所（√x の x = 0）は数を出さずに止める', () => {
		const p = parseUncertainty('x=0±0.1 y=sqrt(x)')!;
		expect(p).not.toBeNull();
		expect(() => combineUncertainty(p)).toThrow(UncertaintyError);
	});
});

describe('対称行列の固有値', () => {
	test('値がとても小さくても収束の判定が相対で効く', () => {
		const { values } = symmetricEigen([[2e-20, 1e-20], [1e-20, 2e-20]]);
		const v = [...values].sort((a, b) => a - b);
		expect(v[0] / 1e-20).toBeCloseTo(1, 8);
		expect(v[1] / 3e-20).toBeCloseTo(1, 8);
	});
});

describe('二重振り子のエネルギーのずれ', () => {
	test('腕が水平（E0 = 0）でも (m1+m2)·g·(l1+l2) で割るので有限', () => {
		const p = parseDPend('th1=90 th2=90')!;
		const d = energyDrift(p, 1e-3, 0);
		expect(Number.isFinite(d)).toBe(true);
		expect(d).toBeCloseTo(1e-3 / ((p.m1 + p.m2) * p.g * (p.l1 + p.l2)), 12);
	});
});

describe('歯車の頂げき', () => {
	test('転位なしは 0.25m', () => {
		const r = gearDims(parseGear('m2 z20 z40')!);
		expect(r.pair!.clearance[0]).toBeCloseTo(0.5, 6);
		expect(r.pair!.clearance[1]).toBeCloseTo(0.5, 6);
	});

	test('転位の和が大きいと（x = 1, 1）歯先を短くしなければ負になる', () => {
		const r = gearDims(parseGear('m2 z20 z40 x=1,1')!);
		expect(Math.min(...r.pair!.clearance)).toBeLessThan(0);
	});
});

describe('積層の包絡線', () => {
	test('M を止めた面で切る（包絡線の点に同じ M を足すと倍率 1）', () => {
		const inp = parsePlyfail('(0/90)s mat=cfrp Nx=100 Mx=5')!;
		const r = abd(inp.lam)!;
		const env = failureEnvelope(inp.lam, r, inp.crit, inp.f12, 0, 0, 30, inp.load.M);
		const env0 = failureEnvelope(inp.lam, r, inp.crit, inp.f12, 0, 0, 30);
		expect(env.length).toBeGreaterThan(2);
		expect(env.some((p, i) => Math.abs(p[0] - env0[i][0]) > 1e-6)).toBe(true);
		const [nx, ny] = env[1];
		const fp = firstPlyFailure(inp.lam, r, { N: [nx, ny, 0], M: [0, 0, 0], dT: 0 }, inp.crit, inp.f12, { N: [0, 0, 0], M: inp.load.M })!;
		expect(fp.factor).toBeCloseTo(1, 6);
	});
});

describe('引数の読み方', () => {
	test('はり: @ を省けるのは片持ちの先端だけ', () => {
		expect(parseBeam('cantilever L=2 P=5')?.points).toEqual([{ p: 5, x: 2 }]);
		expect(parseBeam('cantilever L=2 M=5')?.moments).toEqual([{ m: 5, x: 2 }]);
		for (const s of ['simple L=6 P=10', 'L=6 P=10', 'simple L=6 M=3', 'fixed L=4 P=1', 'propped L=4 M=1']) {
			expect(parseBeam(s)).toBeNull();
		}
	});

	test('知らない名前の引数は読めないとする', () => {
		expect(parseBeam('simple L=6 P=10@3 EI=2000')).not.toBeNull();
		expect(parseBeam('simple L=6 P=10@3 E=200')).toBeNull();
		expect(parseBuckling('L=1000 d=20 foo=1')).toBeNull();
		expect(parseMohr('sx=10 sz=5')).toBeNull();
		expect(parseTruss('warren panels=4 load=3,0,-10')).toBeNull();
		expect(parseTruss('n=0,0;4,0;2,3 m=1-2,2-3,3-1 pin=1 roll=2 load=3,0,-10 panels=4')).toBeNull();
	});
});

describe('サンドイッチの単位', () => {
	test('Ef < 500 MPa・Gc < 1 MPa は GPa で入れた疑いとして知らせる', () => {
		expect(sandwichUnitWarnings({ Ef: 70000, Gc: 50 })).toEqual([]);
		expect(sandwichUnitWarnings({ Ef: 70, Gc: 50 })).toEqual(['ef']);
		expect(sandwichUnitWarnings({ Ef: 70000, Gc: 0.05 })).toEqual(['gc']);
	});
});

describe('Tillotson の部分的に気化した領域', () => {
	for (const [name, t, rho0] of [['Al', AL_TILLOTSON, 2700], ['Fe', FE_TILLOTSON, 7800]] as const) {
		test(`${name}: Es と Ecv で圧力が飛ばず、あいだは一次でつながる`, () => {
			const rho = rho0 * 0.8;
			const d = 1e-6 * t.Es;
			const p = (e: number) => tillotsonPressure(t, rho0, rho, e);
			const scale = Math.abs(p(t.Ecv)) + Math.abs(p(t.Es)) + 1;
			expect(Math.abs(p(t.Es + d) - p(t.Es - d)) / scale).toBeLessThan(1e-4);
			expect(Math.abs(p(t.Ecv + d) - p(t.Ecv - d)) / scale).toBeLessThan(1e-4);
			// 真ん中は 2 つの式の平均（E が同じ所で比べる）
			const mid = (t.Es + t.Ecv) / 2;
			const pc = tillotsonPressure({ ...t, Es: Infinity }, rho0, rho, mid);
			const pe = tillotsonPressure({ ...t, Es: 0, Ecv: 0 }, rho0, rho, mid);
			expect(p(mid)).toBeCloseTo((pc + pe) / 2, 0);
		});
	}
});
