/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 続けて投稿の送り方（Mech-Misskey で追加）。
// 1 つずつ応答を待って出し、残りは端末に置く。応答が届かなかったときは、もう出ているかを見てから進み、
// 分からなければ出し直さずに本人に聞く

import * as Misskey from 'misskey-js';
import type { NotePostData } from '@/utility/mech-post-data.js';
import { interruptNotePost } from '@/utility/mech-post-data.js';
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
	/** 番号の分母。1 つ目を出したときの数で決まり、残りを減らしても変えない */
	total: number;
	/** 出したノートの id。前から順 */
	noteIds: string[];
	/** 送っている途中の 1 つ。応答を受け取ったら null */
	sending: {
		/** プラグインを通したあとの本文 */
		text: string | null;
		/** 1 つ目だけ: 送る前からあった、自分の新しいノートの id */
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
	const text = threadNoteText(parts[index], index, noteIds.length === 0 ? parts.length : thread.total, thread);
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

export function createThread(init: Omit<Thread, 'v' | 'id' | 'total' | 'noteIds' | 'sending'>): Thread {
	return { v: 1, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`, ...init, base: { ...init.base, text: null }, total: init.parts.length, noteIds: [], sending: null };
}

//#region 端末に置く残り

const storageKey = (accountId: string) => `miux:mechThread:${accountId}` as const;

const isStrings = (x: unknown): x is string[] => Array.isArray(x) && x.every(y => typeof y === 'string');

const stringOr = <T>(x: unknown, otherwise: T): string | T => typeof x === 'string' ? x : otherwise;
const REACTION_ACCEPTANCES: readonly unknown[] = ['likeOnly', 'likeOnlyForRemote', 'nonSensitiveOnly', 'nonSensitiveOnlyForLocalLikeOnlyForRemote'] satisfies NotePostData['reactionAcceptance'][];

/** 端末から読んだ、送る中身。形の違うものは、広く届かない側の値にする */
function readBase(x: Partial<Record<keyof NotePostData, unknown>>): NotePostData {
	const poll = x.poll as NotePostData['poll'] | undefined;
	return {
		text: null,
		fileIds: isStrings(x.fileIds) && x.fileIds.length > 0 ? x.fileIds : undefined,
		replyId: stringOr(x.replyId, undefined),
		renoteId: stringOr(x.renoteId, undefined),
		channelId: stringOr(x.channelId, undefined),
		poll: poll != null && typeof poll === 'object' && isStrings(poll.choices) ? poll : null,
		cw: stringOr(x.cw, null),
		localOnly: x.localOnly !== false,
		visibility: Misskey.noteVisibilities.find(v => v === x.visibility) ?? 'specified',
		visibleUserIds: isStrings(x.visibleUserIds) ? x.visibleUserIds : undefined,
		reactionAcceptance: REACTION_ACCEPTANCES.includes(x.reactionAcceptance) ? x.reactionAcceptance as NotePostData['reactionAcceptance'] : null,
	};
}

/** 残り。無い・読めない・別のアカウントのものなら null */
export function loadThread(accountId: string): Thread | null {
	try {
		const t = miLocalStorage.getItemAsJson(storageKey(accountId)) as Partial<Record<keyof Thread, unknown>> | undefined;
		if (t == null || t.v !== 1 || typeof t.id !== 'string' || t.accountId !== accountId) return null;
		const { parts, noteIds, base, total } = t;
		if (!isStrings(parts) || !isStrings(noteIds) || parts.length > THREAD_MAX_NOTES || noteIds.length >= parts.length) return null;
		if (base == null || typeof base !== 'object') return null;
		const sending = t.sending as Partial<Record<'text' | 'seen', unknown>> | null | undefined;
		return {
			v: 1,
			id: t.id,
			accountId,
			parts,
			base: readBase(base),
			tags: stringOr(t.tags, null),
			numbered: t.numbered !== false,
			following: t.following === 'same' ? 'same' : 'home',
			total: Number.isInteger(total) && total as number >= parts.length && total as number <= THREAD_MAX_NOTES ? total as number : parts.length,
			noteIds,
			// 形が違っても、送りかけだったことは残す
			sending: sending == null ? null : { text: stringOr(sending.text, null), seen: isStrings(sending.seen) ? sending.seen : null },
		};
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
/** 応答が届かなかったあと、出ているかを見るまでの間 [ms] */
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

/** サーバーは本文の前後の空白を削る。プラグインを通したものは、文字とは限らない */
const normalize = (text: unknown) => typeof text === 'string' ? text.trim() : '';

/** 知らせた先で失敗しても、出した・消したことは変わらないので続ける */
function notify(work: () => void): void {
	try {
		work();
	} catch (err) {
		console.error(err);
	}
}

function recentNotes(accountId: string, token: string | undefined): Promise<Note[]> {
	return call('users/notes', { userId: accountId, withReplies: true, withChannelNotes: true, limit: 20 }, token, LOOK_TIMEOUT);
}

/**
 * 送っていた 1 つかもしれない、自分のノート。新しい順。関係のないノートは入れない。
 * 2 つ目からは前のノートへの返信、1 つ目は送る前に見たどれよりも新しく、返信先・引用元・チャンネルが同じもの
 */
async function findCandidates(thread: Thread, token: string | undefined): Promise<Note[]> {
	const mine = (note: Note) => note.userId === thread.accountId && !thread.noteIds.includes(note.id);
	const previous = thread.noteIds.at(-1);
	if (previous != null) {
		const replies = await call('notes/replies', { noteId: previous, limit: 100 }, token, LOOK_TIMEOUT);
		return replies.filter(note => mine(note) && note.replyId === previous);
	}
	const seen = thread.sending?.seen;
	if (seen == null) throw new Error('no baseline');
	const { replyId, renoteId, channelId } = thread.base;
	// id は新しいものほど大きい。前に見た一覧に無いだけだと、一覧から押し出されていた古いノートが入りうる
	return (await recentNotes(thread.accountId, token)).filter(note => mine(note) && seen.every(id => note.id > id) &&
		(note.replyId ?? null) === (replyId ?? null) && (note.renoteId ?? null) === (renoteId ?? null) && (note.channelId ?? null) === (channelId ?? null));
}

//#endregion

export type ThreadOutcome =
	| { type: 'done' }
	/** 「止める」を押した */
	| { type: 'stopped' }
	/** サーバーが断った。error が null なら、プラグインが中身を返さなかった */
	| { type: 'refused'; error: ApiError | null }
	/** 1 つ目を送る前に、自分のノートを読めなかった。出ているかを後から見分けられないので、送っていない */
	| { type: 'cannotLook' }
	/** 思わぬ失敗で止まった。いまの 1 つは出ていない */
	| { type: 'failed'; error: unknown }
	/** 出ているか分からない。notes はその 1 つかもしれないノート（読めなかったら null） */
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
	/** 応答が届かず、出ているかを見ている間だけ true */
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
	if (thread.noteIds.length === 0) thread.total = thread.parts.length;
	thread.noteIds.push(noteId);
	thread.sending = null;
	if (thread.noteIds.length >= thread.parts.length) clearThread(thread.accountId);
	else saveThread(thread);
}

async function run(thread: Thread, options: ThreadRunOptions, decision: ThreadDecision | null): Promise<ThreadOutcome> {
	const { token } = options;
	const accept = (note: Note) => {
		advanceThread(thread, note.id);
		notify(() => options.onPosted(note));
	};
	/** 送っていた 1 つが見つかったら進めて null、そうでなければ本人に聞く */
	const settle = async (delays: readonly number[]): Promise<ThreadOutcome | null> => {
		const text = normalize(thread.sending?.text);
		let notes: Note[] | null = null;
		options.onLooking(true);
		try {
			for (const delay of delays) {
				await wait(delay);
				notes = await findCandidates(thread, token).catch(() => null);
				const found = text === '' ? null : notes?.findLast(note => normalize(note.text) === text);
				if (found != null) {
					accept(found);
					return null;
				}
			}
			return { type: 'unknown', notes };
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
		const data = await interruptNotePost(threadNoteData(thread, index)) as NotePostData | null | undefined;
		if (data == null || typeof data !== 'object' || Array.isArray(data)) return { type: 'refused', error: null };
		let seen: string[] | null = null;
		if (index === 0) {
			seen = await recentNotes(thread.accountId, token).then(notes => notes.map(note => note.id), () => null);
			if (seen == null) return { type: 'cannotLook' };
		}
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

/** 残りを前から順に出す。続きからのときも同じ。例外は投げず、止まった理由として返す */
export async function runThread(thread: Thread, options: ThreadRunOptions, decision: ThreadDecision | null = null): Promise<ThreadOutcome> {
	try {
		return await exclusively(thread.accountId, async () => isCurrent(thread, options) ? await run(thread, options, decision) : { type: 'moved' as const }) ?? { type: 'busy' };
	} catch (error) {
		console.error(error);
		return thread.sending != null ? { type: 'unknown', notes: null } : { type: 'failed', error };
	}
}

/** 端末の残りが、画面に出しているものと同じか。別のタブが置いたものや、進めたものなら false */
function isStored(thread: Thread): boolean {
	const stored = loadThread(thread.accountId);
	return stored?.id === thread.id && stored.noteIds.length === thread.noteIds.length && (stored.sending == null) === (thread.sending == null);
}

/** 残りの本文を直したときに、端末の分も直す。別のタブが動かしているものには触らない */
export function saveEditedThread(thread: Thread): void {
	if (isStored(thread)) saveThread(thread);
}

/** 残りを捨てる。別のタブが動かしているものには触らない */
export function discardThread(thread: Thread): void {
	if (isStored(thread)) clearThread(thread.accountId);
}

/** 途中で止まっているものの、出した分を消して、残りに戻す */
export async function rewindThread(thread: Thread, options: ThreadRunOptions, onDeleted: (id: string, left: number) => void): Promise<{ left: string[]; error: unknown } | { type: 'busy' } | { type: 'moved' }> {
	try {
		return await exclusively(thread.accountId, async () => {
			if (!isCurrent(thread, options)) return { type: 'moved' as const };
			return await deleteThreadNotes([...thread.noteIds], options.token, (id, left) => {
				thread.noteIds = thread.noteIds.slice(0, left);
				options.stored = saveThread(thread);
				onDeleted(id, left);
			});
		}) ?? { type: 'busy' };
	} catch (error) {
		console.error(error);
		return { left: [...thread.noteIds], error };
	}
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
				// 応答が届かなかった 1 回目で、もう消えていることもある
				if (isRefusal(err) && err.code === 'NO_SUCH_NOTE') break;
				if (attempt > 0 || (isRefusal(err) && err.code !== 'RATE_LIMIT_EXCEEDED')) return { left, error: err };
				await wait(DELETE_RETRY_WAIT);
			}
		}
		left.pop();
		notify(() => onDeleted(noteId, left.length));
		if (left.length > 0) await wait(DELETE_INTERVAL);
	}
	return { left, error: null };
}
