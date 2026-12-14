/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した歯車の砂場（/mech-sandbox）と工房（/mech-lab）のページが描けるかの試験

import { afterEach, assert, describe, test } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import XSandbox from '@/pages/mech-sandbox.vue';
import XLab from '@/pages/mech-lab.vue';
import 'intersection-observer';

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

describe('歯車の砂場のページ', () => {
	afterEach(() => {
		cleanup();
	});

	test('遊星のパズル: 歯車 4 枚・内歯車・キャリアの腕 3 本・軸 6 本を描く', () => {
		const r = render(XSandbox, { props: { puzzle: 'planetary' }, global: { directives, components } });
		const svg = r.container.querySelector('svg[role="img"]');
		assert.exists(svg);
		// 歯車（外歯 4 枚と内歯車 1 枚）の path
		const paths = svg!.querySelectorAll('g[transform^="translate"] > path');
		assert.equal(paths.length, 5);
		// 何も止めていないので、決まらないと出る
		assert.include(r.container.textContent ?? '', 'Undetermined');
		// 使える部品が無い課題なので、道具は「選ぶ」だけ
		assert.equal(r.container.querySelectorAll('[aria-pressed]').length, 1 + 4);
	});

	test('半分の速さのパズル: 使える部品の札が出る', () => {
		const r = render(XSandbox, { props: { puzzle: 'half' }, global: { directives, components } });
		const text = r.container.textContent ?? '';
		assert.include(text, 'z20 × 3');
		assert.include(text, 'z30 × 2');
		assert.include(text, '60 rpm (counterclockwise)');
		// 解けた・解けていないの形を、解ける前から全部置いておく（出し入れで画面が揺れないよう）。見えるのは今の 1 つだけ
		const layers = [...r.container.querySelectorAll('[aria-hidden]')].filter(e => e.textContent?.includes('Solved!') || e.textContent?.includes('target speed to solve'));
		assert.equal(layers.length, 3);
		const shown = layers.filter(e => (e as HTMLElement).style.visibility === 'visible');
		assert.equal(shown.length, 1);
		assert.include(shown[0].textContent ?? '', 'target speed to solve');
	});

	test('砂場: 空なら案内を出す', () => {
		const r = render(XSandbox, { props: {}, global: { directives, components } });
		const text = r.container.textContent ?? '';
		assert.include(text, 'Choose "Gear" above');
		assert.notInclude(text, 'Gear puzzle');
	});
});

describe('工房のページ', () => {
	afterEach(() => {
		cleanup();
	});

	test('パズルの一覧と MFM の見本の一覧を出す', () => {
		const r = render(XLab, { global: { directives, components } });
		assert.equal(r.container.querySelectorAll('a[href^="/mech-sandbox?puzzle="]').length, 10);
		// MFM の見本は mech.4 までの 14 個に、mech.5 の 8 個（beam・mohr・truss・buckling・fft・uncertainty・bridge・cae）と、
		// 2026.12.0-mech.1 の 12 個（cycle・heat・fin・hx・flow・pipe・pump・vib・vib2・dpend・critspeed・balance）と、
		// 2026.12.0-mech.2 の 6 個（atm・orbit・rocket・nozzle・aircraft・wing）を足して 40 個、2026.12.0-mech.3 の 5 個（mixrule・laminate・plyfail・epolar・sandwich）を足して 45 個、破壊力学・疲労の 4 個（sif・crackgrowth・goodman・miner）を足して 49 個、2026.12.0-mech.4 の 2 個（orifice・poiseuille）を足して 51 個、hele を足して 52 個
		assert.equal(r.container.querySelectorAll('button[aria-expanded]').length, 52);
		// mech.5 で足した CAE のエディタへの入口
		assert.equal(r.container.querySelectorAll('a[href="/mech-cae"]').length, 1);
		// 2026.12.0-mech.4 で足した粒子法の工房（バードストライク）の入口
		assert.equal(r.container.querySelectorAll('a[href="/mech-sph"]').length, 1);
		// 2026.12.0-mech.2 で足した軌道のゲームの入口と、軌道のパズル 10 問
		assert.equal(r.container.querySelectorAll('a[href="/mech-orbit"]').length, 1);
		assert.equal(r.container.querySelectorAll('a[href^="/mech-orbit?puzzle="]').length, 10);
		// 一番下に数式の書き方（見本の原文 4 つ）。説明の文に「この画面の中で計算」は書かない
		const pres = [...r.container.querySelectorAll('pre')].map(e => e.textContent ?? '');
		assert.equal(pres.length, 4);
		assert.isTrue(pres.some(t => t.includes('\\begin{align}')));
		assert.include(r.container.textContent ?? '', 'Writing math');
		assert.notInclude(r.container.textContent ?? '', 'computed on this screen');
	});
});
