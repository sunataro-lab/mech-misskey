/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// F 分布の上側の確率（Mech-Misskey で追加。mech.14 の $[doe] の分散分析が使う）。
// 正則化された不完全ベータ関数 I_x(a,b) を DLMF の連分数で求める。
//   - DLMF 8.17.22: I_x(a,b) = x^a (1−x)^b / (a B(a,b)) · 1/(1+ d_1/(1+ d_2/(1+ …)))
//   - DLMF 8.17.23: d_{2m} = m(b−m)x / ((a+2m−1)(a+2m))
//   - DLMF 8.17.24: d_{2m+1} = −(a+m)(a+b+m)x / ((a+2m)(a+2m+1))
//   - x > (a+1)/(a+b+2) では収束が遅いので、DLMF 8.17.4 I_x(a,b) = 1 − I_{1−x}(b,a) で裏返す
// 連分数は修正 Lentz 法で評価する。
// a・b は自由度の半分（半整数）だけを扱い、B(a,b) = Γ(a)Γ(b)/Γ(a+b) のガンマ関数は近似式を使わず
// Γ(n) = (n−1)!、Γ(n+1/2) = √π · (1/2)(3/2)…(n−1/2) の積を対数の和で正確に出す（Γ(100) を超えるとあふれるため対数で持つ）。
// P(F > f) = I_{d2/(d2+d1 f)}(d2/2, d1/2)（Abramowitz & Stegun 26.6.2 の Q(F|ν1,ν2) = I_x(ν2/2, ν1/2)、x = ν2/(ν2+ν1F)）。

/** 自由度の上限（これを超える自由度は NaN を返す） */
export const FDIST_DOF_MAX = 1000;

const EPS = 1e-16;
const TINY = 1e-300;
const MAX_ITER = 2000;
const LN_SQRT_PI = 0.5 * Math.log(Math.PI);

/** 2a が正の整数のときの ln Γ(a)。それ以外は NaN */
export function lnGammaHalf(a: number): number {
	const twoA = 2 * a;
	if (!Number.isInteger(twoA) || twoA < 1 || twoA > 4 * FDIST_DOF_MAX) return NaN;
	let s = 0;
	if (twoA % 2 === 0) {
		// Γ(n) = (n−1)!
		for (let k = 2; k < a; k++) s += Math.log(k);
		return s;
	}
	// Γ(n + 1/2) = √π · Π_{k=0}^{n−1} (k + 1/2)
	s = LN_SQRT_PI;
	for (let k = 0.5; k < a; k++) s += Math.log(k);
	return s;
}

/** ln B(a,b)（2a・2b は正の整数） */
export function lnBetaHalf(a: number, b: number): number {
	return lnGammaHalf(a) + lnGammaHalf(b) - lnGammaHalf(a + b);
}

/** DLMF 8.17.22 の連分数 1 + d_1/(1 + d_2/(1 + …)) を修正 Lentz 法で */
function betaContinuedFraction(x: number, a: number, b: number): number {
	let f = 1;
	let c = f;
	let d = 0;
	for (let n = 1; n <= MAX_ITER; n++) {
		let dn: number;
		if (n % 2 === 0) {
			const m = n / 2;
			dn = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)); // DLMF 8.17.23
		} else {
			const m = (n - 1) / 2;
			dn = -((a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1)); // DLMF 8.17.24
		}
		d = 1 + dn * d;
		if (Math.abs(d) < TINY) d = TINY;
		c = 1 + dn / c;
		if (Math.abs(c) < TINY) c = TINY;
		d = 1 / d;
		const delta = c * d;
		f *= delta;
		if (Math.abs(delta - 1) < EPS * 4) break;
	}
	return f;
}

/**
 * 正則化された不完全ベータ関数 I_x(a,b)（2a・2b は正の整数）。
 * xc に 1 − x を渡すと、x が 1 に近いときの桁落ちを避けられる。
 */
export function betaRegularized(x: number, a: number, b: number, xc: number = 1 - x, flipped = false): number {
	if (Number.isNaN(x) || Number.isNaN(xc)) return NaN;
	const lnB = lnBetaHalf(a, b);
	if (Number.isNaN(lnB)) return NaN;
	if (x <= 0) return 0;
	if (xc <= 0) return 1;
	// DLMF 8.17.4 で裏返す
	// 裏返すのは 1 回だけ（x と xc の丸めで両方の条件が成り立つと、行き来が止まらないため）
	if (!flipped && x > (a + 1) / (a + b + 2)) return 1 - betaRegularized(xc, b, a, x, true);
	const front = Math.exp(a * Math.log(x) + b * Math.log(xc) - lnB - Math.log(a));
	return front / betaContinuedFraction(x, a, b);
}

/**
 * 自由度 (d1, d2) の F 分布の上側の確率 P(F > f)。
 * 自由度は 1〜FDIST_DOF_MAX の整数。範囲の外・NaN は NaN。f ≤ 0 は 1、f = ∞ は 0
 */
export function fTail(f: number, d1: number, d2: number): number {
	if (!Number.isInteger(d1) || !Number.isInteger(d2) || d1 < 1 || d2 < 1 || d1 > FDIST_DOF_MAX || d2 > FDIST_DOF_MAX) return NaN;
	if (Number.isNaN(f)) return NaN;
	if (f <= 0) return 1;
	if (f === Infinity) return 0;
	const den = d2 + d1 * f;
	const x = d2 / den;
	const xc = (d1 * f) / den;
	const p = betaRegularized(x, d2 / 2, d1 / 2, xc);
	return Math.min(1, Math.max(0, p));
}
