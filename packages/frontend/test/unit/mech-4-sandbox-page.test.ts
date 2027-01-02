/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した歯車の砂場（/mech-sandbox）と工房（/mech-lab）のページが描けるかの試験

import { afterEach, assert, describe, test } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import XSandbox from '@/pages/mech-sandbox.vue';
import XLab from '@/pages/mech-lab.vue';
import XPuzzle from '@/pages/mech-puzzle.vue';
import XGames from '@/pages/mech-games.vue';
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
		const svg = r.container.querySelector('svg[role="application"]');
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

	test('MFM の見本の一覧と、工房・ゲーム・パズルの入口を出す', async () => {
		const r = render(XLab, { global: { directives, components } });
		// 2026.12.0-mech.2（2026-12-16）から、パズルの一覧は MECH PUZZLE（/mech-puzzle）に移した。2026.12.0-mech.8 から、ゲームとパズルの入口は MECH GAMES（/mech-games）の 1 枚にまとめた
		assert.equal(r.container.querySelectorAll('a[href^="/mech-sandbox?puzzle="]').length, 0);
		assert.equal(r.container.querySelectorAll('a[href="/mech-puzzle"]').length, 0);
		// MFM の見本は mech.4 までの 14 個に、mech.5 の 8 個（beam・mohr・truss・buckling・fft・uncertainty・bridge・cae）と、
		// 2026.12.0-mech.1 の 12 個（cycle・heat・fin・hx・flow・pipe・pump・vib・vib2・dpend・critspeed・balance）と、
		// 2026.12.0-mech.1 の航空宇宙の 6 個（atm・orbit・rocket・nozzle・aircraft・wing）を足して 40 個、
		// 2026.12.0-mech.2 の複合材料の 5 個（mixrule・laminate・plyfail・epolar・sandwich）、破壊力学・疲労の 4 個（sif・crackgrowth・goodman・miner）、
		// 粒子法の 3 個（orifice・poiseuille・hele）と砂時計（sandglass）を足して 53 個、2026.12.0-mech.3 のトライボロジーの 3 個（hertz・stribeck・jbearing）・音響・騒音の 4 個（spl・tube・aweight・masslaw）・信頼性工学の 3 個（weibull・rbd・mtbf）を足して 63 個、
		// 2026.12.0-mech.4 の機構の 3 個（cam・arm2・planet）と、機械要素とグラフの 5 個（rbearing・spring・shaft・plot・csv）、2026.12.0-mech.5 の計算の 3 個（calc・matrix・ode）・立体の骨組み（frame3d）・6 軸のアーム（arm6）・クラドニ図形（chladni）、2026.12.0-mech.6 の地上軌跡（groundtrack）・再突入（reentry）・姿勢制御（attitude）・風の三角形（windtri）・重量と重心（wbal）・離着陸の距離（takeoff）・2 次元の格子法の CFD（cfd）、2026.12.0-mech.7 の極配置（place）・離散化（c2d）・直流モーター（dcmotor）・ステッピングモーター（stepper）・慣性の換算（inertia）・G コード（gcode）・切削条件（cutting）・X̄-R 管理図（xbar）・工程能力指数（cpk）・直交表（doe）を足して 94 個、2026.12.0-mech.8 の自動車の 4 個（engine・vehicle・quartercar・tire）と流体機械の 3 個（windturbine・prop・specspeed）を足して 101 個、そのあと電気回路（circuit）と不連続繊維（shortfiber）を足して 103 個
		// 2026-12-15 から、分野の見出しは開け閉めでき、はじめは全部閉じている。見出しを全部開くと見本のボタンが出る。
		// 見出しは 2026.12.0-mech.1 の 11 に、複合材料・破壊力学・粒子法を足して 14、2026.12.0-mech.3 のトライボロジー・音響・騒音・信頼性工学を足して 17、2026.12.0-mech.7 のメカトロニクス・加工・生産・品質工学を足して 20、2026.12.0-mech.8 の自動車・流体機械を足して 22、そのあと電気回路を足して 23
		const heads = [...r.container.querySelectorAll('button[aria-expanded="false"]')];
		assert.equal(heads.length, 23);
		for (const h of heads) await fireEvent.click(h);
		assert.equal(r.container.querySelectorAll('button[aria-expanded]').length, 23 + 103);
		// mech.5 で足した CAE のエディタへの入口
		assert.equal(r.container.querySelectorAll('a[href="/mech-cae"]').length, 1);
		// 2026.12.0-mech.2 で足した粒子法の工房（バードストライク）の入口
		assert.equal(r.container.querySelectorAll('a[href="/mech-sph"]').length, 1);
		// 2026.12.0-mech.6 で足した格子法の CFD の工房の入口
		assert.equal(r.container.querySelectorAll('a[href="/mech-cfd"]').length, 1);
		// ゲームのカードは直接は並べない
		assert.equal(r.container.querySelectorAll('a[href="/mech-games"]').length, 1);
		for (const path of ['/mech-glider', '/mech-orbit', '/mech-lander', '/mech-drag']) {
			assert.equal(r.container.querySelectorAll(`a[href="${path}"]`).length, 0, path);
		}
		// 一番下に数式の書き方（見本の原文 4 つ）。説明の文に「この画面の中で計算」は書かない
		const pres = [...r.container.querySelectorAll('pre')].map(e => e.textContent ?? '');
		assert.equal(pres.length, 4);
		assert.isTrue(pres.some(t => t.includes('\\begin{align}')));
		assert.include(r.container.textContent ?? '', 'Writing math');
		assert.notInclude(r.container.textContent ?? '', 'computed on this screen');
	});

	test('MECH GAMES のページに、ゲーム 5 つと MECH PUZZLE の入口が 1 つずつ並ぶ', () => {
		const r = render(XGames, { global: { directives, components } });
		for (const path of ['/mech-glider', '/mech-rocket', '/mech-orbit', '/mech-lander', '/mech-drag', '/mech-puzzle']) {
			assert.equal(r.container.querySelectorAll(`a[href="${path}"]`).length, 1, path);
		}
		assert.include(r.container.textContent ?? '', 'MECH LANDER');
	});

	test('MECH PUZZLE のページに、歯車・軌道・積層・橋・着陸・ギア比のパズルが 10 問ずつ並ぶ', () => {
		const r = render(XPuzzle, { global: { directives, components } });
		for (const path of ['/mech-sandbox', '/mech-orbit', '/mech-laminate', '/mech-bridge', '/mech-lander', '/mech-drag']) {
			assert.equal(r.container.querySelectorAll(`a[href^="${path}?puzzle="]`).length, 10, path);
		}
	});
});
