/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブック（*.mechnote.json）の形と読み取り（Mech-Misskey で追加。2026.12.0-mech.9）。
// ノートの添付の一覧からも読むので、計算の部品（notebook-eval.ts）は持ち込まない

import { countNotebookMath } from '@/utility/notebook-mfm.js';

export const NOTEBOOK_FILE_SUFFIX = '.mechnote.json';
/** sessionStorage で編集ページに渡すときの鍵（添付の帯から開くとき） */
export const NOTEBOOK_HANDOFF_KEY = 'mechNotebookHandoff';
/** この版が読める version の最大。これより大きければ、新しい版で作られたファイル */
export const NOTEBOOK_VERSION_MAX = 1;

/** 上限（端末が固まらないように）。ファイルを読むときと編集するときで同じ値を使う */
export const NOTEBOOK_LIMITS = {
	/** ファイルの大きさ [byte] */
	fileBytes: 64 * 1024,
	cells: 60,
	/** 題名（文字） */
	title: 100,
	/** 文章のセル 1 つ（文字） */
	textLength: 2000,
	/** 数式（全体） */
	math: 64,
	/** 計算の行（全体。空の行は数えない） */
	calcLines: 200,
	/** 計算とグラフの 1 行（文字） */
	lineLength: 300,
	plots: 8,
	/** グラフ 1 つの式 */
	plotExprs: 4,
	/** 式 1 つの点 */
	plotPoints: 400,
	figures: 8,
	/** 図のセル 1 つ（文字） */
	figureLength: 400,
	/** グラフの軸の欄（文字） */
	axisField: 100,
} as const;

export type NotebookPlotX = {
	/** 横軸の変数の名前 */
	name: string;
	/** 軸の単位（空なら自動） */
	unit: string;
	/** 範囲（式。上のセルの値を使える） */
	from: string;
	to: string;
};

/** 縦軸。範囲は空なら自動 */
export type NotebookPlotY = { unit: string; from: string; to: string };

export type NotebookCell =
	/** 文章（MFM の一部） */
	| { kind: 'text'; text: string }
	/** 計算（1 行に 1 つの式） */
	| { kind: 'calc'; text: string }
	/** グラフ（1 行に 1 つの式） */
	| { kind: 'plot'; text: string; x: NotebookPlotX; y: NotebookPlotY }
	/** 図（独自の MFM 1 つ。{名前:単位} に値が入る） */
	| { kind: 'figure'; text: string };

export type NotebookCellKind = NotebookCell['kind'];
export const NOTEBOOK_CELL_KINDS = ['text', 'calc', 'plot', 'figure'] as const satisfies readonly NotebookCellKind[];

export type Notebook = {
	type: 'mech-notebook';
	version: 1;
	title: string;
	cells: readonly NotebookCell[];
};

/** 上限を超えた所。n は今の数、max は上限、cell は何番目のセルか（0 から。全体のことなら null） */
export type NotebookProblem = {
	code: 'bytes' | 'title' | 'cells' | 'textLength' | 'math' | 'calcLines' | 'lineLength' | 'plots' | 'plotExprs' | 'figures' | 'figureLength' | 'axisField';
	n: number;
	max: number;
	cell: number | null;
};

export type NotebookReadResult =
	| { ok: true; book: Notebook }
	/** newer は新しい版で作られたファイル、limit は上限を超えたもの、broken はそのほかの読めないもの */
	| { ok: false; reason: 'broken' | 'newer' }
	| { ok: false; reason: 'limit'; problem: NotebookProblem };

/** 添付が工学ノートブックか（名前の末尾で決める。種類は JSON・テキスト・不明のどれか） */
export function isNotebookFile(file: { type: string; name: string }): boolean {
	const type = file.type.toLowerCase();
	if (type !== 'application/json' && type !== 'text/plain' && type !== 'application/octet-stream' && type !== '') return false;
	return file.name.toLowerCase().endsWith(NOTEBOOK_FILE_SUFFIX);
}

/** 空でない行の数 */
export function countLines(text: string): number {
	let n = 0;
	for (const line of text.split('\n')) if (line.trim() !== '') n++;
	return n;
}

/** UTF-8 での大きさ [byte] */
export function utf8Bytes(text: string): number {
	return new TextEncoder().encode(text).length;
}

/** 保存する文字列にする（知らない項目は入れない） */
export function serializeNotebook(book: Notebook): string {
	return JSON.stringify(copyBook(book));
}

// セルは書き換えずに作り直すので、数えた数式の数はセルごとに覚えておける
const mathCounts = new WeakMap<NotebookCell, number>();

function mathIn(cell: NotebookCell): number {
	if (cell.kind !== 'text') return 0;
	let n = mathCounts.get(cell);
	if (n == null) {
		n = countNotebookMath(cell.text);
		mathCounts.set(cell, n);
	}
	return n;
}

/** 上限を超えた所を探す。無ければ null。bytes は保存する文字列の大きさ（省けば数える） */
export function notebookProblem(book: Notebook, bytes = utf8Bytes(serializeNotebook(book))): NotebookProblem | null {
	const L = NOTEBOOK_LIMITS;
	const over = (code: NotebookProblem['code'], n: number, max: number, cell: number | null = null) => n > max ? { code, n, max, cell } : null;
	const sums = { calcLines: 0, plots: 0, figures: 0, math: 0 };
	let found = over('bytes', bytes, L.fileBytes) ?? over('cells', book.cells.length, L.cells) ?? over('title', book.title.length, L.title);
	if (found != null) return found;
	for (const [i, cell] of book.cells.entries()) {
		switch (cell.kind) {
			case 'text':
				found = over('textLength', cell.text.length, L.textLength, i);
				if (found == null) found = over('math', sums.math += mathIn(cell), L.math);
				break;
			case 'calc':
				found = over('calcLines', sums.calcLines += countLines(cell.text), L.calcLines) ?? over('lineLength', longestLine(cell.text), L.lineLength, i);
				break;
			case 'plot':
				found = over('plots', ++sums.plots, L.plots)
					?? over('plotExprs', countLines(cell.text), L.plotExprs, i)
					?? over('lineLength', longestLine(cell.text), L.lineLength, i)
					?? over('axisField', Math.max(...[cell.x.name, cell.x.unit, cell.x.from, cell.x.to, cell.y.unit, cell.y.from, cell.y.to].map(s => s.length)), L.axisField, i);
				break;
			case 'figure':
				found = over('figures', ++sums.figures, L.figures) ?? over('figureLength', cell.text.length, L.figureLength, i);
				break;
		}
		if (found != null) return found;
	}
	return null;
}

function longestLine(text: string): number {
	return text.split('\n').reduce((n, line) => Math.max(n, line.length), 0);
}

function copyCell(cell: NotebookCell): NotebookCell {
	if (cell.kind !== 'plot') return { kind: cell.kind, text: cell.text };
	return {
		kind: 'plot',
		text: cell.text,
		x: { name: cell.x.name, unit: cell.x.unit, from: cell.x.from, to: cell.x.to },
		y: { unit: cell.y.unit, from: cell.y.from, to: cell.y.to },
	};
}

function copyBook(book: Notebook): Notebook {
	return { type: 'mech-notebook', version: 1, title: book.title, cells: book.cells.map(copyCell) };
}

type Json = Record<string, unknown>;

function asObject(v: unknown): Json | null {
	return typeof v === 'object' && v != null && !Array.isArray(v) ? v as Json : null;
}

/** 自分の持つ文字列の項目だけを読む（無い・文字列でないなら null） */
function str(o: Json, key: string): string | null {
	const v = Object.hasOwn(o, key) ? o[key] : null;
	return typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : null;
}

function readCell(v: unknown): NotebookCell | null {
	const o = asObject(v);
	if (o == null) return null;
	const kind = str(o, 'kind');
	const text = str(o, 'text');
	if (text == null) return null;
	if (kind === 'text' || kind === 'calc' || kind === 'figure') return { kind, text };
	if (kind !== 'plot') return null;
	const x = asObject(Object.hasOwn(o, 'x') ? o.x : null);
	const y = asObject(Object.hasOwn(o, 'y') ? o.y : null);
	if (x == null || y == null) return null;
	const [name, xUnit, xFrom, xTo] = [str(x, 'name'), str(x, 'unit'), str(x, 'from'), str(x, 'to')];
	const [yUnit, yFrom, yTo] = [str(y, 'unit'), str(y, 'from'), str(y, 'to')];
	if (name == null || xUnit == null || xFrom == null || xTo == null || yUnit == null || yFrom == null || yTo == null) return null;
	return { kind, text, x: { name, unit: xUnit, from: xFrom, to: xTo }, y: { unit: yUnit, from: yFrom, to: yTo } };
}

/**
 * ファイルの文字列を読む。大きさ → JSON → 型 → 版 → 数の順に確かめ、新しいオブジェクトに写す。
 * 1 つでも読めない所があれば、途中までは開かない
 */
export function parseNotebook(text: string): NotebookReadResult {
	const L = NOTEBOOK_LIMITS;
	// 1 文字は 1 バイト以上なので、長すぎるものはバイトに直す前に断る
	const bytes = text.length > L.fileBytes ? text.length : utf8Bytes(text);
	if (bytes > L.fileBytes) return { ok: false, reason: 'limit', problem: { code: 'bytes', n: bytes, max: L.fileBytes, cell: null } };
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		return { ok: false, reason: 'broken' };
	}
	const o = asObject(json);
	if (o == null || str(o, 'type') !== 'mech-notebook') return { ok: false, reason: 'broken' };
	const version = Object.hasOwn(o, 'version') ? o.version : null;
	if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return { ok: false, reason: 'broken' };
	if (version > NOTEBOOK_VERSION_MAX) return { ok: false, reason: 'newer' };
	const title = str(o, 'title');
	const list = Object.hasOwn(o, 'cells') ? o.cells : null;
	if (title == null || !Array.isArray(list)) return { ok: false, reason: 'broken' };
	if (list.length > L.cells) return { ok: false, reason: 'limit', problem: { code: 'cells', n: list.length, max: L.cells, cell: null } };
	const cells: NotebookCell[] = [];
	for (const v of list) {
		const cell = readCell(v);
		if (cell == null) return { ok: false, reason: 'broken' };
		cells.push(cell);
	}
	const book: Notebook = { type: 'mech-notebook', version: 1, title: title.replace(/\n/g, ' '), cells };
	const problem = notebookProblem(book, bytes);
	if (problem != null) return { ok: false, reason: 'limit', problem };
	return { ok: true, book };
}

export function emptyNotebook(): Notebook {
	return { type: 'mech-notebook', version: 1, title: '', cells: [] };
}

/** 何も書いていないか（置き換える前に聞かなくてよいか） */
export function isBlankNotebook(book: Notebook): boolean {
	return book.title.trim() === '' && book.cells.every(c => c.text.trim() === '');
}

/** 保存するファイルの名前。題名から、名前に使えない文字を除く */
export function notebookFileName(title: string): string {
	const base = title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
	const short = Array.from(base).slice(0, 40).join('').replace(/^[.\s]+/, '').trim();
	return `${short === '' ? 'notebook' : short}${NOTEBOOK_FILE_SUFFIX}`;
}
