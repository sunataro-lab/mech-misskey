/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 入口の画面への差し込み。歯車の部品が読み込めなかったときだけ、背景の画像に戻す

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';

vi.mock('@/instance.js', () => ({ instance: { backgroundImageUrl: 'https://example.com/bg.png', clientOptions: {}, policies: {} } }));
/** カードの側で例外を出すか */
let cardFails = false;
vi.mock('@/components/MkVisitorDashboard.vue', () => ({ default: { render: () => { if (cardFails) throw new Error('card'); return 'dashboard'; } } }));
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
	cardFails = false;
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

	test.each([
		['setup', () => ({ setup: () => { throw new Error('scene'); }, render: () => null })],
		['描画', () => ({ render: () => { throw new Error('scene'); } })],
		['マウントの後', () => ({ mounted: () => { throw new Error('scene'); }, render: () => 'scene' })],
		['コマの途中（知らせ）', () => ({ emits: ['fail'], mounted(this: { $emit: (ev: string) => void }) { this.$emit('fail'); }, render: () => 'scene' })],
	])('歯車の部品の中で例外が出たら（%s）、背景の画像に戻し、カードは残す', async (_, make) => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.doMock('@/components/MkMechEntrance.vue', () => ({ __esModule: true, default: make() }));
		const container = await mountPage();
		await vi.waitFor(() => expect(hasPhoto(container)).toBe(true));
		expect(container.textContent).toContain('dashboard');
		expect(container.textContent).not.toContain('scene');
	});

	test('カードの側の例外では、歯車の場面を外さない', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.doMock('@/components/MkMechEntrance.vue', () => ({ __esModule: true, default: { render: () => 'scene' } }));
		cardFails = true;
		vi.resetModules();
		const { h, onErrorCaptured, Suspense } = await import('vue');
		const page = (await import('@/pages/welcome.entrance.classic.vue')).default;
		const reached: unknown[] = [];
		const { container } = render({
			setup: () => { onErrorCaptured(err => { reached.push(err); return false; }); },
			render: () => h(Suspense, null, { default: () => h(page) }),
		}, { global: { directives, components } });
		await vi.waitFor(() => expect(container.textContent).toContain('scene'));
		expect(hasPhoto(container)).toBe(false);
		expect(reached).toHaveLength(1);
	});

	test('停止のボタンが Tab で最初にならないように、場面はカードの後にある', async () => {
		vi.doMock('@/components/MkMechEntrance.vue', () => ({ __esModule: true, default: { render: () => 'scene' } }));
		const container = await mountPage();
		await vi.waitFor(() => expect(container.textContent).toContain('scene'));
		expect(container.textContent!.indexOf('dashboard')).toBeLessThan(container.textContent!.indexOf('scene'));
	});
});

// jsdom は重なりの順を計算しないので、書いてある決まりだけを見る
describe('入口の重なりの順', () => {
	const rule = (file: string, selector: string) => {
		const source = readFileSync(resolve(import.meta.dirname, '../../src', file), 'utf-8');
		return new RegExp(`\\n\\.${selector} \\{\\n([\\s\\S]*?)\\n\\}`).exec(source.slice(source.indexOf('<style')))![1];
	};

	test('DOM で後ろにある空と歯車を、カードのうしろ、地の色の手前に置く', () => {
		for (const selector of ['sky', 'stage']) expect(rule('components/MkMechEntrance.vue', selector)).toMatch(/\tz-index: -1;/);
		expect(rule('pages/welcome.entrance.classic.vue', 'root')).toContain('\tisolation: isolate;');
	});

	test('タイムラインの中の z-index は、停止のボタンに重ならない', () => {
		expect(rule('components/MkVisitorDashboard.vue', 'tlBody')).toContain('\tisolation: isolate;');
	});
});
