/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 24 時間のひとこと（Mech-Misskey で追加）の置き場。
// 一覧は画面全体で 1 回だけ読み、タイムラインの上・アイコンの印・小窓で使い回す。
// アカウントを切り替えると画面を読み込み直すので、ここの中身はいつも 1 つのアカウントの分になる

import { computed, ref, shallowRef, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import { instance } from '@/instance.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { prefer } from '@/preferences.js';
import { $i } from '@/i.js';

const SEC = 1000;

/** 一覧を使い回す時間 */
export const REFRESH_INTERVAL = 5 * 60 * SEC;
/** 起動の邪魔をしないように待つ時間 */
export const START_DELAY = 2 * SEC;
/** 続けて読むときに空ける時間（サーバーの回数の制限は 1 分に 10 回） */
export const MIN_INTERVAL = 10 * SEC;
/** 失敗したときに読み直すまでの時間 */
export const RETRY_INTERVAL = 60 * SEC;

type RawHitokoto = Omit<Misskey.entities.MechHitokotoUpdateResponse, 'serverTime'>;
export type HitokotoVisibility = RawHitokoto['visibility'];

export type Hitokoto = {
	text: string;
	visibility: HitokotoVisibility;
	/** 書いた時刻。サーバーの返したままの形 */
	writtenAt: string;
	/** 消える時刻（ミリ秒）。この端末の時計に直したもの */
	expiresAt: number;
};

export type HitokotoItem = Hitokoto & {
	user: Misskey.entities.UserLite;
	isFollowing: boolean;
};

export function hitokotoErrorCode(err: unknown): string {
	return typeof err === 'object' && err != null && 'code' in err && typeof err.code === 'string' ? err.code : '';
}

const items = shallowRef<HitokotoItem[]>([]);
/** 一覧を 1 回でも読めたか */
const loaded = ref(false);
/** サーバーに断られて、読むのをやめたか */
const turnedOff = ref(false);
/** 自分の操作で中身が変わるたびに増える。プロフィールの読み直しにも使う */
export const hitokotoRevision = ref(0);

let started = false;
let inflight = false;
let sentAt = -Infinity;
let loadTimer: number | null = null;
let expiryTimer: number | null = null;

/** 使えるサーバーか。書く入口や設定を出してよいか、問い合わせてよいかを決める */
export const isHitokotoAvailable = computed(() => instance.mechHitokotoAvailable === true && !turnedOff.value);

/** 使えるサーバーで、一覧と印のどちらかを使う設定か */
const wanted = computed(() => isHitokotoAvailable.value && (prefer.r['mech.showHitokotoList'].value || prefer.r['mech.showHitokotoMark'].value));

const itemsByUserId = computed(() => new Map(items.value.map(item => [item.user.id, item])));

// 印のある人の集まり。変わらなければ前のものを返し、画面のアイコン全部に確かめ直させない
const markedUserIds = computed<ReadonlySet<string>>(previous => {
	const next = new Set(itemsByUserId.value.keys());
	return previous != null && previous.size === next.size && [...next].every(id => previous.has(id)) ? previous : next;
});

/** 自分とフォロー中の人の一覧を、タイムラインの上に出すか */
export const isHitokotoListShown = computed(() => loaded.value && isHitokotoAvailable.value && prefer.r['mech.showHitokotoList'].value);

export const myHitokoto = computed(() => $i == null ? null : itemsByUserId.value.get($i.id) ?? null);
export const followingHitokotos = computed(() => items.value.filter(item => item.isFollowing && item.user.id !== $i?.id));

/** アイコンに印を付けるか。読むだけで、問い合わせない */
export function hasHitokotoMark(userId: string): boolean {
	return markedUserIds.value.has(userId) && prefer.r['mech.showHitokotoMark'].value;
}

export function getHitokoto(userId: string): Hitokoto | null {
	return itemsByUserId.value.get(userId) ?? null;
}

/** 消える時刻を、この端末の時計に直す。返事までの時間の半分をずれとみなす */
function toLocal(raw: RawHitokoto, serverTime: string, requestedAt: number): Hitokoto {
	const offset = Date.parse(serverTime) - (requestedAt + Date.now()) / 2;
	return { text: raw.text, visibility: raw.visibility, writtenAt: raw.writtenAt, expiresAt: Date.parse(raw.expiresAt) - offset };
}

/** 24 時間を過ぎたものを外し、次に消えるものを待つ */
function setItems(next: HitokotoItem[]): void {
	if (expiryTimer != null) window.clearTimeout(expiryTimer);
	expiryTimer = null;
	const now = Date.now();
	const alive = next.filter(item => item.expiresAt > now);
	if (alive.length > 0 || items.value.length > 0) items.value = alive;
	if (alive.length === 0) return;
	expiryTimer = window.setTimeout(() => setItems(items.value), Math.min(...alive.map(item => item.expiresAt)) - now);
}

const isHidden = () => window.document.visibilityState === 'hidden';

/** 使えないサーバーか、ログインが切れているか */
function isTurnedOff(err: unknown): boolean {
	return ['HITOKOTO_DISABLED', 'NO_SUCH_ENDPOINT', 'AUTHENTICATION_FAILED', 'CREDENTIAL_REQUIRED'].includes(hitokotoErrorCode(err));
}

/** 読み込み直すまで、二度と問い合わせない */
function turnOff(): void {
	turnedOff.value = true;
	if (loadTimer != null) window.clearTimeout(loadTimer);
	loadTimer = null;
	window.document.removeEventListener('visibilitychange', onVisibilityChange);
	setItems([]);
}

function schedule(delay: number): void {
	if (!started || inflight || !isHitokotoAvailable.value) return;
	if (loadTimer != null) window.clearTimeout(loadTimer);
	loadTimer = window.setTimeout(() => {
		loadTimer = null;
		// 隠れている間は読まない。戻ったときに読む
		if (!isHidden() && wanted.value) void load();
	}, Math.max(0, delay, sentAt + MIN_INTERVAL - Date.now()));
}

async function load(): Promise<void> {
	inflight = true;
	sentAt = Date.now();
	const revision = hitokotoRevision.value;
	let next = REFRESH_INTERVAL;
	try {
		const res = await misskeyApi('mech/hitokoto/list', {});
		loaded.value = true;
		if (revision === hitokotoRevision.value) {
			setItems(res.items.map(raw => ({ ...toLocal(raw, res.serverTime, sentAt), user: raw.user, isFollowing: raw.isFollowing })));
		} else {
			// 待つ間に変わったので、読み直す
			next = 0;
		}
	} catch (err) {
		if (isTurnedOff(err)) turnOff();
		next = RETRY_INTERVAL;
	} finally {
		inflight = false;
		schedule(next);
	}
}

function onVisibilityChange(): void {
	if (isHidden()) return;
	setItems(items.value);
	if (loadTimer == null) schedule(0);
}

/** 起動のときに 1 回だけ呼ぶ */
export function startHitokoto(): void {
	if (started || $i == null) return;
	started = true;
	window.document.addEventListener('visibilitychange', onVisibilityChange);
	watch(wanted, value => {
		if (value) schedule(0);
		else setItems([]);
	});
	schedule(START_DELAY);
}

/** フォロー・ブロック・ミュートを変えたあとに呼ぶ。その人の分はすぐに外し、残りも読み直す */
export function discardHitokoto(userId: string): void {
	hitokotoRevision.value++;
	if (itemsByUserId.value.has(userId)) setItems(items.value.filter(item => item.user.id !== userId));
	schedule(0);
}

function setMine(hitokoto: Hitokoto | null): void {
	hitokotoRevision.value++;
	const others = items.value.filter(item => item.user.id !== $i?.id);
	setItems(hitokoto == null || $i == null ? others : [{ ...hitokoto, user: $i, isFollowing: false }, ...others]);
	schedule(0);
}

/** 書く。見える範囲は、サーバーが決めたものを返す */
export async function writeHitokoto(text: string, visibility: HitokotoVisibility): Promise<Hitokoto> {
	const requestedAt = Date.now();
	const res = await misskeyApi('mech/hitokoto/update', { text, visibility });
	const hitokoto = toLocal(res, res.serverTime, requestedAt);
	setMine(hitokoto);
	return hitokoto;
}

export async function deleteHitokoto(): Promise<void> {
	await misskeyApi('mech/hitokoto/delete', {});
	setMine(null);
}

/** 1 人の分を読む。読めなかったときは、一覧にあるものを返す */
export async function fetchHitokoto(userId: string): Promise<Hitokoto | null> {
	if ($i == null || !isHitokotoAvailable.value) return null;
	const requestedAt = Date.now();
	try {
		const res = await misskeyApi('mech/hitokoto/show', { userId });
		return res.hitokoto == null ? null : toLocal(res.hitokoto, res.serverTime, requestedAt);
	} catch (err) {
		if (isTurnedOff(err)) turnOff();
		return getHitokoto(userId);
	}
}

/** モデレーターが、範囲によらず読む */
export async function fetchHitokotoAsModerator(userId: string): Promise<Hitokoto | null> {
	const requestedAt = Date.now();
	const res = await misskeyApi('admin/mech/hitokoto/show', { userId });
	return res.hitokoto == null ? null : toLocal(res.hitokoto, res.serverTime, requestedAt);
}
