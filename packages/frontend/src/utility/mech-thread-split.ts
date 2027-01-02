/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 続けて投稿の分け方（Mech-Misskey で追加）。
// 「---」だけの行 → 段落 → 行 → 文の終わり → 読点や空白 → 文字の順に切れ目を探す。
// 数式・MFM・コード・URL・メンション・絵文字など、構文木で文字でないものの途中では切らない

import * as mfm from 'mfm-js';
import { withPostHashtags } from '@/utility/mech-post-data.js';

/** 1 つの長さとして選べるもの */
export const THREAD_SIZES = [300, 500, 1000] as const;
export type ThreadSize = typeof THREAD_SIZES[number];
/** 続けて出せる数 */
export const THREAD_MAX_NOTES = 10;
const INPUT_MAX = 40_000;
/** 一覧で折りたたまれない長さと行数（本家の shouldCollapsed） */
export const OPEN_LENGTH = 500;
export const OPEN_LINES = 9;

export type ThreadFormat = {
	/** 「1/5」を末尾の行に付ける */
	numbered: boolean;
	/** ハッシュタグの欄の中身。使わないときは null */
	tags: string | null;
};

export type SplitOptions = ThreadFormat & {
	size: number;
	/** 注釈があると長さでは折りたたまれないので、行数を見ない */
	hasCw: boolean;
	/** これを超えたら分けるのをやめる */
	max?: number;
};

const BLOCKS: readonly mfm.MfmNode['type'][] = ['quote', 'search', 'blockCode', 'mathBlock', 'center'];

function lineCount(text: string): number {
	return text.split('\n').length;
}

/** 番号とハッシュタグを付けた、実際に出す本文 */
export function threadNoteText(part: string, index: number, total: number, { numbered, tags }: ThreadFormat): string {
	let text = part;
	if (numbered && total > 1) {
		// 引用やコードの行に続けて書くと壊れるので、番号はいつも別の行
		text += `\n${index + 1}/${total}`;
	} else if (tags != null && tags.trim() !== '') {
		const last = mfm.parse(part).at(-1);
		if (last != null && BLOCKS.includes(last.type)) text += '\n';
	}
	return tags == null ? text : withPostHashtags(text, tags) ?? '';
}

/** 一覧で折りたたまれるか（本家の shouldCollapsed のうち、本文で決まるもの） */
export function isFolded(text: string, hasCw: boolean): boolean {
	if (hasCw) return false;
	return text.length > OPEN_LENGTH || lineCount(text) > OPEN_LINES || /\$\[(?:x[234]|scale)/.test(text);
}

//#region 構文木の各ノードが、本文のどこにあるか

export type Span = { start: number; end: number; type: mfm.MfmNode['type'] };

// 構文木は元の位置を持たないので、前から順に本文と突き合わせる
const CLOSERS: readonly [open: string, close: string][] = [
	['***', '***'], ['**', '**'], ['*', '*'], ['__', '__'], ['_', '_'],
	['<center>', '</center>'], ['<small>', '</small>'], ['<plain>', '</plain>'], ['<b>', '</b>'], ['<i>', '</i>'], ['<s>', '</s>'], ['<', '>'],
	['```', '\n```'], ['`', '`'], ['$$', '$$'], ['$[', ']'], ['$', '$'], ['\\[', '\\]'], ['\\(', '\\)'], ['~~', '~~'],
	['?[', ')'], ['[', ')'],
];

function endOfNode(text: string, start: number, node: mfm.MfmNode): number | null {
	const plain = mfm.toString(node);
	if (text.startsWith(plain, start)) return start + plain.length;

	// 書き方が 1 通りでないもの（<b>…</b> と **…** など）は、閉じる印ごとに読み直して確かめる
	const wanted = JSON.stringify(node);
	const isWhole = (end: number) => {
		const nodes = mfm.parse(text.slice(start, end));
		return nodes.length === 1 && JSON.stringify(nodes[0]) === wanted;
	};
	if (node.type === 'quote') {
		for (let at = start; text[at] === '>';) {
			const lineEnd = text.indexOf('\n', at);
			const end = lineEnd < 0 ? text.length : lineEnd;
			if (isWhole(end)) return end;
			at = end + 1;
		}
		return null;
	}
	const pair = CLOSERS.find(([open]) => text.startsWith(open, start));
	if (pair == null) return null;
	const [open, close] = pair;
	for (let at = text.indexOf(close, start + open.length); at >= 0; at = text.indexOf(close, at + 1)) {
		if (isWhole(at + close.length)) return at + close.length;
	}
	return null;
}

/** 閉じていないと、そこから後ろが全部文字として読まれる書き出し */
const UNCLOSED = /\*\*\*?|~~|<(?:b|i|s|small)>|\$\[[a-z0-9_]+(?:\.[^\s\]]*)? /i;

/**
 * 文字でないノードの範囲。ブロックの前後の改行は含めない。
 * 閉じていない「**」などの後ろは文字になるが、切ると読まれ方が戻るので、後ろのノードも数える
 */
export function findSpans(text: string, depth = 0): Span[] {
	const spans: Span[] = [];
	let at = 0;
	for (const node of mfm.parse(text)) {
		if (node.type === 'text') {
			const start = at;
			for (const c of node.props.text) {
				// 「\$」は文字の「$」になる
				at += c === '$' && text.startsWith('\\$', at) ? 2 : c.length;
			}
			const unclosed = UNCLOSED.exec(text.slice(start, at));
			if (unclosed != null && depth < 20) {
				const offset = start + unclosed.index + unclosed[0].length;
				// 行の頭と読まれないように、1 字置いて読む
				spans.push(...findSpans(`。${text.slice(offset, at)}`, depth + 1).map(s => ({ ...s, start: s.start + offset - 1, end: s.end + offset - 1 })));
			}
			continue;
		}
		// ブロックは前後の改行も読む（引用は 2 つまで、ほかは 1 つ）
		const newLines = !BLOCKS.includes(node.type) ? 0 : node.type === 'quote' ? 2 : 1;
		const skip = () => {
			for (let n = 0; n < newLines && text[at] === '\n'; n++) at++;
		};
		skip();
		const end = endOfNode(text, at, node);
		if (end == null) {
			// 場所が決められなければ、残りは切らない
			spans.push({ start: at, end: text.length, type: node.type });
			break;
		}
		spans.push({ start: at, end, type: node.type });
		at = end;
		skip();
	}
	return spans;
}

//#endregion

//#region 切れ目

const SPACE = /\s/;
const SENTENCE_END = /(?:[。．！？…]|[!?]+(?![!-~]))[。．！？!?…]*[」』）〉》】”’"')\]]*|\.["')\]”’]*(?=\s)/g;
const SOFT_END = /[、，；：]|[,;:](?=\s)|(?=\s)/g;
/** 行の頭に置かない文字と、行の終わりに置かない文字 */
const NO_START = /^[、。，．,.!！?？…・：；:;」』）〉》】”’)\]ーぁぃぅぇぉっゃゅょァィゥェォッャュョ々]/;
const NO_END = /[「『（〈《【“‘([]$/;

/** 文字（書記素）の切れ目。サロゲートペアや結合文字の途中は含まない */
function graphemeEnds(text: string): number[] {
	const ends: number[] = [];
	if (typeof Intl.Segmenter === 'function') {
		for (const { index, segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) ends.push(index + segment.length);
		return ends;
	}
	let at = 0;
	let joined = false;
	for (const c of text) {
		const attached = joined || /^(?:\p{M}|\p{Emoji_Modifier}|\u200d)$/u.test(c);
		if (attached) ends.pop();
		at += c.length;
		ends.push(at);
		joined = c === '\u200d';
	}
	return ends;
}

type Window = { from: number; to: number; end: number };

class Splitter {
	constructor(private readonly text: string, private readonly spans: readonly Span[], private readonly limit: number, private readonly maxLines: number, private readonly fill: number, private readonly max: number) {}

	/** 多すぎたら、途中でやめて null */
	public split(): string[] | null {
		const parts: string[] = [];
		for (const [start, end] of this.sections()) {
			let from = this.skipSpace(start, end);
			while (from < end) {
				if (parts.length >= this.max) return null;
				const cut = this.fits(from, end) ? end : this.findCut(from, end);
				parts.push(this.text.slice(from, cut).trimEnd());
				from = this.skipSpace(cut, end);
			}
		}
		return parts;
	}

	/** 「---」だけの行で分ける。コードや数式の中にあるものは区切りにしない */
	private sections(): [number, number][] {
		const sections: [number, number][] = [];
		let start = 0;
		for (const { index, 0: line } of this.text.matchAll(/^---[ \t]*$/gm)) {
			const end = index + line.length;
			if (this.spans.some(s => s.start < end && s.end > index)) continue;
			sections.push([start, index]);
			start = end;
		}
		sections.push([start, this.text.length]);
		return sections;
	}

	private fits(start: number, end: number): boolean {
		const part = this.text.slice(start, end).trimEnd();
		return part.length <= this.limit && lineCount(part) <= this.maxLines;
	}

	private skipSpace(at: number, end: number): number {
		while (at < end && SPACE.test(this.text[at])) at++;
		return at;
	}

	private insideSpan(at: number): boolean {
		return this.spans.some(s => s.start < at && at < s.end);
	}

	/** この場所で切っても、前後の読まれ方が変わらない（「>」が行の頭に来て引用になる、などが無い） */
	private isSafe(at: number, { from, end }: Window): boolean {
		if (at <= from || at >= end || this.insideSpan(at)) return false;
		const next = this.skipSpace(at, end);
		if (next >= end) return false;
		const lineEnd = this.text.indexOf('\n', next);
		// 何行にもわたるブロックの書き出しは、先の方まで読む
		const nextEnd = /^(?:>|```|\$\$|\\\[|<center>)/.test(this.text.slice(next, next + 8)) ? next + 4000 : Math.min(next + 300, lineEnd < 0 ? end : lineEnd);
		return this.readsSame(from, at) &&
			this.readsSame(next, Math.min(end, nextEnd));
	}

	private readsSame(from: number, to: number): boolean {
		const until = this.spans.find(s => s.start < to && to < s.end)?.end ?? to;
		const wanted = this.spans.filter(s => s.start >= from && s.end <= until);
		const got = findSpans(this.text.slice(from, until).trimEnd());
		return wanted.length === got.length && wanted.every((s, i) => s.type === got[i].type && s.start === got[i].start + from);
	}

	private windowFrom(from: number, end: number): Window {
		let to = Math.min(end, from + this.limit);
		// 切れ目の空白は消えるので、長さに数えない
		while (to < end && SPACE.test(this.text[to])) to++;
		let line = from - 1;
		for (let n = 0; n < this.maxLines; n++) {
			line = this.text.indexOf('\n', line + 1);
			if (line < 0) break;
		}
		if (line >= 0) to = Math.min(to, line);
		return { from, to, end };
	}

	private findCut(from: number, end: number): number {
		const w = this.windowFrom(from, end);
		const inside = this.text.slice(from, w.to + 1);
		const ends = (pattern: RegExp) => [...inside.matchAll(pattern)].map(m => from + m.index + m[0].length);
		const paragraphs = ends(/(?=\n[^\S\n]*\n)/g);
		const lines = ends(/(?=\n)/g);
		const sentences = ends(SENTENCE_END);
		const softs = ends(SOFT_END);

		const least = from + (w.to - from) * this.fill;
		for (const [candidates, min] of [[paragraphs, least], [lines, least], [sentences, least], [softs, least], [paragraphs, 0], [lines, 0], [sentences, 0], [softs, 0]] as const) {
			const found = candidates.findLast(at => at <= w.to && at >= min && this.isSafe(at, w));
			if (found != null) return found;
		}

		const graphemes = (to: number) => graphemeEnds(this.text.slice(from, to)).map(at => from + at);
		const within = graphemes(Math.min(end, w.to + 50)).filter(at => at <= w.to);
		return within.findLast(at => this.isTidy(at) && this.isSafe(at, w)) ??
			within.findLast(at => this.isSafe(at, w)) ??
			// 長さの中に切れる所が無い。この 1 つだけ長くする
			graphemes(end).find(at => at > w.to && !NO_START.test(this.text.slice(at, at + 1)) && this.isSafe(at, w)) ??
			end;
	}

	/** 英単語の途中や、句読点・かっこの変な側でない */
	private isTidy(at: number): boolean {
		const before = this.text[at - 1];
		const after = this.text[at];
		return !(/\w/.test(before) && /\w/.test(after)) && !NO_START.test(after) && !NO_END.test(before);
	}
}

//#endregion

/** 本文を分ける。番号とハッシュタグは付けずに返すが、長さには数える。数が多すぎたら null */
export function splitThread(source: string, { size, hasCw, max = THREAD_MAX_NOTES, ...format }: SplitOptions): string[] | null {
	const text = source.replace(/\r\n?/g, '\n');
	// 1 件 3,000 字が 10 件より長いものは、分けてみるまでもない
	if (text.length > INPUT_MAX) return null;
	const spans = findSpans(text);
	const run = (total: number, fill: number) => {
		const extra = threadNoteText('x', total - 1, total, format).slice(1);
		const lines = hasCw || size > OPEN_LENGTH ? Infinity : OPEN_LINES - (lineCount(extra) - 1);
		return new Splitter(text, spans, Math.max(1, size - extra.length), lines, fill, max).split();
	};
	// 切りのよい所で分けると数が増えるので、多すぎたら詰める
	for (const fill of [0.4, 0.6, 0.8]) {
		const parts = run(9, fill);
		// 番号が 2 けたになったら、その分を空けて分け直す
		const fitted = parts == null || parts.length > 9 ? run(99, fill) : parts;
		if (fitted != null) return fitted;
	}
	return null;
}

/** 分けたものを、分け直せる 1 つの本文に戻す */
export function joinThread(parts: readonly string[]): string {
	return parts.join('\n\n---\n\n');
}
