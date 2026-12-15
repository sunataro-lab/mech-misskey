/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工房の衝突の題材（Mech-Misskey で追加。mech.9）で使うアルミ（6061-T6）の材料の値（SI）。
// デブリの衝突の 3 つの物と、バードストライクの板を Johnson–Cook にしたときに使う

import type { AxiJcFailure, AxiJohnsonCook, AxiVapour, TillotsonParams } from '@/utility/sph-axi.js';

/** Mie–Grüneisen の係数・せん断弾性係数・破断の圧力は Cardone & Bisagni（2026）の表 3・5、降伏応力（弾完全塑性）は ASM の表 */
export const AL6061 = {
	rho0: 2703,
	c0: 5328,
	s: 1.4,
	gamma0: 1.97,
	a: 0.48,
	G: 27.6e9,
	Y: 276e6,
	pFrac: -1200e6,
} as const;

/** アルミの Tillotson の係数（Tillotson 1962、GA-5119 の表）。E0・Es は J/kg、A・B は Pa */
export const AL_TILLOTSON: TillotsonParams = {
	a: 0.5,
	b: 1.63,
	E0: 5.0e6,
	A: 75.2e9,
	B: 65e9,
	Es: 3.0e6,
	alpha: 5,
	beta: 5,
};

/** ばらばらの粒子だけの理想気体。γ − 1 は Tillotson の a（ずっと膨らんだときの P → aρE）にそろえる */
export const AL_IDEAL_GAS: AxiVapour = { kind: 'ideal', gamma: 1 + AL_TILLOTSON.a, Es: AL_TILLOTSON.Es };

/**
 * Johnson–Cook の強さ。A・B・n・C・m は Cardone & Bisagni（2026）の表 4、Tm・T0・cp は表 3。
 * 基準のひずみ速度 rate0 は論文に無いので 1 s⁻¹ とした
 */
export const AL6061_JC: AxiJohnsonCook = {
	A: 324.1e6,
	B: 113.8e6,
	n: 0.42,
	C: 0.002,
	m: 1.34,
	Tm: 792,
	T0: 273,
	cp: 875,
	rate0: 1,
};

/**
 * Johnson–Cook の破壊。d1・d2・d3 は Reedlunn & Lu（SAND2015-20782）が 6061-T651 の軸力とねじりの試験に合わせた、
 * 温度とひずみ速度によらない形の値。d4・d5 はその形に無いので 0（ひずみ速度と温度で破壊のひずみを変えない）
 */
export const AL6061_JC_FAIL: AxiJcFailure = { d1: 0.034, d2: 5.73, d3: -3.17, d4: 0, d5: 0 };

/**
 * 相を進める内部エネルギーの目安 [J/kg]。溶融は cp(Tm − T0)（融解の潜熱は入れない）、
 * 気化し始めは Tillotson の Es、気化はアルミの気体の標準生成エンタルピー 330.0 kJ/mol ÷ 26.98 g/mol（NIST）
 */
export const AL_PHASE_E: readonly [number, number, number] = [
	AL6061_JC.cp * (AL6061_JC.Tm - AL6061_JC.T0),
	AL_TILLOTSON.Es,
	330.0e3 / 26.98e-3,
];
