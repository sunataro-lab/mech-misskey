/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[place A=0,1;-2,-3 B=0;1 poles=-2+2i,-2-2i]: 状態フィードバック u = −Kx + N̄r の極配置
// （Mech-Misskey で追加。2026.12.0-mech.7）。
//
// 1 入力の系 ẋ = Ax + Bu、y = Cx（状態変数の数 n は 1〜6）について:
//   可制御性行列 Wc = [B AB … Aⁿ⁻¹B] の階数を、書かれた十進の数のまま整数で厳密に数え（exactRank）、
//   n より小さければ不可制御として解かない。桁が離れすぎて整数が長くなるときだけ、行と列を 2 のべきで釣り合わせた
//   D₁ Wc D₂ の特異値で数える（対角の掛け算では階数は変わらない。A = 1000 × 上の対角のように成分の桁が
//   離れているだけの Wc を不可制御と見なさないため）
//   Ackermann の式 K = e_nᵀ Wc⁻¹ φ(A)（φ は指定した極の特性多項式 Π(s − pᵢ)）
//     e_nᵀ Wc⁻¹ は Wcᵀ q = e_n を解いた q として求める（逆行列は作らない）
//   確かめ: A − BK の固有値を求め、指定した極と照らした食い違いの最大（相対）を出す
//   K は丸めない（積分の鎖に速い極を置くと成分の桁が 15 桁以上離れるが、どれも要る）
//   前置ゲイン N̄ = −1 / (C (A − BK)⁻¹ B)（目標値 r へのステップ応答の最終値を 1 にする）
// 指定した極は poles=（実数か a+bi。複素数は共役の対で）か、zeta= と wn= の略記
// （代表根 −ζωn ± iωn√(1 − ζ²)、ζ ≥ 1 なら実の 2 根 −ωn(ζ ± √(ζ² − 1))。
//   残りの極は −ζωn の 5・6・7… 倍の実根に離して置く。ζ ≥ 1 でも −ζωn を基準にするので、
//   速いほうの根 −ωn(ζ + √(ζ² − 1))（大きさ 2ζωn 未満）と重ならない）
// 時間の応答は lti.ts の simulateContinuous（刻みごとに ZOH。入力が一定なら刻みに関係なく正確）

import type { Complex } from '@/utility/control.js';
import type { Mat, StateSpace } from '@/utility/lti.js';
import type { Tick } from '@/utility/control-plot.js';
import type { PlaneBounds } from '@/utility/control-complex.js';
import { finiteNumber } from '@/utility/mech-expr.js';
import { ARGS_MAX_LENGTH, splitArgs } from '@/utility/mech-args.js';
import { MAX_ORDER, matVec, polyFromRoots, polyOfMatrix, simulateContinuous, solveMat } from '@/utility/lti.js';
import { ILL_CONDITIONED, MatrixError, eigen, rankTolerance, singularValues } from '@/utility/mech-matrix.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';

/** 原文の長さの上限（文字） */
export const PLACE_MAX_LENGTH = ARGS_MAX_LENGTH;

/** A・B・C・x0 の成分の大きさの上限 */
export const PLACE_VALUE_MAX = 1e6;

/** 指定した極の実部・虚部の大きさの上限 */
export const PLACE_POLE_MAX = 1e4;

/** zeta= と wn= の範囲（どちらも min ちょうどは許さない） */
export const PLACE_ZETA = { min: 0, max: 10 } as const;
export const PLACE_WN = { min: 0, max: 1e4 } as const;

/** t= の範囲（両端を含む。下限は目盛りが軸の中に収まる大きさ） */
export const PLACE_T = { min: 1e-6, max: 1e4 } as const;

/** 時間の応答の刻みの数（点は 1 つ多い） */
export const PLACE_STEPS = 600;

/** 階数を整数で厳密に数える桁の幅の上限（いちばん大きい成分の桁から、いちばん細かい成分の末尾の桁まで） */
export const PLACE_EXACT_DIGITS = 60;

/** 食い違い（相対）がこれを超えたら知らせる */
export const PLACE_MISMATCH_WARN = 1e-6;

const KNOWN = ['A', 'B', 'C', 'poles', 'zeta', 'wn', 'x0', 't'] as const;

export type PlaceErrorCode =
	| 'tooLong' // 長すぎる
	| 'syntax' // 名前=値 の形でない語がある・同じ名前が 2 つ
	| 'option' // 知らない名前・読めない値（detail に名前）
	| 'missing' // A= か B= が無い（detail に名前）
	| 'order' // A が 1〜6 行の正方行列でない
	| 'size' // B・C・x0 の数が状態変数の数と合わない（detail に名前）
	| 'range' // 値が範囲の外（detail に名前。zeta= wn= から作った極が範囲の外なら zetaPoles）
	| 'poleCount' // 指定した極の数が状態変数の数と違う
	| 'conjugate' // 複素数の極が共役の対になっていない
	| 'target'; // poles= と zeta=・wn= の両方・どちらも無い・zeta= と wn= の片方だけ

export class PlaceError extends Error {
	constructor(public code: PlaceErrorCode, public detail = '', public params: { n?: number; count?: number } = {}) {
		super(`place: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

export type PlaceInput = {
	n: number;
	a: Mat;
	b: number[];
	c: number[];
	/** 指定した極（共役は対で並ぶ） */
	target: Complex[];
	/** 指定のしかた（poles= か zeta=・wn=） */
	from: 'poles' | 'zeta';
	zeta: number | null;
	wn: number | null;
	/** 初期値応答の初期値（書かなければ null で、目標値へのステップ応答を描く） */
	x0: number[] | null;
	/** 応答を見る時間（書かなければ null で、閉ループの極から決める） */
	t: number | null;
};

//#region 読み取り

/** 数を読み、大きさを確かめる。読めなければ option、大きすぎれば range */
function readValue(s: string, name: string, max: number): number {
	const v = finiteNumber(s);
	if (v == null) throw new PlaceError('option', name);
	if (Math.abs(v) > max) throw new PlaceError('range', name);
	return v;
}

/** `a,b;c,d` を行の並びにする（空の行・空の成分は読めない） */
function readRows(s: string, name: string): number[][] {
	if (s === '') throw new PlaceError('option', name);
	return s.split(';').map((row) => {
		if (row === '') throw new PlaceError('option', name);
		return row.split(',').map(cell => readValue(cell, name, PLACE_VALUE_MAX));
	});
}

const NUM = String.raw`(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;
const RE_REAL = new RegExp(`^[+-]?${NUM}$`);
const RE_COMPLEX = new RegExp(`^([+-]?${NUM})?([+-])(${NUM})?[ij]$`);
const RE_IMAG = new RegExp(`^([+-]?)(${NUM})?[ij]$`);

/** 極を 1 つ読む（`-2`、`-2+2i`、`-2-2.5j`、`3i`、`-i`）。読めなければ null */
export function parsePole(s0: string): Complex | null {
	const s = s0.replace(/−/g, '-');
	if (RE_REAL.test(s)) {
		const v = Number(s);
		return Number.isFinite(v) ? [v, 0] : null;
	}
	let re = 0;
	let im: number;
	const m = RE_COMPLEX.exec(s);
	if (m != null && m[1] != null) {
		re = Number(m[1]);
		im = (m[2] === '-' ? -1 : 1) * (m[3] != null ? Number(m[3]) : 1);
	} else {
		const k = RE_IMAG.exec(s);
		if (k == null) return null;
		im = (k[1] === '-' ? -1 : 1) * (k[2] != null ? Number(k[2]) : 1);
	}
	if (!Number.isFinite(re) || !Number.isFinite(im)) return null;
	return [re, im];
}

/** 極の大きさを確かめる */
function checkPoleRange(poles: Complex[], name: string): void {
	for (const [re, im] of poles) {
		if (Math.abs(re) > PLACE_POLE_MAX || Math.abs(im) > PLACE_POLE_MAX) throw new PlaceError('range', name);
	}
}

/** 複素数の極が共役の対になっているか確かめ、共役を隣に並べ直す（実数の極はそのまま） */
function pairConjugates(poles: Complex[]): Complex[] {
	const scale = Math.max(1, ...poles.map(([r, i]) => Math.hypot(r, i)));
	const tol = 1e-12 * scale;
	const used = poles.map(() => false);
	const out: Complex[] = [];
	for (let i = 0; i < poles.length; i++) {
		if (used[i]) continue;
		const [re, im] = poles[i];
		used[i] = true;
		if (im === 0) {
			out.push([re, 0]);
			continue;
		}
		const j = poles.findIndex((p, k) => !used[k] && Math.abs(p[0] - re) <= tol && Math.abs(p[1] + im) <= tol);
		if (j < 0) throw new PlaceError('conjugate');
		used[j] = true;
		const a = Math.abs(im);
		out.push([re, a], [re, -a]);
	}
	return out;
}

/** zeta= と wn= の略記から n 個の極を作る（重根にしない。ζ = 1 の代表根の 2 重根は除く） */
export function polesFromZeta(zeta: number, wn: number, n: number): Complex[] {
	const sigma = -zeta * wn;
	if (n === 1) return [[sigma, 0]];
	const out: Complex[] = [];
	if (zeta < 1) {
		const wd = wn * Math.sqrt(1 - zeta * zeta);
		out.push([sigma, wd], [sigma, -wd]);
	} else {
		const r = wn * Math.sqrt(zeta * zeta - 1);
		out.push([sigma + r, 0], [sigma - r, 0]);
	}
	for (let k = 0; k < n - 2; k++) out.push([(5 + k) * sigma, 0]);
	return out;
}

/** `$[place …]` の中身を読む。読めなければ PlaceError */
export function parsePlace(src: string): PlaceInput {
	if (src.length > PLACE_MAX_LENGTH) throw new PlaceError('tooLong');
	const args = splitArgs(src);
	if (args == null) throw new PlaceError('tooLong');
	if (args.rest.length > 0 || args.dup.length > 0) throw new PlaceError('syntax');
	for (const key of args.kv.keys()) {
		if (!(KNOWN as readonly string[]).includes(key)) throw new PlaceError('option', key);
	}
	const kv = args.kv;

	// A（n × n）
	const aRaw = kv.get('A');
	if (aRaw == null) throw new PlaceError('missing', 'A');
	const a = readRows(aRaw, 'A');
	const n = a.length;
	if (n < 1 || n > MAX_ORDER || a.some(row => row.length !== n)) throw new PlaceError('order', '', { n });

	// B（n × 1。行は ;）
	const bRaw = kv.get('B');
	if (bRaw == null) throw new PlaceError('missing', 'B');
	const bRows = readRows(bRaw, 'B');
	if (bRows.length !== n || bRows.some(row => row.length !== 1)) throw new PlaceError('size', 'B', { n });
	const b = bRows.map(row => row[0]);

	// C（1 × n。省けば y = x₁）
	let c: number[] = Array.from({ length: n }, (_, i) => (i === 0 ? 1 : 0));
	const cRaw = kv.get('C');
	if (cRaw != null) {
		const cRows = readRows(cRaw, 'C');
		if (cRows.length !== 1 || cRows[0].length !== n) throw new PlaceError('size', 'C', { n });
		c = cRows[0];
	}

	// 指定した極
	const polesRaw = kv.get('poles');
	const zetaRaw = kv.get('zeta');
	const wnRaw = kv.get('wn');
	let target: Complex[];
	let zeta: number | null = null;
	let wn: number | null = null;
	if (polesRaw != null) {
		if (zetaRaw != null || wnRaw != null) throw new PlaceError('target');
		if (polesRaw === '') throw new PlaceError('option', 'poles');
		const items = polesRaw.split(',');
		if (items.length > MAX_ORDER) throw new PlaceError('poleCount', '', { n, count: items.length });
		const poles = items.map((item) => {
			const p = parsePole(item);
			if (p == null) throw new PlaceError('option', 'poles');
			return p;
		});
		checkPoleRange(poles, 'poles');
		target = pairConjugates(poles);
		if (target.length !== n) throw new PlaceError('poleCount', '', { n, count: target.length });
	} else {
		if (zetaRaw == null || wnRaw == null) throw new PlaceError('target');
		zeta = finiteNumber(zetaRaw);
		if (zeta == null) throw new PlaceError('option', 'zeta');
		if (!(zeta > PLACE_ZETA.min && zeta <= PLACE_ZETA.max)) throw new PlaceError('range', 'zeta');
		wn = finiteNumber(wnRaw);
		if (wn == null) throw new PlaceError('option', 'wn');
		if (!(wn > PLACE_WN.min && wn <= PLACE_WN.max)) throw new PlaceError('range', 'wn');
		target = polesFromZeta(zeta, wn, n);
		checkPoleRange(target, 'zetaPoles');
	}

	// 初期値
	let x0: number[] | null = null;
	const x0Raw = kv.get('x0');
	if (x0Raw != null) {
		const rows = readRows(x0Raw, 'x0');
		if (rows.length !== 1 || rows[0].length !== n) throw new PlaceError('size', 'x0', { n });
		x0 = rows[0];
	}

	// 時間
	let t: number | null = null;
	const tRaw = kv.get('t');
	if (tRaw != null) {
		t = finiteNumber(tRaw);
		if (t == null) throw new PlaceError('option', 't');
		if (!(t >= PLACE_T.min && t <= PLACE_T.max)) throw new PlaceError('range', 't');
	}

	return { n, a, b, c, target, from: polesRaw != null ? 'poles' : 'zeta', zeta, wn, x0, t };
}

//#endregion

//#region 計算

export type PlaceResponse = {
	/** step: 目標値 r = 1 へのステップ応答 y(t)。initial: 初期値 x0 からの状態 x₁…xₙ（r = 0） */
	mode: 'step' | 'initial';
	t: number[];
	/** step なら [y]、initial なら [x₁, …, xₙ] */
	series: number[][];
	tEnd: number;
	/** オーバーフローして途中で打ち切った */
	truncated: boolean;
};

export type PlaceResult =
	| {
		kind: 'uncontrollable';
		/** 可制御性行列の階数 */
		rank: number;
		open: Complex[];
		target: Complex[];
	}
	| {
		kind: 'failed';
		/** overflow: 途中でオーバーフローした。singular: 階数は n でも Wcᵀ q = e_n を解けなかった。noConverge: 開ループの極（A の固有値）の反復が収まらなかった */
		reason: 'overflow' | 'singular' | 'noConverge';
		open: Complex[];
		target: Complex[];
	}
	| {
		kind: 'ok';
		/** 状態フィードバックのゲイン（行ベクトル） */
		k: number[];
		/** 前置ゲイン。出せなければ null（理由は nbarReason） */
		nbar: number | null;
		/** singular: A − BK が特異。zeroGain: C (A − BK)⁻¹ B が 0 */
		nbarReason: 'singular' | 'zeroGain' | null;
		/** A − BK */
		acl: Mat;
		/** 閉ループの極（A − BK の固有値）。固有値の反復が収まらず、確かめられなかったときは null */
		closed: Complex[] | null;
		/** 開ループの極（A の固有値） */
		open: Complex[];
		target: Complex[];
		/** 閉ループの極と指定した極の相対誤差の最大（closed が null なら null） */
		mismatch: number | null;
		/** 行と列を釣り合わせた可制御性行列の条件数（2 ノルム） */
		cond: number;
		/** 条件数か相対誤差が大きい（相対誤差が無いときは条件数だけで見る） */
		warn: boolean;
		/** 指定した極に重根がある（固有値の計算の誤差が出やすい） */
		repeated: boolean;
		/** 応答（step で前置ゲインを出せないとき、オーバーフローしたときは null） */
		response: PlaceResponse | null;
		/** 応答を描かなかった理由 */
		responseReason: 'nbar' | 'overflow' | null;
	};

function toComplex(values: { re: number; im: number }[]): Complex[] {
	return values.map(v => [v.re, v.im]);
}

/** 可制御性行列 Wc = [B AB … Aⁿ⁻¹B] */
export function controllabilityMatrix(a: Mat, b: number[]): Mat {
	const n = a.length;
	const cols: number[][] = [b];
	for (let k = 1; k < n; k++) cols.push(matVec(a, cols[k - 1]));
	return Array.from({ length: n }, (_, i) => cols.map(col => col[i]));
}

/** 2 のべきで最も近い値（丸めを入れずに掛け割りするため。あふれないよう指数は −1074〜1023 に収める） */
function pow2(v: number): number {
	return 2 ** Math.min(1023, Math.max(-1074, Math.round(Math.log2(v))));
}

/**
 * 行と列を 2 のべきの対角で釣り合わせる（D₁ W D₂ の各行・各列の最大の成分を 1 の近くにそろえる）。
 * 0 だけの行・列はそのまま。階数は変わらない
 */
export function equilibrate(w: Mat): Mat {
	const m = w.map(row => [...row]);
	for (let round = 0; round < 4; round++) {
		for (const row of m) {
			const r = Math.max(...row.map(Math.abs));
			if (!(r > 0) || !Number.isFinite(r)) continue;
			const f = pow2(r);
			for (let j = 0; j < row.length; j++) row[j] /= f;
		}
		for (let j = 0; j < m[0].length; j++) {
			const c = Math.max(...m.map(row => Math.abs(row[j])));
			if (!(c > 0) || !Number.isFinite(c)) continue;
			const f = pow2(c);
			for (const row of m) row[j] /= f;
		}
	}
	return m;
}

/**
 * 可制御性行列 [B AB … Aⁿ⁻¹B] の階数を、丸めを入れずに数える。
 * 成分を十進の数として読み、同じ 10 のべきを A と B の全部に掛けて整数にしてから（列ごとに一様な倍率が付くだけで、
 * 階数は変わらない）、分数の出ない消去（Bareiss 法）で数える。桁の幅が PLACE_EXACT_DIGITS を超えたら null
 */
export function exactRank(a: Mat, b: number[]): number | null {
	const n = a.length;
	// 0 でない数を（整数, 10 の指数）に分ける。toExponential() は、読むと同じ数に戻る最短の十進の書き方を返す
	const parts = [...a.flat(), ...b].map((v) => {
		if (v === 0) return { digits: 0n, exp: 0, top: 0 };
		const [mant, ex] = v.toExponential().split('e');
		const [int, frac = ''] = mant.split('.');
		return { digits: BigInt(int + frac), exp: Number(ex) - frac.length, top: Number(ex) };
	});
	const nonZero = parts.filter(p => p.digits !== 0n);
	if (nonZero.length === 0) return 0;
	const lo = Math.min(...nonZero.map(p => p.exp));
	if (Math.max(...nonZero.map(p => p.top)) - lo >= PLACE_EXACT_DIGITS) return null;
	const ints = parts.map(p => p.digits === 0n ? 0n : p.digits * 10n ** BigInt(p.exp - lo));

	const rows = Array.from({ length: n }, (_, i) => ints.slice(i * n, (i + 1) * n));
	const cols = [ints.slice(n * n)];
	for (let k = 1; k < n; k++) cols.push(rows.map(row => row.reduce((sum, v, j) => sum + v * cols[k - 1][j], 0n)));
	const w = Array.from({ length: n }, (_, i) => cols.map(col => col[i]));

	let rank = 0;
	let prev = 1n;
	for (let c = 0; c < n; c++) {
		const p = w.findIndex((row, i) => i >= rank && row[c] !== 0n);
		if (p < 0) continue;
		[w[p], w[rank]] = [w[rank], w[p]];
		const pivot = w[rank];
		for (let i = rank + 1; i < n; i++) {
			const f = w[i][c];
			for (let j = c; j < n; j++) w[i][j] = (w[i][j] * pivot[c] - f * pivot[j]) / prev;
		}
		prev = pivot[c];
		rank++;
	}
	return rank;
}

/** 並べ方を変えて照らし、相対誤差の最大がいちばん小さくなる組み合わせの値（n ≤ 6 なので全部試す） */
export function poleMismatch(got: Complex[], want: Complex[]): number {
	if (got.length !== want.length) return Infinity;
	const scale = Math.max(0, ...want.map(([r, i]) => Math.hypot(r, i)));
	const denom = want.map(([r, i]) => Math.max(Math.hypot(r, i), 1e-3 * scale) || 1);
	const n = want.length;
	const used = new Array<boolean>(n).fill(false);
	let best = Infinity;
	const walk = (i: number, worst: number) => {
		if (worst >= best) return;
		if (i === n) {
			best = worst;
			return;
		}
		for (let j = 0; j < n; j++) {
			if (used[j]) continue;
			const e = Math.hypot(got[j][0] - want[i][0], got[j][1] - want[i][1]) / denom[i];
			if (!Number.isFinite(e)) continue;
			used[j] = true;
			walk(i + 1, Math.max(worst, e));
			used[j] = false;
		}
	};
	walk(0, 0);
	return best;
}

function hasRepeated(poles: Complex[]): boolean {
	const scale = Math.max(1, ...poles.map(([r, i]) => Math.hypot(r, i)));
	for (let i = 0; i < poles.length; i++) {
		for (let j = i + 1; j < poles.length; j++) {
			if (Math.hypot(poles[i][0] - poles[j][0], poles[i][1] - poles[j][1]) <= 1e-9 * scale) return true;
		}
	}
	return false;
}

/**
 * 応答を見る時間の自動の値。有効数字 2 桁。
 * 安定なら最も遅い極の実部 σ から (5 + 1.5(m − 1))/σ。m は実部の大きさが 2σ 以下の極の数（共役の対は 1 つと数える）。
 * m 重の実根のステップ応答は 1 − e^{−σt}Σ_{k<m}(σt)^k/k! なので、m = 1 で残り 0.7%、m = 6 でも 2% 以下になる
 * （近くに並んだ別の極も、重根と同じく収まりを遅らせる）。
 * 安定でなければ 10/(極の大きさの最大)
 */
export function autoPlaceTime(poles: Complex[]): number {
	let tEnd: number;
	if (poles.length > 0 && poles.every(([re]) => re < 0)) {
		const slowest = Math.min(...poles.map(([re]) => -re));
		const m = poles.filter(([re, im]) => im >= 0 && -re <= 2 * slowest).length;
		tEnd = (5 + 1.5 * (Math.max(1, m) - 1)) / slowest;
	} else {
		const big = Math.max(0, ...poles.map(([r, i]) => Math.hypot(r, i)));
		tEnd = big > 0 ? 10 / big : 10;
	}
	tEnd = Math.min(PLACE_T.max, Math.max(1e-6, tEnd));
	return Number(tEnd.toPrecision(2));
}

/** 固有値。反復が収まらなければ null */
function eigenOrNull(a: Mat): Complex[] | null {
	try {
		return toComplex(eigen(a).values);
	} catch (err) {
		if (!(err instanceof MatrixError)) throw err;
		return null;
	}
}

/** 極を配置する。不可制御なら kind: 'uncontrollable' で、K は求めない */
export function solvePlace(input: PlaceInput): PlaceResult {
	// A の固有値の反復が収まらなかった例外を、部品の外へ漏らさない（A − BK のほうは solvePlaceInner の中で受ける）
	try {
		return solvePlaceInner(input);
	} catch (err) {
		if (!(err instanceof MatrixError)) throw err;
		return { kind: 'failed', reason: 'noConverge', open: [], target: input.target };
	}
}

function solvePlaceInner(input: PlaceInput): PlaceResult {
	const { n, a, b, c, target } = input;
	const open = toComplex(eigen(a).values);

	// 可制御性
	const wc = controllabilityMatrix(a, b);
	if (!wc.every(row => row.every(Number.isFinite))) return { kind: 'failed', reason: 'overflow', open, target };
	const sv = singularValues(equilibrate(wc));
	const tol = rankTolerance(sv, n, n);
	const rank = exactRank(a, b) ?? sv.filter(v => v > tol).length;
	if (rank < n) return { kind: 'uncontrollable', rank, open, target };
	const cond = sv[0] / sv[n - 1];

	// Ackermann の式 K = e_nᵀ Wc⁻¹ φ(A)
	// Wcᵀ の列（Wc の行）を 2 のべき sᵢ で割ってから解き（y = S q）、q = S⁻¹ y に戻す。
	// solveMat は行をそろえるので、行と列の両方の桁の離れを吸収する
	const s = wc.map((row) => {
		const r = Math.max(...row.map(Math.abs));
		return r > 0 ? pow2(r) : 1;
	});
	const wcT = wc[0].map((_, j) => wc.map((row, i) => row[j] / s[i]));
	const en = Array.from({ length: n }, (_, i) => [i === n - 1 ? 1 : 0]);
	const y = solveMat(wcT, en);
	// 特異値では階数が n でも、消去のピボットが丸めの大きさまで小さければ解けない（不可制御とは言い切れない）
	if (y == null) return { kind: 'failed', reason: 'singular', open, target };
	const q = y.map((row, i) => row[0] / s[i]);
	const phiA = polyOfMatrix(polyFromRoots(target), a);
	const k = Array.from({ length: n }, (_, j) => q.reduce((sum, qi, i) => sum + qi * phiA[i][j], 0));
	if (!k.every(Number.isFinite)) return { kind: 'failed', reason: 'overflow', open, target };

	// 確かめ: A − BK の固有値
	const acl = a.map((row, i) => row.map((v, j) => v - b[i] * k[j]));
	if (!acl.every(row => row.every(Number.isFinite))) return { kind: 'failed', reason: 'overflow', open, target };
	const closed = eigenOrNull(acl);
	const mismatch = closed != null ? poleMismatch(closed, target) : null;
	const repeated = hasRepeated(target);
	const warn = !((mismatch ?? 0) <= PLACE_MISMATCH_WARN) || !(cond <= ILL_CONDITIONED);

	// 前置ゲイン N̄ = −1 / (C (A − BK)⁻¹ B)
	let nbar: number | null = null;
	let nbarReason: 'singular' | 'zeroGain' | null = null;
	const zeroPole = target.some(([re, im]) => re === 0 && im === 0);
	const z = zeroPole ? null : solveMat(acl, b.map(v => [v]));
	if (z == null) {
		nbarReason = 'singular';
	} else {
		const terms = c.map((ci, i) => ci * z[i][0]);
		const den = terms.reduce((s, v) => s + v, 0);
		const size = terms.reduce((s, v) => s + Math.abs(v), 0);
		if (!Number.isFinite(den) || Math.abs(den) <= 1e-10 * size || den === 0) {
			nbarReason = 'zeroGain';
		} else {
			nbar = -1 / den;
			if (!Number.isFinite(nbar)) {
				nbar = null;
				nbarReason = 'zeroGain';
			}
		}
	}

	// 応答
	let response: PlaceResponse | null = null;
	let responseReason: 'nbar' | 'overflow' | null = null;
	const tEnd = input.t ?? autoPlaceTime(target);
	const dt = tEnd / PLACE_STEPS;
	if (input.x0 != null) {
		const sys: StateSpace = { a: acl, b, c, d: 0 };
		const sim = simulateContinuous(sys, dt, PLACE_STEPS, 0, input.x0);
		if (sim == null) responseReason = 'overflow';
		else {
			response = {
				mode: 'initial',
				t: sim.t,
				series: Array.from({ length: n }, (_, i) => sim.x.map(x => x[i])),
				tEnd,
				truncated: sim.t.length < PLACE_STEPS + 1,
			};
		}
	} else if (nbar == null) {
		responseReason = 'nbar';
	} else {
		const nb = nbar;
		const sys: StateSpace = { a: acl, b: b.map(v => v * nb), c, d: 0 };
		const sim = simulateContinuous(sys, dt, PLACE_STEPS, 1);
		if (sim == null) responseReason = 'overflow';
		else response = { mode: 'step', t: sim.t, series: [sim.y], tEnd, truncated: sim.t.length < PLACE_STEPS + 1 };
	}

	return { kind: 'ok', k, nbar, nbarReason, acl, closed, open, target, mismatch, cond, warn, repeated, response, responseReason };
}

//#endregion

//#region 図

/** 複素平面の範囲（開ループの極と閉ループの極、原点を入れて縮尺をそろえる前の範囲） */
export function placeBounds(points: Complex[]): PlaneBounds {
	let xMin = 0;
	let xMax = 0;
	let yMax = 0;
	for (const [r, i] of points) {
		if (!Number.isFinite(r) || !Number.isFinite(i)) continue;
		xMin = Math.min(xMin, r);
		xMax = Math.max(xMax, r);
		yMax = Math.max(yMax, Math.abs(i));
	}
	const span = Math.max(xMax - xMin, 2 * yMax, 1e-6);
	const pad = 0.15 * span;
	return { x: [xMin - pad, xMax + pad], y: [-yMax - pad, yMax + pad] };
}

export type PlacePlot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][]; style: number; muted?: boolean }[];
	hlines: number[];
};

/**
 * 応答のグラフの軸と線。状態は 4 つの線の形を順に使い、5 つ目からは薄くして繰り返す。
 * 閉ループが安定でなければ、縦の範囲を（step なら ±3、initial なら初期値の大きさの 3 倍で）切る
 */
export function placePlot(resp: PlaceResponse, stable: boolean): PlacePlot {
	const series = resp.series.map((ys, i) => ({
		points: ys.map((y, j) => [resp.t[j], y] as [number, number]),
		style: i % 4,
		...(i >= 4 ? { muted: true } : {}),
	}));
	const all = resp.series.flat().filter(Number.isFinite);
	const ref = resp.mode === 'step' ? 1 : 0;
	let lo = Math.min(0, ref, ...all);
	let hi = Math.max(0, ref, ...all);
	if (!stable) {
		const x0max = resp.mode === 'initial' ? Math.max(0, ...resp.series.map(s => Math.abs(s[0] ?? 0))) : 1;
		const cap = Math.max(resp.mode === 'step' ? 3 : 0, 3 * x0max) || 1;
		lo = Math.max(lo, -cap);
		hi = Math.min(hi, cap);
	}
	const yRange = niceRange(lo, hi);
	return {
		xRange: [0, resp.tEnd],
		yRange,
		xTicks: niceTicks(0, resp.tEnd, 5),
		yTicks: niceTicks(yRange[0], yRange[1], 4),
		series,
		hlines: [ref],
	};
}

//#endregion
