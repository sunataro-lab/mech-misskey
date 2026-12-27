/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApp, createCommentVNode, defineAsyncComponent, defineComponent, h, nextTick, ref } from 'vue';
import type { Component } from 'vue';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';
import { collectFigures } from '@/utility/mech-figure-list.js';
import { figureKeepColors, renderFigureImage, withStillComponent } from '@/utility/mech-figure-image.js';
import { normalizeColor, pseudoText, standaloneSvg } from '@/utility/mech-dom-canvas.js';
import { createMechStill, hasUnloadedComponent, hideStillControls, useMechStill } from '@/utility/mech-still.js';
import { defineMfmComponent } from '@/utility/define-mfm-component.js';
import { useSeenOnce } from '@/utility/mech-seen.js';

afterEach(() => {
	window.document.body.innerHTML = '';
	vi.restoreAllMocks();
});

describe('本文から図を探す', () => {
	const names = (text: string) => collectFigures(text).map(f => f.name);

	test('出てくる順に、元の文のまま返す', () => {
		expect(collectFigures('まず $[ra 1.6] つぎに\n$[gear m2 z20 z40] です')).toEqual([
			{ name: 'ra', source: '$[ra 1.6]', supported: true, reason: null },
			{ name: 'gear', source: '$[gear m2 z20 z40]', supported: true, reason: null },
		]);
	});

	test('コードと plain の中は拾わず、引用・拡大・太字・中央寄せの中は拾う', () => {
		expect(names('`$[ra 1.6]`')).toEqual([]);
		expect(names('```\n$[ra 1.6]\n```')).toEqual([]);
		expect(names('<plain>$[ra 1.6]</plain>')).toEqual([]);
		expect(names('> $[ra 1.6]')).toEqual(['ra']);
		expect(names('$[x2 $[ra 1.6]]')).toEqual(['ra']);
		expect(names('**$[ra 1.6]**')).toEqual(['ra']);
		expect(names('<center>$[ra 1.6]</center>')).toEqual(['ra']);
	});

	test('同じ文は 1 つにまとめ、独自でない関数と空の本文は数えない', () => {
		expect(names('$[ra 1.6] $[ra 1.6] $[ra 3.2]')).toEqual(['ra', 'ra']);
		expect(names('$[shake hello] $[unknownfn 1]')).toEqual([]);
		expect(names('')).toEqual([]);
	});

	test('対象外の図は理由つきで返す', () => {
		const reasons = collectFigures(MFM_CATALOG.map(e => e.example).join('\n')).filter(f => !f.supported).map(f => [f.name, f.reason]);
		expect(new Map(reasons as [string, string][])).toEqual(new Map([
			['cae', 'run'], ['cfd', 'run'], ['orifice', 'run'], ['poiseuille', 'run'], ['hele', 'run'],
			['countdown', 'clock'], ['sandglass', 'clock'], ['matrix', 'math'],
		]));
	});

	test('目録の 101 個のうち、93 個が対象で、見本はどれも元の文のまま取り出せる', () => {
		expect(MFM_CATALOG.length).toBe(101);
		const found = MFM_CATALOG.map(e => collectFigures(e.example));
		expect(found.every((f, i) => f.length === 1 && f[0].source === MFM_CATALOG[i].example)).toBe(true);
		expect(found.filter(f => f[0].supported).length).toBe(93);
	});
});

describe('図 1 つを画像にする入口', () => {
	test('図でない文・2 つの図・対象外の図は、描かずに断る', async () => {
		for (const source of ['', 'abc', '$[ra 1.6] $[ra 3.2]', '$[ra 1.6] です', '$[cae plate-hole w=200 h=100 r=10 load=10kN]', '`$[ra 1.6]`']) {
			expect(await renderFigureImage(source)).toEqual({ error: 'unsupported' });
		}
	});

	test('書き方の間違いでエラーが出る図と、原文のまま出る図は failed で、箱も残らない', async () => {
		expect(await renderFigureImage('$[gear abc]')).toEqual({ error: 'failed' });
		expect(await renderFigureImage('$[beam xyz]')).toEqual({ error: 'failed' });
		expect(await renderFigureImage('$[naca 99]')).toEqual({ error: 'failed' });
		expect(window.document.body.children.length).toBe(0);
	});

	test('残す色に、明るいテーマの地・字・アクセントが入る', () => {
		// l-light の panel #fff と fg #676767、_light の accent #86b300
		expect(figureKeepColors()).toEqual(expect.arrayContaining([0xffffff, 0x676767, 0x86b300]));
	});
});

describe('画面の外の箱', () => {
	test('描き終わるまで待ち、明るいテーマの色を当て、終わったら片付ける', async () => {
		const seenStill: boolean[] = [];
		const Slow = defineComponent({
			setup() {
				const still = useMechStill();
				seenStill.push(still != null);
				const done = ref(false);
				const release = still!.hold();
				window.setTimeout(() => {
					done.value = true;
					nextTick(release);
				}, 50);
				return () => h('p', done.value ? 'done' : 'wait');
			},
		});
		const result = await withStillComponent(Slow, {}, {}, async (box) => {
			expect(box.isConnected).toBe(true);
			expect(box.style.getPropertyValue('--MI_THEME-accent')).toBe('rgb(134, 179, 0)');
			return box.textContent;
		});
		expect(result).toBe('done');
		expect(seenStill).toEqual([true]);
		expect(window.document.body.children.length).toBe(0);
	});

	test('別のファイルの部品（入れ子も）が届くまで待つ', async () => {
		const later = (component: object) => defineAsyncComponent(() => new Promise<never>(resolve => window.setTimeout(() => resolve(component as never), 40)));
		const Inner = later(defineComponent({ render: () => h('b', 'inner') }));
		const Outer = later(defineComponent({ render: () => h('p', ['outer ', h(Inner)]) }));
		expect(await withStillComponent(Outer, {}, {}, async box => box.textContent)).toBe('outer inner');
	});

	test('独自の MFM の部品は、読み込み中の箱を画像にせず、届くまで待つ', async () => {
		const Later = defineMfmComponent(() => new Promise(resolve => window.setTimeout(() => resolve({ render: () => h('b', 'figure') }), 60)));
		const root = window.document.createElement('div');
		const app = createApp({ render: () => h('p', [h(Later)]) });
		app.mount(root);
		await nextTick();
		expect(root.querySelector('[aria-busy]')).not.toBeNull();
		expect(hasUnloadedComponent(root)).toBe(true);
		app.unmount();
		const Again = defineMfmComponent(() => new Promise(resolve => window.setTimeout(() => resolve({ render: () => h('b', 'figure') }), 60)));
		expect(await withStillComponent({ render: () => h('p', [h(Again)]) }, {}, {}, async box => [box.textContent, box.querySelector('[aria-busy]')])).toEqual(['figure', null]);
	});

	test('独自の MFM の部品が読めなかったら、「読み込めません」の表示を画像にせず、時間切れも待たずに failed', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const use = vi.fn(async () => 'x');
		for (const define of [defineMfmComponent, defineAsyncComponent]) {
			const Missing = define(() => new Promise((_, reject) => window.setTimeout(() => reject(new Error('404')), 30)));
			const start = performance.now();
			expect(await withStillComponent({ render: () => h('p', [h(Missing)]) }, {}, { timeout: 5000 }, use)).toEqual({ error: 'failed' });
			expect(performance.now() - start).toBeLessThan(2000);
		}
		expect(use).not.toHaveBeenCalled();
		expect(window.document.body.children.length).toBe(0);
	});

	test('終わらない部品は時間切れ、投げた部品と欠けた図は failed、中止も片付ける', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const Never = defineComponent({ setup() { useMechStill()?.hold(); return () => h('p'); } });
		expect(await withStillComponent(Never, {}, { timeout: 60 }, async () => 'x')).toEqual({ error: 'timeout' });
		const Broken = defineComponent({ setup() { throw new Error('test'); } });
		expect(await withStillComponent(Broken, {}, {}, async () => 'x')).toEqual({ error: 'failed' });
		const Missing = defineComponent({ setup() { useMechStill()?.fail(); return () => h('p'); } });
		expect(await withStillComponent(Missing, {}, {}, async () => 'x')).toEqual({ error: 'failed' });
		const controller = new AbortController();
		window.setTimeout(() => controller.abort(), 30);
		expect(await withStillComponent(Never, {}, { signal: controller.signal }, async () => 'x')).toEqual({ error: 'failed' });
		expect(window.document.body.children.length).toBe(0);
	});

	test('1 度に 1 つずつ、頼んだ順に行う。前が失敗しても次は進む', async () => {
		const log: string[] = [];
		const Plain = defineComponent({ render: () => h('p') });
		const run = (name: string, fail = false) => withStillComponent(Plain, {}, {}, async () => {
			log.push(`${name}+`);
			await new Promise(resolve => window.setTimeout(resolve, 20));
			log.push(`${name}-`);
			if (fail) throw new Error('test');
			return name;
		});
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		expect(await Promise.all([run('a'), run('b', true), run('c')])).toEqual(['a', { error: 'failed' }, 'c']);
		expect(log).toEqual(['a+', 'a-', 'b+', 'b-', 'c+', 'c-']);
	});

	test('見えてから計算する部品は、画面の外でも計算を始める', async () => {
		// 交差の知らせは、静止画では使わない
		vi.stubGlobal('IntersectionObserver', class { observe() { throw new Error('observe'); } disconnect() { /* 何もしない */ } });
		const Lazy = defineComponent({
			setup() {
				const el = ref<HTMLElement | null>(null);
				const seen = useSeenOnce(el);
				return () => h('p', { ref: el }, seen.value ? 'seen' : 'pending');
			},
		});
		expect(await withStillComponent(Lazy, {}, {}, async box => box.textContent)).toBe('seen');
		vi.unstubAllGlobals();
	});
});

describe('静止画モードの小物', () => {
	test('hold は 2 回外しても 1 つ分', () => {
		const { still, isIdle } = createMechStill(2);
		const a = still.hold();
		const b = still.hold();
		a();
		a();
		expect(isIdle()).toBe(false);
		b();
		expect(isIdle()).toBe(true);
	});

	test('届いていない部品だけを見分ける（v-if の場所取りは数えない）', async () => {
		let arrive: (c: Component) => void = () => {};
		const Later = defineAsyncComponent(() => new Promise<Component>(resolve => { arrive = resolve; }));
		const Middle = { render: () => h('p', [createCommentVNode(''), h(Later)]) };
		const root = window.document.createElement('div');
		const app = createApp({ render: () => [createCommentVNode(''), h('div', [h(Middle)])] });
		app.mount(root);
		expect(hasUnloadedComponent(root)).toBe(true);
		arrive({ render: () => [h('b', 'x'), createCommentVNode('')] });
		await new Promise(resolve => window.setTimeout(resolve, 0));
		await nextTick();
		expect(root.textContent).toBe('x');
		expect(hasUnloadedComponent(root)).toBe(false);
		app.unmount();
	});

	test('スライダーと操作のボタンを消し、値・選ばれた表示の名前・図を包むボタンは残す', () => {
		const root = window.document.createElement('div');
		root.innerHTML = `
			<label><span>a</span><input type="range"><span id="value">5 mm</span></label>
			<span id="tabs"><button aria-pressed="false">x</button><button aria-pressed="true" id="on">y</button></span>
			<span id="play"><button>play</button><button>reset</button></span>
			<span id="mixed"><button aria-pressed="true" id="flip">flip</button><button>reset</button><b>1/8</b></span>
			<button id="figure"><svg></svg></button>`;
		hideStillControls(root);
		const shown = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!.style.display !== 'none';
		expect(root.querySelector<HTMLElement>('input')!.style.display).toBe('none');
		expect(shown('value')).toBe(true);
		expect(shown('tabs')).toBe(true);
		expect(shown('on')).toBe(true);
		expect(root.querySelector<HTMLElement>('#tabs button')!.style.display).toBe('none');
		expect(shown('play')).toBe(false);
		expect(shown('mixed')).toBe(true);
		expect(shown('flip')).toBe(false);
		expect(shown('figure')).toBe(true);
	});
});

describe('写すときの読み替え', () => {
	test('color(srgb …) を rgba にし、ほかの形はそのまま', () => {
		expect(normalizeColor('color(srgb 1 0.5 0 / 0.2)')).toBe('rgba(255, 128, 0, 0.2)');
		expect(normalizeColor('color(srgb 0 0 1)')).toBe('rgba(0, 0, 255, 1)');
		expect(normalizeColor('rgb(1, 2, 3)')).toBe('rgb(1, 2, 3)');
	});

	test('擬似要素の文字', () => {
		expect(pseudoText('"\uea06"')).toBe('\uea06');
		expect(pseudoText('"\\ea06"')).toBe('\uea06');
		expect(pseudoText('"a\\"b"')).toBe('a"b');
		for (const none of ['none', 'normal', '""', 'counter(x)']) expect(pseudoText(none)).toBeNull();
	});

	test('SVG は、画素の大きさと元の viewBox を持つ、それだけで開ける文になる', () => {
		const host = window.document.createElement('div');
		host.innerHTML = '<svg class="x" viewBox="0 0 30 20"><path class="y" d="M0 0L1 1"/></svg>';
		window.document.body.append(host);
		const { markup } = standaloneSvg(host.querySelector('svg')!, 300, 200, 2);
		const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
		expect([parsed.getAttribute('width'), parsed.getAttribute('height')]).toEqual(['600', '400']);
		expect(markup).toContain('viewBox="0 0 30 20"');
		expect(markup).not.toContain('class=');
		// 画面の側は変えない
		expect(host.querySelector('path')!.getAttribute('class')).toBe('y');
	});
});
