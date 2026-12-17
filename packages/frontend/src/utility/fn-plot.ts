/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 関数のグラフ $[plot] と、書いた数の表のグラフ $[csv]（Mech-Misskey で追加。mech.11）。
// 対数の軸の値は 10 の何乗か（MkMfmPlot の決まり）で持つ。

import { compileExpr, EXPR_MAX_LENGTH, ExprError, finiteNumber, parseExpr, restoreAsterisks, splitKeyValues } from '@/utility/mech-expr.js';
import type { Compiled } from '@/utility/mech-expr.js';

// ---------------------------------------------------------------- $[plot]

/** 式の数の上限 */
export const PLOT_MAX_EXPRS = 4;
/** 原文の長さの上限（式 4 つと範囲の指定） */
export const PLOT_MAX_LENGTH = PLOT_MAX_EXPRS * EXPR_MAX_LENGTH + 100;
/** 1 本の線を描く区間の数 */
export const PLOT_SAMPLES = 400;
/** 軸の値の大きさの上限 */
const AXIS_ABS_MAX = 1e12;

export type PlotInput = {
	exprs: { src: string; f: Compiled }[];
	x: [number, number];
	/** 書いていなければ値から決める */
	y: [number, number] | null;
	logx: boolean;
	logy: boolean;
};

/** `a,b`（a < b）を読む */
function readRange(raw: string | undefined): [number, number] | null {
	if (raw == null) return null;
	const parts = raw.split(',');
	if (parts.length !== 2) return null;
	const a = finiteNumber(parts[0]);
	const b = finiteNumber(parts[1]);
	if (a == null || b == null || !(a < b) || Math.abs(a) > AXIS_ABS_MAX || Math.abs(b) > AXIS_ABS_MAX) return null;
	return [a, b];
}

/** `$[plot sin(x);x^2/10 x=-5,5 y=-2,2 log=x]` の中身。読めなければ null */
export function parsePlot(src: string): PlotInput | null {
	const text = restoreAsterisks(src);
	if (text.length > PLOT_MAX_LENGTH) return null;
	const { kv, rest, dup } = splitKeyValues(text);
	if (dup.length > 0) return null;
	for (const key of kv.keys()) if (!['x', 'y', 'log'].includes(key)) return null;
	const log = kv.get('log');
	if (log != null && !['x', 'y', 'xy'].includes(log)) return null;
	const logx = log === 'x' || log === 'xy';
	const logy = log === 'y' || log === 'xy';
	const x = kv.has('x') ? readRange(kv.get('x')) : (logx ? [0.1, 100] as [number, number] : [-10, 10] as [number, number]);
	if (x == null) return null;
	if (logx && !(x[0] > 0)) return null;
	const y = kv.has('y') ? readRange(kv.get('y')) : null;
	if (kv.has('y') && y == null) return null;
	if (logy && y != null && !(y[0] > 0)) return null;
	const parts = rest.join(' ').split(';').map(s => s.trim());
	if (parts.length === 0 || parts.length > PLOT_MAX_EXPRS || parts.some(s => s === '')) return null;
	const exprs: PlotInput['exprs'] = [];
	for (const part of parts) {
		if (part.length > EXPR_MAX_LENGTH) return null;
		try {
			exprs.push({ src: part, f: compileExpr(parseExpr(part, ['x'])) });
		} catch (err) {
			if (err instanceof ExprError) return null;
			throw err;
		}
	}
	return { exprs, x, y, logx, logy };
}

export type PlotView = {
	/** 軸の座標（対数の軸は 10 の何乗か）。途切れる所は NaN */
	series: [number, number][][];
	xRange: [number, number];
	yRange: [number, number];
	/** 描ける点が 1 つも無い */
	empty: boolean;
};

/** 値を並べて、小さい方から q の割合の所の値 */
function quantile(sorted: number[], q: number): number {
	const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
	return sorted[i];
}

/** 値から縦の範囲を決める（1〜99% の間を 10% 広げる。外れた値で潰れないように） */
export function autoRange(values: number[]): [number, number] | null {
	const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
	if (finite.length === 0) return null;
	const lo = quantile(finite, 0.01);
	const hi = quantile(finite, 0.99);
	const span = hi - lo;
	let range: [number, number];
	if (Number.isFinite(span) && span < 1e-12 * Math.max(1, Math.abs(lo))) {
		const pad = Math.max(Math.abs(lo) * 0.1, 1);
		range = [lo - pad, hi + pad];
	} else {
		range = [lo - span * 0.1, hi + span * 0.1];
	}
	// 値が大きすぎて範囲が有限でないときは描かない（空の注記を出す）
	if (!Number.isFinite(range[0]) || !Number.isFinite(range[1]) || !(range[1] - range[0] < Number.POSITIVE_INFINITY)) return null;
	return range;
}

/** 式を並べた点にして、縦の範囲と、跳ぶ所（tan の漸近線など）の切れ目を入れる */
export function samplePlot(input: PlotInput, n = PLOT_SAMPLES): PlotView {
	const toAxisX = (x: number) => input.logx ? Math.log10(x) : x;
	const toAxisY = (y: number) => {
		if (!Number.isFinite(y)) return Number.NaN;
		if (input.logy) return y > 0 ? Math.log10(y) : Number.NaN;
		return y;
	};
	const [x0, x1] = input.x;
	const xAt = (t: number) => input.logx ? x0 * (x1 / x0) ** t : x0 + (x1 - x0) * t;
	const xs = Array.from({ length: n + 1 }, (_, i) => xAt(i / n));
	const raw = input.exprs.map(e => xs.map(x => toAxisY(e.f({ x }))));
	const xRange: [number, number] = [toAxisX(x0), toAxisX(x1)];
	const given = input.y == null ? null : [toAxisY(input.y[0]), toAxisY(input.y[1])] as [number, number];
	const yRange = given ?? autoRange(raw.flat());
	if (yRange == null) return { series: input.exprs.map(() => []), xRange, yRange: [0, 1], empty: true };
	const span = yRange[1] - yRange[0];
	const series = input.exprs.map((e, k) => {
		const ys = raw[k];
		const pts: [number, number][] = [];
		for (let i = 0; i <= n; i++) {
			if (i > 0) {
				const a = ys[i - 1];
				const b = ys[i];
				// 隣の点との差が範囲の半分を超え、真ん中の値が両端の間に無ければ、つながない
				if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) > 0.5 * span) {
					const m = toAxisY(e.f({ x: xAt((i - 0.5) / n) }));
					if (!(Number.isFinite(m) && m >= Math.min(a, b) && m <= Math.max(a, b))) pts.push([Number.NaN, Number.NaN]);
				}
			}
			pts.push([toAxisX(xs[i]), ys[i]]);
		}
		return pts;
	});
	return { series, xRange, yRange, empty: raw.every(ys => !ys.some(Number.isFinite)) };
}

// ---------------------------------------------------------------- $[csv]

/** 原文の長さの上限（文字） */
export const CSV_MAX_LENGTH = 2000;
/** データの行の上限 */
export const CSV_MAX_ROWS = 200;
/** 縦の列の上限（x のほか） */
export const CSV_MAX_Y = 4;
/** 見出しの 1 つの長さの上限 */
const CSV_HEADER_MAX = 24;

export const CSV_OPTIONS = ['line', 'scatter', 'logx', 'logy'] as const;

export type CsvInput = {
	mode: 'line' | 'scatter';
	logx: boolean;
	logy: boolean;
	/** 見出し（1 行目が数でなければ）。x の列を含む */
	header: string[] | null;
	x: number[];
	/** 列ごとの値 */
	ys: number[][];
};

/**
 * `$[csv scatter t,v;0,1;1,3;2,4]` の中身。先頭に語（line・scatter・logx・logy）を並べ、残りが表。
 * 行は `;` か改行で、値は `,` で区切る。1 行目に数でないものがあれば見出し。読めなければ null
 */
export function parseCsv(src: string): CsvInput | null {
	if (src.length > CSV_MAX_LENGTH) return null;
	let text = restoreAsterisks(src).trim();
	const opts = new Set<string>();
	for (;;) {
		const m = /^([a-z]+)(?:\s+|$)/.exec(text);
		if (m == null || !(CSV_OPTIONS as readonly string[]).includes(m[1])) break;
		if (opts.has(m[1])) return null;
		opts.add(m[1]);
		text = text.slice(m[0].length);
	}
	if (opts.has('line') && opts.has('scatter')) return null;
	const rows = text.split(/[;\n]/).map(r => r.trim()).filter(r => r !== '').map(r => r.split(',').map(c => c.trim()));
	if (rows.length === 0) return null;
	const width = rows[0].length;
	if (width < 2 || width > CSV_MAX_Y + 1 || rows.some(r => r.length !== width)) return null;
	let header: string[] | null = null;
	if (rows[0].some(c => finiteNumber(c) == null)) {
		header = rows.shift()!;
		if (header.some(c => c.length > CSV_HEADER_MAX)) return null;
	}
	if (rows.length === 0 || rows.length > CSV_MAX_ROWS) return null;
	const nums = rows.map(r => r.map(c => finiteNumber(c)));
	// 横軸と同じ大きさの上限（これを超える値は描く範囲が有限にならない）
	if (nums.some(r => r.some(v => v == null || Math.abs(v) > AXIS_ABS_MAX))) return null;
	const table = nums as number[][];
	const logx = opts.has('logx');
	const logy = opts.has('logy');
	const x = table.map(r => r[0]);
	const ys = Array.from({ length: width - 1 }, (_, j) => table.map(r => r[j + 1]));
	if (logx && x.some(v => !(v > 0))) return null;
	if (logy && ys.some(col => col.some(v => !(v > 0)))) return null;
	return { mode: opts.has('scatter') ? 'scatter' : 'line', logx, logy, header, x, ys };
}

/** 軸の座標にした点と範囲 */
export function csvView(input: CsvInput): { series: [number, number][][]; xRange: [number, number]; yRange: [number, number] } {
	const ax = (v: number, log: boolean) => log ? Math.log10(v) : v;
	const series = input.ys.map(col => col.map((y, i) => [ax(input.x[i], input.logx), ax(y, input.logy)] as [number, number]));
	const xs = series[0].map(p => p[0]);
	const ys = series.flat().map(p => p[1]);
	return { series, xRange: padRange(Math.min(...xs), Math.max(...xs), 0.03), yRange: padRange(Math.min(...ys), Math.max(...ys), 0.08) };
}

function padRange(lo: number, hi: number, frac: number): [number, number] {
	const span = hi - lo;
	if (span < 1e-12 * Math.max(1, Math.abs(lo))) {
		const pad = Math.max(Math.abs(lo) * 0.1, 1);
		return [lo - pad, hi + pad];
	}
	return [lo - span * frac, hi + span * frac];
}
