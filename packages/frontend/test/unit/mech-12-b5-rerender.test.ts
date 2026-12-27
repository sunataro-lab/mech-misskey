/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 投稿フォームのプレビューのように、描いたあとで原文が変わったとき、図と値が新しい原文のものになること

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkMfm from '@/components/global/MkMfm.js';
import 'intersection-observer';

const global = { directives, components };
// 見えてから計算する部品なので、IntersectionObserver の代わりの部品が知らせるまで待つ
const settle = () => new Promise(resolve => window.setTimeout(resolve, 400));
// 部品は使うときに読むので、初めて出すときは届くまで待つ
const loaded = async (container: Element) => {
	await vi.waitFor(() => expect(container.querySelector('[aria-busy]')).toBeNull(), { timeout: 10000 });
	await settle();
};

afterEach(() => {
	cleanup();
});

describe('原文が変わったときの描き直し', () => {
	test.each([
		['$[spring d=4 D=32 Na=8 G=78.5 F=100]', '$[spring d=5 D=32 Na=8 G=78.5 F=100]'],
		['$[rbearing C=30 Fr=3 n=1500]', '$[rbearing C=60 Fr=3 n=1500]'],
		['$[tube open L=0.5]', '$[tube open L=0.9]'],
		['$[step 1/(s+1)]', '$[step 5/(s+1)]'],
		['$[linkage 100,40,120,90]', '$[linkage 100,30,120,90]'],
	])('%s → %s', async (before, after) => {
		const shown = render(MkMfm, { global, props: { text: `a ${before} b` } });
		await loaded(shown.container);
		const old = shown.container.textContent;
		await shown.rerender({ text: `a ${after} b` });
		await settle();
		const fresh = render(MkMfm, { global, props: { text: `a ${after} b` } });
		await settle();
		expect(shown.container.textContent).not.toBe(old);
		expect(shown.container.textContent).toBe(fresh.container.textContent);
	});

	test('前に文字を足しただけなら、部品は作り直さない', async () => {
		const shown = render(MkMfm, { global, props: { text: '$[spring d=4 D=32 Na=8 G=78.5 F=100]' } });
		await loaded(shown.container);
		const svg = shown.container.querySelector('svg');
		expect(svg).not.toBeNull();
		await shown.rerender({ text: 'x $[spring d=4 D=32 Na=8 G=78.5 F=100]' });
		await settle();
		expect(shown.container.querySelector('svg')).toBe(svg);
	});

	test('同じ原文を並べても、数だけ描く', async () => {
		const shown = render(MkMfm, { global, props: { text: '$[calc 1+1] $[calc 1+1] $[calc 1+1]' } });
		await loaded(shown.container);
		expect(shown.container.textContent?.match(/1\+1/g)?.length).toBe(3);
	});
});
