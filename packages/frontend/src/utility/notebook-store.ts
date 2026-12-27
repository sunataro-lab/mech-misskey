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
/** 取り分ける数の上限（1 つ 64 KB まで） */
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

function writeKept(list: readonly KeptNotebook[]): void {
	if (list.length === 0) miLocalStorage.removeItem(NOTEBOOK_KEPT_KEY);
	else miLocalStorage.setItem(NOTEBOOK_KEPT_KEY, JSON.stringify(list.slice(-NOTEBOOK_KEPT_MAX)));
}

/** 同じ編集の前の内容と入れ替えて足す（続けて変えたものが、いくつも並ばないように） */
function withKept(list: readonly KeptNotebook[], id: string, json: string): KeptNotebook[] {
	return [...list.filter(k => k.id !== id && k.json !== json), { id, at: Date.now(), json }];
}

/** 取り分ける。端末に書けなければ投げる */
export function keepNotebook(id: string, json: string): void {
	writeKept(withKept(readKept(), id, json));
}

export function dropKept(json: string): void {
	writeKept(readKept().filter(k => k.json !== json));
}

/** 保存してある文字列を読む。読めないものは別の鍵に移して残す */
export function loadNotebook(): { json: string | null; read: ReturnType<typeof parseNotebook> | null } {
	const json = miLocalStorage.getItem(NOTEBOOK_STORAGE_KEY);
	if (json == null) return { json, read: null };
	const read = parseNotebook(json);
	if (!read.ok) miLocalStorage.setItem(UNREADABLE_KEY, json);
	return { json, read };
}

/**
 * 保存する。seen は、この編集が最後に読んだか書いた文字列。それと違うものがあれば、別のタブが保存した内容なので、先に取り分ける。
 * 端末に書けなければ投げる（取り分けられなかったときは、上書きもしない）
 */
export function saveNotebook(json: string, seen: string | null, id: string): void {
	const now = miLocalStorage.getItem(NOTEBOOK_STORAGE_KEY);
	const kept = readKept();
	// この編集の内容はこれから保存するので、取り分けてあれば外す
	let next = kept.filter(k => k.id !== id && k.json !== json);
	if (now != null && now !== seen && now !== json) {
		const read = parseNotebook(now);
		const writer = miLocalStorage.getItem(WRITER_KEY);
		if (!read.ok) miLocalStorage.setItem(UNREADABLE_KEY, now);
		else if (!isBlankNotebook(read.book)) next = withKept(next, writer != null && writer !== id ? writer : genId(), now);
	}
	if (next.length !== kept.length || next.some((k, i) => k !== kept[i])) writeKept(next);
	miLocalStorage.setItem(NOTEBOOK_STORAGE_KEY, json);
	miLocalStorage.setItem(WRITER_KEY, id);
}
