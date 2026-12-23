/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[ode x'=v; v'=-x-0.2*v x0=1 v0=0 t=0,20]: 1 階の連立常微分方程式（状態 4 つまで）を解いて時刻歴を描く
// （Mech-Misskey で追加。mech.12）。
// 解き方は Dormand–Prince 5(4) の埋め込み Runge–Kutta 法（FSAL）で、刻み幅を誤差 atol + rtol·|y| に合わせて自動で変える
// （Hairer・Nørsett・Wanner の DOPRI5 と同じ係数と、硬さの判定 h·λ ≥ 3.25 が 15 回続いたら止める流れ）。
// 主スレッドで動くので、時間（既定 100 ms）・ステップ数（2 万）・刻みの下限（区間の 1e-12 倍か、t の分解能の 4 倍）で止め、そこまでを描く。
// 描く点は刻みの間を Hermite の 3 次式でつないで、等間隔に 600 点まで取る。

import { compileExpr, ExprError, finiteNumber, parseExpr, restoreAsterisks } from '@/utility/mech-expr.js';
import type { Compiled } from '@/utility/mech-expr.js';

/** 状態の数の上限 */
export const ODE_MAX_STATES = 4;
/** 原文の長さの上限（文字） */
export const ODE_MAX_LENGTH = 1300;
/** 式 1 つの長さの上限（文字） */
export const ODE_EXPR_MAX_LENGTH = 300;
/** 受け入れたステップの数の上限 */
export const ODE_MAX_STEPS = 20000;
/** 1 回の計算の時間の上限（ms） */
export const ODE_TIME_LIMIT_MS = 100;
/** 描く点の数 */
export const ODE_SAMPLES = 600;
/** t= の区間は、t の分解能（Number.EPSILON × |t|）のこれ倍より長くする（1e12 では 0.22 ほど） */
export const ODE_MIN_SPAN_RES = 1000;

/** t の値の分解能のめやす（隣の浮動小数との差は、これの 1/2〜1 倍） */
export function timeResolution(t0: number, t1: number): number {
	return Number.EPSILON * Math.max(Math.abs(t0), Math.abs(t1));
}

export type OdeErrorCode =
	| 'syntax' // 読めない
	| 'tooLong' // 長すぎる
	| 'tooMany' // 状態が多すぎる
	| 'noEquation' // 式が無い
	| 'duplicate' // 同じ状態の式が 2 つ（detail に名前）
	| 'reserved' // 状態の名前が t・定数・関数と同じ（detail に名前）
	| 'expr' // 式が読めない・知らない名前を使う（detail に状態の名前）
	| 'option' // 知らない・読めない引数（detail にキー）
	| 'range'; // t= の範囲・rtol・atol がおかしい

export class OdeError extends Error {
	constructor(public code: OdeErrorCode, public detail = '') {
		super(`ode: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

export type OdeInput = {
	/** 状態の名前（式の順） */
	names: string[];
	/** 右辺の式の原文 */
	exprs: string[];
	rhs: Compiled[];
	y0: number[];
	t0: number;
	t1: number;
	rtol: number;
	atol: number;
};

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** t・定数・関数の名前は状態に使えない */
function reservedName(name: string): boolean {
	if (name === 't') return true;
	try {
		parseExpr(name, []);
		return true; // 定数（pi・e）
	} catch {
		// 続ける
	}
	try {
		parseExpr(`${name}(1)`, []);
		return true; // 1 引数の関数
	} catch {
		// 続ける
	}
	try {
		parseExpr(`${name}(1,1)`, []);
		return true; // 2 引数の関数（atan2・pow・min・max）
	} catch {
		return false;
	}
}

/**
 * `$[ode …]` の中身を読む。式は、最初に `名前=` の形の語が出るまで（空白を挟んでよい）。
 * 式は `x'=…` の形を ; か改行で区切る。引数は `状態0=初期値`、`t=始め,終わり`、`rtol=`、`atol=`
 */
export function parseOde(src: string): OdeInput {
	const text = restoreAsterisks(src).replace(/[’′]/g, '\'').replace(/−/g, '-').trim();
	if (text === '') throw new OdeError('syntax');
	if (text.length > ODE_MAX_LENGTH) throw new OdeError('tooLong');
	// 改行も語の区切りにする。式の側は区切りの空白・改行をそのまま残す（改行は式の区切りになる）
	const parts = text.split(/(\s+)/);
	let split = parts.findIndex((w, i) => i % 2 === 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
	if (split < 0) split = parts.length;
	const eqText = parts.slice(0, split).join('');
	const optWords = parts.slice(split).filter((w, i) => i % 2 === 0 && w !== '');

	const eqs = eqText.split(/[;\n]/).map(s => s.trim()).filter(s => s !== '');
	if (eqs.length === 0) throw new OdeError('noEquation');
	if (eqs.length > ODE_MAX_STATES) throw new OdeError('tooMany');
	const names: string[] = [];
	const exprs: string[] = [];
	for (const eq of eqs) {
		const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*'\s*=(.*)$/.exec(eq);
		if (m == null) throw new OdeError('syntax');
		const name = m[1];
		const expr = m[2].trim();
		if (names.includes(name)) throw new OdeError('duplicate', name);
		if (reservedName(name)) throw new OdeError('reserved', name);
		if (expr === '') throw new OdeError('expr', name);
		if (expr.length > ODE_EXPR_MAX_LENGTH) throw new OdeError('tooLong');
		names.push(name);
		exprs.push(expr);
	}
	const rhs = exprs.map((e, i) => {
		try {
			return compileExpr(parseExpr(e, [...names, 't']));
		} catch (err) {
			if (err instanceof ExprError) throw new OdeError(err.code === 'tooLong' ? 'tooLong' : 'expr', names[i]);
			throw err;
		}
	});

	const y0 = names.map(() => 0);
	let t0 = 0;
	let t1 = 10;
	let rtol = 1e-6;
	let atol = 1e-9;
	const seen = new Set<string>();
	for (const w of optWords) {
		const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(w);
		if (m == null) throw new OdeError('syntax');
		const [, key, value] = m;
		if (seen.has(key)) throw new OdeError('option', key);
		seen.add(key);
		if (key === 't') {
			const parts = value.split(',');
			const a = parts.length === 2 ? finiteNumber(parts[0]) : null;
			const b = parts.length === 2 ? finiteNumber(parts[1]) : null;
			if (a == null || b == null) throw new OdeError('option', key);
			if (!(b > a) || b - a > 1e9 || Math.abs(a) > 1e12) throw new OdeError('range');
			// t の分解能に比べて短すぎる区間（t=1e12,1e12+0.001 など）は、刻みを t に足しても丸めで消えて正しく進めない
			if (b - a < ODE_MIN_SPAN_RES * timeResolution(a, b)) throw new OdeError('range');
			t0 = a;
			t1 = b;
		} else if (key === 'rtol' || key === 'atol') {
			const v = finiteNumber(value);
			if (v == null) throw new OdeError('option', key);
			if (key === 'rtol' ? !(v >= 1e-12 && v <= 0.1) : !(v >= 1e-15 && v <= 1)) throw new OdeError('range');
			if (key === 'rtol') rtol = v; else atol = v;
		} else if (key.endsWith('0') && names.includes(key.slice(0, -1))) {
			const v = finiteNumber(value);
			if (v == null || Math.abs(v) > 1e100) throw new OdeError('option', key);
			y0[names.indexOf(key.slice(0, -1))] = v;
		} else {
			throw new OdeError('option', key);
		}
	}
	return { names, exprs, rhs, y0, t0, t1, rtol, atol };
}

/** 止まった理由（null なら終わりまで解けた） */
export type OdeStop = null | 'steps' | 'time' | 'stiff' | 'hmin' | 'diverged';

export type OdeResult = {
	/** 描く点の時刻 */
	t: number[];
	/** 状態ごとの値（t と同じ長さ） */
	y: number[][];
	/** 解けたところまでの時刻 */
	tEnd: number;
	steps: number;
	rejected: number;
	stop: OdeStop;
};

// Dormand–Prince 5(4) の係数（Dormand & Prince 1980。Hairer ほかの DOPRI5 と同じ）
const C2 = 1 / 5, C3 = 3 / 10, C4 = 4 / 5, C5 = 8 / 9;
const A21 = 1 / 5;
const A31 = 3 / 40, A32 = 9 / 40;
const A41 = 44 / 45, A42 = -56 / 15, A43 = 32 / 9;
const A51 = 19372 / 6561, A52 = -25360 / 2187, A53 = 64448 / 6561, A54 = -212 / 729;
const A61 = 9017 / 3168, A62 = -355 / 33, A63 = 46732 / 5247, A64 = 49 / 176, A65 = -5103 / 18656;
const A71 = 35 / 384, A73 = 500 / 1113, A74 = 125 / 192, A75 = -2187 / 6784, A76 = 11 / 84;
// 5 次と 4 次の差（誤差の見積もり）
const E1 = 71 / 57600, E3 = -71 / 16695, E4 = 71 / 1920, E5 = -17253 / 339200, E6 = 22 / 525, E7 = -1 / 40;

const DIVERGE = 1e100;

export type OdeOptions = {
	timeLimitMs?: number;
	maxSteps?: number;
	samples?: number;
	/** 時間を測る関数（試験で差し替える） */
	now?: () => number;
};

/** 解く。式が NaN を返したら発散として、そこまでを返す */
export function solveOde(input: OdeInput, opts: OdeOptions = {}): OdeResult {
	const n = input.names.length;
	const { t0, t1, rtol, atol } = input;
	const timeLimit = opts.timeLimitMs ?? ODE_TIME_LIMIT_MS;
	const maxSteps = opts.maxSteps ?? ODE_MAX_STEPS;
	const samples = opts.samples ?? ODE_SAMPLES;
	const now = opts.now ?? (() => performance.now());
	const span = t1 - t0;
	// 刻みの下限は区間の 1e-12 倍。ただし t の分解能の 4 倍より細かくはしない（t + h が t のまま進まなくなるため）
	const hmin = Math.max(span * 1e-12, 4 * timeResolution(t0, t1));
	const hmax = span;

	const env: Record<string, number> = {};
	const f = (t: number, y: number[], out: number[]): boolean => {
		env.t = t;
		for (let i = 0; i < n; i++) env[input.names[i]] = y[i];
		let ok = true;
		for (let i = 0; i < n; i++) {
			const v = input.rhs[i](env);
			out[i] = v;
			if (!Number.isFinite(v)) ok = false;
		}
		return ok;
	};

	// 受け入れた点（時刻・値・微分）。描く点は後でこの間を補間して取る
	const ts: number[] = [t0];
	const ys: number[][] = [[...input.y0]];
	const ds: number[][] = [];

	let t = t0;
	const y = [...input.y0];
	const k1 = new Array<number>(n);
	const k2 = new Array<number>(n);
	const k3 = new Array<number>(n);
	const k4 = new Array<number>(n);
	const k5 = new Array<number>(n);
	const k6 = new Array<number>(n);
	const k7 = new Array<number>(n);
	const tmp = new Array<number>(n);
	const ysti = new Array<number>(n);
	const y1 = new Array<number>(n);

	let stop: OdeStop = null;
	if (!f(t, y, k1)) {
		return { t: [t0], y: input.y0.map(v => [v]), tEnd: t0, steps: 0, rejected: 0, stop: 'diverged' };
	}
	ds.push([...k1]);

	// 初めの刻み（区間の 1/100 と、微分の大きさから）
	let dnorm = 0;
	for (let i = 0; i < n; i++) {
		const sc = atol + rtol * Math.abs(y[i]);
		dnorm += (k1[i] / sc) ** 2;
	}
	dnorm = Math.sqrt(dnorm / n);
	let h = Math.min(span / 100, dnorm > 0 ? 0.01 / dnorm : span / 100);
	h = Math.max(h, hmin * 10);

	let steps = 0;
	let rejected = 0;
	let iasti = 0;
	let nonsti = 0;
	let errOld = 1e-4;
	let lastRejected = false;
	const start = now();

	while (t < t1) {
		if (steps >= maxSteps) { stop = 'steps'; break; }
		if ((steps + rejected) % 32 === 0 && now() - start > timeLimit) { stop = 'time'; break; }
		if (h < hmin) { stop = 'hmin'; break; }
		if (t + h > t1) h = t1 - t;
		// 実際に進む幅にそろえる（t が大きいと t + h が丸められ、t と y で進んだ幅が食い違うため）
		h = (t + h) - t;

		let ok = true;
		for (let i = 0; i < n; i++) tmp[i] = y[i] + h * A21 * k1[i];
		ok = f(t + C2 * h, tmp, k2) && ok;
		for (let i = 0; i < n; i++) tmp[i] = y[i] + h * (A31 * k1[i] + A32 * k2[i]);
		ok = f(t + C3 * h, tmp, k3) && ok;
		for (let i = 0; i < n; i++) tmp[i] = y[i] + h * (A41 * k1[i] + A42 * k2[i] + A43 * k3[i]);
		ok = f(t + C4 * h, tmp, k4) && ok;
		for (let i = 0; i < n; i++) tmp[i] = y[i] + h * (A51 * k1[i] + A52 * k2[i] + A53 * k3[i] + A54 * k4[i]);
		ok = f(t + C5 * h, tmp, k5) && ok;
		for (let i = 0; i < n; i++) ysti[i] = y[i] + h * (A61 * k1[i] + A62 * k2[i] + A63 * k3[i] + A64 * k4[i] + A65 * k5[i]);
		ok = f(t + h, ysti, k6) && ok;
		for (let i = 0; i < n; i++) y1[i] = y[i] + h * (A71 * k1[i] + A73 * k3[i] + A74 * k4[i] + A75 * k5[i] + A76 * k6[i]);
		ok = f(t + h, y1, k7) && ok;

		let err = 0;
		for (let i = 0; i < n; i++) {
			const e = h * (E1 * k1[i] + E3 * k3[i] + E4 * k4[i] + E5 * k5[i] + E6 * k6[i] + E7 * k7[i]);
			const sc = atol + rtol * Math.max(Math.abs(y[i]), Math.abs(y1[i]));
			err += (e / sc) ** 2;
		}
		err = Math.sqrt(err / n);

		if (!ok || !Number.isFinite(err)) {
			// 式が数を返さない（発散・定義域の外）。刻みを小さくしてやり直し、下限まで来たら止める
			rejected++;
			lastRejected = true;
			h /= 4;
			if (h < hmin) { stop = 'diverged'; break; }
			continue;
		}

		if (err <= 1) {
			// 受け入れる。硬さの見積もり（h·λ）
			let stnum = 0;
			let stden = 0;
			for (let i = 0; i < n; i++) {
				stnum += (k7[i] - k6[i]) ** 2;
				stden += (y1[i] - ysti[i]) ** 2;
			}
			if (stden > 0 && steps > 0) {
				const hlamb = h * Math.sqrt(stnum / stden);
				if (hlamb > 3.25) {
					nonsti = 0;
					iasti++;
					if (iasti >= 15) { stop = 'stiff'; }
				} else {
					nonsti++;
					if (nonsti >= 6) iasti = 0;
				}
			}
			t = t + h;
			if (t1 - t < hmin) t = t1;
			for (let i = 0; i < n; i++) {
				y[i] = y1[i];
				k1[i] = k7[i];
			}
			steps++;
			ts.push(t);
			ys.push([...y]);
			ds.push([...k7]);
			if (y.some(v => Math.abs(v) > DIVERGE)) { stop = 'diverged'; break; }
			if (stop != null) break;
			// 次の刻み（PI 制御。Hairer の DOPRI5 と同じ β = 0.04、指数 1/5 − 0.75β = 0.17）。
			// やり直した直後は大きくしない
			let fac = err === 0 ? 5 : Math.min(5, Math.max(0.2, 0.9 * err ** -0.17 * errOld ** 0.04));
			if (lastRejected) fac = Math.min(fac, 1);
			lastRejected = false;
			errOld = Math.max(err, 1e-4);
			h = Math.min(hmax, h * fac);
		} else {
			rejected++;
			lastRejected = true;
			h *= Math.max(0.2, 0.9 * err ** -0.17);
		}
	}
	const tEnd = ts[ts.length - 1];

	// 等間隔に取り直す（Hermite の 3 次式）
	const outT: number[] = [];
	const outY: number[][] = input.names.map(() => []);
	const count = tEnd > t0 ? samples : 1;
	let seg = 0;
	for (let s = 0; s < count; s++) {
		const tt = count === 1 ? t0 : t0 + (tEnd - t0) * (s / (count - 1));
		while (seg < ts.length - 2 && ts[seg + 1] < tt) seg++;
		outT.push(tt);
		if (ts.length === 1) {
			for (let i = 0; i < n; i++) outY[i].push(ys[0][i]);
			continue;
		}
		const ta = ts[seg];
		const tb = ts[seg + 1];
		const hh = tb - ta;
		const th = hh > 0 ? Math.min(1, Math.max(0, (tt - ta) / hh)) : 0;
		const h00 = 2 * th ** 3 - 3 * th ** 2 + 1;
		const h10 = th ** 3 - 2 * th ** 2 + th;
		const h01 = -2 * th ** 3 + 3 * th ** 2;
		const h11 = th ** 3 - th ** 2;
		for (let i = 0; i < n; i++) {
			outY[i].push(h00 * ys[seg][i] + h10 * hh * ds[seg][i] + h01 * ys[seg + 1][i] + h11 * hh * ds[seg + 1][i]);
		}
	}
	return { t: outT, y: outY, tEnd, steps, rejected, stop };
}
