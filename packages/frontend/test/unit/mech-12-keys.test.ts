/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 図の上のキー操作が、ノートのホットキー（Enter で開閉、矢印で前後のノートへ）に届かないこと

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { defineComponent, h, nextTick } from 'vue';
import type { Component } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkCaeView from '@/components/MkCaeView.vue';
import MkMediaCae from '@/components/MkMediaCae.vue';
import MkMfmArm2 from '@/components/MkMfmArm2.vue';
import MkMfmArm6 from '@/components/MkMfmArm6.vue';
import MkMfmFrame3d from '@/components/MkMfmFrame3d.vue';
import MkMfmRbd from '@/components/MkMfmRbd.vue';
import XMechCae from '@/pages/mech-cae.vue';
import { buildMesh } from '@/utility/cae-mesh.js';
import { parseCaeMfm } from '@/utility/cae-presets.js';

/** 親（ノートの代わり）に届いたキーを控える */
async function draw(component: Component, props: Record<string, unknown>) {
	const reached: string[] = [];
	const Parent = defineComponent({
		render: () => h('div', { onKeydown: (ev: KeyboardEvent) => reached.push(ev.key) }, [h(component, props)]),
	});
	const r = render(Parent, { global: { directives, components } });
	for (let i = 0; i < 6; i++) await nextTick();
	return { container: r.container, reached };
}

/** 見張り始めたらすぐに、見えたと知らせる */
class VisibleObserver {
	constructor(private cb: (entries: { isIntersecting: boolean; target: Element }[]) => void) {}
	observe(target: Element) { this.cb([{ isIntersecting: true, target }]); }
	unobserve() {}
	disconnect() {}
}

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

beforeEach(() => {
	vi.stubGlobal('IntersectionObserver', VisibleObserver);
	vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('図の上のキー', () => {
	test.each([
		['arm2', MkMfmArm2, 'L1=1 L2=0.8 x=1.2 y=0.6'],
		['arm6', MkMfmArm6, 'x=0.5 y=0.2 z=0.6 pitch=90'],
		['frame3d', MkMfmFrame3d, 'cantilever L=3 P=10'],
	] as [string, Component, string][])('%s: Enter と矢印は届かず、Tab と Esc は届く', async (_name, component, source) => {
		const { container, reached } = await draw(component, { source });
		const figure = await vi.waitFor(() => {
			const el = container.querySelector('svg[role="application"]');
			expect(el).not.toBeNull();
			return el!;
		});
		for (const key of ['Enter', ...ARROWS, 'Tab', 'Escape']) await fireEvent.keyDown(figure, { key });
		expect(reached).toEqual(['Tab', 'Escape']);
	});

	test('rbd: 送りのある枠でも同じ', async () => {
		const { container, reached } = await draw(MkMfmRbd, { source: 'series(0.9,0.9,0.9,0.9,0.9,0.9,0.9,0.9,0.9,0.9,0.9,0.9)' });
		const region = await vi.waitFor(() => {
			const el = container.querySelector('[role="region"]');
			expect(el).not.toBeNull();
			return el!;
		});
		for (const key of ['Enter', ...ARROWS, 'Tab']) await fireEvent.keyDown(region, { key });
		expect(reached).toEqual(['Tab']);
	});

	test('CAE の図: 矢印は届かず、Esc は読み取りの点があるときだけ止める', async () => {
		const model = parseCaeMfm('plate-hole w=200 h=100 r=20')!.model;
		const mesh = buildMesh(model);
		const scalar = { values: new Float64Array(mesh.xy.length / 2).fill(1), unit: 'K' };
		for (const [probe, escape] of [[null, ['Escape']], [0, []]] as [number | null, string[]][]) {
			const { container, reached } = await draw(MkCaeView, { model, mesh, scalar, probe });
			const canvas = container.querySelector('canvas[tabindex="0"]')!;
			for (const key of ['Enter', ...ARROWS, 'Escape']) await fireEvent.keyDown(canvas, { key });
			expect(reached).toEqual(escape);
			cleanup();
		}
	});

	test('ダウンロードのリンクの Enter は、リンクの既定の動作を残して届かない', async () => {
		const { container, reached } = await draw(MkMediaCae, { media: { url: 'https://example.com/a', name: 'x.mechcae.json', size: 10, isSensitive: false } });
		const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
		container.querySelector('a[download]')!.dispatchEvent(ev);
		expect([ev.defaultPrevented, reached]).toEqual([false, []]);
	});
});

describe('CAE の編集ページ', () => {
	test('材料を選んでも、押したボタンに焦点が残る', async () => {
		const { container } = await draw(XMechCae, {});
		const button = [...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find(b => /A6061/.test(b.textContent ?? ''))!;
		button.focus();
		await fireEvent.click(button);
		await nextTick();
		expect(window.document.activeElement).toBe(button);
		expect(button.getAttribute('aria-pressed')).toBe('true');
	});
});

describe('frame3d の反力の表', () => {
	test('丸めの残りは 0 と出す', async () => {
		const { container } = await draw(MkMfmFrame3d, { source: 'nodes=0,0,0;1,1,1 members=1-2 fix=1 load=2:-10,-10,-10' });
		// 計算は 1 つずつ順に始まるので、表が出るまで待つ
		await vi.waitFor(() => expect(container.querySelector('tbody td')).not.toBeNull());
		// 力は部材の向きなので、モーメントは 0
		expect([...container.querySelectorAll('tbody td')].map(e => e.textContent)).toEqual(['10', '10', '10', '0']);
	});
});
