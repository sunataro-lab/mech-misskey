/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 蒸気機関の日: 出す日、圧力の減り方、止まっている間に新着が漏れないこと、止まったあとに抜けや順番のずれが無いこと

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { defineComponent, h, nextTick, ref } from 'vue';
import type * as Misskey from 'misskey-js';
import { COAL, FULL, addCoal, isSteamDay, nextMidnight, pressureAt, resetSteam, shovelCoal, startSteam, steamHalted, steamPressure, stopSteam, tickSteam } from '@/utility/mech-steam.js';
import { useMechSteam } from '@/composables/use-mech-steam.js';
import { directives } from '@/directives/index.js';
import { globalEvents } from '@/events.js';
import { store } from '@/store.js';
import MkMechSteam from '@/components/MkMechSteam.vue';
import MkStreamingNotesTimeline from '@/components/MkStreamingNotesTimeline.vue';
import 'intersection-observer';

const SEC = 1000;
const MIN = 60 * SEC;

const { api, channel } = vi.hoisted(() => ({
	api: vi.fn(),
	channel: { on: vi.fn(), dispose: vi.fn() },
}));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: api }));
vi.mock('@/stream.js', () => ({ useStream: () => ({ useChannel: () => channel }) }));
const { playMisskeySfx } = vi.hoisted(() => ({ playMisskeySfx: vi.fn() }));
vi.mock('@/utility/sound.js', async importOriginal => ({ ...await importOriginal<object>(), playMisskeySfx }));

/** タイムラインを入れる、スクロールする親 */
let scroller: HTMLElement | null = null;

beforeEach(() => {
	resetSteam();
	window.localStorage.removeItem('miux:mechSteamOffYear');
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
	scroller?.remove();
	scroller = null;
	api.mockReset();
	channel.on.mockReset();
	playMisskeySfx.mockReset();
	window.history.replaceState(null, '', '/');
});

describe('日付', () => {
	test('端末の時計で 4 月 1 日の間だけ', () => {
		expect(isSteamDay(new Date(2027, 2, 31, 23, 59, 59, 999))).toBe(false);
		expect(isSteamDay(new Date(2027, 3, 1, 0, 0, 0))).toBe(true);
		expect(isSteamDay(new Date(2027, 3, 1, 23, 59, 59, 999))).toBe(true);
		expect(isSteamDay(new Date(2027, 3, 2, 0, 0, 0))).toBe(false);
		expect(isSteamDay(new Date(2027, 0, 1))).toBe(false);
	});

	test('次に日付が変わる時刻', () => {
		expect(nextMidnight(new Date(2027, 2, 31, 12, 30))).toBe(new Date(2027, 3, 1).getTime());
		expect(nextMidnight(new Date(2027, 3, 1, 0, 0, 0))).toBe(new Date(2027, 3, 2).getTime());
	});
});

describe('圧力', () => {
	test('3 分で空になり、石炭 1 回で 1 分戻り、満タンを超えない', () => {
		expect(FULL).toBe(3 * MIN);
		expect(COAL).toBe(1 * MIN);
		expect(pressureAt(3 * MIN, 0)).toBe(1);
		expect(pressureAt(3 * MIN, 1.5 * MIN)).toBe(0.5);
		expect(pressureAt(3 * MIN, 3 * MIN)).toBe(0);
		expect(pressureAt(3 * MIN, 10 * MIN)).toBe(0);
		expect(addCoal(2 * MIN, 1 * MIN)).toBe(3 * MIN);
		expect(addCoal(3 * MIN, 1 * MIN)).toBe(4 * MIN); // 残り 2 分 → 3 分
		expect(addCoal(4 * MIN, 1 * MIN)).toBe(4 * MIN); // 満タンのまま
		expect(addCoal(3 * MIN, 100 * MIN)).toBe(101 * MIN); // 空になって長くたっても 1 分ぶん
	});

	test('動かしている間だけ止まる。ページに戻ったら続きから', () => {
		tickSteam(0);
		expect(steamHalted.value).toBe(false);
		startSteam(0);
		tickSteam(3 * MIN - 1);
		expect(steamHalted.value).toBe(false);
		tickSteam(3 * MIN);
		expect(steamHalted.value).toBe(true);
		stopSteam();
		expect(steamHalted.value).toBe(false);
		startSteam(4 * MIN);
		expect(steamHalted.value).toBe(true);
		shovelCoal(4 * MIN);
		expect(steamHalted.value).toBe(false);
		expect(steamPressure.value).toBeCloseTo(1 / 3);
	});

	test('端末の時計が戻っても、長く止まらず満タンから減る', () => {
		startSteam(100 * MIN);
		tickSteam(10 * MIN);
		expect(steamPressure.value).toBe(1);
		tickSteam(13 * MIN);
		expect(steamPressure.value).toBe(0);
	});
});

describe('帯を出すか', () => {
	function mount() {
		let api_: ReturnType<typeof useMechSteam> | null = null;
		const view = render(defineComponent({
			setup() {
				api_ = useMechSteam();
				return () => h('p', String(api_!.shown.value));
			},
		}));
		return { view, steam: api_! as ReturnType<typeof useMechSteam> };
	}

	test('開いたまま日付が変わると出て、次の日に消える', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2027, 2, 31, 23, 59, 0));
		const { view } = mount();
		await nextTick();
		expect(view.container.textContent).toBe('false');
		await vi.advanceTimersByTimeAsync(61 * SEC);
		expect(view.container.textContent).toBe('true');
		await vi.advanceTimersByTimeAsync(24 * 60 * MIN);
		expect(view.container.textContent).toBe('false');
	});

	test('切ったら、その年はその端末で出ない。次の年は出る', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2027, 3, 1, 9));
		const first = mount();
		await nextTick();
		expect(first.view.container.textContent).toBe('true');
		first.steam.turnOff();
		await nextTick();
		expect(first.view.container.textContent).toBe('false');
		cleanup();
		const second = mount();
		await nextTick();
		expect(second.view.container.textContent).toBe('false');
		cleanup();
		vi.setSystemTime(new Date(2028, 3, 1, 9));
		const third = mount();
		await nextTick();
		expect(third.view.container.textContent).toBe('true');
	});

	test('?steam=1 はほかの日でも出て、切っても本番の日には影響しない', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2027, 1, 1, 9));
		window.history.replaceState(null, '', '/?steam=1');
		const { view, steam } = mount();
		await nextTick();
		expect(view.container.textContent).toBe('true');
		steam.turnOff();
		await nextTick();
		expect(view.container.textContent).toBe('false');
		expect(window.localStorage.getItem('miux:mechSteamOffYear')).toBeNull();
	});
});

describe('帯', () => {
	test('止まったときに知らせ、止まっている間の投稿も知らせる。石炭をくべると消える', async () => {
		vi.useFakeTimers();
		const view = render(MkMechSteam, { global: { directives } });
		await nextTick();
		const status = view.getByRole('status');
		expect(status.textContent).toBe('');
		await vi.advanceTimersByTimeAsync(FULL + 2 * SEC);
		expect(view.getByRole('meter').getAttribute('aria-valuenow')).toBe('0');
		const halted = status.textContent;
		expect(halted).not.toBe('');
		globalEvents.emit('notePosted', {} as Misskey.entities.Note);
		await nextTick();
		expect(status.textContent).not.toBe(halted);
		await fireEvent.click(view.getAllByRole('button')[0]);
		expect(steamHalted.value).toBe(false);
		expect(status.textContent).toBe('');
		await fireEvent.click(view.getAllByRole('button')[1]);
		expect(view.emitted('off')).toHaveLength(1);
		view.unmount();
		expect(steamHalted.value).toBe(false);
	});
});

describe('タイムラインの止め方', () => {
	const note = (n: number, userId = 'bob') => ({ id: `n${String(n).padStart(4, '0')}`, createdAt: new Date(2027, 3, 1, 9, 0, n).toISOString(), userId }) as unknown as Misskey.entities.Note;

	async function mount(opts: { realtime: boolean; first: Misskey.entities.Note[] }) {
		store.s.realtimeMode = opts.realtime;
		api.mockResolvedValueOnce(opts.first);
		const hold = ref(false);
		const el = scroller = window.document.createElement('div');
		el.style.overflowY = 'auto';
		window.document.body.append(el);
		const visibility = vi.spyOn(window.document, 'visibilityState', 'get').mockReturnValue('visible');
		const view = render(defineComponent({
			setup: () => () => h(MkStreamingNotesTimeline, { src: 'home', sound: true, hold: hold.value }),
		}), {
			container: el,
			global: {
				directives,
				stubs: {
					MkNote: defineComponent({ props: ['note'], template: '<i class="note">{{ note.id }}</i>' }),
					MkPullToRefresh: { template: '<div><slot/></div>' },
					MkLoading: true, MkError: true, MkResult: true, MkAd: true,
				},
			},
		});
		await vi.waitFor(() => expect(ids()).toHaveLength(opts.first.length));

		function ids() {
			return [...view.container.querySelectorAll('.note')].map(x => x.textContent);
		}

		const push = (n: Misskey.entities.Note) => (channel.on.mock.calls.find(x => x[0] === 'note')![1] as (x: Misskey.entities.Note) => void)(n);
		const newNotes = () => view.container.querySelectorAll('button .ti-circle-arrow-up').length;
		const scrollTo = async (top: number) => {
			el.scrollTop = top;
			el.dispatchEvent(new Event('scroll'));
			await settle();
		};
		const setVisibility = async (state: 'visible' | 'hidden') => {
			visibility.mockReturnValue(state);
			window.document.dispatchEvent(new Event('visibilitychange'));
			await settle();
		};
		const setHold = async (value: boolean) => {
			hold.value = value;
			await settle();
		};
		return { view, ids, push, newNotes, scrollTo, setVisibility, setHold };
	}

	/** 応答を受け取って画面に映るまで待つ */
	async function settle() {
		for (let i = 0; i < 10; i++) await nextTick();
	}

	/** 次の読み込みを、呼んだときに返すようにする */
	function nextResponse() {
		let resolve: (notes: Misskey.entities.Note[]) => void;
		api.mockReturnValueOnce(new Promise(r => { resolve = r; }));
		return async (...notes: Misskey.entities.Note[]) => {
			resolve(notes);
			await settle();
		};
	}

	test('リアルタイム: 止めている間は出さず、音も鳴らさない。再開すると、抜けずに新しい順で出る', async () => {
		const tl = await mount({ realtime: true, first: [note(1)] });
		tl.push(note(2));
		await settle();
		expect(tl.ids()).toEqual(['n0002', 'n0001']);
		expect(playMisskeySfx).toHaveBeenCalledTimes(1);
		await tl.setHold(true);
		tl.push(note(3));
		tl.push(note(4, 'me')); // 自分のノートも一緒に溜まる
		tl.push(note(5));
		await settle();
		expect(tl.ids()).toEqual(['n0002', 'n0001']);
		expect(tl.newNotes()).toBe(0);
		expect(playMisskeySfx).toHaveBeenCalledTimes(1);
		await tl.setHold(false);
		expect(tl.ids()).toEqual(['n0005', 'n0004', 'n0003', 'n0002', 'n0001']);
	});

	test('止めている間は、先頭までスクロールしても出ない。止めていなければ出る', async () => {
		const tl = await mount({ realtime: true, first: [note(1)] });
		await tl.scrollTo(300);
		tl.push(note(2));
		await settle();
		expect(tl.ids()).toEqual(['n0001']);
		expect(tl.newNotes()).toBe(1);
		await tl.setHold(true);
		expect(tl.newNotes()).toBe(0);
		await tl.scrollTo(0);
		expect(tl.ids()).toEqual(['n0001']);
		await tl.setHold(false);
		expect(tl.ids()).toEqual(['n0002', 'n0001']);

		await tl.scrollTo(300);
		tl.push(note(3));
		await tl.scrollTo(0);
		expect(tl.ids()).toEqual(['n0003', 'n0002', 'n0001']);
	});

	test('止めている間は、タブに戻っても出ない。止めていなければ出る', async () => {
		const tl = await mount({ realtime: true, first: [note(1)] });
		await tl.setHold(true);
		await tl.setVisibility('hidden');
		tl.push(note(2));
		await tl.setVisibility('visible');
		expect(tl.ids()).toEqual(['n0001']);
		await tl.setHold(false);
		expect(tl.ids()).toEqual(['n0002', 'n0001']);

		await tl.setVisibility('hidden');
		tl.push(note(3));
		await settle();
		expect(tl.ids()).toEqual(['n0002', 'n0001']);
		await tl.setVisibility('visible');
		expect(tl.ids()).toEqual(['n0003', 'n0002', 'n0001']);
	});

	test('下を読んでいる間に再開しても動かさず、ボタンを出す。タブを見ていない間なら、戻ったときに出す', async () => {
		const tl = await mount({ realtime: true, first: [note(1)] });
		await tl.scrollTo(300);
		await tl.setHold(true);
		tl.push(note(2));
		await tl.setHold(false);
		expect(tl.ids()).toEqual(['n0001']);
		expect(tl.newNotes()).toBe(1);
		await tl.scrollTo(0);
		expect(tl.ids()).toEqual(['n0002', 'n0001']);

		await tl.setHold(true);
		tl.push(note(3));
		await tl.setVisibility('hidden');
		await tl.setHold(false);
		expect(tl.ids()).toEqual(['n0002', 'n0001']);
		await tl.setVisibility('visible');
		expect(tl.ids()).toEqual(['n0003', 'n0002', 'n0001']);
	});

	test('100 件を超えて溜まっても、新しいものから出て、落ちない', async () => {
		const tl = await mount({ realtime: true, first: [note(1)] });
		await tl.setHold(true);
		for (let i = 2; i <= 150; i++) tl.push(note(i));
		await tl.setHold(false);
		expect(tl.ids()[0]).toBe('n0150');
		expect(tl.ids()).toEqual([...tl.ids()].sort().reverse());
	});

	describe('リアルタイムの更新を切っているとき', () => {
		/** 読み込みが始まるきっかけ。定期の間隔は、いちばん長い設定で 22.5 秒 */
		const triggers: [string, () => Promise<unknown>][] = [
			['定期の読み込み', async () => {
				const before = api.mock.calls.length;
				while (api.mock.calls.length === before) await vi.advanceTimersByTimeAsync(SEC);
			}],
			['投稿した直後の読み込み', async () => globalEvents.emit('notePosted', note(99, 'me'))],
		];

		async function mountPolling() {
			vi.useFakeTimers();
			const tl = await mount({ realtime: false, first: [note(1)] });
			expect(api).toHaveBeenCalledTimes(1);
			return tl;
		}

		test.each(triggers)('%s も溜める。次は溜めたものの続きから読み、再開で抜けない', async (_, trigger) => {
			const tl = await mountPolling();
			await tl.setHold(true);
			const first = nextResponse();
			await trigger();
			await first(note(2), note(3));
			expect(tl.ids()).toEqual(['n0001']);
			expect(tl.newNotes()).toBe(0);
			const second = nextResponse();
			await trigger();
			expect(api.mock.calls[2][1]).toMatchObject({ sinceId: 'n0003' });
			await second(note(4));
			expect(tl.ids()).toEqual(['n0001']);
			await tl.setHold(false);
			expect(tl.ids()).toEqual(['n0004', 'n0003', 'n0002', 'n0001']);
		});

		test.each(triggers)('%s の途中で再開したら、その分も溜めたままにせずに出す', async (_, trigger) => {
			const tl = await mountPolling();
			await tl.setHold(true);
			const first = nextResponse();
			await trigger();
			await first(note(2));
			const second = nextResponse();
			await trigger();
			await tl.setHold(false);
			expect(tl.ids()).toEqual(['n0002', 'n0001']);
			await second(note(3), note(4));
			expect(tl.ids()).toEqual(['n0004', 'n0003', 'n0002', 'n0001']);
			expect(tl.newNotes()).toBe(0);
		});

		test.each(triggers)('%s の途中で止まったら、その分は出さない', async (_, trigger) => {
			const tl = await mountPolling();
			const respond = nextResponse();
			await trigger();
			await tl.setHold(true);
			await respond(note(2));
			expect(tl.ids()).toEqual(['n0001']);
			await tl.setHold(false);
			expect(tl.ids()).toEqual(['n0002', 'n0001']);
		});

		test.each(triggers)('%s: 止めていなければ、溜めるかは本家と同じく読み始めたときに決まる', async (_, trigger) => {
			const tl = await mountPolling();
			const atTop = nextResponse();
			await trigger();
			await tl.scrollTo(300);
			await atTop(note(2));
			expect(tl.ids()).toEqual(['n0002', 'n0001']);
			const below = nextResponse();
			await trigger();
			await tl.scrollTo(0);
			await below(note(3));
			expect(tl.ids()).toEqual(['n0002', 'n0001']);
			expect(tl.newNotes()).toBe(1);
		});
	});

	test('指定しなければ、今までどおり', async () => {
		store.s.realtimeMode = true;
		api.mockResolvedValueOnce([note(1)]);
		const view = render(MkStreamingNotesTimeline, { props: { src: 'home' }, global: { directives, stubs: { MkNote: defineComponent({ props: ['note'], template: '<i class="note">{{ note.id }}</i>' }), MkPullToRefresh: { template: '<div><slot/></div>' }, MkLoading: true, MkError: true, MkResult: true, MkAd: true } } });
		await vi.waitFor(() => expect(view.container.querySelectorAll('.note')).toHaveLength(1));
		startSteam(0);
		tickSteam(FULL);
		(channel.on.mock.calls.find(x => x[0] === 'note')![1] as (x: Misskey.entities.Note) => void)(note(2));
		await nextTick();
		expect(view.container.querySelectorAll('.note')).toHaveLength(2);
	});
});
