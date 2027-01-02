/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ひとり 1 件のタイムライン: 除くもの、つながりの先頭の決め方、ミュートを選ぶ前に当てること、読む範囲と上限

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue';
import type * as Misskey from 'misskey-js';
import type { LatestRead } from '@/utility/mech-latest.js';
import { EMPTY_LATEST, canReadMore, readLatest, selectLatest } from '@/utility/mech-latest.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { globalEvents } from '@/events.js';
import { i18n } from '@/i18n.js';
import MechLatest from '@/pages/mech-latest.vue';
import 'intersection-observer';

type Note = Misskey.entities.Note;
type PageParams = { limit: number; untilId?: string };

const { api, timed, account } = vi.hoisted(() => ({
	api: vi.fn(),
	timed: { soft: [] as string[][], hard: [] as string[][] },
	account: { id: 'me', username: 'me', token: 't', policies: {}, mutedWords: [] as string[][], hardMutedWords: [] as string[][] },
}));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: (endpoint: string, ...rest: unknown[]) => {
	// ほかの部品が起動のときに呼ぶものは、空で返す
	return endpoint === 'notes/timeline' ? api(...rest) : Promise.resolve([]);
} }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), $i: account, ensureSignin: () => account }));
vi.mock('@/utility/mech-timed-mute.js', () => ({
	mutedWordsWithTimed: (base: string[][], kind: 'soft' | 'hard') => [...base, ...timed[kind]],
}));
// ノートの中身の表示は本家のものなので、渡したものだけを見る
vi.mock('@/components/MkNote.vue', async () => {
	const { defineComponent: define, h: create, inject } = await import('vue');
	return { default: define({
		props: { note: Object, withHardMute: Boolean },
		setup: props => {
			const inTimeline = inject('inTimeline', false);
			return () => create('article', { 'data-id': props.note!.id, 'data-timeline': String(inTimeline), 'data-hard': String(props.withHardMute) });
		},
	}) };
});

beforeEach(() => {
	account.mutedWords = [];
	account.hardMutedWords = [];
	timed.soft = [];
	timed.hard = [];
});
afterEach(() => {
	cleanup();
	api.mockReset();
});

/** n が大きいほど新しいノート */
function note(n: number, userId: string, over: Partial<Note> = {}): Note {
	return {
		id: `n${n.toString().padStart(5, '0')}`,
		createdAt: new Date(n * 1000).toISOString(),
		userId,
		user: { id: userId, username: userId, host: null },
		text: `text ${n}`,
		cw: null,
		replyId: null,
		renoteId: null,
		fileIds: [],
		files: [],
		visibility: 'public',
		...over,
	} as unknown as Note;
}

/** サーバーは、返信先のノートも入れて返す */
function reply(n: number, userId: string, to: Note, over: Partial<Note> = {}): Note {
	return note(n, userId, { replyId: to.id, reply: to, ...over });
}

/** 並びはサーバーと同じく新しい順にする。cursor は読んだ範囲のいちばん古い id */
function readOf(notes: Note[], cursor?: string): LatestRead {
	const sorted = [...notes].sort((a, b) => a.id < b.id ? 1 : -1);
	return { notes: sorted, pages: 1, cursor: cursor ?? sorted.at(-1)?.id ?? null, ended: false };
}

const pick = (read: LatestRead, excluded: string[] = []) => selectLatest(read, n => excluded.includes(n.id)).map(n => Number(n.id.slice(1)));

/** 1 人がつないだノート。1 つ目のほかは、前のノートへの返信 */
function thread(userId: string, ns: number[], first: (n: number) => Note = n => note(n, userId)): Note[] {
	const notes: Note[] = [];
	for (const n of ns) notes.push(notes.length === 0 ? first(n) : reply(n, userId, notes.at(-1)!));
	return notes;
}

describe('人ごとに 1 件', () => {
	test('それぞれの最新を、新しい順に', () => {
		expect(pick(readOf([note(1, 'a'), note(2, 'b'), note(3, 'a'), note(4, 'c'), note(5, 'b')]))).toEqual([5, 4, 3]);
	});

	test('1 人だけが続けて投稿しているとき', () => {
		expect(pick(readOf(Array.from({ length: 500 }, (_, i) => note(i + 1, 'a'))))).toEqual([500]);
	});

	test('0 件', () => {
		expect(pick(EMPTY_LATEST)).toEqual([]);
	});

	test('リノートだけのもの・ほかの人への返信・中身が隠されたものは除き、引用は残す', () => {
		const other = note(1, 'x');
		expect(pick(readOf([
			note(10, 'a'), note(20, 'a', { renoteId: other.id, text: null }),
			note(11, 'b'), reply(21, 'b', other),
			note(12, 'c'), note(22, 'c', { isHidden: true }),
			note(13, 'd'), note(23, 'd', { renoteId: other.id }),
			note(24, 'e', { renoteId: other.id, text: null }),
			reply(25, 'f', other),
		]))).toEqual([23, 12, 11, 10]);
	});

	test('自分あての返信も、ほかの人への返信として除く', () => {
		expect(pick(readOf([note(1, 'me'), reply(2, 'a', note(1, 'me'))]))).toEqual([1]);
	});

	test('ミュートは選ぶ前に当てるので、その人の次のノートが出る', () => {
		const read = readOf([note(1, 'a'), note(2, 'a'), note(3, 'b')]);
		expect(pick(read, ['n00002'])).toEqual([3, 1]);
		expect(pick(read, ['n00002', 'n00001'])).toEqual([3]);
	});
});

describe('つながりの先頭', () => {
	const other = note(1, 'x');

	test('最後ではなく先頭を出し、並びも先頭の時刻で決める', () => {
		expect(pick(readOf([...thread('a', [10, 12, 14]), note(13, 'b')]))).toEqual([13, 10]);
	});

	test('つないだあとに別のノートがあれば、そちらを出す', () => {
		expect(pick(readOf([...thread('a', [10, 11, 12]), note(20, 'a')]))).toEqual([20]);
	});

	test('先頭が読んだ範囲より古ければ、最後のものを出す。続きを読むと先頭に替わる', () => {
		const all = thread('a', [10, 11, 12, 13]);
		expect(pick(readOf(all.slice(2), 'n00012'))).toEqual([13]);
		expect(pick(readOf(all, 'n00005'))).toEqual([10]);
	});

	test('1 つ目が人への返信なら、2 つ目を出す。1 つ目がサーバーから返っても返らなくても同じ', () => {
		const all = thread('a', [10, 11, 12], n => reply(n, 'a', other));
		expect(pick(readOf(all, 'n00005'))).toEqual([11]);
		expect(pick(readOf(all.slice(1), 'n00005'))).toEqual([11]);
		// 1 つ目が読んだ範囲より古いときは、何への返信か分からないので最後のもの
		expect(pick(readOf(all.slice(1), 'n00011'))).toEqual([12]);
	});

	test('途中だけがミュートなら先頭を、先頭がミュートなら次に古いものを出す', () => {
		const read = readOf(thread('a', [10, 11, 12, 13]));
		expect(pick(read, ['n00011'])).toEqual([10]);
		expect(pick(read, ['n00010'])).toEqual([11]);
		expect(pick(read, ['n00013'])).toEqual([10]);
		expect(pick(read, ['n00010', 'n00011', 'n00012', 'n00013'])).toEqual([]);
	});

	test('枝分かれしていても、最新のものからさかのぼる', () => {
		const [root, second] = thread('a', [10, 11]);
		const branch = thread('a', [5])[0];
		expect(pick(readOf([root, second, reply(12, 'a', root), branch]))).toEqual([10]);
		expect(pick(readOf([root, second, branch, reply(13, 'a', branch)]))).toEqual([5]);
	});

	test('引用で始まるつながりは、引用のノートが先頭', () => {
		expect(pick(readOf(thread('a', [10, 11], n => note(n, 'a', { renoteId: other.id }))))).toEqual([10]);
	});
});

/** notes/timeline の代わり */
function server(count: number, userOf: (n: number) => string = n => `u${n % 7}`) {
	const all = Array.from({ length: count }, (_, i) => note(count - i, userOf(count - i)));
	const calls: PageParams[] = [];
	return {
		calls,
		fetchPage: async (params: PageParams) => {
			calls.push(params);
			return all.filter(n => params.untilId == null || n.id < params.untilId).slice(0, params.limit);
		},
	};
}

describe('読む', () => {
	const signal = () => new AbortController().signal;

	test('初めは 100 件ずつ 5 回。続きも 5 回ずつで、2,000 件で終わる', async () => {
		const s = server(3000);
		let read = EMPTY_LATEST;
		for (const total of [500, 1000, 1500, 2000]) {
			expect(canReadMore(read)).toBe(true);
			read = (await readLatest(read, { ...s, signal: signal() })).read;
			expect(read.notes.length).toBe(total);
			expect(s.calls.length).toBe(total / 100);
		}
		expect(canReadMore(read)).toBe(false);
		expect(s.calls.slice(0, 2)).toEqual([{ limit: 100 }, { limit: 100, untilId: 'n02901' }]);
		expect(new Set(read.notes.map(n => n.id)).size).toBe(2000);
	});

	test('ホームのノートが少なければ、そこで終わる', async () => {
		const { read } = await readLatest(EMPTY_LATEST, { ...server(130), signal: signal() });
		expect(read).toMatchObject({ pages: 2, ended: true });
		expect(read.notes.length).toBe(130);
		expect(canReadMore(read)).toBe(false);
	});

	test('途中で失敗したら、そこまでの分を返し、次は同じ区切りまで読む', async () => {
		const s = server(3000);
		let broken = true;
		const fetchPage = async (params: PageParams) => {
			if (broken && s.calls.length === 3) throw new TypeError('network');
			return s.fetchPage(params);
		};
		const first = await readLatest(EMPTY_LATEST, { fetchPage, signal: signal() });
		expect(first.status).toBe('failed');
		expect(first.read.notes.length).toBe(300);
		broken = false;
		const second = await readLatest(first.read, { fetchPage, signal: signal() });
		expect(second.status).toBe('done');
		expect(second.read.notes.length).toBe(500);
	});

	test('止めたら次のページを読まない', async () => {
		const s = server(3000);
		const controller = new AbortController();
		const { read, status } = await readLatest(EMPTY_LATEST, { ...s, signal: controller.signal, onProgress: n => { if (n === 200) controller.abort(); } });
		expect(status).toBe('aborted');
		expect(read.notes.length).toBe(200);
		expect(s.calls.length).toBe(2);
	});
});

describe('画面', () => {
	const options = { global: { components, directives } };
	const ids = (view: ReturnType<typeof render>) => [...view.container.querySelectorAll<HTMLElement>('article')].map(el => el.dataset.id);
	const button = (view: ReturnType<typeof render>, text: string) =>
		[...view.container.querySelectorAll('button')].find(b => b.textContent.trim() === text);
	const summary = (n: string, m: string) => i18n.tsx._mech._latest.summary({ n, m });
	const settled = (view: ReturnType<typeof render>, text: string) => vi.waitFor(() => expect(view.getByRole('status').textContent).toBe(text));

	test('読んだ件数と人数を出し、タイムラインと同じ渡し方でノートを出す', async () => {
		const s = server(3000);
		api.mockImplementation(s.fetchPage);
		const view = render(MechLatest, options);
		await settled(view, summary('500', '7'));
		expect(ids(view)).toEqual([3000, 2999, 2998, 2997, 2996, 2995, 2994].map(n => `n0${n}`));
		expect(view.container.querySelector<HTMLElement>('article')!.dataset).toMatchObject({ timeline: 'true', hard: 'true' });
		for (const params of s.calls) expect(params).toMatchObject({ limit: 100, withRenotes: false });
		await fireEvent.click(button(view, i18n.ts._mech._latest.readMore)!);
		await settled(view, summary('1,000', '7'));
	});

	test('要求は 1 つずつ送る', async () => {
		const s = server(3000);
		let flying = 0;
		let most = 0;
		api.mockImplementation(async (params: PageParams) => {
			most = Math.max(most, ++flying);
			await new Promise(resolve => window.setTimeout(resolve, 5));
			flying--;
			return s.fetchPage(params);
		});
		const view = render(MechLatest, options);
		await settled(view, summary('500', '7'));
		expect(most).toBe(1);
	});

	test('2,000 件まで読んだら「もっと読む」を消して、上限を知らせる', async () => {
		api.mockImplementation(server(3000).fetchPage);
		const view = render(MechLatest, options);
		await settled(view, summary('500', '7'));
		for (const n of ['1,000', '1,500', '2,000']) {
			await fireEvent.click(button(view, i18n.ts._mech._latest.readMore)!);
			await settled(view, summary(n, '7'));
		}
		expect(button(view, i18n.ts._mech._latest.readMore)).toBeUndefined();
		expect(view.container.textContent).toContain(i18n.tsx._mech._latest.limit({ n: '2,000' }));
	});

	test.each([
		['ワードミュート', () => { account.mutedWords = [['secret']]; }],
		['完全に隠す', () => { account.hardMutedWords = [['secret']]; }],
		['期限つき', () => { timed.soft = [['secret']]; }],
		['期限つきの完全に隠す', () => { timed.hard = [['secret']]; }],
	])('%sに当たるノートを除いてから選ぶ', async (_, mute) => {
		mute();
		const notes = [note(3, 'a', { text: 'secret' }), note(2, 'b', { text: 'secret' }), note(1, 'a')];
		api.mockImplementation(async (params: PageParams) => params.untilId == null ? notes : []);
		const view = render(MechLatest, options);
		await settled(view, summary('3', '1'));
		expect(ids(view)).toEqual(['n00001']);
	});

	test('消されたノートの代わりに、その人の次のノートが出る', async () => {
		api.mockImplementation(async (params: PageParams) => params.untilId == null ? [note(3, 'a'), note(2, 'b'), note(1, 'a')] : []);
		const view = render(MechLatest, options);
		await settled(view, summary('3', '2'));
		globalEvents.emit('noteDeleted', 'n00003');
		await nextTick();
		expect(ids(view)).toEqual(['n00002', 'n00001']);
	});

	test('更新を押すと最初から読み直し、失敗したら前の一覧を残す', async () => {
		let notes = [note(1, 'a')];
		api.mockImplementation(async (params: PageParams) => params.untilId == null ? notes : []);
		const view = render(MechLatest, options);
		await settled(view, summary('1', '1'));
		notes = [note(2, 'b'), note(1, 'a')];
		await fireEvent.click(button(view, i18n.ts.reload)!);
		await settled(view, summary('2', '2'));
		api.mockRejectedValue(new TypeError('network'));
		await fireEvent.click(button(view, i18n.ts.reload)!);
		await vi.waitFor(() => expect(view.getByRole('alert').textContent).toBe(i18n.ts._mech._latest.failed));
		expect(ids(view)).toEqual(['n00002', 'n00001']);
	});

	test('初めから読めなかったら、再試行できる', async () => {
		api.mockRejectedValueOnce(new TypeError('network'));
		const view = render(MechLatest, options);
		await vi.waitFor(() => expect(view.getByRole('alert')).toBeTruthy());
		api.mockImplementation(server(3000).fetchPage);
		await fireEvent.click(button(view, i18n.ts.retry)!);
		await settled(view, summary('500', '7'));
		expect(view.queryByRole('alert')).toBe(null);
	});

	test('多い人数は 50 人ずつ描く', async () => {
		api.mockImplementation(server(500, n => `u${n}`).fetchPage);
		const view = render(MechLatest, options);
		await settled(view, summary('500', '500'));
		expect(ids(view).length).toBe(50);
		await fireEvent.click(button(view, i18n.ts.loadMore)!);
		expect(ids(view).length).toBe(100);
	});

	test('離れたら読むのを止め、戻ったら続きから読む', async () => {
		const s = server(3000);
		api.mockImplementation(async (params: PageParams) => {
			await new Promise(resolve => window.setTimeout(resolve, 20));
			return s.fetchPage(params);
		});
		const here = ref(true);
		const view = render(defineComponent(() => () => h(KeepAlive, () => here.value ? h(MechLatest) : h('p'))), options);
		await vi.waitFor(() => expect(s.calls.length).toBe(2));
		here.value = false;
		await nextTick();
		await new Promise(resolve => window.setTimeout(resolve, 150));
		// 送ってあった 1 つは届くが、その次は送らない
		const calls = s.calls.length;
		expect(calls).toBeLessThanOrEqual(3);
		here.value = true;
		await settled(view, summary('500', '7'));
		expect(new Set(s.calls.map(c => c.untilId)).size).toBe(5);
	});
});
