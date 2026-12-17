import { emojiRegex } from '@misskey-dev/emoji-data';

import * as M from '../index.js';
import * as P from './core/index.js';
import { mergeText } from './util.js';
import { SeqParseResult } from './core/index.js';

type ArgPair = { k: string, v: string | true };
type Args = Record<string, string | true>;

const space = P.regexp(/[\u0020\u3000\t]/);
const alphaAndNum = P.regexp(/[a-z0-9]/i);
const newLine = P.alt([P.crlf, P.cr, P.lf]);

function seqOrText<Parsers extends P.Parser<unknown>[]>(...parsers: Parsers): P.Parser<SeqParseResult<Parsers> | string> {
	return new P.Parser<SeqParseResult<Parsers> | string>((input, index, state) => {
		// TODO: typesafe implementation
		const accum: unknown[] = [];
		let latestIndex = index;
		for (let i = 0; i < parsers.length; i++) {
			const result = parsers[i].handler(input, latestIndex, state);
			if (!result.success) {
				if (latestIndex === index) {
					return P.failure();
				} else {
					return P.success(latestIndex, input.slice(index, latestIndex));
				}
			}
			accum.push(result.value);
			latestIndex = result.index;
		}
		return P.success(latestIndex, accum as SeqParseResult<Parsers>);
	});
}

const notLinkLabel = new P.Parser((_input, index, state) => {
	return (!state.linkLabel)
		? P.success(index, null)
		: P.failure();
});

// whether the character before the position is alphanumeric
function alphaAndNumBefore(input: string, index: number): boolean {
	return /[a-z0-9]/i.test(input.charAt(index - 1));
}

// instead of a regexp like /[.,]+$/, which takes quadratic time on a long run
function trailingLength(text: string, chars: string): number {
	let length = 0;
	while (length < text.length && chars.includes(text.charAt(text.length - 1 - length))) {
		length++;
	}
	return length;
}

const nestable = new P.Parser((_input, index, state) => {
	// every attempt uses the budget, and nesting stops once it runs out, which bounds the time on crafted input
	if (state.nestBudget != null) {
		if (state.nestBudget <= 0) {
			return P.failure();
		}
		state.nestBudget--;
	}
	return (state.depth < state.nestLimit)
		? P.success(index, null)
		: P.failure();
});

function nest<T>(parser: P.Parser<T>, fallback?: P.Parser<string>): P.Parser<T | string> {
	// nesting limited? -> No: specified parser, Yes: fallback parser (default = P.char)
	const inner = P.alt([
		P.seq(nestable, parser).select(1),
		fallback ?? P.char,
	]);
	return new P.Parser<T | string>((input, index, state) => {
		state.depth++;
		const result = inner.handler(input, index, state);
		state.depth--;
		return result;
	});
}

//
// 数式の TeX / LaTeX の区切り（Mech-Misskey で追加）
//

// 1 つの数式として読む長さの上限。閉じの区切りを探す走査が、長い入力で 2 乗の時間にならないようにする
const MATH_INLINE_MAX = 1000;
const MATH_DISPLAY_MAX = 4000;

// 区切りの無い環境として読むもの（KaTeX 0.19 が描ける数式の環境。multline は KaTeX に無いので入れない）
const MATH_ENVIRONMENTS = [
	'equation', 'equation*', 'align', 'align*', 'alignat', 'alignat*',
	'gather', 'gather*', 'CD',
];

// `$[名前 ` / `$[名前.引数 ` で始まるものは MFM の関数に譲る
const FN_HEAD = /^\$\[[a-z0-9_]+(?:\.[a-z0-9_]+(?:=[a-z0-9_.-]+)?(?:,[a-z0-9_]+(?:=[a-z0-9_.-]+)?)*)? /i;

const isSpaceChar = (c: string): boolean => /\s/.test(c);
const isNewLineChar = (c: string): boolean => c === '\n' || c === '\r';

type MathMatch = { end: number, formula: string, delimiter: M.MathDelimiter };

/**
 * `close` の位置を探す。`\` の次の 1 文字は飛ばす（`\$` や `\\` で閉じない）。
 * 見つからなければ -1。
*/
function findMathClose(input: string, from: number, close: string, limit: number, singleLine: boolean): number {
	const last = Math.min(input.length, from + limit);
	let i = from;
	while (i < last) {
		const c = input.charAt(i);
		if (singleLine && isNewLineChar(c)) return -1;
		if (input.startsWith(close, i)) return i;
		if (c === '\\') {
			if (singleLine && isNewLineChar(input.charAt(i + 1))) return -1;
			i += 2;
			continue;
		}
		i++;
	}
	return -1;
}

/**
 * `$…$`（Pandoc の tex_math_dollars と同じ規則）:
 * 開きの `$` の直後が空白でない。閉じの `$` の直前が空白でなく、直後が数字でない。1 行の中だけ。
*/
function scanDollarInline(input: string, index: number): MathMatch | null {
	if (input.charAt(index) !== '$') return null;
	const first = input.charAt(index + 1);
	if (first === '' || first === '$' || isSpaceChar(first)) return null;
	if (FN_HEAD.test(input.slice(index, index + 200))) return null;
	let from = index + 1;
	while (true) {
		const close = findMathClose(input, from, '$', MATH_INLINE_MAX - (from - index - 1), true);
		if (close < 0) return null;
		const before = input.charAt(close - 1);
		const after = input.charAt(close + 1);
		if (close > index + 1 && !isSpaceChar(before) && !/[0-9]/.test(after)) {
			return { end: close + 1, formula: input.slice(index + 1, close), delimiter: '$' };
		}
		// 閉じにならず、次の数式の開きになれる `$`（前が空白で後ろが空白でない）に出会ったら、
		// いまの開きは値段の `$5` などとみなしてあきらめる（Pandoc より狭い。`$5 と $10、式は $x$` の `$x$` を拾うため）
		if (isSpaceChar(before) && after !== '' && !isSpaceChar(after)) return null;
		from = close + 1;
	}
}

/** 別行立て: `$$…$$`、`\[…\]`（行の途中・複数行も可）、`\begin{環境}…\end{環境}` */
function scanDisplay(input: string, index: number): MathMatch | null {
	if (input.startsWith('$$', index)) {
		const close = findMathClose(input, index + 2, '$$', MATH_DISPLAY_MAX, false);
		if (close < 0) return null;
		const formula = input.slice(index + 2, close).replace(/^(\r\n|\r|\n)/, '').replace(/(\r\n|\r|\n)$/, '');
		if (formula.trim() === '') return null;
		return { end: close + 2, formula, delimiter: '$$' };
	}
	if (input.startsWith('\\[', index)) {
		const close = findMathClose(input, index + 2, '\\]', MATH_DISPLAY_MAX, false);
		if (close < 0) return null;
		const formula = input.slice(index + 2, close).replace(/^(\r\n|\r|\n)/, '').replace(/(\r\n|\r|\n)$/, '');
		if (formula.trim() === '') return null;
		return { end: close + 2, formula, delimiter: '\\[' };
	}
	if (input.startsWith('\\begin{', index)) {
		// 環境の名前は短いので、閉じの } は 16 文字までで探す
		const nameEnd = input.slice(index + 7, index + 7 + 16).indexOf('}');
		if (nameEnd < 0) return null;
		const name = input.slice(index + 7, index + 7 + nameEnd);
		if (!MATH_ENVIRONMENTS.includes(name)) return null;
		const endTag = `\\end{${name}}`;
		// 閉じは MATH_DISPLAY_MAX の範囲だけで探す（閉じない \begin が多いノートで全文を何度も探さない）
		const from = index + 7 + nameEnd + 1;
		const rel = input.slice(from, index + MATH_DISPLAY_MAX + endTag.length).indexOf(endTag);
		if (rel < 0) return null;
		const close = from + rel;
		if (close - index > MATH_DISPLAY_MAX) return null;
		return { end: close + endTag.length, formula: input.slice(index, close + endTag.length), delimiter: 'env' };
	}
	return null;
}

interface TypeTable {
	fullParser: (M.MfmNode | string)[],
	simpleParser: (M.MfmSimpleNode | string)[],
	full: M.MfmNode | string,
	simple: M.MfmSimpleNode | string,
	inline: M.MfmInline | string,
	quote: M.NodeType<'quote'>,
	codeBlock: M.NodeType<'blockCode'>,
	mathBlock: M.NodeType<'mathBlock'>,
	centerTag: M.NodeType<'center'>,
	big: M.NodeType<'fn'> | string,
	boldAsta: M.NodeType<'bold'> | string,
	boldTag: M.NodeType<'bold'> | string,
	boldUnder: M.NodeType<'bold'>,
	smallTag: M.NodeType<'small'> | string,
	italicTag: M.NodeType<'italic'> | string,
	italicAsta: M.NodeType<'italic'>,
	italicUnder: M.NodeType<'italic'>,
	strikeTag: M.NodeType<'strike'> | string,
	strikeWave: M.NodeType<'strike'> | string,
	unicodeEmoji: M.NodeType<'unicodeEmoji'> | string,
	plainTag: M.NodeType<'plain'>,
	fn: M.NodeType<'fn'> | string,
	inlineCode: M.NodeType<'inlineCode'>,
	mathInline: M.NodeType<'mathInline'>,
	escapedDollar: string,
	mention: M.NodeType<'mention'> | string,
	hashtag: M.NodeType<'hashtag'>,
	emojiCode: M.NodeType<'emojiCode'>,
	link: M.NodeType<'link'>,
	url: M.NodeType<'url'> | string,
	urlAlt: M.NodeType<'url'>,
	search: M.NodeType<'search'>,
	text: string,
}

export const language = P.createLanguage<TypeTable>({
	fullParser: r => {
		return r.full.many(0);
	},

	simpleParser: r => {
		return r.simple.many(0);
	},

	full: r => {
		return P.alt([
			// Regexp
			r.unicodeEmoji,
			// "<center>" block
			P.first('\r\n<', r.centerTag),
			// "<small>"
			P.first('<', r.smallTag),
			// "<plain>"
			P.first('<', r.plainTag),
			// "<b>"
			P.first('<', r.boldTag),
			// "<i>"
			P.first('<', r.italicTag),
			// "<s>"
			P.first('<', r.strikeTag),
			// "<http"
			P.first('<', r.urlAlt),
			// "***"
			P.first('*', r.big),
			// "**"
			P.first('*', r.boldAsta),
			// "*"
			P.first('*', r.italicAsta),
			// "__"
			P.first('_', r.boldUnder),
			// "_"
			P.first('_', r.italicUnder),
			// "```" block
			P.first('\r\n`', r.codeBlock),
			// "`"
			P.first('`', r.inlineCode),
			// ">" block
			P.first('\r\n>', r.quote),
			// "\\[" / "$$" / "\\begin{…}" block
			P.first('\r\n\\$', r.mathBlock),
			// "\\(" / "$"
			P.first('\\$', r.mathInline),
			// "\\$"
			P.first('\\', r.escapedDollar),
			// "~~"
			P.first('~', r.strikeWave),
			// "$[""
			P.first('$', r.fn),
			// "@"
			P.first('@', r.mention),
			// "#"
			P.first('#', r.hashtag),
			// ":"
			P.first(':', r.emojiCode),
			// "?[" or "["
			P.first('?[', r.link),
			// http
			P.first('h', r.url),
			// block
			r.search,
			r.text,
		]);
	},

	simple: r => {
		return P.alt([
			r.unicodeEmoji, // Regexp
			P.first(':', r.emojiCode), // ":"
			P.first('<', r.plainTag), // "<plain>" // to NOT parse emojiCode inside `<plain>`
			r.text,
		]);
	},

	inline: r => {
		return P.alt([
			// Regexp
			r.unicodeEmoji,
			// "<small>"
			P.first('<', r.smallTag),
			// "<plain>"
			P.first('<', r.plainTag),
			// "<b>"
			P.first('<', r.boldTag),
			// "<i>"
			P.first('<', r.italicTag),
			// "<s>"
			P.first('<', r.strikeTag),
			// <http
			P.first('<', r.urlAlt),
			// "***"
			P.first('*', r.big),
			// "**"
			P.first('*', r.boldAsta),
			// "*"
			P.first('*', r.italicAsta),
			// "__"
			P.first('_', r.boldUnder),
			// "_"
			P.first('_', r.italicUnder),
			// "`"
			P.first('`', r.inlineCode),
			// "\\(" / "$" / "$$" / "\\[" / "\\begin{…}"
			P.first('\\$', r.mathInline),
			// "\\$"
			P.first('\\', r.escapedDollar),
			// "~~"
			P.first('~', r.strikeWave),
			// "$[""
			P.first('$', r.fn),
			// "@"
			P.first('@', r.mention),
			// "#"
			P.first('#', r.hashtag),
			// ":"
			P.first(':', r.emojiCode),
			// "?[" or "["
			P.first('?[', r.link),
			// http
			P.first('h', r.url),
			r.text,
		]);
	},

	quote: r => {
		const lines: P.Parser<string[]> = P.seq( 
			P.str('>'),
			space.option(),
			P.seq(P.notMatch(newLine), P.char).select(1).many(0).text(),
		).select(2).sep(newLine, 1);
		const parser = P.seq( 
			newLine.option(),
			newLine.option(),
			P.lineBegin,
			lines,
			newLine.option(),
			newLine.option(),
		).select(3);
		return new P.Parser((input, index, state) => {
			let result;
			// parse quote
			result = parser.handler(input, index, state);
			if (!result.success) {
				return result;
			}
			const contents = result.value;
			const quoteIndex = result.index;
			// disallow empty content if single line
			if (contents.length === 1 && contents[0].length === 0) {
				return P.failure();
			}
			// parse inner content
			const contentParser = nest(r.fullParser).many(0);
			result = contentParser.handler(contents.join('\n'), 0, state);
			if (!result.success) {
				return result;
			}
			return P.success(quoteIndex, M.QUOTE(mergeText(result.value)));
		});
	},

	codeBlock: () => {
		const mark = P.str('```');
		return P.seq(
			newLine.option(),
			P.lineBegin,
			mark,
			P.seq(P.notMatch(newLine), P.char).select(1).many(0),
			newLine,
			P.until(P.seq(newLine, mark, P.lineEnd), 1),
			newLine,
			mark,
			P.lineEnd,
			newLine.option(),
		).map(result => {
			const lang = result[3].join('').trim();
			const code = result[5];
			return M.CODE_BLOCK(code, (lang.length > 0 ? lang : null));
		});
	},

	mathBlock: () => {
		const open = P.str('\\[');
		const close = P.str('\\]');
		// 上流の形（行頭の `\[` から行末の `\]` まで）
		const upstream = P.seq(
			newLine.option(),
			P.lineBegin,
			open,
			newLine.option(),
			P.until(P.seq(newLine.option(), close), 1),
			newLine.option(),
			close,
			P.lineEnd,
			newLine.option(),
		).map(result => {
			const formula = result[4];
			return M.MATH_BLOCK(formula);
		});
		// TeX の形: `$$…$$`、行の途中の `\[…\]`、`\begin{環境}…\end{環境}`。
		// 前の改行は 1 つ食い、行末で終わるときは後ろの改行も 1 つ食う（ほかのブロックと同じ扱い）
		const tex = new P.Parser<M.NodeType<'mathBlock'>>((input, index, state) => {
			let start = index;
			const nl = newLine.handler(input, index, state);
			if (nl.success) {
				start = nl.index;
			}
			const match = scanDisplay(input, start);
			if (match == null) {
				return P.failure();
			}
			let end = match.end;
			if (P.lineEnd.handler(input, end, state).success) {
				const after = newLine.handler(input, end, state);
				if (after.success) {
					end = after.index;
				}
			}
			return P.success(end, M.MATH_BLOCK(match.formula, match.delimiter === '$' ? undefined : match.delimiter));
		});
		return P.alt([upstream, tex]);
	},

	centerTag: r => {
		const open = P.str('<center>');
		const close = P.str('</center>');
		return P.seq(
			newLine.option(),
			P.lineBegin,
			open,
			newLine.option(),
			P.manyThen(
				nest(r.inline),
				P.seq(newLine.option(), close),
				P.seq(
					newLine.option(),
					close,
					P.lineEnd,
					newLine.option(),
				),
				1,
			),
		).map(result => {
			return M.CENTER(mergeText(result[4][0]));
		});
	},

	big: r => {
		const mark = P.str('***');
		return seqOrText(
			mark,
			P.seq(P.notMatch(mark), nest(r.inline)).select(1).many(1),
			mark,
		).map(result => {
			if (typeof result === 'string') return result;
			return M.FN('tada', {}, mergeText(result[1]));
		});
	},

	boldAsta: r => {
		const mark = P.str('**');
		return seqOrText(
			mark,
			P.seq(P.notMatch(mark), nest(r.inline)).select(1).many(1),
			mark,
		).map(result => {
			if (typeof result === 'string') return result;
			return M.BOLD(mergeText(result[1]));
		});
	},

	boldTag: r => {
		const open = P.str('<b>');
		const close = P.str('</b>');
		return seqOrText(
			open,
			P.seq(P.notMatch(close), nest(r.inline)).select(1).many(1),
			close,
		).map(result => {
			if (typeof result === 'string') return result;
			return M.BOLD(mergeText(result[1]));
		});
	},

	boldUnder: () => {
		const mark = P.str('__');
		return P.seq(
			mark,
			P.alt([alphaAndNum, space]).many(1),
			mark,
		).map(result => M.BOLD(mergeText(result[1])));
	},

	smallTag: r => {
		const open = P.str('<small>');
		const close = P.str('</small>');
		return seqOrText(
			open,
			P.seq(P.notMatch(close), nest(r.inline)).select(1).many(1),
			close,
		).map(result => {
			if (typeof result === 'string') return result;
			return M.SMALL(mergeText(result[1]));
		});
	},

	italicTag: r => {
		const open = P.str('<i>');
		const close = P.str('</i>');
		return seqOrText(
			open,
			P.seq(P.notMatch(close), nest(r.inline)).select(1).many(1),
			close,
		).map(result => {
			if (typeof result === 'string') return result;
			return M.ITALIC(mergeText(result[1]));
		});
	},

	italicAsta: () => {
		const mark = P.str('*');
		const parser = P.seq(
			mark,
			P.alt([alphaAndNum, space]).many(1),
			mark,
		);
		return new P.Parser((input, index, state) => {
			const result = parser.handler(input, index, state);
			if (!result.success) {
				return P.failure();
			}
			// check before
			if (alphaAndNumBefore(input, index)) {
				return P.failure();
			}
			return P.success(result.index, M.ITALIC(mergeText(result.value[1])));
		});
	},

	italicUnder: () => {
		const mark = P.str('_');
		const parser = P.seq(
			mark,
			P.alt([alphaAndNum, space]).many(1),
			mark,
		);
		return new P.Parser((input, index, state) => {
			const result = parser.handler(input, index, state);
			if (!result.success) {
				return P.failure();
			}
			// check before
			if (alphaAndNumBefore(input, index)) {
				return P.failure();
			}
			return P.success(result.index, M.ITALIC(mergeText(result.value[1])));
		});
	},

	strikeTag: r => {
		const open = P.str('<s>');
		const close = P.str('</s>');
		return seqOrText(
			open,
			P.seq(P.notMatch(close), nest(r.inline)).select(1).many(1),
			close,
		).map(result => {
			if (typeof result === 'string') return result;
			return M.STRIKE(mergeText(result[1]));
		});
	},

	strikeWave: r => {
		const mark = P.str('~~');
		return seqOrText(
			mark,
			P.seq(P.notMatch(P.alt([mark, newLine])), nest(r.inline)).select(1).many(1),
			mark,
		).map(result => {
			if (typeof result === 'string') return result;
			return M.STRIKE(mergeText(result[1]));
		});
	},

	unicodeEmoji: () => {
		const emoji = RegExp(emojiRegex.source);
		return P.regexp(emoji).map(content => {
			// 異体字セレクタ(U+FE0F)の場合は文字として返す
			return content === '\uFE0F' ? content : M.UNI_EMOJI(content);
		});
	},

	plainTag: () => {
		const open = P.str('<plain>');
		const close = P.str('</plain>');
		return P.seq( 
			open,
			newLine.option(),
			P.until(P.seq(newLine.option(), close), 1),
			newLine.option(),
			close,
		).select(2).map(result => M.PLAIN(result));
	},

	fn: r => {
		const fnName = new P.Parser((input, index, state) => {
			const result = P.regexp(/[a-z0-9_]+/i).handler(input, index, state);
			if (!result.success) {
				return result;
			}
			return P.success(result.index, result.value);
		});
		const arg: P.Parser<ArgPair> = P.seq(
			P.regexp(/[a-z0-9_]+/i),
			P.seq(
				P.str('='),
				P.regexp(/[a-z0-9_.-]+/i),
			).select(1).option(),
		).map(result => {
			return {
				k: result[0],
				v: result[1] ?? true,
			};
		});
		const args = P.seq(
			P.str('.'),
			arg.sep(P.str(','), 1),
		).select(1).map(pairs => {
			const result: Args = { };
			for (const pair of pairs) {
				result[pair.k] = pair.v;
			}
			return result;
		});
		const fnClose = P.str(']');
		return seqOrText(
			P.str('$['),
			fnName,
			args.option(),
			P.str(' '),
			P.seq(P.notMatch(fnClose), nest(r.inline)).select(1).many(1),
			fnClose,
		).map(result => {
			if (typeof result === 'string') return result;
			const name = result[1];
			const args: Args = result[2] || {};
			const content = result[4];
			return M.FN(name, args, mergeText(content));
		});
	},

	inlineCode: () => {
		const mark = P.str('`');
		return P.seq(
			mark,
			P.until(P.alt([mark, P.str('´'), newLine]), 1),
			mark,
		).map(result => M.INLINE_CODE(result[1]));
	},

	mathInline: () => {
		const open = P.str('\\(');
		const close = P.str('\\)');
		const upstream = P.seq(
			open,
			P.until(P.alt([close, newLine]), 1),
			close,
		).map(result => M.MATH_INLINE(result[1]));
		// TeX の形: `$…$`。太字の中など文中の位置の `$$…$$` / `\[…\]` / 環境も、区切りを残してここで読む
		const tex = new P.Parser<M.NodeType<'mathInline'>>((input, index, _state) => {
			const match = scanDollarInline(input, index) ?? scanDisplay(input, index);
			if (match == null) {
				return P.failure();
			}
			return P.success(match.end, M.MATH_INLINE(match.formula, match.delimiter));
		});
		return P.alt([upstream, tex]);
	},

	escapedDollar: () => {
		// 数式の外の `\$` は文字の `$`（TeX と同じ）
		return P.str('\\$').map(() => '$');
	},

	mention: () => {
		const parser = P.seq(
			notLinkLabel,
			P.str('@'),
			P.regexp(/[a-z0-9_.-]+/i),
			P.seq(
				P.str('@'),
				P.regexp(/[a-z0-9_.-]+/i),
			).select(1).option(),
		);
		return new P.Parser<M.MfmMention | string>((input, index, state) => {
			let result;
			result = parser.handler(input, index, state);
			if (!result.success) {
				return P.failure();
			}
			// check before (not mention)
			if (alphaAndNumBefore(input, index)) {
				return P.failure();
			}
			let invalidMention = false;
			const resultIndex = result.index;
			const username: string = result.value[2];
			const hostname: string | null = result.value[3];
			// remove [.-] of tail of hostname
			let modifiedHost = hostname;
			if (hostname != null) {
				const trailing = trailingLength(hostname, '.-');
				if (trailing > 0) {
					modifiedHost = hostname.slice(0, (-1 * trailing));
					if (modifiedHost.length === 0) {
						// disallow invalid char only hostname
						invalidMention = true;
						modifiedHost = null;
					}
				}
			}
			// remove [.-] of tail of username
			let modifiedName = username;
			const trailing = trailingLength(username, '.-');
			if (trailing > 0) {
				if (modifiedHost == null) {
					modifiedName = username.slice(0, (-1 * trailing));
				} else {
					// cannnot to remove tail of username if exist hostname
					invalidMention = true;
				}
			}
			// disallow [.-] of head of username
			if (modifiedName.length === 0 || /^[.-]/.test(modifiedName)) {
				invalidMention = true;
			}
			// disallow [.-] of head of hostname
			if (modifiedHost != null && /^[.-]/.test(modifiedHost)) {
				invalidMention = true;
			}
			// generate a text if mention is invalid
			if (invalidMention) {
				return P.success(resultIndex, input.slice(index, resultIndex));
			}
			const acct = modifiedHost != null ? `@${modifiedName}@${modifiedHost}` : `@${modifiedName}`;
			return P.success(index + acct.length, M.MENTION(modifiedName, modifiedHost, acct));
		});
	},

	hashtag: () => {
		const mark = P.str('#');
		const hashTagChar = P.seq(
			P.notMatch(P.alt([P.regexp(/[ \u3000\t.,!?'"#:/[\]【】()「」（）<>]/), space, newLine])),
			P.char,
		).select(1);
		const innerItem: P.Parser<unknown> = P.lazy(() => P.alt([
			P.seq(
				P.str('('), nest(innerItem, hashTagChar).many(0), P.str(')'),
			),
			P.seq(
				P.str('['), nest(innerItem, hashTagChar).many(0), P.str(']'),
			),
			P.seq(
				P.str('「'), nest(innerItem, hashTagChar).many(0), P.str('」'),
			),
			P.seq(
				P.str('（'), nest(innerItem, hashTagChar).many(0), P.str('）'),
			),
			hashTagChar,
		]));
		const parser = P.seq( 
			notLinkLabel,
			mark,
			innerItem.many(1).text(),
		).select(2);
		return new P.Parser((input, index, state) => {
			const result = parser.handler(input, index, state);
			if (!result.success) {
				return P.failure();
			}
			// check before
			if (alphaAndNumBefore(input, index)) {
				return P.failure();
			}
			const resultIndex = result.index;
			const resultValue = result.value;
			// disallow number only
			if (/^[0-9]+$/.test(resultValue)) {
				return P.failure();
			}
			return P.success(resultIndex, M.HASHTAG(resultValue));
		});
	},

	emojiCode: () => {
		const side = P.notMatch(P.regexp(/[a-z0-9]/i));
		const mark = P.str(':');
		return P.seq( 
			P.alt([P.lineBegin, side]),
			mark,
			P.regexp(/[a-z0-9_+-]+/i),
			mark,
			P.alt([P.lineEnd, side]),
		).select(2).map(name => M.EMOJI_CODE(name));
	},

	link: r => {
		const labelInline = new P.Parser((input, index, state) => {
			state.linkLabel = true;
			const result = r.inline.handler(input, index, state);
			state.linkLabel = false;
			return result;
		});
		const closeLabel = P.str(']');
		const afterLabel = P.seq(
			closeLabel,
			P.str('('),
			P.alt([r.urlAlt, r.url]),
			P.str(')'),
		).select(2);
		// fail on an invalid url (a string) so that `manyThen` caches the failure
		const afterLabelUrl = new P.Parser<M.MfmUrl>((input, index, state) => {
			const result = afterLabel.handler(input, index, state);
			if (!result.success || typeof result.value === 'string') {
				return P.failure();
			}
			return P.success(result.index, result.value);
		});
		return P.seq(
			notLinkLabel,
			P.alt([P.str('?['), P.str('[')]),
			P.manyThen(
				nest(labelInline),
				P.alt([closeLabel, newLine]),
				afterLabelUrl,
				1,
			),
		).map(result => {
			const silent = (result[1] === '?[');
			const [label, url] = result[2];
			return M.LINK(silent, url.props.url, mergeText(label));
		});
	},

	url: () => {
		const urlChar = P.regexp(/[.,a-z0-9_/:%#@$&?!~=+-]/i);
		const innerItem: P.Parser<unknown> = P.lazy(() => P.alt([
			P.seq(
				P.str('('), nest(innerItem, urlChar).many(0), P.str(')'),
			),
			P.seq(
				P.str('['), nest(innerItem, urlChar).many(0), P.str(']'),
			),
			urlChar,
		]));
		const parser = P.seq(
			notLinkLabel,
			P.regexp(/https?:\/\//),
			innerItem.many(1).text(),
		);
		return new P.Parser<M.MfmUrl | string>((input, index, state) => {
			let result;
			result = parser.handler(input, index, state);
			if (!result.success) {
				return P.failure();
			}
			const resultIndex = result.index;
			let modifiedIndex = resultIndex;
			const schema: string = result.value[1];
			let content: string = result.value[2];
			// remove the ".," at the right end
			const trailing = trailingLength(content, '.,');
			if (trailing > 0) {
				modifiedIndex -= trailing;
				content = content.slice(0, (-1 * trailing));
				if (content.length === 0) {
					return P.success(resultIndex, input.slice(index, resultIndex));
				}
			}
			return P.success(modifiedIndex, M.N_URL(schema + content, false));
		});
	},

	urlAlt: () => {
		const open = P.str('<');
		const close = P.str('>');
		const parser = P.seq(
			notLinkLabel,
			open,
			P.regexp(/https?:\/\//),
			P.until(P.alt([close, space]), 1),
			close,
		).text();
		return new P.Parser((input, index, state) => {
			const result = parser.handler(input, index, state);
			if (!result.success) {
				return P.failure();
			}
			const text = result.value.slice(1, (result.value.length - 1));
			return P.success(result.index, M.N_URL(text, true));
		});
	},

	search: () => {
		const button = P.alt([
			P.regexp(/\[(検索|search)\]/i),
			P.regexp(/(検索|search)/i),
		]);
		return P.seq(
			newLine.option(),
			P.lineBegin,
			P.until(P.alt([
				newLine,
				P.seq(space, button, P.lineEnd),
			]), 1),
			space,
			button,
			P.lineEnd,
			newLine.option(),
		).map(result => {
			const query = result[2];
			return M.SEARCH(query, `${query}${result[3]}${result[4]}`);
		});
	},

	text: () => P.char,
});
