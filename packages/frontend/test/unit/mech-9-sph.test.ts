/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した SPH（粒子法）の芯と、小孔からの流出・ポアズイユ流れ（mech.9）の試験

import { describe, expect, test } from 'vitest';
import { createSystem, densityOf, kernelDW, kernelW, pressureOf, stableDt, stepSystem } from '@/utility/sph-core.js';
import type { SphParams } from '@/utility/sph-core.js';
import {
	ORIFICE_RANGES, POISEUILLE_RANGES, SPH_MAX_PARTICLES, SPH_MAX_WORK, createOrifice, createPoiseuille, orificeCd, orificeLevel, orificeTime,
	parseOrifice, parsePoiseuille, planOrifice, planPoiseuille, poiseuilleU, poiseuilleUmax, torricelli,
} from '@/utility/sph-cases.js';
import type { SphRun } from '@/utility/sph-cases.js';

function runToEnd(run: SphRun) {
	for (;;) {
		const r = run.advance(1000, () => Date.now());
		if (r !== 'running') return r;
	}
}

describe('核関数（Wendland C2）', () => {
	test('面積分は 1、台の外は 0、微分は差分と合う', () => {
		const h = 0.7;
		let integral = 0;
		const n = 20000;
		for (let k = 0; k < n; k++) {
			const r = (k + 0.5) * 2 * h / n;
			integral += kernelW(r, h) * 2 * Math.PI * r * 2 * h / n;
		}
		expect(integral).toBeCloseTo(1, 6);
		expect(kernelW(2 * h, h)).toBe(0);
		expect(kernelDW(2.5 * h, h)).toBe(0);
		for (const r of [0.1, 0.5, 1.1]) {
			const e = 1e-7;
			expect(kernelDW(r, h)).toBeCloseTo((kernelW(r + e, h) - kernelW(r - e, h)) / (2 * e), 4);
		}
	});

	test('h = 1.5 間隔の正方格子で、勾配の 2 次のモーメントが 1 に近い（粘性の項の正しさの目安）', () => {
		const h = 1.5;
		let m = 0;
		for (let i = -4; i <= 4; i++) {
			for (let j = -4; j <= 4; j++) {
				const r = Math.hypot(i, j);
				if (r > 0) m += -i * kernelDW(r, h) * i / r;
			}
		}
		expect(Math.abs(m - 1)).toBeLessThan(0.005);
	});
});

describe('状態方程式', () => {
	test('Tait の式と逆の式は戻る', () => {
		const B = 1000 * 10 * 10 / 7;
		for (const rho of [990, 1000, 1013]) expect(densityOf(pressureOf(rho, 1000, B), 1000, B)).toBeCloseTo(rho, 9);
	});
});

function fluidBlock(params: SphParams, cols: number, rows: number) {
	const x: number[] = []; const y: number[] = [];
	for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { x.push((i + 0.5) * params.dx); y.push((j + 0.5) * params.dx); }
	return { x, y };
}

describe('計算の芯', () => {
	test('壁と体積力が無ければ、運動量の合計は変わらない', () => {
		const dx = 0.01;
		const params: SphParams = {
			dx, h: 1.5 * dx, rho0: 1000, c0: 5, nu: 1e-4, alpha: 0.1, gx: 0, gy: 0, periodicX: null,
			bounds: { x0: -1, x1: 1, y0: -1, y1: 1 }, sinkY: null, dt: stableDt(1.5 * dx, 5, 1e-4, 0),
		};
		const sys = createSystem(params, fluidBlock(params, 8, 8), { x: [], y: [] });
		// 決まった乱れの速さ
		for (let i = 0; i < sys.nFluid; i++) {
			sys.vx[i] = 0.1 * Math.sin(i * 1.7);
			sys.vy[i] = 0.1 * Math.cos(i * 2.3);
		}
		const momentum = () => {
			let px = 0; let py = 0;
			for (let i = 0; i < sys.nFluid; i++) { px += sys.mass * sys.vx[i]; py += sys.mass * sys.vy[i]; }
			return [px, py];
		};
		const [px0, py0] = momentum();
		for (let k = 0; k < 50; k++) expect(stepSystem(sys)).toBe('ok');
		const [px1, py1] = momentum();
		const scale = sys.mass * 0.1 * sys.nFluid;
		expect(Math.abs(px1 - px0) / scale).toBeLessThan(1e-10);
		expect(Math.abs(py1 - py0) / scale).toBeLessThan(1e-10);
	});

	test('静かな水槽は静かなまま（壁の圧力の外挿と時間の進め方）', () => {
		const dx = 0.0025; const cols = 16; const rows = 24; const g = 9.81;
		const W = cols * dx; const h0 = rows * dx;
		const c0 = 10 * Math.sqrt(2 * g * h0);
		const B = 1000 * c0 * c0 / 7;
		const params: SphParams = {
			dx, h: 1.5 * dx, rho0: 1000, c0, nu: 1e-6, alpha: 0.02, gx: 0, gy: -g, periodicX: null,
			bounds: { x0: -1, x1: 1, y0: -1, y1: 1 }, sinkY: null, dt: stableDt(1.5 * dx, c0, 1e-6, g),
		};
		const fx: number[] = []; const fy: number[] = []; const fr: number[] = [];
		for (let j = 0; j < rows; j++) {
			for (let i = 0; i < cols; i++) {
				const y = (j + 0.5) * dx;
				fx.push(-W / 2 + (i + 0.5) * dx); fy.push(y); fr.push(densityOf(1000 * g * (h0 - y), 1000, B));
			}
		}
		const wx: number[] = []; const wy: number[] = [];
		for (let k = 0; k < 3; k++) {
			for (let j = 0; j < rows + 6; j++) { wx.push(-W / 2 - (k + 0.5) * dx, W / 2 + (k + 0.5) * dx); wy.push((j + 0.5) * dx, (j + 0.5) * dx); }
			for (let i = -cols / 2 - 3; i < cols / 2 + 3; i++) { wx.push((i + 0.5) * dx); wy.push(-(k + 0.5) * dx); }
		}
		const sys = createSystem(params, { x: fx, y: fy, rho: fr }, { x: wx, y: wy });
		for (let k = 0; k < 1500; k++) expect(stepSystem(sys)).toBe('ok');
		let vmax = 0;
		for (let i = 0; i < sys.nFluid; i++) vmax = Math.max(vmax, Math.hypot(sys.vx[i], sys.vy[i]));
		// トリチェリの速さ（約 1.1 m/s）の 2% 未満
		expect(vmax).toBeLessThan(0.02 * Math.sqrt(2 * g * h0));
	}, 60_000);

	test('ステップが大きすぎて壊れたら diverged を返す', () => {
		const run = createPoiseuille(parsePoiseuille('H=1 nu=1 dpdx=-10')!)!;
		run.sys.params.dt *= 200;
		expect(runToEnd(run)).toBe('diverged');
	});
});

describe('解析解', () => {
	test('ポアズイユ流れ: t = 0 で 0、十分あとで放物線、中央は F L²/(8ν)', () => {
		const F = 0.01; const nu = 1e-6; const L = 1e-3;
		for (const y of [0.1e-3, 0.5e-3, 0.9e-3]) expect(Math.abs(poiseuilleU(y, 0, F, nu, L))).toBeLessThan(1e-6 * F * L * L / nu);
		expect(poiseuilleU(L / 2, Infinity, F, nu, L)).toBeCloseTo(F * L * L / (8 * nu), 12);
		expect(poiseuilleU(L / 2, 10 * L * L / nu, F, nu, L)).toBeCloseTo(F * L * L / (8 * nu), 9);
		expect(poiseuilleUmax({ H: 1, nu: 1, dpdx: -10, rho: 1000 })).toBeCloseTo(1.25e-3, 12);
	});

	test('すき間からの流出: 水位の式・時間の式・流量係数の式は互いに戻る', () => {
		const h0 = 0.1; const d = 0.01; const W = 0.06; const g = 9.81;
		const t = orificeTime(h0, h0 / 2, d, W, 0.61, g);
		expect(orificeLevel(t, h0, d, W, 0.61, g)).toBeCloseTo(h0 / 2, 12);
		expect(orificeCd(t, h0, h0 / 2, d, W, g)).toBeCloseTo(0.61, 12);
		expect(orificeLevel(100, h0, d, W, 0.61, g)).toBe(0);
		expect(torricelli(0.1, 9.81)).toBeCloseTo(Math.sqrt(1.962), 12);
	});
});

describe('読み取りと上限', () => {
	test('範囲の端は読め、外は読まない', () => {
		const lo = ORIFICE_RANGES; const pl = POISEUILLE_RANGES;
		expect(parseOrifice(`h=${lo.h[0]} d=${lo.d[0]} W=${2 * lo.d[0]}`)).not.toBeNull();
		expect(parseOrifice(`h=${lo.h[0] / 2} d=1 W=10`)).toBeNull();
		expect(parseOrifice(`h=100 d=10 W=60 g=${lo.g[1]} Cd=${lo.Cd[0]} nu=${lo.nu[1]}`)).not.toBeNull();
		expect(parseOrifice('h=100 d=10 W=60 Cd=1.1')).toBeNull();
		expect(parsePoiseuille(`H=${pl.H[1]} nu=${pl.nu[0]} dpdx=${pl.dpdx[0]} rho=${pl.rho[1]}`)).not.toBeNull();
		expect(parsePoiseuille(`H=${pl.H[1] * 2} nu=1 dpdx=-1`)).toBeNull();
	});

	test('書き方の誤りは読まない', () => {
		expect(parseOrifice('h=100 d=10')).toBeNull();
		expect(parseOrifice('h=100 d=10 W=15')).toBeNull();
		expect(parseOrifice('h=100 d=10 W=60 x=1')).toBeNull();
		expect(parseOrifice('h=100 h=50 d=10 W=60')).toBeNull();
		expect(parseOrifice('h=100 d=10 W=60 extra')).toBeNull();
		expect(parsePoiseuille('H=1 nu=1 dpdx=0')).toBeNull();
		expect(parsePoiseuille('H=1 nu=1 dpdx=abc')).toBeNull();
		expect(parseOrifice('h=100 d=10 W=60')).toEqual({ h: 100, d: 10, W: 60, g: 9.81, Cd: 0.61, nu: 1 });
	});

	test('粒子の数と計算の量は並べる前に数え、上限を超えたら作らない', () => {
		const big = parseOrifice('h=5000 d=0.5 W=50000')!;
		expect(planOrifice(big)).toEqual({ ok: false, code: 'tooMany' });
		expect(createOrifice(big)).toBeNull();
		const fast = parsePoiseuille('H=1 nu=1 dpdx=-1000000')!;
		expect(planPoiseuille(fast)).toEqual({ ok: false, code: 'tooLong' });
		expect(createPoiseuille(fast)).toBeNull();
		const ok = planOrifice(parseOrifice('h=100 d=10 W=60')!);
		expect(ok.ok).toBe(true);
		if (ok.ok) {
			const n = ok.plan.nFluid + ok.plan.nWall;
			expect(n).toBeLessThanOrEqual(SPH_MAX_PARTICLES);
			expect(n * ok.plan.steps).toBeLessThanOrEqual(SPH_MAX_WORK);
		}
		// 並べた数は数えた数と同じ
		const run = createOrifice(parseOrifice('h=100 d=10 W=60')!)!;
		if (ok.ok) {
			expect(run.sys.nFluid).toBe(ok.plan.nFluid);
			expect(run.sys.n - run.sys.nFluid).toBe(ok.plan.nWall);
		}
	});
});

describe('ポアズイユ流れ（Morris ほか 1997 と同じ形の試験）', () => {
	for (const src of ['H=1 nu=1 dpdx=-10', 'H=10 nu=100 dpdx=-50']) {
		test(`${src}: 決めた時刻の速さの分布が、級数の解と最大の速さの 3% 以内で合う`, () => {
			const input = parsePoiseuille(src)!;
			const run = createPoiseuille(input)!;
			expect(runToEnd(run)).toBe('end');
			const snap = run.snapshot();
			const L = input.H / 1000; const F = -input.dpdx / input.rho; const nu = input.nu / 1e6;
			const umax = poiseuilleUmax(input);
			let err = 0;
			run.info.rowsY.forEach((y, k) => { err = Math.max(err, Math.abs(snap.data[k] - poiseuilleU(y, snap.t, F, nu, L))); });
			expect(err / umax).toBeLessThan(0.03);
		}, 60_000);
	}

	test('途中の時刻でも合う（育ち方）', () => {
		const input = parsePoiseuille('H=1 nu=1 dpdx=-10')!;
		const run = createPoiseuille(input)!;
		const L = 1e-3; const F = 0.01; const nu = 1e-6;
		while (run.sys.t < 0.05) expect(stepSystem(run.sys)).toBe('ok');
		const snap = run.snapshot();
		let err = 0;
		run.info.rowsY.forEach((y, k) => { err = Math.max(err, Math.abs(snap.data[k] - poiseuilleU(y, snap.t, F, nu, L))); });
		expect(err / poiseuilleUmax(input)).toBeLessThan(0.03);
	}, 60_000);
});

describe('すき間からの流出', () => {
	test('水位は半分まで下がり、粒子法から読んだ流量係数は 0.6〜0.95、噴流の速さは √(2gh) に近い', () => {
		const run = createOrifice(parseOrifice('h=40 d=8 W=32')!)!;
		const h0 = run.info.h0;
		let prev = Infinity;
		let ratioSum = 0; let ratioN = 0;
		let r;
		do {
			r = run.advance(5, () => Date.now());
			const [level, jet] = run.snapshot().data;
			expect(level).toBeLessThanOrEqual(prev + 1e-9);
			prev = level;
			if (Number.isFinite(jet) && level < 0.95 * h0) { ratioSum += jet / torricelli(level, 9.81); ratioN++; }
		} while (r === 'running');
		expect(r).toBe('end');
		const snap = run.snapshot();
		expect(snap.data[0]).toBeLessThanOrEqual(h0 / 2 + 1e-9);
		const cd = orificeCd(snap.t, h0, snap.data[0], run.info.d, run.info.W, 9.81);
		expect(cd).toBeGreaterThan(0.6);
		expect(cd).toBeLessThan(0.95);
		expect(ratioN).toBeGreaterThan(20);
		const ratio = ratioSum / ratioN;
		expect(ratio).toBeGreaterThan(0.6);
		expect(ratio).toBeLessThan(1.2);
	}, 120_000);
});
