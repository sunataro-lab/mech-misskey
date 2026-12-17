/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した粘性フィンガリング（Hele-Shaw のセル、mech.9）の試験。比べるのは定性の様子だけ

import { describe, expect, test } from 'vitest';
import { createSystem, stepSystem } from '@/utility/sph-core.js';
import type { SphParams } from '@/utility/sph-core.js';
import { HELE_RANGES, HELE_TIP_STOP, SPH_MAX_PARTICLES, SPH_MAX_WORK, createHele, heleGrowthRate, parseHele, planHele } from '@/utility/sph-cases.js';
import type { SphRun } from '@/utility/sph-cases.js';

function runToEnd(run: SphRun) {
	for (;;) {
		const r = run.advance(1000, () => Date.now());
		if (r !== 'running') return r;
	}
}

describe('読み取りと上限', () => {
	test('範囲の端は読め、外・書き方の誤りは読まない', () => {
		const [lo, hi] = HELE_RANGES.ratio;
		expect(parseHele(`ratio=${lo}`)).toEqual({ ratio: lo });
		expect(parseHele(`ratio=${hi}`)).toEqual({ ratio: hi });
		expect(parseHele(`ratio=${lo * 0.99}`)).toBeNull();
		expect(parseHele(`ratio=${hi * 1.01}`)).toBeNull();
		expect(parseHele('')).toBeNull();
		expect(parseHele('ratio=')).toBeNull();
		expect(parseHele('ratio=abc')).toBeNull();
		expect(parseHele('ratio=2 ratio=3')).toBeNull();
		expect(parseHele('ratio=2 b=1')).toBeNull();
		expect(parseHele('ratio=2 extra')).toBeNull();
	});

	test('範囲の中のどの比でも、粒子の数と計算の量は上限の中', () => {
		for (const ratio of [0.05, 0.2, 1, 5, 20]) {
			const r = planHele({ ratio });
			expect(r.ok).toBe(true);
			if (!r.ok) continue;
			expect(r.plan.nFluid + r.plan.nWall).toBeLessThanOrEqual(SPH_MAX_PARTICLES);
			expect((r.plan.nFluid + r.plan.nWall) * r.plan.steps).toBeLessThanOrEqual(SPH_MAX_WORK);
			const run = createHele({ ratio });
			expect(run).not.toBeNull();
			expect(run?.sys.n).toBe(r.plan.nFluid + r.plan.nWall);
		}
	});

	test('Saffman–Taylor の育つ速さは M > 1 で正、M = 1 で 0、M < 1 で負', () => {
		expect(heleGrowthRate(1, 2, 10)).toBeGreaterThan(0);
		expect(heleGrowthRate(1, 2, 1)).toBe(0);
		expect(heleGrowthRate(1, 2, 0.1)).toBeLessThan(0);
		expect(heleGrowthRate(1, 2, 10)).toBeCloseTo(-heleGrowthRate(1, 2, 0.1), 12);
	});
});

describe('抵抗の項（半陰的）', () => {
	test('一様な体積力と抵抗だけなら、速さは G/λ に落ち着き、ステップが λ より粗くても壊れない', () => {
		const lam = 50;
		const G = 3;
		const dx = 0.1;
		const params: SphParams = {
			dx, h: 1.5 * dx, rho0: 1, c0: 10, nu: 0, alpha: 0, gx: G, gy: 0,
			periodicX: [0, 1], bounds: { x0: -1, x1: 2, y0: -10, y1: 10 }, sinkY: null,
			// λ·dt = 2.5（陽的なら壊れるステップ）
			dt: 0.05,
		};
		const xs: number[] = []; const ys: number[] = [];
		for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) { xs.push((i + 0.5) * dx); ys.push((j + 0.5) * dx); }
		// 壁が無いので y は自由（流体だけ）。圧力は一様なので加速度は体積力だけ
		const sys = createSystem(params, { x: xs, y: ys }, { x: [], y: [] });
		sys.drag = new Float64Array(sys.n).fill(lam);
		for (let k = 0; k < 40; k++) expect(stepSystem(sys)).toBe('ok');
		for (let i = 0; i < sys.nFluid; i++) expect(sys.vx[i]).toBeCloseTo(G / lam, 6);
	});
});

describe('粘性フィンガリング（定性の様子）', () => {
	function spread(ratio: number) {
		const run = createHele({ ratio });
		if (run == null) throw new Error('作れない');
		const r = runToEnd(run);
		const [tip, tail] = run.snapshot().data;
		return { r, tip, mix: tip - tail };
	}

	test('押し込む液がさらさら（M = 10）だと指が伸び、混ざった帯が長くなる', () => {
		const s = spread(10);
		expect(s.r).toBe('end');
		expect(s.tip).toBeGreaterThanOrEqual(HELE_TIP_STOP - 0.01);
		expect(s.mix).toBeGreaterThan(0.12);
	}, 60_000);

	test('粘性が同じ（M = 1）と押し込む液が粘い（M = 0.2）では、境界は平らなまま', () => {
		for (const ratio of [1, 0.2]) {
			const s = spread(ratio);
			expect(s.r).toBe('end');
			expect(s.mix).toBeLessThan(0.04);
		}
	}, 120_000);

	test('範囲の端（M = 20 と 0.05）でも計算は壊れない', () => {
		expect(spread(20).r).toBe('end');
		expect(spread(0.05).r).toBe('end');
	}, 120_000);
});
