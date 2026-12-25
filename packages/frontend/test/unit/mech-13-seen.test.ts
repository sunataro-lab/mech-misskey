/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, h, useTemplateRef, watch } from 'vue';
import { cleanup, render } from '@testing-library/vue';
import { startInTurn, useSeenOnce } from '@/utility/mech-seen.js';

describe('計算の始まりを 1 つずつ別のタスクに分ける', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		// 待ちを空にしてから戻す（次の試験に残さない）
		vi.runAllTimers();
		cleanup();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	test('最初の 1 つはすぐ、残りは 1 つのタスクに 1 つずつ、頼んだ順に', () => {
		const log: number[] = [];
		for (let i = 0; i < 4; i++) startInTurn(() => log.push(i));
		expect(log).toEqual([0]);
		vi.advanceTimersToNextTimer();
		expect(log).toEqual([0, 1]);
		vi.advanceTimersToNextTimer();
		expect(log).toEqual([0, 1, 2]);
		vi.runAllTimers();
		expect(log).toEqual([0, 1, 2, 3]);
		// 空になったあとは、またすぐ始める
		startInTurn(() => log.push(4));
		expect(log).toEqual([0, 1, 2, 3, 4]);
	});

	test('途中の 1 つが投げても、残りは進む', () => {
		const log: string[] = [];
		startInTurn(() => log.push('a'));
		startInTurn(() => { throw new Error('test'); });
		startInTurn(() => log.push('c'));
		expect(() => vi.advanceTimersToNextTimer()).toThrow('test');
		vi.runAllTimers();
		expect(log).toEqual(['a', 'c']);
	});

	test('同時に見えた部品は 1 つずつ true になり、待つあいだに外した部品は始めない', async () => {
		const notify: (() => void)[] = [];
		vi.stubGlobal('IntersectionObserver', class {
			constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { notify.push(() => cb([{ isIntersecting: true }])); }
			observe() { /* 知らせは試験から送る */ }
			disconnect() { /* 同上 */ }
		});
		const log: string[] = [];
		const Probe = defineComponent({
			props: { name: { type: String, required: true } },
			setup(props) {
				const el = useTemplateRef<HTMLElement>('el');
				const seen = useSeenOnce(el);
				watch(seen, () => log.push(props.name), { flush: 'sync' });
				return () => h('span', { ref: 'el' });
			},
		});
		render(Probe, { props: { name: 'a' } });
		const b = render(Probe, { props: { name: 'b' } });
		render(Probe, { props: { name: 'c' } });
		for (const f of notify) f();
		expect(log).toEqual(['a']);
		b.unmount();
		vi.runAllTimers();
		expect(log).toEqual(['a', 'c']);
	});
});
