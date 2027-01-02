/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 留守のあいだのまとめ（Mech-Misskey で追加）。最後に使ってから 48 時間以上あいていたら、
// 自分あての返信と、フォローしている人の反応の多かったノートを集める。
// 時刻はどのページでも書くので、起動の少しあとに boot/main-boot.ts から recordLastSeen を呼ぶ。
// 集めて出すのはタイムラインだけで、composables/use-mech-catchup.ts から startCatchup を呼ぶ

import { shallowRef } from 'vue';
import * as Misskey from 'misskey-js';
import { host } from '@@/js/config.js';
import { $i } from '@/i.js';
import { miLocalStorage } from '@/local-storage.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { checkNoteWordMute } from '@/utility/check-word-mute.js';
import { mutedWordsWithTimed } from '@/utility/mech-timed-mute.js';
import { checkMuted } from '@/utility/emoji-mute.js';

type Note = Misskey.entities.Note;

const HOUR = 1000 * 60 * 60;
const DAY = HOUR * 24;

/** これだけあいたら出す */
export const ABSENCE = 48 * HOUR;
/** これより前は見ない */
export const MAX_RANGE = 7 * DAY;
/** アカウントに時刻を書く間隔 */
export const SAVE_INTERVAL = 6 * HOUR;
/** 端末に時刻を書く間隔 */
export const TOUCH_INTERVAL = 1000 * 60 * 10;
/** 閉じずに読み込み直したとき、また出す時間 */
export const KEEP_PENDING = 24 * HOUR;
/** 読み込み直したとき、集めたものを使い回す時間 */
export const CACHE_LIFETIME = 1 * HOUR;
/** 使い回すために置く大きさの上限（文字数） */
export const CACHE_MAX_LENGTH = 200_000;

export const PAGE_SIZE = 100;
export const MAX_MENTION_PAGES = 3;
export const MAX_NOTE_PAGES = 5;
export const TOP = 5;

//#region いつ出すか

/** アカウントごとに端末に置く記録 */
export type LastSeen = {
	/** この端末で最後に使った時刻 */
	seen: number;
	/** アカウントに最後に書いた時刻 */
	saved?: number;
	/** まだ閉じていない留守 */
	absence?: { from: number; until: number };
};

/** 留守の始まり。留守でなければ null。remote は、ほかの端末で最後に使った時刻 */
export function absenceFrom(seen: number, remote: number | null, now: number): number | null {
	const from = remote == null ? seen : Math.max(seen, remote);
	return now - from >= ABSENCE ? from : null;
}

export type Range = { since: number; until: number; days: number; truncated: boolean };

/** 見る範囲。7 日を超えたら、直近の 7 日だけ */
export function absenceRange(absence: { from: number; until: number }): Range {
	const { from, until } = absence;
	return {
		since: Math.max(from, until - MAX_RANGE),
		until,
		days: Math.floor((until - from) / DAY),
		truncated: until - from > MAX_RANGE,
	};
}

//#endregion

//#region 集めて選ぶ

type PageParams = { limit: number; sinceDate: number; untilDate?: number; untilId?: string };

/** 新しいほうから読む。sinceDate だけでは古い順になるので、until も必ず渡す */
function pageParams(range: Range, untilId: string | null): PageParams {
	return {
		limit: PAGE_SIZE,
		sinceDate: range.since,
		...(untilId == null ? { untilDate: range.until } : { untilId }),
	};
}

function inRange(createdAt: string, range: Range): boolean {
	const time = Date.parse(createdAt);
	return time >= range.since && time <= range.until;
}

export type Mention = { type: 'reply' | 'mention' | 'quote'; note: Note };

/**
 * 自分あての返信・メンション・引用を、新しい順に。
 * サーバーは件数を取ったあとで種類を絞るので、100 件に足りなくても続きがある
 */
export async function collectMentions(opts: {
	range: Range;
	fetchPage: (params: PageParams & { includeTypes: ('reply' | 'mention' | 'quote')[]; markAsRead: false }) => Promise<Misskey.entities.Notification[]>;
	isMuted: (note: Note) => boolean;
}): Promise<Mention[]> {
	const found = new Map<string, Mention>();
	let untilId: string | null = null;
	for (let i = 0; i < MAX_MENTION_PAGES && found.size < TOP; i++) {
		const page = await opts.fetchPage({
			...pageParams(opts.range, untilId),
			includeTypes: ['reply', 'mention', 'quote'],
			// 読んだだけで、通知を既読にしない
			markAsRead: false,
		});
		const last = page.at(-1)?.id;
		if (last == null || last === untilId) break;
		untilId = last;
		for (const n of page) {
			if (n.type !== 'reply' && n.type !== 'mention' && n.type !== 'quote') continue;
			if (!inRange(n.createdAt, opts.range) || n.note.isHidden || opts.isMuted(n.note)) continue;
			if (!found.has(n.note.id)) found.set(n.note.id, { type: n.type, note: n.note });
		}
	}
	return [...found.values()].slice(0, TOP);
}

export type TopNote = { note: Note; reactions: number };

/** 反応の数。ミュートした絵文字は数えない */
export function countReactions(note: Note, isMutedEmoji: (reaction: string) => boolean): number {
	return Object.entries(note.reactions).reduce((sum, [reaction, n]) => isMutedEmoji(reaction) ? sum : sum + n, 0);
}

export function isPickable(note: Note, meId: string, isMuted: (note: Note) => boolean): boolean {
	return note.userId !== meId
		&& !note.isHidden
		&& !(note.files ?? []).some(f => f.isSensitive)
		&& !note.channel?.isSensitive
		&& !isMuted(note);
}

/** 反応の多かったノート。リノートは元のノートで数え、同じノートは 1 回だけ */
export async function collectTopNotes(opts: {
	range: Range;
	meId: string;
	fetchPage: (params: PageParams) => Promise<Note[]>;
	isMuted: (note: Note) => boolean;
	isMutedEmoji: (reaction: string) => boolean;
}): Promise<{ notes: TopNote[]; loaded: number; capped: boolean }> {
	const found = new Map<string, TopNote>();
	let untilId: string | null = null;
	let loaded = 0;
	let capped = true;
	for (let i = 0; i < MAX_NOTE_PAGES; i++) {
		const page = await opts.fetchPage(pageParams(opts.range, untilId));
		const last = page.at(-1)?.id;
		if (last == null || last === untilId) {
			capped = false;
			break;
		}
		untilId = last;
		loaded += page.length;
		for (const n of page) {
			if (!inRange(n.createdAt, opts.range)) continue;
			const note = Misskey.note.isPureRenote(n) ? n.renote : n;
			if (note == null || found.has(note.id) || !isPickable(note, opts.meId, opts.isMuted)) continue;
			const reactions = countReactions(note, opts.isMutedEmoji);
			if (reactions > 0) found.set(note.id, { note, reactions });
		}
	}
	const notes = [...found.values()].sort((a, b) =>
		b.reactions - a.reactions
		|| b.note.renoteCount - a.note.renoteCount
		|| (a.note.id < b.note.id ? 1 : -1)).slice(0, TOP);
	return { notes, loaded, capped };
}

//#endregion

export type CatchupSummary = {
	days: number;
	/** 7 日より前を見ていない */
	truncated: boolean;
	mentions: Mention[];
	notes: TopNote[];
	/** 上限で止めたとき、見た件数 */
	cappedAt: number | null;
};

//#region 設定と記録

const RECORD_KEY = 'miux:mechLastSeen';
const SETTING_KEY = 'miux:mechCatchup';
/** 切ったときに、アカウントの時刻をまだ消せていないユーザーの id */
const UNREMOVED_KEY = 'miux:mechCatchupUnremoved';

export function catchupEnabled(): boolean {
	return miLocalStorage.getItem(SETTING_KEY) !== 'off';
}

/** 切ったら、この端末とアカウントに置いた時刻も消す */
export function setCatchupEnabled(enabled: boolean): void {
	if (enabled) {
		miLocalStorage.removeItem(SETTING_KEY);
		miLocalStorage.removeItem(UNREMOVED_KEY);
	} else {
		const userIds = [...new Set([...Object.keys(readRecords()), ...readUnremoved(), ...($i == null ? [] : [$i.id])])];
		miLocalStorage.setItem(SETTING_KEY, 'off');
		miLocalStorage.removeItem(RECORD_KEY);
		clearCache();
		summary.value = null;
		writeUnremoved(userIds);
		// 前の分を消している途中なら、終わってから
		(removing ?? Promise.resolve()).then(() => removeRemote(userIds));
	}
}

function readUnremoved(): string[] {
	try {
		const ids = miLocalStorage.getItemAsJson(UNREMOVED_KEY);
		return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

function writeUnremoved(userIds: string[]): void {
	try {
		if (userIds.length === 0) miLocalStorage.removeItem(UNREMOVED_KEY);
		else miLocalStorage.setItemAsJson(UNREMOVED_KEY, userIds);
	} catch { /* 書けない端末では、消せなくてもやり直さない */ }
}

function readRecords(): Record<string, LastSeen> {
	try {
		const records = miLocalStorage.getItemAsJson(RECORD_KEY);
		return typeof records === 'object' && records != null ? records : {};
	} catch {
		return {};
	}
}

function readRecord(userId: string): LastSeen | null {
	const records = readRecords();
	const record = Object.hasOwn(records, userId) ? records[userId] : null;
	return typeof record?.seen === 'number' ? record : null;
}

function writeRecord(userId: string, record: LastSeen): void {
	miLocalStorage.setItemAsJson(RECORD_KEY, { ...readRecords(), [userId]: record });
}

const REGISTRY = { scope: ['client', 'mech'], key: 'lastSeen' };

/** ほかの端末で最後に使った時刻。まだ無ければ null。読めなければ例外 */
async function readRemote(): Promise<number | null> {
	try {
		const value: unknown = await misskeyApi('i/registry/get', REGISTRY);
		return typeof value === 'number' ? value : null;
	} catch (err) {
		if (errorCode(err) === 'NO_SUCH_KEY') return null;
		throw err;
	}
}

function errorCode(err: unknown): string | null {
	return typeof err === 'object' && err != null && 'code' in err && typeof err.code === 'string' ? err.code : null;
}

/** 消すのをやり直しても変わらない失敗: もう無いか、そのアカウントやトークンが使えなくなっている */
const NOT_REMOVABLE = ['NO_SUCH_KEY', 'AUTHENTICATION_FAILED', 'CREDENTIAL_REQUIRED', 'PERMISSION_DENIED', 'USER_IS_DELETED', 'YOUR_ACCOUNT_SUSPENDED'];

/** 送っている途中の時刻 */
let saving: Promise<unknown> = Promise.resolve();

function writeRemote(now: number): void {
	saving = misskeyApi('i/registry/set', { ...REGISTRY, value: now }).catch(() => {});
}

/** 消している途中 */
let removing: Promise<void> | null = null;

/** アカウントに書いた時刻を消す。設定は端末で 1 つなので、この端末で使ったほかのアカウントの分も消す */
function removeRemote(userIds: string[]): Promise<void> {
	return removing ??= removeEach(userIds).catch(() => {}).finally(() => { removing = null; });
}

async function removeEach(userIds: string[]): Promise<void> {
	// 送っている途中の時刻が、消したあとに届かないように待つ
	await saving;
	const remove = async (userId: string, token?: string) => {
		// 待つ間にオンに戻された
		if (catchupEnabled()) return;
		try {
			await misskeyApi('i/registry/remove', { ...REGISTRY }, token);
		} catch (err) {
			// 通信が切れているときなどは覚えたままにして、次に見たときにやり直す
			const code = errorCode(err);
			if (code == null || !NOT_REMOVABLE.includes(code)) return;
		}
		writeUnremoved(readUnremoved().filter(id => id !== userId));
	};
	const requests = userIds.filter(id => id === $i?.id).map(id => remove(id));
	const others = userIds.filter(id => id !== $i?.id);
	if (others.length > 0) {
		const { getAccounts } = await import('@/accounts.js');
		for (const account of await getAccounts()) {
			if (account.host === host && account.token != null && others.includes(account.id)) requests.push(remove(account.id, account.token));
		}
	}
	await Promise.all(requests);
}

//#endregion

//#region 読み込み直したときの使い回し

const CACHE_KEY = 'mechCatchup';

type Cache = { userId: string; until: number; savedAt: number; summary: CatchupSummary };

function clearCache(): void {
	try {
		window.sessionStorage.removeItem(CACHE_KEY);
	} catch { /* 使えない端末では、毎回集める */ }
}

function writeCache(userId: string, until: number, collected: CatchupSummary): void {
	clearCache();
	// だれでも見られるノートでないものは、ログアウトしたあとのタブに残さない
	const open = (note: { visibility: string }) => note.visibility === 'public' || note.visibility === 'home';
	if (![...collected.mentions, ...collected.notes].every(x => open(x.note))) return;
	const json = JSON.stringify({ userId, until, savedAt: Date.now(), summary: collected } satisfies Cache);
	if (json.length > CACHE_MAX_LENGTH) return;
	try {
		window.sessionStorage.setItem(CACHE_KEY, json);
	} catch { /* いっぱいなら、次も集める */ }
}

function readCache(userId: string, until: number): CatchupSummary | null {
	try {
		const cache = JSON.parse(window.sessionStorage.getItem(CACHE_KEY) ?? 'null') as Cache | null;
		if (cache == null) return null;
		const age = Date.now() - cache.savedAt;
		if (cache.userId === userId && cache.until === until && age >= 0 && age < CACHE_LIFETIME) return cache.summary;
	} catch { /* 読めないものは捨てる */ }
	clearCache();
	return null;
}

//#endregion

type Me = Pick<Misskey.entities.MeDetailed, 'id' | 'mutedWords' | 'hardMutedWords'> & Misskey.entities.UserLite;

/** 出すもの。無ければ null */
export const summary = shallowRef<CatchupSummary | null>(null);

let me: Me | null = null;
/** この読み込みで、タイムラインを開いた */
let onTimeline = false;
let busy = false;
/** この読み込みで、もう集めた留守。失敗しても、開き直すまで集め直さない */
let collectedUntil: number | null = null;

/** 集めてあるもののうち、いまも見えるノートだけを残す */
async function refresh(cached: CatchupSummary, isMuted: (note: Note) => boolean): Promise<CatchupSummary> {
	// 消えたノートと、見えなくなったノートは返らない
	const visible = new Set((await misskeyApi('notes/show-partial-bulk', {
		noteIds: [...new Set([...cached.mentions, ...cached.notes].map(x => x.note.id))],
	})).map(x => x.id));
	const remains = (x: { note: Note }) => visible.has(x.note.id) && !isMuted(x.note);
	return { ...cached, mentions: cached.mentions.filter(remains), notes: cached.notes.filter(remains) };
}

async function collect(user: Me, absence: { from: number; until: number }): Promise<CatchupSummary | null> {
	const range = absenceRange(absence);
	const isMuted = (note: Note) =>
		checkNoteWordMute(note, user, mutedWordsWithTimed(user.mutedWords, 'soft')) !== false
		|| checkNoteWordMute(note, user, mutedWordsWithTimed(user.hardMutedWords, 'hard')) !== false;
	const cached = readCache(user.id, absence.until);
	if (cached != null) {
		const rest = await refresh(cached, isMuted);
		return rest.mentions.length === 0 && rest.notes.length === 0 ? null : rest;
	}
	const mentions = await collectMentions({
		range,
		isMuted,
		fetchPage: params => misskeyApi('i/notifications', params),
	});
	const top = await collectTopNotes({
		range,
		meId: user.id,
		isMuted,
		isMutedEmoji: reaction => checkMuted(reaction).value,
		fetchPage: params => misskeyApi('notes/timeline', params),
	});
	if (mentions.length === 0 && top.notes.length === 0) return null;
	const collected = {
		days: range.days,
		truncated: range.truncated,
		mentions,
		notes: top.notes,
		cappedAt: top.capped ? top.loaded : null,
	};
	if (catchupEnabled()) writeCache(user.id, absence.until, collected);
	return collected;
}

/** 使った時刻を書く。アカウントに書くのは 6 時間に 1 回まで */
function touch(user: Me, record: LastSeen, now: number): void {
	const save = record.saved == null || Math.abs(now - record.saved) >= SAVE_INTERVAL;
	writeRecord(user.id, { ...record, seen: now, ...(save ? { saved: now } : {}) });
	if (save) writeRemote(now);
}

/** まだ閉じていない留守。古くなったものは出さない */
function pendingAbsence(record: LastSeen, now: number): LastSeen['absence'] {
	return record.absence != null && now - record.absence.until < KEEP_PENDING ? record.absence : undefined;
}

/** 留守だったかを見て、時刻を書く。留守だったら、タイムラインを開いているときだけ集める */
async function check(): Promise<void> {
	if (me == null || busy) return;
	if (!catchupEnabled()) {
		summary.value = null;
		const unremoved = readUnremoved();
		if (unremoved.length > 0) removeRemote(unremoved);
		return;
	}
	busy = true;
	try {
		const user = me;
		const now = Date.now();
		let record = readRecord(user.id);
		// 初めての端末では、時刻を書くだけ
		if (record == null) {
			touch(user, { seen: now }, now);
			return;
		}
		// 端末の時計が戻されていたら、いまから数え直す
		const seen = Math.min(record.seen, now);
		let absence = pendingAbsence(record, now);
		if (now - seen >= ABSENCE) {
			// 書く前に読む。読めなければ何も書かず、次に見たときにやり直す
			const from = absenceFrom(seen, await readRemote(), now);
			summary.value = null;
			// 待つ間に設定で切られた
			if (!catchupEnabled()) return;
			const latest = readRecord(user.id);
			if (latest != null && latest.seen > record.seen) {
				// 待つ間に、ほかのタブが先に見て時刻を書いた。その結果に合わせる
				record = latest;
				absence = pendingAbsence(latest, now);
			} else {
				absence = from == null ? undefined : { from, until: now };
			}
		}
		touch(user, { ...record, absence }, now);
		if (!onTimeline || absence == null || collectedUntil === absence.until) return;
		collectedUntil = absence.until;
		const collected = await collect(user, absence);
		if (!catchupEnabled()) return;
		if (collected == null) clearAbsence(user.id);
		summary.value = collected;
	} catch (err) {
		if (_DEV_) console.warn('catchup:', err);
	} finally {
		busy = false;
	}
}

function clearAbsence(userId: string): void {
	clearCache();
	const record = readRecord(userId);
	if (record == null) return;
	writeRecord(userId, { seen: record.seen, saved: record.saved });
}

/** 閉じる。次に留守にするまで出さない */
export function closeCatchup(): void {
	summary.value = null;
	if (me != null) clearAbsence(me.id);
}

/** 使った時刻を書き始める。2 回目からは何もしない。タブを閉じるまで続く */
export function recordLastSeen(user: Me): void {
	if (me != null) return;
	me = user;
	const onVisibilityChange = () => {
		if (window.document.visibilityState !== 'hidden') {
			check();
			return;
		}
		// 隠れるときは、そこまで使っていた時刻を書くだけ。留守の始まりを消さない
		const now = Date.now();
		const record = readRecord(user.id);
		if (busy || !catchupEnabled() || record == null || now - record.seen >= ABSENCE) return;
		writeRecord(user.id, { ...record, seen: now });
	};
	window.document.addEventListener('visibilitychange', onVisibilityChange);
	// 開いたまま使い続けている間も、時刻が古くならないようにする
	window.setInterval(() => {
		if (window.document.visibilityState !== 'hidden') check();
	}, TOUCH_INTERVAL);
	check();
}

/** タイムラインを開いたときに呼ぶ。まだ閉じていない留守があれば集める */
export function startCatchup(user: Me): void {
	onTimeline = true;
	if (me == null) {
		recordLastSeen(user);
	} else {
		check();
	}
}
