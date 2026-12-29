/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// もくもく部屋: タイマーの計算と、呼び出しの続け方

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { advanceTimer, isSameTimer, loggedTime, remainingOf, startTimer, withoutSpan, workedMinutes, workedTime } from '@/utility/mech-mokumoku.js';
import type * as Mokumoku from '@/utility/mech-mokumoku.js';

const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 28, 3, 0, 0);

describe('タイマーの段', () => {
	const at = (timer: Mokumoku.MokumokuTimer, min: number) => {
		const s = advanceTimer(startTimer(timer, T0), T0 + min * MIN);
		return [s.phase, s.phaseEndsAt == null ? null : (s.phaseEndsAt - T0) / MIN];
	};

	test('25 分と 5 分', () => {
		expect(at('25-5', 0)).toEqual(['work', 25]);
		expect(at('25-5', 24.99)).toEqual(['work', 25]);
		expect(at('25-5', 25)).toEqual(['break', 30]);
		expect(at('25-5', 30)).toEqual(['work', 55]);
	});

	test('隠れていて何段も過ぎても、いまの段になる', () => {
		// 30 分で 1 周。1,000 周と 27 分は、休憩の途中
		expect(at('25-5', 30_000 + 27)).toEqual(['break', 30_030]);
		// 60 分で 1 周。10 周と 55 分
		expect(at('50-10', 655)).toEqual(['break', 660]);
		expect(at('50-10', 660)).toEqual(['work', 710]);
	});

	test('1 分ずつ進めても、一度に進めても同じ', () => {
		let s = startTimer('25-5', T0);
		for (let i = 1; i <= 500; i++) {
			s = advanceTimer(s, T0 + i * MIN);
			expect(s).toEqual(advanceTimer(startTimer('25-5', T0), T0 + i * MIN));
		}
	});

	test('測るだけのときは、段も残りも無い', () => {
		expect(at('none', 100)).toEqual([null, null]);
		expect(remainingOf(startTimer('none', T0), T0 + MIN)).toBe(0);
	});

	test('残り', () => {
		expect(remainingOf(startTimer('25-5', T0), T0 + 10 * MIN)).toBe(15 * MIN);
		expect(remainingOf(startTimer('25-5', T0), T0 + 26 * MIN)).toBe(4 * MIN);
	});
});

describe('同じタイマーか', () => {
	test('数秒のずれと、段の変わり目の行き違いは同じとみなす', () => {
		const a = startTimer('25-5', T0);
		expect(isSameTimer(a, startTimer('25-5', T0 + 3000))).toBe(true);
		expect(isSameTimer(a, startTimer('25-5', T0 + 6000))).toBe(false);
		// 片方だけ休憩に入っている
		expect(isSameTimer(advanceTimer(a, T0 + 25 * MIN), startTimer('25-5', T0 + 1000))).toBe(true);
		// ちょうど 1 周ずれているもの
		expect(isSameTimer(a, startTimer('25-5', T0 + 30 * MIN))).toBe(true);
		expect(isSameTimer(a, startTimer('50-10', T0))).toBe(false);
		expect(isSameTimer(startTimer('none', T0), startTimer('none', T0 + MIN))).toBe(true);
	});
});

describe('作業した時間', () => {
	test('休憩は数えない', () => {
		const s = startTimer('25-5', T0);
		expect(workedTime(s, T0, T0 + 25 * MIN)).toBe(25 * MIN);
		expect(workedTime(s, T0, T0 + 29 * MIN)).toBe(25 * MIN);
		// 25 + 25 + 10
		expect(workedTime(s, T0, T0 + 70 * MIN)).toBe(60 * MIN);
		expect(workedTime(startTimer('none', T0), T0, T0 + 70 * MIN)).toBe(70 * MIN);
		expect(workedTime(s, T0, T0)).toBe(0);
	});

	test('カテゴリごとに足し、1 分に満たないものは出さない', () => {
		const none = startTimer('none', T0);
		expect(workedMinutes([
			{ tag: 'paper', timer: none, from: T0, to: T0 + 40 * MIN },
			{ tag: 'design', timer: none, from: T0 + 40 * MIN, to: T0 + 40.9 * MIN },
			{ tag: 'paper', timer: none, from: T0 + 41 * MIN, to: null },
		], T0 + 76 * MIN)).toEqual([{ tag: 'paper', minutes: 75 }]);
	});
});

describe('記録から除く', () => {
	const none = startTimer('none', T0);
	const seg = (from: number, to: number | null, tag: Mokumoku.MokumokuTag = 'paper') => ({ tag, timer: none, from: T0 + from * MIN, to: to == null ? null : T0 + to * MIN });
	const cut = (log: Mokumoku.WorkSegment[]) => withoutSpan(log, T0 + 10 * MIN, T0 + 100 * MIN);

	test('続いている記録は 2 つに分け、続いたまま残す', () => {
		expect(cut([seg(0, null)])).toEqual([seg(0, 10), seg(100, null)]);
		expect(loggedTime(cut([seg(0, null)]), T0 + 105 * MIN)).toBe(15 * MIN);
	});

	test('外の記録は変えず、かかる分だけを削る', () => {
		expect(cut([seg(0, 5), seg(5, 10)])).toEqual([seg(0, 5), seg(5, 10)]);
		expect(cut([seg(0, 20), seg(20, 90, 'design'), seg(90, 110)])).toEqual([seg(0, 10), seg(100, 110)]);
		expect(cut([seg(20, null, 'design')])).toEqual([seg(100, null, 'design')]);
	});

	test('休憩の間に眠っても、除いたあとの段はそのままの時刻で進む', () => {
		// 25 分までの作業のうち、10 分から先を除く。100 分は 4 周目の 10 分なので、100 分から 115 分が作業
		const log = cut([{ tag: 'paper', timer: startTimer('25-5', T0), from: T0, to: null }]);
		expect(workedMinutes(log, T0 + 118 * MIN)).toEqual([{ tag: 'paper', minutes: 25 }]);
	});
});

describe('呼び出し', () => {
	const api = vi.fn();
	const toast = vi.fn();
	const sound = vi.fn(async () => true);
	let m: typeof Mokumoku;
	/** サーバーの側にある自分の記録。null は部屋にいない */
	let server: { tag: string; timer: string; phase: string | null; phaseEndsAt: number | null; startedAt: number } | null;
	/** サーバーの時計の進み */
	let skew = 0;

	const pings = () => api.mock.calls.filter(c => c[0] === 'mech/mokumoku/ping').map(c => c[1]);

	beforeEach(async () => {
		vi.useFakeTimers({ now: T0 });
		vi.resetModules();
		api.mockReset();
		toast.mockReset();
		sound.mockClear();
		server = null;
		skew = 0;
		api.mockImplementation(async (endpoint: string, params: any) => {
			const now = Date.now() + skew;
			if (endpoint === 'mech/mokumoku/leave') {
				server = null;
				return;
			}
			if (!params.keep) {
				server = {
					tag: params.tag,
					timer: params.timer,
					phase: params.phase ?? null,
					phaseEndsAt: params.phase == null ? null : now + params.remaining * 1000,
					startedAt: server?.startedAt ?? now,
				};
			}
			if (server == null) return { joined: false, serverTime: new Date(now).toISOString(), members: [] };
			const timer = m.advanceTimer(server as never, now);
			return {
				joined: true,
				serverTime: new Date(now).toISOString(),
				members: [{
					user: { id: 'me' },
					tag: server.tag,
					startedAt: new Date(server.startedAt).toISOString(),
					timer: server.timer,
					phase: timer.phase,
					phaseEndsAt: timer.phaseEndsAt == null ? null : new Date(timer.phaseEndsAt).toISOString(),
				}],
			};
		});
		vi.doMock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));
		vi.doMock('@/os.js', () => ({ toast }));
		vi.doMock('@/utility/sound.js', () => ({ playMisskeySfxFile: sound }));
		m = await import('@/utility/mech-mokumoku.js');
	});

	afterEach(() => {
		vi.clearAllTimers();
		vi.useRealTimers();
		vi.doUnmock('@/utility/misskey-api.js');
		vi.doUnmock('@/os.js');
		vi.doUnmock('@/utility/sound.js');
	});

	test('入るまでは何も呼ばない', async () => {
		await vi.advanceTimersByTimeAsync(10 * MIN);
		expect(api).not.toHaveBeenCalled();
		expect(m.joined.value).toBe(false);
	});

	test('入ったら 1 分に 1 回、続けるだけの呼び出しをする', async () => {
		expect(await m.enterRoom('paper', '25-5')).toBeNull();
		expect(pings()).toEqual([{ tag: 'paper', timer: '25-5', phase: 'work', remaining: 1500, keep: false }]);
		expect(m.members.value).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(5 * MIN);
		expect(pings()).toHaveLength(6);
		expect(pings().slice(1).every(p => p.keep)).toBe(true);
	});

	test('段が変わったときだけ、音と通知と読み上げを 1 回出す', async () => {
		await m.enterRoom('paper', '25-5');
		await vi.advanceTimersByTimeAsync(24.9 * MIN);
		expect(sound).not.toHaveBeenCalled();
		expect(m.announcement.value).toBe('');
		await vi.advanceTimersByTimeAsync(0.2 * MIN);
		expect(m.myTimer.value?.phase).toBe('break');
		expect(sound).toHaveBeenCalledTimes(1);
		expect(toast).toHaveBeenCalledTimes(1);
		const text = m.announcement.value;
		expect(text).not.toBe('');
		await vi.advanceTimersByTimeAsync(5 * MIN);
		expect(m.myTimer.value?.phase).toBe('work');
		expect(sound).toHaveBeenCalledTimes(2);
		expect(m.announcement.value).not.toBe(text);
	});

	test('サーバーの時計が進んでいても、残りと段の変わり目はずれない', async () => {
		skew = 90 * MIN;
		await m.enterRoom('paper', '25-5');
		await vi.advanceTimersByTimeAsync(3 * MIN);
		expect(m.remainingOf(m.members.value[0].timer, Date.now())).toBeCloseTo(22 * MIN, -4);
		expect(m.remainingOf(m.myTimer.value!, Date.now())).toBe(22 * MIN);
		expect(m.workLog.value).toHaveLength(1);
	});

	test('カテゴリを続けて変えても、最後の形だけを伝える。タイマーは変わらない', async () => {
		await m.enterRoom('paper', '25-5');
		await vi.advanceTimersByTimeAsync(MIN * 1.5);
		const before = pings().length;
		m.changeRoom({ tag: 'design' });
		m.changeRoom({ tag: 'analysis' });
		m.changeRoom({ tag: 'study' });
		await vi.advanceTimersByTimeAsync(10 * 1000);
		expect(pings().slice(before)).toEqual([{ tag: 'study', timer: '25-5', phase: 'work', remaining: 1410, keep: false }]);
		expect(m.myTag.value).toBe('study');
	});

	test('短い間に何度変えても、1 分に 10 回を超えない', async () => {
		await m.enterRoom('paper', 'none');
		for (let i = 0; i < 60; i++) {
			m.changeRoom({ tag: i % 2 === 0 ? 'design' : 'paper' });
			await vi.advanceTimersByTimeAsync(1000);
		}
		expect(pings().length).toBeLessThanOrEqual(10);
		await vi.advanceTimersByTimeAsync(20 * 1000);
		expect(server?.tag).toBe(m.myTag.value);
	});

	test('ほかの端末で変えたカテゴリとタイマーに合わせる', async () => {
		await m.enterRoom('paper', '25-5');
		await vi.advanceTimersByTimeAsync(10 * MIN);
		server = { ...server!, tag: 'drafting', timer: 'none', phase: null, phaseEndsAt: null };
		await vi.advanceTimersByTimeAsync(MIN);
		expect(m.myTag.value).toBe('drafting');
		expect(m.myTimer.value?.timer).toBe('none');
		expect(m.workLog.value.map(s => s.tag)).toEqual(['paper', 'drafting']);
	});

	test('ほかの端末で出たら、こちらも出る。入り直さない', async () => {
		await m.enterRoom('paper', '25-5');
		await vi.advanceTimersByTimeAsync(MIN / 2);
		server = null;
		await vi.advanceTimersByTimeAsync(MIN);
		expect(m.joined.value).toBe(false);
		expect(m.endReason.value).toBe('left');
		const n = api.mock.calls.length;
		await vi.advanceTimersByTimeAsync(10 * MIN);
		expect(api.mock.calls.length).toBe(n);
		expect(server).toBeNull();
	});

	test('長く止められていたら、いまの段と残りで入り直す', async () => {
		await m.enterRoom('paper', '25-5');
		// 端末が眠っていた。タイマーは動かず、時計だけが進む
		server = null;
		vi.setSystemTime(T0 + 87 * MIN);
		window.document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(100);
		// 87 分は、2 周と 27 分。休憩の残り 3 分
		expect(pings().at(-1)).toEqual({ tag: 'paper', timer: '25-5', phase: 'break', remaining: 180, keep: false });
		expect(m.joined.value).toBe(true);
		// 段が変わってから 2 分たっているので、音は出さない
		expect(sound).not.toHaveBeenCalled();
	});

	/** 10 分作業してから、端末が min 分だけ眠って戻る。最後の呼び出しは 10 分のとき */
	async function sleepAfter10(min: number) {
		await m.enterRoom('paper', 'none');
		await vi.advanceTimersByTimeAsync(10 * MIN);
		server = null;
		vi.setSystemTime(T0 + (10 + min) * MIN);
	}

	const minutes = () => m.workedMinutes(m.workLog.value, Date.now());

	test('60 分までの途切れは、伏せて作業していたとみなして数える', async () => {
		await sleepAfter10(60);
		window.document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(5 * MIN);
		expect(minutes()).toEqual([{ tag: 'paper', minutes: 75 }]);
	});

	test('60 分を超えて途切れたら、その間を数えない。戻ったあとは続けて数える', async () => {
		await sleepAfter10(8 * 60);
		window.document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(100);
		expect(m.joined.value).toBe(true);
		expect(minutes()).toEqual([{ tag: 'paper', minutes: 10 }]);
		await vi.advanceTimersByTimeAsync(5 * MIN);
		expect(minutes()).toEqual([{ tag: 'paper', minutes: 15 }]);
	});

	test('戻ってすぐの呼び出しが失敗しても、数えない', async () => {
		await sleepAfter10(8 * 60);
		const works = api.getMockImplementation()!;
		api.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		window.document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(100);
		expect(minutes()).toEqual([{ tag: 'paper', minutes: 10 }]);
		api.mockImplementation(works);
		await vi.advanceTimersByTimeAsync(MIN);
		expect(minutes()).toEqual([{ tag: 'paper', minutes: 11 }]);
	});

	test('戻って呼び直す前に出たり、カテゴリを変えたりしても、数えない', async () => {
		await sleepAfter10(8 * 60);
		m.changeRoom({ tag: 'design' });
		await vi.advanceTimersByTimeAsync(3 * MIN);
		expect(minutes()).toEqual([{ tag: 'paper', minutes: 10 }, { tag: 'design', minutes: 3 }]);
		await m.leaveRoom();

		vi.setSystemTime(T0 + 24 * 60 * MIN);
		await m.enterRoom('study', 'none');
		await vi.advanceTimersByTimeAsync(10 * MIN);
		vi.setSystemTime(T0 + 34 * 60 * MIN);
		await m.leaveRoom();
		expect(minutes()).toEqual([{ tag: 'study', minutes: 10 }]);
	});

	test('通信が切れていても、端末が動いて呼び続けていれば数える', async () => {
		await m.enterRoom('paper', 'none');
		const works = api.getMockImplementation()!;
		api.mockImplementation(async () => { throw new TypeError('Failed to fetch'); });
		await vi.advanceTimersByTimeAsync(90 * MIN);
		api.mockImplementation(works);
		await vi.advanceTimersByTimeAsync(MIN);
		expect(m.disconnected.value).toBe(false);
		expect(minutes()).toEqual([{ tag: 'paper', minutes: 91 }]);
	});

	test('1 回の失敗では何も出さず、2 回続いたら知らせる。戻ったら消える', async () => {
		await m.enterRoom('paper', 'none');
		const works = api.getMockImplementation()!;
		api.mockImplementation(async () => { throw new TypeError('Failed to fetch'); });
		await vi.advanceTimersByTimeAsync(MIN);
		expect(m.disconnected.value).toBe(false);
		await vi.advanceTimersByTimeAsync(15 * 1000);
		expect(m.disconnected.value).toBe(true);
		expect(toast).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(30 * 1000);
		expect(toast).toHaveBeenCalledTimes(1);
		expect(m.joined.value).toBe(true);
		api.mockImplementation(works);
		await vi.advanceTimersByTimeAsync(15 * 1000);
		expect(m.disconnected.value).toBe(false);
	});

	test('入れなかったわけを返す', async () => {
		api.mockRejectedValueOnce({ code: 'ROOM_IS_FULL' });
		expect(await m.enterRoom('paper', 'none')).toBe('full');
		api.mockRejectedValueOnce({ code: 'YOUR_ACCOUNT_MOVED' });
		expect(await m.enterRoom('paper', 'none')).toBe('refused');
		api.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		expect(await m.enterRoom('paper', 'none')).toBe('failed');
		expect(m.joined.value).toBe(false);
		await vi.advanceTimersByTimeAsync(10 * MIN);
		expect(api).toHaveBeenCalledTimes(3);
	});

	test('出たら、呼び出しもタイマーも止まり、記録は残る', async () => {
		await m.enterRoom('paper', '25-5');
		await vi.advanceTimersByTimeAsync(10 * MIN);
		expect(await m.leaveRoom()).toBe(true);
		expect(server).toBeNull();
		const n = api.mock.calls.length;
		await vi.advanceTimersByTimeAsync(60 * MIN);
		expect(api.mock.calls.length).toBe(n);
		expect(sound).not.toHaveBeenCalled();
		expect(m.workedMinutes(m.workLog.value, Date.now())).toEqual([{ tag: 'paper', minutes: 10 }]);
	});

	test('呼び出しの途中で出たら、その返事を待ってから出る', async () => {
		await m.enterRoom('paper', 'none');
		const works = api.getMockImplementation()!;
		let release = () => {};
		api.mockImplementation(async (endpoint: string, params: unknown) => {
			if (endpoint === 'mech/mokumoku/ping') await new Promise<void>(resolve => { release = resolve; });
			return works(endpoint, params);
		});
		await vi.advanceTimersByTimeAsync(MIN);
		const left = m.leaveRoom();
		await vi.advanceTimersByTimeAsync(100);
		expect(api.mock.calls.at(-1)?.[0]).toBe('mech/mokumoku/ping');
		release();
		await left;
		expect(api.mock.calls.at(-1)?.[0]).toBe('mech/mokumoku/leave');
		expect(m.joined.value).toBe(false);
		expect(m.members.value).toEqual([]);
	});

	test('出てすぐ入り直しても続く', async () => {
		await m.enterRoom('paper', 'none');
		const left = m.leaveRoom();
		const entered = m.enterRoom('study', 'none');
		await Promise.all([left, entered]);
		expect(server?.tag).toBe('study');
		await vi.advanceTimersByTimeAsync(5 * MIN);
		expect(m.joined.value).toBe(true);
		expect(m.workLog.value.map(s => s.tag)).toEqual(['study']);
	});
});
