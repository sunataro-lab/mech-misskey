/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 実況モード: 出してはいけないノートがどこにも出ないこと、字幕の文の切り方、レーンで重ならないこと、件数の上限、裏・離れたときに止まること、
// 全画面とダイアログが重なっても操作できること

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
import source from '@/pages/mech-live.vue?raw';
import MkModal from '@/components/MkModal.vue';
import { i18n } from '@/i18n.js';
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

/** 上の note の投稿者の設定だけを変えたもの */
function by(user: Partial<Misskey.entities.UserLite>, over: Partial<Note> = {}): Note {
	const n = note(over);
	return { ...n, user: { ...n.user, ...user } };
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

	test('ログインを必須にしている人のノートは、ログインしていても流さない。引用元がその人なら、引用した側の文は流す', () => {
		const secret = by({ requireSigninToViewContents: true });
		expect(isFlowable(secret, pass)).toBe(false);
		expect(isFlowable(note({ text: 'quote #live', renoteId: secret.id, renote: secret }), pass)).toBe(true);
	});

	test.each(['makeNotesHiddenBefore', 'makeNotesFollowersOnlyBefore'] as const)('%s の対象になったノートは流さない', key => {
		const at = Date.UTC(2027, 0, 1);
		const createdAt = new Date(at).toISOString();
		const flowable = (before: number | null, now: number) => isFlowable(by({ [key]: before }, { createdAt }), pass, now);
		// 負の数は、投稿から 1 時間たったら
		expect(flowable(-3600, at + 3599_000)).toBe(true);
		expect(flowable(-3600, at + 3600_000)).toBe(false);
		// 正の数は、その時刻より前のもの
		expect(flowable(at / 1000 - 1, at)).toBe(true);
		expect(flowable(at / 1000, at)).toBe(false);
		expect(flowable(null, at + 1e12)).toBe(true);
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

	test('結合文字を重ねた 1 字は 32 までそのまま、超えたら 16 に切る。1 字と数え、続きは残す', () => {
		const mark = '\u0301';
		expect(plain(captionNodes('か' + mark.repeat(31) + 'き'))).toBe('か' + mark.repeat(31) + 'き');
		expect(plain(captionNodes('か' + mark.repeat(32) + 'き'))).toBe('か' + mark.repeat(15) + 'き');
		// 80 字すべてに重ねても、全体の長さが抑えられる
		const long = plain(captionNodes(('𠮷' + mark.repeat(500)).repeat(81)));
		expect(long).toBe(('𠮷' + mark.repeat(15)).repeat(80) + '…');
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

	test('変わらないときは、同じ配列のまま', () => {
		const flow = running();
		flow.push(note());
		flow.tick(0);
		const { flying } = flow;
		expect(flow.tick(TICK)).toBe(false);
		expect(flow.flying).toBe(flying);
		flow.remove('other');
		expect(flow.flying).toBe(flying);
		// 抜けきったら変わる
		expect(flow.tick(60_000)).toBe(true);
		expect(flow.flying).toEqual([]);
	});

	test('レーンが空くのを待つ間と、流し直すときに、本文を読み直さない', () => {
		const flow = running();
		const layout = layoutOf(1280, 600);
		flow.setLayout(layout);
		const text = 'あ'.repeat(80);
		const reads = new Map<string, number>();
		for (let i = 0; i < layout.lanes + 3; i++) {
			const n = note();
			Object.defineProperty(n, 'text', { get: () => {
				reads.set(n.id, (reads.get(n.id) ?? 0) + 1);
				return text;
			} });
			flow.push(n);
		}
		for (let t = 0; t < 8000; t += TICK) flow.tick(t);
		// 全部のレーンが埋まって、次が待っている
		expect(flow.flying.length).toBeGreaterThanOrEqual(layout.lanes);
		expect(flow.pendingCount).toBeGreaterThan(0);
		flow.recall();
		for (let t = 8000; t < 16_000; t += TICK) flow.tick(t);
		expect(new Set(reads.values())).toEqual(new Set([1]));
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

	/** 字幕を流す所を描き直した回数 */
	let redrawn = 0;

	/** アプリと同じく、ページとダイアログを同じ要素の中に並べる */
	async function open(props: { tag?: string } = { tag: '#live' }) {
		const shown = ref(true);
		const modals = ref<number[]>([]);
		const refs = new Map<number, { close: () => void }>();
		const Host = defineComponent({ setup: () => () => [
			h('main', h(KeepAlive, null, { default: () => shown.value ? h(XLive, props) : h('p') })),
			...modals.value.map(id => h(MkModal, {
				key: id,
				preferType: 'dialog',
				ref: (el: unknown) => { if (el != null) refs.set(id, el as { close: () => void }); },
				onEsc: () => refs.get(id)!.close(),
			}, { default: () => h('button', { 'data-modal': id }) })),
		] });
		const r = render(Host, { global: { directives, components, mixins: [{ updated() { if (this.$options.__name === 'MkMechLiveStage') redrawn++; } }] } });
		await flush();
		return {
			...r,
			shown,
			openModal: async (id: number) => {
				modals.value = [...modals.value, id];
				await flush();
				window.document.querySelector<HTMLElement>(`[data-modal="${id}"]`)!.focus();
			},
			closeModal: async (id: number) => {
				refs.get(id)!.close();
				await flush();
				modals.value = modals.value.filter(x => x !== id);
				await flush();
			},
		};
	}

	const isInert = (el: HTMLElement) => {
		for (let e: HTMLElement | null = el; e != null; e = e.parentElement) if (e.inert === true) return true;
		return false;
	};
	const inertLeft = () => [...window.document.querySelectorAll<HTMLElement>('*')].filter(el => el.inert === true);
	/** ブラウザに任せた（止めなかった）なら true */
	const tab = (shiftKey = false) => (window.document.activeElement ?? window.document.body)
		.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));

	/** ブラウザの全画面のまね。返すのは、ブラウザの側で全画面を終える関数 */
	function fakeFullscreen(): () => Promise<void> {
		let element: Element | null = null;
		const change = async () => {
			window.document.dispatchEvent(new Event('fullscreenchange'));
			await flush();
		};
		Object.defineProperty(window.document, 'fullscreenElement', { configurable: true, get: () => element });
		Object.assign(window.document.documentElement, { requestFullscreen: async () => {
			element = window.document.documentElement;
			await change();
		} });
		Object.assign(window.document, { exitFullscreen: async () => {
			element = null;
			await change();
		} });
		return () => window.document.exitFullscreen();
	}

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
		now = 0;
		redrawn = 0;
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
		// まねた全画面を外して、元の（無い）状態に戻す
		Reflect.deleteProperty(window.document, 'fullscreenElement');
		Reflect.deleteProperty(window.document, 'exitFullscreen');
		Reflect.deleteProperty(window.document.documentElement, 'requestFullscreen');
	});

	test('タグが無ければ入れる欄を出し、つながない', async () => {
		const { container } = await open({});
		const input = container.querySelector('input')!;
		expect(useStream).not.toHaveBeenCalled();
		await fireEvent.update(input, '＃実況');
		await fireEvent.submit(container.querySelector('form')!);
		expect(pushByPath).toHaveBeenCalledWith(`/mech-live?tag=${encodeURIComponent('実況')}`);
	});

	test.each([true, false])('タグを入れる画面で、つなぐ前に接続することを知らせる（リアルタイムモード: %s）', async realtimeMode => {
		vi.spyOn(store, 's', 'get').mockReturnValue({ ...store.s, realtimeMode });
		const { container } = await open({});
		expect(container.querySelector('form')!.textContent!.includes(i18n.ts._mech._live.connects)).toBe(!realtimeMode);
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
			by({ requireSigninToViewContents: true }, { text: `SECRET ${from} #live` }),
			by({ makeNotesHiddenBefore: 4_000_000_000 }, { text: `SECRET ${from} #live` }),
			by({ makeNotesFollowersOnlyBefore: 4_000_000_000 }, { text: `SECRET ${from} #live` }),
		];
		const quoted = () => by({ requireSigninToViewContents: true }, { text: 'SECRET source' });
		found = [note({ text: 'FIRST' }), ...secret('load')];
		await open();
		for (const n of secret('live')) openChannels()[0].receive!(n);
		openChannels()[0].receive!(note({ text: 'QUOTE', renoteId: 'x', renote: note({ cw: 'x', text: 'SECRET source' }) }));
		await pass(2000);
		expect(captions().map(el => el.textContent)).toEqual([expect.stringContaining('FIRST'), expect.stringContaining('QUOTE')]);

		await fireEvent.click(act('pause'));
		for (const n of secret('paused')) openChannels()[0].receive!(n);
		openChannels()[0].receive!(note({ text: 'LATER', renoteId: 'x', renote: note({ cw: 'x', text: 'SECRET source' }) }));
		openChannels()[0].receive!(note({ text: 'LAST', renoteId: 'x', renote: quoted() }));
		await pass(400);
		expect(act('others').textContent).toContain('2');
		await fireEvent.click(act('others'));
		await flush();
		expect(window.document.body.textContent).toContain('LATER');
		expect(window.document.body.textContent).toContain('LAST');
		expect(window.document.body.textContent).not.toContain('SECRET');
	});

	test('一覧でも、ログインを必須にしている人のノートと引用元の中身を出さない', async () => {
		preferState.animation = false;
		me.value = { id: 'me', mutedWords: [], hardMutedWords: [], policies: {} };
		found = [
			by({ requireSigninToViewContents: true }, { text: 'SECRET load' }),
			note({ text: 'QUOTE', renoteId: 'x', renote: by({ requireSigninToViewContents: true }, { text: 'SECRET source' }) }),
		];
		await open();
		openChannels()[0].receive!(by({ requireSigninToViewContents: true }, { text: 'SECRET live' }));
		await pass(4000);
		expect(window.document.body.textContent).toContain('QUOTE');
		expect(window.document.body.textContent).not.toContain('SECRET');
	});

	test('溜めている間に隠す期限が来たノートは、「ほか N 件」を開いても出ない', async () => {
		const at = Date.UTC(2027, 0, 1);
		const clock = vi.spyOn(Date, 'now').mockReturnValue(at);
		const soon = (text: string) => by({ makeNotesHiddenBefore: -60 }, { text, createdAt: new Date(at).toISOString() });
		found = [soon('SECRET flying')];
		await open();
		await pass(400);
		expect(captions()).toHaveLength(1);
		await fireEvent.click(act('pause'));
		openChannels()[0].receive!(soon('SECRET kept'));
		openChannels()[0].receive!(note({ text: 'KEPT' }));
		await pass(TICK);
		clock.mockReturnValue(at + 60_000);
		await fireEvent.click(act('others'));
		await flush();
		expect(window.document.body.textContent).toContain('KEPT');
		expect(window.document.body.textContent).not.toContain('SECRET');
	});

	test('映している間に隠す期限が来たノートは、止めていても 1 分ほどで消える。空になったら「200+」も消える', async () => {
		const at = Date.UTC(2027, 0, 1);
		const clock = vi.spyOn(Date, 'now').mockReturnValue(at);
		const soon = () => by({ makeNotesHiddenBefore: -60 }, { text: 'SECRET', createdAt: new Date(at).toISOString() });
		found = [soon()];
		await open();
		await pass(400);
		await fireEvent.click(act('pause'));
		for (let i = 0; i < 205; i++) openChannels()[0].receive!(soon());
		await pass(TICK);
		expect(captions()).toHaveLength(1);
		expect(act('others').textContent).toContain('200+');
		clock.mockReturnValue(at + 60_000);
		await pass(61_000);
		expect(captions()).toHaveLength(0);
		expect(window.document.body.textContent).not.toContain('SECRET');
		expect(window.document.body.textContent).not.toContain('200+');
	});

	test('裏に回っている間に隠す期限が来たノートは、戻っても出ない', async () => {
		const at = Date.UTC(2027, 0, 1);
		const clock = vi.spyOn(Date, 'now').mockReturnValue(at);
		found = [by({ makeNotesFollowersOnlyBefore: -60 }, { createdAt: new Date(at).toISOString() })];
		await open();
		await pass(400);
		expect(captions()).toHaveLength(1);
		await setVisibility('hidden');
		clock.mockReturnValue(at + 60_000);
		await setVisibility('visible');
		await pass(400);
		expect(captions()).toHaveLength(0);
	});

	test('流れ終わって何も無くなったら、待っていることを出す', async () => {
		found = [note({ text: 'FIRST' })];
		await open();
		const waiting = () => window.document.body.textContent!.includes(i18n.ts._mech._live.waiting);
		await pass(400);
		expect(captions()).toHaveLength(1);
		expect(waiting()).toBe(false);
		await fireEvent.animationEnd(captions()[0]);
		expect(captions()).toHaveLength(0);
		expect(waiting()).toBe(true);
		// 背景を抜くための色では、映り込まないように出さない
		await fireEvent.click([...window.document.querySelectorAll('button')].find(x => x.textContent === i18n.ts._mech._live.green)!);
		expect(waiting()).toBe(false);
	});

	test('変わらない間は、流す所を描き直さない', async () => {
		found = [note()];
		await open();
		await pass(400);
		expect(captions()).toHaveLength(1);
		redrawn = 0;
		await pass(3000);
		expect(redrawn).toBe(0);
		openChannels()[0].receive!(note());
		await pass(400);
		expect(redrawn).toBeGreaterThan(0);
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
		expect(inertLeft()).toEqual([]);
	});

	test('全画面でダイアログを開いて閉じ、全画面を終えても、ページを操作できる', async () => {
		const { openModal, closeModal } = await open();
		await fireEvent.click(act('fill'));
		await flush();
		await openModal(1);
		const button = window.document.querySelector<HTMLElement>('[data-modal="1"]')!;
		// 上のダイアログだけを操作できる
		expect(isInert(button)).toBe(false);
		expect(isInert(act('fill'))).toBe(true);
		await closeModal(1);
		expect(isInert(act('fill'))).toBe(false);
		await fireEvent.click(act('fill'));
		await flush();
		expect(inertLeft()).toEqual([]);
	});

	test('ダイアログを開いたまま全画面が切れても、閉じたあとに操作できる', async () => {
		const exit = fakeFullscreen();
		const { container, openModal, closeModal } = await open();
		await fireEvent.click(act('fill'));
		await flush();
		await openModal(1);
		const button = window.document.querySelector<HTMLElement>('[data-modal="1"]')!;
		await exit();
		expect(container.contains(act('fill'))).toBe(true);
		// 後ろのページは操作できないままで、フォーカスも奪わない
		expect(isInert(act('fill'))).toBe(true);
		expect(isInert(button)).toBe(false);
		expect(window.document.activeElement).toBe(button);
		await closeModal(1);
		expect(inertLeft()).toEqual([]);
	});

	test.each([[1, 2], [2, 1]])('ダイアログを 2 つ重ねても同じ（%i を先に閉じ、%i はあと）', async (firstClosed, secondClosed) => {
		const exit = fakeFullscreen();
		const { openModal, closeModal } = await open();
		await fireEvent.click(act('fill'));
		await flush();
		await openModal(1);
		await openModal(2);
		await closeModal(firstClosed);
		const rest = () => window.document.querySelector<HTMLElement>(`[data-modal="${secondClosed}"]`)!;
		expect(isInert(rest())).toBe(false);
		expect(isInert(act('fill'))).toBe(true);
		await exit();
		expect(isInert(rest())).toBe(false);
		expect(isInert(act('fill'))).toBe(true);
		await closeModal(secondClosed);
		expect(inertLeft()).toEqual([]);

		// もう一度同じことをしても残らない
		await fireEvent.click(act('fill'));
		await flush();
		await openModal(3);
		await closeModal(3);
		expect(isInert(act('fill'))).toBe(false);
		await exit();
		expect(inertLeft()).toEqual([]);
	});

	test('全画面の Esc は、ダイアログが出ていればダイアログだけを閉じる', async () => {
		const { container, openModal } = await open();
		await fireEvent.click(act('fill'));
		await flush();
		await openModal(1);
		// 本物のブラウザでは、ダイアログの中にフォーカスが無いと body に届く
		window.document.querySelector<HTMLElement>('[data-modal="1"]')!.blur();
		await fireEvent.keyDown(window.document.body, { key: 'Escape' });
		await flush();
		expect(isInert(act('fill'))).toBe(false);
		expect(container.contains(act('fill'))).toBe(false);
		await fireEvent.keyDown(window.document.body, { key: 'Escape' });
		await flush();
		expect(container.contains(act('fill'))).toBe(true);
	});

	test('全画面の Tab は端で折り返し、後ろのページに出ない。ダイアログの中では何もしない', async () => {
		const { container, openModal } = await open();
		await fireEvent.click(act('fill'));
		await flush();
		const view = window.document.querySelector<HTMLElement>('[role="dialog"]')!;
		const buttons = [...view.querySelectorAll('button')].filter(b => !b.disabled);
		const [first, last] = [buttons[0], buttons.at(-1)!];
		// 途中ではブラウザに任せる
		expect(tab()).toBe(true);
		expect(window.document.activeElement).toBe(act('fill'));
		last.focus();
		expect(tab()).toBe(false);
		expect(window.document.activeElement).toBe(first);
		expect(tab(true)).toBe(false);
		expect(window.document.activeElement).toBe(last);
		// フォーカスが無いときと、後ろのページにあるときは、中に入れる
		last.blur();
		tab();
		expect(window.document.activeElement).toBe(first);
		[...container.querySelectorAll('button')].at(-1)!.focus();
		expect(view.contains(window.document.activeElement)).toBe(false);
		tab(true);
		expect(window.document.activeElement).toBe(last);

		await openModal(1);
		const button = window.document.activeElement;
		expect(tab()).toBe(true);
		expect(window.document.activeElement).toBe(button);
	});

	test('読み込みの失敗と切断は、全画面でも見えて、やり直せる', async () => {
		api.mockRejectedValue(new Error('failed'));
		await open();
		streamListeners.get('_disconnected_')!();
		await fireEvent.click(act('fill'));
		await flush();
		const view = window.document.querySelector('[role="dialog"]')!;
		expect(view.textContent).toContain(i18n.ts._mech._live.loadFailed);
		expect(view.textContent).toContain(i18n.ts._mech._live.disconnected);
		api.mockResolvedValue([note({ text: 'FIRST' })]);
		await fireEvent.click([...view.querySelectorAll('button')].find(b => b.textContent === i18n.ts.retry)!);
		await flush();
		expect(view.textContent).not.toContain(i18n.ts._mech._live.loadFailed);
		expect(captions()).toHaveLength(1);
	});

	test.each([true, false])('全画面でも通知が出ることを、ログインしている人に知らせる（ログイン: %s）', async signedIn => {
		if (signedIn) me.value = { id: 'me', mutedWords: [], hardMutedWords: [], policies: {} };
		await open();
		expect(window.document.body.textContent!.includes(i18n.ts._mech._live.notifications)).toBe(signedIn);
	});

	test('全画面は、四方の切り欠きを避ける', () => {
		const css = source.slice(source.indexOf('\n.filled {'), source.indexOf('\n}\n', source.indexOf('\n.filled {')));
		const block = (name: string) => css.match(new RegExp(`\\n\\t\\.${name} \\{([^}]*)\\}`))![1];
		const sides = (name: string) => ['top', 'right', 'bottom', 'left'].filter(side => block(name).includes(`env(safe-area-inset-${side}, 0px)`));
		expect(sides('stage')).toEqual(['top', 'right', 'left']);
		expect(sides('controls')).toEqual(['right', 'bottom', 'left']);
		expect(sides('alerts')).toEqual(['top', 'right', 'left']);
		expect(sides('others')).toEqual(['right', 'left']);
	});
});
