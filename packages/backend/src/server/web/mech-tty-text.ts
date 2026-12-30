/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 端末で読む文字の画面 (/tty) の組み立て (Mech-Misskey で追加)
//
// 順番は、解釈 → 伏せる → 文字にする → 制御文字を除く → 切る・折り返す → 色を付ける。
// 外から来た文字は createTtyBlock だけを通って TtyBlock になり、色の列は renderTtyPage だけが付ける。

import { parse } from 'mfm-js';
import type { MfmNode } from 'mfm-js';

/** 色の列。ここにある形のほかは出さない */
const SGR = {
	heading: '1;36',
	strong: '1',
	dim: '2',
	mention: '32',
	notice: '33',
	hashtag: '35',
	link: '36',
} as const;

export type TtyStyle = keyof typeof SGR | 'text';

export type TtySpan = { text: string; style: TtyStyle };

/** 1 文字ぶん。後ろに付く記号も入る */
type Cell = { text: string; width: 0 | 1 | 2; style: TtyStyle };

declare const sanitized: unique symbol;

/** 制御文字を除いて、長さを切ったあとの段落 */
export type TtyBlock = {
	readonly [sanitized]: true;
	readonly cells: readonly Cell[];
	readonly indent: number;
	readonly maxLines: number | null;
	/** 途中で切ったか */
	readonly truncated: boolean;
};

export type TtyRenderOptions = { width: number; color: boolean };

export const TTY_WIDTH_DEFAULT = 80;
export const TTY_WIDTH_MIN = 60;
export const TTY_WIDTH_MAX = 120;

/** 本文を文字にするときの字数と行数の上限 */
export const TTY_BODY_MAX_CHARS = 500;
export const TTY_BODY_MAX_LINES = 12;

/** 1 字に重ねる記号の上限 */
const MAX_MARKS = 2;

//#region 文字の幅

/**
 * 端末で 2 マスになる範囲。Unicode の East Asian Width が W か F の、文字と記号の主な範囲をまとめたもの
 * (UAX #11, https://www.unicode.org/reports/tr11/ のデータ EastAsianWidth.txt)。
 * 絵文字は \p{Emoji_Presentation} で見る。幅が端末によって違う文字 (Ambiguous) は 1 マスと数える。
 */
const WIDE_RANGES: readonly (readonly [number, number])[] = [
	[0x1100, 0x115F], // ハングル字母
	[0x2329, 0x232A], // 山括弧
	[0x2E80, 0x303E], // 部首・和文の約物
	[0x3041, 0x3247], // かな・注音・互換字母・囲み文字
	[0x3250, 0x4DBF], // 囲み文字・単位・漢字の拡張 A
	[0x4E00, 0xA4C6], // 漢字・彝文字
	[0xA960, 0xA97C], // ハングル字母の拡張 A
	[0xAC00, 0xD7A3], // ハングル音節
	[0xF900, 0xFAFF], // 互換漢字
	[0xFE10, 0xFE19], // 縦書きの約物
	[0xFE30, 0xFE6B], // 互換の約物・小さい字形
	[0xFF01, 0xFF60], // 全角の英数と記号
	[0xFFE0, 0xFFE6], // 全角の通貨記号など
	[0x16FE0, 0x1B2FB], // 西夏文字・契丹文字・かなの補助
	[0x1F200, 0x1F265], // 囲み文字の補助
	[0x20000, 0x3FFFD], // 漢字の拡張 B 以降
];

const MARK = /^\p{M}$/u;
const EMOJI = /^\p{Emoji_Presentation}$/u;

function isRegionalIndicator(code: number): boolean {
	return code >= 0x1F1E6 && code <= 0x1F1FF;
}

/** 1 つの符号位置の、端末でのマスの数 */
export function getTtyCharWidth(char: string): 0 | 1 | 2 {
	const code = char.codePointAt(0);
	if (code == null) return 0;
	if (code < 0x300) return 1;
	if (MARK.test(char)) return 0;
	if (WIDE_RANGES.some(([from, to]) => code >= from && code <= to)) return 2;
	// 旗は 2 字で 1 つなので、1 字を 1 マスと数える
	if (!isRegionalIndicator(code) && EMOJI.test(char)) return 2;
	return 1;
}

//#endregion

//#region 制御文字

/**
 * 出力に入れない文字: C0・DEL・C1、書式の文字 (文字の向き・ゼロ幅・タグ文字など)、行と段落の区切り、
 * 対になっていないサロゲート、目に見えない文字、文字ではない符号位置。
 * 絵文字をつなぐ ZWJ と異体字セレクタも除く。つないだ絵文字は 1 つずつ並び、異体字はもとの字になる
 */
const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\p{Noncharacter_Code_Point}]/gu;

/** 改行のほかの制御文字などを除く。改行は LF にそろえ、タブは空白 4 つにする */
export function stripTtyControls(text: string): string {
	return text
		.replace(/\r\n?/g, '\n')
		.replaceAll('\t', '    ')
		.split('\n')
		.map(line => line.replace(FORBIDDEN, ''))
		.join('\n');
}

/** 1 行に収める文字 (名前・サーバー名など)。改行は空白にし、長ければ切る */
export function toTtyLine(text: string, maxChars: number): string {
	const chars = Array.from(stripTtyControls(text).replaceAll('\n', ' '));
	return chars.length > maxChars ? `${chars.slice(0, maxChars - 1).join('')}…` : chars.join('');
}

/** 制御文字を除き、重ねる記号の数をそろえて、1 文字ずつに分ける。空行は続けて 1 行まで、前後の空行は除く */
function toCells(spans: readonly TtySpan[]): Cell[] {
	const cells: Cell[] = [];
	let marks = 0;
	let newLines = 0;
	let halfFlag = false;

	for (const span of spans) {
		for (const char of stripTtyControls(span.text)) {
			if (char === '\n') {
				newLines++;
				halfFlag = false;
				continue;
			}

			if (MARK.test(char)) {
				const base = cells.at(-1);
				// 行の頭など、付く相手の無い記号は除く
				if (base == null || newLines > 0 || marks >= MAX_MARKS) continue;
				base.text += char;
				marks++;
				continue;
			}

			if (newLines > 0) {
				if (cells.length > 0) {
					for (let i = 0; i < Math.min(newLines, 2); i++) cells.push({ text: '\n', width: 0, style: 'text' });
				}
				newLines = 0;
			}

			marks = 0;
			// 旗の 2 字の間では折り返さない
			const base = cells.at(-1);
			if (halfFlag && base != null && isRegionalIndicator(char.codePointAt(0)!)) {
				base.text += char;
				base.width = 2;
				halfFlag = false;
				continue;
			}
			halfFlag = isRegionalIndicator(char.codePointAt(0)!);
			cells.push({ text: char, width: getTtyCharWidth(char), style: span.style });
		}
	}

	return cells;
}

/** 段落を作る。外から来た文字を画面に出す道は、ここだけ */
export function createTtyBlock(spans: readonly TtySpan[], options: {
	indent?: number;
	maxChars?: number;
	maxLines?: number;
} = {}): TtyBlock {
	const cells = toCells(spans);
	const truncated = options.maxChars != null && cells.length > options.maxChars;
	return {
		cells: truncated ? cells.slice(0, options.maxChars) : cells,
		indent: options.indent ?? 0,
		maxLines: options.maxLines ?? null,
		truncated,
	} as unknown as TtyBlock;
}

//#endregion

//#region MFM を文字にする

/**
 * 中の文字をそのまま出す、本家の飾りの MFM。
 * ここに無いものは、名前だけを出す (blur・ruby・unixtime は別に扱う)
 */
export const TTY_DECORATION_FNS: ReadonlySet<string> = new Set([
	'tada', 'jelly', 'twitch', 'shake', 'spin', 'jump', 'bounce', 'flip', 'x2', 'x3', 'x4', 'scale', 'position',
	'fg', 'bg', 'border', 'font', 'rainbow', 'sparkle', 'rotate', 'clickable',
]);

/** 引用の記号を行の頭に付ける */
function prefixLines(spans: readonly TtySpan[], prefix: string): TtySpan[] {
	const result: TtySpan[] = [{ text: prefix, style: 'dim' }];
	for (const { text, style } of spans) {
		text.split('\n').forEach((part, i) => {
			if (i > 0) result.push({ text: '\n', style: 'text' }, { text: prefix, style: 'dim' });
			result.push({ text: part, style });
		});
	}
	return result;
}

function trimNewLines(spans: readonly TtySpan[]): TtySpan[] {
	const result = spans.filter(span => span.text !== '').map(span => ({ ...span }));
	while (result.length > 0) {
		result[0].text = result[0].text.replace(/^\n+/, '');
		if (result[0].text !== '') break;
		result.shift();
	}
	while (result.length > 0) {
		const last = result[result.length - 1];
		while (last.text.endsWith('\n')) last.text = last.text.slice(0, -1);
		if (last.text !== '') break;
		result.pop();
	}
	return result;
}

function toPlainText(nodes: readonly MfmNode[]): string {
	return mfmNodesToTtySpans(nodes).map(span => span.text).join('');
}

/** MFM の木を文字にする。ぼかしの中身は出さない */
export function mfmNodesToTtySpans(nodes: readonly MfmNode[], base: TtyStyle = 'text'): TtySpan[] {
	const spans: TtySpan[] = [];
	const push = (text: string, style: TtyStyle = base) => {
		if (text !== '') spans.push({ text: text.replace(/\r\n?/g, '\n'), style });
	};
	const pushBlock = (block: readonly TtySpan[]) => {
		const last = spans.at(-1);
		if (last != null && !last.text.endsWith('\n')) push('\n');
		spans.push(...block);
		push('\n');
	};

	for (const node of nodes) {
		switch (node.type) {
			case 'text': push(node.props.text); break;
			case 'plain': spans.push(...mfmNodesToTtySpans(node.children, base)); break;
			case 'bold': spans.push(...mfmNodesToTtySpans(node.children, 'strong')); break;
			case 'small': spans.push(...mfmNodesToTtySpans(node.children, 'dim')); break;
			case 'italic': spans.push(...mfmNodesToTtySpans(node.children, base)); break;
			case 'strike':
				push('~~');
				spans.push(...mfmNodesToTtySpans(node.children, base));
				push('~~');
				break;
			case 'center': pushBlock(trimNewLines(mfmNodesToTtySpans(node.children, base))); break;
			case 'quote': pushBlock(prefixLines(trimNewLines(mfmNodesToTtySpans(node.children, base)), '> ')); break;
			case 'blockCode': pushBlock([{ text: node.props.code.replace(/\r\n?/g, '\n'), style: base }]); break;
			case 'inlineCode': push(`\`${node.props.code}\``); break;
			case 'mathBlock': pushBlock([{ text: (node.props.delimiter === 'env' ? node.props.formula : `$$${node.props.formula}$$`).replace(/\r\n?/g, '\n'), style: base }]); break;
			case 'mathInline':
				push(node.props.delimiter === 'env' ? node.props.formula
					: node.props.delimiter === '$$' || node.props.delimiter === '\\[' ? `$$${node.props.formula}$$`
					: `$${node.props.formula}$`);
				break;
			case 'search': pushBlock([{ text: node.props.content, style: base }]); break;
			case 'unicodeEmoji': push(node.props.emoji); break;
			case 'emojiCode': push(`:${node.props.name}:`); break;
			case 'mention': push(node.props.acct, 'mention'); break;
			case 'hashtag': push(`#${node.props.hashtag}`, 'hashtag'); break;
			// アドレスは符号化を戻さず、書かれたまま出す
			case 'url': push(node.props.url, 'link'); break;
			case 'link':
				spans.push(...mfmNodesToTtySpans(node.children, base));
				push(` <${node.props.url}>`, 'link');
				break;
			case 'fn': spans.push(...mfmFnToTtySpans(node, base)); break;
		}
	}

	return spans;
}

function mfmFnToTtySpans(node: Extract<MfmNode, { type: 'fn' }>, base: TtyStyle): TtySpan[] {
	const { name } = node.props;

	if (name === 'blur') return [{ text: '［ぼかし: ブラウザで見る］', style: 'notice' }];

	if (TTY_DECORATION_FNS.has(name)) return mfmNodesToTtySpans(node.children, base);

	const only = node.children.length === 1 && node.children[0].type === 'text' ? node.children[0].props.text : null;

	if (name === 'ruby') {
		if (only != null) {
			const [body, ruby] = only.split(' ');
			return [{ text: ruby == null ? body : `${body}（${ruby}）`, style: base }];
		}
		const last = node.children.at(-1);
		const ruby = last?.type === 'text' ? last.props.text.trim() : '';
		return [
			...mfmNodesToTtySpans(node.children.slice(0, -1), base),
			{ text: ruby === '' ? '' : `（${ruby}）`, style: base },
		];
	}

	if (name === 'unixtime') {
		const date = new Date(parseInt(only ?? '', 10) * 1000);
		return [{ text: Number.isNaN(date.getTime()) ? toPlainText(node.children) : formatTtyDate(date), style: base }];
	}

	return [{ text: `［${name}: ブラウザで見る］`, style: 'notice' }];
}

/** ノートの本文や注意書きを文字にする。必ず全文を渡す (先に切ると、ぼかしの範囲が変わる) */
export function mfmToTtySpans(text: string): TtySpan[] {
	return mfmNodesToTtySpans(parse(text));
}

//#endregion

//#region 時刻

export function formatTtyDate(date: Date): string {
	return `${date.toISOString().slice(0, -8).replace('T', ' ')} UTC`;
}

/** 1 週間より前は日付にする */
export function formatTtyAgo(date: Date, now: number): string {
	const sec = Math.floor((now - date.getTime()) / 1000);
	if (sec < 10) return 'たった今';
	if (sec < 60) return `${sec}秒前`;
	if (sec < 3600) return `${Math.floor(sec / 60)}分前`;
	if (sec < 86400) return `${Math.floor(sec / 3600)}時間前`;
	if (sec < 86400 * 7) return `${Math.floor(sec / 86400)}日前`;
	return formatTtyDate(date);
}

//#endregion

//#region 出力

/** ?w= の値を、使える幅にする */
export function parseTtyWidth(value: unknown): number {
	if (typeof value !== 'string' || !/^\d{1,9}$/.test(value)) return TTY_WIDTH_DEFAULT;
	return Math.min(Math.max(Number(value), TTY_WIDTH_MIN), TTY_WIDTH_MAX);
}

/** 半角の語は途中で切らずに折り返す。幅より長い語は途中で切る */
function wrap(cells: readonly Cell[], width: number): Cell[][] {
	const lines: Cell[][] = [];
	let line: Cell[] = [];
	let used = 0;
	let wordStart = 0;

	const flush = () => {
		while (line.at(-1)?.text === ' ') line.pop();
		lines.push(line);
		line = [];
		used = 0;
		wordStart = 0;
	};

	for (const cell of cells) {
		if (cell.text === '\n') {
			flush();
			continue;
		}

		const inWord = cell.width === 1 && cell.text !== ' ';
		const prev = line.at(-1);
		const continues = inWord && prev != null && prev.width === 1 && prev.text !== ' ';

		if (used + cell.width > width) {
			if (cell.text === ' ') {
				flush();
				continue;
			}
			// 前が字下げの空白だけなら、語を次の行に送らない
			const word = continues && line.slice(0, wordStart).some(c => c.text !== ' ') ? line.splice(wordStart) : [];
			flush();
			line = word;
			used = word.reduce((sum, c) => sum + c.width, 0);
		} else if (!continues) {
			wordStart = line.length;
		}

		line.push(cell);
		used += cell.width;
	}
	if (line.length > 0) flush();

	return lines;
}

function paint(line: readonly Cell[], color: boolean): string {
	let result = '';
	let i = 0;
	while (i < line.length) {
		const { style } = line[i];
		let text = '';
		for (; i < line.length && line[i].style === style; i++) text += line[i].text;
		result += color && style !== 'text' ? `\x1b[${SGR[style]}m${text}\x1b[0m` : text;
	}
	return result;
}

const moreBlock = createTtyBlock([{ text: '… 続きはブラウザで', style: 'notice' }]);

/** 画面を 1 つの文字列にする。空の段落は空行になる */
export function renderTtyPage(blocks: readonly TtyBlock[], { width, color }: TtyRenderOptions): string {
	const output: string[] = [];
	for (const block of blocks) {
		const indent = ' '.repeat(block.indent);
		const inner = width - block.indent;
		const lines = wrap(block.cells, inner);
		if (lines.length === 0) lines.push([]);
		const over = block.maxLines != null && lines.length > block.maxLines;
		const shown = over ? lines.slice(0, block.maxLines!) : lines;
		if (over || block.truncated) shown.push(...wrap(moreBlock.cells, inner));
		for (const line of shown) output.push(line.length === 0 ? '' : indent + paint(line, color));
	}
	return output.join('\n') + '\n';
}

//#endregion
