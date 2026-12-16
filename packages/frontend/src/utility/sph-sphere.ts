/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// デブリの衝突の題材で、球に選べる材料の形と、アルミ 2024・ポリカーボネート・アルミナの値（SI。Mech-Misskey で追加。mech.2、2026-12-16 のユーザーの要望）。
// 値の出典は項目ごとに書く。確かめられなかったものは推測で埋めず、近い材料の値で代えたものは、その旨を書く

import type { AxiJH2, AxiJcFailure, AxiJohnsonCook, AxiSteinberg, TillotsonParams } from '@/utility/sph-axi.js';
import { AL6061, AL6061_JC_FAIL, AL6061_SG, AL_PHASE_E, AL_TILLOTSON } from '@/utility/sph-al6061.js';

export type SphereSolid = {
	rho0: number;
	/** 衝撃の Hugoniot Us = c0 + s·up（当たった瞬間の圧力の見積もりにも使う） */
	c0: number;
	s: number;
	/** Hugoniot の 2 つ目の枝（圧力 pt で替わる。sph-axi.ts の AxiMieHigh）。無ければ 1 本 */
	high?: { c0: number; s: number; pt: number };
	gamma0: number;
	/** Mie–Grüneisen の体積の 1 次の補正（出典の無いものは 0） */
	a: number;
	G: number;
	/** 弾完全塑性の降伏応力 */
	Y: number;
	/** 圧力による破断 [Pa]（確かめた値が無いものは −∞ で、圧力では割れない） */
	pFrac: number;
	/** Johnson–Cook の強さ（無ければ弾完全塑性だけ） */
	jc: AxiJohnsonCook | null;
	/** Johnson–Cook の破壊（無ければ圧力の下限だけ） */
	jcFail: AxiJcFailure | null;
	/** Tillotson の係数。null なら状態方程式は、選んだものによらず Mie–Grüneisen（気化なし）だけ */
	tillotson: TillotsonParams | null;
	/** 融けた・気化し始め・気化の内部エネルギーの目安 [J/kg]。null なら相を数えない */
	phaseE: readonly [number, number, number] | null;
	/** Steinberg–Guinan の強さ（無ければ、Steinberg–Guinan を選んでも Johnson–Cook のまま） */
	sg: AxiSteinberg | null;
	/** あれば強さと状態方程式は JH-2 で決まり（選んだものによらない）、ほかの欄は当たった瞬間の圧力の見積もりにだけ使う */
	jh2: { params: AxiJH2; K1: number; K2: number; K3: number } | null;
};

/**
 * アルミ合金 2024-T351（JIS の A2024）。2026-12-16 に A2017 から替えた（A2017 の値が載った出典が見つからず、ユーザーの決定）。
 * 構成則: 2024-T351 の Johnson & Cook（1983）の表 1（ρ 2770、cp 875、Tm 775 K、A 265 MPa、B 426 MPa、n 0.34、C 0.015、m 1.00）。原本の写しで確かめた。
 * 基準の温度は表に無いので 293 K。弾完全塑性の降伏応力は A。
 * 状態方程式・せん断弾性係数・破断の圧力・破壊則・Tillotson・相の目安: 2024 の確かめた値が無いので 6061-T6 の値（sph-al6061.ts）で代える。密度だけ 2024-T351 の 2770。
 * Steinberg–Guinan: Steinberg, Cochran & Guinan（1980）の表 I に 2024 の行が無いので 6061-T6 の値で代える（比熱は上の 875）
 */
const A2024_JC: AxiJohnsonCook = { A: 265e6, B: 426e6, n: 0.34, C: 0.015, m: 1.00, Tm: 775, T0: 293, cp: 875, rate0: 1 };
export const A2024: SphereSolid = {
	rho0: 2770,
	c0: AL6061.c0,
	s: AL6061.s,
	gamma0: AL6061.gamma0,
	a: AL6061.a,
	G: AL6061.G,
	Y: A2024_JC.A,
	pFrac: AL6061.pFrac,
	jc: A2024_JC,
	jcFail: AL6061_JC_FAIL,
	tillotson: AL_TILLOTSON,
	phaseE: AL_PHASE_E,
	sg: { ...AL6061_SG, cp: A2024_JC.cp },
	jh2: null,
};

/**
 * ポリカーボネート。
 * 状態方程式: Carter & Marsh（LA-13006-MS、1995）の表 I の Polycarbonate の行（ρ0 1.196 g/cm³）。低い枝 C0 2.33 km/s、S 1.57（up 0.4〜2.6 km/s）、
 * 高い枝 C0 2.06 km/s、S 1.39（up 3.6〜5.2 km/s）。変わり目 Pt 20.0 GPa では、低い枝で Pt に届く体積（V/V0 ≈ 0.594。表の (V/V0)t は .593）から、
 * 高い枝で Pt に届く体積（≈ 0.529。差は表の ΔV/V 11.4 % とほぼ合う）までを、圧力 Pt で一定とする（2026-12-16 のユーザーの決定）。
 * Grüneisen の係数は確かめた値が無いので 0（圧力は圧縮だけで決まる Hugoniot の式。2026-12-16 のユーザーの決定）。
 * 構成則: Dwivedi, Bradley & Casem（ARL-TR-5899、DTIC ADA566369、2012）の表 2（A 80 MPa、B 75 MPa、n 2、C 0.052001、m 0.548、Tm 562 K、cp 1.3 kJ/(kg·K)）と、
 * 本文の基準の温度 295 K・基準のひずみ速度 1 s⁻¹。Tm は融点ではなく当てはめの値（本文）。せん断弾性係数 0.93 GPa は表 1。
 * 破断の圧力: −0.14 GPa（Ravindran ら、arXiv:2210.12568 の板の衝突の試験。同じ論文が引く Majewski ら 1986 は 0.16 GPa）。
 * 破壊則（Johnson–Cook の損傷）の値は無い。相は数えない（融点・分解の目安を持たない）
 */
export const POLYCARBONATE: SphereSolid = {
	rho0: 1196,
	c0: 2330,
	s: 1.57,
	high: { c0: 2060, s: 1.39, pt: 20e9 },
	gamma0: 0,
	a: 0,
	G: 0.93e9,
	Y: 80e6,
	pFrac: -0.14e9,
	jc: { A: 80e6, B: 75e6, n: 2, C: 0.052001, m: 0.548, Tm: 562, T0: 295, cp: 1300, rate0: 1 },
	jcFail: null,
	tillotson: null,
	phaseE: null,
	sg: null,
	jh2: null,
};

/**
 * アルミナ（Al₂O₃、密度 3700 kg/m³ の品種）。Cronin ら（2003）「Implementation and Validation of the Johnson-Holmquist Ceramic Material Model in LS-Dyna」の表 1 の Al2O3 の列の JH-2 の値:
 * G 90.16 GPa、A 0.93、B 0.31、C 0、M 0.6、N 0.6、基準のひずみ速度 1、T 0.2 GPa、HEL 2.79 GPa、PHEL 1.46 GPa、D1 0.005、D2 1.0、
 * K1 130.95 GPa、K2・K3 0、β 1.0。砕けた強さの上限は表で NA なので設けない。膨らみ（bulking、β）は入れない。
 * 表の中で PHEL = K1·μHEL（130.95 × 0.01117 ≈ 1.46）と σHEL = 1.5(HEL − PHEL) ≈ 2.0 が合うのを確かめた。
 * 当たった瞬間の圧力の見積もりは c0 = √(K1/ρ0)、s = 0。相は数えない
 */
export const ALUMINA: SphereSolid = {
	rho0: 3700,
	c0: Math.sqrt(130.95e9 / 3700),
	s: 0,
	gamma0: 0,
	a: 0,
	G: 90.16e9,
	Y: 1.5 * (2.79e9 - 1.46e9),
	pFrac: -Infinity,
	jc: null,
	jcFail: null,
	tillotson: null,
	phaseE: null,
	sg: null,
	jh2: {
		params: { A: 0.93, B: 0.31, C: 0, M: 0.6, N: 0.6, rate0: 1, T: 0.2e9, sfmax: Infinity, hel: 2.79e9, phel: 1.46e9, D1: 0.005, D2: 1.0 },
		K1: 130.95e9,
		K2: 0,
		K3: 0,
	},
};
