/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの書きかけの保存（Mech-Misskey で追加。2026.12.0-mech.9）。
// 書きかけは端末に 1 つなので、2 つのタブで開くと取り合いになる。書く前に見比べ、別のタブが保存した内容は消さずに取り分けておく

import { isBlankNotebook, parseNotebook } from '@/utility/notebook-file.js';
import { miLocalStorage } from '@/local-storage.js';
import { genId } from '@/utility/id.js';

export const NOTEBOOK_STORAGE_KEY = 'miux:mechNotebook';
/** 最後に保存した編集（タブとノートブックの組）の印 */
const WRITER_KEY = 'miux:mechNotebookWriter';
/** 取り分けた内容 */
export const NOTEBOOK_KEPT_KEY = 'miux:mechNotebookKept';
/** 読めなかった保存の退避先（空のノートブックで上書きして消さないため） */
const UNREADABLE_KEY = 'miux:mechNotebookUnreadable';
/** 取り分ける数の上限（1 つ 64 KB まで）。超えたときに消えるもの（trimKept）は、画面の文（_mech._notebook.otherTab）に数を書いて知らせている */
export const NOTEBOOK_KEPT_MAX = 5;

/** 取り分けた内容。id は編集の印、at は取り分けた時刻 */
export type KeptNotebook = { id: string; at: number; json: string };

export function readKept(): KeptNotebook[] {
	try {
		const list = JSON.parse(miLocalStorage.getItem(NOTEBOOK_KEPT_KEY) ?? '[]') as unknown;
		if (!Array.isArray(list)) return [];
		return list.filter((k): k is KeptNotebook => typeof k?.id === 'string' && typeof k.at === 'number' && typeof k.json === 'string');
	} catch {
		return [];
	}
}

function titleOf(json: string): string {
	const read = parseNotebook(json);
	return read.ok ? read.book.title.trim() : '';
}

/** 上限を超えた分を外す。同じ題の新しいものがある、いちばん古いものから。無ければ古い順（1 つのノートブックの古い版が並んで、ほかを追い出さないように） */
function trimKept(list: readonly KeptNotebook[]): KeptNotebook[] {
	const out = list.slice();
	while (out.length > NOTEBOOK_KEPT_MAX) {
		const titles = out.map(k => titleOf(k.json));
		out.splice(Math.max(0, titles.findIndex((t, i) => t !== '' && titles.lastIndexOf(t) > i)), 1);
	}
	return out;
}

function writeKept(list: readonly KeptNotebook[]): void {
	if (list.length === 0) miLocalStorage.removeItem(NOTEBOOK_KEPT_KEY);
	else miLocalStorage.setItem(NOTEBOOK_KEPT_KEY, JSON.stringify(trimKept(list)));
}

/** 同じ編集の前の内容と入れ替えて足す（続けて変えたものが、いくつも並ばないように） */
function withKept(list: readonly KeptNotebook[], id: string, json: string): KeptNotebook[] {
	return [...list.filter(k => k.id !== id && k.json !== json), { id, at: Date.now(), json }];
}

export function dropKept(json: string): void {
	writeKept(readKept().filter(k => k.json !== json));
}

/**
 * 保存してある文字列を読む。読めないものは別の鍵に移して残す。
 * 端末に書けなくて移せなければ、json は null にする（保存するときに、知らない内容として、もう一度移してから書く）。
 * writer は、それを保存した編集の印
 */
export function loadNotebook(): { json: string | null; writer: string | null; read: ReturnType<typeof parseNotebook> | null } {
	const json = miLocalStorage.getItem(NOTEBOOK_STORAGE_KEY);
	const writer = miLocalStorage.getItem(WRITER_KEY);
	if (json == null) return { json, writer, read: null };
	const read = parseNotebook(json);
	if (!read.ok) {
		try {
			miLocalStorage.setItem(UNREADABLE_KEY, json);
		} catch {
			return { json: null, writer, read };
		}
	}
	return { json, writer, read };
}

/**
 * 保存する。seen は、この編集が最後に読んだか書いた文字列で、seenWriter はそれを保存した編集の印。
 * どちらかが違うものがあれば、別の編集の内容なので、先に取り分ける（seenWriter を省けば、文字列だけを見る）。
 * 端末に書けなければ、取り分けた分も元に戻して投げる
 */
export function saveNotebook(json: string, seen: string | null, id: string, seenWriter?: string | null): void {
	const now = miLocalStorage.getItem(NOTEBOOK_STORAGE_KEY);
	const writer = miLocalStorage.getItem(WRITER_KEY);
	const keptJson = miLocalStorage.getItem(NOTEBOOK_KEPT_KEY);
	const kept = readKept();
	// この編集の内容はこれから保存するので、取り分けてあれば外す
	let next = kept.filter(k => k.id !== id && k.json !== json);
	const known = now === seen && (seenWriter === undefined || writer === seenWriter);
	if (now != null && !known && now !== json) {
		const read = parseNotebook(now);
		if (!read.ok) miLocalStorage.setItem(UNREADABLE_KEY, now);
		else if (!isBlankNotebook(read.book)) next = withKept(next, writer != null && writer !== id ? writer : genId(), now);
	}
	try {
		if (next.length !== kept.length || next.some((k, i) => k !== kept[i])) writeKept(next);
		miLocalStorage.setItem(WRITER_KEY, id);
		miLocalStorage.setItem(NOTEBOOK_STORAGE_KEY, json);
	} catch (err) {
		// 外した分が消えたままにならないように戻す。前に入っていた大きさなので、書ける
		restore(NOTEBOOK_KEPT_KEY, keptJson);
		restore(WRITER_KEY, writer);
		throw err;
	}
}

function restore(key: typeof NOTEBOOK_KEPT_KEY | typeof WRITER_KEY, value: string | null): void {
	try {
		if (value == null) miLocalStorage.removeItem(key);
		else if (miLocalStorage.getItem(key) !== value) miLocalStorage.setItem(key, value);
	} catch {
		// 端末にまったく書けない
	}
}
