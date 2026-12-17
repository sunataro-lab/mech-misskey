/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足したデブリの超高速衝突（ホイップルシールド。mech.9）の試験

import { describe, expect, test } from 'vitest';
import { createAxiSystem, eosPressure, mieSolid, stepAxi } from '@/utility/sph-axi.js';
import {
	AL6061, DEBRIS_DEFAULTS, DEBRIS_MAX_PARTICLES, DEBRIS_MAX_WORK, createDebris, debrisInputProblem, debrisToFile, impactPressure, planDebris, sphereIgnores, sphereSolid, symmetricImpactPressure, validateDebrisFile,
} from '@/utility/sph-debris.js';
import { createImpact, impactPlanOk, impactToFile, validateSphFile } from '@/utility/sph-impact.js';
import { BIRD_DEFAULTS } from '@/utility/sph-bird.js';

const al = mieSolid({ ...AL6061, body: 0 });

describe('Mie–Grüneisen の状態方程式', () => {
	test('基準の密度・エネルギー 0 で圧力 0、わずかな圧縮は ρ0 c0² μ', () => {
		expect(eosPressure(al, AL6061.rho0, 0)).toBe(0);
		const mu = 1e-6;
		expect(eosPressure(al, AL6061.rho0 * (1 + mu), 0) / (AL6061.rho0 * AL6061.c0 ** 2 * mu)).toBeCloseTo(1, 4);
		expect(eosPressure(al, AL6061.rho0 * (1 - mu), 0) / (-AL6061.rho0 * AL6061.c0 ** 2 * mu)).toBeCloseTo(1, 9);
	});

	test('圧縮の式（Radioss の /EOS/GRUNEISEN の形）とエネルギーの項', () => {
		const { rho0, c0, s, gamma0, a } = AL6061;
		const mu = 0.2;
		const e = 2e5;
		const E = rho0 * e;
		const want = rho0 * c0 * c0 * mu * (1 + (1 - gamma0 / 2) * mu - a / 2 * mu * mu) / (1 - (s - 1) * mu) ** 2 + (gamma0 + a * mu) * E;
		expect(eosPressure(al, rho0 * (1 + mu), e) / want).toBeCloseTo(1, 12);
		// 膨張の側
		expect(eosPressure(al, rho0 * 0.9, e)).toBeCloseTo(rho0 * c0 * c0 * -0.1 + (gamma0 - 0.1 * a) * E, 0);
	});

	test('同じ材料どうしの衝突の圧力 ρ0 (c0 + s v/2) v/2', () => {
		const v = 6500;
		expect(symmetricImpactPressure(v)).toBeCloseTo(AL6061.rho0 * (AL6061.c0 + AL6061.s * v / 2) * v / 2, 0);
		// 6.5 km/s では 87 GPa ほど
		expect(symmetricImpactPressure(v) / 1e9).toBeGreaterThan(80);
		expect(symmetricImpactPressure(v) / 1e9).toBeLessThan(95);
	});
});

describe('デブリの題材', () => {
	test('既定の条件は上限の内側', () => {
		const r = planDebris(DEBRIS_DEFAULTS);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		const n = r.plan.nProj + r.plan.nBumper + r.plan.nWall + r.plan.nClamp;
		expect(n).toBeLessThanOrEqual(DEBRIS_MAX_PARTICLES);
		expect(n * r.plan.steps).toBeLessThanOrEqual(DEBRIS_MAX_WORK);
		// 5 mm の球の質量と運動エネルギー
		const m = AL6061.rho0 * Math.PI * 0.005 ** 3 / 6;
		expect(r.plan.mass).toBeCloseTo(m, 9);
		expect(r.plan.energy).toBeCloseTo(m * 6500 ** 2 / 2, 3);
	});

	test('数える前と数えたあとの断り', () => {
		expect(debrisInputProblem({ ...DEBRIS_DEFAULTS, v: 16000 })).toBe('range');
		expect(debrisInputProblem({ ...DEBRIS_DEFAULTS, res: 10.5 })).toBe('range');
		expect(debrisInputProblem({ ...DEBRIS_DEFAULTS, tb: 0.3 })).toBe('thin');
		expect(debrisInputProblem({ ...DEBRIS_DEFAULTS, tw: 0.6 })).toBe('thin');
		expect(planDebris({ ...DEBRIS_DEFAULTS, res: 24, S: 200, tw: 20 })).toEqual({ ok: false, code: 'tooMany' });
		expect(createDebris({ ...DEBRIS_DEFAULTS, tb: 0.3 })).toBeNull();
	});

	test('粗い計算で最後まで進み、壁はたわみ、記録とコマが残る', () => {
		const a = { ...DEBRIS_DEFAULTS, res: 8, S: 20, tb: 1.5, tw: 3 };
		const run = createDebris(a)!;
		let r: string = 'running';
		let frames = 0;
		while (r === 'running') {
			r = run.advance(1000, () => Date.now());
			frames += run.takeFrames().length;
		}
		expect(r).toBe('end');
		const s = run.snapshot();
		expect(s.case).toBe('debris');
		expect(run.history.maxDefl).toBeGreaterThan(0);
		expect(s.wallYield).toBeGreaterThan(0);
		expect(s.wallYield).toBeLessThanOrEqual(1);
		expect(s.wallFailed).toBeLessThanOrEqual(s.wallYield);
		expect(s.through).toBeGreaterThanOrEqual(0);
		expect(frames).toBeGreaterThan(100);
		expect(frames).toBeLessThanOrEqual(241);
	}, 30_000);

	// 運動エネルギー + 内部エネルギー（軸対称なので粒子はリング。質量はリングの質量）。外に出た粒子が無いあいだは保たれる。
	// 破断した破片が壁に当たるところも含めて見る（内部エネルギーの式の重みが運動の式と合っていないと、ここで増える）
	test.each([
		['遅い衝突（バンパーだけ割れる）', 1000],
		['既定の速さ（破片が壁に当たる）', 6500],
	])('エネルギーが保たれる: %s', (_, v) => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, v, res: 8 })!;
		const s = run.sys;
		const total = () => {
			let sum = 0;
			for (let i = 0; i < s.n; i++) {
				if (s.active[i] === 0) return null;
				sum += 0.5 * s.mass[i] * (s.vx[i] ** 2 + s.vy[i] ** 2) + s.mass[i] * s.e[i];
			}
			return sum;
		};
		const e0 = total()!;
		let worst = 0;
		let checks = 0;
		let r: string = 'running';
		while (r === 'running') {
			r = run.advance(50, () => Date.now());
			run.takeFrames();
			const e = total();
			if (e == null) break;
			worst = Math.max(worst, Math.abs(e / e0 - 1));
			checks++;
		}
		expect(r).not.toBe('diverged');
		expect(checks).toBeGreaterThan(5);
		expect(worst).toBeLessThan(0.03);
	}, 60_000);
});

describe('軸のそばのエネルギー', () => {
	// 軸に接するアルミの塊を軸へ向けて潰す。映した粒子の組が入るので、その組の仕事が打ち消し合うかを見る。
	// 時間の進め方の誤差（ステップに比例）は残るので、ステップを半分にした 2 つの計算からステップ 0 の値を見積もる（Richardson）
	function energyRatio(dtScale: number): number {
		const dx = 1e-3;
		const r: number[] = [], z: number[] = [], mat: number[] = [], vr: number[] = [], vz: number[] = [];
		for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
			r.push((i + 0.5) * dx); z.push((j + 0.5) * dx); mat.push(0); vr.push(-100 * (i + 0.5) / 8); vz.push(0);
		}
		const m = mieSolid({ ...AL6061, body: 0 });
		const sys = createAxiSystem({
			dx, h: 1.5 * dx, dt: dtScale * 0.3 * dx / m.cWave, materials: [m], alpha: 1, beta: 1, artEps: 0, artN: 4,
			bounds: { r1: 1, z0: -1, z1: 1 }, vLimit: 1e4, bodies: 1,
		}, { r, z, mat, vr, vz });
		const total = () => {
			let s = 0;
			for (let i = 0; i < sys.n; i++) s += sys.mass[i] * (0.5 * (sys.vx[i] ** 2 + sys.vy[i] ** 2) + sys.e[i]);
			return s;
		};
		const e0 = total();
		const steps = Math.round(400 / dtScale);
		for (let k = 0; k < steps; k++) expect(stepAxi(sys)).toBe('ok');
		return total() / e0;
	}

	test('ステップ 0 に見積もると、運動エネルギー + 内部エネルギーが保たれる', () => {
		const a = energyRatio(1);
		const b = energyRatio(0.5);
		expect(b).toBeGreaterThan(a);
		expect(Math.abs(2 * b - a - 1)).toBeLessThan(0.005);
	}, 30_000);
});

describe('条件のファイル（デブリと振り分け）', () => {
	test('書いて読むと同じ', () => {
		const f = debrisToFile(DEBRIS_DEFAULTS);
		expect(validateSphFile(JSON.parse(JSON.stringify(f)))).toEqual({ case: 'debris', debris: DEBRIS_DEFAULTS });
		expect(impactToFile({ case: 'debris', debris: DEBRIS_DEFAULTS })).toEqual(f);
	});

	test('知らない項目・足りない項目・範囲の外・数えて上限を超えるものは読まない', () => {
		const f = debrisToFile(DEBRIS_DEFAULTS) as unknown as Record<string, any>;
		expect(validateSphFile({ ...f, extra: 1 })).toBeNull();
		expect(validateSphFile({ ...f, projectile: { ...f.projectile, x: 1 } })).toBeNull();
		expect(validateSphFile({ ...f, projectile: { ...f.projectile, v: 20000 } })).toBeNull();
		expect(validateSphFile({ ...f, wall: { t: 3 } })).toBeNull();
		expect(validateSphFile({ ...f, bumper: { t: '1.5' } })).toBeNull();
		expect(validateSphFile({ ...f, version: 2 })).toBeNull();
		expect(validateSphFile({ ...f, case: 'bird' })).toBeNull();
		expect(validateSphFile({ ...f, res: 24, wall: { S: 200, t: 20 } })).toBeNull();
	});

	test('題材の振り分け', () => {
		expect(impactPlanOk({ case: 'bird', bird: BIRD_DEFAULTS })).toBe(true);
		expect(impactPlanOk({ case: 'debris', debris: { ...DEBRIS_DEFAULTS, v: 1 } })).toBe(false);
		expect(createImpact({ case: 'debris', debris: { ...DEBRIS_DEFAULTS, v: 1 } })).toBeNull();
		const run = createImpact({ case: 'debris', debris: DEBRIS_DEFAULTS });
		expect(run?.info.case).toBe('debris');
	});
});

describe('mech.2: 球の材料とバンパー無し', () => {
	test('衝撃の圧力を、二分法で別に解いた値と比べる（6.5 km/s、当てられる側はアルミ）', () => {
		// 線形の Hugoniot の圧力をそろえる粒子の速さを二分法で解いた値（2026-12-16、手元の Python で計算）
		// 鋼 4340: u ≈ 4267 m/s、p ≈ 130.34 GPa。アルミどうし: u = 3250 m/s、p ≈ 86.78 GPa。
		// A2024: p ≈ 87.84 GPa。ポリカーボネート（2 つの枝、変わり目 20 GPa の平らな区間）: アルミの u ≈ 2017 m/s、球の up ≈ 4483 m/s、p ≈ 44.45 GPa。
		// アルミナ（p = K1μ の Hugoniot、Us = (up + √(up² + 4K1/ρ0))/2）: アルミの u ≈ 3342 m/s、p ≈ 90.38 GPa
		expect(impactPressure(sphereSolid('steel4340'), sphereSolid('al6061'), 6500) / 1e9).toBeCloseTo(130.34, 1);
		expect(impactPressure(sphereSolid('al6061'), sphereSolid('al6061'), 6500) / 1e9).toBeCloseTo(86.78, 1);
		expect(impactPressure(sphereSolid('a2024'), sphereSolid('al6061'), 6500) / 1e9).toBeCloseTo(87.84, 1);
		expect(impactPressure(sphereSolid('pc'), sphereSolid('al6061'), 6500) / 1e9).toBeCloseTo(44.45, 1);
		expect(impactPressure(sphereSolid('alumina'), sphereSolid('al6061'), 6500) / 1e9).toBeCloseTo(90.38, 1);
	});

	test('同じ材料なら衝撃の圧力は対称の式と同じ、鋼の球はアルミより高い', () => {
		const v = 6500;
		expect(impactPressure(sphereSolid('al6061'), sphereSolid('al6061'), v)).toBeCloseTo(symmetricImpactPressure(v), -3);
		expect(impactPressure(sphereSolid('steel4340'), sphereSolid('al6061'), v)).toBeGreaterThan(symmetricImpactPressure(v));
		expect(impactPressure(sphereSolid('pc'), sphereSolid('al6061'), v)).toBeLessThan(symmetricImpactPressure(v));
	});

	test('鉄の Hugoniot は Marsh の二次の式を一次に直したもの（c0 ≈ 3.87 km/s、s ≈ 1.60）', () => {
		const fe = sphereSolid('steel4340');
		expect(fe.c0).toBeCloseTo(3871, -1);
		expect(fe.s).toBeCloseTo(1.604, 2);
		expect(sphereSolid('steel4340').pFrac).toBe(-Infinity);
		// 4340 の破壊則（Johnson & Cook 1985）は原論文で確かめられなかったので入れない（2026-12-16）
		expect(sphereSolid('steel4340').jcFail).toBeNull();
		expect(sphereIgnores({ ...DEBRIS_DEFAULTS, proj: 'steel4340', failure: 'jc' }).failure).toBe(true);
	});

	test('鋼の球は重く、計画が立つ', () => {
		const al = planDebris({ ...DEBRIS_DEFAULTS, res: 8 });
		const st = planDebris({ ...DEBRIS_DEFAULTS, res: 8, proj: 'steel4340' });
		expect(al.ok && st.ok).toBe(true);
		if (al.ok && st.ok) expect(st.plan.mass / al.plan.mass).toBeCloseTo(7830 / 2703, 3);
	});

	test('バンパー無し（厚さ 0）は、バンパーの粒子が無く、壁に直接当たる', () => {
		const r = planDebris({ ...DEBRIS_DEFAULTS, res: 8, tb: 0 });
		expect(r.ok).toBe(true);
		if (r.ok) expect(r.plan.nBumper).toBe(0);
		expect(debrisInputProblem({ ...DEBRIS_DEFAULTS, tb: 0.05 })).toBe('thin');
	});

	test('ファイル: アルミは material を書かず、鋼は書いて読み戻せる。知らない材料は読まない', () => {
		const al = debrisToFile(DEBRIS_DEFAULTS);
		expect('material' in al.projectile).toBe(false);
		const st = debrisToFile({ ...DEBRIS_DEFAULTS, proj: 'steel4340', tb: 0 });
		expect(validateDebrisFile(JSON.parse(JSON.stringify(st)))).toEqual({ ...DEBRIS_DEFAULTS, proj: 'steel4340', tb: 0 });
		expect(validateDebrisFile({ ...st, projectile: { ...st.projectile, material: 'armco' } })).toBeNull();
	});
});
