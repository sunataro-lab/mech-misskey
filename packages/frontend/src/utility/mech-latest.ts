/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ひとり 1 件のタイムライン（Mech-Misskey で追加）。ホームのノートを上限まで読み、人ごとに 1 件を選ぶ

import * as Misskey from 'misskey-js';

type Note = Misskey.entities.Note;

/** 1 回に読む件数（サーバーの上限） */
export const LATEST_PAGE_SIZE = 100;
/** 開いたときと「続きを読み込む」で、続けて読む回数 */
export const LATEST_BATCH_PAGES = 5;
/** 1 回の表示で読む回数の上限 */
export const LATEST_MAX_PAGES = 20;
export const LATEST_MAX_NOTES = LATEST_PAGE_SIZE * LATEST_MAX_PAGES;
/** 一度に描く件数 */
export const LATEST_SHOW = 50;

export type LatestRead = {
	/** 読んだノート。新しい順 */
	notes: readonly Note[];
	pages: number;
	/** 読んだ範囲のいちばん古い id */
	cursor: string | null;
	/** これより前のノートは無い */
	ended: boolean;
};

export const EMPTY_LATEST: LatestRead = { notes: [], pages: 0, cursor: null, ended: false };

export function canReadMore(read: LatestRead): boolean {
	return !read.ended && read.pages < LATEST_MAX_PAGES;
}

/**
 * base の続きから、500 件の区切りまで 1 ページずつ順番に読む。
 * 止めたときと失敗したときも、そこまで読んだ分を返す
 */
export async function readLatest(base: LatestRead, opts: {
	fetchPage: (params: { limit: number; untilId?: string }) => Promise<Note[]>;
	signal: AbortSignal;
	onProgress?: (count: number) => void;
}): Promise<{ read: LatestRead; status: 'done' | 'aborted' | 'failed' }> {
	let read = base;
	const target = Math.min((Math.floor(base.pages / LATEST_BATCH_PAGES) + 1) * LATEST_BATCH_PAGES, LATEST_MAX_PAGES);
	try {
		while (!read.ended && read.pages < target) {
			if (opts.signal.aborted) return { read, status: 'aborted' };
			const page = await opts.fetchPage({ limit: LATEST_PAGE_SIZE, ...(read.cursor == null ? {} : { untilId: read.cursor }) });
			if (opts.signal.aborted) return { read, status: 'aborted' };
			const last = page.at(-1)?.id;
			if (last == null || last === read.cursor) {
				read = { ...read, ended: true };
				break;
			}
			read = { notes: [...read.notes, ...page], pages: read.pages + 1, cursor: last, ended: false };
			opts.onProgress?.(read.notes.length);
		}
		return { read, status: 'done' };
	} catch {
		return { read, status: opts.signal.aborted ? 'aborted' : 'failed' };
	}
}

function isSelfReply(note: Note): note is Note & { replyId: string } {
	return note.replyId != null && note.reply?.userId === note.userId;
}

/** リノートだけのもの、ほかの人への返信、中身が隠されているものは並べない */
export function isListable(note: Note): boolean {
	return !Misskey.note.isPureRenote(note) && (note.replyId == null || isSelfReply(note)) && !note.isHidden;
}

/** 人ごとに 1 件を選び、新しい順に並べる。isExcluded（ミュートなど）は選ぶ前に当てる */
export function selectLatest(read: LatestRead, isExcluded: (note: Note) => boolean): Note[] {
	const all = new Map(read.notes.map(note => [note.id, note]));
	const candidates = new Map<string, Note>();
	const latest = new Map<string, Note>();
	for (const note of read.notes) {
		if (!isListable(note) || isExcluded(note)) continue;
		candidates.set(note.id, note);
		if (!latest.has(note.userId)) latest.set(note.userId, note);
	}

	/**
	 * 自分への返信のつながりをさかのぼり、並べられるノートのうちいちばん前のものを返す。
	 * 先頭が読んだ範囲より古いときは、途中のものではなく最新のものを返す
	 */
	function headOf(note: Note): Note {
		let head = note;
		let current = note;
		while (isSelfReply(current)) {
			const parent = all.get(current.replyId);
			if (parent == null) {
				// 読んだ範囲にあるはずの親が無いのは、サーバーが除いたもの（人への返信など）。そこをつながりの端とみなす
				return read.cursor != null && current.replyId >= read.cursor ? head : note;
			}
			current = parent;
			if (candidates.has(current.id)) head = current;
		}
		return head;
	}

	return [...latest.values()].map(headOf).sort((a, b) => a.id < b.id ? 1 : -1);
}
