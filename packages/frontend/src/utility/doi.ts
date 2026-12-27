/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// DOI から書誌を調べて、本文に入れる形にする（Mech-Misskey で追加。2026.12.0-mech.9）。
// 問い合わせは利用者が押したときだけ、見ている人のブラウザから直接行う。画面は MkMechDoiDialog.vue

import { miLocalStorage } from '@/local-storage.js';

/** 1 回の問い合わせを打ち切るまでの時間 [ms] */
export const DOI_TIMEOUT = 10_000;
/** 返事の大きさの上限 [バイト] */
export const DOI_MAX_BYTES = 512 * 1024;
/** 問い合わせを始める間隔 [ms] */
export const DOI_INTERVAL = 1000;
/** この人数からは、はじめの 3 人だけを出す */
const AUTHORS_FEW = 3;
const AUTHORS_MANY = 7;

const DOI_MAX_LENGTH = 256;
const FIELD_MAX = 500;
/** 印を外す前に見る長さ */
const RAW_MAX = 4000;

/** 書誌。分からない欄は空 */
export type Reference = {
	authors: string;
	title: string;
	journal: string;
	volume: string;
	issue: string;
	pages: string;
	year: string;
};

export const EMPTY_REFERENCE: Readonly<Reference> = { authors: '', title: '', journal: '', volume: '', issue: '', pages: '', year: '' };

//#region DOI の読み取り

/** 入力（10.…、doi:…、https://doi.org/…）から DOI を取り出す。読めなければ null */
export function parseDoi(input: string): string | null {
	let s = input.trim();
	const url = /^(?:https?:\/\/)?(?:dx\.|www\.)?doi\.org\/([^?#]*)/i.exec(s);
	if (url != null) {
		try {
			s = decodeURIComponent(url[1]);
		} catch {
			return null;
		}
	} else {
		s = s.replace(/^doi\s*[:：]\s*/i, '');
	}
	// 文の終わりの句読点が付いたまま貼られることがある
	// 長すぎるものは先に断る。この正規表現は、記号の並びの長さの 2 乗だけ時間が掛かる
	if (s.length > DOI_MAX_LENGTH * 2) return null;
	s = s.replace(/[.,、。]+$/, '');
	if (s.length > DOI_MAX_LENGTH || !/^10\.\d{4,9}(?:\.\d+)*\/\S+$/.test(s)) return null;
	// 目に見えない文字の入ったものは断る
	if (/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u.test(s)) return null;
	return s;
}

function percent(c: string): string {
	return `%${c.charCodeAt(0).toString(16).toUpperCase()}`;
}

/** DOI のリンク。`;` や `<` やかっこの入った DOI でも、MFM の URL として最後まで読まれる形にする */
export function doiUrl(doi: string): string {
	return `https://doi.org/${encodeURIComponent(doi).replace(/%2F/g, '/').replace(/[!'()*~]/g, percent)}`;
}

//#endregion

//#region 返事の読み取り

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', ndash: '–', mdash: '—' };

function decodeEntities(s: string): string {
	return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,6}));/gi, (all: string, hex?: string, dec?: string, name?: string) => {
		if (name != null) return ENTITIES[name.toLowerCase()] ?? all;
		const code = hex != null ? parseInt(hex, 16) : Number(dec);
		return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
	});
}

/** 同じ式がもう一度 TeX で入っている所は、中身ごと外す */
function stripTags(s: string): string {
	return s
		.replace(/<((?:mml:)?annotation(?:-xml)?|tex-math)\b[^<>]*>[^<]*<\/\1\s*>/gi, '')
		.replace(/<!--[^<>]*-->/g, '')
		.replace(/<\/?[a-z][^<>]*>/gi, '');
}

/** 文字の向きを変える制御文字。あとに続く本文の並びまで変わる */
const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** 返事の文字から、タグと MathML の印・文字参照・改行・向きを変える制御文字を外す */
export function cleanText(value: unknown): string {
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	if (typeof value !== 'string') return '';
	const text = stripTags(decodeEntities(stripTags(value.slice(0, RAW_MAX))));
	return text.replace(DIRECTION_MARKS, '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, FIELD_MAX).trim();
}

function first(value: unknown): string {
	return cleanText(Array.isArray(value) ? value.find(v => cleanText(v) !== '') : value);
}

/** 名は頭文字にする（Jean-Paul → J.-P.）。漢字・かな・ハングルの名前は姓名の順でそのまま出す */
function personName(family: string, given: string): string {
	if (given === '') return family;
	if (family === '') return given;
	if (/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u.test(family + given)) return `${family} ${given}`;
	const initials = given.split(/[\s.]+/).filter(w => w !== '')
		.map(w => w.split(/[-‐‑]/).filter(p => p !== '').map(p => `${[...p][0].toUpperCase()}.`).join('-'))
		.filter(w => w !== '').join(' ');
	return `${initials} ${family}`.trim();
}

/** 著者の並び。others は 7 人以上のときに付ける語（ほか） */
function authorList(value: unknown, others: string): string {
	if (!Array.isArray(value)) return '';
	const names: string[] = [];
	let count = 0;
	for (const author of value) {
		if (author == null || typeof author !== 'object') continue;
		const a = author as Record<string, unknown>;
		const name = personName(cleanText(a.family), cleanText(a.given)) || cleanText(a.name) || cleanText(a.literal);
		if (name === '') continue;
		count++;
		if (names.length < AUTHORS_MANY) names.push(name);
	}
	return count >= AUTHORS_MANY ? `${names.slice(0, AUTHORS_FEW).join(', ')} ${others}` : names.join(', ');
}

function yearOf(record: Record<string, unknown>): string {
	for (const key of ['issued', 'published', 'published-print', 'published-online']) {
		const date = record[key] as { 'date-parts'?: unknown } | null | undefined;
		const parts = date?.['date-parts'];
		const year = Array.isArray(parts) && Array.isArray(parts[0]) ? Number(parts[0][0]) : NaN;
		if (Number.isInteger(year) && year >= 1000 && year <= 9999) return String(year);
	}
	return '';
}

/** Crossref の message か CSL-JSON を書誌にする。読める欄が 1 つも無ければ null */
export function readReference(value: unknown, others: string): Reference | null {
	if (value == null || typeof value !== 'object' || Array.isArray(value)) return null;
	const r = value as Record<string, unknown>;
	const reference: Reference = {
		authors: authorList(r.author, others),
		title: first(r.title),
		journal: first(r['container-title']) || cleanText(r.publisher),
		volume: cleanText(r.volume),
		issue: cleanText(r.issue),
		pages: cleanText(r.page) || cleanText(r['article-number']) || cleanText(r.number),
		year: yearOf(r),
	};
	return reference.title === '' && reference.authors === '' ? null : reference;
}

//#endregion

//#region 問い合わせ

type DoiSource = {
	host: string;
	url: (doi: string) => string;
	/** 返事の中の、書誌の入っている所 */
	record: (json: unknown) => unknown;
};

/** 問い合わせ先。前から順に聞き、404 のときだけ次へ進む。ブラウザから呼べない所は、その 1 行を消せば外れる */
export const DOI_SOURCES: readonly DoiSource[] = [
	{ host: 'api.crossref.org', url: doi => `https://api.crossref.org/works/${encodeURIComponent(doi)}`, record: json => (json as { message?: unknown } | null)?.message },
	{ host: 'citation.doi.org', url: doi => `https://citation.doi.org/metadata?doi=${encodeURIComponent(doi)}`, record: json => json },
];

/** wait: 混んでいる（429・503）、unreachable: つながらない・ブラウザから呼べない、unreadable: 返事が読めない */
export type DoiError = 'busy' | 'notFound' | 'wait' | 'timeout' | 'tooLarge' | 'unreachable' | 'unreadable' | 'aborted';

class DoiFailure extends Error {
	constructor(public code: DoiError) {
		super(code);
	}
}

async function readLimited(res: Response): Promise<string> {
	if (Number(res.headers.get('content-length')) > DOI_MAX_BYTES) {
		await res.body?.cancel();
		throw new DoiFailure('tooLarge');
	}
	if (res.body == null) return '';
	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let total = 0;
	let text = '';
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		total += value.byteLength;
		if (total > DOI_MAX_BYTES) {
			await reader.cancel();
			throw new DoiFailure('tooLarge');
		}
		text += decoder.decode(value, { stream: true });
	}
}

/** 1 か所に聞く。見つからなければ（404）null */
async function ask(source: DoiSource, doi: string, signal: AbortSignal): Promise<{ record: unknown } | null> {
	const controller = new AbortController();
	const stop = () => controller.abort();
	signal.addEventListener('abort', stop, { once: true });
	let timedOut = false;
	const timer = window.setTimeout(() => {
		timedOut = true;
		stop();
	}, DOI_TIMEOUT);
	try {
		// ヘッダーを足すと事前の確認（preflight）が増えるので、何も付けない。ほかの所へ転送されたら、追わずにやめる
		const res = await window.fetch(source.url(doi), { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal });
		if (!res.ok) {
			await res.body?.cancel();
			if (res.status === 404) return null;
			throw new DoiFailure(res.status === 429 || res.status === 503 ? 'wait' : 'unreachable');
		}
		const text = await readLimited(res);
		try {
			return { record: source.record(JSON.parse(text)) };
		} catch {
			throw new DoiFailure('unreadable');
		}
	} catch (err) {
		if (signal.aborted) throw new DoiFailure('aborted');
		if (timedOut) throw new DoiFailure('timeout');
		throw err instanceof DoiFailure ? err : new DoiFailure('unreachable');
	} finally {
		window.clearTimeout(timer);
		signal.removeEventListener('abort', stop);
	}
}

let asking = false;
let lastAsked = -Infinity;

/** 前の問い合わせから 1 秒空ける */
function waitTurn(signal: AbortSignal): Promise<void> {
	const rest = lastAsked + DOI_INTERVAL - Date.now();
	if (rest <= 0) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const timer = window.setTimeout(() => {
			signal.removeEventListener('abort', stop);
			resolve();
		}, rest);
		const stop = () => {
			window.clearTimeout(timer);
			reject(new DoiFailure('aborted'));
		};
		signal.addEventListener('abort', stop, { once: true });
	});
}

/** DOI の書誌を調べる。1 度に 1 件だけで、失敗しても自動ではやり直さない */
export async function lookupDoi(doi: string, options: { others: string; signal?: AbortSignal }): Promise<{ reference: Reference } | { error: DoiError }> {
	if (asking) return { error: 'busy' };
	asking = true;
	const signal = options.signal ?? new AbortController().signal;
	try {
		for (const source of DOI_SOURCES) {
			await waitTurn(signal);
			if (signal.aborted) return { error: 'aborted' };
			lastAsked = Date.now();
			const found = await ask(source, doi, signal);
			if (found == null) continue;
			const reference = readReference(found.record, options.others);
			return reference == null ? { error: 'unreadable' } : { reference };
		}
		return { error: 'notFound' };
	} catch (err) {
		return { error: err instanceof DoiFailure ? err.code : 'unreachable' };
	} finally {
		asking = false;
	}
}

//#endregion

//#region 外へ送ることの確認

const CONSENT_KEY = 'miux:mechDoiConsent';

/** 送り先。確認の文に出す。送り先が変わったら、もう一度確認する */
export function doiHosts(): string[] {
	return DOI_SOURCES.map(s => s.host);
}

export function hasDoiConsent(): boolean {
	try {
		return miLocalStorage.getItem(CONSENT_KEY) === doiHosts().join(' ');
	} catch {
		return false;
	}
}

export function saveDoiConsent(): void {
	try {
		miLocalStorage.setItem(CONSENT_KEY, doiHosts().join(' '));
	} catch {
		// 保存できない端末では、次も確認する
	}
}

//#endregion

//#region 本文に入れる形

/** <plain> の中に入れる文。改行と閉じのタグを外す（外したあとにできる閉じのタグも） */
export function plainSafe(text: string): string {
	let s = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');
	while (/<\/?plain>/i.test(s)) s = s.replace(/<\/?plain>/gi, '');
	return s.replace(/\s+/g, ' ').trim();
}

/** 著者, "題名," 誌名, 巻(号), ページ, 年 */
export function formatReference(reference: Reference): string {
	const r = Object.fromEntries(Object.entries(reference).map(([k, v]) => [k, v.trim()])) as Reference;
	// 題名のあとの読点は引用符の中に置く。? や ! で終わる題名には付けない
	const title = r.title.replace(/[.,]+$/, '');
	const quoted = title === '' ? '' : /[?!？！]$/.test(title) ? `"${title}"` : `"${title},"`;
	const volume = r.volume + (r.issue !== '' ? `(${r.issue})` : '');
	const tail = [r.journal, volume, r.pages, r.year].filter(s => s !== '').join(', ');
	return [r.authors !== '' ? `${r.authors},` : '', quoted, tail !== '' ? `${tail},` : ''].filter(s => s !== '').join(' ');
}

/** 本文に入れる文字。書誌の文字は <plain> で囲んで MFM として読まれないようにし、リンクは入力した DOI から作る */
export function referenceMfm(reference: Reference, doi: string | null): string {
	let text = plainSafe(formatReference(reference));
	if (doi == null) {
		text = text.replace(/,("?)$/, '$1');
		return text === '' ? '' : `<plain>${text}</plain>`;
	}
	const link = `doi: ${doiUrl(doi)}`;
	return text === '' ? link : `<plain>${text}</plain> ${link}`;
}

//#endregion
