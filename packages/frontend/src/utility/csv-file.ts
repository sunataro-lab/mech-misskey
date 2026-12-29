/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の .csv を読む（Mech-Misskey で追加。mech.16）。本文に書く $[csv] は fn-plot.ts。
// 引用符は RFC 4180。区切りは , タブ ; を見分け、文字コードは UTF-8 と Shift_JIS

import { niceTicks } from '@/utility/control-plot.js';
import type { Tick } from '@/utility/control-plot.js';
import { PreviewTimeoutError } from '@/utility/preview-slicer.js';
import type { FileSlicer } from '@/utility/preview-slicer.js';

export { isCsvFile } from '@/utility/preview-kind.js';

/** 読む行の上限（見出しを含む） */
export const CSV_FILE_MAX_ROWS = 50000;
export const CSV_FILE_MAX_COLUMNS = 64;
/** 1 セルの文字の上限。超えた分は切る */
export const CSV_FILE_MAX_CELL = 1000;
/** 表に出す行の数（見出しを除く） */
export const CSV_FILE_TABLE_ROWS = 200;
/** 表に出す 1 セルの文字の上限。長い字がたくさん並ぶと、描くのが遅くなる */
export const CSV_FILE_SHOWN_CELL = 200;
/** グラフの 1 本の点の上限。超えたら間引く */
export const CSV_FILE_MAX_POINTS = 1000;
export const CSV_FILE_MAX_SERIES = 4;
/** 数として扱う大きさの上限（グラフの範囲の計算があふれないように） */
const NUMBER_ABS_MAX = 1e100;

export type CsvDelimiter = ',' | '\t' | ';';

/** 数の中の記号の読み方。group は 1,234.5 の形（, が 3 桁の区切り）、decimal は 1.234,5 の形（, が小数点） */
export type CsvNumberStyle = 'group' | 'decimal';

export class CsvBinaryError extends Error {
	constructor() {
		super('not a text file');
	}
}

/** 文字に直す。BOM があるか UTF-8 として読めれば UTF-8、読めなければ Shift_JIS。どちらでもなければ、読めない字の少ない方 */
export function decodeCsv(data: ArrayBuffer): { text: string; encoding: 'utf-8' | 'shift_jis' } {
	// NUL はどちらの文字コードの表にも出ない（表計算のファイルや UTF-16 を見分ける）
	if (new Uint8Array(data).includes(0)) throw new CsvBinaryError();
	try {
		return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), encoding: 'utf-8' };
	} catch { /* UTF-8 ではない */ }
	try {
		return { text: new TextDecoder('shift_jis', { fatal: true }).decode(data), encoding: 'shift_jis' };
	} catch { /* Shift_JIS でもない */ }
	const utf8 = new TextDecoder('utf-8').decode(data);
	const sjis = new TextDecoder('shift_jis').decode(data);
	const bad = (s: string) => s.split('\ufffd').length;
	return bad(utf8) <= bad(sjis) ? { text: utf8, encoding: 'utf-8' } : { text: sjis, encoding: 'shift_jis' };
}

/**
 * RFC 4180 の表を 1 行ずつ読む。行の終わりは CRLF・LF・CR。引用符の中では区切りと改行も文字で、"" は " になる。
 * 仕様に無い書き方は、断らずに文字として残す（引用符で始まらないセルの中の "、閉じた後ろの文字）
 */
export class CsvReader {
	private at = 0;
	/** いま読んでいるセルが上限に達した（後ろは捨てる） */
	private full = false;
	/** 列の上限を超えて捨てたセルがある */
	public columnsCut = false;
	/** 長すぎて切ったセルがある */
	public cellsCut = false;
	/** 引用符が閉じないまま終わった */
	public unclosed = false;

	constructor(private readonly text: string, private readonly delimiter: CsvDelimiter) {}

	/** 読んだ文字の割合（0〜1） */
	get ratio(): number {
		return this.text.length === 0 ? 1 : this.at / this.text.length;
	}

	/** 次の行。終わりなら null。何も書いていない行はとばす */
	next(): string[] | null {
		const { text, delimiter } = this;
		const n = text.length;
		while (this.at < n && (text[this.at] === '\n' || text[this.at] === '\r')) this.at++;
		if (this.at >= n) return null;
		const row: string[] = [];
		for (;;) {
			let cell = '';
			this.full = false;
			if (text[this.at] === '"') {
				let from = ++this.at;
				for (;;) {
					const q = text.indexOf('"', from);
					if (q < 0) {
						cell = this.append(cell, this.at, n);
						this.at = n;
						this.unclosed = true;
						break;
					}
					if (text[q + 1] === '"') {
						// 2 つ続きの 1 つ目までを写し、2 つ目をとばす
						cell = this.append(cell, this.at, q + 1);
						this.at = from = q + 2;
						continue;
					}
					cell = this.append(cell, this.at, q);
					this.at = q + 1;
					break;
				}
			}
			// 引用符の外（閉じた後ろも）を、区切りか行の終わりまで
			const start = this.at;
			while (this.at < n) {
				const c = text[this.at];
				if (c === delimiter || c === '\n' || c === '\r') break;
				this.at++;
			}
			cell = this.append(cell, start, this.at);
			if (row.length < CSV_FILE_MAX_COLUMNS) row.push(cell);
			else this.columnsCut = true;
			if (text[this.at] === delimiter && this.at < n) {
				this.at++;
				continue;
			}
			if (text[this.at] === '\r' && text[this.at + 1] === '\n') this.at++;
			this.at++;
			return row;
		}
	}

	private append(cell: string, from: number, to: number): string {
		if (from >= to || this.full) return cell;
		const room = CSV_FILE_MAX_CELL - cell.length;
		if (to - from <= room) return cell + this.text.slice(from, to);
		this.full = true;
		this.cellsCut = true;
		const out = cell + this.text.slice(from, from + room);
		// サロゲートの組の間では切らない
		const last = out.charCodeAt(out.length - 1);
		return last >= 0xd800 && last <= 0xdbff ? out.slice(0, -1) : out;
	}
}

/** 区切りを見分けるために読む行と文字の数 */
const SNIFF_ROWS = 20;
const SNIFF_CHARS = 64 * 1024;

/**
 * 先頭の何行かを 3 通りで読み、列の数がそろう行の割合がいちばん高い区切りを選ぶ。
 * 同じなら数として読めるセルの割合が高い方（0,5;1,5 は , でも列がそろうが、5;1 は数にならない）、それも同じならタブ・;・, の順
 */
export function sniffDelimiter(text: string): CsvDelimiter {
	const head = text.slice(0, SNIFF_CHARS);
	let best: CsvDelimiter = ',';
	let bestEven = 0;
	let bestNumeric = 0;
	for (const delimiter of ['\t', ';', ','] as const) {
		const reader = new CsvReader(head, delimiter);
		const widths = new Map<number, number>();
		let rows = 0;
		let cells = 0;
		let numbers = 0;
		for (; rows < SNIFF_ROWS; rows++) {
			const row = reader.next();
			if (row == null) break;
			widths.set(row.length, (widths.get(row.length) ?? 0) + 1);
			for (const cell of row) {
				if (cell.trim() === '') continue;
				cells++;
				if (Number.isFinite(csvNumber(cell, 'group')) || Number.isFinite(csvNumber(cell, 'decimal'))) numbers++;
			}
		}
		let even = 0;
		for (const [width, count] of widths) {
			if (width > 1) even = Math.max(even, count / rows);
		}
		if (even === 0) continue;
		const numeric = cells === 0 ? 0 : numbers / cells;
		if (even > bestEven || (even === bestEven && numeric > bestNumeric)) {
			best = delimiter;
			bestEven = even;
			bestNumeric = numeric;
		}
	}
	return best;
}

/** 全角の数字と記号（＋，－．など）とマイナス記号を半角にする */
function halfWidth(s: string): string {
	return /[\uff0b-\uff19\uff25\uff45\u2212]/.test(s)
		? s.replace(/[\uff0b-\uff19\uff25\uff45]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replaceAll('\u2212', '-')
		: s;
}

/** 192.168.100.200 の形か（000 の組があるものは、1.250.000.000 のような数とみる） */
function isIpAddress(s: string): boolean {
	const groups = s.split('.');
	return groups.length === 4 && groups.every(g => /^\d+$/.test(g) && Number(g) <= 255 && g !== '000');
}

/** セルを数として読む。数でなければ NaN */
export function csvNumber(cell: string, style: CsvNumberStyle): number {
	let s = cell.trim();
	if (s === '' || s.length > 40) return Number.NaN;
	s = halfWidth(s);
	if (style === 'decimal') {
		if (/^[+-]?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d*)?$/.test(s) && !isIpAddress(s)) s = s.replaceAll('.', '').replace(',', '.');
		else if (/^[+-]?\d*,\d+(?:e[+-]?\d+)?$/i.test(s)) s = s.replace(',', '.');
	} else if (/^[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d*)?$/.test(s)) {
		s = s.replaceAll(',', '');
	}
	if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) return Number.NaN;
	const v = Number(s);
	return Math.abs(v) <= NUMBER_ABS_MAX ? v : Number.NaN;
}

/** 列ごとの、数の中の , と . の読み方を決める手がかり */
type StyleHints = {
	/** decimal でしか読めないセルの数（1,5 や 0,125、1.234,5、1.234.567） */
	decimal: number;
	/** そのうち、数の組（1,2 など）には見えないものの数（0,125 や 1.234,5、2,2994） */
	strong: number;
	/** group でしか読めないセルの数（1,234,567 や 1,234.5、0.5） */
	group: number;
	/** 数として読めて、, のあるセルがある（1,234 のように、どちらでも読めるものも） */
	comma: boolean;
	/** そのうち、1.234.567 のように , の無いものの数。部品番号や版の番号のこともあるので、, のある列の決め手にはしない */
	dots: number;
	/** そのうち、1.234.567 や 12.345.678 のように、先頭が 3 桁でないものがある（番号ではなく数らしい） */
	uneven: boolean;
	/** 1.234,50 や 0,07 のように、それだけで , が小数点と分かるセルの数 */
	sure: number;
	/** , を小数点とみなくても読めるセル（999 や 676.463）がある */
	plain: boolean;
	/** 数のセルが、どれも 0,25 や 25,50 のような範囲に見えるあいだの、範囲の始まりと終わり。見えないものが出たら null */
	ranges: Map<number, number> | null;
};

/** 範囲の列とみるために覚えておく、違う範囲の数の上限 */
const MAX_RANGES = 1000;

function noteRange(cell: string, hints: StyleHints): void {
	if (hints.ranges == null) return;
	const m = /^(0|[1-9]\d{0,8}),([1-9]\d{0,8})$/.exec(halfWidth(cell.trim()));
	const [from, to] = m == null ? [0, 0] : [Number(m[1]), Number(m[2])];
	if (from >= to || (hints.ranges.get(from) ?? to) !== to || hints.ranges.size >= MAX_RANGES) hints.ranges = null;
	else hints.ranges.set(from, to);
}

/** 範囲の列とみるのに要る、違う範囲の数と、範囲の幅（0,9・10,19 か 0,10・10,20） */
const MIN_RANGES = 3;
const MIN_RANGE_WIDTH = 9;

/**
 * 0,25・25,50・50,75（0,24・25,49 も）のような範囲の列か。0 から始まって同じ幅で続くものだけにする。
 * 取り違えると隣の列が 1000 倍か 1000 分の 1 になるので、1,5・5,8 や 0,1・1,2・2,3 のような小数でもありうる列は、範囲とみない
 */
function isRangeColumn({ ranges }: StyleHints): boolean {
	if (ranges == null || ranges.size < MIN_RANGES) return false;
	const list = [...ranges].sort((a, b) => a[0] - b[0]);
	const width = list[0][1] - list[0][0];
	return list[0][0] === 0 && width >= MIN_RANGE_WIDTH && list.every(([from, to], i) =>
		to - from === width && (i === 0 || from === list[i - 1][1] || from === list[i - 1][1] + 1));
}

/** セルを 2 通りに読んだ値を返し、読み方の手がかりを数える */
function readCell(cell: string, hints: StyleHints): { group: number; decimal: number } {
	const group = csvNumber(cell, 'group');
	if (Number.isFinite(group)) hints.plain = true;
	if (!/[,.\uff0c\uff0e]/.test(cell)) {
		if (Number.isFinite(group)) hints.ranges = null;
		return { group, decimal: group };
	}
	const decimal = csvNumber(cell, 'decimal');
	if (Number.isFinite(group) || Number.isFinite(decimal)) noteRange(cell, hints);
	const comma = /[,\uff0c]/.test(cell);
	if (comma && (Number.isFinite(group) || Number.isFinite(decimal))) hints.comma = true;
	if (Number.isFinite(group)) {
		if (!Number.isFinite(decimal) || decimal === group) hints.group++;
	} else if (Number.isFinite(decimal)) {
		hints.decimal++;
		if (!comma) {
			hints.dots++;
			if (/^\s*[+\-\uff0b\uff0d\u2212]?[0-9\uff10-\uff19]{1,2}[.\uff0e]/.test(cell)) hints.uneven = true;
		} else if (/[.\uff0e]|^\s*[+\-\uff0b\uff0d\u2212]?[0\uff10][,\uff0c][0-9\uff10-\uff19]{2}/.test(cell)) {
			hints.strong++;
			hints.sure++;
		} else if (/^\s*[+\-\uff0b\uff0d\u2212]?[0\uff10][,\uff0c]|[,\uff0c][0-9\uff10-\uff19]{4}/.test(cell)) {
			hints.strong++;
		}
	}
	return { group, decimal };
}

/**
 * 999 と 1,234 のように、桁の区切りの無い整数と 3 桁の組の混じった列か。小数とみると大きさが離れ、3 桁の区切りとみるとそろう。
 * 1000 以上の整数に区切りが無ければ違う。−999 は欠測の印とみて数えない
 */
function looksGrouped(group: Float64Array, decimal: Float64Array): boolean {
	const lo = [Infinity, Infinity];
	const hi = [0, 0];
	for (let i = 0; i < group.length; i++) {
		if (!(group[i] !== 0) || !Number.isFinite(group[i]) || group[i] === -999) continue;
		if (group[i] === decimal[i] && Math.abs(group[i]) >= 1000) return false;
		for (const [k, v] of [group[i], decimal[i]].entries()) {
			lo[k] = Math.min(lo[k], Math.abs(v));
			hi[k] = Math.max(hi[k], Math.abs(v));
		}
	}
	return (hi[0] / lo[0]) * 10 < hi[1] / lo[1];
}

/**
 * 列ごとに読み方を決める。その列の中に決め手が無ければ（1,234 だけの列など）、表の全体の決め手に合わせ、
 * それも無ければ区切りで決める（; の表では , を小数点とみる）。範囲の列（0,25 と 25,50）は、ほかの列の決め手にしない。
 * , 区切りの表では、数の組（"1,2"）の列があることも多いので、ほかの列の決め手は、組に見えないものだけを使う。
 * 1.234 だけの列（, が無い）を桁の区切りと読むのは、ほかの列に 1.234,50 や 0,07 があるとき（; とタブの区切りでは、1,5 や 1.234.567 でもよい）。
 * text は、数として読まない列
 */
function decideStyles(hints: StyleHints[], delimiter: CsvDelimiter, groups: Float64Array[], decimals: (Float64Array | null)[]): (CsvNumberStyle | 'text')[] {
	const clues = hints.filter(h => !isRangeColumn(h));
	const decimal = clues.reduce((n, h) => n + (delimiter === ',' ? h.strong : h.decimal - h.dots), 0);
	const dots = clues.reduce((n, h) => n + h.dots, 0);
	const sure = clues.reduce((n, h) => n + h.sure, 0);
	const group = clues.reduce((n, h) => n + h.group, 0);
	const styles = hints.map((h, j): CsvNumberStyle | 'text' => {
		// , 区切りの表の 100.200.300 だけの列は、部品などの番号とみる。676.463 や 12.345.678 も混じっていれば数
		if (delimiter === ',' && h.dots > 0 && !h.uneven && !h.comma && !h.plain && sure === 0) return 'text';
		if (h.decimal > 0 || h.group > 0) return h.decimal > h.group ? 'decimal' : 'group';
		if (delimiter === ',' && !h.comma) return sure > group ? 'decimal' : 'group';
		// , の無い列どうしなら、1.234.567 も決め手にする
		if (!h.comma) return decimal + dots > group ? 'decimal' : 'group';
		if (decimal !== group) return decimal > group ? 'decimal' : 'group';
		// 3.677.472 と 676.463 の混じった列があれば、. が桁の区切りの表
		if (hints.some(k => k.dots > 0 && k.plain && !k.comma)) return 'decimal';
		if (delimiter !== ';') return 'group';
		const other = decimals[j];
		return other != null && looksGrouped(groups[j], other) ? 'group' : 'decimal';
	});
	// 1 つの表で , と . の両方を桁の区切りにはしない。, を桁の区切りと読むなら、1.234.567 のある列は数にしない
	const grouped = hints.some((h, j) => h.comma && styles[j] === 'group');
	return grouped ? styles.map((style, j) => style !== 'decimal' || hints[j].comma ? style : hints[j].dots > 0 ? 'text' : 'group') : styles;
}

export type CsvTable = {
	delimiter: CsvDelimiter;
	/** 先頭の行の文字（見出しも含めて CSV_FILE_TABLE_ROWS + 1 行まで） */
	head: string[][];
	/** 読んだ行の数（見出しも含む） */
	rows: number;
	/** いちばん長い行の列の数 */
	columns: number;
	/** 列ごとの値（1 行目も含む。数でなければ NaN） */
	values: Float64Array[];
	/** 数の中に , のある列と、. を桁の区切りとして読んだ列を、どう読んだか（ほかの列は null） */
	commas: (CsvNumberStyle | null)[];
	/** 1 行目が見出しに見えるか */
	header: boolean;
	/** 行の上限で止めた */
	rowsCut: boolean;
	columnsCut: boolean;
	cellsCut: boolean;
	unclosed: boolean;
	/** 時間の上限で止めた */
	timedOut: boolean;
};

export async function readCsv(text: string, slicer: FileSlicer): Promise<CsvTable> {
	const delimiter = sniffDelimiter(text);
	const reader = new CsvReader(text, delimiter);
	const head: string[][] = [];
	const values: Float64Array[] = [];
	/** decimal で読んだ値。group と違うセルが出てくるまでは作らない */
	const decimals: (Float64Array | null)[] = [];
	const hints: StyleHints[] = [];
	const grow = (old: Float64Array) => {
		const grown = new Float64Array(capacity).fill(Number.NaN);
		grown.set(old);
		return grown;
	};
	let rows = 0;
	let rowsCut = false;
	let timedOut = false;
	let capacity = 256;
	for (;;) {
		const row = reader.next();
		if (row == null) break;
		if (rows >= CSV_FILE_MAX_ROWS) {
			rowsCut = true;
			break;
		}
		if (rows >= capacity) {
			capacity *= 2;
			for (let j = 0; j < values.length; j++) {
				values[j] = grow(values[j]);
				const old = decimals[j];
				if (old != null) decimals[j] = grow(old);
			}
		}
		while (values.length < row.length) {
			values.push(new Float64Array(capacity).fill(Number.NaN));
			decimals.push(null);
			hints.push({ decimal: 0, strong: 0, group: 0, comma: false, dots: 0, uneven: false, sure: 0, plain: false, ranges: new Map() });
		}
		for (let j = 0; j < row.length; j++) {
			const { group, decimal } = readCell(row[j], hints[j]);
			if (decimals[j] == null && !Object.is(group, decimal)) decimals[j] = values[j].slice();
			values[j][rows] = group;
			const other = decimals[j];
			if (other != null) other[rows] = decimal;
		}
		if (head.length <= CSV_FILE_TABLE_ROWS) head.push(row);
		rows++;
		if (rows % 64 === 0 && slicer.due()) {
			try {
				await slicer.pause(reader.ratio);
			} catch (err) {
				// 時間切れなら、そこまでを見せる
				if (!(err instanceof PreviewTimeoutError)) throw err;
				timedOut = true;
				break;
			}
		}
	}
	const styles = decideStyles(hints, delimiter, values, decimals);
	const trimmed = values.map((v, j) => (styles[j] === 'text' ? v.fill(Number.NaN) : styles[j] === 'decimal' ? decimals[j] ?? v : v).subarray(0, rows));
	return {
		delimiter, head, rows,
		columns: values.length,
		values: trimmed,
		commas: hints.map((h, j) => {
			const style = styles[j];
			return style !== 'text' && (h.comma || (style === 'decimal' && decimals[j] != null)) ? style : null;
		}),
		header: looksLikeHeader(head, trimmed),
		rowsCut, timedOut,
		columnsCut: reader.columnsCut,
		cellsCut: reader.cellsCut,
		unclosed: reader.unclosed,
	};
}

/** 1 行目が見出しか。下の行が数の列で 1 行目だけが文字なら見出し。数が 1 つも無い表でも、1 行目が埋まっていれば見出しとみる */
function looksLikeHeader(head: string[][], values: Float64Array[]): boolean {
	if (head.length < 2) return false;
	const first = head[0];
	let numeric = false;
	for (let j = 0; j < values.length; j++) {
		if (values[j].some(Number.isFinite)) numeric = true;
		if ((first[j] ?? '').trim() === '' || Number.isFinite(values[j][0])) continue;
		if (values[j].some(Number.isFinite)) return true;
	}
	return !numeric && first.length === values.length && first.every(c => c.trim() !== '');
}

/** グラフに使える列（見出しを除いて、数のセルが 1 つでもある列） */
export function numericColumns(table: CsvTable, header: boolean): number[] {
	const from = header ? 1 : 0;
	const out: number[] = [];
	for (let j = 0; j < table.columns; j++) {
		if (table.values[j].subarray(from).some(Number.isFinite)) out.push(j);
	}
	return out;
}

/** はじめに描く列。1 つ目の数の列が増えていく値なら横軸にし、縦は次の列。横軸の null は行の番号 */
export function suggestColumns(table: CsvTable, header: boolean): { x: number | null; y: number[] } {
	const list = numericColumns(table, header);
	if (list.length === 0) return { x: null, y: [] };
	const first = table.values[list[0]].subarray(header ? 1 : 0).filter(Number.isFinite);
	const rising = first.length > 1 && first[first.length - 1] > first[0] && first.every((v, i) => i === 0 || v >= first[i - 1]);
	return list.length > 1 && rising ? { x: list[0], y: [list[1]] } : { x: null, y: [list[0]] };
}

/**
 * 点を max 個までに間引く。両端を残し、間を等しい数の区間に分けて、区間ごとの最小と最大を元の順で残す（山と谷が消えない）
 */
export function decimate(points: [number, number][], max = CSV_FILE_MAX_POINTS): [number, number][] {
	if (points.length <= max) return points;
	const buckets = Math.floor((max - 2) / 2);
	const inner = points.length - 2;
	const out: [number, number][] = [points[0]];
	for (let b = 0; b < buckets; b++) {
		const from = 1 + Math.floor(b * inner / buckets);
		const to = 1 + Math.floor((b + 1) * inner / buckets);
		let lo = from;
		let hi = from;
		for (let i = from + 1; i < to; i++) {
			if (points[i][1] < points[lo][1]) lo = i;
			if (points[i][1] > points[hi][1]) hi = i;
		}
		out.push(points[Math.min(lo, hi)]);
		if (lo !== hi) out.push(points[Math.max(lo, hi)]);
	}
	out.push(points[points.length - 1]);
	return out;
}

export type CsvAxis = {
	range: [number, number];
	ticks: Tick[];
	/** 目盛りの字を短くするために引いた値（引いていなければ 0） */
	offset: number;
};

/**
 * 値の範囲から軸を作る。時刻（秒の積算など）のように、値が大きくて幅の狭い列では、
 * どの目盛りも同じ字になるので、きりのよい値を引いて表す
 */
export function csvAxis(lo: number, hi: number, pad: number, count: number): CsvAxis {
	const big = Math.max(Math.abs(lo), Math.abs(hi));
	let range: [number, number];
	if (!(hi - lo > big * 1e-12)) {
		const w = big > 0 ? big * 0.1 : 1;
		range = [lo - w, hi + w];
	} else {
		range = [lo - (hi - lo) * pad, hi + (hi - lo) * pad];
	}
	const span = range[1] - range[0];
	// tickLabel の字（指数で書くときは有効数字 3 桁）で目盛りを見分けられないか、字が長くなりすぎるときに引く
	let offset = 0;
	if (big > span * (big >= 1e5 || big < 1e-3 ? 5 : 100)) {
		const unit = 10 ** Math.ceil(Math.log10(span));
		offset = Math.floor(range[0] / unit) * unit;
	}
	const ticks = niceTicks(range[0] - offset, range[1] - offset, count).map(t => ({ v: t.v + offset, label: tickLabel(t.v, span) }));
	return { range, ticks, offset };
}

/** 目盛りの字。大きい値と小さい値は、幅に合わせて桁を足した指数で書く */
function tickLabel(v: number, span: number): string {
	if (v === 0) return '0';
	const abs = Math.abs(v);
	if (abs >= 1e5 || abs < 1e-3) return Number(v.toPrecision(3)).toExponential();
	const decimals = Math.min(6, Math.max(0, 2 - Math.floor(Math.log10(span))));
	return Number(v.toFixed(decimals)).toString();
}

export type CsvPlotView = {
	series: [number, number][][];
	x: CsvAxis;
	y: CsvAxis;
	/** 間引いた */
	decimated: boolean;
	/** 数でないのでとばした点の数 */
	missing: number;
};

/** 選んだ列をグラフの点にする。xColumn が null なら横は行の番号（1 から）。描ける点が無ければ null */
export function csvPlot(table: CsvTable, header: boolean, xColumn: number | null, yColumns: number[]): CsvPlotView | null {
	const from = header ? 1 : 0;
	let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
	let decimated = false;
	let missing = 0;
	const series = yColumns.slice(0, CSV_FILE_MAX_SERIES).map((j) => {
		const points: [number, number][] = [];
		for (let i = from; i < table.rows; i++) {
			const x = xColumn == null ? i - from + 1 : table.values[xColumn][i];
			const y = table.values[j][i];
			if (!Number.isFinite(x) || !Number.isFinite(y)) {
				missing++;
				continue;
			}
			points.push([x, y]);
			if (x < x0) x0 = x;
			if (x > x1) x1 = x;
			if (y < y0) y0 = y;
			if (y > y1) y1 = y;
		}
		const out = decimate(points);
		if (out !== points) decimated = true;
		return out;
	});
	if (!(x1 >= x0)) return null;
	return { series, x: csvAxis(x0, x1, 0.02, 5), y: csvAxis(y0, y1, 0.08, 6), decimated, missing };
}

/** 表に出す字。長ければ切って … を付ける */
export function shownCell(cell: string): string {
	if (cell.length <= CSV_FILE_SHOWN_CELL) return cell;
	// サロゲートの組の間では切らない
	return `${cell.slice(0, CSV_FILE_SHOWN_CELL).replace(/[\ud800-\udbff]$/, '')}…`;
}
