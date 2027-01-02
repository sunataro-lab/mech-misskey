/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 期限つきワードミュート: 期限の境目、読めない設定、2 台で使うとき、書いてはいけないとき、ノート・返信・通知への効き方、設定の画面

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import locales from 'i18n';
import type { ILocale } from 'i18n';
import type * as Misskey from 'misskey-js';
import type * as Light from '@/utility/mech-timed-mute.js';
import type * as Store from '@/utility/mech-timed-mute-store.js';
import { checkWordMute } from '@/utility/check-word-mute.js';
import { useNote } from '@/composables/use-note.js';
import { MAX_ACTIVE, MAX_EXPIRED, mutedWordsWithTimed, parseTimedMutes, setTimedMutes, timedMutes } from '@/utility/mech-timed-mute.js';
import { applyOp, loadTimedMutes, normalizeWords, recentlyExpired, saveTimedMute } from '@/utility/mech-timed-mute-store.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n, updateI18n } from '@/i18n.js';
import MkMechTimedMute from '@/components/MkMechTimedMute.vue';
import MkNoteSub from '@/components/MkNoteSub.vue';
import MkNotification from '@/components/MkNotification.vue';
import 'intersection-observer';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2027, 0, 2, 3, 0, 0);
const COPY = 'miux:mechTimedMute:me';

const { me, login, api, toast, alert, confirm, popupMenu } = vi.hoisted(() => {
	const user = { id: 'me', username: 'me', host: null, mutedWords: [] as (string | string[])[], hardMutedWords: [] as (string | string[])[], policies: {} };
	return {
		me: user, login: { user: user as typeof user | null },
		// 設定などの読み込みでも呼ばれる
		api: vi.fn(async (..._: any[]): Promise<unknown> => []), toast: vi.fn(), alert: vi.fn(async () => {}), confirm: vi.fn(async () => ({ canceled: false })), popupMenu: vi.fn(),
	};
});
vi.mock('@/i.js', () => ({ get $i() { return login.user; }, ensureSignin: () => me, iAmModerator: false, iAmAdmin: false }));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: api }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), toast, alert, confirm, popupMenu }));

/** 文言を差し替える。引数つきの文言は、はじめに使った言語のものが残るので消す */
function useLocale(locale: unknown): void {
	updateI18n(locale as never);
	(i18n as unknown as { tsxCache?: unknown }).tsxCache = undefined;
}

/** サーバーの registry の代わり。undefined は、まだ項目が無い */
const server: { value: unknown; failGet: boolean; failSet: boolean; gets: number; sets: unknown[]; onSet: (() => void) | null } = { value: undefined, failGet: false, failSet: false, gets: 0, sets: [], onSet: null };

const mute = (words: string, until: number, over: Partial<Light.TimedMute> = {}): Light.TimedMute => ({ id: words, words, hard: false, until, ...over });
const stored = (...items: Light.TimedMute[]) => ({ v: 1, items });
const serverItems = () => (server.value as { items: Light.TimedMute[] }).items;
const serverWords = () => serverItems().map(x => x.words).sort();

beforeEach(() => {
	Object.assign(server, { value: undefined, failGet: false, failSet: false, gets: 0, sets: [], onSet: null });
	me.mutedWords = [];
	me.hardMutedWords = [];
	login.user = me;
	api.mockImplementation(async (endpoint: string, params: { scope: string[]; key: string; value: unknown }) => {
		if (params?.key === 'timedMute') expect(params.scope).toEqual(['client', 'mech']);
		else return [];
		if (endpoint === 'i/registry/get') {
			server.gets++;
			if (server.failGet) throw Object.assign(new Error(), { code: 'INTERNAL_ERROR' });
			if (server.value === undefined) throw Object.assign(new Error(), { code: 'NO_SUCH_KEY' });
			return structuredClone(server.value);
		}
		if (endpoint === 'i/registry/set') {
			if (server.failSet) throw new TypeError('network');
			server.value = structuredClone(params.value);
			server.sets.push(server.value);
			server.onSet?.();
			return null;
		}
		return [];
	});
	vi.useFakeTimers({ toFake: ['Date'], now: NOW });
	window.localStorage.removeItem(COPY);
	setTimedMutes([]);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.clearAllMocks();
	useLocale(locales['en-US']);
});

describe('判定に渡す一覧', () => {
	const base = ['/a/', ['b', 'c']];

	test('期限つきが無いときと、ログインしていないときは、渡したものをそのまま返す', () => {
		for (const kind of ['soft', 'hard', 'both'] as const) expect(mutedWordsWithTimed(base, kind)).toBe(base);
		setTimedMutes([mute('x', NOW - 1)]);
		for (const kind of ['soft', 'hard', 'both'] as const) expect(mutedWordsWithTimed(base, kind)).toBe(base);
		setTimedMutes([mute('x', NOW + 1)]);
		login.user = null;
		expect(mutedWordsWithTimed(base, 'soft')).toBe(base);
	});

	test('期限の 1 ミリ秒前まで効き、ちょうどで外れる。時計が戻れば、また効く', () => {
		setTimedMutes([mute('x', NOW + HOUR)]);
		vi.setSystemTime(NOW + HOUR - 1);
		expect(mutedWordsWithTimed(base, 'soft')).toEqual([...base, ['x']]);
		vi.setSystemTime(NOW + HOUR);
		expect(mutedWordsWithTimed(base, 'soft')).toBe(base);
		vi.setSystemTime(NOW);
		expect(mutedWordsWithTimed(base, 'soft')).toEqual([...base, ['x']]);
		for (const wrong of [0, -1e12, 8e15]) {
			vi.setSystemTime(wrong);
			expect(() => mutedWordsWithTimed(base, 'both')).not.toThrow();
		}
	});

	test('種類ごとに分ける', () => {
		setTimedMutes([mute('s', NOW + 1), mute('h', NOW + 1, { hard: true })]);
		expect(mutedWordsWithTimed([], 'soft')).toEqual([['s']]);
		expect(mutedWordsWithTimed([], 'hard')).toEqual([['h']]);
		expect(mutedWordsWithTimed([], 'both')).toEqual([['s'], ['h']]);
	});

	test('期限が残っている集合が変わるまで、同じ配列を返す。渡すものごとに作る', () => {
		const other = [['z']];
		setTimedMutes([mute('x', NOW + HOUR), mute('y', NOW + DAY)]);
		const first = mutedWordsWithTimed(base, 'soft');
		const second = mutedWordsWithTimed(other, 'soft');
		expect(second).toEqual([['z'], ['x'], ['y']]);
		vi.setSystemTime(NOW + HOUR - 1);
		expect(mutedWordsWithTimed(base, 'soft')).toBe(first);
		expect(mutedWordsWithTimed(other, 'soft')).toBe(second);
		// 延ばしただけでは、言葉は変わらない
		setTimedMutes([mute('x', NOW + 2 * HOUR), mute('y', NOW + DAY)]);
		expect(mutedWordsWithTimed(base, 'soft')).toBe(first);
		vi.setSystemTime(NOW + 2 * HOUR);
		const later = mutedWordsWithTimed(base, 'soft');
		expect(later).toEqual([...base, ['y']]);
		expect(mutedWordsWithTimed(base, 'soft')).toBe(later);
	});

	test('空白は AND、スラッシュで囲むと正規表現。このブラウザで読めない正規表現でも落ちない', () => {
		const hit = (words: string, text: string) => {
			setTimedMutes([mute(words, NOW + 1)]);
			return checkWordMute({ userId: 'bob', text, cw: null }, null, mutedWordsWithTimed([], 'soft')) !== false;
		};
		expect(hit('最終回 ネタバレ', '最終回のネタバレ')).toBe(true);
		expect(hit('最終回 ネタバレ', '最終回を見た')).toBe(false);
		expect(hit('/第[0-9]+ 話/i', '第12 話')).toBe(true);
		expect(hit('/第[0-9]+ 話/i', '第 話')).toBe(false);
		expect(hit('/(/', '(')).toBe(false);
	});
});

describe('保存された形を読む', () => {
	test.each([
		['無い', undefined], ['null', null], ['文字', 'x'], ['配列', []], ['版が無い', { items: [] }], ['一覧が無い', { v: 1 }],
		['期限が文字', stored(mute('x', '1' as never))], ['期限が無限', stored(mute('x', Infinity))], ['言葉が空', stored(mute(' ', 1, { id: 'a' }))],
		['言葉が長い', stored(mute('x'.repeat(201), 1))], ['種類が無い', stored({ id: 'x', words: 'x', until: 1 } as never)],
		['1 件だけおかしい', stored(mute('x', 1), null as never)], ['多すぎる', stored(...Array.from({ length: 101 }, (_, i) => mute(`w${i}`, 1)))],
	])('%s: 壊れている', (_, value) => {
		expect(parseTimedMutes(value)).toBe('broken');
	});

	test('新しい版と、正しい形', () => {
		expect(parseTimedMutes({ v: 2, whatever: true })).toBe('newer');
		expect(parseTimedMutes(stored())).toEqual([]);
		expect(parseTimedMutes(stored(mute('x', 1)))).toEqual([mute('x', 1)]);
	});
});

describe('打った言葉をそろえる', () => {
	test('空白を詰める。正規表現の中は触らない', () => {
		expect(normalizeWords('  a   b ')).toEqual({ words: 'a b' });
		expect(normalizeWords('a\nb')).toEqual({ words: 'a b' });
		expect(normalizeWords(' /a  b/i ')).toEqual({ words: '/a  b/i' });
	});

	test('空・長すぎる・正規表現の誤り', () => {
		expect(normalizeWords('   ')).toEqual({ error: 'empty' });
		expect(normalizeWords('あ'.repeat(200))).toEqual({ words: 'あ'.repeat(200) });
		expect(normalizeWords('あ'.repeat(201))).toEqual({ error: 'tooLong' });
		expect(normalizeWords('/(/')).toMatchObject({ error: 'regexp' });
		expect(normalizeWords('/a/zz')).toMatchObject({ error: 'regexp' });
	});
});

describe('操作を 1 つ当てる', () => {
	test('50 件まで足せる。過ぎたものは数えない。消すことと延ばすことは、いつでもできる', () => {
		const full = Array.from({ length: 50 }, (_, i) => mute(`w${i}`, NOW + HOUR));
		const extra = { type: 'add', item: mute('new', NOW + HOUR) } as const;
		expect(MAX_ACTIVE).toBe(50);
		expect(applyOp(full.slice(1), extra, NOW)).toHaveLength(50);
		expect(applyOp(full, extra, NOW)).toBe('tooMany');
		expect(applyOp([...full.slice(1), mute('old', NOW)], extra, NOW)).toHaveLength(51);
		expect(applyOp([...full, mute('old', NOW)], { type: 'extend', id: 'old', by: DAY }, NOW)).toBe('tooMany');
		expect(applyOp(full, { type: 'extend', id: 'w0', by: DAY }, NOW)).toHaveLength(50);
		expect(applyOp(full, { type: 'remove', id: 'w0' }, NOW)).toHaveLength(49);
	});

	test('延ばすのは今の期限から。過ぎていれば今から', () => {
		const items = [mute('a', NOW + HOUR), mute('b', NOW - HOUR)];
		expect(applyOp(items, { type: 'extend', id: 'a', by: DAY }, NOW)).toEqual([mute('a', NOW + HOUR + DAY), mute('b', NOW - HOUR)]);
		expect(applyOp(items, { type: 'extend', id: 'b', by: DAY }, NOW)).toEqual([mute('a', NOW + HOUR), mute('b', NOW + DAY)]);
		expect(applyOp(items, { type: 'extend', id: 'c', by: DAY }, NOW)).toBe('gone');
	});

	test('同じ言葉は重ねない。過ぎた分は置き換える。隠し方が違えば別のもの', () => {
		const again = mute('a', NOW + DAY, { id: 'again' });
		expect(applyOp([mute('a', NOW + 1)], { type: 'add', item: again }, NOW)).toBe('exists');
		expect(applyOp([mute('a', NOW)], { type: 'add', item: again }, NOW)).toEqual([again]);
		expect(applyOp([mute('a', NOW + 1, { hard: true })], { type: 'add', item: again }, NOW)).toHaveLength(2);
	});

	test('過ぎて 7 日で片付ける。残すのは新しいほうから 50 件', () => {
		const items = [mute('6日', NOW - 7 * DAY + 1), mute('7日', NOW - 7 * DAY), mute('生', NOW + 1)];
		expect(recentlyExpired(items, NOW).map(x => x.words)).toEqual(['6日']);
		expect(applyOp(items, { type: 'remove', id: 'none' }, NOW)).toEqual([items[0], items[2]]);
		const many = Array.from({ length: 60 }, (_, i) => mute(`e${i}`, NOW - i));
		expect(applyOp(many, { type: 'remove', id: 'none' }, NOW)).toEqual(many.slice(0, MAX_EXPIRED));
	});
});

describe('サーバーへの保存', () => {
	test('項目が無いときだけ、空から書く。書いたあとに読み直し、端末にも写す', async () => {
		expect(await saveTimedMute({ type: 'add', item: mute('x', NOW + HOUR) })).toBe('ok');
		expect(server.value).toEqual(stored(mute('x', NOW + HOUR)));
		expect(server.gets).toBe(2);
		expect(JSON.parse(window.localStorage.getItem(COPY)!)).toEqual(stored(mute('x', NOW + HOUR)));
		expect(mutedWordsWithTimed([], 'soft')).toEqual([['x']]);
	});

	test.each([
		['読めない', 'failed', () => { server.failGet = true; server.value = stored(mute('大事', NOW + DAY)); }],
		['壊れている', 'broken', () => { server.value = { v: 1, items: [mute('大事', NOW + DAY), { id: 1 }] }; }],
		['null', 'broken', () => { server.value = null; }],
		['新しい版', 'newer', () => { server.value = { v: 2, items: {} }; }],
	])('%sときは、どの操作でも書かない', async (_, expected, prepare) => {
		prepare();
		const before = structuredClone(server.value);
		for (const op of [
			{ type: 'add', item: mute('x', NOW + HOUR) }, { type: 'extend', id: '大事', by: DAY }, { type: 'setUntil', id: '大事', until: NOW + 1 }, { type: 'remove', id: '大事' },
		] as Store.TimedMuteOp[]) expect(await saveTimedMute(op)).toBe(expected);
		expect(server.sets).toEqual([]);
		expect(server.value).toEqual(before);
	});

	test('通信の失敗では端末の写しを残し、読み取れない値は判定で無いものとして扱う', async () => {
		setTimedMutes([mute('x', NOW + HOUR)]);
		server.failGet = true;
		expect(await loadTimedMutes()).toBe('failed');
		expect(mutedWordsWithTimed([], 'soft')).toEqual([['x']]);
		server.failGet = false;
		server.value = { v: 2 };
		expect(await loadTimedMutes()).toBe('newer');
		expect(mutedWordsWithTimed([], 'soft')).toEqual([]);
		expect(window.localStorage.getItem(COPY)).toBeNull();
	});

	test('期限が過ぎただけでは書かない。次に変えたときに、7 日を過ぎた分を片付ける', async () => {
		server.value = stored(mute('古い', NOW - 8 * DAY), mute('切れた', NOW - 1), mute('生', NOW + 1));
		expect(await loadTimedMutes()).toBe('ok');
		vi.setSystemTime(NOW + HOUR);
		mutedWordsWithTimed([], 'soft');
		expect(await loadTimedMutes()).toBe('ok');
		expect(server.sets).toEqual([]);
		expect(await saveTimedMute({ type: 'remove', id: '切れた' })).toBe('ok');
		expect(serverWords()).toEqual(['生']);
	});

	test('書いた直後にほかの端末に消されたら 1 回だけやり直し、それでもだめなら知らせる', async () => {
		const overwrite = () => { server.value = stored(mute('別', NOW + DAY)); };
		server.onSet = () => {
			overwrite();
			server.onSet = null;
		};
		expect(await saveTimedMute({ type: 'add', item: mute('x', NOW + HOUR) })).toBe('ok');
		expect(serverWords()).toEqual(['x', '別'].sort());
		expect(server.sets).toHaveLength(2);

		server.sets = [];
		server.onSet = overwrite;
		expect(await saveTimedMute({ type: 'add', item: mute('y', NOW + HOUR) })).toBe('lost');
		expect(server.sets).toHaveLength(2);
	});

	test('やり直しで二重に延ばさない', async () => {
		const before = stored(mute('x', NOW + HOUR));
		server.value = before;
		server.onSet = () => {
			server.value = before;
			server.onSet = null;
		};
		expect(await saveTimedMute({ type: 'extend', id: 'x', by: DAY })).toBe('ok');
		expect(serverItems()[0].until).toBe(NOW + HOUR + DAY);
	});

	test('書けなかったとき、書いたあとに読めないとき、もう無いとき', async () => {
		server.failSet = true;
		expect(await saveTimedMute({ type: 'add', item: mute('x', NOW + HOUR) })).toBe('failed');
		expect(timedMutes.value).toEqual([]);
		server.failSet = false;
		server.onSet = () => { server.failGet = true; };
		expect(await saveTimedMute({ type: 'add', item: mute('x', NOW + HOUR) })).toBe('unverified');
		expect(mutedWordsWithTimed([], 'soft')).toEqual([['x']]);
		server.failGet = false;
		server.sets = [];
		expect(await saveTimedMute({ type: 'extend', id: 'none', by: DAY })).toBe('gone');
		expect(await saveTimedMute({ type: 'remove', id: 'none' })).toBe('ok');
		expect(server.sets).toEqual([]);
	});

	test('続けて押しても、1 つずつ順に書く', async () => {
		const results = await Promise.all(['a', 'b', 'c'].map(words => saveTimedMute({ type: 'add', item: mute(words, NOW + HOUR) })));
		expect(results).toEqual(['ok', 'ok', 'ok']);
		expect(serverWords()).toEqual(['a', 'b', 'c']);
	});
});

describe('2 台で使う', () => {
	/** 別の端末。メモリの中の一覧と、端末の写しを別に持つ */
	async function device(): Promise<{ light: typeof Light; store: typeof Store }> {
		vi.resetModules();
		const light = await import('@/utility/mech-timed-mute.js');
		return { light, store: await import('@/utility/mech-timed-mute-store.js') };
	}

	test('古い一覧から別々に足す・延ばす・消しても、消えたり戻ったりしない', async () => {
		server.value = stored(mute('消す', NOW + DAY), mute('延ばす', NOW + DAY), mute('残る', NOW + DAY));
		const pc = await device();
		const phone = await device();
		await pc.store.loadTimedMutes();
		await phone.store.loadTimedMutes();

		expect(await pc.store.saveTimedMute({ type: 'add', item: mute('PC', NOW + DAY) })).toBe('ok');
		expect(await pc.store.saveTimedMute({ type: 'remove', id: '消す' })).toBe('ok');
		// スマホは、ここまでの変更をまだ知らない
		expect(phone.light.timedMutes.value.map(x => x.words)).toEqual(['消す', '延ばす', '残る']);
		expect(await phone.store.saveTimedMute({ type: 'extend', id: '延ばす', by: DAY })).toBe('ok');
		expect(await phone.store.saveTimedMute({ type: 'add', item: mute('スマホ', NOW + DAY) })).toBe('ok');

		expect(serverWords()).toEqual(['PC', 'スマホ', '延ばす', '残る'].sort());
		expect(serverItems().find(x => x.words === '延ばす')!.until).toBe(NOW + 2 * DAY);
		// 消した言葉は、古い一覧から延ばしても戻らない
		expect(await phone.store.saveTimedMute({ type: 'extend', id: '消す', by: DAY })).toBe('gone');
		expect(serverWords()).not.toContain('消す');
	});

	test('起動のときは端末の写しで判定し、少しあとにサーバーの値を読む。画面に戻ったときは 10 分に 1 回まで', async () => {
		vi.useFakeTimers({ now: NOW });
		window.localStorage.setItem(COPY, JSON.stringify(stored(mute('写し', NOW + DAY))));
		server.value = stored(mute('サーバー', NOW + DAY));
		const { light } = await device();
		const words = () => light.mutedWordsWithTimed([], 'soft');
		// ほかの試験で用意した分が動かないように、この端末の分だけを呼ぶ
		const listen = vi.spyOn(window.document, 'addEventListener');
		expect(words()).toEqual([['写し']]);
		const comeBack = listen.mock.calls.find(x => x[0] === 'visibilitychange')![1] as () => void;
		listen.mockRestore();
		expect(server.gets).toBe(0);
		await vi.advanceTimersByTimeAsync(2000);
		await vi.waitFor(() => expect(words()).toEqual([['サーバー']]));
		expect(server.gets).toBe(1);

		vi.setSystemTime(NOW + 2000 + 10 * 60 * 1000 - 1);
		comeBack();
		await vi.advanceTimersByTimeAsync(0);
		expect(server.gets).toBe(1);
		vi.setSystemTime(NOW + 2000 + 10 * 60 * 1000);
		comeBack();
		await vi.waitFor(() => expect(server.gets).toBe(2));
		expect(server.sets).toEqual([]);
	});

	test.each([['壊れた JSON', '{'], ['形が違う', '{"v":1}'], ['新しい版', '{"v":9}']])('端末の写しが%sでも落ちない', async (_, copy) => {
		window.localStorage.setItem(COPY, copy);
		const { light } = await device();
		const base = [['a']];
		expect(light.mutedWordsWithTimed(base, 'soft')).toBe(base);
	});

	test('ログインしていなければ、何もしない', async () => {
		vi.useFakeTimers({ now: NOW });
		login.user = null;
		const { light } = await device();
		light.mutedWordsWithTimed([], 'soft');
		await vi.advanceTimersByTimeAsync(60_000);
		expect(server.gets).toBe(0);
	});
});

describe('ノート・返信・通知', () => {
	const bob = { id: 'bob', username: 'bob', host: null, name: 'Bob', avatarUrl: '/a.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'unknown', isCat: false, isBot: false };
	const note = (text: string) => ({
		id: 'n1', createdAt: new Date(NOW).toISOString(), text, cw: null, userId: 'bob', user: bob, visibility: 'public',
		reactions: {}, reactionEmojis: {}, reactionCount: 0, renoteCount: 0, repliesCount: 0, fileIds: [], files: [], renoteId: null, replyId: null, poll: null,
	}) as unknown as Misskey.entities.Note;
	const mount = (component: object, props: Record<string, unknown>) => render(component as never, { props, global: { directives, components } } as never);
	const items = [mute('ソフト', NOW + HOUR), mute('ハード', NOW + HOUR, { hard: true })];

	const judge = (text: string) => {
		let result: { muted: unknown; hardMuted: unknown } | null = null;
		mount({ setup() {
			const { muted, hardMuted } = useNote({ note: note(text), withHardMute: true, mock: true });
			result = { muted: muted.value, hardMuted };
			return () => null;
		} }, {});
		return result!;
	};

	test('ノート: 種類ごとに最小化と非表示を分け、期限が過ぎたら普通に出す', () => {
		setTimedMutes(items);
		expect(judge('ソフトの話')).toEqual({ muted: [['ソフト']], hardMuted: false });
		expect(judge('ハードの話')).toEqual({ muted: false, hardMuted: [['ハード']] });
		expect(judge('ほかの話')).toEqual({ muted: false, hardMuted: false });
		vi.setSystemTime(NOW + HOUR);
		expect(judge('ソフトの話')).toEqual({ muted: false, hardMuted: false });
		expect(judge('ハードの話')).toEqual({ muted: false, hardMuted: false });
	});

	test.each([['返信の欄', (text: string) => mount(MkNoteSub, { note: note(text) })], ['通知', (text: string) => mount(MkNotification, {
		notification: { id: 'x', type: 'reaction', createdAt: new Date(NOW).toISOString(), reaction: '❤', userId: 'bob', user: bob, note: note(text) },
	})]])('%s: どちらの種類でも本文を隠す', (_, show) => {
		setTimedMutes(items);
		for (const text of ['ソフトの話', 'ハードの話']) {
			expect(show(text).container.textContent).not.toContain(text);
			cleanup();
		}
		expect(show('ほかの話').container.textContent).toContain('ほかの話');
		cleanup();
		vi.setSystemTime(NOW + HOUR);
		expect(show('ハードの話').container.textContent).toContain('ハードの話');
	});
});

describe('設定の画面', () => {
	const text = {
		title: 'Timed', description: 'Description', wordsCaption: 'Up to {n}', hard: 'Hide', hardCaption: 'Hide caption', active: 'Active', expiredCaption: '7 days',
		extend: 'Extend', extendFromCurrent: 'From current', reuse: 'Use again', mustBeFuture: 'Must be future', tooLong: 'Up to {n} characters', tooMany: 'Up to {n} items',
		exists: 'Exists', gone: 'Gone', broken: 'Broken', newer: 'Newer', lost: 'Lost', unverified: 'Unverified', failed: 'Failed',
	};

	beforeEach(() => {
		const base = locales['en-US'] as unknown as Record<string, ILocale>;
		useLocale({ ...base, _mech: { ...base._mech, _timedMute: text } });
	});

	const settle = async () => {
		for (let i = 0; i < 20; i++) await Promise.resolve();
		await nextTick();
	};

	async function open() {
		const view = render(MkMechTimedMute as never, { global: { directives, components } } as never);
		await settle();
		const body = () => view.container.textContent ?? '';
		const button = (label: string, n = 0) => [...view.container.querySelectorAll('button')].filter(x => x.textContent?.includes(label))[n];
		const type = async (value: string) => {
			await fireEvent.update(view.container.querySelector('input')!, value);
			await nextTick();
		};
		const press = async (label: string, n = 0) => {
			await fireEvent.click(button(label, n));
			await settle();
		};
		return { ...view, body, button, type, press };
	}

	test('足す。初めの期間は 1 日', async () => {
		const { body, button, type, press } = await open();
		expect(button('Add').disabled).toBe(true);
		await type('  ネタバレ   最終回 ');
		await press('Add');
		expect(serverItems()).toEqual([{ id: expect.any(String), words: 'ネタバレ 最終回', hard: false, until: NOW + DAY }]);
		expect(body()).toContain('ネタバレ 最終回');
		expect(body()).toContain('(1/50)');
		expect(button('Add').disabled).toBe(true);
	});

	test('正規表現の誤りと長すぎる言葉は、送らずに知らせる', async () => {
		const { getAllByRole, type, press } = await open();
		await type('/(/');
		await press('Add');
		expect(getAllByRole('alert')[0].textContent).toContain('SyntaxError');
		await type('x'.repeat(201));
		await press('Add');
		expect(getAllByRole('alert')[0].textContent).toContain('Up to 200 characters');
		expect(server.sets).toEqual([]);
	});

	test('延ばす・もう一度使う・消す', async () => {
		server.value = stored(mute('生', NOW + HOUR), mute('切れた', NOW - HOUR), mute('古い', NOW - 8 * DAY));
		const { body, press } = await open();
		expect(body()).toContain('切れた');
		expect(body()).not.toContain('古い');
		const choose = async (label: string) => {
			const items = popupMenu.mock.lastCall![0] as { text?: string; action?: () => void }[];
			items.find(x => x.text === label)!.action!();
			await settle();
		};
		await press('Extend');
		await choose('3 days');
		expect(serverItems().find(x => x.words === '生')!.until).toBe(NOW + HOUR + 3 * DAY);
		await press('Use again');
		await choose('One hour');
		expect(serverItems().find(x => x.words === '切れた')!.until).toBe(NOW + HOUR);
		expect(body()).toContain('(2/50)');
		// 期限の近い順なので、先頭は「切れた」
		await press('Delete');
		expect(confirm).toHaveBeenCalledOnce();
		expect(serverWords()).toEqual(['生']);
	});

	test('読めないときは、足す欄を出さずに知らせる。再試行で戻る', async () => {
		server.failGet = true;
		server.value = stored(mute('生', NOW + HOUR));
		const { container, body, press } = await open();
		expect(body()).toContain('Failed');
		expect(container.querySelector('input')).toBeNull();
		server.failGet = false;
		await press('Retry');
		expect(body()).toContain('生');
	});
});
