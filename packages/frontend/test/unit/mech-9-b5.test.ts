/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した、デブリの衝突の状態方程式・強さ・破壊・相の選択と、バードストライクの板の強さ・破壊の選択（mech.9）の試験

import { describe, expect, test } from 'vitest';
import { eosPressure, jcFailureStrain, jcTStar, jcYield, loosePressure, mieSolid, stepAxi, tillotsonPressure, tillotsonSolid, vonMises } from '@/utility/sph-axi.js';
import type { AxiSystem } from '@/utility/sph-axi.js';
import { AL6061, AL6061_JC, AL6061_JC_FAIL, AL_IDEAL_GAS, AL_PHASE_E, AL_TILLOTSON } from '@/utility/sph-al6061.js';
import { DEBRIS_DEFAULTS, DEBRIS_LEGACY_MODEL, DEBRIS_MODEL_OPTIONS, createDebris, debrisInputProblem, debrisToFile } from '@/utility/sph-debris.js';
import type { DebrisInput } from '@/utility/sph-debris.js';
import { BIRD_DEFAULTS, birdToFile, createBird } from '@/utility/sph-bird.js';
import { validateSphFile } from '@/utility/sph-impact.js';

const T = AL_TILLOTSON;
const rho0 = AL6061.rho0;
const base = { G: AL6061.G, Y: AL6061.Y, pFrac: AL6061.pFrac, body: 0 };
const mie = { ...base, rho0, c0: AL6061.c0, s: AL6061.s, gamma0: AL6061.gamma0, a: AL6061.a };

/** 粗い条件（res 8）で n ステップ進める */
function debrisSteps(a: Partial<DebrisInput>, steps: number): AxiSystem {
	const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, ...a });
	if (run == null) throw new Error('plan');
	for (let k = 0; k < steps; k++) {
		if (stepAxi(run.sys) === 'diverged') throw new Error('diverged');
	}
	return run.sys;
}

function totalEnergy(sys: AxiSystem): number {
	let E = 0;
	for (let i = 0; i < sys.n; i++) E += sys.mass[i] * (0.5 * (sys.vx[i] ** 2 + sys.vy[i] ** 2) + sys.e[i]);
	return E;
}

describe('Tillotson の状態方程式', () => {
	test('冷たい圧縮は Aμ + Bμ²（μ 0.1・0.3・0.5 で 8.17・28.41・53.85 GPa）', () => {
		expect(tillotsonPressure(T, rho0, rho0 * 1.1, 0) / 1e9).toBeCloseTo(8.17, 2);
		expect(tillotsonPressure(T, rho0, rho0 * 1.3, 0) / 1e9).toBeCloseTo(28.41, 2);
		expect(tillotsonPressure(T, rho0, rho0 * 1.5, 0) / 1e9).toBeCloseTo(53.85, 2);
	});

	test('ずっと膨らんだ熱い所では aρE に近づく', () => {
		const rho = rho0 * 0.01;
		// Ecv より上（あいだの領域は 2 つの式の一次のつなぎ）
		const e = 20e6;
		expect(tillotsonPressure(T, rho0, rho, e) / (T.a * rho * e)).toBeCloseTo(1, 6);
	});

	test('内部エネルギーが負でも数が出る（0 として使う）', () => {
		const p = tillotsonPressure(T, rho0, rho0 * 0.5, -1e7);
		expect(Number.isFinite(p)).toBe(true);
		expect(p).toBe(tillotsonPressure(T, rho0, rho0 * 0.5, 0));
	});

	test('Mie–Grüneisen＋Tillotson は、膨らんで熱い所だけ Tillotson の膨張の式', () => {
		const hy = mieSolid({ ...mie, vapour: { kind: 'tillotson', t: T } });
		const plain = mieSolid(mie);
		// 圧縮・冷たい膨張は Mie–Grüneisen と同じ
		expect(eosPressure(hy, rho0 * 1.2, 1e6)).toBe(eosPressure(plain, rho0 * 1.2, 1e6));
		expect(eosPressure(hy, rho0 * 0.8, 1e6)).toBe(eosPressure(plain, rho0 * 0.8, 1e6));
		expect(eosPressure(hy, rho0 * 0.8, 5e6)).toBe(tillotsonPressure(T, rho0, rho0 * 0.8, 5e6));
	});

	test('ばらばらの粒子は引っ張りを持たず、膨らむ向きでは気化の式に入ったときだけ押す', () => {
		const plain = mieSolid(mie);
		const hy = mieSolid({ ...mie, vapour: { kind: 'tillotson', t: T } });
		const gas = mieSolid({ ...mie, vapour: AL_IDEAL_GAS });
		const ti = tillotsonSolid({ ...base, rho0, t: T, cRef: AL6061.c0 });
		const rho = rho0 * 0.5;
		expect(loosePressure(plain, rho0 * 1.1, 0, -5)).toBe(0);
		expect(loosePressure(plain, rho0 * 1.1, 0, 7)).toBe(7);
		expect(loosePressure(plain, rho, 10e6, 1e9)).toBe(0);
		expect(loosePressure(hy, rho, 1e6, 1e9)).toBe(0);
		expect(loosePressure(hy, rho, 10e6, 1e9)).toBe(1e9);
		expect(loosePressure(ti, rho, 10e6, -1)).toBe(0);
		expect(loosePressure(gas, rho, 10e6, 0)).toBeCloseTo((AL_IDEAL_GAS.kind === 'ideal' ? AL_IDEAL_GAS.gamma - 1 : 0) * rho * 10e6, 0);
		expect(loosePressure(gas, rho, 1e6, 0)).toBe(0);
	});
});

describe('材料の値', () => {
	test('相の目安は 融けた < 気化し始め < 気化。融けたは液相線までの熱と潜熱（手で数えた値）', () => {
		// 896 × (925.15 − 273) + 10711 / 0.02698 ≈ 584.3 + 397.0 kJ/kg
		expect(AL_PHASE_E[0] / 1e3).toBeCloseTo(981.3, 0);
		// Johnson–Cook の Tm（792 K）からの cp(Tm − T0) ≈ 454 kJ/kg より大きい
		expect(AL_PHASE_E[0]).toBeGreaterThan(AL6061_JC.cp * (AL6061_JC.Tm - AL6061_JC.T0));
		expect(AL_PHASE_E[0]).toBeLessThan(AL_PHASE_E[1]);
		expect(AL_PHASE_E[1]).toBeLessThan(AL_PHASE_E[2]);
		expect(AL_PHASE_E[2] / 1e6).toBeCloseTo(12.23, 2);
	});

	test('Johnson–Cook の強さ（手で数えた値）', () => {
		const jc = AL6061_JC;
		// 準静的・常温: A + B ε_p^n
		expect(jcYield(jc, 0, 1, 0) / 1e6).toBeCloseTo(324.1, 6);
		// 0.1^0.42 = 0.38019 → 324.1 + 113.8 × 0.38019 = 367.37
		expect(jcYield(jc, 0.1, 1, 0) / 1e6).toBeCloseTo(367.37, 1);
		// ε̇* = 1e4: × (1 + 0.002 × ln 1e4) = × 1.018421
		expect(jcYield(jc, 0, 1e4, 0) / 1e6).toBeCloseTo(324.1 * 1.018421, 2);
		// T* = 0.5: × (1 − 0.5^1.34) = × 0.60498
		expect(jcYield(jc, 0, 1, 0.5) / 1e6).toBeCloseTo(324.1 * 0.60498, 1);
		// 融点で 0
		expect(jcYield(jc, 0.5, 1e6, 1)).toBe(0);
		// T* は内部エネルギー cp(Tm − T0) で 1、負と超えた分は切る
		expect(jcTStar(jc, 0.5 * jc.cp * (jc.Tm - jc.T0))).toBeCloseTo(0.5, 12);
		expect(jcTStar(jc, -1e5)).toBe(0);
		expect(jcTStar(jc, 1e7)).toBe(1);
	});

	test('Johnson–Cook の破壊のひずみ（手で数えた値）。せん断と引張りでは大きい', () => {
		const f = AL6061_JC_FAIL;
		expect(jcFailureStrain(f, 0, 1, 0)).toBeCloseTo(5.764, 3);
		// 0.034 + 5.73 e^{−3.17/3}
		expect(jcFailureStrain(f, 1 / 3, 1, 0)).toBeCloseTo(2.026, 2);
		// 0.034 + 5.73 e^{−3.17}
		expect(jcFailureStrain(f, 1, 1, 0)).toBeCloseTo(0.2747, 3);
		// d4・d5 は 0 なので、ひずみ速度と温度では変わらない
		expect(jcFailureStrain(f, 1, 1e6, 1)).toBe(jcFailureStrain(f, 1, 1, 0));
	});

	test('選べるものの既定と、知らない値は断る', () => {
		expect(debrisInputProblem(DEBRIS_DEFAULTS)).toBeNull();
		expect(debrisInputProblem({ ...DEBRIS_DEFAULTS, eos: 'foo' } as unknown as DebrisInput)).toBe('range');
		expect(debrisInputProblem({ ...DEBRIS_DEFAULTS, strength: undefined } as unknown as DebrisInput)).toBe('range');
		expect(createDebris({ ...DEBRIS_DEFAULTS, failure: 'none' } as unknown as DebrisInput)).toBeNull();
		expect(createBird({ ...BIRD_DEFAULTS, plateStrength: 'foo' } as never)).toBeNull();
	});
});

describe('計算', () => {
	test('相を数えても、前の形（Mie–Grüneisen・弾完全塑性・圧力の下限）の計算は変わらない', () => {
		const a = debrisSteps({ ...DEBRIS_LEGACY_MODEL, v: 6500 }, 150);
		const run = createDebris({ ...DEBRIS_DEFAULTS, ...DEBRIS_LEGACY_MODEL, res: 8 });
		if (run == null) throw new Error('plan');
		run.sys.params.materials = run.sys.params.materials.map(m => ({ ...m, phaseE: null }));
		for (let k = 0; k < 150; k++) stepAxi(run.sys);
		for (const key of ['x', 'y', 'vx', 'vy', 'rho', 'p', 'e', 'sxx', 'ep'] as const) {
			expect(Array.from(run.sys[key])).toEqual(Array.from(a[key]));
		}
	});

	test('どの組み合わせでも内部エネルギーが進み、全体のエネルギーが保たれる', () => {
		for (const eos of DEBRIS_MODEL_OPTIONS.eos) {
			for (const strength of DEBRIS_MODEL_OPTIONS.strength) {
				const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, eos, strength, failure: 'jc' });
				if (run == null) throw new Error('plan');
				const E0 = totalEnergy(run.sys);
				for (let k = 0; k < 300; k++) expect(stepAxi(run.sys)).not.toBe('diverged');
				let eMax = 0;
				for (let i = 0; i < run.sys.n; i++) eMax = Math.max(eMax, run.sys.e[i]);
				expect(eMax).toBeGreaterThan(0);
				expect(Math.abs(totalEnergy(run.sys) / E0 - 1)).toBeLessThan(0.03);
			}
		}
	}, 30_000);

	test('mech.2: アルミ以外の球、バンパー無しでも、どの状態方程式・強さでも発散せずエネルギーが保たれる', () => {
		for (const proj of ['a2024', 'steel4340', 'pc', 'alumina'] as const) {
			for (const eos of DEBRIS_MODEL_OPTIONS.eos) {
				for (const strength of ['jc', 'steinberg'] as const) {
					for (const tb of [1.5, 0]) {
						const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, eos, strength, failure: 'jc', proj, tb });
						if (run == null) throw new Error('plan');
						const E0 = totalEnergy(run.sys);
						for (let k = 0; k < 300; k++) expect(stepAxi(run.sys), `${proj} ${eos} ${strength} ${tb}`).not.toBe('diverged');
						expect(Math.abs(totalEnergy(run.sys) / E0 - 1), `${proj} ${eos} ${strength} ${tb}`).toBeLessThan(0.03);
					}
				}
			}
		}
	}, 120_000);

	test('Johnson–Cook の強さ: 相当応力は (A + B ε_p^n)(1 + C ln ε̇*) を越えない。溶融したか、膨らんで T* = 1 に届いたら強さを外す', () => {
		const sys = debrisSteps({ strength: 'jc', v: 6500 }, 400);
		let melted = 0;
		let softOnly = 0;
		for (let i = 0; i < sys.n; i++) {
			if (sys.dmg[i] === 2) {
				melted++;
				if (sys.phase[i] < 1) softOnly++;
				expect(sys.phase[i] >= 1 || jcTStar(AL6061_JC, sys.e[i]) >= 1).toBe(true);
				expect(vonMises(sys.sxx[i], sys.syy[i], sys.stt[i], sys.sxy[i])).toBe(0);
			}
			if (sys.dmg[i] !== 0) continue;
			// 強さが残る粒子で、膨らんでいるものは T* < 1（強さ 0 で引っ張りを持つ粒子を作らない）
			if (sys.rho[i] <= rho0) expect(jcTStar(AL6061_JC, sys.e[i])).toBeLessThan(1);
			const bound = (AL6061_JC.A + AL6061_JC.B * sys.ep[i] ** AL6061_JC.n) * (1 + AL6061_JC.C * Math.log(1e10));
			// 人工応力の分だけ少し越えうる
			expect(vonMises(sys.sxx[i], sys.syy[i], sys.stt[i], sys.sxy[i])).toBeLessThan(bound * 1.5);
		}
		expect(melted).toBeGreaterThan(0);
		expect(softOnly).toBeGreaterThan(0);
		// 弾完全塑性では溶融で強さを外さない
		const epp = debrisSteps({ strength: 'epp', v: 6500 }, 400);
		for (let i = 0; i < epp.n; i++) expect(epp.dmg[i]).not.toBe(2);
	});

	test('Johnson–Cook の破壊: 損傷は減らず、破断は戻らない', () => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, v: 6500, strength: 'jc', failure: 'jc' });
		if (run == null) throw new Error('plan');
		let prevD = Float64Array.from(run.sys.D);
		let prevDmg = Uint8Array.from(run.sys.dmg);
		for (let k = 0; k < 400; k++) {
			stepAxi(run.sys);
			if (k % 10 !== 9) continue;
			for (let i = 0; i < run.sys.n; i++) {
				expect(run.sys.D[i]).toBeGreaterThanOrEqual(prevD[i]);
				if (prevDmg[i] !== 0) expect(run.sys.dmg[i]).not.toBe(0);
			}
			prevD = Float64Array.from(run.sys.D);
			prevDmg = Uint8Array.from(run.sys.dmg);
		}
	});

	test('バンパーを抜けた直後の球の内部エネルギーの平均は、衝撃の式の (v/2)²/2 の 1.5 倍を越えない（人工粘性の熱の関門）', () => {
		const a = { ...DEBRIS_DEFAULTS, res: 10, v: 6500 };
		const run = createDebris(a);
		if (run == null) throw new Error('plan');
		const tc = (a.d + a.tb) / 1000 / a.v;
		while (run.sys.t < 3 * tc) expect(stepAxi(run.sys)).not.toBe('diverged');
		let M = 0;
		let E = 0;
		for (let i = 0; i < run.sys.n; i++) {
			if (run.sys.mat[i] !== 0) continue;
			M += run.sys.mass[i];
			E += run.sys.mass[i] * run.sys.e[i];
		}
		const ratio = E / M / ((a.v / 2) ** 2 / 2);
		expect(ratio).toBeGreaterThan(0);
		expect(ratio).toBeLessThan(1.5);
	});

	test('3 km/s: バンパーを抜けた直後に球の 1〜2 割ほどが融けたと出て、内部エネルギーの平均は融けるのに要る量の半分ほど（注記の数）', () => {
		const a = { ...DEBRIS_DEFAULTS, res: 10, v: 3000 };
		const run = createDebris(a);
		if (run == null) throw new Error('plan');
		const tc = (a.d + a.tb) / 1000 / a.v;
		while (run.sys.t < 3 * tc) expect(stepAxi(run.sys)).not.toBe('diverged');
		let M = 0;
		let E = 0;
		let Mm = 0;
		for (let i = 0; i < run.sys.n; i++) {
			if (run.sys.mat[i] !== 0) continue;
			M += run.sys.mass[i];
			E += run.sys.mass[i] * run.sys.e[i];
			if (run.sys.phase[i] >= 1) Mm += run.sys.mass[i];
		}
		// res 10 で 0.145・0.54、res 12 で 0.158・0.55（2026-12-15 に測った値）
		expect(Mm / M).toBeGreaterThan(0.1);
		expect(Mm / M).toBeLessThan(0.25);
		expect(E / M / AL_PHASE_E[0]).toBeGreaterThan(0.35);
		expect(E / M / AL_PHASE_E[0]).toBeLessThan(0.75);
	});

	test('Mie–Grüneisen では相は「融けた」で止め、気化を数えない', () => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, v: 15000, eos: 'mie' });
		if (run == null) throw new Error('plan');
		let r: string;
		do r = run.advance(1e9, () => 0); while (r === 'running');
		expect(r).toBe('end');
		for (let i = 0; i < run.sys.n; i++) expect(run.sys.phase[i]).toBeLessThanOrEqual(1);
		expect(run.snapshot().melt).toBeGreaterThan(0);
		expect(run.snapshot().vapourOnset).toBe(0);
		expect(run.snapshot().vapour).toBe(0);
	}, 30_000);

	test('Johnson–Cook の破壊: 損傷がたまり、1 に達した粒子は破断。圧力の下限だけなら損傷は 0', () => {
		const sys = debrisSteps({ failure: 'jc', v: 6500 }, 400);
		let dMax = 0;
		for (let i = 0; i < sys.n; i++) {
			dMax = Math.max(dMax, sys.D[i]);
			if (sys.D[i] >= 1) expect(sys.dmg[i]).not.toBe(0);
		}
		expect(dMax).toBeGreaterThan(0);
		const spall = debrisSteps({ failure: 'spall', v: 6500 }, 400);
		for (let i = 0; i < spall.n; i++) expect(spall.D[i]).toBe(0);
	});

	test('相は戻らない。3 km/s では気化せず、15 km/s では気化する。15 km/s でも発散しない', () => {
		const slow = createDebris({ ...DEBRIS_DEFAULTS, res: 8, v: 3000 });
		const fast = createDebris({ ...DEBRIS_DEFAULTS, res: 8, v: 15000 });
		if (slow == null || fast == null) throw new Error('plan');
		for (const run of [slow, fast]) {
			let prev = Uint8Array.from(run.sys.phase);
			let r: string;
			do {
				r = run.advance(1e9, () => 0);
				for (let i = 0; i < run.sys.n; i++) expect(run.sys.phase[i]).toBeGreaterThanOrEqual(prev[i]);
				prev = Uint8Array.from(run.sys.phase);
			} while (r === 'running');
			expect(r).toBe('end');
		}
		expect(slow.snapshot().vapour).toBe(0);
		expect(fast.snapshot().vapour).toBeGreaterThan(0);
		expect(fast.snapshot().melt).toBeGreaterThan(slow.snapshot().melt);
	}, 30_000);

	test('15 km/s の Tillotson と気体でも発散しない', () => {
		for (const eos of ['tillotson', 'gas'] as const) {
			const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, v: 15000, eos });
			if (run == null) throw new Error('plan');
			let r: string;
			do r = run.advance(1e9, () => 0); while (r === 'running');
			expect(r).toBe('end');
		}
	}, 30_000);

	test('15 km/s の Mie–Grüneisen＋Tillotson で、出会った状態の音速はステップの見込みの速さより小さい', () => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, v: 15000 });
		if (run == null) throw new Error('plan');
		const m = run.sys.params.materials[0];
		const limit = m.cWave + (1 + AL6061.s) * 15000;
		const sound = (rho: number, e: number): number => {
			const dr = rho * 1e-6;
			const de = Math.max(1e3, Math.abs(e) * 1e-6);
			const p = eosPressure(m, rho, e);
			const dpdr = (eosPressure(m, rho + dr, e) - eosPressure(m, rho - dr, e)) / (2 * dr);
			const dpde = (eosPressure(m, rho, e + de) - eosPressure(m, rho, e - de)) / (2 * de);
			return Math.sqrt(Math.max(0, dpdr + p / (rho * rho) * dpde));
		};
		let cMax = 0;
		for (let k = 0; run.sys.t < run.info.plan.tEnd; k++) {
			stepAxi(run.sys);
			if (k % 20 !== 0) continue;
			for (let i = 0; i < run.sys.n; i++) {
				if (run.sys.active[i] === 1 && run.sys.dmg[i] === 0) cMax = Math.max(cMax, sound(run.sys.rho[i], run.sys.e[i]));
			}
		}
		expect(cMax).toBeGreaterThan(AL6061.c0);
		expect(cMax).toBeLessThan(limit);
	}, 30_000);

	test('コマに相が入る', () => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8 });
		if (run == null) throw new Error('plan');
		const f = run.snapshot();
		expect(f.phase.length).toBe(f.kind.length);
	});
});

describe('バードストライクの板', () => {
	test('弾完全塑性では内部エネルギーを数えず、Johnson–Cook では数える', () => {
		for (const [plateStrength, heated] of [['epp', false], ['jc', true]] as const) {
			const run = createBird({ ...BIRD_DEFAULTS, res: 10, t: 30, plateStrength });
			if (run == null) throw new Error('plan');
			for (let k = 0; k < 300; k++) stepAxi(run.sys);
			let eMax = 0;
			for (let i = 0; i < run.sys.n; i++) if (run.sys.mat[i] === 1) eMax = Math.max(eMax, run.sys.e[i]);
			if (heated) expect(eMax).toBeGreaterThan(0);
			else expect(eMax).toBe(0);
		}
	});

	test('破壊なしなら破壊の割合は 0、Johnson–Cook の破壊は速い鳥で板が破れる', () => {
		const none = createBird({ ...BIRD_DEFAULTS, res: 10, t: 30 });
		const jc = createBird({ ...BIRD_DEFAULTS, D: 40, L: 80, span: 120, t: 8, res: 15, v: 400, plateStrength: 'jc', plateFailure: 'jc' });
		if (none == null || jc == null) throw new Error('plan');
		for (const run of [none, jc]) {
			let r: string;
			do r = run.advance(1e9, () => 0); while (r === 'running');
			expect(r).toBe('end');
		}
		expect(none.snapshot().failed).toBe(0);
		expect(jc.snapshot().failed).toBeGreaterThan(0);
	}, 30_000);
});

describe('条件のファイル（選んだもの）', () => {
	test('書いて読むと同じ。選んだものの無いファイルは前の形で読む', () => {
		const a: DebrisInput = { ...DEBRIS_DEFAULTS, eos: 'tillotson', strength: 'jc', failure: 'jc' };
		expect(validateSphFile(JSON.parse(JSON.stringify(debrisToFile(a))))).toEqual({ case: 'debris', debris: a });
		const { model: _m, ...old } = debrisToFile(a);
		expect(validateSphFile(old)).toEqual({ case: 'debris', debris: { ...a, ...DEBRIS_LEGACY_MODEL } });
		const b = { ...BIRD_DEFAULTS, plateStrength: 'jc', plateFailure: 'jc' } as const;
		const bf = birdToFile(b);
		expect(validateSphFile(JSON.parse(JSON.stringify(bf)))).toEqual({ case: 'bird', bird: b });
		const { model: _pm, ...oldPlate } = bf.plate;
		expect(validateSphFile({ ...bf, plate: oldPlate })).toEqual({ case: 'bird', bird: BIRD_DEFAULTS });
	});

	test('知らない値・知らない項目は読まない', () => {
		const f = debrisToFile(DEBRIS_DEFAULTS) as unknown as Record<string, any>;
		expect(validateSphFile({ ...f, model: { ...f.model, eos: 'plasma' } })).toBeNull();
		expect(validateSphFile({ ...f, model: { ...f.model, x: 1 } })).toBeNull();
		expect(validateSphFile({ ...f, model: { eos: 'mie' } })).toBeNull();
		expect(validateSphFile({ ...f, model: 'mie' })).toBeNull();
		const bf = birdToFile(BIRD_DEFAULTS) as unknown as Record<string, any>;
		expect(validateSphFile({ ...bf, plate: { ...bf.plate, model: { strength: 'jc', failure: 'spall' } } })).toBeNull();
		expect(validateSphFile({ ...bf, plate: { ...bf.plate, model: { strength: 'jc' } } })).toBeNull();
	});
});
