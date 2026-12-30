/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 24 時間のひとことの置き場: 1 回にまとめて読むこと、読み直しと捨て方、24 時間で消えること、使えないサーバーで問い合わせ続けないこと

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import type * as Hitokoto from '@/utility/mech-hitokoto.js';
import { isEmptyHitokotoText, normalizeHitokotoText, remainingHitokotoLength } from '@/utility/mech-hitokoto-text.js';

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 30, 3, 0, 0);
const iso = (t: number) => new Date(t).toISOString();

const api = vi.fn();
// 前の試験の置き場が見張り続けないように、試験ごとに作り直す
let showList = ref(true);
let showMark = ref(true);
let visibility: 'visible' | 'hidden' = 'visible';

/** サーバーの時計の、端末の時計からのずれ */
let skew = 0;
let rows: { id: string; text: string; writtenAt: number; isFollowing: boolean }[] = [];

const raw = (row: { text: string; writtenAt: number }) => ({
	text: row.text, visibility: 'everyone', writtenAt: iso(row.writtenAt + skew), expiresAt: iso(row.writtenAt + skew + 24 * HOUR),
});
/** 公開のサーバー情報。まだ読めていなければ、値が無い */
let instance: { mechHitokotoAvailable?: boolean } = {};
const listCalls = () => api.mock.calls.filter(x => x[0] === 'mech/hitokoto/list').length;

/** 置き場はファイルの中に 1 つなので、試験ごとに読み直す */
async function load(me: object | null = { id: 'me', username: 'me', host: null }): Promise<typeof Hitokoto> {
	vi.resetModules();
	vi.doMock('@/i.js', () => ({ $i: me, ensureSignin: () => me, iAmModerator: false, iAmAdmin: false }));
	vi.doMock('@/instance.js', () => ({ instance }));
	vi.doMock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));
	vi.doMock('@/preferences.js', () => ({ prefer: { s: { dataSaver: {} }, r: { 'mech.showHitokotoList': showList, 'mech.showHitokotoMark': showMark } } }));
	return await import('@/utility/mech-hitokoto.js');
}

async function start(me?: object | null) {
	const store = await load(me);
	store.startHitokoto();
	await vi.advanceTimersByTimeAsync(store.START_DELAY);
	return store;
}

function setVisibility(state: 'visible' | 'hidden') {
	visibility = state;
	window.document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
	vi.useFakeTimers({ now: T0 });
	vi.spyOn(window.document, 'visibilityState', 'get').mockImplementation(() => visibility);
	skew = 0;
	instance = reactive({ mechHitokotoAvailable: true });
	showList = ref(true);
	showMark = ref(true);
	rows = [
		{ id: 'me', text: '自分', writtenAt: T0 - HOUR, isFollowing: false },
		{ id: 'bob', text: 'フォロー中', writtenAt: T0 - 23 * HOUR, isFollowing: true },
		{ id: 'carol', text: 'ほかの人', writtenAt: T0 - 2 * HOUR, isFollowing: false },
	];
	api.mockImplementation(async (endpoint: string, params: any) => {
		const serverTime = iso(Date.now() + skew);
		switch (endpoint) {
			case 'mech/hitokoto/list': return { serverTime, items: rows.map(row => ({ user: { id: row.id, username: row.id }, isFollowing: row.isFollowing, ...raw(row) })) };
			case 'mech/hitokoto/show': {
				const row = rows.find(x => x.id === params.userId);
				return { serverTime, hitokoto: row == null ? null : raw(row) };
			}
			case 'mech/hitokoto/update': return { serverTime, ...raw({ text: params.text, writtenAt: Date.now() }), visibility: 'followers' };
			default: return undefined;
		}
	});
});

afterEach(() => {
	visibility = 'hidden';
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.restoreAllMocks();
	api.mockReset();
	visibility = 'visible';
	for (const path of ['@/i.js', '@/instance.js', '@/utility/misskey-api.js', '@/preferences.js']) vi.doUnmock(path);
});

describe('文の数え方', () => {
	test('サーバーと同じく、整えてからコードポイントで数える', () => {
		expect(normalizeHitokotoText(' a\r\nb\u202e\0 ')).toBe('a b');
		expect(normalizeHitokotoText('a\u{e0041}b')).toBe('ab');
		expect(remainingHitokotoLength('')).toBe(60);
		expect(remainingHitokotoLength(' 😀 ')).toBe(59);
		expect(remainingHitokotoLength('あ'.repeat(60))).toBe(0);
		expect(remainingHitokotoLength('あ'.repeat(61))).toBe(-1);
	});

	test('見えない文字だけなら空とみなす', () => {
		for (const text of ['', ' \u3000', '\u200b', '\u2800', '\u3164', '\u{e0041}', '<plain> </plain>', ' <plain>\u200b</plain>']) expect(isEmptyHitokotoText(text)).toBe(true);
		for (const text of ['\u200b。', '<plain>a</plain>', '<plain></plain>', ':gear:', '👍']) expect(isEmptyHitokotoText(text)).toBe(false);
	});
});

describe('一覧を読む', () => {
	test('起動のときは待ってから 1 回だけ読み、5 分ごとに読み直す', async () => {
		const store = await load();
		store.startHitokoto();
		store.startHitokoto();
		await vi.advanceTimersByTimeAsync(store.START_DELAY - 1);
		expect(listCalls()).toBe(0);
		expect(store.isHitokotoListShown.value).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(listCalls()).toBe(1);
		expect(store.isHitokotoListShown.value).toBe(true);
		await vi.advanceTimersByTimeAsync(5 * MIN - 1);
		expect(listCalls()).toBe(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(listCalls()).toBe(2);
	});

	test('自分・フォロー中・ほかの人に分かれる。印は問い合わせずに分かる', async () => {
		const store = await start();
		expect(store.myHitokoto.value?.text).toBe('自分');
		expect(store.followingHitokotos.value.map(x => x.text)).toEqual(['フォロー中']);
		expect(store.hasHitokotoMark('carol')).toBe(true);
		expect(store.hasHitokotoMark('dave')).toBe(false);
		expect(store.getHitokoto('carol')?.text).toBe('ほかの人');
		expect(api).toHaveBeenCalledTimes(1);
	});

	test('ログインしていなければ読まない', async () => {
		await start(null);
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(api).not.toHaveBeenCalled();
	});

	test('隠れている間は読まず、戻ったときに読む', async () => {
		await start();
		setVisibility('hidden');
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(listCalls()).toBe(1);
		setVisibility('visible');
		await vi.advanceTimersByTimeAsync(0);
		expect(listCalls()).toBe(2);
	});

	test('すぐ戻ったときは、使い回す', async () => {
		await start();
		setVisibility('hidden');
		await vi.advanceTimersByTimeAsync(MIN);
		setVisibility('visible');
		await vi.advanceTimersByTimeAsync(0);
		expect(listCalls()).toBe(1);
	});

	test('読めなかったら、1 分空けて読み直す', async () => {
		api.mockRejectedValueOnce(new TypeError('network'));
		const store = await start();
		// 書く入口と設定は、一覧が読めなくても出す
		expect(store.isHitokotoAvailable.value).toBe(true);
		expect(store.isHitokotoListShown.value).toBe(false);
		await vi.advanceTimersByTimeAsync(MIN);
		expect(listCalls()).toBe(2);
		expect(store.isHitokotoListShown.value).toBe(true);
	});
});

describe('使えないサーバー・使わない設定', () => {
	test.each([[true, true], [false, false]])('サーバー情報で使えないと分かれば、1 度も問い合わせず、何も出さない (一覧 %s、印 %s)', async (list, mark) => {
		showList.value = list;
		showMark.value = mark;
		instance.mechHitokotoAvailable = false;
		const store = await start();
		expect(store.isHitokotoAvailable.value).toBe(false);
		expect(store.isHitokotoListShown.value).toBe(false);
		store.discardHitokoto('bob');
		expect(await store.fetchHitokoto('bob')).toBeNull();
		setVisibility('hidden');
		setVisibility('visible');
		showMark.value = !mark;
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(api).not.toHaveBeenCalled();
	});

	test('サーバー情報があとから届いて使えると分かれば、読み始める', async () => {
		delete instance.mechHitokotoAvailable;
		const store = await start();
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(store.isHitokotoAvailable.value).toBe(false);
		expect(api).not.toHaveBeenCalled();
		instance.mechHitokotoAvailable = true;
		await vi.advanceTimersByTimeAsync(0);
		expect(listCalls()).toBe(1);
		expect(store.isHitokotoListShown.value).toBe(true);
	});

	test.each(['HITOKOTO_DISABLED', 'NO_SUCH_ENDPOINT'])('%s が返ったら、二度と問い合わせず、何も出さない', async (code) => {
		api.mockRejectedValue({ code });
		const store = await start();
		expect(listCalls()).toBe(1);
		await vi.advanceTimersByTimeAsync(HOUR);
		setVisibility('hidden');
		setVisibility('visible');
		store.discardHitokoto('bob');
		expect(await store.fetchHitokoto('bob')).toBeNull();
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(api).toHaveBeenCalledTimes(1);
		expect(store.isHitokotoAvailable.value).toBe(false);
		expect(store.isHitokotoListShown.value).toBe(false);
	});

	test.each(['AUTHENTICATION_FAILED', 'CREDENTIAL_REQUIRED'])('ログインが切れて %s が返ったら、読み直しを止める', async (code) => {
		const store = await start();
		expect(store.hasHitokotoMark('bob')).toBe(true);
		api.mockRejectedValue({ code });
		await vi.advanceTimersByTimeAsync(5 * MIN);
		expect(listCalls()).toBe(2);
		await vi.advanceTimersByTimeAsync(HOUR);
		setVisibility('hidden');
		setVisibility('visible');
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(api).toHaveBeenCalledTimes(2);
		expect(store.hasHitokotoMark('bob')).toBe(false);
	});

	test('一覧と印の両方を消すと読まない。片方でも戻すと読む', async () => {
		showList.value = false;
		showMark.value = false;
		const store = await start();
		await vi.advanceTimersByTimeAsync(HOUR);
		expect(api).not.toHaveBeenCalled();
		// 設定を戻す場所は出す
		expect(store.isHitokotoAvailable.value).toBe(true);
		showMark.value = true;
		await vi.advanceTimersByTimeAsync(0);
		expect(listCalls()).toBe(1);
		expect(store.hasHitokotoMark('carol')).toBe(true);
		expect(store.isHitokotoListShown.value).toBe(false);
	});

	test('印だけを消せる', async () => {
		const store = await start();
		showMark.value = false;
		expect(store.hasHitokotoMark('bob')).toBe(false);
		expect(store.isHitokotoListShown.value).toBe(true);
	});
});

describe('アイコンの描き直し', () => {
	/** 人ごとに、描き直した回数を数える */
	async function mountAvatars(ids: string[]) {
		const { render, cleanup } = await import('@testing-library/vue');
		const { default: MkAvatar } = await import('@/components/global/MkAvatar.vue');
		const { defineComponent, h, nextTick } = await import('vue');
		const updated: Record<string, number> = Object.fromEntries(ids.map(id => [id, 0]));
		const Avatars = defineComponent(() => () => ids.map(id => h(MkAvatar, {
			key: id,
			user: { id, username: id, host: null, name: id, avatarUrl: '/a.png', avatarBlurhash: null, avatarDecorations: [], isCat: false } as never,
		})));
		const view = render(Avatars, {
			global: {
				directives: { 'user-preview': {} },
				mixins: [{ updated(this: { $props: { user?: { id: string } } }) { if (this.$props.user != null) updated[this.$props.user.id]++; } }],
			},
		});
		return { updated, nextTick, cleanup, marks: () => view.container.querySelectorAll('span[aria-hidden="true"]').length };
	}

	test('印のある人が同じなら描き直さず、変わったときは変わった人だけを描き直す', async () => {
		const store = await start({ id: 'me', username: 'me', host: null, policies: {} });
		const { updated, nextTick, cleanup, marks } = await mountAvatars(['me', 'bob', 'carol', 'dave']);
		expect(marks()).toBe(3);
		// 文だけが変わる
		rows[1].text = '別の文';
		rows.reverse();
		await vi.advanceTimersByTimeAsync(5 * MIN);
		await nextTick();
		expect(listCalls()).toBe(2);
		expect(store.getHitokoto('bob')?.text).toBe('別の文');
		expect(updated).toEqual({ me: 0, bob: 0, carol: 0, dave: 0 });
		rows = rows.filter(x => x.id !== 'carol');
		await vi.advanceTimersByTimeAsync(5 * MIN);
		await nextTick();
		expect(marks()).toBe(2);
		expect(updated).toEqual({ me: 0, bob: 0, carol: 1, dave: 0 });
		cleanup();
	});
});

describe('24 時間で消える', () => {
	test('画面を開いたままでも、読み直しを待たずに消える', async () => {
		// あと 1 分で消える
		rows[1].writtenAt = T0 - 24 * HOUR + MIN;
		const store = await start();
		await vi.advanceTimersByTimeAsync(MIN - store.START_DELAY - 1);
		expect(store.followingHitokotos.value).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(listCalls()).toBe(1);
		expect(store.followingHitokotos.value).toHaveLength(0);
		expect(store.hasHitokotoMark('bob')).toBe(false);
		expect(store.hasHitokotoMark('carol')).toBe(true);
	});

	test.each([-3 * HOUR, 3 * HOUR])('端末の時計がずれていても、残りの時間は変わらない (%d ミリ秒)', async (value) => {
		skew = value;
		const store = await start();
		expect(store.getHitokoto('bob')?.expiresAt).toBe(T0 + HOUR);
		// 書いた時刻は、サーバーの返したまま
		expect(store.getHitokoto('bob')?.writtenAt).toBe(iso(T0 - 23 * HOUR + skew));
	});
});

describe('書く・消す・捨てる', () => {
	test('書くと、サーバーの決めた範囲ですぐに出て、一覧も読み直す', async () => {
		const store = await start();
		const written = await store.writeHitokoto('新しい文', 'everyone');
		expect(written).toMatchObject({ text: '新しい文', visibility: 'followers' });
		expect(store.myHitokoto.value).toMatchObject({ text: '新しい文', visibility: 'followers' });
		expect(store.followingHitokotos.value).toHaveLength(1);
		rows[0].text = '新しい文';
		// 続けて読むときは 10 秒空ける
		await vi.advanceTimersByTimeAsync(store.MIN_INTERVAL - 1);
		expect(listCalls()).toBe(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(listCalls()).toBe(2);
		expect(store.myHitokoto.value?.text).toBe('新しい文');
	});

	test('消すと、すぐに消える', async () => {
		const store = await start();
		await store.deleteHitokoto();
		expect(api).toHaveBeenCalledWith('mech/hitokoto/delete', {});
		expect(store.myHitokoto.value).toBeNull();
	});

	test('書くのに失敗したら、前の分を残す', async () => {
		const store = await start();
		api.mockRejectedValueOnce({ code: 'CONTAINS_PROHIBITED_WORDS' });
		await expect(store.writeHitokoto('a', 'followers')).rejects.toMatchObject({ code: 'CONTAINS_PROHIBITED_WORDS' });
		expect(store.myHitokoto.value?.text).toBe('自分');
	});

	test('ブロックなどのあとは、その人の分がすぐに消え、残りも読み直す', async () => {
		const store = await start();
		store.discardHitokoto('bob');
		expect(store.hasHitokotoMark('bob')).toBe(false);
		expect(store.hasHitokotoMark('carol')).toBe(true);
		await vi.advanceTimersByTimeAsync(store.MIN_INTERVAL);
		expect(listCalls()).toBe(2);
	});

	test('続けて操作しても、1 分に 10 回を超えて読まない', async () => {
		const store = await start();
		const before = listCalls();
		for (let i = 0; i < 60; i++) {
			store.discardHitokoto('bob');
			await vi.advanceTimersByTimeAsync(SEC);
		}
		expect(listCalls() - before).toBeLessThan(10);
	});

	test('操作の前に送った問い合わせの返事は使わず、読み直す', async () => {
		const store = await load();
		let resolve = (_: unknown) => {};
		api.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
		store.startHitokoto();
		await vi.advanceTimersByTimeAsync(store.START_DELAY);
		store.discardHitokoto('bob');
		resolve({ serverTime: iso(Date.now()), items: [{ user: { id: 'bob' }, isFollowing: true, ...raw(rows[1]) }] });
		await vi.advanceTimersByTimeAsync(0);
		expect(store.hasHitokotoMark('bob')).toBe(false);
		rows = [];
		await vi.advanceTimersByTimeAsync(store.MIN_INTERVAL);
		expect(listCalls()).toBe(2);
		expect(store.hasHitokotoMark('bob')).toBe(false);
	});
});

describe('1 人を読む', () => {
	test('見えないとき・無いときは null', async () => {
		const store = await start();
		expect(await store.fetchHitokoto('carol')).toMatchObject({ text: 'ほかの人' });
		expect(await store.fetchHitokoto('dave')).toBeNull();
	});

	test('回数の上限などで読めなければ、一覧の分を使う', async () => {
		const store = await start();
		api.mockRejectedValueOnce({ code: 'RATE_LIMIT_EXCEEDED' });
		expect(await store.fetchHitokoto('carol')).toMatchObject({ text: 'ほかの人' });
	});
});
