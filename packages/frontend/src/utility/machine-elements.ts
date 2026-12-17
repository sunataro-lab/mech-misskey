/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 機械要素の MFM（Mech-Misskey で追加。mech.11）: 転がり軸受の寿命 $[rbearing]、圧縮コイルばね $[spring]、軸の径 $[shaft]。
// 材料や軸受の値（C・G・許容応力）は使う人が入れる（2026-12-17 の決定）。

import { readNumbers, splitArgs } from '@/utility/mech-args.js';

// ---------------------------------------------------------------- 転がり軸受

export const RBEARING_KINDS = ['ball', 'roller'] as const;
export type RbearingKind = typeof RBEARING_KINDS[number];

export const RBEARING_RANGES = {
	C: { def: Number.NaN, min: 0, max: 1e6, open: true },
	Fr: { def: Number.NaN, min: 0, max: 1e6 },
	Fa: { def: 0, min: 0, max: 1e6 },
	X: { def: Number.NaN, min: 0, max: 10 },
	Y: { def: Number.NaN, min: 0, max: 20 },
	e: { def: Number.NaN, min: 0, max: 10, open: true },
	n: { def: Number.NaN, min: 0, max: 1e6, open: true },
} as const;

export type RbearingInput = {
	kind: RbearingKind;
	/** 基本動定格荷重（Fr・Fa と同じ単位） */
	C: number;
	Fr: number;
	Fa: number;
	/** Fa があるときの係数（Fa = 0 なら null） */
	X: number | null;
	Y: number | null;
	e: number | null;
	/** 回転速度 [min⁻¹]（無ければ時間の寿命は出さない） */
	n: number | null;
};

/** `$[rbearing ball C=30 Fr=3 Fa=1 X=0.56 Y=1.6 e=0.27 n=1500]` の中身。読めなければ null */
export function parseRbearing(src: string): RbearingInput | null {
	const args = splitArgs(src);
	if (args == null || args.dup.length > 0 || args.rest.length > 1) return null;
	const kind = args.rest[0] ?? 'ball';
	if (!(RBEARING_KINDS as readonly string[]).includes(kind)) return null;
	if (!args.kv.has('C') || !args.kv.has('Fr')) return null;
	const v = readNumbers(args.kv, RBEARING_RANGES);
	if (v == null) return null;
	const has = (k: string) => args.kv.has(k);
	let X: number | null = null;
	let Y: number | null = null;
	let e: number | null = null;
	if (v.Fa > 0) {
		// アキシアル荷重があるときは、軸受の資料の X・Y・e を 3 つとも書いてもらう
		if (!has('X') || !has('Y') || !has('e')) return null;
		X = v.X; Y = v.Y; e = v.e;
	} else if (has('X') || has('Y') || has('e')) {
		// Fa = 0 なら使わない。書いてあっても読めることは確かめる（readNumbers が範囲を見た）
		X = has('X') ? v.X : null;
		Y = has('Y') ? v.Y : null;
		e = has('e') ? v.e : null;
	}
	const input: RbearingInput = { kind: kind as RbearingKind, C: v.C, Fr: v.Fr, Fa: v.Fa, X, Y, e, n: has('n') ? v.n : null };
	// 荷重が無い（動等価荷重が 0）ものは寿命が決まらない
	if (!(equivalentLoad(input).P > 0)) return null;
	return input;
}

export type RbearingResult = {
	/** 寿命の指数（玉 3、ころ 10/3） */
	p: number;
	/** 動等価荷重 */
	P: number;
	/** Fa/Fr > e で X・Y を使ったか */
	usedXY: boolean;
	/** 基本定格寿命 [10⁶ 回転] */
	L10: number;
	/** 時間の寿命 [h]（n が無ければ null） */
	L10h: number | null;
};

/** 寿命の指数 */
export function lifeExponent(kind: RbearingKind): number {
	return kind === 'ball' ? 3 : 10 / 3;
}

/** 動等価荷重。Fa/Fr ≤ e なら Fr、超えれば X·Fr + Y·Fa */
export function equivalentLoad(input: RbearingInput): { P: number; usedXY: boolean } {
	if (input.Fa > 0 && input.X != null && input.Y != null && input.e != null) {
		const ratio = input.Fr > 0 ? input.Fa / input.Fr : Infinity;
		if (ratio > input.e) return { P: input.X * input.Fr + input.Y * input.Fa, usedXY: true };
	}
	return { P: input.Fr, usedXY: false };
}

/** 寿命。P = 0 なら null（荷重が無い） */
export function solveRbearing(input: RbearingInput): RbearingResult | null {
	const p = lifeExponent(input.kind);
	const { P, usedXY } = equivalentLoad(input);
	if (!(P > 0)) return null;
	const L10 = (input.C / P) ** p;
	const L10h = input.n == null ? null : 1e6 * L10 / (60 * input.n);
	return { p, P, usedXY, L10, L10h };
}

// ---------------------------------------------------------------- 圧縮コイルばね

export const SPRING_RANGES = {
	d: { def: Number.NaN, min: 0, max: 100, open: true },
	D: { def: Number.NaN, min: 0, max: 2000, open: true },
	Na: { def: Number.NaN, min: 0, max: 1000, open: true },
	G: { def: Number.NaN, min: 0, max: 500, open: true },
	F: { def: Number.NaN, min: 0, max: 1e6 },
} as const;

export type SpringInput = {
	/** 線径 [mm] */
	d: number;
	/** コイルの平均径 [mm] */
	D: number;
	/** 有効巻数 */
	Na: number;
	/** 横弾性係数 [GPa] */
	G: number;
	/** 荷重 [N]（無ければ応力とたわみは出さない） */
	F: number | null;
};

/** ばね指数の目安の範囲（JIS B 2704-1 の原案の 6.3.3。冷間成形 3〜22、熱間成形 3〜15） */
export const SPRING_INDEX_RANGE = [3, 22] as const;

/** `$[spring d=4 D=32 Na=8 G=78.5 F=100]` の中身。読めなければ null */
export function parseSpring(src: string): SpringInput | null {
	const args = splitArgs(src);
	if (args == null || args.dup.length > 0 || args.rest.length > 0) return null;
	for (const k of ['d', 'D', 'Na', 'G']) if (!args.kv.has(k)) return null;
	const v = readNumbers(args.kv, SPRING_RANGES);
	if (v == null) return null;
	// 平均径が線径より大きくないと、コイルにならない
	if (!(v.D > v.d)) return null;
	return { d: v.d, D: v.D, Na: v.Na, G: v.G, F: args.kv.has('F') ? v.F : null };
}

/** ワールの応力修正係数 κ = (4c − 1)/(4c − 4) + 0.615/c */
export function wahlFactor(c: number): number {
	return (4 * c - 1) / (4 * c - 4) + 0.615 / c;
}

export type SpringResult = {
	/** ばね指数 D/d */
	c: number;
	/** ばね定数 [N/mm] */
	k: number;
	/** ワールの係数 */
	kappa: number;
	/** 修正前のねじり応力 [MPa]（F が無ければ null） */
	tau0: number | null;
	/** 修正後のねじり応力 [MPa] */
	tau: number | null;
	/** たわみ [mm] */
	delta: number | null;
	/** ばね指数が目安の外 */
	indexOutside: boolean;
};

export function solveSpring(input: SpringInput): SpringResult {
	const { d, D, Na, G, F } = input;
	const c = D / d;
	// G [GPa] → [N/mm²]
	const k = G * 1e3 * d ** 4 / (8 * Na * D ** 3);
	const kappa = wahlFactor(c);
	const tau0 = F == null ? null : 8 * F * D / (Math.PI * d ** 3);
	return {
		c,
		k,
		kappa,
		tau0,
		tau: tau0 == null ? null : kappa * tau0,
		delta: F == null ? null : F / k,
		indexOutside: c < SPRING_INDEX_RANGE[0] || c > SPRING_INDEX_RANGE[1],
	};
}

// ---------------------------------------------------------------- 軸の径

export const SHAFT_RANGES = {
	M: { def: 0, min: 0, max: 1e6 },
	T: { def: 0, min: 0, max: 1e6 },
	sa: { def: Number.NaN, min: 0, max: 1e4, open: true },
	ta: { def: Number.NaN, min: 0, max: 1e4, open: true },
	k: { def: 0, min: 0, max: 0.95 },
} as const;

export type ShaftInput = {
	/** 曲げモーメント [N·m] */
	M: number;
	/** ねじりモーメント [N·m] */
	T: number;
	/** 許容曲げ応力 [MPa] */
	sa: number;
	/** 許容せん断応力 [MPa] */
	ta: number;
	/** ta を書かずに sa/2 にしたか */
	taDefault: boolean;
	/** 中空の内径と外径の比 */
	k: number;
};

/** `$[shaft M=200 T=300 sa=60 ta=40 k=0]` の中身。読めなければ null */
export function parseShaft(src: string): ShaftInput | null {
	const args = splitArgs(src);
	if (args == null || args.dup.length > 0 || args.rest.length > 0) return null;
	if (!args.kv.has('sa')) return null;
	const v = readNumbers(args.kv, SHAFT_RANGES);
	if (v == null) return null;
	if (!(v.M > 0 || v.T > 0)) return null;
	const taDefault = !args.kv.has('ta');
	return { M: v.M, T: v.T, sa: v.sa, ta: taDefault ? v.sa / 2 : v.ta, taDefault, k: v.k };
}

export type ShaftResult = {
	/** 相当ねじりモーメント √(M² + T²) [N·m]（最大せん断応力説） */
	Te: number;
	/** 相当曲げモーメント (M + Te)/2 [N·m]（最大主応力説） */
	Me: number;
	/** 各説で要る外径 [mm] */
	dTau: number;
	dSigma: number;
	/** せん断ひずみエネルギー説 √(M² + 3T²/4) での外径 [mm]（比べるため） */
	dMises: number;
	/** 要る外径 = max(dTau, dSigma) */
	d: number;
};

/** 中空なら 1 − k⁴ で割る */
function shaftDiameter(coef: number, moment: number, allow: number, k: number): number {
	// N·m → N·mm
	return Math.cbrt(coef * moment * 1e3 / (Math.PI * allow * (1 - k ** 4)));
}

export function solveShaft(input: ShaftInput): ShaftResult {
	const { M, T, sa, ta, k } = input;
	const Te = Math.hypot(M, T);
	const Me = (M + Te) / 2;
	const dTau = shaftDiameter(16, Te, ta, k);
	const dSigma = shaftDiameter(32, Me, sa, k);
	const dMises = shaftDiameter(32, Math.sqrt(M * M + 0.75 * T * T), sa, k);
	return { Te, Me, dTau, dSigma, dMises, d: Math.max(dTau, dSigma) };
}
