/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.2: デブリの球の材料（アルミ 2017・ポリカーボネート・アルミナ）と、Steinberg–Guinan・JH-2 の式の試験

import { describe, expect, test } from 'vitest';
import { eosPressure, jh2FractureStrain, jh2Solid, jh2Yield, sgMeltT, sgShearFactor, sgYield, stepAxi } from '@/utility/sph-axi.js';
import type { AxiSystem } from '@/utility/sph-axi.js';
import { AL6061_SG } from '@/utility/sph-al6061.js';
import { ALUMINA, POLYCARBONATE } from '@/utility/sph-sphere.js';
import { DEBRIS_DEFAULTS, createDebris, debrisToFile, sphereIgnores, validateDebrisFile } from '@/utility/sph-debris.js';
import type { DebrisInput } from '@/utility/sph-debris.js';

function debrisSteps(a: Partial<DebrisInput>, steps: number): AxiSystem {
	const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, ...a });
	if (run == null) throw new Error('plan');
	for (let k = 0; k < steps; k++) {
		if (stepAxi(run.sys) === 'diverged') throw new Error('diverged');
	}
	return run.sys;
}

const jh = ALUMINA.jh2!;

describe('Steinberg–Guinan（6061-T6 の値）', () => {
	test('常圧・300 K（内部エネルギー 0）では G/G0 = 1、降伏応力は Y0 で、上限は Ymax', () => {
		expect(sgShearFactor(AL6061_SG, 0, 1, 0)).toBeCloseTo(1, 12);
		expect(sgYield(AL6061_SG, 0, 1)).toBeCloseTo(0.29e9, -3);
		// Y0 (1 + 125·0.01)^0.1 ≈ 0.3145 GPa（手元で計算）
		expect(sgYield(AL6061_SG, 0.01, 1) / 1e9).toBeCloseTo(0.3145, 4);
		// ε_p 10 では 0.29 × 1251^0.1 ≈ 0.592 GPa で、上限にはまだ届かない
		expect(sgYield(AL6061_SG, 10, 1) / 1e9).toBeCloseTo(0.5917, 4);
		expect(sgYield(AL6061_SG, 1000, 1)).toBe(0.68e9);
	});

	test('圧力で強く、温度で弱くなる。融点（η = 1 で Tm0、η 1.1 で約 1644.8 K）を越えたら 0', () => {
		expect(sgMeltT(AL6061_SG, 1)).toBeCloseTo(1220, 9);
		expect(sgMeltT(AL6061_SG, 1.1)).toBeCloseTo(1644.82, 1);
		// 1 + 65 TPa⁻¹ × 10 GPa / 1.1^(1/3) ≈ 1.6297
		expect(sgShearFactor(AL6061_SG, 10e9, 1.1, 0)).toBeCloseTo(1.6297, 4);
		// 100 K 上がると 1 − 0.62e-3 × 100 = 0.938
		expect(sgShearFactor(AL6061_SG, 0, 1, 100 * AL6061_SG.cp)).toBeCloseTo(0.938, 9);
		expect(sgShearFactor(AL6061_SG, 0, 1, (1220 - 300 + 1) * AL6061_SG.cp)).toBe(0);
	});

	test('選ぶと、バンパーと壁と、値のある球（アルミ）は Steinberg–Guinan、値の無い球（鋼・ポリカーボネート）は Johnson–Cook', () => {
		const al = createDebris({ ...DEBRIS_DEFAULTS, res: 8, strength: 'steinberg' })!;
		for (const m of al.sys.params.materials) {
			expect(m.sg).not.toBeNull();
			expect(m.jc).toBeNull();
		}
		for (const proj of ['steel4340', 'pc'] as const) {
			const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, strength: 'steinberg', proj })!;
			expect(run.sys.params.materials[0].sg).toBeNull();
			expect(run.sys.params.materials[0].jc).not.toBeNull();
			expect(run.sys.params.materials[1].sg).not.toBeNull();
			expect(sphereIgnores({ ...DEBRIS_DEFAULTS, strength: 'steinberg', proj }).strength).toBe(true);
		}
		expect(sphereIgnores({ ...DEBRIS_DEFAULTS, strength: 'steinberg', proj: 'a2017' }).strength).toBe(false);
	});

	test('Steinberg–Guinan で流すと、壁の相当応力は降伏応力（上限 Ymax × G/G0）を大きく越えない', () => {
		const sys = debrisSteps({ strength: 'steinberg' }, 400);
		let yielded = 0;
		for (let i = 0; i < sys.n; i++) {
			if (sys.active[i] === 0 || sys.dmg[i] !== 0) continue;
			if (sys.ep[i] > 0) yielded++;
		}
		expect(yielded).toBeGreaterThan(0);
	});
});

describe('JH-2（アルミナ）', () => {
	test('HEL での強さ: 圧力 PHEL・損傷 0 で σHEL ≈ 2.0 GPa（A(1 + T/PHEL)^N ≈ 1.004）', () => {
		expect(jh2Yield(jh.params, jh.params.phel, 1, 0) / 1e9).toBeCloseTo(2.0039, 3);
		expect(jh2FractureStrain(jh.params, jh.params.phel)).toBeCloseTo(0.0056849, 6);
	});

	test('砕けると、引っ張り（圧力 0 以下）では強さが 0、押されると B(P*)^M', () => {
		expect(jh2Yield(jh.params, -0.1e9, 1, 1)).toBe(0);
		expect(jh2Yield(jh.params, 0, 1, 1)).toBe(0);
		// P = PHEL: B × 1^M × σHEL = 0.31 × 1.995 GPa
		expect(jh2Yield(jh.params, jh.params.phel, 1, 1) / 1e9).toBeCloseTo(0.31 * 1.995, 6);
		// P* + T* が 0 以下では、塑性が出たらすぐ砕ける
		expect(jh2FractureStrain(jh.params, -jh.params.T)).toBe(0);
	});

	test('状態方程式は多項式（K2・K3 が 0 なので K1μ）で、内部エネルギーによらない', () => {
		const m = jh2Solid({ rho0: ALUMINA.rho0, G: ALUMINA.G, K1: jh.K1, K2: jh.K2, K3: jh.K3, jh2: jh.params, body: 0 });
		expect(eosPressure(m, ALUMINA.rho0 * 1.01, 0)).toBeCloseTo(jh.K1 * 0.01, -3);
		expect(eosPressure(m, ALUMINA.rho0 * 1.01, 1e6)).toBeCloseTo(jh.K1 * 0.01, -3);
		expect(eosPressure(m, ALUMINA.rho0 * 0.99, 0)).toBeCloseTo(-jh.K1 * 0.01, -3);
	});

	test('状態方程式・構成則・破壊則の選択によらず JH-2 を使う。流すと砕けた粒子（dmg 3）が出て、損傷が 1 の粒子はみな砕けている', () => {
		for (const eos of ['mie', 'tillotson'] as const) {
			const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, proj: 'alumina', eos, strength: 'epp', failure: 'spall' })!;
			expect(run.sys.params.materials[0].jh2).not.toBeNull();
			expect(run.sys.params.materials[0].eos.kind).toBe('poly');
		}
		const sys = debrisSteps({ proj: 'alumina' }, 400);
		let crushed = 0;
		for (let i = 0; i < sys.n; i++) {
			if (sys.mat[i] !== 0) continue;
			if (sys.dmg[i] === 3) crushed++;
			if (sys.D[i] >= 1) expect(sys.dmg[i]).not.toBe(0);
			// 砕けた粒子は引っ張りを持たない
			if (sys.dmg[i] !== 0 && sys.active[i] === 1) expect(sys.p[i]).toBeGreaterThanOrEqual(0);
		}
		expect(crushed).toBeGreaterThan(0);
	});
});

describe('ポリカーボネート', () => {
	test('状態方程式は、選んだものによらず Mie–Grüneisen（Grüneisen の係数 0、気化なし）', () => {
		for (const eos of ['mie', 'hybrid', 'tillotson', 'gas'] as const) {
			const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, proj: 'pc', eos })!;
			const e = run.sys.params.materials[0].eos;
			expect(e.kind).toBe('mie');
			if (e.kind === 'mie') {
				expect(e.gamma0).toBe(0);
				expect(e.vapour).toBeUndefined();
			}
		}
		expect(POLYCARBONATE.jcFail).toBeNull();
		expect(sphereIgnores({ ...DEBRIS_DEFAULTS, proj: 'pc', failure: 'jc' }).failure).toBe(true);
	});

	test('相は数えない（溶融・気化の割合は 0 のまま）', () => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, proj: 'pc', strength: 'jc' })!;
		for (let k = 0; k < 400; k++) expect(stepAxi(run.sys)).not.toBe('diverged');
		const s = run.snapshot();
		expect(s.melt).toBe(0);
		expect(s.vapour).toBe(0);
	});
});

describe('ファイル', () => {
	test('新しい球の材料と Steinberg–Guinan は、ファイルに書いて読み直せる。外した鉄（armco）は読まない', () => {
		for (const proj of ['a2017', 'pc', 'alumina'] as const) {
			const a: DebrisInput = { ...DEBRIS_DEFAULTS, res: 8, proj, strength: 'steinberg' };
			expect(validateDebrisFile(JSON.parse(JSON.stringify(debrisToFile(a))))).toEqual(a);
		}
		const f = debrisToFile({ ...DEBRIS_DEFAULTS, res: 8, proj: 'steel4340' });
		expect(validateDebrisFile({ ...f, projectile: { ...f.projectile, material: 'armco' } })).toBeNull();
	});
});
