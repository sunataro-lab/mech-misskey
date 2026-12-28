/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// グライダーのページ（NACA で飛ばす・自分の翼）を実際に描く

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { WingDesign, WingMode } from '@/utility/wing-flight.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { miLocalStorage } from '@/local-storage.js';
import MkMechWingFoil from '@/components/MkMechWingFoil.vue';
import MkMechWingGame from '@/components/MkMechWingGame.vue';
import MechGlider from '@/pages/mech-glider.vue';
import { DEFAULT_WING, WING_FLIGHT, buildWing, flyWing } from '@/utility/wing-flight.js';
import { decodeWing, encodeWing } from '@/utility/wing-link.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import 'intersection-observer';

// 読み込むときはログインしていない形にし（ログインしていると通信が始まる）、共有の試験だけログインした形にする
const account = vi.hoisted(() => ({ me: null as { id: string } | null }));
vi.mock('@/i.js', async importOriginal => ({
	...await importOriginal<object>(),
	get $i() { return account.me; },
}));

const global = { directives, components };
const DESIGN_KEY = 'miux:mechWing';
const BEST_KEY = 'miux:mechWingBest';

function link(p: Partial<WingDesign> = {}, mode: WingMode = 'far', wind = false): string {
	return encodeWing({ design: { ...DEFAULT_WING, ...p }, mode, wind });
}

function setAnimation(on: boolean) {
	(prefer.s as { animation: boolean }).animation = on;
}

/** Vue の警告・誤りと、文言の引数の渡し忘れを集める */
function watchConsole(): string[] {
	const found: string[] = [];
	const note = (...args: unknown[]) => {
		const text = args.map(a => a instanceof Error ? a.message : String(a)).join(' ');
		// 題名の置き場（ページの外枠）は、この試験には無い
		if (/ReceiverKey/.test(text)) return;
		if (/Vue warn|Unhandled error|Cannot access|is not a function|is not defined|locale (key|parameters)/.test(text)) found.push(text.slice(0, 200));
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

const sliders = (root: Element) => [...root.querySelectorAll('[role=slider]')];
const saved = () => decodeWing(miLocalStorage.getItem(DESIGN_KEY));

beforeEach(() => {
	Element.prototype.scrollIntoView = vi.fn();
	// happy-dom の SVG には無い
	(Element.prototype as unknown as { setPointerCapture: () => void }).setPointerCapture = vi.fn();
	miLocalStorage.removeItem(DESIGN_KEY);
	miLocalStorage.removeItem(BEST_KEY);
	miLocalStorage.removeItem('miux:mechWingKept');
	miLocalStorage.removeItem('miux:mechGliderTab');
	setAnimation(false);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	account.me = null;
});

describe('ページ', () => {
	test('ふだんは NACA のゲーム、?wing= があれば自分の翼を開く。タブで替えても NACA の記録が残る', async () => {
		const problems = watchConsole();
		const r = render(MechGlider, { global, props: {} });
		expect(r.container.textContent).toContain(i18n.ts._mech._glider.howToPlay1);
		expect(sliders(r.container)).toHaveLength(0);
		setAnimation(true);
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
		await fireEvent.click(button(r.container, i18n.ts._mech._glider.launch));
		await fireEvent.click(button(r.container, i18n.ts._mech._wing.tabWing));
		expect(sliders(r.container)).toHaveLength(8);
		await fireEvent.click(button(r.container, i18n.ts._mech._wing.tabNaca));
		// 飛んでいる途中のまま
		expect(button(r.container, i18n.ts._mech._glider.again).disabled).toBe(true);
		await r.rerender({ wing: link({ span: 2 }) });
		expect(r.container.textContent).toContain(i18n.ts._mech._wing.sharedDesign);
		expect(problems).toEqual([]);
	});

	test('?wing= で直接開く', () => {
		const problems = watchConsole();
		const r = render(MechGlider, { global, props: { wing: link({ span: 2.35 }, 'aim', true) } });
		expect(r.container.textContent).toContain('2.35 m');
		expect(button(r.container, i18n.ts._mech._wing._mode.aim).getAttribute('aria-pressed')).toBe('true');
		expect(button(r.container, i18n.tsx._mech._wing.windHead({ n: WING_FLIGHT.headwind })).getAttribute('aria-pressed')).toBe('true');
		expect(problems).toEqual([]);
	});
});

describe('設計', () => {
	test('矢印キーで点を 0.1% ずつ、Shift で 1% ずつ動かし、読み上げの文も変わる', async () => {
		const r = render(MkMechWingGame, { global, props: {} });
		const [first] = sliders(r.container);
		expect(first.getAttribute('aria-valuetext')).toBe(i18n.tsx._mech._wing.heightValue({ v: '4.1' }));
		await fireEvent.keyDown(first, { key: 'ArrowUp' });
		expect(first.getAttribute('aria-valuetext')).toBe(i18n.tsx._mech._wing.heightValue({ v: '4.2' }));
		await fireEvent.keyDown(first, { key: 'ArrowDown', shiftKey: true });
		expect(first.getAttribute('aria-valuenow')).toBe('3.2');
		expect(saved()?.design.upper[0]).toBe(0.032);
		// ほかのキーは止めない
		const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
		first.dispatchEvent(tab);
		expect(tab.defaultPrevented).toBe(false);
	});

	test('引っ張っている間は 1 コマに 1 回だけ動き、離したところで止まる。元に戻すは 1 回分', async () => {
		const frames: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation(f => frames.push(f));
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { frames.length = 0; });
		const r = render(MkMechWingFoil, { global, props: { upper: DEFAULT_WING.upper, lower: DEFAULT_WING.lower, label: 'x' } });
		const [, second] = sliders(r.container);
		await fireEvent.pointerDown(second, { pointerId: 1, button: 0, clientY: 100 });
		for (const y of [99, 97, 90]) await fireEvent.pointerMove(second, { pointerId: 1, clientY: y });
		// ほかの指は受けない
		await fireEvent.pointerMove(second, { pointerId: 2, clientY: 0 });
		expect(frames).toHaveLength(1);
		expect(r.emitted().change).toBeUndefined();
		frames.shift()!(0);
		// 翼弦 500 の図で 10 上へ = 翼弦の 2%
		expect(r.emitted().change).toEqual([['upper', [0.041, 0.099, 0.063, 0.029], 'upper1']]);
		await fireEvent.pointerMove(second, { pointerId: 1, clientY: 80 });
		await fireEvent.pointerUp(second, { pointerId: 1, clientY: 80 });
		expect(r.emitted().change).toHaveLength(2);
		expect(r.emitted().settle).toHaveLength(1);
		await fireEvent.pointerMove(second, { pointerId: 1, clientY: 0 });
		expect(frames).toHaveLength(0);
	});

	test('元に戻す・最初の形に戻す', async () => {
		const r = render(MkMechWingGame, { global, props: {} });
		const t = i18n.ts._mech._wing;
		expect(button(r.container, t.undo).disabled).toBe(true);
		const plus = button(r.container, `${t._param.span} +`);
		await fireEvent.click(plus);
		await fireEvent.click(plus);
		expect(saved()?.design.span).toBe(1.6);
		await fireEvent.click(button(r.container, `${t._param.cg} −`));
		expect(saved()?.design.cg).toBe(34);
		await fireEvent.click(button(r.container, t.undo));
		expect(saved()?.design).toEqual({ ...DEFAULT_WING, span: 1.6 });
		// 続けて動かした 2 回は 1 回分
		await fireEvent.click(button(r.container, t.undo));
		expect(saved()?.design).toEqual(DEFAULT_WING);
		await fireEvent.click(plus);
		await fireEvent.click(button(r.container, t.reset));
		expect(saved()?.design).toEqual(DEFAULT_WING);
	});

	test('端末に残した設計を、次に開いたときに読む。壊れていれば初めの設計', () => {
		miLocalStorage.setItem(DESIGN_KEY, link({ span: 2.2 }, 'long'));
		expect(render(MkMechWingGame, { global, props: {} }).container.textContent).toContain('2.20 m');
		cleanup();
		miLocalStorage.setItem(DESIGN_KEY, '{"x":1}');
		miLocalStorage.setItem(BEST_KEY, '{"far":{"value":"<b>","wing":1},"long":5');
		const problems = watchConsole();
		const r = render(MkMechWingGame, { global, props: {} });
		expect(r.container.textContent).toContain('1.50 m');
		expect(r.container.textContent).toContain(i18n.ts._mech._wing.noRecord);
		expect(problems).toEqual([]);
	});

	test('飛ばせない形と折れる翼は、理由を出して飛ばせない', async () => {
		const problems = watchConsole();
		const t = i18n.ts._mech._wing;
		const cases: [Partial<WingDesign>, string][] = [
			[{ upper: [-0.03, 0.08, 0.06, 0.03] }, t._problem.nose],
			[{ upper: [0.05, 0, 0, 0.03], lower: [-0.03, 0.03, 0.03, -0.01] }, t._problem.cross],
			[{ upper: [0.02, 0.018, 0.012, 0.005], lower: [-0.01, -0.01, -0.006, -0.003] }, i18n.tsx._mech._wing._problem.thin({ min: 4 })],
			[{ span: 0.4, root: 0.4, taper: 1 }, i18n.tsx._mech._wing._problem.aspect({ min: 2, max: 40 })],
			[{ span: 3, root: 0.12, taper: 0.5, speed: 12 }, t.broken],
		];
		for (const [p, text] of cases) {
			const r = render(MkMechWingGame, { global, props: { link: link(p) } });
			expect(r.container.textContent).toContain(text);
			expect(button(r.container, t.launch).disabled).toBe(true);
			cleanup();
		}
		expect(problems).toEqual([]);
	});
});

describe('リンクの設計', () => {
	const mine = link({ span: 2.2 });

	test('飛ばしても、直すまで自分の保存と記録を変えない。直すと置き換わる', async () => {
		miLocalStorage.setItem(DESIGN_KEY, mine);
		const t = i18n.ts._mech._wing;
		const r = render(MkMechWingGame, { global, props: { link: link({ span: 1.8 }) } });
		await fireEvent.click(button(r.container, t._mode.long));
		await fireEvent.click(button(r.container, t.launch));
		await waitFor(() => button(r.container, t.again));
		expect(miLocalStorage.getItem(DESIGN_KEY)).toBe(mine);
		expect(miLocalStorage.getItem(BEST_KEY)).toBeNull();
		await fireEvent.click(button(r.container, `${t._param.span} +`));
		expect(saved()?.design.span).toBe(1.85);
		expect(r.container.textContent).not.toContain(t.sharedDesign);
	});

	test('自分の翼に戻せる', async () => {
		miLocalStorage.setItem(DESIGN_KEY, mine);
		const r = render(MkMechWingGame, { global, props: { link: link({ span: 1.8 }) } });
		await fireEvent.click(button(r.container, i18n.ts._mech._wing.backToMine));
		expect(r.container.textContent).toContain('2.20 m');
		expect(r.container.textContent).not.toContain(i18n.ts._mech._wing.sharedDesign);
	});

	test('読めないリンクは、知らせて自分の設計を出す', () => {
		miLocalStorage.setItem(DESIGN_KEY, mine);
		const r = render(MkMechWingGame, { global, props: { link: '<script>' } });
		expect(r.container.textContent).toContain(i18n.ts._mech._wing.badLink);
		expect(r.container.textContent).toContain('2.20 m');
		expect(miLocalStorage.getItem(DESIGN_KEY)).toBe(mine);
	});

	test('同じページのまま別のリンクを開くと、その設計に替わる', async () => {
		const r = render(MkMechWingGame, { global, props: { link: link({ span: 1.8 }) } });
		await r.rerender({ link: link({ span: 2.6 }) });
		expect(r.container.textContent).toContain('2.60 m');
	});
});

describe('飛ばす', () => {
	test('動きを減らす設定では、結果をすぐ出して記録を残す。ログインしていなければ共有は出さない', async () => {
		const problems = watchConsole();
		const t = i18n.ts._mech._wing;
		const raf = vi.spyOn(window, 'requestAnimationFrame');
		const r = render(MkMechWingGame, { global, props: {} });
		await fireEvent.click(button(r.container, t.launch));
		await waitFor(() => button(r.container, t.again));
		const distance = flyWing(buildWing(DEFAULT_WING) as Exclude<ReturnType<typeof buildWing>, string>).distance;
		expect(r.container.querySelector('[role=status]')?.textContent).toContain(distance.toFixed(1));
		expect(JSON.parse(miLocalStorage.getItem(BEST_KEY)!)).toEqual({ far: { value: distance, wing: link() } });
		expect(raf).not.toHaveBeenCalled();
		expect(() => button(r.container, t.share)).toThrow();
		// 同じ翼で投げ直しても、最高記録とは出さない
		await fireEvent.click(button(r.container, t.again));
		await nextTick();
		expect(r.container.textContent).not.toContain(t.newBest);
		expect(problems).toEqual([]);
	});

	test('記録を更新したら知らせる。ねらった所へは、旗に近いほど良い', async () => {
		const t = i18n.ts._mech._wing;
		miLocalStorage.setItem(BEST_KEY, JSON.stringify({ far: { value: 10, wing: link() }, aim: { value: 0.01, wing: link({}, 'aim') } }));
		const r = render(MkMechWingGame, { global, props: {} });
		await fireEvent.click(button(r.container, t.launch));
		await waitFor(() => expect(r.container.textContent).toContain(t.newBest));
		await fireEvent.click(button(r.container, t._mode.aim));
		await fireEvent.click(button(r.container, t.launch));
		await waitFor(() => button(r.container, t.again));
		expect(r.container.textContent).not.toContain(t.newBest);
		expect(JSON.parse(miLocalStorage.getItem(BEST_KEY)!).aim.value).toBe(0.01);
	});

	test('動かす設定では、コマ送りで見せて、途中で結果に進める。片付けたあとは動かない', async () => {
		setAnimation(true);
		const frames: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation(f => frames.push(f));
		const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
		const t = i18n.ts._mech._wing;
		const r = render(MkMechWingGame, { global, props: {} });
		await fireEvent.click(button(r.container, t.launch));
		await waitFor(() => button(r.container, t.skip));
		expect(frames).toHaveLength(1);
		frames.shift()!(1000);
		frames.shift()!(2000);
		await nextTick();
		// 飛んでいる間は設計を変えられない
		expect(button(r.container, `${t._param.span} +`).disabled).toBe(true);
		expect(miLocalStorage.getItem(BEST_KEY)).toBeNull();
		await fireEvent.click(button(r.container, t.skip));
		expect(miLocalStorage.getItem(BEST_KEY)).not.toBeNull();
		await fireEvent.click(button(r.container, t.again));
		await waitFor(() => button(r.container, t.skip));
		cancel.mockClear();
		const left = frames.length;
		r.unmount();
		expect(cancel).toHaveBeenCalled();
		frames.at(-1)!(3000);
		expect(frames).toHaveLength(left);
	});

	test('共有は、文と、飛ばした設計の完全な URL。設計を直したあとに押しても、ファイルは付けない', async () => {
		account.me = { id: 'me' };
		const post = vi.spyOn(os, 'post').mockImplementation(async () => {});
		const t = i18n.ts._mech._wing;
		const r = render(MkMechWingGame, { global, props: { link: link({ span: 1.8 }, 'aim', true) } });
		await fireEvent.click(button(r.container, t.launch));
		await waitFor(() => button(r.container, t.share));
		await fireEvent.click(button(r.container, t.share));
		expect(post).toHaveBeenCalledTimes(1);
		const arg = post.mock.calls[0][0] as { initialText: string; initialFiles?: unknown };
		expect(arg.initialFiles).toBeUndefined();
		const found = arg.initialText.match(/\n(https?:\/\/[^/\s]+)\/mech-glider\?wing=([A-Za-z0-9_-]+)\n/);
		expect(found).not.toBeNull();
		expect(decodeWing(found![2])).toEqual({ design: { ...DEFAULT_WING, span: 1.8 }, mode: 'aim', wind: true });
	});
});
