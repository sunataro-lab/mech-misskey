/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 入口の画面への差し込み。歯車の部品が読み込めなかったときだけ、背景の画像に戻す

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';

vi.mock('@/instance.js', () => ({ instance: { backgroundImageUrl: 'https://example.com/bg.png', clientOptions: {}, policies: {} } }));
vi.mock('@/components/MkVisitorDashboard.vue', () => ({ default: { render: () => 'dashboard' } }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: async () => ({}), misskeyApiGet: async () => [] }));

// 本物の画面と同じく、Suspense の中に置く
async function mountPage() {
	vi.resetModules();
	const { h, Suspense } = await import('vue');
	const page = (await import('@/pages/welcome.entrance.classic.vue')).default;
	return render({ render: () => h(Suspense, null, { default: () => h(page) }) }, { global: { directives, components } }).container;
}

const hasPhoto = (c: Element) => c.innerHTML.includes('https://example.com/bg.png');

afterEach(() => {
	cleanup();
	vi.doUnmock('@/components/MkMechEntrance.vue');
	vi.restoreAllMocks();
});

describe('入口の画面', () => {
	test('歯車の部品が読めたら、背景の画像は取りに行かない', async () => {
		vi.doMock('@/components/MkMechEntrance.vue', async () => {
			const { h } = await import('vue');
			return { __esModule: true, default: { render: () => h('p', 'scene') } };
		});
		const container = await mountPage();
		await vi.waitFor(() => expect(container.textContent).toContain('scene'));
		expect(hasPhoto(container)).toBe(false);
	});

	test('歯車の部品が届くのを待たずに、ロゴとカードを出す', async () => {
		vi.doMock('@/components/MkMechEntrance.vue', () => new Promise(() => {}));
		const container = await mountPage();
		expect(container.textContent).toContain('Powered by');
		expect(container.textContent).toContain('dashboard');
		expect(hasPhoto(container)).toBe(false);
	});

	test('読めなかったら、背景の画像を出す', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.doMock('@/components/MkMechEntrance.vue', () => { throw new Error('load failed'); });
		const container = await mountPage();
		await vi.waitFor(() => expect(hasPhoto(container)).toBe(true));
		expect(container.textContent).toContain('Powered by');
	});
});
