/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
// 重い計算の MFM を 1 つずつ始める順番待ちの試験

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, h, nextTick, useTemplateRef } from 'vue';
import { cleanup, render } from '@testing-library/vue';
import { MECH_STILL_KEY, createMechStill } from '@/utility/mech-still.js';
import { startInTurn, useSeenOnce } from '@/utility/mech-seen.js';

describe('重い計算のあとの順番待ち', () => {
	let base = 0;
	let extra = 0;
	/** ms かかったことにする */
	const spend = (ms: number) => () => { extra += ms; };

	beforeEach(() => {
		vi.useFakeTimers();
		// 前の試験の重い計算から 1 秒より離す（時計の始まりは、試験ごとに 0 に戻る）
		base += 1e7;
		extra = base;
		const real = performance.now.bind(performance);
		vi.spyOn(performance, 'now').mockImplementation(() => real() + extra);
	});
	afterEach(async () => {
		await vi.runAllTimersAsync();
		cleanup();
		vi.restoreAllMocks();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	test('軽い計算のあとは待たせず、重い計算のあとに頼まれたものは 200 ms 置く', async () => {
		const log: string[] = [];
		startInTurn(spend(20), true);
		await vi.runAllTimersAsync();
		startInTurn(() => log.push('a'), true);
		expect(log).toEqual(['a']);
		await vi.runAllTimersAsync();
		log.length = 0;
		startInTurn(spend(100), true);
		await vi.runAllTimersAsync();
		startInTurn(() => log.push('b'), true);
		expect(log).toEqual([]);
		await vi.advanceTimersByTimeAsync(190);
		expect(log).toEqual([]);
		await vi.advanceTimersByTimeAsync(20);
		expect(log).toEqual(['b']);
	});

	test('待たせる時間は 150〜300 ms', async () => {
		for (const [cost, wait] of [[40, 150], [500, 300]]) {
			let started = false;
			startInTurn(spend(cost), true);
			await vi.runAllTimersAsync();
			startInTurn(() => { started = true; }, true);
			await vi.advanceTimersByTimeAsync(wait - 10);
			expect(started).toBe(false);
			await vi.advanceTimersByTimeAsync(20);
			expect(started).toBe(true);
			await vi.runAllTimersAsync();
		}
	});

	test('重い計算から 1 秒を過ぎていたら待たせない', async () => {
		let started = false;
		startInTurn(spend(100), true);
		await vi.advanceTimersByTimeAsync(1100);
		startInTurn(() => { started = true; }, true);
		expect(started).toBe(true);
	});

	test('取りやめたものは始めない', async () => {
		const log: string[] = [];
		startInTurn(spend(100), true);
		await vi.runAllTimersAsync();
		const cancel = startInTurn(() => log.push('a'), true);
		startInTurn(() => log.push('b'), true);
		expect(cancel()).toBe(true);
		expect(cancel()).toBe(false);
		await vi.runAllTimersAsync();
		expect(log).toEqual(['b']);
	});

	test('急ぐもの（静止画・計算ノート）は、待ちの途中でも次のタスクで始める', async () => {
		const log: string[] = [];
		startInTurn(spend(100), true);
		await vi.runAllTimersAsync();
		startInTurn(() => log.push('patient'), true);
		startInTurn(() => log.push('now'));
		await vi.advanceTimersByTimeAsync(1);
		expect(log).toEqual(['now']);
		await vi.runAllTimersAsync();
		expect(log).toEqual(['now', 'patient']);
	});

	/** 見えたら 100 ms の計算をする部品 */
	const heavy = (log: string[]) => defineComponent({
		props: { name: { type: String, required: true } },
		setup(props) {
			const el = useTemplateRef<HTMLElement>('el');
			const seen = useSeenOnce(el);
			return () => {
				if (seen.value) {
					extra += 100;
					log.push(props.name);
				}
				return h('span', { ref: 'el' }, seen.value ? 'done' : 'pending');
			};
		},
	});

	test('続けて打つあいだに作り直された部品は、最初と最後だけ計算する', async () => {
		vi.stubGlobal('IntersectionObserver', class {
			constructor(private cb: (entries: { isIntersecting: boolean }[]) => void) {}
			observe() { this.cb([{ isIntersecting: true }]); }
			disconnect() { /* 何もしない */ }
		});
		const log: string[] = [];
		const Heavy = heavy(log);
		const view = render(defineComponent({
			props: { text: { type: String, required: true } },
			setup: (props) => () => h(Heavy, { key: props.text, name: props.text }),
		}), { props: { text: '1' } });
		await vi.advanceTimersByTimeAsync(80);
		for (const text of ['12', '123', '1234', '12345']) {
			await view.rerender({ text });
			await vi.advanceTimersByTimeAsync(80);
		}
		expect(log).toEqual(['1']);
		await vi.runAllTimersAsync();
		expect(log).toEqual(['1', '12345']);
		expect(view.container.textContent).toBe('done');
	});

	test('静止画モードは重い計算のすぐあとでも置かずに描き、途中で外れても待たせたままにしない', async () => {
		const log: string[] = [];
		const Heavy = heavy(log);
		startInTurn(spend(100), true);
		await vi.runAllTimersAsync();
		const gate = createMechStill(2);
		const global = { provide: { [MECH_STILL_KEY as symbol]: gate.still } };
		render(Heavy, { global, props: { name: 'a' } });
		const b = render(Heavy, { global, props: { name: 'b' } });
		expect(gate.isIdle()).toBe(false);
		b.unmount();
		await nextTick();
		await vi.advanceTimersByTimeAsync(1);
		expect(log).toEqual(['a']);
		expect(gate.isIdle()).toBe(true);
	});
});
