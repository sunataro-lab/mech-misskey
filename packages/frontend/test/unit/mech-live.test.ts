/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 実況モード: 出してはいけないノートがどこにも出ないこと、字幕の文の切り方、レーンで重ならないこと、件数の上限、裏・離れたときに止まること

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue';
import * as mfm from 'mfm-js';
import type * as Misskey from 'misskey-js';
import type { Caption } from '@/utility/mech-live.js';
import {
	LiveFlow, MAX_FLYING, MAX_OVERFLOW, MAX_PENDING, MAX_TEXT, TICK,
	captionNodes, cleanTag, estimateEm, isFlowable, laneFreeAt, layoutOf, speedOf,
} from '@/utility/mech-live.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { globalEvents } from '@/events.js';
import { store } from '@/store.js';
import { preferState } from '../setup.unit.js';
import XLive from '@/pages/mech-live.vue';
import 'intersection-observer';

type Note = Misskey.entities.Note;

const { api, post, pushByPath, me, timed, useStream, streamListeners, channels } = vi.hoisted(() => {
	const streamListeners = new Map<string, () => void>();
	const channels: { name: string; params: unknown; disposed: boolean; receive: ((note: unknown) => void) | null }[] = [];
	return {
		api: vi.fn(),
		post: vi.fn(),
		pushByPath: vi.fn(),
		me: { value: null as null | Record<string, unknown> },
		timed: { value: [] as string[][] },
		streamListeners,
		channels,
		useStream: vi.fn(() => ({
			on: (name: string, fn: () => void) => streamListeners.set(name, fn),
			off: (name: string) => streamListeners.delete(name),
			useChannel: (name: string, params: unknown) => {
				const channel = { name, params, disposed: false, receive: null as ((note: unknown) => void) | null };
				channels.push(channel);
				return {
					on: (_: string, fn: (note: unknown) => void) => { channel.receive = fn; },
					dispose: () => { channel.disposed = true; channel.receive = null; },
				};
			},
		})),
	};
});
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: api }));
vi.mock('@/stream.js', () => ({ useStream }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), post }));
vi.mock('@/router.js', async importOriginal => ({ ...await importOriginal<object>(), useRouter: () => ({ pushByPath, useListener: () => {} }) }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), get $i() { return me.value; } }));
vi.mock('@/utility/mech-timed-mute.js', () => ({ mutedWordsWithTimed: (base: unknown[]) => [...base, ...timed.value] }));

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	unobserve() { /* 同上 */ }
	disconnect() { /* 同上 */ }
}
vi.stubGlobal('ResizeObserver', FakeResizeObserver);

let serial = 0;

function note(over: Partial<Note> = {}): Note {
	serial++;
	return {
		id: `n${serial.toString().padStart(6, '0')}`,
		createdAt: new Date(Date.UTC(2027, 0, 1) + serial * 1000).toISOString(),
		text: `hello${serial} #live`,
		cw: null,
		userId: 'u1',
		user: { id: 'u1', username: 'alice', name: 'Alice', host: null, avatarUrl: '/a.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'unknown' },
		replyId: null,
		renoteId: null,
		visibility: 'public',
		files: [],
		fileIds: [],
		reactions: {},
		...over,
	} as unknown as Note;
}

const file = (isSensitive: boolean) => ({ id: 'f', isSensitive }) as unknown as Misskey.entities.DriveFile;
const pass = () => false;
const plain = (nodes: mfm.MfmNode[]) => mfm.toString(nodes);

describe('タグ', () => {
	test.each([
		['live', 'live'], ['#live', 'live'], ['＃実況', '実況'], [' ##live ', 'live'], ['#live #other', 'live'], ['live#other', 'live'],
		['', ''], ['#', ''], [' ＃ ', ''], [undefined, ''], [null, ''],
	])('%j → %j', (input, expected) => {
		expect(cleanTag(input)).toBe(expected);
	});

	test('サーバーが受け付ける 128 字まで。サロゲートペアは割らない', () => {
		expect(cleanTag('𠮷'.repeat(200))).toBe('𠮷'.repeat(128));
	});
});

describe('流してよいノート', () => {
	test.each(['public', 'home'] as const)('%s は流す', visibility => {
		expect(isFlowable(note({ visibility }), pass)).toBe(true);
	});

	test.each(['followers', 'specified'] as const)('%s は流さない', visibility => {
		expect(isFlowable(note({ visibility }), pass)).toBe(false);
	});

	test('注釈つきは、注釈が空でも流さない', () => {
		expect(isFlowable(note({ cw: 'x' }), pass)).toBe(false);
		expect(isFlowable(note({ cw: '' }), pass)).toBe(false);
	});

	test('センシティブな添付・チャンネル、隠されたノートは流さない', () => {
		expect(isFlowable(note({ files: [file(false)] }), pass)).toBe(true);
		expect(isFlowable(note({ files: [file(false), file(true)] }), pass)).toBe(false);
		expect(isFlowable(note({ channel: { isSensitive: true } as Note['channel'] }), pass)).toBe(false);
		expect(isFlowable(note({ isHidden: true }), pass)).toBe(false);
	});

	test('純粋なリノートは流さず、引用は流す', () => {
		const source = note({ cw: 'x' });
		expect(isFlowable(note({ text: null, renoteId: source.id, renote: source }), pass)).toBe(false);
		expect(isFlowable(note({ text: 'quote #live', renoteId: source.id, renote: source }), pass)).toBe(true);
	});

	test('ミュートに当たるものは流さない', () => {
		expect(isFlowable(note(), () => true)).toBe(false);
	});
});

describe('字幕の文', () => {
	test('飾りを外し、改行は空白にする', () => {
		expect(plain(captionNodes('$[spin **太字**] <small>小</small>\n\n$[fg.color=f00 赤] `code`'))).toBe('太字 小 赤 code');
		expect(plain(captionNodes('[リンク](https://example.com/) @a@example.com #live'))).toBe('リンク @a@example.com #live');
		expect(plain(captionNodes('> 引用\n本文'))).toBe('引用 本文');
	});

	test('入るのは文字と絵文字だけ', () => {
		const nodes = captionNodes('a :blobcat: 🎉 $[tada :ok:] <plain>:x:</plain>');
		expect(new Set(nodes.map(n => n.type))).toEqual(new Set(['text', 'emojiCode', 'unicodeEmoji']));
		// <plain> の中は絵文字にしない
		expect(nodes.filter(n => n.type === 'emojiCode').map(n => n.props.name)).toEqual(['blobcat', 'ok']);
	});

	test('ぼかした所は出さない', () => {
		const t = plain(captionNodes('犯人は $[blur 執事 $[tada です]] らしい'));
		expect(t).toBe('犯人は … らしい');
	});

	test('80 字ちょうどは切らず、81 字は切る', () => {
		expect(plain(captionNodes('あ'.repeat(MAX_TEXT)))).toBe('あ'.repeat(80));
		expect(plain(captionNodes('あ'.repeat(MAX_TEXT) + '\n '))).toBe('あ'.repeat(80));
		expect(plain(captionNodes('あ'.repeat(MAX_TEXT + 1)))).toBe('あ'.repeat(80) + '…');
	});

	test('サロゲートペア・結合した絵文字・絵文字の名前の途中で切らない', () => {
		expect(plain(captionNodes('𠮷'.repeat(81)))).toBe('𠮷'.repeat(80) + '…');
		expect(plain(captionNodes('か\u3099'.repeat(81)))).toBe('か\u3099'.repeat(80) + '…');
		expect(plain(captionNodes('あ'.repeat(79) + ':blobcat::blobcat:'))).toBe('あ'.repeat(79) + ':blobcat:…');
		expect(plain(captionNodes('あ'.repeat(79) + '👨‍👩‍👧‍👦👨‍👩‍👧‍👦'))).toBe('あ'.repeat(79) + '👨‍👩‍👧‍👦…');
	});

	test('空', () => {
		expect(captionNodes(null)).toEqual([]);
		expect(captionNodes('')).toEqual([]);
		expect(captionNodes(' \n ')).toEqual([]);
	});

	test('幅の目安', () => {
		expect(estimateEm(captionNodes('ああ'))).toBe(2);
		expect(estimateEm(captionNodes(':a:'))).toBe(1.25);
		expect(estimateEm(captionNodes('a'))).toBeLessThan(1);
	});
});

describe('レーン', () => {
	test('高さに合わせて 4〜10 本', () => {
		expect(layoutOf(320, 100).lanes).toBe(4);
		expect(layoutOf(1280, 420).lanes).toBeGreaterThan(4);
		expect(layoutOf(1280, 420).lanes).toBeLessThan(10);
		expect(layoutOf(3840, 2160).lanes).toBe(10);
		for (const [w, height] of [[320, 260], [1280, 420], [3840, 2160]]) {
			const l = layoutOf(w, height);
			expect(l.lanes * l.laneHeight).toBeCloseTo(height);
			expect(l.fontSize).toBeLessThan(l.laneHeight);
		}
	});

	test('長いものほど速く、抜けるまで 6〜20 秒', () => {
		const layout = layoutOf(1280, 600);
		const widths = [100, 1000, 3000, 10000];
		const speeds = widths.map(w => speedOf(w, layout));
		for (const [i, w] of widths.entries()) {
			const seconds = (layout.width + w) / speeds[i] / 1000;
			expect(seconds).toBeGreaterThanOrEqual(6 - 1e-9);
			expect(seconds).toBeLessThanOrEqual(20 + 1e-9);
		}
		expect(speeds[3]).toBeGreaterThan(speeds[0]);
	});

	test('空いた時刻ちょうどに出した字幕は、前の字幕に重ならない。少し早いと重なる', () => {
		const layout = layoutOf(1000, 400);
		// 前 2 つは速い字幕が追いかける組、あとの 1 つは遅い字幕が続く組
		for (const [prevSpeed, speed] of [[0.1, 0.3], [0.1, 0.12], [0.3, 0.1]]) {
			const prev = { start: 500, width: 600, speed: prevSpeed };
			const t0 = laneFreeAt(prev, speed, layout);
			const gone = prev.start + (layout.width + prev.width) / prev.speed;
			const minGap = (start: number) => {
				let min = Infinity;
				for (let t = Math.max(start, prev.start); t <= gone; t += 10) {
					const tail = layout.width - (t - prev.start) * prev.speed + prev.width;
					const head = layout.width - (t - start) * speed;
					min = Math.min(min, head - tail);
				}
				return min;
			};
			expect(minGap(t0)).toBeGreaterThanOrEqual(layout.fontSize * 2 - 1e-6);
			expect(minGap(t0 - 700)).toBeLessThan(layout.fontSize * 2);
		}
	});

	test('続けて流しても、同じレーンで重ならない', () => {
		const flow = new LiveFlow(true);
		const layout = layoutOf(900, 320);
		flow.setLayout(layout);
		const all = new Map<string, Caption>();
		for (let t = 0; t < 120_000; t += TICK) {
			if (t % 600 === 0) flow.push(note({ text: 'あ'.repeat(1 + (t / 600 * 37) % 80) }));
			flow.tick(t);
			for (const c of flow.flying) all.set(c.note.id, c);
			for (const a of flow.flying) {
				for (const b of flow.flying) {
					if (a.lane !== b.lane || a.start >= b.start) continue;
					const tail = layout.width - (t - a.start) * a.speed + a.width;
					const head = layout.width - (t - b.start) * b.speed;
					if (tail > 0) expect(head).toBeGreaterThan(tail);
				}
			}
		}
		expect(all.size).toBeGreaterThan(20);
		expect(new Set([...all.values()].map(c => c.lane)).size).toBe(layout.lanes);
	});
});

describe('溜め方', () => {
	function running(moving = true): LiveFlow {
		const flow = new LiveFlow(moving);
		flow.setLayout(layoutOf(1280, 600));
		return flow;
	}

	test.each([true, false])('1 秒に 50 件を 1 分。件数の上限を超えず、新しいほうが残る（動かす: %s）', moving => {
		const flow = running(moving);
		let made = 0;
		const known = new Set<string>();
		let last: Note | null = null;
		for (let t = 0; t < 60_000; t += 20) {
			last = note();
			flow.push(last);
			if (t % TICK !== 0) continue;
			flow.tick(t);
			expect(flow.flying.length).toBeLessThanOrEqual(MAX_FLYING);
			expect(flow.listed.length).toBeLessThanOrEqual(MAX_FLYING);
			expect(flow.pendingCount).toBeLessThanOrEqual(MAX_PENDING);
			expect(flow.overflow.length).toBeLessThanOrEqual(MAX_OVERFLOW);
			for (const n of [...flow.flying.map(c => c.note), ...flow.listed]) {
				if (known.has(n.id)) continue;
				known.add(n.id);
				made++;
			}
		}
		// 3000 件のうち、作るのは 1 秒に 2.5 件（字幕）か 10 件（一覧）まで
		expect(made).toBeGreaterThan(10);
		expect(made).toBeLessThanOrEqual(moving ? 151 : 620);
		expect(flow.overflow.length).toBe(MAX_OVERFLOW);
		expect(flow.dropped).toBe(true);
		// 待っている件数ぶんより古くない
		expect(flow.overflow.at(-1)!.id >= `n${(Number(last!.id.slice(1)) - MAX_PENDING - MAX_FLYING - 1).toString().padStart(6, '0')}`).toBe(true);
	});

	test('同じノートは 1 回だけ', () => {
		const flow = running();
		const n = note();
		flow.push(n);
		flow.tick(0);
		flow.finish(n.id);
		flow.push(n);
		flow.tick(10_000);
		expect(flow.flying).toEqual([]);
		expect(flow.pendingCount).toBe(0);
	});

	test('一時停止の間は時計が進まず、来たものは「ほか N 件」に溜まる', () => {
		const flow = running();
		const first = note();
		flow.push(first);
		flow.tick(0);
		flow.setPaused(true, 1000);
		const during = note();
		flow.push(during);
		flow.tick(1_000_000);
		expect(flow.flying.map(c => c.note.id)).toEqual([first.id]);
		expect(flow.overflow.map(n => n.id)).toEqual([during.id]);
		flow.setPaused(false, 1_000_000);
		const after = note();
		flow.push(after);
		flow.tick(1_000_200);
		expect(flow.flying.map(c => c.note.id)).toEqual([first.id, after.id]);
	});

	test('「ほか N 件」は新しい順に出て、空になる', () => {
		const flow = running();
		flow.setPaused(true, 0);
		const [a, b, c] = [note(), note(), note()];
		for (const n of [b, c, a]) flow.push(n);
		expect(flow.takeOverflow().map(n => n.id)).toEqual([c.id, b.id, a.id]);
		expect(flow.overflow).toEqual([]);
	});

	test('消されたノートと、大きさが変わったとき', () => {
		const flow = running();
		const [a, b] = [note(), note()];
		flow.push(a);
		flow.push(b);
		flow.tick(0);
		flow.setLayout(layoutOf(400, 300));
		expect(flow.flying).toEqual([]);
		expect(flow.pendingCount).toBe(2);
		flow.remove(a.id);
		flow.tick(200);
		expect(flow.flying.map(c => c.note.id)).toEqual([b.id]);
	});

	test('測った幅で、速さを変えずに時間だけ直す', () => {
		const flow = running();
		const n = note();
		flow.push(n);
		flow.tick(0);
		const { speed } = flow.flying[0];
		flow.settle(n.id, 500);
		expect(flow.flying[0].speed).toBe(speed);
		expect(flow.flying[0].duration).toBeCloseTo((1280 + 500) / speed);
	});
});

describe('ページ', () => {
	let now = 0;
	let visibility: DocumentVisibilityState = 'visible';

	const flush = async () => {
		await vi.advanceTimersByTimeAsync(0);
		await nextTick();
	};
	const pass = async (ms: number) => {
		for (let t = 0; t < ms; t += TICK) {
			now += TICK;
			await vi.advanceTimersByTimeAsync(TICK);
		}
	};
	const act = (name: string) => window.document.querySelector<HTMLButtonElement>(`[data-act="${name}"]`)!;
	const captions = () => [...window.document.querySelectorAll<HTMLElement>('[data-id]')];
	const openChannels = () => channels.filter(c => !c.disposed);
	const setVisibility = async (v: DocumentVisibilityState) => {
		visibility = v;
		window.document.dispatchEvent(new Event('visibilitychange'));
		await flush();
	};
	const searches = () => api.mock.calls.filter(c => c[0] === 'notes/search-by-tag');
	let found: Note[] = [];

	async function open(props: { tag?: string } = { tag: '#live' }) {
		const shown = ref(true);
		const Host = defineComponent({ setup: () => () => h(KeepAlive, null, { default: () => shown.value ? h(XLive, props) : h('p') }) });
		const r = render(Host, { global: { directives, components } });
		await flush();
		return { ...r, shown };
	}

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
		now = 0;
		visibility = 'visible';
		found = [];
		channels.length = 0;
		streamListeners.clear();
		me.value = null;
		timed.value = [];
		preferState.animation = true;
		vi.spyOn(window.performance, 'now').mockImplementation(() => now);
		Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => visibility });
		vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
		vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500);
		vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400);
		api.mockReset().mockImplementation(async (endpoint: string) => endpoint === 'notes/search-by-tag' ? found : []);
		post.mockReset();
		pushByPath.mockReset();
		useStream.mockClear();
	});
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		vi.useRealTimers();
		delete preferState.animation;
	});

	test('タグが無ければ入れる欄を出し、つながない', async () => {
		const { container } = await open({});
		const input = container.querySelector('input')!;
		expect(useStream).not.toHaveBeenCalled();
		await fireEvent.update(input, '＃実況');
		await fireEvent.submit(container.querySelector('form')!);
		expect(pushByPath).toHaveBeenCalledWith(`/mech-live?tag=${encodeURIComponent('実況')}`);
	});

	test('リアルタイムモードがオフでもつなぎ、先頭の # を除いて渡す', async () => {
		vi.spyOn(store, 's', 'get').mockReturnValue({ ...store.s, realtimeMode: false });
		await open();
		expect(openChannels().map(c => [c.name, c.params])).toEqual([['hashtag', { q: [['live']] }]]);
		expect(searches().map(c => c[1])).toEqual([{ tag: 'live', limit: 20 }]);
	});

	test('出してはいけないノートは、流す所にも「ほか N 件」にも初めの 20 件にも出ない', async () => {
		me.value = { id: 'me', mutedWords: [['softword']], hardMutedWords: [['hardword']], policies: {} };
		timed.value = [['timedword']];
		const secret = (from: string) => [
			note({ visibility: 'followers', text: `SECRET ${from} #live` }),
			note({ visibility: 'specified', text: `SECRET ${from} #live` }),
			note({ cw: '', text: `SECRET ${from} #live` }),
			note({ files: [file(true)], text: `SECRET ${from} #live` }),
			note({ text: `SECRET ${from} softword` }),
			note({ text: `SECRET ${from} hardword` }),
			note({ text: `SECRET ${from} timedword` }),
			note({ text: null, renoteId: 'x', renote: note({ text: `SECRET ${from}` }) }),
		];
		found = [note({ text: 'FIRST' }), ...secret('load')];
		await open();
		for (const n of secret('live')) openChannels()[0].receive!(n);
		openChannels()[0].receive!(note({ text: 'QUOTE', renoteId: 'x', renote: note({ cw: 'x', text: 'SECRET source' }) }));
		await pass(2000);
		expect(captions().map(el => el.textContent)).toEqual([expect.stringContaining('FIRST'), expect.stringContaining('QUOTE')]);

		await fireEvent.click(act('pause'));
		for (const n of secret('paused')) openChannels()[0].receive!(n);
		openChannels()[0].receive!(note({ text: 'LATER', renoteId: 'x', renote: note({ cw: 'x', text: 'SECRET source' }) }));
		await pass(400);
		expect(act('others').textContent).toContain('1');
		await fireEvent.click(act('others'));
		await flush();
		expect(window.document.body.textContent).toContain('LATER');
		expect(window.document.body.textContent).not.toContain('SECRET');
	});

	test('1 秒に 50 件来ても、字幕の要素は 30 までで、あふれた数が出る', async () => {
		await open();
		for (let i = 0; i < 100; i++) {
			for (let j = 0; j < 10; j++) openChannels()[0].receive!(note());
			await pass(TICK);
			expect(captions().length).toBeLessThanOrEqual(MAX_FLYING);
		}
		expect(captions().length).toBeGreaterThan(3);
		expect(act('others').textContent).toContain('200+');
	});

	test('裏に回ると切って止め、戻ると読み直して重ねない', async () => {
		const first = note({ text: 'FIRST' });
		found = [first];
		await open();
		await pass(400);
		expect(captions()).toHaveLength(1);
		await setVisibility('hidden');
		expect(openChannels()).toHaveLength(0);
		expect(vi.getTimerCount()).toBe(0);
		expect(captions()[0].className).toMatch(/paused/);

		found = [note({ text: 'MISSED' }), first];
		await setVisibility('visible');
		expect(openChannels()).toHaveLength(1);
		expect(searches()).toHaveLength(2);
		await pass(800);
		expect(captions().map(el => el.textContent)).toEqual([expect.stringContaining('FIRST'), expect.stringContaining('MISSED')]);
		expect(captions()[0].className).not.toMatch(/paused/);
	});

	test('ほかのページに移ると切って止め、戻ると続きから。閉じても切れる', async () => {
		found = [note({ text: 'FIRST' })];
		const { shown, unmount } = await open();
		await pass(400);
		shown.value = false;
		await flush();
		expect(openChannels()).toHaveLength(0);
		expect(vi.getTimerCount()).toBe(0);
		shown.value = true;
		await flush();
		expect(openChannels()).toHaveLength(1);
		await pass(400);
		expect(captions()).toHaveLength(1);
		unmount();
		expect(openChannels()).toHaveLength(0);
		expect(streamListeners.size).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
	});

	test('読み込みの返事が離れたあとに来ても、何も出さない', async () => {
		let answer: (notes: Note[]) => void = () => {};
		api.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
		const { shown } = await open();
		shown.value = false;
		await flush();
		answer([note()]);
		await flush();
		api.mockImplementation(async () => []);
		shown.value = true;
		await flush();
		await pass(400);
		expect(captions()).toHaveLength(0);
	});

	test('つなぎ直したら、切れていた分を読む', async () => {
		await open();
		streamListeners.get('_disconnected_')!();
		streamListeners.get('_connected_')!();
		await flush();
		expect(searches()).toHaveLength(2);
	});

	test('消されたノートは消える', async () => {
		const n = note();
		found = [n];
		await open();
		await pass(400);
		expect(captions()).toHaveLength(1);
		globalEvents.emit('noteDeleted', n.id);
		await flush();
		expect(captions()).toHaveLength(0);
	});

	test('動きを減らす設定では、流さずに新しい順の一覧にする', async () => {
		preferState.animation = false;
		found = [note({ text: 'NEWER' }), note({ text: 'OLDER' })].reverse();
		found[0].createdAt = '2027-02-01T00:00:00.000Z';
		found[0].text = 'NEWER';
		found[1].text = 'OLDER';
		await open();
		await flush();
		expect(captions()).toHaveLength(0);
		const t = window.document.body.textContent!;
		expect(t.indexOf('NEWER')).toBeGreaterThan(-1);
		expect(t.indexOf('NEWER')).toBeLessThan(t.indexOf('OLDER'));
		expect(window.document.querySelector('[aria-live]')).toBeNull();
		// 一時停止は一覧でも使える
		await fireEvent.click(act('pause'));
		openChannels()[0].receive!(note({ text: 'LATER' }));
		await pass(4000);
		expect(window.document.body.textContent).not.toContain('LATER');
	});

	test('投稿はログインしているときだけ。タグを本文に入れる', async () => {
		await open();
		expect(act('post')).toBeNull();
		cleanup();
		me.value = { id: 'me', mutedWords: [], hardMutedWords: [], policies: {} };
		await open();
		await fireEvent.click(act('post'));
		expect(post).toHaveBeenCalledWith({ initialText: '#live ', instant: true });
	});

	test('全画面は body に広げ、Esc とボタンで戻る。離れたときも戻す', async () => {
		found = [note()];
		const { container, shown } = await open();
		await pass(400);
		await fireEvent.click(act('fill'));
		await flush();
		expect(container.contains(act('fill'))).toBe(false);
		expect(window.document.activeElement).toBe(act('fill'));
		await pass(400);
		expect(captions()).toHaveLength(1);
		await fireEvent.keyDown(act('fill'), { key: 'Escape' });
		await flush();
		expect(container.contains(act('fill'))).toBe(true);

		await fireEvent.click(act('fill'));
		await flush();
		shown.value = false;
		await flush();
		expect(act('fill')).toBeNull();
		expect([...window.document.querySelectorAll('*')].some(el => (el as HTMLElement).inert === true)).toBe(false);
	});
});
