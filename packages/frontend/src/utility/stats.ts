/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 品質工学の MFM（xbar・cpk・doe）が使う統計の芯（Mech-Misskey で追加。mech.14）。
// erfc は係数表を使わず、DLMF の級数と連分数で求める。
//   - 0 ≤ x < 1.5: DLMF 7.6.2 erf x = (2/√π) e^{−x²} Σ 2ⁿ x^{2n+1} / (1·3·…·(2n+1))（項はすべて正）から erfc = 1 − erf
//   - x ≥ 1.5: DLMF 7.9.2 √π e^{x²} erfc x = 2x / (2x² + 1 − 1·2 / (2x² + 5 − 3·4 / (2x² + 9 − …)))（修正 Lentz 法）
// どちらも項の大きさで収束を見て打ち切る。級数の側は 1 − erf の桁落ちが x とともに増えるので、1.5 で連分数に替える。
// 相対誤差は 2e-14 ほど（試験で、60 桁で計算した値と、2 つの式の重なる範囲で照らす）。
// e^{−x²} は x を 1/16 の倍数と残りに分けて x² の丸めを抑える。

const SQRT_PI = Math.sqrt(Math.PI);
const EPS = 1e-17;
const MAX_TERMS = 500;

/** e^{−x²}（x ≥ 0）。x = h + d（h は 1/16 の倍数）として x² = h² + d(x + h) と分ける */
function expMinusSquare(x: number): number {
	const h = Math.trunc(x * 16) / 16;
	const d = x - h;
	return Math.exp(-h * h) * Math.exp(-d * (x + h));
}

/** 0 ≤ x の erf を DLMF 7.6.2 の級数で（x が大きいと項が多くなるので x < 3 程度で使う） */
export function erfSeries(x: number): number {
	if (x === 0) return 0;
	const x2 = 2 * x * x;
	let term = x;
	let sum = x;
	for (let n = 0; n < MAX_TERMS; n++) {
		term *= x2 / (2 * n + 3);
		sum += term;
		if (term < sum * EPS) break;
	}
	return (2 / SQRT_PI) * expMinusSquare(x) * sum;
}

/** x > 0 の √π e^{x²} erfc x を DLMF 7.9.2 の連分数（修正 Lentz 法）で */
export function erfcxContinuedFraction(x: number): number {
	const z2 = 2 * x * x;
	const tiny = 1e-300;
	// f = b0 + a1/(b1 + a2/(b2 + …))、b_k = 2x² + 4k + 1、a_k = −(2k − 1)(2k)
	let f = z2 + 1;
	let c = f;
	let d = 0;
	for (let k = 1; k < MAX_TERMS; k++) {
		const a = -(2 * k - 1) * (2 * k);
		const b = z2 + 4 * k + 1;
		d = b + a * d;
		if (Math.abs(d) < tiny) d = tiny;
		c = b + a / c;
		if (Math.abs(c) < tiny) c = tiny;
		d = 1 / d;
		const delta = c * d;
		f *= delta;
		if (Math.abs(delta - 1) < EPS * 4) break;
	}
	return (2 * x) / f;
}

/** 相補誤差関数 erfc x（実数）。NaN は NaN */
export function erfc(x: number): number {
	if (Number.isNaN(x)) return NaN;
	if (x < 0) return 2 - erfc(-x);
	if (x === 0) return 1;
	if (x < 1.5) return 1 - erfSeries(x);
	if (x > 27.3) return 0; // e^{−x²} が倍精度で 0 になる
	return (erfcxContinuedFraction(x) / SQRT_PI) * expMinusSquare(x);
}

/** 誤差関数 erf x */
export function erf(x: number): number {
	if (Number.isNaN(x)) return NaN;
	if (x < 0) return -erf(-x);
	if (x < 2) return erfSeries(x);
	return 1 - erfc(x);
}

/** 標準正規分布の上側の確率 P(Z > z) = erfc(z/√2)/2 */
export function normalTail(z: number): number {
	return erfc(z / Math.SQRT2) / 2;
}

/** 標準正規分布の分布関数 Φ(z) */
export function normalCdf(z: number): number {
	return normalTail(-z);
}

/** 標準正規分布の密度 φ(z) */
export function normalPdf(z: number): number {
	return Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
}

/** 平均 */
export function mean(xs: readonly number[]): number {
	let s = 0;
	for (const x of xs) s += x;
	return s / xs.length;
}

/** 標本標準偏差（n − 1 で割る）。2 個未満は NaN */
export function sampleStd(xs: readonly number[]): number {
	if (xs.length < 2) return NaN;
	const m = mean(xs);
	let s = 0;
	for (const x of xs) s += (x - m) * (x - m);
	return Math.sqrt(s / (xs.length - 1));
}

/** 範囲（最大 − 最小） */
export function range(xs: readonly number[]): number {
	let lo = Infinity;
	let hi = -Infinity;
	for (const x of xs) {
		if (x < lo) lo = x;
		if (x > hi) hi = x;
	}
	return hi - lo;
}

/**
 * X̄-R 管理図の係数（群の大きさ n = 2〜10）。A2・D3・D4 は NIST/SEMATECH e-Handbook §6.3.2.1 の表の値。
 * d2 は範囲の期待値（正規分布の n 個の範囲の平均を σ で割った値）で、試験で定義の積分と照らす。
 */
export const CONTROL_CHART_CONSTANTS: Readonly<Record<number, { A2: number; D3: number; D4: number; d2: number }>> = {
	2: { A2: 1.880, D3: 0, D4: 3.267, d2: 1.128 },
	3: { A2: 1.023, D3: 0, D4: 2.575, d2: 1.693 },
	4: { A2: 0.729, D3: 0, D4: 2.282, d2: 2.059 },
	5: { A2: 0.577, D3: 0, D4: 2.115, d2: 2.326 },
	6: { A2: 0.483, D3: 0, D4: 2.004, d2: 2.534 },
	7: { A2: 0.419, D3: 0.076, D4: 1.924, d2: 2.704 },
	8: { A2: 0.373, D3: 0.136, D4: 1.864, d2: 2.847 },
	9: { A2: 0.337, D3: 0.184, D4: 1.816, d2: 2.970 },
	10: { A2: 0.308, D3: 0.223, D4: 1.777, d2: 3.078 },
};

/** 群の大きさの範囲 */
export const GROUP_SIZE_MIN = 2;
export const GROUP_SIZE_MAX = 10;

/**
 * 値の並びを読む。行（改行か ;）が群、値は , か空白で区切る。数でない語があれば null。
 * 空行は飛ばす。
 */
export function readGroups(body: string): number[][] | null {
	const groups: number[][] = [];
	for (const raw of body.split(/[\n;]/)) {
		const line = raw.trim();
		if (line === '') continue;
		const row: number[] = [];
		for (const w of line.split(/[\s,]+/)) {
			if (w === '') continue;
			if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(w)) return null;
			const v = Number(w);
			if (!Number.isFinite(v)) return null;
			row.push(v);
		}
		if (row.length > 0) groups.push(row);
	}
	return groups;
}
