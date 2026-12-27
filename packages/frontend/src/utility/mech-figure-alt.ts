/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 本文の図から作った画像の、代替テキストの形（Mech-Misskey で追加。2026.12.0-mech.9）。
// 添付の一覧（MkMediaList.vue）がいつも読むので、図の目録や描く側はここから引かない

import * as mfm from 'mfm-js';
import type * as Misskey from 'misskey-js';
import { MFM_TAGS } from '@@/js/const.js';

/** サーバーが受け取る代替テキストの長さの上限 */
export const FIGURE_ALT_MAX = 512;
/** 画像の大きさの上限 [px] */
export const FIGURE_MAX_WIDTH = 960;
export const FIGURE_MAX_HEIGHT = 2048;
/** 図の名前に使う長さ */
const TITLE_MAX = 80;

/** 図になる独自の MFM の名前。MFM_TAGS では、本家の名前のあとに並んでいる */
const FIGURE_NAMES: ReadonlySet<string> = new Set(MFM_TAGS.slice(MFM_TAGS.indexOf('naca')));

export type FigureAltLang = 'ja' | 'en';

// 前に付けた画像を見分けるのに使うので、文を変えるときは前の形も読めるように残す（文言のファイルに置かないのも同じ理由）
const HEAD = {
	ja: (title: string) => `本文の図「${title}」の画像です。元の MFM: `,
	en: (title: string) => `Image of the figure “${title}” in this note. MFM source: `,
};
const CUT = {
	ja: (total: number, shown: number) => `…（全 ${total} 文字のうち、はじめの ${shown} 文字）`,
	en: (total: number, shown: number) => `… (the first ${shown} of ${total} characters)`,
};
const HEAD_PATTERN = /^(?:本文の図「.{1,80}?」の画像です。元の MFM: |Image of the figure “.{1,80}?” in this note\. MFM source: )(?=\$\[)/;
const CUT_JA = /…（全 (\d{1,7}) 文字のうち、はじめの (\d{1,3}) 文字）$/;
const CUT_EN = /… \(the first (\d{1,3}) of (\d{1,7}) characters\)$/;

/** 図の名前と元の MFM から代替テキストを作る。収まらない MFM は途中までにして、全体の長さを書く */
export function buildFigureAlt(title: string, source: string, lang: FigureAltLang): string {
	const name = title.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) || '-';
	const head = HEAD[lang](name);
	if (head.length + source.length <= FIGURE_ALT_MAX) return head + source;
	let shown = FIGURE_ALT_MAX - head.length - CUT[lang](source.length, 999).length;
	// 絵文字などの 2 つ組の途中では切らない
	if (/[\uD800-\uDBFF]/.test(source.charAt(shown - 1))) shown--;
	return head + source.slice(0, shown) + CUT[lang](source.length, shown);
}

/** 添付するときのファイルの名前 */
export function figureFileName(name: string): string {
	return `${name}.png`;
}

export type FigureAlt = {
	/** 代替テキストに書かれた MFM（長いときは、はじめの部分だけ） */
	source: string;
	/** 元の MFM の長さ */
	length: number;
};

/** 代替テキストから、書かれた MFM を取り出す。決まった形でなければ null */
export function parseFigureAlt(comment: string | null | undefined): FigureAlt | null {
	if (comment == null) return null;
	const head = HEAD_PATTERN.exec(comment);
	if (head == null) return null;
	const rest = comment.slice(head[0].length);
	const ja = CUT_JA.exec(rest);
	const en = ja == null ? CUT_EN.exec(rest) : null;
	const cut = ja != null ? { index: ja.index, total: Number(ja[1]), shown: Number(ja[2]) } : en != null ? { index: en.index, total: Number(en[2]), shown: Number(en[1]) } : null;
	if (cut == null) return { source: rest, length: rest.length };
	if (cut.shown !== cut.index || cut.total <= cut.shown) return null;
	return { source: rest.slice(0, cut.index), length: cut.total };
}

/** その代替テキストが、この MFM の図のものか */
export function isAltOf(alt: FigureAlt, source: string): boolean {
	return source.length === alt.length && source.startsWith(alt.source);
}

/** 中の図を、小さくも薄くもしない書き方。ほかの関数（scale・position・色など）は、図を見えなくできる */
const HARMLESS_FNS: ReadonlySet<string> = new Set(['x2', 'x3', 'x4']);

/**
 * 本文の中で、読める形で図として描かれる独自の MFM の文。コードと <plain> の中と、図の中身は見ない。
 * <small> と二重の引用も、重ねると図が見えなくなるので見ない
 */
export function drawnFigureSources(text: string): string[] {
	const found = new Set<string>();
	const visit = (nodes: readonly mfm.MfmNode[], quoted = false) => {
		for (const node of nodes) {
			if (node.type === 'plain' || node.type === 'inlineCode' || node.type === 'blockCode' || node.type === 'small') continue;
			if (node.type === 'quote' && quoted) continue;
			if (node.type === 'fn' && FIGURE_NAMES.has(node.props.name)) {
				found.add(mfm.toString([node]));
				continue;
			}
			if (node.type === 'fn' && !HARMLESS_FNS.has(node.props.name)) continue;
			if (node.children != null) visit(node.children, quoted || node.type === 'quote');
		}
	};
	if (text.includes('$[')) visit(mfm.parse(text));
	return [...found];
}

/**
 * 帯にたたむ画像の id。代替テキスト・種類・名前・大きさが「図を画像で添付」の作る形で、代替テキストの MFM が本文か CW に同じ形であるものだけ。
 * 閲覧注意の画像は、覆いが見えるように、たたまずに今までどおり出す
 */
export function foldedFigureIds(files: readonly Misskey.entities.DriveFile[], note: { text?: string | null; cw?: string | null } | null | undefined): ReadonlySet<string> {
	const ids = new Set<string>();
	if (note == null) return ids;
	let sources: string[] | null = null;
	for (const file of files) {
		if (file.type !== 'image/png' || file.isSensitive) continue;
		const { width, height } = file.properties;
		if (width == null || height == null || width > FIGURE_MAX_WIDTH || height > FIGURE_MAX_HEIGHT) continue;
		const alt = parseFigureAlt(file.comment);
		if (alt == null || file.name !== figureFileName(/^\$\[(\w*)/.exec(alt.source)?.[1] ?? '')) continue;
		sources ??= [note.text, note.cw].flatMap(t => t == null ? [] : drawnFigureSources(t));
		if (sources.some(s => isAltOf(alt, s))) ids.add(file.id);
	}
	return ids;
}
