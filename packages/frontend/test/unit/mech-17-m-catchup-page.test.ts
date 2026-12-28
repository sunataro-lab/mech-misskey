/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 留守のあいだのまとめのタイムラインへの組み込み: 起動を遅らせないこと、ログインしていないときとデッキで動かないこと

import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, cleanup } from '@testing-library/vue';
import { defineComponent, h, nextTick, shallowRef } from 'vue';

const startCatchup = vi.fn();
const summary = shallowRef<{ days: number } | null>(null);

async function mount(opts: { me: object | null; ui: string | null }) {
	vi.resetModules();
	vi.doMock('@/i.js', () => ({ $i: opts.me }));
	vi.doMock('@@/js/config.js', async importOriginal => ({ ...await importOriginal<object>(), ui: opts.ui }));
	vi.doMock('@/utility/mech-catchup.js', () => ({ startCatchup, summary }));
	const { useMechCatchup } = await import('@/composables/use-mech-catchup.js');
	return render(defineComponent({
		setup() {
			const catchup = useMechCatchup();
			return () => h('p', catchup.value?.days ?? 'none');
		},
	}));
}

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.doUnmock('@/i.js');
	vi.doUnmock('@@/js/config.js');
	vi.doUnmock('@/utility/mech-catchup.js');
	startCatchup.mockReset();
	summary.value = null;
});

describe('タイムラインへの組み込み', () => {
	test('タイムラインを出したあと、少し待ってから始める', async () => {
		vi.useFakeTimers();
		const me = { id: 'me' };
		const { container } = await mount({ me, ui: null });
		await vi.advanceTimersByTimeAsync(1000);
		expect(startCatchup).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1500);
		await vi.waitFor(() => expect(startCatchup).toHaveBeenCalledWith(me));
		summary.value = { days: 4 };
		await nextTick();
		await nextTick();
		expect(container.textContent).toBe('4');
	});

	test('すぐ離れたら始めない', async () => {
		vi.useFakeTimers();
		const { unmount } = await mount({ me: { id: 'me' }, ui: null });
		unmount();
		await vi.advanceTimersByTimeAsync(5000);
		expect(startCatchup).not.toHaveBeenCalled();
	});

	test.each([{ me: null, ui: null }, { me: { id: 'me' }, ui: 'deck' }])('ログインしていないときとデッキでは動かない: %o', async (opts) => {
		vi.useFakeTimers();
		await mount(opts);
		await vi.advanceTimersByTimeAsync(5000);
		expect(startCatchup).not.toHaveBeenCalled();
	});
});
