/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.2: デブリの球の材料（アルミ 2024・ポリカーボネート・アルミナ）と、Steinberg–Guinan・JH-2 の式の試験

import { describe, expect, test } from 'vitest';
import { carriesDeviatoric, eosPressure, jh2FractureStrain, jh2Solid, jh2Yield, mieSolid, sgMeltT, sgShearFactor, sgYield, stepAxi, vonMises } from '@/utility/sph-axi.js';
import type { AxiSystem } from '@/utility/sph-axi.js';
import { AL6061_SG } from '@/utility/sph-al6061.js';
import { ALUMINA, POLYCARBONATE } from '@/utility/sph-sphere.js';
import { DEBRIS_DEFAULTS, createDebris, debrisToFile, shockSpeed, sphereIgnores, validateDebrisFile } from '@/utility/sph-debris.js';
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
		expect(sphereIgnores({ ...DEBRIS_DEFAULTS, strength: 'steinberg', proj: 'a2024' }).strength).toBe(false);
	});

	test('Steinberg–Guinan で流すと、降伏する粒子が出て、相当応力はそのときの降伏応力 Y(ε_p)·G/G0 を越えない', () => {
		const sys = debrisSteps({ strength: 'steinberg' }, 400);
		let yielded = 0;
		let checked = 0;
		for (let i = 0; i < sys.n; i++) {
			if (sys.active[i] === 0 || sys.dmg[i] !== 0) continue;
			const sg = sys.params.materials[sys.mat[i]].sg;
			if (sg == null) continue;
			if (sys.ep[i] > 0) yielded++;
			const f = sgShearFactor(sg, sys.p[i], sys.rho[i] / sys.params.materials[sys.mat[i]].rho0, sys.e[i]);
			// 降伏応力はステップの初めの圧力・密度・内部エネルギーで決めるので、ステップの終わりの値とは少しずれる（5 % まで許す）
			expect(vonMises(sys.sxx[i], sys.syy[i], sys.stt[i], sys.sxy[i])).toBeLessThanOrEqual(sgYield(sg, sys.ep[i], f) * 1.05 + 1e3);
			checked++;
		}
		expect(yielded).toBeGreaterThan(0);
		expect(checked).toBeGreaterThan(0);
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

	test('衝撃の速さは p = K1μ の Hugoniot から: Us = (up + √(up² + 4K1/ρ0))/2（up 0 で √(K1/ρ0)）', () => {
		const c = Math.sqrt(jh.K1 / ALUMINA.rho0);
		expect(shockSpeed(ALUMINA, 0)).toBeCloseTo(c, 6);
		for (const up of [500, 3000, 8000]) expect(shockSpeed(ALUMINA, up)).toBeCloseTo((up + Math.sqrt(up * up + 4 * c * c)) / 2, 3);
	});

	test('偏差応力を進める粒子: 壊れていない粒子と、JH-2 で砕けた粒子（dmg 3）。ほかの材料の破断・溶融した粒子は進めない', () => {
		// 速さの勾配とエネルギーの仕事を数える条件と、偏差応力を更新する条件は、この 1 つの関数で決める
		// （前は勾配の側が dmg 0 だけで、砕けた粒子の応力が変形で進まず、仕事もエネルギーに入らなかった）
		const al = jh2Solid({ rho0: ALUMINA.rho0, G: ALUMINA.G, K1: jh.K1, K2: jh.K2, K3: jh.K3, jh2: jh.params, body: 0 });
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8 })!;
		const metal = run.sys.params.materials[0];
		expect(carriesDeviatoric(al, 0)).toBe(true);
		expect(carriesDeviatoric(al, 3)).toBe(true);
		for (const d of [1, 2]) expect(carriesDeviatoric(al, d)).toBe(false);
		expect(carriesDeviatoric(metal, 0)).toBe(true);
		for (const d of [1, 2, 3]) expect(carriesDeviatoric(metal, d)).toBe(false);
	});

	test('砕けた粒子が多くなる直撃（バンパー無し）を長く流しても、発散せずエネルギーが保たれる', () => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, proj: 'alumina', tb: 0 })!;
		let E0 = 0;
		const energy = () => {
			let E = 0;
			for (let i = 0; i < run.sys.n; i++) E += run.sys.mass[i] * (0.5 * (run.sys.vx[i] ** 2 + run.sys.vy[i] ** 2) + run.sys.e[i]);
			return E;
		};
		E0 = energy();
		for (let k = 0; k < 1200; k++) expect(stepAxi(run.sys)).not.toBe('diverged');
		let crushed = 0;
		for (let i = 0; i < run.sys.n; i++) {
			if (run.sys.mat[i] !== 0 || run.sys.dmg[i] !== 3) continue;
			crushed++;
			// 砕けた粒子の相当応力は、砕けた強さ B(P*)^M·σHEL を越えない（引っ張りでは 0）
			const eq = vonMises(run.sys.sxx[i], run.sys.syy[i], run.sys.stt[i], run.sys.sxy[i]);
			expect(eq).toBeLessThanOrEqual(jh2Yield(jh.params, run.sys.p[i], 1, 1) * 1.05 + 1e3);
		}
		expect(crushed).toBeGreaterThan(0);
		expect(Math.abs(energy() / E0 - 1)).toBeLessThan(0.03);
	}, 60_000);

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
	test('Hugoniot の 2 つの枝: μ ≈ 0.6828（V/V0 0.594）まで低い枝、0.8895（0.529）までは 20 GPa で一定、その上は高い枝', () => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, proj: 'pc' })!;
		const m = run.sys.params.materials[0];
		if (m.eos.kind !== 'mie' || m.eos.high == null) throw new Error('high');
		// 値は手元の Python で計算（2026-12-16）
		expect(m.eos.high.muA).toBeCloseTo(0.682838, 5);
		expect(m.eos.high.muB).toBeCloseTo(0.889520, 5);
		const p = (mu: number) => eosPressure(m, POLYCARBONATE.rho0 * (1 + mu), 0) / 1e9;
		// 低い枝 ρ0c0²μ(1 + μ)/(1 − (s − 1)μ)²: μ 0.5 で 9.5256 GPa。高い枝: μ 1.0 で 27.2795 GPa
		expect(p(0.5)).toBeCloseTo(9.5256, 3);
		expect(p(0.75)).toBeCloseTo(20, 9);
		expect(p(1.0)).toBeCloseTo(27.2795, 3);
		// 両端で途切れない
		expect(p(m.eos.high.muA - 1e-9)).toBeCloseTo(20, 4);
		expect(p(m.eos.high.muB + 1e-9)).toBeCloseTo(20, 4);
		// 衝撃の速さ: 平らな区間（up 2605〜2806 m/s）では Us = Pt/(ρ0·up)
		expect(shockSpeed(POLYCARBONATE, 2000)).toBeCloseTo(2330 + 1.57 * 2000, 6);
		expect(shockSpeed(POLYCARBONATE, 2700)).toBeCloseTo(20e9 / (1196 * 2700), 6);
		expect(shockSpeed(POLYCARBONATE, 4000)).toBeCloseTo(2060 + 1.39 * 4000, 6);
		// 2 つ目の枝は、Grüneisen の係数 0 の材料だけに付けられる
		expect(() => mieSolid({ rho0: 1000, c0: 2000, s: 1.5, gamma0: 1, a: 0, G: 0, Y: 0, pFrac: -Infinity, body: 0, high: { c0: 2000, s: 1.4, pt: 1e9 } })).toThrow();
	});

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

	test('相は数えない（溶融・気化の割合は 0 のまま）。6.5 km/s では球が 20 GPa の変わり目の平らな区間を越えて縮む', () => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, proj: 'pc', strength: 'jc' })!;
		const m = run.sys.params.materials[0];
		if (m.eos.kind !== 'mie' || m.eos.high == null) throw new Error('high');
		let muMax = 0;
		for (let k = 0; k < 400; k++) {
			expect(stepAxi(run.sys)).not.toBe('diverged');
			for (let i = 0; i < run.sys.n; i++) if (run.sys.mat[i] === 0) muMax = Math.max(muMax, run.sys.rho[i] / POLYCARBONATE.rho0 - 1);
		}
		// 新しい分岐（平らな区間）を実際の計算で通ったことを確かめる
		expect(muMax).toBeGreaterThan(m.eos.high.muA);
		const s = run.snapshot();
		expect(s.melt).toBe(0);
		expect(s.vapour).toBe(0);
	});
});

describe('ファイル', () => {
	test('新しい球の材料と Steinberg–Guinan は、ファイルに書いて読み直せる。外した鉄（armco）は読まない', () => {
		for (const proj of ['a2024', 'pc', 'alumina'] as const) {
			const a: DebrisInput = { ...DEBRIS_DEFAULTS, res: 8, proj, strength: 'steinberg' };
			expect(validateDebrisFile(JSON.parse(JSON.stringify(debrisToFile(a))))).toEqual(a);
		}
		const f = debrisToFile({ ...DEBRIS_DEFAULTS, res: 8, proj: 'steel4340' });
		expect(validateDebrisFile({ ...f, projectile: { ...f.projectile, material: 'armco' } })).toBeNull();
	});
});
