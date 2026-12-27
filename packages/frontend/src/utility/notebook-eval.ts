/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの計算（Mech-Misskey で追加。2026.12.0-mech.9）。
// 式の読み取りと計算は $[calc] と同じ芯（mech-calc.ts）を使う。上のセルから下へ 1 回だけ計算するので、循環参照は起きない。
//
// 取り決め:
// - 変数の名前には、単位と同じ名前（L・A・m など）も使える。そのかわり、数の後ろの単位の中に変数と同じ名前があれば止める
//   （`100 N*L` は、そのままだと「N・リットル」と読めてしまうため）。`→` の後ろの単位は紛れないので使える
// - 同じ名前を 2 回決めたら誤りにし、その名前はそこから下では使えない（どちらの値か分からなくなるため）
// - 図に入れる値は、数字・小数点・負の符号だけにする（値で MFM の書き方が変わらないように）。式の中の負の値は、かっこで包む

import * as mfm from 'mfm-js';
import { CALC_LINE_MAX_LENGTH, CALC_NUMBER_RE, CalcError, calcDimsOver, calcFunctionOf, calcValueIn, compileCalc, evalCalc, isCalcKeyword, pickCalcUnit, readCalcUnit, showCalcValue, splitCalcLine } from '@/utility/mech-calc.js';
import type { CalcEnv, CalcErrorCode, CalcFlags, CalcProgram, Quantity } from '@/utility/mech-calc.js';
import { formatUnitValue, prettyUnit } from '@/utility/unit.js';
import type { Dim } from '@/utility/unit.js';
import { autoRange } from '@/utility/fn-plot.js';
import { niceTicks } from '@/utility/control-plot.js';
import type { Tick } from '@/utility/control-plot.js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';
import { NOTEBOOK_LIMITS } from '@/utility/notebook-file.js';
import type { Notebook, NotebookCell } from '@/utility/notebook-file.js';

export type NotebookErrorCode =
	| CalcErrorCode
	| 'notYet' // 下の行で決めている名前（detail に名前）
	| 'upstream' // 上の行の誤りで決まらなかった名前（detail に名前）
	| 'duplicate' // もう使っている名前（detail に名前）
	| 'unitVar' // 数の後ろの単位の中に、変数と同じ名前がある（detail に名前）
	| 'overLimit' // 上限を超えた分（detail に上限）
	| 'plotEmpty' // グラフの式が無い
	| 'axisName' // 横軸の変数の名前が読めない（detail に名前）
	| 'axisUsed' // 横軸の変数の名前が、上で決めた名前と同じ（detail に名前）
	| 'axisRange' // 軸の範囲が読めない（detail に x か y）
	| 'plotDim' // 1 つ目の式と次元が違う（detail に 2 つの次元）
	| 'figureShape' // 独自の MFM 1 つになっていない
	| 'figureNested' // 中に別の MFM がある
	| 'figureUnknown' // 目録に無い名前（detail に名前）
	| 'figureHole' // {名前:単位} が読めない（detail に書いた所）
	| 'figureJoined' // {名前:単位} が、隣の数字や名前とつながる（detail に書いた所）
	| 'figureSign' // 負の値の {名前:単位} が、隣の符号や式とつながって、別の値になる（detail に書いた所）
	| 'figureRange'; // 図に入れられない大きさ（detail に名前）

export type NotebookError = { code: NotebookErrorCode; detail: string };

export type NotebookRow = {
	/** セルの中の何行目か（0 から） */
	line: number;
	/** 代入なら名前 */
	name: string | null;
	expr: string;
	/** # から後ろ */
	note: string;
	/** `名前 = 数 単位` だけの行なら、読む人が変えられる値（書いた単位の数）と単位の表示 */
	input: { value: number; unit: string } | null;
	value: string;
	unit: string;
	error: NotebookError | null;
	/** 単位として読んだが、下の行で変数の名前にもしている名前（読み違いに気づけるように知らせる） */
	asUnit: string[];
};

/** グラフの描く中身。軸の単位に直した数で、途切れる所は NaN */
export type NotebookDrawing = {
	series: [number, number][][];
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	xLabel: string;
	yLabel: string;
	/** 描ける点が 1 つも無い */
	empty: boolean;
};

export type NotebookCellResult =
	| { kind: 'text' }
	| { kind: 'calc'; rows: NotebookRow[]; flags: CalcFlags; hzAngle: boolean }
	/** draw は点を計算する（重いので、見えているグラフだけで呼ぶ）。error があれば null */
	| { kind: 'plot'; error: NotebookError | null; lines: { label: string; error: NotebookError | null }[]; draw: (() => NotebookDrawing) | null; tempOffset: boolean }
	/** source は値を入れたあとの MFM。error があれば null */
	| { kind: 'figure'; source: string | null; error: NotebookError | null; tempOffset: boolean };

export type NotebookResult = { cells: NotebookCellResult[] };

/** 数の後ろの単位の長さの上限（文字）。行の数が多いので、読み直しに時間のかかる長い単位は受けない */
const UNIT_MAX = 40;

const NAME_ONLY = /^[A-Za-zα-ωΑ-Ω_][A-Za-z0-9α-ωΑ-Ω_]*$/;
const ASSIGN_HEAD = /^\s*([A-Za-zα-ωΑ-Ω_][A-Za-z0-9α-ωΑ-Ω_]*)\s*=/;
const NUMBER_HEAD = new RegExp(`^([+\\-−]?\\s*)(${CALC_NUMBER_RE.source.slice(1)})`);

class NotebookEvalError extends Error {
	constructor(public code: NotebookErrorCode, public detail = '') {
		super(code);
	}
}

function toError(err: unknown): NotebookError {
	if (err instanceof CalcError || err instanceof NotebookEvalError) return { code: err.code, detail: err.detail };
	throw err;
}

// 値を 1 つ変えるたびに全部を計算し直すので、読み終えた式は覚えておき、文の変わった行だけを読む
const COMPILED_MAX = 512;
const compiled = new Map<string, CalcProgram | CalcError>();

function compileCached(src: string): CalcProgram {
	let p = compiled.get(src);
	if (p == null) {
		try {
			p = compileCalc(src, UNIT_MAX);
		} catch (err) {
			if (!(err instanceof CalcError)) throw err;
			p = err;
		}
		if (compiled.size >= COMPILED_MAX) compiled.clear();
		compiled.set(src, p);
	}
	if (p instanceof CalcError) throw p;
	return p;
}

/** 注釈（# から後ろ）を分ける */
function splitNote(line: string): { body: string; note: string } {
	const i = line.indexOf('#');
	return i < 0 ? { body: line.trim(), note: '' } : { body: line.slice(0, i).trim(), note: line.slice(i + 1).trim() };
}

//#region 値の入力欄

/** `名前 = 数 単位` だけの行なら、その数の場所と単位。違えば null */
function readInputLine(line: string): { start: number; end: number; value: number; unit: string } | null {
	const { body } = splitNote(line);
	if (body.length > CALC_LINE_MAX_LENGTH) return null;
	const { name, expr, to } = splitCalcLine(body);
	if (name == null || to != null) return null;
	const m = NUMBER_HEAD.exec(expr);
	if (m == null) return null;
	let p: CalcProgram;
	try {
		// 計算するとき（evalLine）と同じに、空白は 1 つにまとめて読む
		p = compileCached(expr.replace(/\s+/g, ' '));
	} catch {
		return null;
	}
	if (p.literalUnit == null) return null;
	const value = Number(m[2]) * (/^[-−]/.test(m[1]) ? -1 : 1);
	const start = line.indexOf(expr, line.indexOf('=') + 1);
	return { start, end: start + m[0].length, value, unit: p.literalUnit };
}

/** 入力欄の値を書き換えた行を返す（単位と注釈はそのまま）。入力欄でない行と、数でない値はそのまま返す */
export function setInputLine(line: string, value: number): string {
	const at = Number.isFinite(value) ? readInputLine(line) : null;
	return at == null ? line : `${line.slice(0, at.start)}${value}${line.slice(at.end)}`;
}

/** 入力欄の行に書いてある値（書いた単位の数）。入力欄でない行なら null */
export function readInputValue(line: string): number | null {
	return readInputLine(line)?.value ?? null;
}

/** 計算のセルの、line 行目の入力欄の値を書き換えた文を返す */
export function setInputValue(text: string, line: number, value: number): string {
	const lines = text.split('\n');
	if (lines.at(line) == null) return text;
	lines[line] = setInputLine(lines[line], value);
	return lines.join('\n');
}

/** 読む人が変えた値（名前 → 書いた単位の数）を入れたノートブックを返す。元は変えない */
export function applyNotebookInputs(book: Notebook, values: ReadonlyMap<string, number>): Notebook {
	if (values.size === 0) return book;
	const done = new Set<string>();
	return {
		...book,
		cells: book.cells.map((cell): NotebookCell => {
			if (cell.kind !== 'calc') return cell;
			const text = cell.text.split('\n').map((line) => {
				const name = ASSIGN_HEAD.exec(line)?.[1];
				const value = name != null && !done.has(name) ? values.get(name) : undefined;
				if (name == null || value == null) return line;
				done.add(name);
				return setInputLine(line, value);
			}).join('\n');
			return text === cell.text ? cell : { ...cell, text };
		}),
	};
}

//#endregion

/** 上から順に決まっていく名前 */
class Scope implements CalcEnv {
	private readonly values = new Map<string, Quantity>();
	/** 誤りのある行で決めた名前 */
	private readonly bad = new Set<string>();

	/** all はノートブックのどこかの行で決めている名前 */
	constructor(private readonly all: ReadonlySet<string>) {}

	has(name: string): boolean {
		return this.values.has(name) || this.bad.has(name);
	}

	/** 上では決まっておらず、この行か下の行で決めている名前か */
	isLater(name: string): boolean {
		return this.all.has(name) && !this.has(name);
	}

	set(name: string, q: Quantity): void {
		this.values.set(name, q);
	}

	spoil(name: string): void {
		this.values.delete(name);
		this.bad.add(name);
	}

	get(name: string): Quantity | undefined {
		if (this.bad.has(name)) throw new NotebookEvalError('upstream', name);
		const q = this.values.get(name);
		if (q == null && this.all.has(name)) throw new NotebookEvalError('notYet', name);
		return q;
	}
}

/** 式を読み、数の後ろの単位に変数と同じ名前が無いことを確かめる。extra はグラフの横軸の変数 */
function compileIn(src: string, scope: Scope, extra: string | null = null): CalcProgram {
	const p = compileCached(src);
	const clash = p.unitNames.find(u => scope.has(u.name) || u.name === extra);
	if (clash != null) throw new NotebookEvalError('unitVar', clash.name);
	return p;
}

function assignedNames(book: Notebook): Set<string> {
	const names = new Set<string>();
	for (const cell of book.cells) {
		if (cell.kind !== 'calc') continue;
		for (const line of cell.text.split('\n')) {
			const name = line.length <= NOTEBOOK_LIMITS.lineLength ? ASSIGN_HEAD.exec(line)?.[1] : null;
			if (name != null && !isCalcKeyword(name)) names.add(name);
		}
	}
	return names;
}

/**
 * ノートブックを上から計算する。誤りはその行・そのセルの結果に入れて続ける（投げない）。
 * overrides は、読む人が入力欄で変えた値（変数の名前 → 書いた単位の数）
 */
export function evaluateNotebook(book: Notebook, overrides?: ReadonlyMap<string, number>): NotebookResult {
	const src = overrides != null ? applyNotebookInputs(book, overrides) : book;
	const L = NOTEBOOK_LIMITS;
	const scope = new Scope(assignedNames(src));
	let lines = 0;
	let plots = 0;
	let figures = 0;
	const seen = { angle: false };
	const cells = src.cells.map((cell): NotebookCellResult => {
		switch (cell.kind) {
			case 'text': return { kind: 'text' };
			case 'calc': {
				const flags: CalcFlags = { angle: false, hz: false, tempOffset: false };
				let toHz = false;
				const rows: NotebookRow[] = [];
				for (const [i, line] of cell.text.split('\n').entries()) {
					if (line.trim() === '') continue;
					if (++lines > L.calcLines) {
						rows.push(emptyRow(i, { code: 'overLimit', detail: String(L.calcLines) }));
						break;
					}
					const r = evalLine(line, i, scope, flags);
					if (r.hz) toHz = true;
					rows.push(r.row);
				}
				if (flags.angle) seen.angle = true;
				return { kind: 'calc', rows, flags, hzAngle: toHz && seen.angle };
			}
			case 'plot': {
				if (++plots > L.plots) return { kind: 'plot', error: { code: 'overLimit', detail: String(L.plots) }, lines: [], draw: null, tempOffset: false };
				return evalPlot(cell, scope);
			}
			case 'figure': {
				if (++figures > L.figures) return { kind: 'figure', source: null, error: { code: 'overLimit', detail: String(L.figures) }, tempOffset: false };
				try {
					return { kind: 'figure', ...fillFigure(cell.text, scope), error: null };
				} catch (err) {
					return { kind: 'figure', source: null, error: toError(err), tempOffset: false };
				}
			}
		}
	});
	return { cells };
}

function emptyRow(line: number, error: NotebookError | null = null): NotebookRow {
	return { line, name: null, expr: '', note: '', input: null, value: '', unit: '', error, asUnit: [] };
}

function evalLine(line: string, index: number, scope: Scope, flags: CalcFlags): { row: NotebookRow; hz: boolean } {
	const row = emptyRow(index);
	if (line.length > NOTEBOOK_LIMITS.lineLength) {
		row.error = { code: 'tooLong', detail: '' };
		return { row, hz: false };
	}
	const { body, note } = splitNote(line);
	row.note = note;
	if (body === '') return { row, hz: false };
	// 空白は 1 つにまとめる（結果の単位を探す正規表現が、長い空白で遅くなるため）
	const { name, expr, to } = splitCalcLine(body.replace(/\s+/g, ' '));
	row.name = name;
	row.expr = expr;
	let hz = false;
	let tempTo = false;
	try {
		if (name != null && isCalcKeyword(name)) throw new NotebookEvalError('reserved', name);
		if (name != null && scope.has(name)) throw new NotebookEvalError('duplicate', name);
		if (expr === '') throw new CalcError('syntax');
		const p = compileIn(expr, scope);
		const q = evalCalc(p, scope);
		let shown: { value: string; unit: string };
		let angle = p.flags.angle;
		if (to != null) {
			const info = readCalcUnit(to);
			shown = { value: formatUnitValue(calcValueIn(q, info)), unit: prettyUnit(to) };
			hz = info.hz;
			angle ||= info.angle;
			tempTo = info.tempOffset;
		} else {
			shown = showCalcValue(q);
		}
		row.value = shown.value;
		row.unit = shown.unit;
		row.asUnit = [...new Set(p.unitNames.filter(u => u.compound && scope.isLater(u.name)).map(u => u.name))];
		const input = p.literalUnit != null ? readInputLine(line) : null;
		if (input != null) row.input = { value: input.value, unit: prettyUnit(input.unit) };
		if (angle) flags.angle = true;
		if (p.flags.hz) flags.hz = true;
		if (p.flags.tempOffset || tempTo) flags.tempOffset = true;
		if (name != null) scope.set(name, q);
	} catch (err) {
		row.error = toError(err);
		if (name != null && !isCalcKeyword(name)) scope.spoil(name);
	}
	return { row, hz };
}

//#region グラフ

function sameDim(a: Dim, b: Dim): boolean {
	return a.every((d, i) => Math.abs(d - b[i]) < 1e-9);
}

const NO_DIM: Dim = [0, 0, 0, 0, 0, 0];

type Axis = { scale: number; dim: Dim; force: boolean; unit: string; tempOffset: boolean };

function readAxisUnit(src: string): Axis | null {
	const unit = src.trim();
	if (unit === '') return null;
	const info = readCalcUnit(unit);
	return { scale: info.unit.scale, dim: info.unit.dim, force: info.unit.hasForce, unit: prettyUnit(unit), tempOffset: info.tempOffset };
}

/** 軸の範囲の端。単位も変数も無い数だけの式は、軸の単位の数とみなす */
function evalAxisEnd(src: string, scope: Scope, extra: string | null): { q: Quantity; bare: boolean } {
	const p = compileIn(src.trim(), scope, extra);
	const q = evalCalc(p, scope);
	const bare = sameDim(q.dim, NO_DIM) && p.unitNames.length === 0 && !p.ops.some(op => op.k === 'var' && !isCalcKeyword(op.name));
	return { q, bare };
}

/** 軸の範囲（SI の値）と単位を決める。unit が無ければ、端の値から選ぶ */
function evalAxisRange(which: 'x' | 'y', from: string, to: string, unit: Axis | null, scope: Scope, extra: string | null): { range: [number, number]; axis: Axis } {
	const a = evalAxisEnd(from, scope, extra);
	const b = evalAxisEnd(to, scope, extra);
	let axis = unit;
	if (axis == null) {
		// 0 だけを単位なしで書いてよい（0 から L まで、など）
		const lead = b.bare && !a.bare ? a.q : b.q;
		const picked = pickCalcUnit({ ...lead, v: Math.max(Math.abs(a.q.v), Math.abs(b.q.v)) });
		axis = { scale: picked.scale, dim: lead.dim, force: lead.force, unit: picked.unit, tempOffset: false };
	}
	const si = ({ q, bare }: { q: Quantity; bare: boolean }): number => {
		if (bare && (unit != null || q.v === 0)) return q.v * axis.scale;
		calcValueIn(q, { unit: { scale: axis.scale, dim: axis.dim, offset: null, hasForce: axis.force }, angle: false, hz: false, tempOffset: false });
		return q.v;
	};
	const range: [number, number] = [si(a), si(b)];
	const span = range[1] - range[0];
	// 幅が、端の値の桁落ちより十分大きいこと
	if (!(Number.isFinite(span) && span > 1e-9 * Math.max(Math.abs(range[0]), Math.abs(range[1])))) throw new NotebookEvalError('axisRange', which);
	return { range, axis };
}

type PlotCell = Extract<NotebookCell, { kind: 'plot' }>;

function evalPlot(cell: PlotCell, scope: Scope): Extract<NotebookCellResult, { kind: 'plot' }> {
	const L = NOTEBOOK_LIMITS;
	const src = cell.text.split('\n').filter(line => line.trim() !== '').slice(0, L.plotExprs).map((line) => {
		const { body, note } = splitNote(line);
		const long = line.length > L.lineLength;
		const { name, expr, to } = splitCalcLine(long ? body.slice(0, 40) : body.replace(/\s+/g, ' '));
		return { long, expr, to, label: note !== '' ? note : name ?? expr };
	});
	const lines = src.map(s => ({ label: s.label, error: null as NotebookError | null }));
	const fail = (err: unknown) => ({ kind: 'plot' as const, error: toError(err), lines, draw: null, tempOffset: false });
	try {
		const x = cell.x.name.trim();
		if (!NAME_ONLY.test(x) || isCalcKeyword(x)) throw new NotebookEvalError('axisName', x);
		if (scope.has(x)) throw new NotebookEvalError('axisUsed', x);
		if (src.length === 0) throw new NotebookEvalError('plotEmpty');
		if (cell.x.from.trim() === '' || cell.x.to.trim() === '') throw new NotebookEvalError('axisRange', 'x');
		const { range: xSi, axis: xAxis } = evalAxisRange('x', cell.x.from, cell.x.to, readAxisUnit(cell.x.unit), scope, x);

		const fns: (((x: number) => number) | null)[] = [];
		let dim: { dim: Dim; force: boolean } | null = null;
		for (const [i, s] of src.entries()) {
			try {
				if (s.long) throw new CalcError('tooLong');
				if (s.expr === '' || s.to != null) throw new CalcError('syntax');
				const p = compileIn(s.expr, scope, x);
				const d = calcDimsOver(p, scope, x, xAxis.dim, xAxis.force);
				if (dim == null) dim = d;
				else if (!sameDim(dim.dim, d.dim)) throw new NotebookEvalError('plotDim', `${pickCalcUnit({ v: 1, ...dim }).unit || '1'} / ${pickCalcUnit({ v: 1, ...d }).unit || '1'}`);
				fns.push(calcFunctionOf(p, scope, x));
			} catch (err) {
				lines[i].error = toError(err);
				fns.push(null);
			}
		}
		if (dim == null) return { kind: 'plot', error: null, lines, draw: null, tempOffset: false };
		const yDim = dim;

		let yAxis = readAxisUnit(cell.y.unit);
		if (yAxis != null) calcValueIn({ v: 0, ...yDim }, readCalcUnit(cell.y.unit.trim()));
		let ySi: [number, number] | null = null;
		const [yFrom, yTo] = [cell.y.from.trim(), cell.y.to.trim()];
		if (yFrom !== '' || yTo !== '') {
			if (yFrom === '' || yTo === '') throw new NotebookEvalError('axisRange', 'y');
			const r = evalAxisRange('y', yFrom, yTo, yAxis, scope, x);
			calcValueIn({ v: 0, ...yDim }, { unit: { scale: 1, dim: r.axis.dim, offset: null, hasForce: false }, angle: false, hz: false, tempOffset: false });
			ySi = r.range;
			yAxis = r.axis;
		}
		return { kind: 'plot', error: null, lines, draw: () => drawPlot(fns, x, xSi, xAxis, yDim, yAxis, ySi), tempOffset: xAxis.tempOffset || (yAxis?.tempOffset ?? false) };
	} catch (err) {
		return fail(err);
	}
}

function drawPlot(fns: (((x: number) => number) | null)[], xName: string, xSi: [number, number], xAxis: Axis, yDim: { dim: Dim; force: boolean }, yGiven: Axis | null, ySi: [number, number] | null): NotebookDrawing {
	const n = NOTEBOOK_LIMITS.plotPoints - 1;
	const at = (i: number) => xSi[0] + (xSi[1] - xSi[0]) * (i / n);
	const raw = fns.map(f => f == null ? [] : Array.from({ length: n + 1 }, (_, i) => f(at(i))));
	let max = 0;
	for (const ys of raw) for (const y of ys) if (Math.abs(y) > max) max = Math.abs(y);
	const picked = pickCalcUnit({ v: max, ...yDim });
	const yScale = yGiven?.scale ?? picked.scale;
	const yUnit = yGiven?.unit ?? picked.unit;
	const xRange: [number, number] = [xSi[0] / xAxis.scale, xSi[1] / xAxis.scale];
	const values = raw.map(ys => ys.map(y => y / yScale));
	const auto = autoRange(values.flat());
	const yRange: [number, number] = ySi != null ? [ySi[0] / yScale, ySi[1] / yScale] : auto ?? [0, 1];
	const span = yRange[1] - yRange[0];
	const series = values.map((ys, k) => {
		const f = fns[k];
		const pts: [number, number][] = [];
		for (let i = 0; i < ys.length; i++) {
			// 隣の点との差が範囲の半分を超え、真ん中の値が両端の間に無ければ、跳んでいるとみてつながない
			if (f != null && i > 0 && Math.abs(ys[i] - ys[i - 1]) > 0.5 * span) {
				const m = f(at(i - 0.5)) / yScale;
				if (!(m >= Math.min(ys[i - 1], ys[i]) && m <= Math.max(ys[i - 1], ys[i]))) pts.push([Number.NaN, Number.NaN]);
			}
			pts.push([at(i) / xAxis.scale, ys[i]]);
		}
		return pts;
	});
	return {
		series,
		xRange,
		yRange,
		xTicks: niceTicks(xRange[0], xRange[1], 5),
		yTicks: niceTicks(yRange[0], yRange[1], 5),
		xLabel: xAxis.unit !== '' ? `${xName} [${xAxis.unit}]` : xName,
		yLabel: yUnit !== '' ? `[${yUnit}]` : '',
		empty: auto == null,
	};
}

//#endregion

//#region 図

const FIGURE_NAMES: ReadonlySet<string> = new Set(MFM_CATALOG.map(e => e.name));
/** 図の MFM の中に書いてよいもの。図の部品は中身を文字に戻して読む（式の * は斜体として読まれることがある） */
const FIGURE_NODES: ReadonlySet<mfm.MfmNode['type']> = new Set(['text', 'bold', 'italic', 'strike', 'small']);

/** 図に入れられる値の大きさ（0 はよい） */
const FIGURE_MIN = 1e-6;
const FIGURE_MAX = 1e9;

/** 図に入れる数の文字（有効 6 桁。指数の形は使わない）。入れられない大きさなら null */
export function figureNumber(v: number): string | null {
	if (!Number.isFinite(v)) return null;
	const r = Number(v.toPrecision(6));
	if (r === 0) return '0';
	if (Math.abs(r) < FIGURE_MIN || Math.abs(r) > FIGURE_MAX) return null;
	// 1e-6 以上 1e21 未満の数は、String でも指数の形にならない
	return String(r);
}

/** 中身に式を書く MFM の、式の読み方。expr は mech-expr.ts、tf は伝達関数、calc は単位つきの式。ほかは、数を並べて書く */
const FIGURE_SYNTAX: ReadonlyMap<string, 'expr' | 'tf' | 'calc'> = new Map([
	['plot', 'expr'], ['fft', 'expr'], ['uncertainty', 'expr'], ['ode', 'expr'], ['matrix', 'expr'],
	['step', 'tf'], ['bode', 'tf'], ['nyquist', 'tf'], ['pzmap', 'tf'], ['pid', 'tf'], ['c2d', 'tf'],
	['calc', 'calc'],
]);

/** 穴を隠す字（図の文には出てこない字で、長さをそろえて置き換える） */
const HOLE_MARK = '\ue000';

/** 穴の前と後ろの文字。syntax が null なら、数を書く所（L=… など） */
type HolePlace = { syntax: 'expr' | 'tf' | 'calc' | null; before: string; after: string };

/** masked は、穴を隠した図の文。穴が式の中なら、その式の前と後ろを、間の空白を除いて返す */
function holePlace(masked: string, at: number, end: number): HolePlace {
	const head = /^\$\[([a-z0-9]+)[^\s]*\s/.exec(masked);
	const start = head != null && head[0].length <= at ? head[0].length : at;
	const plain: HolePlace = { syntax: null, before: masked.slice(start, at), after: masked.slice(end).replace(/\]$/, '') };
	const name = head?.[1] ?? '';
	// 空白を除いてつなげて読むもの
	if (name === 'rbd') return { ...plain, before: plain.before.trimEnd(), after: plain.after.trimStart() };
	if (name === 'gcode') return { ...plain, before: plain.before.replace(/[^\S\n]+$/, ''), after: plain.after.replace(/^[^\S\n]+/, '') };
	const syntax = FIGURE_SYNTAX.get(name);
	if (syntax == null) return plain;
	if (syntax !== 'calc') {
		const word = { before: /\S*$/.exec(plain.before)![0], after: /^\S*/.exec(plain.after)![0] };
		const key = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(word.before)?.[1];
		// $[uncertainty] は、どの語も 名前=… で、± の無いものが式。$[matrix] の b= は、成分と同じ式
		if (name === 'uncertainty') return key == null || key === 'k' || /±|\+\/?-/.test(word.before + word.after) ? plain : { syntax, ...word };
		if (name === 'matrix' && key === 'b') return { syntax, ...word };
		if (key != null) return plain;
	}
	// 式の中の空白は無いのと同じ。間に挟まった 名前=値 は、式の外に出る
	const skip = (s: string) => syntax === 'calc' ? s : s.replace(/(^|\s)[A-Za-z_][A-Za-z0-9_]*=\S*/g, '$1');
	const byLine = syntax === 'calc' || name === 'ode' || name === 'matrix';
	return {
		syntax,
		before: skip(plain.before).replace(byLine ? /[^\S\n]+$/ : /\s+$/, ''),
		after: skip(plain.after).replace(byLine ? /^[^\S\n]+/ : /^\s+/, ''),
	};
}

const NAME_CHAR = /[A-Za-z0-9_.)µμ°℃℉²³¹⁰-⁹α-ωΑ-Ω]/;

/** 差し込む数 s を、まわりの文字とつながって別の値にならない形にする。できなければ投げる */
function fitHole(s: string, hole: string, { syntax, before, after }: HolePlace): string {
	const joined = () => new NotebookEvalError('figureJoined', hole);
	const sign = () => new NotebookEvalError('figureSign', hole);
	const prev = before.at(-1) ?? '';
	const next = after[0] ?? '';
	if (/[0-9.\ue000]/.test(prev) || /[0-9.\ue000]/.test(next)) throw joined();
	const negative = s.startsWith('-');
	if (syntax == null) {
		if (negative && /[+\-−±]/.test(prev)) throw sign();
		return s;
	}
	// x{a} は x2 という名前に、{a}e3 は指数になる。x(-2) は関数か掛け算になる
	if (NAME_CHAR.test(prev) || /^[eE][+-]?[0-9]/.test(after)) throw joined();
	if (syntax === 'calc' && prev === '^') {
		// 3 m^{a} の ^ は、1〜6 の整数（負も）なら単位のべき、ほか（かっこで包んだ数も）は 3 m のべきになる
		if (/[0-9.\ue000]\s?[A-Za-zµμ°℃℉]\S*\^$/.test(before) && !/^-?[1-6]$/.test(s)) throw joined();
		if (negative && /^(?:\^|\*\*)/.test(after)) throw sign();
		return s;
	}
	if (!negative) return s;
	const named = /^[A-Za-z_µμ°℃℉α-ωΑ-Ω]/.test(next);
	if (syntax === 'calc' && named) {
		// 後ろは単位なので、数だけを包むと単位が外れる。符号が最後に掛かる式だけ、そのまま入れる（-2 m^x は -(2 m)^x になる）
		const line = after.split(/[;\n]/, 1)[0].replace(/\s+to=.*$|\s*→.*$/, '');
		// ほかの穴は、べきの所なら名前、ほかは数とみて読む
		const tail = line.replace(/((?:\^|\*\*)[\s(+\-−]*)\ue000+/g, '$1_').replace(/\ue000+/g, '1');
		let p: CalcProgram;
		try {
			p = compileCalc(`-1 ${tail}`.slice(0, CALC_LINE_MAX_LENGTH));
		} catch {
			// 図の側でも読めない（ほかの穴があれば、値しだいなので断る）
			if (tail !== line) throw sign();
			return s;
		}
		if (p.ops[0]?.k !== 'num' || p.ops[1]?.k !== 'neg') throw sign();
		return s;
	}
	if (syntax === 'expr' && (named || next === '(')) {
		// 掛け算の記号を省けるのは、符号の無い数の後ろだけ
		if (/(?:[/÷^]|\*\*)[\s+\-−]*$/.test(before)) throw sign();
		return `(${s})*`;
	}
	return `(${s})`;
}

/** `{名前:単位}` に値を入れ、独自の MFM 1 つだけの文になっていることを確かめて返す。tempOffset は °C・°F で入れた値があるか */
function fillFigure(text: string, scope: Scope): { source: string; tempOffset: boolean } {
	if (text.length > NOTEBOOK_LIMITS.figureLength) throw new CalcError('tooLong');
	let tempOffset = false;
	const src = text.trim();
	const masked = src.replace(/\{[^{}]*\}/g, hole => HOLE_MARK.repeat(hole.length));
	const filled = src.replace(/\{([^{}]*)\}/g, (hole: string, inner: string, at: number) => {
		const m = /^\s*([^\s:]+)\s*(?::\s*(\S*)\s*)?$/.exec(inner);
		if (m == null || !NAME_ONLY.test(m[1])) throw new NotebookEvalError('figureHole', hole);
		const q = scope.get(m[1]);
		if (q == null) throw new CalcError('unknownName', m[1]);
		const unit = m[2] ?? '';
		const info = unit === '' ? { unit: { scale: 1, dim: NO_DIM, offset: null, hasForce: false }, angle: false, hz: false, tempOffset: false } : readCalcUnit(unit);
		const s = figureNumber(calcValueIn(q, info));
		if (s == null) throw new NotebookEvalError('figureRange', m[1]);
		if (info.tempOffset) tempOffset = true;
		return fitHole(s, hole, holePlace(masked, at, at + hole.length));
	});
	const nodes = mfm.parse(filled);
	const fn = nodes.length === 1 ? nodes[0] : null;
	if (fn == null || fn.type !== 'fn') throw new NotebookEvalError('figureShape');
	if (!FIGURE_NAMES.has(fn.props.name)) throw new NotebookEvalError('figureUnknown', fn.props.name);
	const plain = (list: readonly mfm.MfmNode[]): boolean => list.every(node => FIGURE_NODES.has(node.type) && (node.children == null || plain(node.children)));
	if (!plain(fn.children)) throw new NotebookEvalError('figureNested');
	return { source: filled, tempOffset };
}

//#endregion
