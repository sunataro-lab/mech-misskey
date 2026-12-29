/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 流体の図（格子法の CFD・粒子法）が、テーマの切り替えで塗り直すことと、速さで塗るときに線と粒子へ縁を付けることの試験

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import MkCfdView from '@/components/MkCfdView.vue';
import MkMfmSphView from '@/components/MkMfmSphView.vue';
import MechSph from '@/pages/mech-sph.vue';
import { parseCfd, prepareCfd } from '@/utility/cfd-cases.js';
import type { SphInfo } from '@/utility/sph-cases.js';
import { prefer } from '@/preferences.js';
import { themeManager } from '@/theme.js';

type Op = { op: string; style: string; width: number; pixel?: number[] };

/** 描いた順の記録（色と線の太さ） */
let ops: Op[] = [];
let frames: FrameRequestCallback[] = [];
let now = 0;

function tick(n = 1): void {
	for (let k = 0; k < n; k++) {
		const list = frames;
		frames = [];
		now += 16;
		for (const f of list) f(now);
	}
}

/** 呼ばれたことだけを記録する canvas の代わり */
function fakeContext(): unknown {
	const values: Record<PropertyKey, unknown> = { fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1 };
	return new Proxy(values, {
		get: (_, key) => {
			switch (key) {
				case 'stroke': return () => ops.push({ op: 'stroke', style: String(values.strokeStyle), width: Number(values.lineWidth) });
				case 'fill': return () => ops.push({ op: 'fill', style: String(values.fillStyle), width: 0 });
				case 'fillRect': return () => ops.push({ op: 'fillRect', style: String(values.fillStyle), width: 0 });
				case 'createImageData': return (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) });
				case 'putImageData': return (img: { data: Uint8ClampedArray }) => ops.push({ op: 'field', style: '', width: 0, pixel: [...img.data.slice(0, 3)] });
				default: return key in values ? values[key] : () => {};
			}
		},
	});
}

const root = window.document.documentElement;
const settings = prefer.s as unknown as Record<string, unknown>;

function setTheme(panel: string, fg: string, divider: string): void {
	root.style.setProperty('--MI_THEME-panel', panel);
	root.style.setProperty('--MI_THEME-fg', fg);
	root.style.setProperty('--MI_THEME-divider', divider);
}

beforeEach(() => {
	ops = [];
	frames = [];
	now = 0;
	setTheme('#ffffff', '#444444', '#cccccc');
	settings.animation = true;
	settings.animatedMfm = true;
	// happy-dom は親の要素の CSS 変数を子に伝えないので、根元の値を返す
	vi.stubGlobal('getComputedStyle', () => root.style);
	vi.stubGlobal('ResizeObserver', class {
		observe() {}
		unobserve() {}
		disconnect() {}
	});
	vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
	vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => frames.push(cb));
	vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { frames = []; });
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(fakeContext as never);
});

afterEach(() => {
	cleanup();
	root.removeAttribute('style');
	delete settings.animation;
	delete settings.animatedMfm;
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const { info, snapshot } = prepareCfd(parseCfd('cylinder re=100 res=8 t=5')!)!;

function cfd(props: { show: 'vort' | 'speed'; streamlines?: boolean; particles?: boolean; running?: boolean }) {
	const r = render(MkCfdView, { props: { info, snapshot, ...props } });
	tick(2);
	return r;
}

const WHITE = 'rgb(255,255,255)';
const DARK = 'rgb(34,34,34)';

describe('CFD の図', () => {
	test('テーマを変えると、渦度 0 の色と線の色を読み直して塗り直す', () => {
		cfd({ show: 'vort', streamlines: true });
		// 流れの左上の格子は一様な流れで渦度 0 なので、パネルの色
		expect(ops.find(o => o.op === 'field')!.pixel).toEqual([255, 255, 255]);
		expect(ops.filter(o => o.op === 'stroke').every(o => o.style === '#444444')).toBe(true);
		ops = [];
		tick(2);
		expect(ops).toEqual([]);
		setTheme('#222222', '#dddddd', '#555555');
		themeManager.emit('themeChanged');
		tick(2);
		expect(ops.find(o => o.op === 'field')!.pixel).toEqual([34, 34, 34]);
		const strokes = ops.filter(o => o.op === 'stroke');
		expect(strokes.length).toBeGreaterThan(0);
		expect(strokes.every(o => o.style === '#dddddd')).toBe(true);
	});

	test('消えたあとは、テーマを変えても描かない', () => {
		const r = cfd({ show: 'vort' });
		r.unmount();
		frames = [];
		themeManager.emit('themeChanged');
		expect(frames).toHaveLength(0);
	});

	test('画面から外れている間は描かず、色の控えも作らない', () => {
		const r = cfd({ show: 'vort' });
		const box = r.container.firstElementChild!;
		box.remove();
		ops = [];
		themeManager.emit('themeChanged');
		tick(2);
		expect(ops).toEqual([]);
		r.container.append(box);
		setTheme('#222222', '#dddddd', '#555555');
		themeManager.emit('themeChanged');
		tick(2);
		expect(ops.find(o => o.op === 'field')!.pixel).toEqual([34, 34, 34]);
	});

	test('速さで塗るときは、流線の下にパネルの色の太い線を先に引く。渦度では引かない', () => {
		cfd({ show: 'speed', streamlines: true });
		const [halo, line] = ops.filter(o => o.op === 'stroke');
		expect(halo.style).toBe(WHITE);
		expect(line.style).toBe('#444444');
		expect(halo.width).toBeGreaterThan(2 * line.width);
		cleanup();
		ops = [];
		cfd({ show: 'vort', streamlines: true });
		expect(ops.filter(o => o.op === 'stroke').some(o => o.style === WHITE)).toBe(false);
	});

	test('速さで塗るときの粒子は、縁のあとに中を塗る。縁の色もテーマに合わせる', () => {
		setTheme('#222222', '#dddddd', '#555555');
		cfd({ show: 'speed', particles: true, running: true });
		ops = [];
		tick(1);
		expect(ops.map(o => [o.op, o.style])).toEqual([['stroke', DARK], ['fill', '#dddddd']]);
		cleanup();
		cfd({ show: 'vort', particles: true, running: true });
		ops = [];
		tick(1);
		expect(ops.map(o => [o.op, o.style])).toEqual([['fill', '#dddddd']]);
	});
});

describe('粒子法の図', () => {
	test('テーマを変えると、壁の色を読み直して塗り直す', () => {
		const sph = { view: { x0: 0, x1: 1, y0: 0, y1: 1 }, dx: 0.1, walls: new Float32Array([0.5, 0.5]) } as unknown as SphInfo;
		const r = render(MkMfmSphView, { props: { info: sph, snapshot: null, colorMax: 1 } });
		tick();
		expect(ops.map(o => o.style)).toEqual(['#cccccc']);
		ops = [];
		setTheme('#222222', '#dddddd', '#555555');
		themeManager.emit('themeChanged');
		tick();
		expect(ops.map(o => o.style)).toEqual(['#555555']);
		r.unmount();
		frames = [];
		themeManager.emit('themeChanged');
		expect(frames).toHaveLength(0);
	});

	test('粒子法の工房も、テーマを変えると描き直しを頼み、離れたら頼まない', async () => {
		const r = render(MechSph, { global: { directives, components, stubs: { PageWithHeader: { template: '<div><slot/></div>' } } } });
		await nextTick();
		tick(2);
		frames = [];
		themeManager.emit('themeChanged');
		expect(frames).toHaveLength(1);
		r.unmount();
		frames = [];
		themeManager.emit('themeChanged');
		expect(frames).toHaveLength(0);
	});
});
