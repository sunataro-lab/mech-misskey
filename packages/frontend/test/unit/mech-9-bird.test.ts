/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した固体の粒子法とバードストライクの題材（mech.9）の試験

import { describe, expect, test } from 'vitest';
import { MAT_BIRD, MAT_PLATE, createSolidSystem, liquidMaterial, solidMaterial, stepSolid, totalMomentum, vonMises } from '@/utility/sph-solid.js';
import type { SolidParams } from '@/utility/sph-solid.js';
import {
	BIRD_DEFAULTS, BIRD_MAX_PARTICLES, BIRD_MAX_WORK, SPH_FILE_BYTES, birdInputProblem, birdToFile, createBird, hugoniot, isSphFile, planBird, stagnation, validateSphFile,
} from '@/utility/sph-bird.js';

const al = solidMaterial(68.9e9, 0.33, 2700, 276e6);

function block(x0: number, y0: number, nx: number, ny: number, dx: number, mat: number, vx: number, vy: number) {
	const x: number[] = []; const y: number[] = []; const m: number[] = []; const vxs: number[] = []; const vys: number[] = [];
	for (let j = 0; j < ny; j++) {
		for (let i = 0; i < nx; i++) {
			x.push(x0 + (i + 0.5) * dx); y.push(y0 + (j + 0.5) * dx); m.push(mat); vxs.push(vx); vys.push(vy);
		}
	}
	return { x, y, mat: m, vx: vxs, vy: vys };
}

function join(...bs: ReturnType<typeof block>[]) {
	return { x: bs.flatMap(b => b.x), y: bs.flatMap(b => b.y), mat: bs.flatMap(b => b.mat), vx: bs.flatMap(b => b.vx), vy: bs.flatMap(b => b.vy) };
}

function params(dx: number, dt: number): SolidParams {
	return {
		dx, h: 1.5 * dx, dt,
		materials: [liquidMaterial(950, 1480), al, al],
		alpha: 1, beta: 1, artEps: 0.3, artN: 4,
		bounds: { x0: -1, x1: 1, y0: -1, y1: 1 },
	};
}

describe('固体の材料', () => {
	test('K・G と縦波の速さ', () => {
		const K = 68.9e9 / (3 * (1 - 2 * 0.33));
		const G = 68.9e9 / (2 * 1.33);
		expect(al.G).toBeCloseTo(G, 0);
		expect(al.cK).toBeCloseTo(Math.sqrt(K / 2700), 6);
		expect(al.cWave).toBeCloseTo(Math.sqrt((K + 4 * G / 3) / 2700), 6);
		expect(al.pMin).toBe(-Infinity);
		expect(liquidMaterial(950, 1480).pMin).toBe(0);
	});

	test('von Mises の相当応力（単純せん断で √3 τ）', () => {
		expect(vonMises(0, 0, 0, 10)).toBeCloseTo(Math.sqrt(3) * 10, 10);
	});
});

describe('固体の粒子法', () => {
	test('固体どうしのぶつかりで運動量が保たれる', () => {
		const dx = 0.005;
		const parts = join(block(-0.06, 0, 10, 6, dx, MAT_PLATE, 50, 0), block(0.0005, 0.01, 8, 6, dx, MAT_PLATE, -30, 0));
		const dt = 0.2 * 1.5 * dx / (al.cWave + 80);
		const sys = createSolidSystem(params(dx, dt), parts);
		const p0 = totalMomentum(sys);
		for (let k = 0; k < 400; k++) expect(stepSolid(sys)).toBe('ok');
		const p1 = totalMomentum(sys);
		const scale = Math.abs(p0[0]) + 1;
		expect(Math.abs(p1[0] - p0[0]) / scale).toBeLessThan(1e-9);
		expect(Math.abs(p1[1] - p0[1]) / scale).toBeLessThan(1e-9);
	});

	test('鳥（液体）と固体のぶつかりでも運動量が保たれ、相当応力は降伏応力を越えない', () => {
		const dx = 0.004;
		const parts = join(block(-0.02, 0.0025, 10, 10, dx, MAT_BIRD, 0, -200), block(-0.05, -0.012, 25, 3, dx, MAT_PLATE, 0, 0));
		const dt = 0.2 * 1.5 * dx / (al.cWave + 200);
		const sys = createSolidSystem(params(dx, dt), parts);
		const p0 = totalMomentum(sys);
		let maxRatio = 0;
		for (let k = 0; k < 600; k++) {
			expect(stepSolid(sys)).toBe('ok');
			for (let i = 0; i < sys.n; i++) {
				if (sys.mat[i] === MAT_PLATE) maxRatio = Math.max(maxRatio, vonMises(sys.sxx[i], sys.syy[i], sys.szz[i], sys.sxy[i]) / al.Y);
				if (sys.mat[i] === MAT_BIRD) expect(sys.p[i]).toBeGreaterThanOrEqual(0);
			}
		}
		const p1 = totalMomentum(sys);
		expect(Math.abs(p1[1] - p0[1]) / Math.abs(p0[1])).toBeLessThan(1e-9);
		expect(maxRatio).toBeLessThanOrEqual(1 + 1e-12);
		// 板は押されて下の向きに動いている
		let vy = 0; let m = 0;
		for (let i = 0; i < sys.n; i++) if (sys.mat[i] === MAT_PLATE) { vy += sys.mass[i] * sys.vy[i]; m += sys.mass[i]; }
		expect(vy / m).toBeLessThan(0);
	});
});

describe('バードストライクの題材', () => {
	test('ユゴニオの圧力とよどみの圧力', () => {
		const { us, pH } = hugoniot(950, 1480, 100);
		expect(us * (us - 100)).toBeCloseTo(1480 * 1480, 6);
		expect(pH).toBeCloseTo(950 * us * 100, 6);
		expect(stagnation(950, 100)).toBeCloseTo(4.75e6, 6);
	});

	test('既定の条件は上限の内側', () => {
		const r = planBird(BIRD_DEFAULTS);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		const n = r.plan.nBird + r.plan.nPlate + r.plan.nClamp;
		expect(n).toBeLessThanOrEqual(BIRD_MAX_PARTICLES);
		expect(n * r.plan.steps).toBeLessThanOrEqual(BIRD_MAX_WORK);
		expect(r.plan.rows).toBe(3);
	});

	test('数える前と数えたあとの断り', () => {
		expect(birdInputProblem({ ...BIRD_DEFAULTS, v: 500 })).toBe('range');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, res: 12.5 })).toBe('range');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, L: 50 })).toBe('shape');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, L: 500 })).toBe('shape');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, t: 5 })).toBe('thin');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, span: 110 })).toBe('span');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, sy: 100_000, E: 50_000 })).toBe('range');
		expect(planBird({ ...BIRD_DEFAULTS, res: 40, L: 400 })).toEqual({ ok: false, code: 'tooMany' });
		expect(planBird({ ...BIRD_DEFAULTS, D: 20, L: 20, res: 8, t: 10, span: 5000 })).toEqual({ ok: false, code: 'tooMany' });
		expect(planBird({ ...BIRD_DEFAULTS, v: 10 })).toEqual({ ok: false, code: 'tooLong' });
		expect(createBird({ ...BIRD_DEFAULTS, t: 5 })).toBeNull();
	});

	test('粗い計算で、当たった瞬間の圧力はユゴニオの圧力、続く圧力はよどみの圧力の桁', () => {
		const run = createBird({ ...BIRD_DEFAULTS, res: 12, t: 30 })!;
		let r: string = 'running';
		while (r === 'running') r = run.advance(1000, () => Date.now());
		expect(r).toBe('end');
		const { pH, pS } = run.info.plan;
		const h = run.history;
		expect(h.peakPc / pH).toBeGreaterThan(0.3);
		expect(h.peakPc / pH).toBeLessThan(1.5);
		// 鳥の長さの 1/4〜1/2 が潰れたころ
		const tv = 0.2 / 100;
		const mid = h.t.map((t, k) => [t, h.pc[k]] as const).filter(([t]) => t > 0.25 * tv && t < 0.5 * tv).map(([, p]) => p);
		const mean = mid.reduce((s, p) => s + p, 0) / mid.length;
		expect(mean / pS).toBeGreaterThan(0.3);
		expect(mean / pS).toBeLessThan(3);
		expect(h.maxDefl).toBeGreaterThan(0);
		const snap = run.snapshot();
		expect(snap.pos.length).toBe(snap.mat.length * 2);
	});
});

describe('条件のファイル', () => {
	test('書いて読むと同じ', () => {
		const f = birdToFile(BIRD_DEFAULTS);
		expect(validateSphFile(JSON.parse(JSON.stringify(f)))).toEqual(BIRD_DEFAULTS);
	});

	test('知らない項目・足りない項目・形の違い・範囲の外は読まない', () => {
		const f = birdToFile(BIRD_DEFAULTS) as unknown as Record<string, any>;
		expect(validateSphFile({ ...f, extra: 1 })).toBeNull();
		expect(validateSphFile({ ...f, bird: { ...f.bird, x: 1 } })).toBeNull();
		const { res: _res, ...noRes } = f;
		expect(validateSphFile(noRes)).toBeNull();
		expect(validateSphFile({ ...f, version: 2 })).toBeNull();
		expect(validateSphFile({ ...f, type: 'mech-cae' })).toBeNull();
		expect(validateSphFile({ ...f, case: 'debris' })).toBeNull();
		expect(validateSphFile({ ...f, bird: { ...f.bird, v: '100' } })).toBeNull();
		expect(validateSphFile({ ...f, bird: { ...f.bird, v: 1e6 } })).toBeNull();
		expect(validateSphFile({ ...f, plate: [1, 2] })).toBeNull();
		expect(validateSphFile({ ...f, res: 40, bird: { ...f.bird, L: 400 } })).toBeNull();
		expect(validateSphFile(null)).toBeNull();
		expect(validateSphFile([])).toBeNull();
		expect(SPH_FILE_BYTES).toBe(65536);
	});

	test('添付の見分け', () => {
		expect(isSphFile({ type: 'application/json', name: 'a.mechsph.json' })).toBe(true);
		expect(isSphFile({ type: '', name: 'A.MECHSPH.JSON' })).toBe(true);
		expect(isSphFile({ type: 'image/png', name: 'a.mechsph.json' })).toBe(false);
		expect(isSphFile({ type: 'application/json', name: 'a.mechcae.json' })).toBe(false);
	});
});
