/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工房の衝突の題材（Mech-Misskey で追加。mech.9）で使うアルミ（6061-T6）の材料の値（SI）。
// デブリの衝突の 3 つの物と、バードストライクの板を Johnson–Cook にしたときに使う

import type { AxiJcFailure, AxiJohnsonCook, AxiSteinberg, AxiVapour, TillotsonParams } from '@/utility/sph-axi.js';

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

/**
 * アルミの Tillotson の係数（Walsh ほか 1964、GA-5119 の表 1）。E0・Es・Ecv は J/kg、A・B は Pa。
 * Ecv（13.9 MJ/kg）は Schäfer ほか 2016（arXiv:1604.03290）の Al 6061 の表で確かめた（GA-5119 とは照らし合わせていない）
 */
export const AL_TILLOTSON: TillotsonParams = {
	a: 0.5,
	b: 1.63,
	E0: 5.0e6,
	A: 75.2e9,
	B: 65e9,
	Es: 3.0e6,
	Ecv: 13.9e6,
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
 * 温度とひずみ速度によらない形の値。d4・d5 はその形に無いので 0（ひずみ速度と温度で破壊のひずみを変えない）。
 * 同じ報告は、この当てはめが検証に通らなかった（切り欠きの引張りでは破断を遅く、ねじりでは破断を予測しなかった）としている。
 * 三軸度 0（せん断）で ε_f ≈ 5.8、1/3（単軸の引張り）で ≈ 2.0 と大きく、引張りとせん断では壊れにくく出る
 */
export const AL6061_JC_FAIL: AxiJcFailure = { d1: 0.034, d2: 5.73, d3: -3.17, d4: 0, d5: 0 };

/**
 * 相を進める内部エネルギーの目安 [J/kg]（基準の温度 T0 = 273 K（Cardone & Bisagni の表 3）からの増え）。Johnson–Cook の Tm（当てはめの値で、固相線より低い）とは分けて決める。
 * 融けた: 液相線まで温める cp(T_L − T0) と、融解の潜熱の和。cp 0.896 J/(g·K) と液相線 652 °C は ASM の 6061-T6 の表、
 * 潜熱はアルミの JANAF の表（Al-001）の 933.45 K の固体と液体のエンタルピーの差 28.693 − 17.982 = 10.711 kJ/mol ÷ 26.98 g/mol。
 * 気化し始め: Tillotson の Es。
 * 気化: アルミの気体の標準生成エンタルピー 330.0 kJ/mol ÷ 26.98 g/mol（NIST）。
 * どれも目安で、圧力・合金の成分による変化と、気化の潜熱の途中の段は入れない
 */
export const AL_CP_ASM = 896;
const AL_LIQUIDUS = 652 + 273.15;
const AL_FUSION = (28.693e3 - 17.982e3) / 26.98e-3;
export const AL_PHASE_E: readonly [number, number, number] = [
	AL_CP_ASM * (AL_LIQUIDUS - AL6061_JC.T0) + AL_FUSION,
	AL_TILLOTSON.Es,
	330.0e3 / 26.98e-3,
];

/**
 * Steinberg–Guinan の強さ（mech.2）。Steinberg, Cochran & Guinan（J. Appl. Phys. 51, 1498、1980）の表 I の Al（6061-T6）の行:
 * G0 27.6 GPa、Y0 0.29 GPa、Ymax 0.68 GPa、β 125、n 0.10、G′P/G0 65 TPa⁻¹、−G′T/G0 0.62 kK⁻¹、Tm0 1220 K、γ0 1.97、a 1.5
 * （表の注: Tm0 と a は 2024 合金の値）。εi は表に無いので 0。
 * 温度の比熱は ASM の 6061-T6 の 896 J/(kg·K)、内部エネルギー 0 の温度は式の基準の 300 K とした
 */
export const AL6061_SG: AxiSteinberg = {
	G0: 27.6e9,
	Y0: 0.29e9,
	Ymax: 0.68e9,
	beta: 125,
	n: 0.10,
	epsI: 0,
	gp: 65e-12,
	gt: -0.62e-3,
	Tm0: 1220,
	gamma0: 1.97,
	a: 1.5,
	cp: AL_CP_ASM,
	T0: 300,
};
