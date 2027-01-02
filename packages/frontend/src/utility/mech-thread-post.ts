/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 続けて投稿の送り方（Mech-Misskey で追加）。
// 1 つずつ返事を待って出し、残りは端末に置く。返事が届かなかったときは、もう出ているかを見てから進み、
// 分からなければ出し直さずに本人に聞く

import type * as Misskey from 'misskey-js';
import type { NotePostData } from '@/utility/mech-post-data.js';
import { interruptNotePost, withPostHashtags } from '@/utility/mech-post-data.js';
import { THREAD_MAX_NOTES, threadNoteText } from '@/utility/mech-thread-split.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { miLocalStorage } from '@/local-storage.js';

type Note = Misskey.entities.Note;
type Visibility = NotePostData['visibility'];

/** 2 つ目からの公開範囲 */
export type FollowingVisibility = 'home' | 'same';

/** 続けて投稿の中身と、どこまで出したか。この形のまま端末に置く（トークンは入れない） */
export type Thread = {
	v: 1;
	id: string;
	/** 投稿するアカウント */
	accountId: string;
	/** 番号とハッシュタグを付ける前の本文 */
	parts: string[];
	/** 本文のほかの、送る中身 */
	base: NotePostData;
	tags: string | null;
	numbered: boolean;
	following: FollowingVisibility;
	/** 出したノートの id。前から順 */
	noteIds: string[];
	/** 送っている途中の 1 つ。返事を受け取ったら null */
	sending: {
		/** プラグインを通したあとの本文 */
		text: string | null;
		/** 1 つ目だけ: 送る前からあった、同じ本文のノート。調べられなかったら null */
		seen: string[] | null;
	} | null;
};

/** 2 つ目からに付ける公開範囲。公開で出すとローカルの TL が埋まるので、初めはホームにする */
export function followingVisibility(first: Visibility, following: FollowingVisibility, inChannel: boolean): Visibility {
	return first === 'public' && following === 'home' && !inChannel ? 'home' : first;
}

/** i 番目に送る中身。添付・投票・引用は 1 つ目だけ、注釈・連合しない・リアクションの受け入れ・宛先は全部に付ける */
export function threadNoteData(thread: Thread, index: number): NotePostData {
	const { base, parts, noteIds } = thread;
	const text = threadNoteText(parts[index], index, parts.length, thread);
	if (index === 0) return { ...base, text };
	return {
		...base,
		text,
		fileIds: undefined,
		replyId: noteIds[index - 1],
		renoteId: undefined,
		poll: null,
		visibility: followingVisibility(base.visibility, thread.following, base.channelId != null),
	};
}

export function createThread(init: Omit<Thread, 'v' | 'id' | 'noteIds' | 'sending'>): Thread {
	return { v: 1, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`, ...init, base: { ...init.base, text: null }, noteIds: [], sending: null };
}

//#region 端末に置く残り

const storageKey = (accountId: string) => `miux:mechThread:${accountId}` as const;

const isStrings = (x: unknown): x is string[] => Array.isArray(x) && x.every(y => typeof y === 'string');

/** 残り。無い・読めない・別のアカウントのものなら null */
export function loadThread(accountId: string): Thread | null {
	try {
		const t = miLocalStorage.getItemAsJson(storageKey(accountId)) as Thread | undefined;
		if (t == null || t.v !== 1 || typeof t.id !== 'string' || t.accountId !== accountId) return null;
		if (!isStrings(t.parts) || !isStrings(t.noteIds) || t.parts.length > THREAD_MAX_NOTES || t.noteIds.length >= t.parts.length) return null;
		if (t.base == null || typeof t.base !== 'object' || typeof t.base.visibility !== 'string') return null;
		if (t.sending != null && t.sending.seen != null && !isStrings(t.sending.seen)) return null;
		return t;
	} catch {
		return null;
	}
}

/** 置けたら true */
export function saveThread(thread: Thread): boolean {
	try {
		miLocalStorage.setItemAsJson(storageKey(thread.accountId), thread);
		return true;
	} catch {
		return false;
	}
}

export function clearThread(accountId: string): void {
	try {
		miLocalStorage.removeItem(storageKey(accountId));
	} catch {
		// 消せない端末には、置けてもいない
	}
}

//#endregion

//#region 通信

const CREATE_TIMEOUT = 60_000;
const LOOK_TIMEOUT = 15_000;
/** 返事が届かなかったあと、出ているかを見るまでの間 [ms] */
const LOOK_DELAYS = [3000, 5000] as const;
/** 消す間隔 [ms]。notes/delete は 1 秒に 1 件まで */
export const DELETE_INTERVAL = 1200;
const DELETE_RETRY_WAIT = 4000;

const wait = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

async function call<E extends keyof Misskey.Endpoints, P extends Misskey.Endpoints[E]['req']>(endpoint: E, params: P, token: string | undefined, timeout: number): Promise<Misskey.api.SwitchCaseResponseType<E, P>> {
	const controller = new AbortController();
	const timer = window.setTimeout(() => controller.abort(), timeout);
	try {
		// misskeyApi は渡したものにトークンを書き込むので、写しを渡す
		return await misskeyApi(endpoint, { ...params } as never, token, controller.signal) as Misskey.api.SwitchCaseResponseType<E, P>;
	} finally {
		window.clearTimeout(timer);
	}
}

export type ApiError = { code: string; message: string; id?: string };

/** サーバーがはっきり断ったか。通信の失敗・時間切れ・サーバーの内部エラーは、出ているかもしれないので false */
export function isRefusal(err: unknown): err is ApiError {
	if (err == null || typeof err !== 'object' || err instanceof Error || err instanceof DOMException) return false;
	const { code } = err as Partial<ApiError>;
	return typeof code === 'string' && code !== 'INTERNAL_ERROR';
}

/** サーバーは本文の前後の空白を削る */
const normalize = (text: string | null | undefined) => (text ?? '').trim();

function recentNotes(accountId: string, token: string | undefined): Promise<Note[]> {
	return call('users/notes', { userId: accountId, withReplies: true, withChannelNotes: true, limit: 20 }, token, LOOK_TIMEOUT);
}

/** 送っていた 1 つが、もう出ているか。見られなかったときと、自分のものか決められないときは null */
async function look(thread: Thread, token: string | undefined): Promise<Note | null> {
	const text = normalize(thread.sending?.text);
	const same = (note: Note) => note.userId === thread.accountId && normalize(note.text) === text;
	try {
		if (thread.noteIds.length > 0) {
			// 前のノートは自分が出したばかりなので、それへの自分の返信で同じ本文なら、いまの 1 つ
			const replies = await call('notes/replies', { noteId: thread.noteIds[thread.noteIds.length - 1], limit: 100 }, token, LOOK_TIMEOUT);
			return replies.findLast(same) ?? null;
		}
		// 前から同じ本文のノートがあったかが分からなければ、見つけても決めない
		const seen = thread.sending?.seen;
		if (seen == null || text === '') return null;
		const { replyId, renoteId, channelId } = thread.base;
		return (await recentNotes(thread.accountId, token)).find(note => same(note) && !seen.includes(note.id) &&
			(note.replyId ?? null) === (replyId ?? null) && (note.renoteId ?? null) === (renoteId ?? null) && (note.channelId ?? null) === (channelId ?? null)) ?? null;
	} catch {
		return null;
	}
}

//#endregion

export type ThreadOutcome =
	| { type: 'done' }
	/** 「止める」を押した */
	| { type: 'stopped' }
	/** サーバーが断った */
	| { type: 'refused'; error: ApiError }
	/** 出ているか分からない。notes は自分の新しいノート（読めなかったら null） */
	| { type: 'unknown'; notes: Note[] | null }
	/** 別のタブで出している */
	| { type: 'busy' }
	/** 別のタブで進んだか、捨てられた */
	| { type: 'moved' };

export type ThreadRunOptions = {
	token: string | undefined;
	/** 端末に置けているか。置けなければ false になる */
	stored: boolean;
	onPosted: (note: Note) => void;
	/** 返事が届かず、出ているかを見ている間だけ true */
	onLooking: (looking: boolean) => void;
	shouldStop: () => boolean;
};

/** 出しているか分からなかった 1 つを、どうするか */
export type ThreadDecision =
	/** このノートがそれ */
	| { type: 'adopt'; note: Note }
	/** 出ていないので、もう一度出す */
	| { type: 'resend' };

/** 出したものとして記録する */
function advanceThread(thread: Thread, noteId: string): void {
	thread.noteIds.push(noteId);
	thread.sending = null;
	if (thread.noteIds.length >= thread.parts.length) clearThread(thread.accountId);
	else saveThread(thread);
}

async function run(thread: Thread, options: ThreadRunOptions, decision: ThreadDecision | null): Promise<ThreadOutcome> {
	const { token } = options;
	const accept = (note: Note) => {
		advanceThread(thread, note.id);
		options.onPosted(note);
	};
	/** 送っていた 1 つが見つかったら進めて null、そうでなければ本人に聞く */
	const settle = async (delays: readonly number[]): Promise<ThreadOutcome | null> => {
		options.onLooking(true);
		try {
			for (const delay of delays) {
				await wait(delay);
				const found = await look(thread, token);
				if (found != null) {
					accept(found);
					return null;
				}
			}
			return { type: 'unknown', notes: await recentNotes(thread.accountId, token).catch(() => null) };
		} finally {
			options.onLooking(false);
		}
	};

	if (decision?.type === 'adopt') {
		accept(decision.note);
	} else if (decision?.type === 'resend') {
		thread.sending = null;
	} else if (thread.sending != null) {
		// 送っている途中で閉じたあとの続き
		const outcome = await settle([0]);
		if (outcome != null) return outcome;
	}

	while (thread.noteIds.length < thread.parts.length) {
		if (options.shouldStop()) return { type: 'stopped' };
		const index = thread.noteIds.length;
		const data = await interruptNotePost(threadNoteData(thread, index));
		const seen = index > 0 ? null : await recentNotes(thread.accountId, token)
			.then(notes => notes.filter(note => normalize(note.text) === normalize(data.text)).map(note => note.id), () => null);
		thread.sending = { text: data.text, seen };
		options.stored = saveThread(thread);
		let created: Note | null = null;
		try {
			created = (await call('notes/create', data, token, CREATE_TIMEOUT)).createdNote;
		} catch (err) {
			if (isRefusal(err)) {
				thread.sending = null;
				saveThread(thread);
				return { type: 'refused', error: err };
			}
		}
		if (created != null) {
			accept(created);
			continue;
		}
		const outcome = await settle(LOOK_DELAYS);
		if (outcome != null) return outcome;
	}
	return { type: 'done' };
}

/** タブをまたいで、1 つのアカウントでは 1 つだけを動かす。Web Locks の無い環境では、そのまま動かす */
async function exclusively<T>(accountId: string, work: () => Promise<T>): Promise<T | null> {
	const locks = window.navigator.locks as LockManager | undefined;
	if (locks == null) return await work();
	return await locks.request(`mechThread:${accountId}`, { ifAvailable: true }, async lock => lock == null ? null : await work());
}

/** 端末にある残りが、手元のものと同じ所まで進んでいるか */
function isCurrent(thread: Thread, options: ThreadRunOptions): boolean {
	if (!options.stored) return true;
	const stored = loadThread(thread.accountId);
	// まだ 1 度も置いていない、新しいもの
	if (thread.noteIds.length === 0 && thread.sending == null && stored == null) return true;
	return stored != null && stored.id === thread.id && stored.noteIds.length === thread.noteIds.length && (stored.sending == null) === (thread.sending == null);
}

/** 残りを前から順に出す。続きからのときも同じ */
export async function runThread(thread: Thread, options: ThreadRunOptions, decision: ThreadDecision | null = null): Promise<ThreadOutcome> {
	return await exclusively(thread.accountId, async () => isCurrent(thread, options) ? await run(thread, options, decision) : { type: 'moved' as const }) ?? { type: 'busy' };
}

/** 残りの本文を直したときに、端末の分も直す。別のタブが動かしているものには触らない */
export function saveEditedThread(thread: Thread): void {
	const stored = loadThread(thread.accountId);
	if (stored?.id === thread.id && stored.noteIds.length === thread.noteIds.length && stored.sending == null) saveThread(thread);
}

/** 途中で止まっているものの、出した分を消して、残りに戻す */
export async function rewindThread(thread: Thread, options: ThreadRunOptions, onDeleted: (id: string, left: number) => void): Promise<{ left: string[]; error: unknown } | { type: 'busy' } | { type: 'moved' }> {
	return await exclusively(thread.accountId, async () => {
		if (!isCurrent(thread, options)) return { type: 'moved' as const };
		return await deleteThreadNotes([...thread.noteIds], options.token, (id, left) => {
			thread.noteIds = thread.noteIds.slice(0, left);
			options.stored = saveThread(thread);
			onDeleted(id, left);
		});
	}) ?? { type: 'busy' };
}

/**
 * 出したものを後ろから消す。消せないものがあったら止まるので、残るのはいつも前からの続き。
 * 残った id と、断られた理由を返す
 */
export async function deleteThreadNotes(noteIds: readonly string[], token: string | undefined, onDeleted: (id: string, left: number) => void): Promise<{ left: string[]; error: unknown }> {
	const left = [...noteIds];
	while (left.length > 0) {
		const noteId = left[left.length - 1];
		for (let attempt = 0; ; attempt++) {
			try {
				await call('notes/delete', { noteId }, token, LOOK_TIMEOUT);
				break;
			} catch (err) {
				// 返事が届かなかった 1 回目で、もう消えていることもある
				if (isRefusal(err) && err.code === 'NO_SUCH_NOTE') break;
				if (attempt > 0 || (isRefusal(err) && err.code !== 'RATE_LIMIT_EXCEEDED')) return { left, error: err };
				await wait(DELETE_RETRY_WAIT);
			}
		}
		left.pop();
		onDeleted(noteId, left.length);
		if (left.length > 0) await wait(DELETE_INTERVAL);
	}
	return { left, error: null };
}
