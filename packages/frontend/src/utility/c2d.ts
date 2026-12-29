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
import { ControlError, MAX_SOURCE_LENGTH, degree, evalPolyComplex, expandRootGroups, formatPoly, parseTransferFunction, splitControlSource, stabilityOf, trimPoly } from '@/utility/control.js';
import { groupRoots, rootSide } from '@/utility/control-complex.js';
import { MAX_ORDER, c2dTustin, c2dZoh, polyFromRoots, scaledRoots, simulateContinuous, simulateDiscrete, tfToSs, zoh } from '@/utility/lti.js';
import { eigen } from '@/utility/mech-matrix.js';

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
/**
 * 桁落ちの見積もり n ε / Π min(1, |p T|) の上限（解く前に断る目安。表示は有効数字 4 桁）。
 * 見積もりは粗いので緩めにして、解いたあとの確かめ（POLE_CHECK）で外れを拾う
 */
const MAX_LOSS = 1e-4;
/**
 * 解いたあとの確かめ: ZOH の z の極の大きさの最大は e^{max Re(p) T}。両者の比の対数が max(POLE_CHECK, POLE_COEF^{1/n}) を
 * 超えたら断る。m 重根は係数の相対誤差 η で η^{1/m} ほど散る（G(z) の係数は Φ を経るので ε より大きく、
 * 1/(s+1)⁶ T=0.1 で 1.4% 散った）。n 次なら最悪 n 重根なので、係数が POLE_COEF まで合っていれば通す幅にする
 * （n = 6 で 0.1、n ≤ 3 で 1e-2。z の極の大きさが 50 になったような外れは拾える）
 */
const POLE_CHECK = 1e-2;
/** 解いたあとの確かめの絶対の幅（z の極の大きさの差）。単位円のそばの外れ（安定の判定に効くもの）はこれより大きい */
const POLE_CHECK_ABS = 1e-3;
const POLE_COEF = 1e-6;
/**
 * 解いたあとの確かめ: 単位円の外の極があるとき、G(z) の分母と Π(z − e^{pT}) の食い違い、連続と離散の直流ゲインの食い違いの上限（相対）。
 * 速い不安定な極と安定な極が混ざると、e^{pT} の大きい項どうしの引き算で小さい係数が桁落ちする
 */
const COEF_CHECK = 1e-3;
/**
 * e^{max Re(p) T} がこれより小さいときは、z の極が全部これより小さいことだけを確かめる
 * （係数が 0 に丸められて根の位置が当てにならない。図では原点と同じ）
 */
const POLE_CHECK_FLOOR = 1e-30;
/** 離散の極が z = 1 にあるとみなす幅（|z − 1| ≤ これ × max(1, |z|)） */
const UNIT_POLE_TOL = 1e-9;
/** 虚軸の上の極 ±jω で ωT が 2π の整数倍とみなす幅（相対）。ZOH ではその極が z = 1 に写る */
const ALIAS_TOL = 1e-6;
/** 双一次で写した零点が z = ∞ に行く（s = 2/T の零点）とみなす、|1 − sT/2| の上限 */
const INFINITE_ZERO_TOL = 1e-12;
/** 写した z の極が、実軸の上か、ほかの群と同じ所とみなす幅（相対） */
const MERGE_TOL = 1e-9;
/** 双一次で写した極を z = 0 とみなす大きさの下限 */
const ORIGIN_TOL = 1e-7;
/** $[step] の自動の時間の長さで、速い極に合わせた刻みの数の上限（control.ts の maxAutoSpan と同じ値） */
const MAX_AUTO_STEPS = 100000;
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
	/**
	 * 連続の G(0) と離散の G(1)。原点に極があれば両方 null。
	 * 離散だけ null のときは z = 1（のすぐ近く）に離散の極がある（ZOH で虚軸の上の極の ωT が 2π の整数倍のときなど）
	 */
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

/**
 * 解かない理由: overflow は e^{pT} があふれる、precision は桁落ちで正しく計算できない（T が極の速さに比べて小さすぎるか、
 * 解いた z の極が e^{pT} と合わない）、tustinPole は s = 2/T に極がある、failed は想定していない理由で計算が止まった
 */
export type C2dNone = 'overflow' | 'precision' | 'tustinPole' | 'failed';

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

/** 根が求まったとみなす後ろ向きの誤差 |p(r)| / Σ|c_i||r|^i の上限 */
const ROOT_RESIDUAL = 1e-9;

/**
 * 多項式の根。lti.ts の scaledRoots（係数の尺度をそろえてから求める）で求め、収束していない根があれば
 * （多重根で反復が止まりきらないことがある。(s + 100)⁶ で根が 25% ずれた）、同伴行列の固有値で求め直す
 */
function rootsOf(p: Poly): Complex[] {
	const roots = scaledRoots(p);
	const ok = roots.every(r => {
		const [vr, vi] = evalPolyComplex(p, r);
		const m = Math.hypot(r[0], r[1]);
		const size = p.reduce((s, c, i) => s + Math.abs(c) * m ** i, 0);
		return Math.hypot(vr, vi) <= ROOT_RESIDUAL * size;
	});
	if (ok) return roots;
	return companionRoots(p) ?? roots;
}

/** 同伴行列の固有値（s = ω₀σ で係数をそろえてから。0 の根は先に取り出す）。求まらなければ null */
function companionRoots(p: Poly): Complex[] | null {
	let q = trimPoly(p);
	const out: Complex[] = [];
	while (q.length > 1 && q[0] === 0) {
		out.push([0, 0]);
		q = q.slice(1);
	}
	const n = q.length - 1;
	if (n < 1) return out;
	const w0 = Math.abs(q[0] / q[n]) ** (1 / n);
	const k = Number.isFinite(w0) && w0 > 0 ? w0 : 1;
	const monic = q.map((c, i) => c * k ** (i - n) / q[n]);
	if (!monic.every(Number.isFinite)) return null;
	const comp = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === 0 ? -monic[n - 1 - j] : j === i - 1 ? 1 : 0)));
	const values = eigen(comp).values;
	for (const { re, im } of values) {
		if (!Number.isFinite(re) || !Number.isFinite(im)) return null;
		out.push([re * k, im * k]);
	}
	return out;
}

/**
 * 離散化して、z 平面の極・零点・安定性・直流ゲイン・ステップ応答を出す。例外は投げない
 * （読めたあとの入力で解けないものは kind: 'none' と理由）
 */
export function solveC2d(input: C2dInput): C2dSolve {
	try {
		return solve(input);
	} catch (e) {
		return { kind: 'none', reason: e instanceof ControlError ? 'overflow' : 'failed' };
	}
}

function solve({ tf, t, method }: C2dInput): C2dSolve {
	const n = degree(tf.den);
	// 係数の桁が離れた分母（(s + 1000)⁶ など）でも根がずれないよう、尺度をそろえてから求める
	const sPoles = rootsOf(tf.den);
	if (sPoles.length !== n || !sPoles.every(([re, im]) => Number.isFinite(re) && Number.isFinite(im))) return { kind: 'none', reason: 'failed' };

	// e^{Re(p) T} があふれる（ZOH の Φ の成分）。Tustin でもステップ応答は同じ速さで伸びるので同じく断る
	if (sPoles.some(([re]) => re * t > MAX_EXP)) return { kind: 'none', reason: 'overflow' };

	// 桁落ちの見積もり: T が極の速さに比べて小さいと、z の根が 1 のそばに集まり、分母の値 D(1) が
	// 係数の大きさに比べて Π |p T| ほどに小さくなる。相対誤差 ≈ n ε / Π min(1, |p T|)
	let q = 1;
	for (const [re, im] of sPoles) {
		const m = Math.hypot(re, im);
		if (m > 0) q *= Math.min(1, m * t);
	}
	if (n * Number.EPSILON / q > MAX_LOSS) return { kind: 'none', reason: 'precision' };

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

	// 分母の小さい係数は丸めない（速い極の z の根は 0 のそばに集まり、係数が e^{−npT} ほどに小さくても意味がある）
	const denZ = trimPoly(gzRaw.den);
	const lead = denZ[denZ.length - 1];
	const gz: TransferFunction = { num: cleanPoly(gzRaw.num.map(c => c / lead)), den: denZ.map(c => c / lead) };
	if (![...gz.num, ...gz.den].every(Number.isFinite)) return { kind: 'none', reason: 'overflow' };

	const poles = rootsOf(gz.den);
	const poleGroupsS = groupRoots(sPoles, tf.den);
	// ZOH の零点は G(z) の分子から求める。離散化の計算の誤差が係数に入るので、係数では重根かどうかを決めない
	const zeroGroups = gz.num.every(c => c === 0) ? [] : method === 'tustin' ? tustinZeroGroups(tf, t) : groupRoots(rootsOf(gz.num));
	const zeros = expandRootGroups(zeroGroups);
	if (![...poles, ...zeros].every(([re, im]) => Number.isFinite(re) && Number.isFinite(im))) return { kind: 'none', reason: 'failed' };

	// 解いたあとの確かめ（ZOH）: z の極の大きさの最大は e^{max Re(p) T} のはず。食い違えば係数が桁落ちしている
	if (method === 'zoh') {
		const expected = Math.exp(Math.max(...sPoles.map(([re]) => re)) * t);
		const got = Math.max(...poles.map(([re, im]) => Math.hypot(re, im)));
		const tol = Math.max(POLE_CHECK, POLE_COEF ** (1 / n));
		// 原点のそばに写る重根（大きく間引いたサンプリング）は根が散るだけで係数は正しいので、差が 1e-3 以下なら通す
		const agrees = expected >= POLE_CHECK_FLOOR
			? Math.abs(Math.log(got / expected)) <= tol || Math.abs(got - expected) <= POLE_CHECK_ABS
			: got <= POLE_CHECK_FLOOR;
		if (!agrees) return { kind: 'none', reason: 'precision' };
		if (expected > 1 && !unstableAgrees(tf, gz, sPoles, t)) return { kind: 'none', reason: 'precision' };
	}

	// 安定性: ZOH（z = e^{pT}）も Tustin（z = (1 + pT/2)/(1 − pT/2)）も、左半面を単位円の中に、虚軸を単位円の上に写す。
	// 単位円のそばの根の数値の揺れで判定が変わらないように、連続の極の位置で決める（重根の扱いも pzmap と同じ）
	const stability = stabilityOf(poleGroupsS);

	// 直流ゲイン。原点に極があれば（分母の定数項が 0）、離散も z = 1 に極があるので出さない。
	// 離散の極が z = 1 に重なるとき（ZOH で ωT が 2π の整数倍の極）も、G(1) は桁はずれになるので出さない
	const dcContinuous = tf.den[0] !== 0 ? tf.num[0] / tf.den[0] : null;
	const unitPole = poles.some(([re, im]) => Math.hypot(re - 1, im) <= UNIT_POLE_TOL * Math.max(1, Math.hypot(re, im)))
		|| (method === 'zoh' && poleGroupsS.some(g => g.side === 'axis' && aliasesToOne(g.im * t)));
	const dDen = sum(gz.den);
	const dcD = sum(gz.num) / dDen;
	const dcDiscrete = dcContinuous != null && !unitPole && dDen !== 0 && Number.isFinite(dcD) ? dcD : null;

	const poleGroups = mapPoleGroups(poleGroupsS, t, method);
	const { bounds, outside } = planeBounds([...groupPoints(poleGroups), ...zeros]);

	// ステップ応答
	let step: C2dStep | null = null;
	let stepSkipped: C2dResult['stepSkipped'] = null;
	const allAtOrigin = sPoles.every(([re, im]) => re === 0 && im === 0);
	const span = allAtOrigin ? 50 * t : timeSpan(sPoles);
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
			poleGroups,
			zeroGroups,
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
 * 双一次変換の零点の群。極と同じく、s 平面で集めた群を写す。分子の次数が分母より低い分は z = −1 の零点になる。
 * s = 2/T の零点は z = ∞ に行くので数えない
 */
function tustinZeroGroups(tf: TransferFunction, t: number): PoleZeroEntry[] {
	const finite = groupRoots(rootsOf(tf.num), tf.num).filter(g => !(Math.hypot(1 - g.re * t / 2, g.im * t / 2) <= INFINITE_ZERO_TOL));
	const groups = mapPoleGroups(finite, t, 'tustin');
	const extra = degree(tf.den) - degree(tf.num);
	return extra > 0 ? [...groups, { re: -1, im: 0, count: extra, side: rootSide([-1, 0]), zeta: null, wn: null }].sort((a, b) => b.re - a.re || a.im - b.im) : groups;
}

/** 単位円の外に極がある ZOH の G(z) が、桁落ちせずに求まっているか。分母は Π(z − e^{pT}) と、直流ゲインは G(0) と比べる */
function unstableAgrees(tf: TransferFunction, gz: TransferFunction, sPoles: Complex[], t: number): boolean {
	const exact = polyFromRoots(sPoles.map(([re, im]): Complex => [Math.exp(re * t) * Math.cos(im * t), Math.exp(re * t) * Math.sin(im * t)]));
	// 単位円の上での分母の大きさは Π max(1, |z の極|) ほど。食い違いはそれと比べる（0 に近い極の、小さい係数の誤差は効かない）
	const size = sPoles.reduce((s, [re]) => s * Math.max(1, Math.exp(re * t)), 1);
	if (!(exact.reduce((s, c, i) => s + Math.abs(c - (gz.den[i] ?? 0)), 0) <= COEF_CHECK * size)) return false;
	// z = 1 に極が重なるときは直流ゲインが決まらない
	const dc = tf.num[0] / tf.den[0];
	const dcZ = sum(gz.num) / sum(gz.den);
	if (!Number.isFinite(dc) || dc === 0 || sPoles.some(([re, im]) => re === 0 && aliasesToOne(im * t))) return true;
	return Math.abs(dcZ / dc - 1) <= COEF_CHECK;
}

/**
 * z 平面の極の群。z の極は 1 のそばに集まり、そのまま群に集めると別々の極まで重根に見えるので、
 * s 平面で集めた群を写す（重複度は写しても変わらない）。ZOH の折り返しで実軸に乗った共役の組は実数の重根にし、
 * 折り返しで同じ所に重なった群（実部が同じで虚部だけが違うもの）は足す
 */
function mapPoleGroups(groups: PoleZeroEntry[], t: number, method: C2dInput['method']): PoleZeroEntry[] {
	const out: (PoleZeroEntry & { sRe: number })[] = [];
	for (const g of groups) {
		let re: number;
		let im: number;
		if (method === 'zoh') {
			const m = Math.exp(g.re * t);
			re = m * Math.cos(g.im * t);
			im = m * Math.sin(g.im * t);
		} else {
			// (1 + pT/2) / (1 − pT/2)
			const a = g.re * t / 2;
			const b = g.im * t / 2;
			const d = (1 - a) * (1 - a) + b * b;
			re = (1 - a * a - b * b) / d;
			im = 2 * b / d;
			// s = −2/T の極は z = 0 に写る。s の重根の重心は ε^(1/重複度) ほどずれるので、その幅は 0 とみなす
			const multiplicity = g.im === 0 ? g.count : g.count / 2;
			if (Math.hypot(re, im) <= Math.max(ORIGIN_TOL, Number.EPSILON ** (1 / multiplicity))) re = im = 0;
		}
		const size = Math.hypot(re, im);
		im = Math.abs(im) <= MERGE_TOL * size ? 0 : Math.abs(im);
		if (Math.abs(re) <= MERGE_TOL * size) re = 0;
		const same = method === 'zoh' ? out.find(o => Math.abs(o.sRe - g.re) <= MERGE_TOL * Math.abs(g.re) && Math.hypot(o.re - re, o.im - im) <= MERGE_TOL * size) : undefined;
		if (same != null) {
			same.count += g.count;
			continue;
		}
		const wn = Math.hypot(re, im);
		out.push({ re, im, count: g.count, side: rootSide([re, im]), zeta: im > 0 ? -re / wn : null, wn: im > 0 ? wn : null, sRe: g.re });
	}
	return out.sort((a, b) => b.re - a.re || a.im - b.im).map(({ sRe: _, ...e }) => e);
}

/** 群を図の点にする（共役の組は 2 点。重根は 1 点に重なる） */
export function groupPoints(groups: PoleZeroEntry[]): Complex[] {
	return groups.flatMap((g): Complex[] => g.im === 0 ? [[g.re, 0]] : [[g.re, g.im], [g.re, -g.im]]);
}

/** ωT が 2π の 0 でない整数倍か（ZOH で e^{jωT} = 1） */
function aliasesToOne(wt: number): boolean {
	const k = Math.abs(wt) / (2 * Math.PI);
	return k >= 0.5 && Math.abs(k - Math.round(k)) <= ALIAS_TOL * k;
}

/**
 * ステップ応答を見る時間（$[step] の autoTimeSpan と同じ決め方。極は尺度をそろえて求めたものを使う）。
 * 安定なら 6/（いちばん遅い極）、そうでなければ 10/（いちばん速い極）。1e-3〜1e4 s に収める
 */
function timeSpan(sPoles: Complex[]): number {
	const clamp = (x: number) => Math.min(1e4, Math.max(1e-3, x));
	const fastest = Math.max(...sPoles.map(([re, im]) => Math.hypot(re, im)), 1e-3);
	const cap = 0.99 * MAX_AUTO_STEPS * 0.5 / fastest;
	if (sPoles.every(([re]) => re < 0)) return Math.min(clamp(6 / Math.min(...sPoles.map(([re]) => -re))), cap);
	return Math.min(clamp(10 / fastest), cap);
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
