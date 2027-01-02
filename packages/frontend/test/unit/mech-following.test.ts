/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// フォローの整理: 読む順と上限、途中で止めた・失敗したときの続き、並べ方と絞り方、解除

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue';
import type * as Misskey from 'misskey-js';
import type { FollowingFilter, FollowingPageParams, FollowingRow } from '@/utility/mech-following.js';
import { EMPTY_FOLLOWING, limitedUntil, minutesUntil, readFollowing, selectFollowing, toFollowingRow, unfollowFailure } from '@/utility/mech-following.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import MechFollowing from '@/pages/mech-following.vue';
import 'intersection-observer';

type Following = Misskey.entities.Following;

const { api, confirm, alert, account } = vi.hoisted(() => ({
	api: vi.fn(),
	confirm: vi.fn(),
	alert: vi.fn(),
	account: { id: 'me', username: 'me', token: 't', policies: {}, followingCount: 0 },
}));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: (endpoint: string, ...rest: unknown[]) => {
	// ほかの部品が起動のときに呼ぶものは、空で返す
	return endpoint === 'users/following' || endpoint === 'following/delete' ? api(endpoint, ...rest) : Promise.resolve([]);
} }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), confirm, alert }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), $i: account, ensureSignin: () => account }));
vi.mock('@/utility/mech-hitokoto.js', async importOriginal => ({ ...await importOriginal<object>(), discardHitokoto: vi.fn() }));

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	for (const mock of [api, confirm, alert]) mock.mockReset();
});

const DAY = 1000 * 60 * 60 * 24;
const NOW = Date.UTC(2027, 0, 2);

/** n が大きいほど、あとにフォローした人 */
function following(n: number, over: Record<string, unknown> = {}): Following {
	return {
		id: `f${n.toString().padStart(5, '0')}`,
		createdAt: new Date(NOW - 1000 * DAY + n * 1000).toISOString(),
		followerId: 'me',
		followeeId: `u${n}`,
		followee: {
			id: `u${n}`,
			name: `Name ${n}`,
			username: `user${n}`,
			host: null,
			avatarUrl: 'https://example.com/a.png',
			avatarBlurhash: null,
			avatarDecorations: [],
			emojis: {},
			onlineStatus: 'unknown',
			description: 'long text',
			updatedAt: new Date(NOW - n * DAY).toISOString(),
			isFollowed: false,
			isLocked: false,
			...over,
		},
	} as unknown as Following;
}

/** users/following の代わり。フォローの id の新しい順に、untilId より古いものを limit 件まで返す */
function server(count: number, over: (n: number) => Record<string, unknown> = () => ({})) {
	const all = Array.from({ length: count }, (_, i) => following(count - i, over(count - i)));
	const calls: FollowingPageParams[] = [];
	return {
		calls,
		fetchPage: async (params: FollowingPageParams) => {
			calls.push(params);
			return all.filter(f => params.untilId == null || f.id < params.untilId).slice(0, params.limit);
		},
	};
}

const signal = () => new AbortController().signal;

describe('読む', () => {
	test('100 人ずつ、前のページのいちばん古いフォローの続きから読む', async () => {
		const s = server(250);
		const progress: number[] = [];
		const { read, status } = await readFollowing(EMPTY_FOLLOWING, { ...s, signal: signal(), onProgress: n => progress.push(n) });
		expect(status).toBe('done');
		expect(read).toMatchObject({ ended: true, capped: false });
		expect(new Set(read.rows.map(r => r.user.id)).size).toBe(250);
		expect(s.calls).toEqual([{ limit: 100 }, { limit: 100, untilId: 'f00151' }, { limit: 100, untilId: 'f00051' }]);
		expect(progress).toEqual([100, 200]);
	});

	test('0 人', async () => {
		const { read, status } = await readFollowing(EMPTY_FOLLOWING, { ...server(0), signal: signal() });
		expect(status).toBe('done');
		expect(read).toMatchObject({ rows: [], ended: true, capped: false });
	});

	test('ちょうど 5,000 人なら残りは無く、5,001 人なら上限として止まる', async () => {
		const just = await readFollowing(EMPTY_FOLLOWING, { ...server(5000), signal: signal() });
		expect(just.read.rows.length).toBe(5000);
		expect(just.read).toMatchObject({ ended: true, capped: false });

		const s = server(5001);
		const over = await readFollowing(EMPTY_FOLLOWING, { ...s, signal: signal() });
		expect(over.read.rows.length).toBe(5000);
		expect(over.read).toMatchObject({ ended: false, capped: true });
		// 上限のあとは、もう読みに行かない
		const calls = s.calls.length;
		await readFollowing(over.read, { ...s, signal: signal() });
		expect(s.calls.length).toBe(calls);
	});

	test('途中で失敗したら、そこまでの分を返し、続きから読むと抜けも重なりも無い', async () => {
		const s = server(450);
		let broken = true;
		const fetchPage = async (params: FollowingPageParams) => {
			if (broken && s.calls.length === 2) throw new TypeError('network');
			return s.fetchPage(params);
		};
		const first = await readFollowing(EMPTY_FOLLOWING, { fetchPage, signal: signal() });
		expect(first.status).toBe('failed');
		expect(first.read.rows.length).toBe(200);
		expect(first.read).toMatchObject({ ended: false, capped: false });
		broken = false;
		const second = await readFollowing(first.read, { fetchPage, signal: signal() });
		expect(second.read.rows.map(r => r.user.id)).toEqual(Array.from({ length: 450 }, (_, i) => `u${450 - i}`));
		expect(second.read.ended).toBe(true);
	});

	test('止めたら次のページを読まず、読めた分を返す', async () => {
		const s = server(450);
		const controller = new AbortController();
		const { read, status } = await readFollowing(EMPTY_FOLLOWING, {
			...s,
			signal: controller.signal,
			onProgress: n => { if (n === 200) controller.abort(); },
		});
		expect(status).toBe('aborted');
		expect(read.rows.length).toBe(200);
		expect(s.calls.length).toBe(2);
	});

	test('一覧に要らないものは持たない', () => {
		expect(Object.keys(toFollowingRow(following(1))!.user)).not.toContain('description');
	});
});

describe('並べる・絞る', () => {
	const row = (id: string, lastNoteDays: number | null, over: Partial<FollowingRow> & { host?: string } = {}): FollowingRow => ({
		id, followedAt: 0, lastNoteAt: lastNoteDays == null ? null : NOW - lastNoteDays * DAY,
		isFollowed: false, isLocked: false, ...over,
		user: { id, host: over.host ?? null } as Misskey.entities.UserLite,
	});
	const ALL: FollowingFilter = { sort: 'oldest', days: 0, notFollowedOnly: false, host: 'all' };
	const ids = (rows: FollowingRow[], filter: Partial<FollowingFilter>) => {
		const { dated, undated } = selectFollowing(rows, { ...ALL, ...filter }, NOW);
		return [dated.map(r => r.id), undated.map(r => r.id)];
	};

	test('最後のノートの古い順・新しい順・フォローした順。日時の無い人は分ける', () => {
		const rows = [row('a', 5, { followedAt: 3 }), row('b', 50, { followedAt: 1 }), row('c', null), row('d', 10, { followedAt: 2 })];
		expect(ids(rows, { sort: 'oldest' })).toEqual([['b', 'd', 'a'], ['c']]);
		expect(ids(rows, { sort: 'newest' })).toEqual([['a', 'd', 'b'], ['c']]);
		expect(ids(rows, { sort: 'followed' })).toEqual([['b', 'd', 'a'], ['c']]);
	});

	test('同じ日時の人は、読んだ順によらず、先にフォローした人から', () => {
		const rows = [row('a', 5, { followedAt: 1 }), row('b', 5, { followedAt: 2 }), row('c', 5, { followedAt: 2 })];
		for (const sort of ['oldest', 'newest', 'followed'] as const) {
			expect(ids(rows, { sort })[0], sort).toEqual(['a', 'b', 'c']);
			expect(ids([...rows].reverse(), { sort })[0], sort).toEqual(['a', 'b', 'c']);
		}
	});

	test('日数は「より前」なので、ちょうどの人は入らない。日時の無い人は日数で絞らない', () => {
		const rows = [row('just', 30), { ...row('over', 30), lastNoteAt: NOW - 30 * DAY - 1 }, row('new', 0), row('none', null), row('old', 400)];
		expect(ids(rows, { days: 30 })).toEqual([['old', 'over'], ['none']]);
		expect(ids(rows, { days: 365 })).toEqual([['old'], ['none']]);
	});

	test('相手からのフォローとサーバーは、日時の無い人にも当たる', () => {
		const rows = [row('a', 1), row('b', 2, { isFollowed: true }), row('c', 3, { host: 'example.com' }), row('d', null, { isFollowed: true }), row('e', null, { host: 'example.com' })];
		expect(ids(rows, { notFollowedOnly: true })).toEqual([['c', 'a'], ['e']]);
		expect(ids(rows, { host: 'local' })).toEqual([['b', 'a'], ['d']]);
		expect(ids(rows, { host: 'remote' })).toEqual([['c'], ['e']]);
	});

	test('サーバーの返す形から、日時の無い人を見分ける', () => {
		expect(toFollowingRow(following(1, { updatedAt: null }))!.lastNoteAt).toBe(null);
		expect(toFollowingRow(following(3))!.lastNoteAt).toBe(NOW - 3 * DAY);
	});
});

describe('解除の失敗', () => {
	test('種類を見分ける', () => {
		expect(unfollowFailure({ code: 'RATE_LIMIT_EXCEEDED' })).toBe('limited');
		expect(unfollowFailure({ code: 'NOT_FOLLOWING' })).toBe('notFollowing');
		expect(unfollowFailure(new TypeError('network'))).toBe('other');
		expect(unfollowFailure(undefined)).toBe('other');
	});

	test('待つ時間はサーバーの答えから。時計がずれていても 1 分から 60 分', () => {
		const wait = (info: unknown) => minutesUntil(limitedUntil({ code: 'RATE_LIMIT_EXCEEDED', info }, NOW), NOW);
		expect(wait({ resetMs: NOW + 12.5 * 60_000 })).toBe(13);
		expect(wait({ resetMs: NOW - DAY })).toBe(1);
		expect(wait({ resetMs: NOW + DAY })).toBe(60);
		expect(wait(undefined)).toBe(60);
	});
});

describe('画面', () => {
	const ts = () => i18n.ts._mech._following;
	const options = { global: { components, directives } };
	const button = (view: ReturnType<typeof render>, text: string) =>
		[...view.container.querySelectorAll('button')].find(b => b.textContent.trim() === text);
	const names = (view: ReturnType<typeof render>) => [...view.container.querySelectorAll('li')].map(li => li.dataset.userId);

	function serve(s: ReturnType<typeof server>, unfollow: (userId: string) => unknown = () => ({})) {
		api.mockImplementation(async (endpoint: string, params: FollowingPageParams & { userId: string }) => {
			return endpoint === 'users/following' ? s.fetchPage(params) : unfollow(params.userId);
		});
	}

	const sent = (endpoint: string) => api.mock.calls.filter(c => c[0] === endpoint).map(c => c[1].userId);

	async function open(s: ReturnType<typeof server>, unfollow?: (userId: string) => unknown) {
		serve(s, unfollow);
		const view = render(MechFollowing, options);
		expect(sent('users/following')).toEqual([]);
		await fireEvent.click(button(view, ts().start)!);
		await vi.waitFor(() => expect(names(view).length).toBeGreaterThan(0), { timeout: 5000 });
		return view;
	}

	test('押すまで読まず、100 人ずつ見せる', async () => {
		const view = await open(server(230));
		expect(names(view).length).toBe(100);
		// 大きい番号ほど最後のノートが古い
		expect(names(view)[0]).toBe('u230');
		await fireEvent.click(button(view, i18n.ts.loadMore)!);
		expect(names(view).length).toBe(200);
		await fireEvent.click(button(view, i18n.ts.loadMore)!);
		expect(names(view).length).toBe(230);
		expect(button(view, i18n.ts.loadMore)).toBeUndefined();
	});

	test('確認してから 1 人だけ解除し、一覧には「解除済み」で残す', async () => {
		const view = await open(server(3));
		const unfollow = () => view.container.querySelector<HTMLButtonElement>('li[data-user-id="u2"] button');
		confirm.mockResolvedValueOnce({ canceled: true });
		await fireEvent.click(unfollow()!);
		await nextTick();
		expect(sent('following/delete')).toEqual([]);
		confirm.mockResolvedValueOnce({ canceled: false });
		await fireEvent.click(unfollow()!);
		await vi.waitFor(() => expect(unfollow()).toBe(null));
		expect(sent('following/delete')).toEqual(['u2']);
		expect(names(view)).toEqual(['u3', 'u2', 'u1']);
		expect(view.container.querySelector('li[data-user-id="u2"]')!.textContent).toContain(ts().unfollowed);
		expect(view.container.querySelector('li[data-user-id="u1"]')!.textContent).not.toContain(ts().unfollowed);
	});

	test('承認制の人だけ、確認で承認が要ることを知らせる', async () => {
		const view = await open(server(2, n => ({ isLocked: n === 2 })));
		confirm.mockResolvedValue({ canceled: true });
		for (const id of ['u1', 'u2']) {
			await fireEvent.click(view.container.querySelector(`li[data-user-id="${id}"] button`)!);
			await nextTick();
		}
		expect(confirm.mock.calls.map(c => c[0].text.includes(ts().lockedConfirm))).toEqual([false, true]);
	});

	test('回数の上限に当たったら待つよう知らせ、時間がたつまで要求を送らない', async () => {
		const view = await open(server(2), () => Promise.reject({ code: 'RATE_LIMIT_EXCEEDED', info: { resetMs: Date.now() + 9.5 * 60_000 } }));
		confirm.mockResolvedValue({ canceled: false });
		for (let i = 1; i <= 2; i++) {
			await fireEvent.click(view.container.querySelector('li[data-user-id="u2"] button')!);
			await vi.waitFor(() => expect(alert).toHaveBeenCalledTimes(i));
			expect(alert.mock.calls[i - 1][0].text).toBe(i18n.tsx._mech._following.limited({ n: '10' }));
			await nextTick();
		}
		expect(sent('following/delete')).toEqual(['u2']);
		expect(view.container.textContent).not.toContain(ts().unfollowed);
	});

	test('もうフォローしていない人は解除済みにし、ほかの失敗では残す', async () => {
		const view = await open(server(2), id => Promise.reject(id === 'u1' ? { code: 'NOT_FOLLOWING' } : new TypeError('network')));
		confirm.mockResolvedValue({ canceled: false });
		await fireEvent.click(view.container.querySelector('li[data-user-id="u1"] button')!);
		await vi.waitFor(() => expect(view.container.querySelector('li[data-user-id="u1"] button')).toBe(null));
		expect(alert).not.toHaveBeenCalled();
		await fireEvent.click(view.container.querySelector('li[data-user-id="u2"] button')!);
		await vi.waitFor(() => expect(alert).toHaveBeenCalledWith({ type: 'error', text: ts().unfollowFailed }));
		expect(view.container.querySelector('li[data-user-id="u2"]')!.textContent).not.toContain(ts().unfollowed);
	});

	test('途中で失敗しても、読めた人が出て、続きから読める', async () => {
		const s = server(150);
		let broken = true;
		const view = await open({ calls: s.calls, fetchPage: async params => {
			if (broken && params.untilId != null) throw new TypeError('network');
			return s.fetchPage(params);
		} });
		expect(view.getByRole('alert').textContent).toBe(ts().failed);
		expect(view.getByRole('status').textContent).toBe(i18n.tsx._mech._following.partial({ n: '100' }));
		broken = false;
		await fireEvent.click(button(view, ts().resume)!);
		await vi.waitFor(() => expect(view.getByRole('status').textContent).toBe(i18n.tsx._mech._following.loaded({ n: '150' })));
		expect(view.queryByRole('alert')).toBe(null);
		expect(s.calls.map(c => c.untilId)).toEqual([undefined, 'f00051']);
	});

	test('読み直しで 1 人も読めなかったら、前の一覧と「解除済み」を残す', async () => {
		const view = await open(server(3));
		confirm.mockResolvedValue({ canceled: false });
		await fireEvent.click(view.container.querySelector('li[data-user-id="u2"] button')!);
		await vi.waitFor(() => expect(view.container.textContent).toContain(ts().unfollowed));
		api.mockRejectedValue(new TypeError('network'));
		await fireEvent.click(button(view, ts().restart)!);
		await vi.waitFor(() => expect(view.getByRole('alert').textContent).toBe(ts().failedFirst));
		expect(names(view)).toEqual(['u3', 'u2', 'u1']);
		expect(view.container.textContent).toContain(ts().unfollowed);
	});

	test('ページを離れたら読むのを止め、戻ると読めた分と続きのボタンが出る', async () => {
		const s = server(1000);
		serve(s);
		const here = ref(true);
		const view = render(defineComponent(() => () => h(KeepAlive, () => here.value ? h(MechFollowing) : h('p'))), options);
		await fireEvent.click(button(view, ts().start)!);
		await vi.waitFor(() => expect(s.calls.length).toBe(2));
		here.value = false;
		await nextTick();
		await new Promise(resolve => window.setTimeout(resolve, 200));
		expect(s.calls.length).toBe(2);
		here.value = true;
		await nextTick();
		expect(names(view).length).toBe(100);
		expect(button(view, ts().resume)).toBeDefined();
	});

	test('読んでいる途中は、人数を 100 人ごとに見せ、読み上げは 500 人ごとと終わったときだけ', async () => {
		account.followingCount = 1130;
		try {
			serve(server(1130));
			const view = render(MechFollowing, options);
			const status = view.getByRole('status');
			const spoken: string[] = [];
			const seen = new Set<string>();
			const observer = new MutationObserver(() => {
				if (status.textContent !== (spoken.at(-1) ?? '')) spoken.push(status.textContent);
				for (const el of status.parentElement!.children) if (el !== status) seen.add(el.textContent);
			});
			observer.observe(view.container, { subtree: true, childList: true, characterData: true });
			await fireEvent.click(button(view, ts().start)!);
			await vi.waitFor(() => expect(names(view).length).toBe(100), { timeout: 5000 });
			observer.disconnect();
			const progress = (n: string) => i18n.tsx._mech._following.progress({ n, total: '1,130' });
			expect(spoken).toEqual([progress('500'), progress('1,000'), i18n.tsx._mech._following.loaded({ n: '1,130' })]);
			expect([...seen]).toEqual(expect.arrayContaining(['100', '200', '900', '1,100'].map(progress)));
		} finally {
			account.followingCount = 0;
		}
	});

	test('「ここまでで見る」で止める', async () => {
		const s = server(1000);
		serve(s);
		const view = render(MechFollowing, options);
		await fireEvent.click(button(view, ts().start)!);
		await vi.waitFor(() => expect(s.calls.length).toBe(2));
		await fireEvent.click(button(view, ts().stopHere)!);
		await vi.waitFor(() => expect(names(view).length).toBe(100));
		expect(s.calls.length).toBe(2);
	});
});
