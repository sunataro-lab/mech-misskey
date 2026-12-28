/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 留守のあいだのまとめ: いつ出すか、何を読んで何を選ぶか、失敗したときと切ったとき、カードの出し方

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import type * as Misskey from 'misskey-js';
import type * as Catchup from '@/utility/mech-catchup.js';
import {
	ABSENCE, MAX_RANGE, absenceFrom, absenceRange, collectMentions, collectTopNotes, countReactions,
} from '@/utility/mech-catchup.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import 'intersection-observer';

type Note = Misskey.entities.Note;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 28, 3, 0, 0);

const id = (time: number, n = 0) => `${time.toString().padStart(14, '0')}${n.toString().padStart(4, '0')}`;
const user = (name: string) => ({ id: name, username: name, host: null, name, avatarUrl: '/a.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'unknown', isCat: false, isBot: false });

function note(time: number, over: Record<string, unknown> = {}): Note {
	const userId = (over.userId as string | undefined) ?? 'bob';
	return {
		id: id(time),
		createdAt: new Date(time).toISOString(),
		text: 'hello',
		cw: null,
		userId,
		user: user(userId),
		visibility: 'public',
		reactions: { '👍': 1 },
		reactionCount: 1,
		renoteCount: 0,
		fileIds: [],
		files: [],
		renoteId: null,
		replyId: null,
		poll: null,
		...over,
	} as unknown as Note;
}

const range = absenceRange({ from: NOW - 3 * DAY, until: NOW });

describe('いつ出すか', () => {
	test('48 時間の境目', () => {
		expect(ABSENCE).toBe(48 * HOUR);
		expect(absenceFrom(NOW - 48 * HOUR + 1, null, NOW)).toBeNull();
		expect(absenceFrom(NOW - 48 * HOUR, null, NOW)).toBe(NOW - 48 * HOUR);
	});

	test('ほかの端末で使っていたら、新しいほうから数える', () => {
		expect(absenceFrom(NOW - 5 * DAY, NOW - HOUR, NOW)).toBeNull();
		expect(absenceFrom(NOW - 5 * DAY, NOW - 3 * DAY, NOW)).toBe(NOW - 3 * DAY);
		expect(absenceFrom(NOW - 3 * DAY, NOW - 5 * DAY, NOW)).toBe(NOW - 3 * DAY);
	});

	test('7 日を超えたら、直近の 7 日だけを見る', () => {
		expect(absenceRange({ from: NOW - MAX_RANGE, until: NOW })).toEqual({ since: NOW - 7 * DAY, until: NOW, days: 7, truncated: false });
		expect(absenceRange({ from: NOW - 30 * DAY, until: NOW })).toEqual({ since: NOW - 7 * DAY, until: NOW, days: 30, truncated: true });
		expect(absenceRange({ from: NOW - 4.9 * DAY, until: NOW }).days).toBe(4);
	});
});

describe('返信とメンション', () => {
	const notification = (type: string, time: number, over: Record<string, unknown> = {}) =>
		({ id: id(time), type, createdAt: new Date(time).toISOString(), note: note(time, over) }) as unknown as Misskey.entities.Notification;

	test('既読にせず、種類と範囲を指定して、新しいほうから読む', async () => {
		const fetchPage = vi.fn(async () => [] as Misskey.entities.Notification[]);
		await collectMentions({ range, fetchPage, isMuted: () => false });
		expect(fetchPage.mock.calls).toEqual([[{
			limit: 100,
			sinceDate: NOW - 3 * DAY,
			untilDate: NOW,
			includeTypes: ['reply', 'mention', 'quote'],
			markAsRead: false,
		}]]);
	});

	test('1 回に少ししか返らなくても続きを読み、3 回で止める', async () => {
		let n = 0;
		const fetchPage = vi.fn(async (_: { untilId?: string }) => [notification('reply', NOW - ++n * HOUR)]);
		const found = await collectMentions({ range, fetchPage, isMuted: () => false });
		expect(fetchPage).toHaveBeenCalledTimes(3);
		expect(fetchPage.mock.calls[1][0].untilId).toBe(id(NOW - HOUR));
		expect(found.map(m => m.note.id)).toEqual([1, 2, 3].map(h => id(NOW - h * HOUR)));
	});

	test('5 件まで。同じノートは 1 回。ミュートした語と範囲の外は外す', async () => {
		const page = [
			notification('mention', NOW - HOUR, { text: 'muted' }),
			notification('reply', NOW - 2 * HOUR),
			notification('mention', NOW - 2 * HOUR),
			...[3, 4, 5, 6, 7].map(h => notification('quote', NOW - h * HOUR)),
			notification('reply', NOW - 4 * DAY),
		];
		const found = await collectMentions({ range, fetchPage: async () => page, isMuted: n => n.text === 'muted' });
		expect(found.map(m => m.type)).toEqual(['reply', 'quote', 'quote', 'quote', 'quote']);
		const few = await collectMentions({ range, fetchPage: async () => [notification('reply', NOW - 4 * DAY)], isMuted: () => false });
		expect(few).toEqual([]);
	});
});

describe('反応の多かったノート', () => {
	const pick = (notes: Note[], over: Partial<Parameters<typeof collectTopNotes>[0]> = {}) => {
		let done = false;
		return collectTopNotes({
			range,
			meId: 'me',
			isMuted: () => false,
			isMutedEmoji: () => false,
			fetchPage: async () => {
				if (done) return [];
				done = true;
				return notes;
			},
			...over,
		});
	};
	const h = (n: number) => NOW - n * HOUR;

	test('反応の多い順に 5 件。0 は出さない', async () => {
		const { notes, capped } = await pick([1, 7, 0, 3, 9, 2, 4].map((n, i) => note(h(i + 1), { reactions: n === 0 ? {} : { '👍': n } })));
		expect(notes.map(n => n.reactions)).toEqual([9, 7, 4, 3, 2]);
		expect(capped).toBe(false);
	});

	test('選ばないノート', async () => {
		const many = { reactions: { '👍': 99 } };
		const { notes } = await pick([
			note(h(1), { ...many, userId: 'me' }),
			note(h(2), { ...many, files: [{ id: 'f', isSensitive: true }] }),
			note(h(3), { ...many, channel: { isSensitive: true } }),
			note(h(4), { ...many, text: 'muted' }),
			note(h(5), { ...many, isHidden: true }),
			note(h(6), { reactions: { ':bad@.:': 50 } }),
			note(NOW - 4 * DAY, many),
			// 自分のノートのリノート
			note(h(7), { text: null, reactions: {}, renoteId: 'x', renote: note(h(30), { ...many, userId: 'me' }) }),
			note(h(8), { cw: 'spoiler' }),
		], { isMuted: n => n.text === 'muted', isMutedEmoji: r => r === ':bad@.:' });
		expect(notes.map(n => n.note.cw)).toEqual(['spoiler']);
	});

	test('リノートは元のノートで数え、同じノートは 1 回だけ。引用は引用したノートで数える', async () => {
		const original = note(NOW - 20 * DAY, { reactions: { '👍': 3, ':ok@.:': 4 } });
		const { notes } = await pick([
			note(h(1), { text: null, reactions: {}, renoteId: original.id, renote: original }),
			note(h(2), { text: null, reactions: {}, renoteId: original.id, renote: original }),
			note(h(3), { text: 'quote', reactions: { '👍': 2 }, renoteId: original.id, renote: original }),
		]);
		expect(notes.map(n => [n.note.id, n.reactions])).toEqual([[original.id, 7], [id(h(3)), 2]]);
	});

	test('ミュートした絵文字は、反応の数に入れない', () => {
		expect(countReactions(note(NOW, { reactions: { '👍': 2, ':bad@.:': 5 } }), r => r === ':bad@.:')).toBe(2);
	});

	test('100 件ずつ 5 回で止め、見た件数を返す', async () => {
		let n = 0;
		const fetchPage = vi.fn(async (_: { limit: number; sinceDate: number; untilDate?: number; untilId?: string }) =>
			Array.from({ length: 100 }, () => note(NOW - ++n * 1000)));
		const result = await pick([], { fetchPage });
		expect(fetchPage).toHaveBeenCalledTimes(5);
		expect(fetchPage.mock.calls[0][0]).toEqual({ limit: 100, sinceDate: NOW - 3 * DAY, untilDate: NOW });
		expect(fetchPage.mock.calls[1][0]).toEqual({ limit: 100, sinceDate: NOW - 3 * DAY, untilId: id(NOW - 100 * 1000) });
		expect(result).toMatchObject({ loaded: 500, capped: true });
	});
});

describe('見張り', () => {
	const api = vi.fn();
	let c: typeof Catchup;
	let visibility: 'visible' | 'hidden' = 'visible';
	let registry: number | null = null;
	const me = { ...user('me'), mutedWords: [['muted']], hardMutedWords: [['hard']] } as never;
	const record = () => JSON.parse(localStorage.getItem('miux:mechLastSeen') ?? '{}').me;
	const setSeen = (seen: number) => localStorage.setItem('miux:mechLastSeen', JSON.stringify({ me: { seen, saved: seen }, other: { seen: 1 } }));
	const calls = (endpoint: string) => api.mock.calls.filter(x => x[0] === endpoint);
	const settle = () => vi.advanceTimersByTimeAsync(10);
	const setVisibility = async (v: 'visible' | 'hidden') => {
		visibility = v;
		window.document.dispatchEvent(new Event('visibilitychange'));
		await settle();
	};

	beforeEach(async () => {
		vi.useFakeTimers({ now: NOW });
		vi.resetModules();
		localStorage.clear();
		visibility = 'visible';
		registry = null;
		vi.spyOn(window.document, 'visibilityState', 'get').mockImplementation(() => visibility);
		api.mockReset();
		api.mockImplementation(async (endpoint: string, params: any) => {
			switch (endpoint) {
				case 'i/registry/get':
					if (registry == null) throw Object.assign(new Error('No such key.'), { code: 'NO_SUCH_KEY' });
					return registry;
				case 'i/registry/set': registry = params.value; return undefined;
				case 'i/notifications': return [];
				case 'notes/timeline': return params.untilId == null ? [note(Date.now() - HOUR), note(Date.now() - 2 * HOUR, { text: 'hard', reactions: { '👍': 9 } })] : [];
				default: throw new Error(`unexpected: ${endpoint}`);
			}
		});
		vi.doMock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));
		c = await import('@/utility/mech-catchup.js');
	});

	afterEach(() => {
		vi.clearAllTimers();
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.doUnmock('@/utility/misskey-api.js');
		localStorage.clear();
	});

	test('初めての端末では、時刻を書くだけ', async () => {
		c.startCatchup(me);
		await settle();
		expect(api.mock.calls.map(x => x[0])).toEqual(['i/registry/set']);
		expect(record()).toEqual({ seen: NOW, saved: NOW });
		expect(c.summary.value).toBeNull();
	});

	test('48 時間たっていなければ、レジストリも読まない', async () => {
		setSeen(NOW - 48 * HOUR + 1);
		c.startCatchup(me);
		await settle();
		expect(calls('i/registry/get')).toHaveLength(0);
		expect(calls('notes/timeline')).toHaveLength(0);
		expect(c.summary.value).toBeNull();
	});

	test('48 時間たっていたら、読んでから書いて、まとめを出す', async () => {
		setSeen(NOW - 4 * DAY);
		c.startCatchup(me);
		await settle();
		expect(api.mock.calls.map(x => x[0]).slice(0, 2)).toEqual(['i/registry/get', 'i/registry/set']);
		expect(calls('i/registry/get')[0][1]).toEqual({ scope: ['client', 'mech'], key: 'lastSeen' });
		expect(calls('i/notifications').every(x => x[1].markAsRead === false)).toBe(true);
		expect(c.summary.value).toMatchObject({ days: 4, truncated: false, mentions: [], cappedAt: null });
		// ミュートした語のノートは、反応が多くても選ばない
		expect(c.summary.value!.notes.map(n => n.note.text)).toEqual(['hello']);
		expect(api.mock.calls.length).toBeLessThanOrEqual(10);
		// ほかのアカウントの記録は変えない
		expect(JSON.parse(localStorage.getItem('miux:mechLastSeen')!).other).toEqual({ seen: 1 });
	});

	test('ほかの端末で使っていたら出さない', async () => {
		setSeen(NOW - 4 * DAY);
		registry = NOW - HOUR;
		c.startCatchup(me);
		await settle();
		expect(calls('notes/timeline')).toHaveLength(0);
		expect(c.summary.value).toBeNull();
	});

	test('レジストリを読めなければ、何も書かず、次にやり直す', async () => {
		setSeen(NOW - 4 * DAY);
		const works = api.getMockImplementation()!;
		api.mockRejectedValue(new TypeError('Failed to fetch'));
		c.startCatchup(me);
		await settle();
		expect(record().seen).toBe(NOW - 4 * DAY);
		await setVisibility('hidden');
		expect(record().seen).toBe(NOW - 4 * DAY);
		api.mockImplementation(works);
		await setVisibility('visible');
		expect(c.summary.value?.days).toBe(4);
	});

	test('集めるのに失敗したら、出さない', async () => {
		setSeen(NOW - 4 * DAY);
		const works = api.getMockImplementation()!;
		api.mockImplementation(async (endpoint: string, params: unknown) => {
			if (endpoint === 'notes/timeline') throw new TypeError('Failed to fetch');
			return works(endpoint, params);
		});
		c.startCatchup(me);
		await settle();
		expect(c.summary.value).toBeNull();
	});

	test('何も無ければ出さず、開き直しても集め直さない', async () => {
		setSeen(NOW - 4 * DAY);
		const works = api.getMockImplementation()!;
		api.mockImplementation(async (endpoint: string, params: unknown) => endpoint === 'notes/timeline' ? [] : works(endpoint, params));
		c.startCatchup(me);
		await settle();
		expect(c.summary.value).toBeNull();
		expect(record().absence).toBeUndefined();
	});

	test('閉じるまでは、読み込み直しても出る。閉じたら、次に留守にするまで出ない', async () => {
		setSeen(NOW - 4 * DAY);
		c.startCatchup(me);
		await settle();
		vi.resetModules();
		let again = await import('@/utility/mech-catchup.js');
		again.startCatchup(me);
		await settle();
		expect(again.summary.value?.days).toBe(4);
		again.closeCatchup();
		expect(again.summary.value).toBeNull();
		vi.resetModules();
		again = await import('@/utility/mech-catchup.js');
		again.startCatchup(me);
		await settle();
		expect(again.summary.value).toBeNull();
	});

	test('開いたままのタブに数日ぶりに戻ったときも出る', async () => {
		setSeen(NOW - HOUR);
		c.startCatchup(me);
		await settle();
		await setVisibility('hidden');
		await vi.advanceTimersByTimeAsync(3 * DAY);
		expect(c.summary.value).toBeNull();
		await setVisibility('visible');
		expect(c.summary.value?.days).toBe(3);
	});

	test('開いたまま使っている間は、時刻が新しくなり、アカウントに書くのは 6 時間に 1 回', async () => {
		setSeen(NOW);
		c.startCatchup(me);
		await vi.advanceTimersByTimeAsync(DAY);
		expect(Date.now() - record().seen).toBeLessThanOrEqual(10 * 60 * 1000 + 1000);
		expect(calls('i/registry/set').length).toBeGreaterThanOrEqual(3);
		expect(calls('i/registry/set').length).toBeLessThanOrEqual(4);
		expect(c.summary.value).toBeNull();
	});

	test('切ったら、出さず、時刻も書かない', async () => {
		setSeen(NOW - 4 * DAY);
		c.setCatchupEnabled(false);
		expect(localStorage.getItem('miux:mechLastSeen')).toBeNull();
		c.startCatchup(me);
		await vi.advanceTimersByTimeAsync(DAY);
		await setVisibility('hidden');
		await setVisibility('visible');
		expect(api).not.toHaveBeenCalled();
		expect(localStorage.getItem('miux:mechLastSeen')).toBeNull();
	});

	test('壊れた記録は、初めての端末として扱う', async () => {
		for (const broken of ['{', 'null', '{"me":{"seen":"x"}}', '{"me":null}']) {
			localStorage.setItem('miux:mechLastSeen', broken);
			vi.resetModules();
			const m = await import('@/utility/mech-catchup.js');
			m.startCatchup(me);
			await settle();
			expect(record().seen).toBe(Date.now() - 10);
			expect(m.summary.value).toBeNull();
		}
	});
});

describe('カード', () => {
	afterEach(() => {
		cleanup();
		localStorage.clear();
	});

	async function mount(over: Partial<Catchup.CatchupSummary> = {}) {
		const { default: XCatchup } = await import('@/components/MkMechCatchup.vue');
		const summary: Catchup.CatchupSummary = {
			days: 4,
			truncated: false,
			mentions: [{ type: 'reply', note: note(NOW - HOUR, { text: '<img src=x> reply' }) }],
			notes: [{ note: note(NOW - 2 * HOUR, { cw: 'spoiler', text: 'the culprit' }), reactions: 12 }],
			cappedAt: null,
			...over,
		};
		return render(XCatchup, { props: { summary }, global: { directives, components, stubs: { MkAvatar: true } } });
	}

	test('日数・返信・反応の多かったノートを出す。CW の中身は出さず、本文は文字のまま', async () => {
		const { i18n } = await import('@/i18n.js');
		const { container } = await mount();
		const text = container.textContent!;
		expect(text).toContain(i18n.tsx._mech._catchup.title({ n: '4' }));
		expect(text).toContain('<img src=x> reply');
		expect(container.querySelector('img[src=x]')).toBeNull();
		expect(text).toContain('spoiler');
		expect(text).not.toContain('the culprit');
		expect([...container.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual([
			`/notes/${id(NOW - HOUR)}`, '/my/notifications', `/notes/${id(NOW - 2 * HOUR)}`,
		]);
		expect(text).not.toContain(i18n.ts._mech._catchup.lastDays);
	});

	test('切り詰めたときと、上限で止めたときは、その旨を出す', async () => {
		const { i18n } = await import('@/i18n.js');
		const { container } = await mount({ days: 12, truncated: true, cappedAt: 500 });
		expect(container.textContent).toContain(i18n.ts._mech._catchup.lastDays);
		expect(container.textContent).toContain(i18n.tsx._mech._catchup.capped({ n: '500' }));
	});

	test('下へ読み進めているときは、上に戻るまで出さない', async () => {
		const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(800);
		const { container } = await mount();
		expect(container.querySelector('section')).toBeNull();
		scrollY.mockReturnValue(0);
		window.dispatchEvent(new Event('scroll'));
		await vi.waitFor(() => expect(container.querySelector('section')).not.toBeNull());
		vi.restoreAllMocks();
	});

	test('今後表示しないを押すと、設定が切れる', async () => {
		const { i18n } = await import('@/i18n.js');
		const { container } = await mount();
		const never = [...container.querySelectorAll('button')].find(b => b.textContent === i18n.ts.neverShow)!;
		await fireEvent.click(never);
		expect(localStorage.getItem('miux:mechCatchup')).toBe('off');
	});
});
