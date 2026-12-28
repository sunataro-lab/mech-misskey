/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// もくもく部屋の画面: 入る前に名前を出さないこと、入ったあとの一覧、投稿の文、ページを離れても続くこと

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import MechMokumoku from '@/pages/mech-mokumoku.vue';
import { joined, leaveRoom } from '@/utility/mech-mokumoku.js';
import 'intersection-observer';

const { api, post, toast, alert } = vi.hoisted(() => ({ api: vi.fn(), post: vi.fn(), toast: vi.fn(), alert: vi.fn() }));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: api }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), post, toast, alert }));
vi.mock('@/utility/sound.js', async importOriginal => ({ ...await importOriginal<object>(), playMisskeySfxFile: async () => true }));

const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 28, 3, 0, 0);
const iso = (t: number) => new Date(t).toISOString();
const user = (id: string) => ({ id, username: id, host: null, name: `<b>${id}</b>`, avatarUrl: '/a.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'online', isCat: false, isBot: false });
const TAGS = { paper: 2, design: 0, analysis: 0, experiment: 1, programming: 0, drafting: 0, study: 0, other: 0 };

function mount() {
	return render(MechMokumoku, { global: { directives, components, stubs: { PageWithHeader: { template: '<div><slot/></div>' }, MkAvatar: true } } });
}

const button = (c: Element, text: string) => [...c.querySelectorAll('button')].find(b => b.textContent?.includes(text))!;

beforeEach(() => {
	vi.useFakeTimers({ now: T0 });
	api.mockImplementation(async (endpoint: string, params: any) => {
		if (endpoint === 'mech/mokumoku/show') return { usersCount: 3, tags: TAGS };
		if (endpoint === 'mech/mokumoku/leave') return undefined;
		return {
			joined: true,
			serverTime: iso(Date.now()),
			members: [
				{ user: user('me'), tag: params.tag, startedAt: iso(T0), timer: params.timer, phase: params.timer === 'none' ? null : 'work', phaseEndsAt: params.timer === 'none' ? null : iso(T0 + 25 * MIN) },
				{ user: user('bob'), tag: 'experiment', startedAt: iso(T0 - 12 * MIN), timer: 'none', phase: null, phaseEndsAt: null },
				{ user: user('carol'), tag: 'paper', startedAt: iso(T0 - 26 * MIN), timer: '25-5', phase: 'break', phaseEndsAt: iso(T0 + 4 * MIN) },
			],
		};
	});
});

afterEach(async () => {
	cleanup();
	await leaveRoom();
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.clearAllMocks();
});

describe('もくもく部屋の画面', () => {
	test('入る前は、人数とカテゴリの内訳と説明だけを出す', async () => {
		const { container } = mount();
		await vi.advanceTimersByTimeAsync(10);
		expect(api.mock.calls.map(c => c[0])).toEqual(['mech/mokumoku/show']);
		const text = container.textContent!;
		expect(text).toContain(i18n.tsx._mech._mokumoku.usersCount({ n: '3' }));
		expect(text).toContain(i18n.ts._mech._mokumoku.noteVisible);
		expect(text).toContain(i18n.ts._mech._mokumoku.noteRecord);
		expect(text).toContain(i18n.ts._mech._mokumoku.notePhone);
		expect(text).not.toContain('bob');
	});

	test('入ると、残りの時間と、いる人のカテゴリと様子が出る。名前は文字のまま', async () => {
		const { container } = mount();
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku._tag.study));
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.enter));
		await vi.advanceTimersByTimeAsync(10);
		expect(container.querySelector('[role=timer]')?.textContent).toBe('25:00');
		const rows = [...container.querySelectorAll('li')].map(li => li.textContent!);
		expect(rows[0]).toContain(i18n.ts._mech._mokumoku._tag.study);
		expect(rows[0]).toContain(i18n.tsx._mech._mokumoku.workRemaining({ n: '25' }));
		expect(rows[1]).toContain('<b>bob</b>');
		expect(rows[1]).toContain(i18n.tsx._mech._mokumoku.workingFor({ n: '12' }));
		expect(rows[2]).toContain(i18n.tsx._mech._mokumoku.breakRemaining({ n: '4' }));
		expect(container.querySelector('b')).toBeNull();

		await vi.advanceTimersByTimeAsync(61 * 1000);
		expect(container.querySelector('[role=timer]')?.textContent).toMatch(/^23:5\d$/);
		// 残りの時間は読み上げの入れ物に入れない
		expect(container.querySelector('[aria-live=polite]')?.textContent).toBe('');
	});

	test('ここまでをノートにする。公開範囲は渡さない', async () => {
		const { container } = mount();
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.enter));
		await vi.advanceTimersByTimeAsync(10);
		expect(button(container, i18n.ts._mech._mokumoku.share).disabled).toBe(true);
		await vi.advanceTimersByTimeAsync(20 * MIN);
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.share));
		const text = i18n.tsx._mech._mokumoku.worked({ tag: i18n.ts._mech._mokumoku._tag.paper, n: '20' });
		expect(post).toHaveBeenCalledWith({ initialText: `${text}\n#MechMokumoku`, instant: true });
	});

	test('ページを離れても部屋に残り、戻るとそのまま出る', async () => {
		const first = mount();
		await fireEvent.click(button(first.container, i18n.ts._mech._mokumoku.enter));
		await vi.advanceTimersByTimeAsync(10);
		first.unmount();
		api.mockClear();
		await vi.advanceTimersByTimeAsync(3 * MIN);
		expect(joined.value).toBe(true);
		expect(api.mock.calls.map(c => c[0])).toEqual(Array(3).fill('mech/mokumoku/ping'));
		const second = mount();
		expect(second.container.querySelector('[role=timer]')?.textContent).toMatch(/^2[12]:/);
	});

	test('出ると、入る前の画面に戻って、今回の作業が残る', async () => {
		const { container } = mount();
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.enter));
		await vi.advanceTimersByTimeAsync(5 * MIN);
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.leave));
		await vi.advanceTimersByTimeAsync(10);
		expect(api.mock.calls.some(c => c[0] === 'mech/mokumoku/leave')).toBe(true);
		expect(container.textContent).toContain(i18n.ts._mech._mokumoku.lastWork);
		expect(container.textContent).not.toContain('bob');
	});

	test('出るとき、人数は、サーバーに伝えたあとに 1 回だけ読む', async () => {
		const { container } = mount();
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.enter));
		await vi.advanceTimersByTimeAsync(20 * 1000);
		api.mockClear();
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.leave));
		await vi.advanceTimersByTimeAsync(10);
		expect(api.mock.calls.map(c => c[0])).toEqual(['mech/mokumoku/leave', 'mech/mokumoku/show']);
	});

	test('自分で押さずに外れたときも、人数を 1 回読む', async () => {
		const { container } = mount();
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.enter));
		await vi.advanceTimersByTimeAsync(50 * 1000);
		api.mockClear();
		api.mockResolvedValueOnce({ joined: false, serverTime: iso(Date.now()), members: [] });
		await vi.advanceTimersByTimeAsync(9 * 1000 + 990);
		expect(api).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(20);
		expect(joined.value).toBe(false);
		expect(api.mock.calls.filter(c => c[0] === 'mech/mokumoku/show')).toHaveLength(1);
	});

	test('8 時間眠っていたら、経過時間・自分の行・投稿の文に入れない', async () => {
		const { container } = mount();
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.timerNone));
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.enter));
		await vi.advanceTimersByTimeAsync(10 * MIN);
		vi.setSystemTime(T0 + 490 * MIN);
		// 呼び直すより先に、時計が動く
		await vi.advanceTimersByTimeAsync(600);
		expect(container.querySelector('[role=timer]')?.textContent).toMatch(/^10:0\d$/);
		expect(container.querySelector('li')?.textContent).toContain(i18n.tsx._mech._mokumoku.workingFor({ n: '10' }));
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.share));
		expect(post.mock.calls[0][0].initialText).toContain(i18n.tsx._mech._mokumoku.worked({ tag: i18n.ts._mech._mokumoku._tag.paper, n: '10' }));
	});

	test('入れなかったら、わけを出して、入る前の画面のまま', async () => {
		const { container } = mount();
		await vi.advanceTimersByTimeAsync(10);
		api.mockRejectedValueOnce({ code: 'ROOM_IS_FULL' });
		await fireEvent.click(button(container, i18n.ts._mech._mokumoku.enter));
		await vi.advanceTimersByTimeAsync(10);
		expect(alert).toHaveBeenCalledWith({ type: 'error', text: i18n.ts._mech._mokumoku.endFull });
		expect(joined.value).toBe(false);
	});
});
