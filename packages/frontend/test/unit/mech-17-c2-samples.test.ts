/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工房（/mech-lab。Mech-Misskey で追加）に並ぶ MFM のサンプルを、部品を読み込んで計算するところまで描く試験

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';

/** 見える所に来てから計算する部品があるので、いつも見えていることにする */
class AlwaysVisible {
	constructor(private callback: IntersectionObserverCallback) {}
	observe(target: Element) {
		this.callback([{ isIntersecting: true, intersectionRatio: 1, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
	}
	unobserve() { /* 何もしない */ }
	disconnect() { /* 何もしない */ }
}

beforeEach(() => {
	vi.stubGlobal('IntersectionObserver', AlwaysVisible);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

// 部品は使うときに読み込むので、1 つ目は時間がかかる
test.each(MFM_CATALOG.map(e => [e.name, e.example]))('%s のサンプルは、原文に戻らず、数でない値も無く描ける', { timeout: 20_000 }, async (_name, example) => {
	const errors: string[] = [];
	vi.spyOn(console, 'error').mockImplementation((...args) => { errors.push(args.map(String).join(' ').slice(0, 200)); });
	vi.spyOn(console, 'warn').mockImplementation((...args) => {
		// 試験の文書には doctype が無い
		if (!String(args[0]).includes('quirks mode')) errors.push(args.map(String).join(' ').slice(0, 200));
	});
	const { container } = render(components.Mfm, { props: { text: example }, global: { directives, components } });
	// 書き方の誤りは、部品の中では code に原文を出したままになる（matrix は、KaTeX が届くまでのあいだだけ code に式を出す）
	await vi.waitFor(() => {
		expect(container.querySelector('[aria-busy="true"]')).toBeNull();
		expect((container.textContent ?? '').trim() !== '' || container.querySelector('svg, canvas') != null).toBe(true);
		expect([...container.querySelectorAll('code')].map(c => c.textContent)).toEqual([]);
	}, { timeout: 15_000, interval: 10 });
	// 描いたあとに続く計算や描き直しで、おかしな値にならないことも見る
	await new Promise(resolve => window.setTimeout(resolve, 30));

	const text = container.textContent ?? '';
	// 部品に渡る前に書き方の誤りとされたら、書いたままの文になる
	expect(text).not.toContain('$[');
	expect(container.innerHTML).not.toMatch(/NaN|undefined|Infinity|\[object/);
	expect(errors).toEqual([]);
});
