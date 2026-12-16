/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// デブリの衝突の題材で、球に選べる鋼と鉄の材料の値（SI。Mech-Misskey で追加。mech.2、2026-12-16 のユーザーの要望）。
// バンパーと壁はアルミ（sph-al6061.ts）のまま。値の出典は項目ごとに書く。確かめられなかったものは推測で埋めず、その旨を書く

import type { AxiJcFailure, AxiJohnsonCook, TillotsonParams } from '@/utility/sph-axi.js';

/**
 * 鉄の衝撃の Hugoniot。Marsh（LASL Shock Hugoniot Data、1980）の表 II の鉄の標準の式 Us = C0 + S·up + Q·up²
 * （ρ0 7.85 g/cm³、C0 3.574 km/s、S 1.920、Q −0.068 s/km、γ 1.69）を、同じ本の鉄の表（pp. 89–92）の up の範囲 0.573〜4.070 km/s で
 * 一次の式に当てはめ直したもの（up² を最小二乗で (a + b)·up − (a² + 4ab + b²)/6 に置き換える）。
 * 13 GPa ほどの α–ε 相の変わり目は入れない
 */
const MARSH_FE = { C0: 3574, S: 1.920, Q: -0.068e-3, gamma: 1.69, upLo: 573, upHi: 4070 };
const FE_C0 = MARSH_FE.C0 - MARSH_FE.Q * (MARSH_FE.upLo ** 2 + 4 * MARSH_FE.upLo * MARSH_FE.upHi + MARSH_FE.upHi ** 2) / 6;
const FE_S = MARSH_FE.S + MARSH_FE.Q * (MARSH_FE.upLo + MARSH_FE.upHi);

/** 鉄の Tillotson の係数（Tillotson 1962、GA-3216。WoMa の tillotson.py の鉄の行で確かめた）。E0・Es は J/kg、A・B は Pa */
export const FE_TILLOTSON: TillotsonParams = {
	a: 0.5,
	b: 1.5,
	E0: 9.5e6,
	A: 128e9,
	B: 105e9,
	Es: 2.4e6,
	alpha: 5,
	beta: 5,
};

/** 鉄のせん断弾性係数: Marsh の鉄の表のせん断の音速 3.26 km/s と ρ0 7.856 g/cm³ から ρ·cs² */
const FE_G = 7856 * 3260 ** 2;

/** 融解の潜熱: JANAF（Fe-003）の 1809 K の固体と液体の H − H(298) の差 72.452 − 58.645 = 13.807 kJ/mol ÷ 55.845 g/mol */
const FE_FUSION = (72.452e3 - 58.645e3) / 55.845e-3;
/** 気化: JANAF（Fe-008）の鉄の気体の標準生成エンタルピー 415.471 kJ/mol ÷ 55.845 g/mol */
const FE_VAPOUR = 415.471e3 / 55.845e-3;
/** Johnson–Cook の基準の温度。Johnson & Cook（1983）には数が無いので 293 K とした（アルミの 273 K は Cardone & Bisagni の表の値） */
const ROOM_T = 293;

export type SphereMetal = {
	rho0: number;
	c0: number;
	s: number;
	gamma0: number;
	/** Mie–Grüneisen の体積の 1 次の補正（出典の無いものは 0） */
	a: number;
	G: number;
	/** 弾完全塑性の降伏応力（Johnson–Cook の A） */
	Y: number;
	/** 圧力による破断 [Pa]（確かめた値が無いものは −∞ で、圧力では割れない） */
	pFrac: number;
	jc: AxiJohnsonCook;
	jcFail: AxiJcFailure;
	tillotson: TillotsonParams;
	/** 融けた・気化し始め・気化の内部エネルギーの目安 [J/kg] */
	phaseE: readonly [number, number, number];
};

function phaseE(jc: AxiJohnsonCook): readonly [number, number, number] {
	return [jc.cp * (jc.Tm - jc.T0) + FE_FUSION, FE_TILLOTSON.Es, FE_VAPOUR];
}

/**
 * 4340 鋼（Rc 30）。
 * 構成則: Johnson & Cook（1983）の表 1（ρ 7830、cp 477、Tm 1793 K、A 792 MPa、B 510 MPa、n 0.26、C 0.014、m 1.03、ε̇0 1 s⁻¹）。
 * 破壊則: Johnson & Cook（1985）の D1〜D5（0.05、3.44、−2.12、0.002、0.61）。
 * 状態方程式・せん断弾性係数・Tillotson: 4340 の値は Marsh に無いので鉄の値を使う。
 * 破断の圧力（スポール強度）は確かめた値が無いので入れない（破壊則で Johnson–Cook を選ぶと割れる）
 */
const STEEL4340_JC: AxiJohnsonCook = { A: 792e6, B: 510e6, n: 0.26, C: 0.014, m: 1.03, Tm: 1793, T0: ROOM_T, cp: 477, rate0: 1 };
export const STEEL4340: SphereMetal = {
	rho0: 7830,
	c0: FE_C0,
	s: FE_S,
	gamma0: MARSH_FE.gamma,
	a: 0,
	G: FE_G,
	Y: STEEL4340_JC.A,
	pFrac: -Infinity,
	jc: STEEL4340_JC,
	jcFail: { d1: 0.05, d2: 3.44, d3: -2.12, d4: 0.002, d5: 0.61 },
	tillotson: FE_TILLOTSON,
	phaseE: phaseE(STEEL4340_JC),
};

/**
 * Armco 鉄。
 * 構成則: Johnson & Cook（1983）の表 1（ρ 7890、cp 452、Tm 1811 K、A 175 MPa、B 380 MPa、n 0.32、C 0.060、m 0.55）。
 * 破壊則: D1〜D5（−2.20、5.43、−0.47、0.016、0.63）。Johnson & Cook（1985）の値として広く引かれる（Autodyn の材料の表）が、原論文では確かめていない。
 * 状態方程式・せん断弾性係数・Tillotson: 鉄（上）。
 * 破断の圧力: 1.07 GPa（Lu & Li、Applied Sciences 13 (2023) 3375 が比べた Armco 鉄の値）
 */
const ARMCO_JC: AxiJohnsonCook = { A: 175e6, B: 380e6, n: 0.32, C: 0.060, m: 0.55, Tm: 1811, T0: ROOM_T, cp: 452, rate0: 1 };
export const ARMCO_IRON: SphereMetal = {
	rho0: 7890,
	c0: FE_C0,
	s: FE_S,
	gamma0: MARSH_FE.gamma,
	a: 0,
	G: FE_G,
	Y: ARMCO_JC.A,
	pFrac: -1.07e9,
	jc: ARMCO_JC,
	jcFail: { d1: -2.20, d2: 5.43, d3: -0.47, d4: 0.016, d5: 0.63 },
	tillotson: FE_TILLOTSON,
	phaseE: phaseE(ARMCO_JC),
};
