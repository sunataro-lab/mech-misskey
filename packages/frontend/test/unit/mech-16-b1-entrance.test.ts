/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import locales from 'i18n';
import { nextTick, ref } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { updateI18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import MkMechEntrance from '@/components/MkMechEntrance.vue';
import { ENTRANCE_GEAR_SHIFT, entranceGearOutline, entranceGears } from '@/utility/mech-entrance-art.js';

type P = [number, number];

/** 外形の頂点（円弧は端の点だけ）。y は下向き */
const vertices = (path: string): P[] => [...path.matchAll(/(?:[ML] |A \S+ \S+ 0 0 0 )(\S+) (\S+)/g)].map(m => [Number(m[1]), Number(m[2])]);

const inside = (p: P, poly: P[]): boolean => {
	let odd = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [a, b] = [poly[i], poly[j]];
		if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) odd = !odd;
	}
	return odd;
};

const depth = (p: P, poly: P[]): number => Math.min(...poly.map((a, i) => {
	const b = poly[(i + 1) % poly.length];
	const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
	const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}));

describe('歯車の列', () => {
	const layouts = [
		[{ z: 14, direction: -40 }, { z: 18, direction: 50 }],
		[{ z: 14, direction: -12 }, { z: 18, direction: 170 }],
	];

	test('歯数の比のとおりの速さで、逆に回る', () => {
		const [main, a, b] = entranceGears(layouts[0]);
		expect(main.z).toBe(28);
		expect(a.period).toBeCloseTo(-main.period / 2, 9);
		expect(b.period).toBeCloseTo(-main.period * 18 / 28, 9);
	});

	test.each(layouts)('どの角度まで回しても、かみ合う歯どうしが重ならない（%o、%o）', (...small) => {
		const gears = entranceGears(small);
		for (let step = 0; step < 9; step++) {
			const time = step * 0.37; // 秒。1 歯分（2.5 秒）より細かく刻む
			const placed = gears.map((g) => {
				// CSS の rotate は時計回りが正なので、反時計回りが正の角度から引く
				const rotation = g.rotation - 2 * Math.PI * time / g.period;
				return vertices(entranceGearOutline(g.z, rotation).replace(/([MLA]) ?/g, '$1 ')).map(([x, y]): P => [x + g.x, y + g.y]);
			});
			for (const other of [1, 2]) {
				const overlaps = [
					...placed[other].filter(p => Math.hypot(p[0], p[1]) < 15.5 && inside(p, placed[0])).map(p => depth(p, placed[0])),
					...placed[0].filter(p => inside(p, placed[other])).map(p => depth(p, placed[other])),
				];
				expect(Math.max(0, ...overlaps)).toBeLessThan(0.03);
				// 離れてもいない: 小さい歯車の歯先が、大きい歯車の歯先円の内側まで入っている
				expect(Math.min(...placed[other].map(p => Math.hypot(p[0], p[1])))).toBeLessThan(28 / 2 + 1 + ENTRANCE_GEAR_SHIFT - 1.5);
			}
		}
	});
});

let reduced = false;
let narrow = false;
let observed: ((entries: { isIntersecting: boolean }[]) => void)[] = [];

function mount() {
	return render(MkMechEntrance, { global: { directives, components } });
}

type Style = Record<string, string>;
const classes = (container: Element) => (container.firstElementChild as HTMLElement).className;
const isMoving = (c: Element) => /moving/.test(classes(c));
const isPaused = (c: Element) => /paused/.test(classes(c));

describe('入口の場面', () => {
	beforeEach(() => {
		reduced = false;
		narrow = false;
		observed = [];
		window.localStorage.removeItem('miux:mechEntranceMotion');
		(prefer.r as Record<string, unknown>).animation = ref(true);
		const en = structuredClone(locales['en-US']) as unknown as { _mech: Record<string, Style> };
		en._mech._entrance = { play: 'play', pause: 'pause' };
		updateI18n(en as never);
		vi.stubGlobal('matchMedia', (q: string) => ({
			matches: /reduced-motion/.test(q) ? reduced : /1200px/.test(q) ? narrow : false,
			addEventListener: () => {}, removeEventListener: () => {},
		}));
		vi.stubGlobal('IntersectionObserver', class {
			constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { observed.push(cb); }
			observe() {}
			disconnect() {}
		});
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		updateI18n(locales['en-US']);
	});

	test('ふつうは動く。設定か端末で動きを減らしていれば動かない', () => {
		const a = mount();
		expect([isMoving(a.container), isPaused(a.container)]).toEqual([true, false]);
		cleanup();
		reduced = true;
		const b = mount();
		expect([isMoving(b.container), isPaused(b.container)]).toEqual([false, true]);
		cleanup();
		reduced = false;
		(prefer.r as Record<string, unknown>).animation = ref(false);
		const c = mount();
		expect([isMoving(c.container), isPaused(c.container)]).toEqual([false, true]);
	});

	test('押した選択を端末に残し、次からは設定より優先する', async () => {
		reduced = true;
		const a = mount();
		await fireEvent.click(a.getByRole('button', { name: 'play' }));
		expect(isMoving(a.container)).toBe(true);
		expect(window.localStorage.getItem('miux:mechEntranceMotion')).toBe('on');
		cleanup();
		const b = mount();
		expect(isMoving(b.container)).toBe(true);
		await fireEvent.click(b.getByRole('button', { name: 'pause' }));
		expect(window.localStorage.getItem('miux:mechEntranceMotion')).toBe('off');
		cleanup();
		reduced = false;
		expect(isMoving(mount().container)).toBe(false);
	});

	test('端末の設定が変わって動き出したときも、ロケットはその場から飛び立つ', async () => {
		reduced = true;
		let change = () => {};
		vi.stubGlobal('matchMedia', (q: string) => ({
			get matches() { return /reduced-motion/.test(q) && reduced; },
			addEventListener: (_: string, cb: () => void) => { if (/reduced-motion/.test(q)) change = cb; }, removeEventListener: () => {},
		}));
		const { container } = mount();
		expect(container.querySelector('[class*=takeoff]')).toBeNull();
		reduced = false;
		change();
		await nextTick();
		expect(isMoving(container)).toBe(true);
		expect(container.querySelector('[class*=takeoff]')).not.toBeNull();
	});

	test('画面が隠れたとき、帯が画面の外に出たときは止める', async () => {
		narrow = true;
		const { container, queryByRole } = mount();
		const visibility = vi.spyOn(window.document, 'visibilityState', 'get');
		visibility.mockReturnValue('hidden');
		window.document.dispatchEvent(new Event('visibilitychange'));
		await nextTick();
		expect(isPaused(container)).toBe(true);
		visibility.mockReturnValue('visible');
		window.document.dispatchEvent(new Event('visibilitychange'));
		await nextTick();
		expect(isPaused(container)).toBe(false);
		observed[0]([{ isIntersecting: false }]);
		await nextTick();
		expect(isPaused(container)).toBe(true);
		expect(queryByRole('button')).toBeNull();
		observed[0]([{ isIntersecting: true }]);
		await nextTick();
		expect(isPaused(container)).toBe(false);
	});

	test('空は 1 分に 1 回だけ計算し直し、消えたらタイマーを片付ける', async () => {
		vi.useFakeTimers({ now: new Date(2026, 5, 21, 12) });
		const { container, unmount } = mount();
		const sky = () => (container.querySelector('[class*=sky]') as HTMLElement).style.backgroundImage;
		const noon = sky();
		expect(noon).toContain('linear-gradient');
		vi.setSystemTime(new Date(2026, 5, 22, 0, 0));
		vi.advanceTimersByTime(59_000);
		await nextTick();
		expect(sky()).toBe(noon);
		vi.advanceTimersByTime(1000);
		await nextTick();
		expect(sky()).not.toBe(noon);
		expect(container.querySelectorAll('circle[fill="#fff"]').length).toBe(80);
		unmount();
		expect(vi.getTimerCount()).toBe(0);
	});

	test('絵は読み上げから隠し、ボタンは隠さない。Enter は外へ届かない', () => {
		const { container, getByRole } = mount();
		for (const svg of container.querySelectorAll('svg')) expect(svg.closest('[aria-hidden=true]')).not.toBeNull();
		const button = getByRole('button');
		expect(button.closest('[aria-hidden=true]')).toBeNull();
		let reached = false;
		container.addEventListener('keydown', () => { reached = true; });
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		expect(reached).toBe(false);
	});
});
