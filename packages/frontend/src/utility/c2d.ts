/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[c2d 1/(s+1) T=0.1 method=zoh]: 伝達関数の離散化（零次ホールド・双一次変換）と z 平面（Mech-Misskey で追加。mech.14）
// 式の読み方は $[step] と同じ（splitControlSource・parseTransferFunction）。離散化の芯は lti.ts。
// 多項式は control.ts と同じく、係数を次数の低い順に並べた配列。

import type { Complex, Poly, TransferFunction } from '@/utility/control.js';
import type { PlaneBounds, PoleZeroEntry } from '@/utility/control-complex.js';
import type { StateSpace } from '@/utility/lti.js';
import { ControlError, MAX_SOURCE_LENGTH, autoTimeSpan, degree, formatPoly, parseTransferFunction, polyRoots, splitControlSource, trimPoly } from '@/utility/control.js';
import { groupRoots, poleZero } from '@/utility/control-complex.js';
import { MAX_ORDER, c2dTustin, c2dZoh, simulateContinuous, simulateDiscrete, tfToSs, zoh } from '@/utility/lti.js';

export type C2dMethod = 'zoh' | 'tustin';

/** サンプリング周期 T の範囲 [s] */
export const C2D_T_MIN = 1e-6;
export const C2D_T_MAX = 1e4;
/** 離散のステップ応答のサンプルの数の上限 */
export const C2D_MAX_SAMPLES = 400;
/** 離散のステップ応答のサンプルの数の下限（T が応答の時間より長いときも、これだけは描く） */
const MIN_SAMPLES = 10;
/** 連続のステップ応答の点の数の上限 */
const MAX_POINTS = 600;
/** e^{Re(p) T} があふれる手前（e^{700} ≈ 1e304） */
const MAX_EXP = 700;
/** 桁落ちの見積もり（相対誤差）の上限。表示は有効数字 4 桁 */
const MAX_LOSS = 1e-4;
/** 図の範囲の半径の上限（これより遠い根は図の外。値は一覧に出す） */
const MAX_VIEW = 4;

export type C2dInput = { tf: TransferFunction; t: number; method: C2dMethod };

/**
 * 読めないときの理由。invalid は書き方が読めない（原文のまま出す）。
 * tooLong は原文が長すぎる、order は分母の次数が 1〜6 でない、improper は分子の次数が分母より高い、
 * zeroDenominator は分母が 0、period は T が無いか範囲の外、method は method= が zoh・tustin でない
 */
export type C2dErrorCode = 'invalid' | 'tooLong' | 'order' | 'improper' | 'zeroDenominator' | 'period' | 'method';

export type C2dParse = { kind: 'ok'; input: C2dInput } | { kind: 'error'; code: C2dErrorCode };

/** 関数の中身を読む。例外は投げない */
export function parseC2d(source: string): C2dParse {
	const err = (code: C2dErrorCode): C2dParse => ({ kind: 'error', code });
	if (typeof source !== 'string') return err('invalid');
	if (source.length > MAX_SOURCE_LENGTH) return err('tooLong');
	// method= は値が数でないので、splitControlSource に渡す前に外す
	let method: C2dMethod | null = null;
	const rest: string[] = [];
	for (const token of source.trim().split(/\s+/)) {
		const m = /^method=(.*)$/i.exec(token);
		if (m == null) {
			rest.push(token);
			continue;
		}
		if (method != null) return err('invalid');
		const v = m[1].toLowerCase();
		if (v !== 'zoh' && v !== 'tustin') return err('method');
		method = v;
	}
	const split = splitControlSource(rest.join(' '), ['t']);
	if (split == null) return err('invalid');
	const t = split.options.t;
	if (t == null || !(t >= C2D_T_MIN && t <= C2D_T_MAX)) return err('period');
	let tf: TransferFunction;
	try {
		tf = parseTransferFunction(split.expr);
	} catch (e) {
		if (e instanceof ControlError) {
			if (e.code === 'degree') return err('order');
			if (e.code === 'zeroDenominator') return err('zeroDenominator');
			if (e.code === 'improper') return err('improper');
		}
		return err('invalid');
	}
	const n = degree(tf.den);
	if (degree(tf.num) > n) return err('improper');
	if (!(n >= 1 && n <= MAX_ORDER)) return err('order');
	return { kind: 'ok', input: { tf, t, method: method ?? 'zoh' } };
}

export type C2dStep = {
	/** 連続のステップ応答 [時刻, 出力] */
	continuous: [number, number][];
	/** 離散のステップ応答の各サンプル y[k]（時刻は kT） */
	samples: number[];
	/** 0 次ホールドの形の階段（各サンプルの値を次のサンプルまで横に伸ばす） */
	stairs: [number, number][];
	tEnd: number;
};

export type C2dResult = {
	/** 離散化した伝達関数（分母の最高次の係数を 1 にそろえたもの） */
	gz: TransferFunction;
	poles: Complex[];
	zeros: Complex[];
	poleGroups: PoleZeroEntry[];
	zeroGroups: PoleZeroEntry[];
	/** 極が全部単位円の中なら stable、単位円の上にあり外に無ければ marginal */
	stability: 'stable' | 'marginal' | 'unstable';
	/** 連続の G(0) と離散の G(1)（分母が 0 なら null） */
	dcContinuous: number | null;
	dcDiscrete: number | null;
	/** z 平面の図の範囲（単位円が入る） */
	bounds: PlaneBounds;
	/** 図の範囲の外に極か零点がある */
	outside: boolean;
	step: C2dStep | null;
	/** ステップ応答を描かない理由: サンプルの数が上限を超える（need はいる数、span は見る時間 [s]） */
	stepSkipped: { need: number; span: number } | null;
};

/** 解かない理由: overflow は e^{pT} があふれる、precision は T が極の速さに比べて小さすぎて桁落ちする、tustinPole は s = 2/T に極がある */
export type C2dNone = 'overflow' | 'precision' | 'tustinPole';

export type C2dSolve = { kind: 'ok'; result: C2dResult } | { kind: 'none'; reason: C2dNone };

/** 係数のうち、その多項式のいちばん大きい係数の 1e-13 より小さいもの（計算の誤差）を 0 にする */
function cleanPoly(p: Poly): Poly {
	const max = Math.max(...p.map(Math.abs));
	if (!(max > 0)) return [0];
	return trimPoly(p.map(c => (Math.abs(c) < 1e-13 * max ? 0 : c)));
}

function sum(p: Poly): number {
	return p.reduce((s, c) => s + c, 0);
}

/**
 * 離散化して、z 平面の極・零点・安定性・DC ゲイン・ステップ応答を出す。例外は投げない
 * （読めたあとの入力で解けないものは kind: 'none' と理由）
 */
export function solveC2d(input: C2dInput): C2dSolve {
	try {
		return solve(input);
	} catch {
		return { kind: 'none', reason: 'overflow' };
	}
}

function solve({ tf, t, method }: C2dInput): C2dSolve {
	const n = degree(tf.den);
	const sPoles = polyRoots(tf.den);

	// e^{Re(p) T} があふれる（ZOH の Φ の成分）。Tustin でもステップ応答は同じ速さで伸びるので同じく断る
	if (sPoles.some(([re]) => re * t > MAX_EXP)) return { kind: 'none', reason: 'overflow' };

	// 桁落ちの見積もり: T が極の速さに比べて小さいと、z の根が 1 のそばに集まり、分母の値 D(1) が
	// 係数の大きさに比べて Π |p T| ほどに小さくなる。相対誤差 ≈ 4^n ε / Π min(1, |p T|)
	let q = 1;
	for (const [re, im] of sPoles) {
		const m = Math.hypot(re, im);
		if (m > 0) q *= Math.min(1, m * t);
	}
	if ((4 ** n) * Number.EPSILON / q > MAX_LOSS) return { kind: 'none', reason: 'precision' };

	const ssC = tfToSs(tf);
	let gzRaw: TransferFunction;
	let ssD: StateSpace;
	if (method === 'zoh') {
		const z = zoh(ssC.a, ssC.b, t);
		if (z == null) return { kind: 'none', reason: 'overflow' };
		// ステップ応答は (Φ, Γ, C, D) で直接進める（G(z) を経るより桁落ちが少ない）
		ssD = { a: z.phi, b: z.gamma, c: ssC.c, d: ssC.d };
		const g = c2dZoh(tf, t);
		if (g == null) return { kind: 'none', reason: 'overflow' };
		gzRaw = g;
	} else {
		gzRaw = c2dTustin(tf, t);
		const den = trimPoly(gzRaw.den);
		const maxDen = Math.max(...den.map(Math.abs));
		// 分母の z^n の係数は D(2/T)（分母に s = 2/T を代入した値）。0 なら s = 2/T の極が z = ∞ に写る
		if (den.length - 1 < n || !(Math.abs(den[n]) > 1e-10 * maxDen)) return { kind: 'none', reason: 'tustinPole' };
		ssD = tfToSs(gzRaw);
	}
	if (![...gzRaw.num, ...gzRaw.den].every(Number.isFinite)) return { kind: 'none', reason: 'overflow' };

	const denZ = cleanPoly(gzRaw.den);
	const lead = denZ[denZ.length - 1];
	const gz: TransferFunction = { num: cleanPoly(gzRaw.num.map(c => c / lead)), den: denZ.map(c => c / lead) };
	if (![...gz.num, ...gz.den].every(Number.isFinite)) return { kind: 'none', reason: 'overflow' };

	const poles = polyRoots(gz.den);
	const zeros = gz.num.every(c => c === 0) ? [] : polyRoots(gz.num);

	// 安定性: ZOH（z = e^{pT}）も Tustin（z = (1 + pT/2)/(1 − pT/2)）も、左半面を単位円の中に、虚軸を単位円の上に写す。
	// 単位円のそばの根の数値の揺れで判定が変わらないように、連続の極の位置で決める（重根の扱いも pzmap と同じ）
	const stability = poleZero(tf).stability;

	// DC ゲイン。原点に極があれば（分母の定数項が 0）、離散も z = 1 に極があるので出さない
	const dcContinuous = tf.den[0] !== 0 ? tf.num[0] / tf.den[0] : null;
	const dDen = sum(gz.den);
	const dcDiscrete = dcContinuous != null && dDen !== 0 && Number.isFinite(sum(gz.num) / dDen) ? sum(gz.num) / dDen : null;

	const { bounds, outside } = planeBounds([...poles, ...zeros]);

	// ステップ応答
	let step: C2dStep | null = null;
	let stepSkipped: C2dResult['stepSkipped'] = null;
	const allAtOrigin = sPoles.every(([re, im]) => re === 0 && im === 0);
	const span = allAtOrigin ? 50 * t : autoTimeSpan(tf);
	const need = Math.ceil(span / t - 1e-9);
	if (need > C2D_MAX_SAMPLES) {
		stepSkipped = { need, span };
	} else {
		const samples = Math.max(MIN_SAMPLES, need);
		step = stepOf(ssC, ssD, t, samples);
	}

	return {
		kind: 'ok',
		result: {
			gz,
			poles,
			zeros,
			poleGroups: groupRoots(poles),
			zeroGroups: groupRoots(zeros),
			stability,
			dcContinuous,
			dcDiscrete,
			bounds,
			outside,
			step,
			stepSkipped,
		},
	};
}

/**
 * 連続と離散のステップ応答。連続の刻みは T を割り切る長さにして、サンプルの時刻 kT が連続の点と重なるようにする
 */
function stepOf(ssC: StateSpace, ssD: StateSpace, t: number, samples: number): C2dStep {
	const per = Math.max(1, Math.floor(MAX_POINTS / samples));
	const cont = simulateContinuous(ssC, t / per, samples * per, 1);
	const continuous: [number, number][] = cont == null ? [] : cont.t.map((tk, i) => [tk, cont.y[i]]);
	const ys = simulateDiscrete(ssD, samples, 1);
	const stairs: [number, number][] = [];
	ys.forEach((y, k) => {
		stairs.push([k * t, y]);
		if (k < samples) stairs.push([(k + 1) * t, y]);
	});
	return { continuous, samples: ys, stairs, tEnd: samples * t };
}

/** z 平面の範囲。単位円は必ず入れ、遠い根は半径 MAX_VIEW で切る */
function planeBounds(roots: Complex[]): { bounds: PlaneBounds; outside: boolean } {
	let xMin = -1;
	let xMax = 1;
	let yMax = 1;
	let outside = false;
	for (const [re, im] of roots) {
		if (!(Math.hypot(re, im) <= MAX_VIEW)) {
			outside = true;
			continue;
		}
		xMin = Math.min(xMin, re);
		xMax = Math.max(xMax, re);
		yMax = Math.max(yMax, Math.abs(im));
	}
	const pad = 0.12 * Math.max(xMax - xMin, 2 * yMax);
	return { bounds: { x: [xMin - pad, xMax + pad], y: [-yMax - pad, yMax + pad] }, outside };
}

/** `(0.04837z + 0.04679) / (z^2 - 1.895z + 0.9048)` の形の表示（$[step] の formatTf の z 版） */
export function formatTfZ(tf: TransferFunction): string {
	const num = formatPoly(tf.num, 'z');
	const den = formatPoly(tf.den, 'z');
	if (den === '1') return num;
	const wrap = (s: string, poly: Poly) => (poly.filter(c => c !== 0).length > 1 ? `(${s})` : s);
	return `${wrap(num, tf.num)} / ${wrap(den, tf.den)}`;
}
