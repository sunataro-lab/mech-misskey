/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 年末のふりかえり（/mech-recap）。フォロワーと指名のノートがどこにも出ないこと、読み込みの上限と続きから、投稿の文

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import locales from 'i18n';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import {
	RECAP_MAX_NOTES, RecapCollector, isHiddenByTime, isLinkable, isRecapSeason, mechMfmNames, recapRange, recapYear,
} from '@/utility/mech-recap.js';
import type { RecapPageParams } from '@/utility/mech-recap.js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';
import { i18n } from '@/i18n.js';

const { apiMock, postMock, account } = vi.hoisted(() => ({
	apiMock: vi.fn(),
	postMock: vi.fn(),
	account: { id: 'me', username: 'me', token: 't', policies: {}, makeNotesHiddenBefore: null as number | null },
}));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: (endpoint: string, ...rest: unknown[]) => {
	// ほかの部品が起動のときに呼ぶものは、空で返す
	return endpoint === 'users/notes' ? apiMock(endpoint, ...rest) : Promise.resolve([]);
} }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), post: postMock }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), $i: account, ensureSignin: () => account }));

type Note = Misskey.entities.Note;

const NOW = new Date(2026, 11, 30, 12).getTime();

function note(n: number, over: Partial<Note> = {}): Note {
	return {
		id: `n${n.toString().padStart(6, '0')}`,
		createdAt: new Date(2026, 5, 1, 0, 0, n).toISOString(),
		text: `note ${n}`,
		cw: null,
		userId: 'me',
		user: account,
		visibility: 'public',
		localOnly: false,
		reactionCount: 0,
		renoteCount: 0,
		repliesCount: 0,
		fileIds: [],
		files: [],
		...over,
	} as unknown as Note;
}

/** users/notes の代わり。新しい順に、untilId より古いものを返す */
function server(notes: Note[]) {
	const sorted = [...notes].sort((a, b) => a.id < b.id ? 1 : -1);
	const calls: RecapPageParams[] = [];
	return {
		calls,
		fetchPage: async (params: RecapPageParams) => {
			calls.push(params);
			return sorted.filter(x => params.untilId == null || x.id < params.untilId).slice(0, params.limit);
		},
	};
}

async function collect(notes: Note[], opts: { hiddenBefore?: number | null; max?: number } = {}) {
	const s = server(notes);
	const c = new RecapCollector(2026, opts.hiddenBefore, NOW, opts.max);
	const status = await c.run({ fetchPage: s.fetchPage, signal: new AbortController().signal });
	return { status, calls: s.calls, loaded: c.loaded, result: c.result() };
}

describe('年の範囲', () => {
	test('1 月は前の年、ほかの月は今年', () => {
		expect(recapYear(undefined, new Date(2026, 11, 31, 23, 59))).toBe(2026);
		expect(recapYear(undefined, new Date(2027, 0, 1))).toBe(2026);
		expect(recapYear(undefined, new Date(2027, 0, 31, 23, 59))).toBe(2026);
		expect(recapYear(undefined, new Date(2027, 1, 1))).toBe(2027);
	});

	test('?year= のおかしな値と未来の年は使わない', () => {
		const now = new Date(2026, 11, 30);
		expect(recapYear('2025', now)).toBe(2025);
		for (const bad of ['', 'abc', '2027', '0000', '1999', '2026.5', '-2025', '20260', '2e3', ' 2025']) expect(recapYear(bad, now), bad).toBe(2026);
	});

	test('カードを出すのは 12 月と 1 月だけ', () => {
		expect(Array.from({ length: 12 }, (_, m) => isRecapSeason(new Date(2026, m, 15)))).toEqual([true, ...Array(10).fill(false), true]);
	});

	test('年の境目は端末の時刻で、始まりを含み終わりを含まない', async () => {
		const { since, until } = recapRange(2026);
		const at = (n: number, t: number) => note(n, { createdAt: new Date(t).toISOString() });
		const { result, calls } = await collect([at(1, since - 1), at(2, since), at(3, until - 1), at(4, until)]);
		expect(result.count).toBe(2);
		expect(calls[0]).toEqual({ limit: 100, sinceDate: since - 1, untilDate: until });
	});
});

describe('数えるノート', () => {
	const secret = { text: '$[gear m=2 z=20]', reactionCount: 99 } as const;

	test('フォロワーと指名は、数・MFM・上位・リンクのどれにも出ない', async () => {
		const { result } = await collect([
			note(1, { ...secret, visibility: 'followers' }),
			note(2, { ...secret, visibility: 'specified' }),
			note(3, { reactionCount: 1 }),
			note(4, { visibility: 'home' }),
		]);
		expect(result.count).toBe(2);
		expect(result.mfm).toEqual([]);
		expect(result.topNotes.map(n => n.id)).toEqual(['n000003']);
		expect(result.linkNote?.id).toBe('n000003');
	});

	test('単なるリノートは数えず、引用は数える', async () => {
		const { result } = await collect([
			note(1, { renoteId: 'x', text: null }),
			note(2, { renoteId: 'x', text: 'quote' }),
		]);
		expect(result.count).toBe(1);
	});

	test('反応の多い順。同じならリノートの多いほう、それも同じなら新しいほう。0 は出さない', async () => {
		const { result } = await collect([
			note(1, { reactionCount: 5 }), note(2, { reactionCount: 5 }), note(3, { reactionCount: 5, renoteCount: 1 }),
			note(4, { reactionCount: 1 }), note(5),
		]);
		expect(result.topNotes.map(n => n.id)).toEqual(['n000003', 'n000002', 'n000001']);
		expect((await collect([note(1)])).result.topNotes).toEqual([]);
	});

	test('リンクは、いちばん反応の多いリンクしてよいノート', async () => {
		const channel = (isSensitive: boolean) => ({ id: 'c', isSensitive }) as Note['channel'];
		const { result } = await collect([
			note(1, { reactionCount: 9, visibility: 'home' }),
			note(2, { reactionCount: 8, localOnly: true }),
			note(3, { reactionCount: 7, channelId: 'c', channel: channel(true) }),
			note(4, { reactionCount: 6, channelId: 'c', channel: channel(false) }),
		]);
		expect(result.topNotes[0].id).toBe('n000001');
		expect(result.linkNote?.id).toBe('n000004');
		// チャンネルの中身が分からないときはリンクしない
		expect(isLinkable(note(1, { channelId: 'c' }), null, NOW)).toBe(false);
	});

	test('「過去のノートを非公開にする」設定の対象にはリンクしない', async () => {
		const created = Date.parse(note(1).createdAt);
		expect(isHiddenByTime(null, created, NOW)).toBe(false);
		expect(isHiddenByTime(created / 1000, created, NOW)).toBe(true);
		expect(isHiddenByTime(created / 1000 - 1, created, NOW)).toBe(false);
		expect(isHiddenByTime(-(NOW - created) / 1000, created, NOW)).toBe(true);
		expect(isHiddenByTime(-(NOW - created) / 1000 - 1, created, NOW)).toBe(false);
		const { result } = await collect([note(1, { reactionCount: 3 })], { hiddenBefore: NOW / 1000 });
		expect(result.count).toBe(1);
		expect(result.linkNote).toBeNull();
	});
});

describe('MFM の数え方', () => {
	const names = (text: string | null, cw: string | null = null) => [...mechMfmNames({ text, cw })].sort();

	test('1 つのノートで何度使っても 1 回。入れ子と CW も見る', () => {
		expect(names('$[gear m=2 z=20] $[gear m=3 z=10]')).toEqual(['gear']);
		expect(names('**$[x2 $[gear m=2 z=20]]**')).toEqual(['gear']);
		expect(names('a', '$[unit 1 m]')).toEqual(['unit']);
	});

	test('コードの中・本家の MFM・無い名前は数えない', () => {
		expect(names('`$[gear m=2 z=20]`')).toEqual([]);
		expect(names('```\n$[gear m=2 z=20]\n```')).toEqual([]);
		expect(names('<plain>$[gear m=2 z=20]</plain>')).toEqual([]);
		expect(names('$[spin a] $[nosuch a]')).toEqual([]);
		expect(names(null)).toEqual([]);
	});

	test('目録のサンプルは、どれもその名前で数えられる', () => {
		for (const e of MFM_CATALOG) expect(names(e.example), e.name).toContain(e.name);
	});
});

describe('読み込み', () => {
	const many = (n: number) => Array.from({ length: n }, (_, i) => note(i + 1));

	test('0 件と 100 件ちょうど。空のページが返るまで 1 つずつ読む', async () => {
		expect(await collect([])).toMatchObject({ status: 'done', loaded: 0, result: { count: 0, oldest: null } });
		const { status, result, calls } = await collect(many(100));
		expect(status).toBe('done');
		expect(result.count).toBe(100);
		expect(calls.length).toBe(2);
		expect(calls[1]).toEqual({ limit: 100, sinceDate: recapRange(2026).since - 1, untilId: 'n000001' });
	});

	test('上限ちょうどなら done、1 件でも多ければ capped。新しいほうを数える', async () => {
		expect(await collect(many(250), { max: 250 })).toMatchObject({ status: 'done', loaded: 250 });
		const over = await collect(many(251), { max: 250 });
		expect(over).toMatchObject({ status: 'capped', loaded: 250, result: { count: 250 } });
		expect(over.result.oldest).toBe(Date.parse(note(2).createdAt));
		expect(over.calls.map(c => c.limit)).toEqual([100, 100, 50, 1]);
		expect(RECAP_MAX_NOTES).toBe(5000);
	});

	test('途中で失敗しても、続きから読んで二重に数えない', async () => {
		const s = server(many(250));
		const c = new RecapCollector(2026, null, NOW);
		let calls = 0;
		const signal = new AbortController().signal;
		await expect(c.run({ signal, fetchPage: async p => {
			if (++calls === 2) throw new Error('offline');
			return s.fetchPage(p);
		} })).rejects.toThrow('offline');
		expect(c.loaded).toBe(100);
		expect(await c.run({ signal, fetchPage: s.fetchPage })).toBe('done');
		expect(c.result().count).toBe(250);
	});

	test('中止したら、待っていたページは数えない', async () => {
		const s = server(many(250));
		const c = new RecapCollector(2026, null, NOW);
		const controller = new AbortController();
		const status = await c.run({ signal: controller.signal, fetchPage: async p => {
			const page = await s.fetchPage(p);
			if (s.calls.length === 2) controller.abort();
			return page;
		} });
		expect(status).toBe('aborted');
		expect(c.loaded).toBe(100);
		expect(await c.run({ signal: new AbortController().signal, fetchPage: s.fetchPage })).toBe('done');
		expect(c.result().count).toBe(250);
	});

	test('同じページが返り続けても終わる', async () => {
		const c = new RecapCollector(2026, null, NOW);
		await expect(c.run({ signal: new AbortController().signal, fetchPage: async () => [note(1)] })).rejects.toThrow();
		expect(c.result().count).toBe(1);
	});
});

describe('ページ', () => {
	const t = i18n.ts._mech._recap;

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: NOW });
		vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
		vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
		vi.unstubAllGlobals();
		apiMock.mockReset();
		postMock.mockReset();
	});

	async function open(props: { year?: string } = {}) {
		const { default: XRecap } = await import('@/pages/mech-recap.vue');
		return render(XRecap, { props, global: { directives, components } });
	}

	const button = (r: { container: Element }, label: string) => {
		const found = [...r.container.querySelectorAll('button')].find(b => b.textContent?.includes(label));
		expect(found, label).toBeDefined();
		return found!;
	};

	function serve(notes: Note[]) {
		const s = server(notes);
		apiMock.mockImplementation((_endpoint: string, params: RecapPageParams) => s.fetchPage(params));
	}

	test('開いただけでは読み込まない。押すと、返信とチャンネルを含めて自分のノートを読む', async () => {
		serve([note(1)]);
		const r = await open();
		expect(apiMock).not.toHaveBeenCalled();
		await fireEvent.click(button(r, t.start));
		await vi.waitFor(() => expect(r.container.textContent).toContain(t.notes));
		expect(apiMock.mock.calls[0][1]).toMatchObject({ userId: 'me', withReplies: true, withChannelNotes: true, withRenotes: false, limit: 100 });
	});

	test('投稿の文: MFM は名前で書き、フォロワーのノートと本文は出ない', async () => {
		serve([
			note(1, { text: 'himitsu $[bode 1/(s+1)]', visibility: 'followers', reactionCount: 50 }),
			note(2, { text: 'honbun $[gear m=2 z=20]', reactionCount: 3 }),
			note(3, { text: '$[gear m=2 z=20] $[unit 1 m]' }),
		]);
		const r = await open();
		await fireEvent.click(button(r, t.start));
		await vi.waitFor(() => button(r, i18n.ts._mech._lab.builderNote));
		expect(r.container.textContent).not.toContain('himitsu');
		await fireEvent.click(button(r, i18n.ts._mech._lab.builderNote));
		expect(postMock).toHaveBeenCalledTimes(1);
		const text = postMock.mock.calls[0][0].initialText as string;
		expect(text.split('\n')).toEqual([
			expect.stringMatching(/^2026 in Review \(as of .+\)$/),
			'Notes posted: 2',
			`Most used MFM: ${i18n.ts._mech._lab.mfm.gear} (2), ${i18n.ts._mech._lab.mfm.unit} (1)`,
			expect.stringMatching(/^Note with the most reactions: https?:\/\/.+\/notes\/n000002$/),
			'#MechRecap',
		]);
		expect(text).not.toContain('honbun');
		expect([...mechMfmNames({ text, cw: null })]).toEqual([]);
	});

	test('失敗したら知らせ、続きから集計できる', async () => {
		apiMock.mockRejectedValueOnce(new Error('offline'));
		const r = await open();
		await fireEvent.click(button(r, t.start));
		await vi.waitFor(() => expect(r.container.querySelector('[role="alert"]')?.textContent).toBe(t.failed));
		serve([note(1)]);
		await fireEvent.click(button(r, t.start));
		await vi.waitFor(() => expect(r.container.textContent).toContain(t.notes));
		expect(r.container.querySelector('[role="alert"]')).toBeNull();
	});

	test('中止すると止まり、知らせは出ない。ページを離れても止まる', async () => {
		const signals: AbortSignal[] = [];
		apiMock.mockImplementation((_e: string, _p: unknown, _t: unknown, signal: AbortSignal) => new Promise((_resolve, reject) => {
			signals.push(signal);
			signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
		}));
		const r = await open();
		await fireEvent.click(button(r, t.start));
		await fireEvent.click(button(r, i18n.ts.abort));
		expect(signals[0].aborted).toBe(true);
		await fireEvent.click(button(r, t.start));
		expect(r.container.querySelector('[role="alert"]')).toBeNull();
		r.unmount();
		expect(signals[1].aborted).toBe(true);
	});

	test('年を変えると結果を消す。終わった年には「時点」を付けない', async () => {
		serve([note(1, { createdAt: new Date(2025, 3, 1).toISOString() })]);
		const r = await open({ year: '2025' });
		await fireEvent.click(button(r, t.start));
		await vi.waitFor(() => expect(r.container.textContent).toContain(t.notes));
		expect(r.container.textContent).not.toContain('as of');
		await r.rerender({ year: '2026' });
		expect(r.container.textContent).toContain('2026 in Review');
		button(r, t.start);
	});

	test('Mech Lab.: ふりかえりのカードは 12 月と 1 月だけ、MECH LANDER はいつも出る', async () => {
		const { default: XLab } = await import('@/pages/mech-lab.vue');
		for (const [date, shown] of [[new Date(2026, 11, 1), 1], [new Date(2027, 0, 31), 1], [new Date(2027, 1, 1), 0]] as const) {
			vi.setSystemTime(date);
			const r = render(XLab, { global: { directives, components } });
			expect(r.container.querySelectorAll('a[href="/mech-recap"]').length).toBe(shown);
			expect(r.container.querySelectorAll('a[href="/mech-lander"]').length).toBe(1);
			cleanup();
		}
	});
});

describe('文言', () => {
	const at = (lang: 'ja-JP' | 'en-US') => locales[lang] as unknown as typeof i18n.ts;

	test('ja と en で項目と引数がそろう', () => {
		const args = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
		const ja = at('ja-JP')._mech._recap as unknown as Record<string, string>;
		const en = at('en-US')._mech._recap as unknown as Record<string, string>;
		expect(Object.keys(en).sort()).toEqual(Object.keys(ja).sort());
		for (const k of Object.keys(ja)) expect(args(en[k]), k).toEqual(args(ja[k]));
	});

	test('MFM の名前は、投稿の文に入れてもただの文字のまま', () => {
		for (const lang of ['ja-JP', 'en-US'] as const) {
			const names = at(lang)._mech._lab.mfm as unknown as Record<string, string>;
			for (const e of MFM_CATALOG) {
				expect(names[e.name], e.name).toBeTruthy();
				expect(mfm.parse(names[e.name]).map(n => n.type), names[e.name]).toEqual(['text']);
			}
		}
	});
});
