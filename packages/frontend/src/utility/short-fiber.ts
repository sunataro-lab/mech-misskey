/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[shortfiber Vf=0.3 l=3 d=0.007 a11=0.7 fiber=cf matrix=ep]: 不連続繊維の複合材料の面内の弾性率（Mech-Misskey で追加）。
// 単位は mm・MPa。x 軸は配向テンソル a11 = ⟨cos²θ⟩ を測る向き、θ は x 軸からの繊維の角度。
//
// 1. 全部の繊維が同じ向きの短繊維の層: E11 は Halpin-Tsai の ξ = 2l/d、E22 は ξ = 2、G12 は ξ = 1、ν12 は複合則
//    出典: J. C. Halpin Affdl, J. L. Kardos, "The Halpin-Tsai equations: A review", Polymer Engineering and Science, 16(5), 344–352, 1976,
//    https://doi.org/10.1002/pen.760160512（書誌を出版社のページで確かめた。式は、教科書の標準の形）
// 2. 向きの分布: 2θ がフォン・ミーゼス分布に従うと仮定する。f(θ) = exp(κ cos 2θ)/(π I0(κ))、−90° ≤ θ < 90°
//    出典: R. Raghupathy, V. H. Barocas, "A Closed-Form Structural Model of Planar Fibrous Tissue Mechanics",
//    Journal of Biomechanics, 42(10), 1424–1428, 2009, https://doi.org/10.1016/j.jbiomech.2009.04.005
//    （https://pmc.ncbi.nlm.nih.gov/articles/PMC2707510/）の式（1）。⟨cos 2nθ⟩ = In(κ)/I0(κ) も同じ論文にある恒等式から
// 3. 剛性 Q̄(θ) を f(θ) で平均する（どの向きの繊維も同じひずみ）。Q̄ は cos 2θ と cos 4θ の 1 次式なので、2 つの平均だけで決まる
//    配向テンソルでの平均の考え方: S. G. Advani, C. L. Tucker III, "The Use of Tensors to Describe and Predict Fiber Orientation
//    in Short Fiber Composites", Journal of Rheology, 31(8), 751–784, 1987, https://doi.org/10.1122/1.549945（書誌と要旨を確かめた）
// 4. 比べる値: E = ηl·η0·Vf·Ef + (1 − Vf)·Em
//    ηl（長さの係数）: H. L. Cox, "The elasticity and strength of paper and other fibrous materials", British Journal of Applied Physics,
//    3(3), 72–79, 1952, https://doi.org/10.1088/0508-3443/3/3/302（書誌を確かめた）。
//    式と六方の並びの R/r = √(2π/(√3 Vf))（R は隣の繊維の中心までの距離）は、M. R. Piggott の教材 "Load Bearing Fibre Composites" の
//    式 5.7・5.15・5.23（https://www.chem-eng.utoronto.ca/wp-content/uploads/2015/08/load-bearing-fibre-composites.pdf）で確かめた
//    η0 = ⟨cos⁴θ⟩（配向の係数）: Krenchel の係数と呼ばれる。原典（H. Krenchel, "Fibre Reinforcement", 1964）は読んでいない

import { halpinTsai, offAxisEx, parseMixrule, qMatrix } from '@/utility/composite.js';
import type { Fiber, Lamina, M3, Matrix } from '@/utility/composite.js';
import { readNumbers, splitArgs } from '@/utility/mech-args.js';

export type ShortFiberInput = {
	fiber: Fiber;
	matrix: Matrix;
	Vf: number;
	/** 繊維の長さと直径 [mm] */
	l: number;
	d: number;
	/** 配向テンソルの成分 ⟨cos²θ⟩。0.5 で面内のばらばら、1 で全部が x の向き、0 で全部が y の向き */
	a11: number;
};

/** `$[shortfiber …]` の中身を読む。繊維と樹脂の書き方は $[mixrule] と同じ。読めなければ null */
export function parseShortFiber(src: string): ShortFiberInput | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0 || a.rest.length > 0) return null;
	const own = ['l', 'd', 'a11'];
	const v = readNumbers(new Map([...a.kv].filter(([k]) => own.includes(k))), {
		l: { def: 3, min: 0.001, max: 1000 },
		d: { def: 0.007, min: 0.001, max: 10 },
		a11: { def: 0.7, min: 0, max: 1 },
	});
	// 繊維は直径より短くない（円板の形には、この式は使えない）。ξ は l/d から決まるので、書く所を作らない
	if (v == null || v.l < v.d || a.kv.has('xi2') || a.kv.has('xi12')) return null;
	const rest = [...a.kv].filter(([k]) => !own.includes(k)).map(([k, raw]) => `${k}=${raw}`);
	if (!a.kv.has('Vf')) rest.push('Vf=0.3');
	const mix = parseMixrule(rest.join(' '));
	if (mix == null) return null;
	const input: ShortFiberInput = { fiber: mix.fiber, matrix: mix.matrix, Vf: mix.Vf, ...v };
	// 長さのスライダーは直径まで下がる。E11 は短いほど小さいので、いちばん短い所で成り立てば、どこでも成り立つ
	return solveShortFiber({ ...input, l: input.d }) == null || solveShortFiber(input) == null ? null : input;
}

// ---- 向きの分布 ----

/** この κ から先は、I1/I0 を κ の逆べきの級数で出す */
const SERIES_FROM = 500;

/**
 * 1 − I1(κ)/I0(κ) と I2(κ)/I0(κ)。
 * I1/I0・I2/I1 は連分数（下から上へ。全部が正の足し算なので桁落ちしない）。I2/I0 は 2 つの積で、1 − 2(I1/I0)/κ の引き算を使わない
 */
export function besselRatios(k: number): { m1: number; q1: number; m2: number } {
	if (k <= 0) return { m1: 0, q1: 1, m2: 0 };
	if (k > SERIES_FROM) {
		const u = 1 / k;
		// I1/I0 = 1 − 1/(2κ) − 1/(8κ²) − 1/(8κ³) − 25/(128κ⁴) − …
		const q1 = u * (1 / 2 + u * (1 / 8 + u * (1 / 8 + u * 25 / 128)));
		return { m1: 1 - q1, q1, m2: 1 - 2 * (1 - q1) * u };
	}
	let r = 0;
	let r1 = 0;
	// r = I(n)/I(n−1) = 1/(2n/κ + I(n+1)/I(n))
	for (let n = 30 + Math.ceil(12 * Math.sqrt(k)); n >= 1; n--) {
		r1 = r;
		r = 1 / (2 * n / k + r);
	}
	return { m1: r, q1: 1 - r, m2: r * r1 };
}

export type Orientation = {
	/** 分布の鋭さ κ（全部の繊維が同じ向きなら ∞） */
	kappa: number;
	/** ⟨cos 2θ⟩ と ⟨cos 4θ⟩ */
	c2: number;
	c4: number;
};

/** a11 から、κ と 2 つの平均を決める。⟨cos 2θ⟩ = 2a11 − 1 */
export function orientationOf(a11: number): Orientation {
	const c2 = 2 * a11 - 1;
	const m = Math.abs(c2);
	/** 1 − m。a11 が 1 や 0 の近くでも桁落ちしないように、a11 から直に出す */
	const q = 2 * Math.min(a11, 1 - a11);
	if (q <= 0) return { kappa: Infinity, c2, c4: 1 };
	// ばらばらに近いとき: I1/I0 ≈ κ/2、I2/I0 ≈ κ²/8
	if (m < 1e-7) return { kappa: 2 * m, c2, c4: m * m / 2 };
	// I1/I0 は κ について増え続ける。ln κ の二分法で解く。1 に近い側は 1 − m のほうで比べる
	let lo = Math.log(m);
	let hi = Math.log(2 / q + 10);
	for (let i = 0; i < 60; i++) {
		const mid = (lo + hi) / 2;
		const r = besselRatios(Math.exp(mid));
		if (m < 0.5 ? r.m1 < m : r.q1 > q) lo = mid; else hi = mid;
	}
	const kappa = Math.exp((lo + hi) / 2);
	return { kappa, c2, c4: besselRatios(kappa).m2 };
}

/**
 * 分布から取り出す向き [°]。u は 0〜1（累積の割合）。同じ u なら、a11 を動かしたときに向きがなめらかに変わる
 */
export function orientationQuantiles(a11: number, us: readonly number[]): number[] {
	const { kappa } = orientationOf(a11);
	const turn = a11 < 0.5 ? 90 : 0;
	if (!Number.isFinite(kappa)) return us.map(() => turn);
	// 鋭い分布では、幅 1/(2√κ) の 8 倍の外は無視できる
	const w = Math.min(Math.PI / 2, 4 / Math.sqrt(kappa));
	const N = 400;
	const cdf = [0];
	const f = (t: number) => Math.exp(kappa * (Math.cos(2 * t) - 1));
	for (let i = 0; i < N; i++) cdf.push(cdf[i] + (f(-w + 2 * w * i / N) + f(-w + 2 * w * (i + 1) / N)) / 2);
	return us.map((u) => {
		const target = u * cdf[N];
		let i = cdf.findIndex(c => c >= target);
		if (i <= 0) i = 1;
		const t = (target - cdf[i - 1]) / ((cdf[i] - cdf[i - 1]) || 1);
		return turn + (-w + 2 * w * (i - 1 + t) / N) * 180 / Math.PI;
	});
}

/** 絵に描く繊維の数 */
const FIBER_COUNT = 60;

/** 絵に描く繊維の位置（0〜1）と、向きを取り出す割合 u。いつも同じ並びになる（u は等間隔に取って混ぜるので、絵の向きの偏りが小さい） */
export function fiberSeeds(): { x: number; y: number; u: number }[] {
	// mulberry32
	let state = 20261228;
	const random = () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
	// 位置は 12 × 5 の枠の中で散らす（固まりと抜けを減らす）。割合は並べ替える
	const us = Array.from({ length: FIBER_COUNT }, (_, i) => (i + 0.5) / FIBER_COUNT);
	for (let i = us.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[us[i], us[j]] = [us[j], us[i]];
	}
	return us.map((u, i) => ({ x: (i % 12 + random()) / 12, y: (Math.floor(i / 12) + random()) / 5, u }));
}

// ---- 弾性率 ----

/** 全部の繊維が同じ向きの層。平面応力の剛性が成り立たない値の組なら null */
export function alignedPly({ fiber: f, matrix: mt, Vf, l, d }: ShortFiberInput): Lamina | null {
	const Gm = mt.E / (2 * (1 + mt.nu));
	const E1 = halpinTsai(f.E1, mt.E, 2 * l / d, Vf);
	const E2 = halpinTsai(f.E2, mt.E, 2, Vf);
	const nu12 = f.nu12 * Vf + mt.nu * (1 - Vf);
	if (!(E1 > 0) || !(E2 > 0) || nu12 * nu12 >= E1 / E2) return null;
	// 強度・熱膨張・厚さは使わない
	return { E1, E2, G12: halpinTsai(f.G12, Gm, 1, Vf), nu12, a1: 0, a2: 0, Xt: 1, Xc: 1, Yt: 1, Yc: 1, S: 1, t: 1 };
}

export type Averaged = { A11: number; A12: number; A22: number; A66: number };

/** 剛性の平均。Q̄11 = U1 + U2 cos 2θ + U3 cos 4θ などの U を使う。分布は x 軸について対称なので、A16 = A26 = 0 */
export function averageStiffness(q: M3, c2: number, c4: number): Averaged {
	const [Q11, Q12, , , Q22, , , , Q66] = q;
	const U1 = (3 * Q11 + 3 * Q22 + 2 * Q12 + 4 * Q66) / 8;
	const U2 = (Q11 - Q22) / 2;
	const U3 = (Q11 + Q22 - 2 * Q12 - 4 * Q66) / 8;
	const U4 = (Q11 + Q22 + 6 * Q12 - 4 * Q66) / 8;
	const U5 = (Q11 + Q22 - 2 * Q12 + 4 * Q66) / 8;
	return { A11: U1 + U2 * c2 + U3 * c4, A22: U1 - U2 * c2 + U3 * c4, A12: U4 - U3 * c4, A66: U5 - U3 * c4 };
}

/** Cox の長さの係数 ηl = 1 − tanh(βl/2)/(βl/2)、β = (2/d)√(2Gm/(Ef ln(R/r)))。繊維の並びは六方と置く */
export function coxLengthFactor({ fiber, matrix, Vf, l, d }: ShortFiberInput): number {
	if (Vf <= 0) return 0;
	const Gm = matrix.E / (2 * (1 + matrix.nu));
	const x = (l / d) * Math.sqrt(2 * Gm / (fiber.E1 * 0.5 * Math.log(2 * Math.PI / (Math.sqrt(3) * Vf))));
	// x が小さいときは級数で（1 − tanh(x)/x の桁落ちを避ける）
	return x < 1e-2 ? x * x / 3 - 2 * x ** 4 / 15 : 1 - Math.tanh(x) / x;
}

export type ShortFiberResult = {
	ply: Lamina;
	orientation: Orientation;
	Ex: number;
	Ey: number;
	Gxy: number;
	nuxy: number;
	/** 繊維の向きが面内でばらばら（a11 = 0.5）のときの弾性率 */
	Erandom: number;
	/** 比べる値 */
	etaL: number;
	eta0: number;
	Eck: number;
};

export function solveShortFiber(input: ShortFiberInput): ShortFiberResult | null {
	const ply = alignedPly(input);
	if (ply == null) return null;
	const q = qMatrix(ply);
	const orientation = orientationOf(input.a11);
	const { A11, A12, A22, A66 } = averageStiffness(q, orientation.c2, orientation.c4);
	const r = averageStiffness(q, 0, 0);
	const etaL = coxLengthFactor(input);
	// cos⁴θ = 3/8 + cos 2θ/2 + cos 4θ/8
	const eta0 = 3 / 8 + orientation.c2 / 2 + orientation.c4 / 8;
	const out: ShortFiberResult = {
		ply,
		orientation,
		Ex: A11 - A12 * A12 / A22,
		Ey: A22 - A12 * A12 / A11,
		Gxy: A66,
		nuxy: A12 / A22,
		Erandom: r.A11 - r.A12 * r.A12 / r.A11,
		etaL,
		eta0,
		Eck: etaL * eta0 * input.Vf * input.fiber.E1 + (1 - input.Vf) * input.matrix.E,
	};
	return [out.Ex, out.Ey, out.Gxy, out.nuxy, out.Eck].every(Number.isFinite) && out.Ex > 0 && out.Ey > 0 && out.Gxy > 0 ? out : null;
}

/** x 軸から φ [°] の向きの弾性率 [MPa] */
export function modulusAt(r: ShortFiberResult, phi: number): number {
	return offAxisEx({ ...r.ply, E1: r.Ex, E2: r.Ey, G12: r.Gxy, nu12: r.nuxy }, phi);
}
