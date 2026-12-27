/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, render } from '@testing-library/vue';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { popups } from '@/os.js';

// 絵文字の一覧などの問い合わせは、この試験では返さない
vi.hoisted(() => { window.fetch = () => new Promise(() => {}); });

const loading = vi.hoisted(() => ({ fails: true }));
vi.mock('@/utility/mech-post-tools.js', async importOriginal => {
	if (loading.fails) throw new Error('404');
	return await importOriginal();
});
vi.mock('@/i.js', async importOriginal => ({
	...await importOriginal<typeof import('@/i.js')>(),
	$i: { id: 'me', username: 'me', token: 't', policies: {}, emojis: [] },
	ensureSignin: () => ({ id: 'me', username: 'me', token: 't', policies: {}, emojis: [] }),
}));

const { default: MkPostForm } = await import('@/components/MkPostForm.vue');

const open = () => {
	const view = render(MkPostForm, { global: { components, directives: { ...directives, panel: {} } } });
	return view.getByLabelText(i18n.ts._mech._postTools.title);
};
const waitPopups = (n: number) => vi.waitFor(() => expect(popups.value).toHaveLength(n), { timeout: 10_000 });

afterEach(() => {
	cleanup();
	popups.value = [];
});

describe('投稿欄の「工学の道具」のボタン', () => {
	test('読み込めなかったら知らせ、もう一度押せる', async () => {
		const button = open();
		for (const n of [1, 2]) {
			button.click();
			await waitPopups(n);
			expect(popups.value[n - 1].props).toMatchObject({ type: 'error', text: i18n.ts.cannotLoad });
		}
	}, 30_000);

	test('はじめて二重押ししても、メニューは 1 枚。そのあとは、押すたびに出る', async () => {
		loading.fails = false;
		const button = open();
		button.click();
		button.click();
		await waitPopups(1);
		await new Promise(resolve => window.setTimeout(resolve, 50));
		expect(popups.value).toHaveLength(1);
		expect(popups.value[0].props).toHaveProperty('items');
		button.click();
		await waitPopups(2);
	}, 30_000);
});
