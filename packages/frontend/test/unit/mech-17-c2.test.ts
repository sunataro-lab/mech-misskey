/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ゲーム・砂場・パズルの画面（Mech-Misskey で追加）の試験。2 つの画面のキー、端末に書けないとき、着陸の当たり、読めなかったときの表示

import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import type { Component } from 'vue';
import type { LanderState, Terrain } from '@/utility/lander-game.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkMechBridgePuzzle from '@/components/MkMechBridgePuzzle.vue';
import MkMechDragGame from '@/components/MkMechDragGame.vue';
import MkMechDragPuzzle from '@/components/MkMechDragPuzzle.vue';
import MkMechLaminatePuzzle from '@/components/MkMechLaminatePuzzle.vue';
import MkMechLanderGame from '@/components/MkMechLanderGame.vue';
import MkMechLanderPuzzle from '@/components/MkMechLanderPuzzle.vue';
import MkMechOrbitGame from '@/components/MkMechOrbitGame.vue';
import MkMechOrbitPuzzle from '@/components/MkMechOrbitPuzzle.vue';
import XDynamics from '@/pages/mech-dynamics.vue';
import XPuzzle from '@/pages/mech-puzzle.vue';
import XSandbox from '@/pages/mech-sandbox.vue';
import { bridgeToSave } from '@/utility/bridge.js';
import { defineMfmComponent } from '@/utility/define-mfm-component.js';
import { GEAR_PUZZLES } from '@/utility/gear-puzzles.js';
import { SANDBOX_LIMITS } from '@/utility/gear-sandbox.js';
import { LANDER, groundHeight, initialState, makeTerrain, step } from '@/utility/lander-game.js';
import { LANDER_PUZZLES } from '@/utility/lander-puzzles.js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';
import { miLocalStorage } from '@/local-storage.js';
import { i18n } from '@/i18n.js';
import 'intersection-observer';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), toast }));

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

const global = { directives, components };

/** 端末の容量がいっぱい */
function fillStorage(isFull: (key: string) => boolean = () => true) {
	const real = miLocalStorage.setItem;
	return vi.spyOn(miLocalStorage, 'setItem').mockImplementation((key, value) => {
		if (isFull(key)) throw new DOMException('full', 'QuotaExceededError');
		real(key, value);
	});
}

/** 部品の中で投げられて、受けられなかった例外を集める */
function watchConsole(): string[] {
	const found: string[] = [];
	const note = (...args: unknown[]) => {
		const text = args.map(a => a instanceof Error ? `${a.name}: ${a.message}` : String(a)).join(' ');
		if (/Unhandled error|QuotaExceeded|is not a function|is not defined/.test(text)) found.push(text.slice(0, 200));
	};
	vi.spyOn(console, 'warn').mockImplementation(note);
	vi.spyOn(console, 'error').mockImplementation(note);
	return found;
}

function button(root: Element, label: string): HTMLButtonElement {
	const b = [...root.querySelectorAll('button')].find(x => x.textContent?.trim() === label || x.getAttribute('aria-label') === label);
	if (b == null) throw new Error(`button not found: ${label}`);
	return b;
}

function key(type: 'keydown' | 'keyup', init: KeyboardEventInit, on: EventTarget = window.document.body): KeyboardEvent {
	const ev = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
	on.dispatchEvent(ev);
	return ev;
}

beforeEach(() => {
	window.localStorage.clear();
	toast.mockReset();
	Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	window.document.body.innerHTML = '';
});

const GEARS = 'miux:mechSandbox';
/** 保存した歯車の数 */
const savedGears = () => (JSON.parse(window.localStorage.getItem(GEARS) ?? '{"parts":[]}') as { parts: unknown[] }).parts.length;
/** 図の歯車の数 */
const gears = (root: Element) => root.querySelectorAll('svg[role="application"] g[transform^="translate"] > path').length;

/** 歯車を 1 つ、方眼の (x, 0) に置く */
async function placeGear(root: Element, right: number) {
	await fireEvent.click(button(root, i18n.ts._mech._sandbox.toolGear));
	const svg = root.querySelector('svg[role="application"]')!;
	for (let i = 0; i <= right; i++) await fireEvent.keyDown(svg, { key: 'ArrowRight', shiftKey: true });
	await fireEvent.keyDown(svg, { key: 'Enter' });
	await fireEvent.blur(svg);
}

describe('キーを受けるのは、最後に触った 1 つの画面だけ', () => {
	test('歯車の砂場を 2 つ開いたとき', async () => {
		const a = render(XSandbox, { global });
		const b = render(XSandbox, { global });
		await placeGear(a.container, 1);
		await placeGear(b.container, 1);
		expect([gears(a.container), gears(b.container)]).toEqual([1, 1]);
		key('keydown', { key: 'z', ctrlKey: true });
		await nextTick();
		expect([gears(a.container), gears(b.container)]).toEqual([1, 0]);
		await fireEvent.pointerDown(a.container.querySelector('svg[role="application"]')!, { button: 2 });
		key('keydown', { key: 'y', ctrlKey: true });
		key('keydown', { key: 'z', ctrlKey: true });
		await nextTick();
		expect([gears(a.container), gears(b.container)]).toEqual([0, 0]);
		// 閉じたら、残った画面が受ける
		a.unmount();
		key('keydown', { key: 'y', ctrlKey: true });
		await nextTick();
		expect(gears(b.container)).toBe(1);
	});

	test('歯車の砂場と力学の砂場', async () => {
		const gear = render(XSandbox, { global });
		await placeGear(gear.container, 1);
		const dyn = render(XDynamics, { global });
		const moon = dyn.container.querySelector('[data-gravity="moon"]')!;
		await fireEvent.click(moon);
		const undo = dyn.container.querySelector<HTMLButtonElement>('button:has(.ti-arrow-back-up)')!;
		expect(undo.disabled).toBe(false);
		key('keydown', { key: 'z', ctrlKey: true });
		await nextTick();
		expect([gears(gear.container), undo.disabled]).toEqual([1, true]);
		await fireEvent.focusIn(gear.container.querySelector('svg[role="application"]')!);
		key('keydown', { key: 'z', ctrlKey: true });
		await nextTick();
		expect(gears(gear.container)).toBe(0);
	});

	test('選ぶ欄にフォーカスがあるときの Delete では、砂場の部品を消さない', async () => {
		const { container } = render(XSandbox, { global });
		await placeGear(container, 1);
		const select = window.document.body.appendChild(window.document.createElement('select'));
		key('keydown', { key: 'Delete' }, select);
		await nextTick();
		expect(gears(container)).toBe(1);
		key('keydown', { key: 'Delete' });
		await nextTick();
		expect(gears(container)).toBe(0);
	});

	test('着陸のゲームと歯車の砂場: 砂場を触ったらゲームは受けず、押していたキーを離したら回転と全開は戻る', async () => {
		const t = i18n.ts._mech._landerGame;
		const game = render(MkMechLanderGame, { global, props: { seed: '42', body: 'moon' } });
		await fireEvent.click(button(game.container, t.start));
		expect(key('keydown', { key: 'a' }).defaultPrevented).toBe(true);
		expect(key('keydown', { key: ' ' }).defaultPrevented).toBe(true);
		await nextTick();
		const pressed = () => [t.left, t.boost].map(l => button(game.container, l).getAttribute('aria-pressed'));
		expect(pressed()).toEqual(['true', 'true']);

		const gear = render(XSandbox, { global });
		await placeGear(gear.container, 1);
		// 砂場を開いたあとは、砂場が受ける
		expect(key('keydown', { key: 'ArrowUp' }).defaultPrevented).toBe(false);
		key('keydown', { key: 'z', ctrlKey: true });
		key('keyup', { key: 'a' });
		key('keyup', { key: ' ' });
		await nextTick();
		expect(gears(gear.container)).toBe(0);
		expect(pressed()).toEqual(['false', 'false']);

		// ゲームを触ると、ゲームに戻る
		await fireEvent.pointerDown(game.container.querySelector('canvas')!);
		expect(key('keydown', { key: 'ArrowUp' }).defaultPrevented).toBe(true);
		key('keydown', { key: 'y', ctrlKey: true });
		await nextTick();
		expect(gears(gear.container)).toBe(0);
	});

	test('着陸のゲームを 2 つ開いたとき。フォーカスのある画面は、触り直さなくても受ける', async () => {
		const t = i18n.ts._mech._landerGame;
		const open = async () => {
			const r = render(MkMechLanderGame, { global, props: { seed: '42', body: 'moon' } });
			await fireEvent.click(button(r.container, t.start));
			return r;
		};
		const a = await open();
		const b = await open();
		const turning = () => [a, b].map(r => button(r.container, t.left).getAttribute('aria-pressed'));
		key('keydown', { key: 'ArrowLeft' });
		await nextTick();
		expect(turning()).toEqual(['false', 'true']);
		key('keyup', { key: 'ArrowLeft' });
		key('keydown', { key: 'ArrowLeft' }, button(a.container, t.pause));
		await nextTick();
		expect(turning()).toEqual(['true', 'false']);
	});

	test('軌道とギア比のゲーム: 使わない画面はキーの伝わりも止めない', async () => {
		const orbit = render(MkMechOrbitGame, { global });
		await fireEvent.click(button(orbit.container, i18n.ts._mech._orbitGame.launch));
		expect(key('keydown', { key: 'd' }).defaultPrevented).toBe(true);
		key('keyup', { key: 'd' });
		const drag = render(MkMechDragGame, { global, props: {} });
		// 開いたほうが受ける。まだ走らせていないので、キーは使わない
		expect(key('keydown', { key: 'd' }).defaultPrevented).toBe(false);
		await fireEvent.click(button(drag.container, i18n.ts._mech._drag._game.manual));
		await fireEvent.click(button(drag.container, i18n.ts._mech._drag._game.start));
		expect(key('keydown', { key: 'w' }).defaultPrevented).toBe(true);
		await fireEvent.focusIn(orbit.container.querySelector('button')!);
		expect(key('keydown', { key: 'w' }).defaultPrevented).toBe(false);
		expect(key('keydown', { key: 'd' }).defaultPrevented).toBe(true);
	});
});

describe('端末に書けないとき', () => {
	test('歯車の砂場: 読めない保存を移せなくてもページは開き、知らせは開いたときと、はじめに保存できなかったときの 1 回ずつ。移せるまで上書きしない', async () => {
		window.localStorage.setItem(GEARS, '{"broken');
		const full = fillStorage(k => k === 'miux:mechSandboxUnreadable');
		const problems = watchConsole();
		const { container } = render(XSandbox, { global });
		expect(toast.mock.calls).toEqual([[i18n.ts._mech._storage.notSaved]]);
		await placeGear(container, 1);
		await placeGear(container, 6);
		expect(gears(container)).toBe(2);
		expect(toast.mock.calls).toEqual([[i18n.ts._mech._storage.notSaved], [i18n.ts._mech._storage.notSaved]]);
		expect(window.localStorage.getItem(GEARS)).toBe('{"broken');
		expect(problems).toEqual([]);
		full.mockRestore();
		key('keydown', { key: 'z', ctrlKey: true });
		await nextTick();
		expect(window.localStorage.getItem('miux:mechSandboxUnreadable')).toBe('{"broken');
		expect(savedGears()).toBe(1);
	});

	test('歯車の砂場: 保存できなくても続けられ、保存できたあとにまた書けなくなったら、もう一度知らせる', async () => {
		const problems = watchConsole();
		let full = fillStorage();
		const { container } = render(XSandbox, { global });
		await placeGear(container, 1);
		await placeGear(container, 6);
		expect([gears(container), toast.mock.calls.length]).toEqual([2, 1]);
		full.mockRestore();
		key('keydown', { key: 'z', ctrlKey: true });
		expect(savedGears()).toBe(1);
		full = fillStorage();
		key('keydown', { key: 'y', ctrlKey: true });
		await nextTick();
		expect([gears(container), toast.mock.calls.length]).toEqual([2, 2]);
		expect(problems).toEqual([]);
	});

	test('歯車の砂場: 範囲を外れて保存できない形は、容量ではなく形のこととして知らせる', async () => {
		const { container } = render(XSandbox, { global });
		const limits = SANDBOX_LIMITS as unknown as { module: number[] };
		const { module } = limits;
		limits.module = [10, 20];
		try {
			await placeGear(container, 6);
		} finally {
			limits.module = module;
		}
		expect([gears(container), savedGears()]).toEqual([1, 0]);
		expect(toast.mock.calls).toEqual([[i18n.ts._mech._sandbox.notSaved]]);
	});

	test('歯車のパズル: 記録を残せなくても、解けた知らせが出る', async () => {
		const problems = watchConsole();
		const set = fillStorage();
		const t = i18n.ts._mech._sandbox;
		// 図の大きさが 0 だと、当たりの幅が広すぎて歯車の軸ばかりに当たる
		for (const k of ['clientWidth', 'clientHeight'] as const) vi.spyOn(HTMLElement.prototype, k, 'get').mockReturnValue(600);
		const { container } = render(XSandbox, { global, props: { puzzle: 'planetary' } });
		// 内歯車を止めると解ける。遊星歯車の間を通って、真ん中から左へ内歯車に当たるまで十字を動かして選ぶ
		const svg = container.querySelector('svg[role="application"]')!;
		const brake = () => [...container.querySelectorAll('span')].findLast(e => e.textContent?.trim() === t.brake);
		for (let i = 0; i < 40 && brake() == null; i++) {
			await fireEvent.keyDown(svg, { key: 'ArrowLeft' });
			if (i > 10) await fireEvent.keyDown(svg, { key: 'Enter' });
		}
		await fireEvent.click(brake()!);
		await nextTick();
		expect(set.mock.calls.map(c => c[0])).toEqual(['miux:mechGearPuzzle']);
		expect([...container.querySelectorAll<HTMLElement>('[aria-hidden]')].find(e => e.textContent?.includes(t.solved))?.style.visibility).toBe('visible');
		expect(problems).toEqual([]);
	});

	test('橋: 下書きを保存できない知らせは 1 回。合格の結果と車の絵は出る', async () => {
		// 6 m の道路 1 本で渡れる
		window.localStorage.setItem('miux:mechBridgeDraft:first', bridgeToSave({ nodes: [[0, 0], [6, 0]], members: [{ a: 0, b: 1, mat: 'road' }] }));
		const problems = watchConsole();
		fillStorage();
		const { container } = render(MkMechBridgePuzzle, { global, props: { index: 0 } });
		const t = i18n.ts._mech._bridgePuzzle;
		await fireEvent.click(button(container, t.run));
		expect(container.textContent).toContain(t.starred);
		expect(toast).not.toHaveBeenCalled();
		await fireEvent.click(button(container, t.reset));
		await fireEvent.click(button(container, t.undo));
		expect(toast.mock.calls).toEqual([[i18n.ts._mech._storage.notSaved]]);
		expect(problems).toEqual([]);
	});

	test('積層・軌道・着陸のパズル: 記録を残せなくても、解けた結果が出て例外は起きない', async () => {
		const problems = watchConsole();
		const set = fillStorage();

		// 一方向に引くだけの問題は 0° を 3 層
		const laminate = render(MkMechLaminatePuzzle, { global, props: { index: 0 } });
		for (let i = 0; i < 3; i++) await fireEvent.click(button(laminate.container, i18n.tsx._mech._laminatePuzzle.add({ a: '0°' })));
		expect(laminate.container.textContent).toContain(i18n.ts._mech._laminatePuzzle.starred);

		// 1 回の噴射で遠点を上げる問題は、手がかりの 2 つの速さの差
		const orbit = render(MkMechOrbitPuzzle, { global, props: { index: 2 } });
		const [now, need] = [...orbit.container.querySelectorAll('b')].map(b => parseFloat(b.textContent ?? ''));
		await fireEvent.update(orbit.container.querySelector('input')!, (need - now).toFixed(1));
		await waitFor(() => expect(orbit.container.textContent).toContain(i18n.ts._mech._orbitPuzzle.starred));

		const lander = await flyLander();
		expect(lander.container.textContent).toContain(i18n.ts._mech._landerPuzzle.starred);
		expect(set.mock.calls.map(c => c[0])).toEqual(expect.arrayContaining(['miux:mechLaminatePuzzleStar', 'miux:mechOrbitPuzzleStar', 'miux:mechLanderPuzzleStar']));
		expect(problems).toEqual([]);
	});
});

/** 着陸の 1 問目に、解き方の例を入れて飛ばす */
async function flyLander() {
	const r = render(MkMechLanderPuzzle, { global, props: { index: 0 } });
	const inputs = [...r.container.querySelectorAll('input')];
	const values = LANDER_PUZZLES[0].plan.flatMap(s => [s.height, s.throttle, s.angle]);
	expect(inputs).toHaveLength(values.length);
	for (const [i, v] of values.entries()) await fireEvent.update(inputs[i], v.toString());
	await fireEvent.click(button(r.container, i18n.ts._mech._landerPuzzle.fly));
	return r;
}

describe('同じ結果が続いたとき', () => {
	/** aria-live の中で、足された要素の数（読み上げられるのは足された文だけ） */
	async function added(root: Element, press: () => Promise<unknown>): Promise<number> {
		let n = 0;
		const observer = new MutationObserver(records => { n += records.reduce((sum, r) => sum + r.addedNodes.length, 0); });
		for (const el of root.querySelectorAll('[aria-live]')) observer.observe(el, { childList: true });
		await press();
		await new Promise(resolve => window.setTimeout(resolve, 0));
		observer.disconnect();
		return n;
	}

	test('着陸のパズルの「飛ばす」', async () => {
		const { container } = await flyLander();
		expect(await added(container, () => fireEvent.click(button(container, i18n.ts._mech._landerPuzzle.fly)))).toBeGreaterThan(0);
	});

	test('ギア比のパズルの「走らせる」', async () => {
		const { container } = render(MkMechDragPuzzle, { global, props: { index: 0 } });
		const run = () => fireEvent.click(button(container, i18n.ts._mech._drag._puzzle.run));
		await run();
		expect(await added(container, run)).toBeGreaterThan(0);
	});
});

describe('着陸: 脚の間の地形の頂点', () => {
	const DX = 12.5;
	/** 平らな地面（100 m）に、x = 1000 m の頂点だけ 110 m の山。両側の傾きは 0.8 */
	const spike: Terrain = { seed: 0, body: 'moon', width: 2000, dx: DX, heights: Array.from({ length: 161 }, (_, i) => i === 80 ? 110 : 100), pads: [] };
	const off = { throttle: 0, turn: 0 };

	function fall(over: Partial<LanderState>, dt?: number): LanderState {
		let s: LanderState = { ...initialState(spike, { x: 1002, y: 113, vx: 0, vy: 0 }), ...over };
		for (let i = 0; i < 2000 && s.status === 'flying'; i++) s = step(s, off, spike, dt);
		return s;
	}

	test('頂点が脚の間に来たら、そこで触れる（両脚が斜面に着くのは 108.4 m）', () => {
		const s = fall({});
		expect(s.status).toBe('crashed');
		expect(s.y).toBeCloseTo(110, 6);
		// 3 m の自由落下: v = √(2·g·3)、g = 1.624 m/s²（刻みの間は直線で結ぶので、少しずれる）
		expect(-(s.impact?.vy ?? 0)).toBeCloseTo(Math.sqrt(2 * 1.624 * 3), 1);
		// 刻みが粗くても同じ所
		for (const dt of [0.5, 2, 5]) expect(fall({}, dt).y).toBeCloseTo(110, 6);
	});

	test('傾いた脚では、頂点の真上の線の高さで触れる', () => {
		// 頂点は中心から左へ 2 m。右へ θ 傾くと左が上がるので、中心は 110 − 2·tanθ
		for (const deg of [8, -8, 25]) {
			const angle = deg * Math.PI / 180;
			expect(fall({ angle }).y, `${deg}°`).toBeCloseTo(110 - 2 * Math.tan(angle), 6);
		}
	});

	test('真横に倒れて頂点の上を越えるときは触れず、下の脚が低ければ触れる', () => {
		// 横倒しでは脚の線が縦になり、下の端は中心から 4 m 下
		const pass = (y: number) => step({ ...initialState(spike, { x: 995, y, vx: 100, vy: 0 }), angle: Math.PI / 2 }, off, spike, 0.1);
		expect(pass(114.5).status).toBe('flying');
		expect(pass(113).status).toBe('crashed');
	});

	test('回しながら飛んでも、頂点は脚の線より上に出ない', () => {
		let seed = 12345;
		const rnd = () => {
			seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
			return seed / 0x7fffffff;
		};
		let deepest = 0;
		let landings = 0;
		for (let k = 0; k < 300; k++) {
			const t = makeTerrain(k, k % 2 === 0 ? 'moon' : 'mars');
			const x = 300 + rnd() * 1400;
			let s: LanderState = initialState(t, { x, y: groundHeight(t, x) + 20 + rnd() * 40, vx: (rnd() - 0.5) * 30, vy: -rnd() * 8, angle: (rnd() - 0.5) * 0.4, fuel: 400 });
			for (let j = 0; j < 4000 && s.status === 'flying'; j++) {
				s = step(s, { throttle: 0.1 + 0.3 * rnd(), turn: Math.floor(rnd() * 3) - 1 }, t);
				if (s.status === 'lost') break;
				const half = LANDER.width / 2 * Math.cos(s.angle);
				for (let i = Math.ceil((s.x - half) / t.dx); i * t.dx < s.x + half; i++) {
					if (half > 0.1) deepest = Math.max(deepest, t.heights[i] - (s.y - (i * t.dx - s.x) * Math.tan(s.angle)));
				}
			}
			if (s.status === 'crashed') landings++;
		}
		expect(landings).toBeGreaterThan(200);
		expect(deepest).toBeLessThan(1e-6);
	});
});

describe('パズルのページ', () => {
	test('記録は、開いたときに 1 回ずつ読み、解いて戻ったときに読み直す', async () => {
		miLocalStorage.setItem('miux:mechGearPuzzle', JSON.stringify([GEAR_PUZZLES[0].key]));
		miLocalStorage.setItem('miux:mechLanderPuzzleStar', JSON.stringify([LANDER_PUZZLES[1].key]));
		const read = vi.spyOn(miLocalStorage, 'getItem');
		const shown = ref(true);
		const Host = defineComponent({ setup: () => () => h(KeepAlive, null, { default: () => shown.value ? h(XPuzzle) : h('p') }) });
		const { container } = render(Host, { global });
		const keys = read.mock.calls.map(c => c[0]).filter(k => k.startsWith('miux:mech'));
		expect(keys).toHaveLength(12);
		expect(new Set(keys).size).toBe(12);
		const marks = () => [...container.querySelectorAll('a')].flatMap(a => a.querySelector('.ti-circle-check') != null ? [`${a.getAttribute('href')} ✓`] : a.textContent?.includes('★') ? [`${a.getAttribute('href')} ★`] : []);
		expect(marks()).toEqual([`/mech-sandbox?puzzle=${GEAR_PUZZLES[0].key} ✓`, `/mech-lander?puzzle=${LANDER_PUZZLES[1].key} ★`]);
		shown.value = false;
		await nextTick();
		miLocalStorage.setItem('miux:mechGearPuzzleStar', JSON.stringify([GEAR_PUZZLES[0].key]));
		shown.value = true;
		await nextTick();
		await nextTick();
		expect(marks()[0]).toBe(`/mech-sandbox?puzzle=${GEAR_PUZZLES[0].key} ★`);
	});
});

describe('機械の MFM を読めなかったとき', () => {
	async function failed(attrs: Record<string, unknown>, name?: string) {
		vi.spyOn(console, 'error').mockImplementation(() => { /* Vue の知らせを出さない */ });
		vi.spyOn(console, 'warn').mockImplementation(() => { /* 同上 */ });
		const Broken = defineMfmComponent(() => Promise.reject(new Error('404')), name) as Component;
		const r = render({ render: () => h('div', [h(Broken, attrs)]) }, { global });
		await waitFor(() => expect(r.container.textContent).toContain(i18n.ts.cannotLoad));
		return r.container.querySelector('code')!;
	}

	test('名前と原文を、書いたとおりの形で出す。原文が無ければ名前だけ', async () => {
		expect((await failed({ source: 'd=4 D=32' }, 'spring')).textContent).toBe('$[spring d=4 D=32]');
		expect((await failed({ code: '2412' }, 'naca')).textContent).toBe('$[naca 2412]');
		expect((await failed({ length: 180 }, 'sandglass')).textContent).toBe('$[sandglass]');
		const code = await failed({ source: 'x'.repeat(300) }, 'csv');
		expect(code.parentElement?.style.overflowWrap).toBe('anywhere');
	});

	test('MkMfm.ts で渡す名前は、どれも MFM の関数の名前', async () => {
		const { readFileSync } = await import('node:fs');
		const text = readFileSync(`${import.meta.dirname}/../../src/components/global/MkMfm.ts`, 'utf8');
		const calls = [...text.matchAll(/defineMfmComponent\(.*/g)].map(m => /MkMfm(\w+)\.vue'\), '(\w+)'\);$/.exec(m[0]));
		expect(calls.length).toBeGreaterThan(90);
		const known = new Set(MFM_CATALOG.map(e => e.name));
		for (const c of calls) {
			expect(c).not.toBeNull();
			expect(known.has(c![2]), c![2]).toBe(true);
			expect(c![2]).toBe(c![1] === 'Fnplot' ? 'plot' : c![1].toLowerCase());
		}
	});
});
