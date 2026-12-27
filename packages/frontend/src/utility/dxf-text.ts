/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// DXF の文字（文字コードと、TEXT・MTEXT の中の書式の記号）の読み取り（Mech-Misskey で追加。mech.16）

/** 1 行の文字の上限。超えた分は … にする */
export const DXF_TEXT_MAX_LENGTH = 1000;
/** 1 行のために読む、もとの字数の上限。文字 1 つを書く記号は、長くて 8 字（\M+nXXXX） */
const MAX_LINE_SOURCE = DXF_TEXT_MAX_LENGTH * 8;
/** MTEXT 1 つの行の上限 */
export const DXF_MTEXT_MAX_LINES = 200;

/** $DWGCODEPAGE の名前を TextDecoder の名前にする。知らないものは null */
export function dxfEncoding(codepage: string): string | null {
	const m = /^(?:ansi_|dos|cp)?(\d+)$/i.exec(codepage.trim());
	if (m == null) return /^utf-?8$/i.test(codepage.trim()) ? 'utf-8' : null;
	const n = Number(m[1]);
	if (n === 932) return 'shift_jis';
	if (n === 936) return 'gbk';
	if (n === 949) return 'euc-kr';
	if (n === 950) return 'big5';
	if (n === 874 || (n >= 1250 && n <= 1258)) return `windows-${n}`;
	return n === 65001 ? 'utf-8' : null;
}

function headerValue(head: string, name: string): string | null {
	const i = head.indexOf(name);
	if (i < 0) return null;
	const m = /^[^\r\n]*\r?\n[^\r\n]*\r?\n([^\r\n]*)/.exec(head.slice(i, i + 400));
	return m == null ? null : m[1].trim();
}

function countBroken(s: string): number {
	let n = 0;
	for (let i = s.indexOf('\ufffd'); i >= 0; i = s.indexOf('\ufffd', i + 1)) n++;
	return n;
}

/**
 * バイト列を文字にする。AutoCAD 2007（AC1021）からは UTF-8、それより前は $DWGCODEPAGE の文字コード。
 * 宣言と中身が違うファイルがあるので、UTF-8 として正しく読めればそれを使い、だめなら読めない字の少ないほうにする
 */
export function decodeDxf(data: Uint8Array): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(data);
	} catch {
		// UTF-8 ではない
	}
	const head = new TextDecoder('windows-1252').decode(data.subarray(0, 65536));
	const encoding = dxfEncoding(headerValue(head, '$DWGCODEPAGE') ?? '') ?? 'shift_jis';
	const utf8 = new TextDecoder('utf-8').decode(data);
	if (encoding === 'utf-8') return utf8;
	const local = new TextDecoder(encoding).decode(data);
	const version = /^AC(\d{4})$/.exec(headerValue(head, '$ACADVER') ?? '');
	if (version != null && Number(version[1]) >= 1021) return countBroken(utf8) <= countBroken(local) ? utf8 : local;
	return local;
}

const MULTIBYTE = ['', 'shift_jis', 'big5', 'euc-kr', '', 'gbk'];
const decoders = new Map<string, TextDecoder>();

function decoderOf(encoding: string): TextDecoder {
	let d = decoders.get(encoding);
	if (d == null) {
		d = new TextDecoder(encoding);
		decoders.set(encoding, d);
	}
	return d;
}

/** \U+XXXX と \M+nXXXX（文字コードを番号で書いたもの）を文字にする */
function decodeEscapes(s: string): string {
	return s
		.replace(/\\U\+([0-9a-f]{4})/gi, (all, h: string) => String.fromCharCode(parseInt(h, 16)))
		.replace(/\\M\+([1-5])([0-9a-f]{4})/gi, (all, n: string, h: string) => {
			const encoding = MULTIBYTE[Number(n)];
			if (encoding === '') return '\ufffd';
			const v = parseInt(h, 16);
			return decoderOf(encoding).decode(v < 256 ? new Uint8Array([v]) : new Uint8Array([v >> 8, v & 255]));
		});
}

/** %%d（°）・%%p（±）・%%c（⌀）・%%nnn。下線などの指定（%%u・%%o・%%k）は除く */
function decodePercent(s: string): string {
	return s.replace(/%%(\d{3}|[a-z%])/gi, (all, k: string) => {
		switch (k.toLowerCase()) {
			case 'd': return '°';
			case 'p': return '±';
			case 'c': return '⌀';
			case '%': return '%';
			case 'u': case 'o': case 'k': return '';
			default: return /^\d/.test(k) ? String.fromCharCode(Number(k)) : all;
		}
	});
}

function clean(s: string): string {
	// ^I はタブ、^J は改行など。制御文字は空白にする
	const out = s.replace(/\^[IJM]/g, ' ').replace(/\^ /g, '^').replace(/[\u0000-\u001f\u007f]/g, ' ');
	return out.length > DXF_TEXT_MAX_LENGTH ? `${out.slice(0, DXF_TEXT_MAX_LENGTH)}…` : out;
}

/** TEXT・ATTRIB の文字 */
export function plainText(s: string): string {
	// 1 行に収まらない分は、記号を文字にする前に落とす
	const out = clean(decodePercent(decodeEscapes(s.slice(0, MAX_LINE_SOURCE))));
	return s.length > MAX_LINE_SOURCE && out.length <= DXF_TEXT_MAX_LENGTH ? `${out}…` : out;
}

/** MTEXT の文字を、書式の指定を除いて行に分ける */
export function mtextLines(src: string): string[] {
	const s = decodeEscapes(src.slice(0, DXF_TEXT_MAX_LENGTH * DXF_MTEXT_MAX_LINES));
	const lines: string[] = [];
	let cur = '';
	/** cur の最後の字 */
	let last = '';
	let i = 0;
	const add = (t: string) => {
		// 1 行に収まらない分は落とす
		if (t === '' || cur.length > MAX_LINE_SOURCE) return;
		cur += t;
		last = t[t.length - 1];
	};
	const flush = () => {
		lines.push(clean(decodePercent(cur)));
		cur = '';
		last = '';
	};
	while (i < s.length && lines.length < DXF_MTEXT_MAX_LINES) {
		const c = s[i];
		if (c === '{' || c === '}') {
			i++;
		} else if (c !== '\\') {
			add(c);
			i++;
		} else {
			const k = s[i + 1] ?? '';
			i += 2;
			switch (k) {
				case 'P': case 'N': case 'X': flush(); break;
				case '~': add(' '); break;
				case '\\': case '{': case '}': add(k); break;
				case 'L': case 'l': case 'O': case 'o': case 'K': case 'k': break;
				case 'S': {
					// 分数と公差: \S上^下; \S上/下; \S上#下;
					const end = s.indexOf(';', i);
					const body = s.slice(i, end < 0 ? s.length : end);
					const cut = body.search(/[\^#/]/);
					// 「3 1/2」や「110 +0.1 -0.1」のように、前の字と離す
					if (/\S/.test(last)) add(' ');
					add(cut < 0 ? body : `${body.slice(0, cut).trimEnd()}${body[cut] === '^' ? ' ' : '/'}${body.slice(cut + 1).trimStart()}`);
					i = end < 0 ? s.length : end + 1;
					break;
				}
				case 'A': case 'C': case 'c': case 'F': case 'f': case 'H': case 'Q': case 'T': case 'W': case 'p': {
					const end = s.indexOf(';', i);
					i = end < 0 ? s.length : end + 1;
					break;
				}
				default: add(k);
			}
		}
	}
	if (cur !== '' || lines.length === 0) flush();
	return lines;
}

/** 全角の字か（幅の見積もりに使う） */
function isWide(code: number): boolean {
	return code >= 0x1100 && (code <= 0x115f || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6));
}

/** 文字の高さ（大文字の高さ）を 1 としたときの、行の幅の見積もり */
export function textWidth(s: string): number {
	let w = 0;
	for (let i = 0; i < s.length; i++) w += isWide(s.charCodeAt(i)) ? 1.39 : 0.78;
	return w;
}

/** 幅 max に収まるように折り返す（欧文は空白で、全角は字の間で） */
export function wrapText(s: string, max: number): string[] {
	if (!(max > 0) || textWidth(s) <= max * 1.05) return [s];
	const words = s.match(/[\u2e80-\ufaff\uff00-\uffef]|[^\s\u2e80-\ufaff\uff00-\uffef]+\s*|\s+/g) ?? [s];
	const out: string[] = [];
	let cur = '';
	let w = 0;
	for (const word of words) {
		const ww = textWidth(word.trimEnd());
		if (cur !== '' && w + ww > max * 1.05) {
			out.push(cur.trimEnd());
			if (out.length >= DXF_MTEXT_MAX_LINES) return out;
			cur = '';
			w = 0;
		}
		cur += word;
		w += textWidth(word);
	}
	if (cur.trim() !== '') out.push(cur.trimEnd());
	return out;
}
