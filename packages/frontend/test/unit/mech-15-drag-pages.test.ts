/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ギア比のゲームとパズル（2026.12.0-mech.8）を実際に描く。どの問題・共有リンクを直接開いても誤りが出ず、走らせると結果が出ること

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { miLocalStorage } from '@/local-storage.js';
import MkMechDragGame from '@/components/MkMechDragGame.vue';
import MkMechDragPuzzle from '@/components/MkMechDragPuzzle.vue';
import { DRAG_CARS, DRAG_CAR_KEYS, defaultSetup, dragLinkQuery } from '@/utility/drag-game.js';
import { DRAG_PUZZLES } from '@/utility/drag-puzzles.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import 'intersection-observer';

const global = { directives, components };

function setAnimation(on: boolean) {
	(prefer.s as { animation: boolean }).animation = on;
}

/** Vue の警告・誤りと、文言の引数の渡し忘れを集める */
function watchConsole(): string[] {
	const found: string[] = [];
	const note = (...args: unknown[]) => {
		const text = args.map(a => a instanceof Error ? a.message : String(a)).join(' ');
		if (/Vue warn|Unhandled error|Cannot access|is not a function|is not defined|locale (key|parameters)/.test(text)) found.push(text.slice(0, 200));
	};
	vi.spyOn(console, 'warn').mockImplementation(note);
	vi.spyOn(console, 'error').mockImplementation(note);
	return found;
}

function button(root: Element, label: string): HTMLButtonElement {
	const b = [...root.querySelectorAll('button')].find(x => x.textContent?.trim() === label);
	if (b == null) throw new Error(`button not found: ${label}`);
	return b;
}

function press(key: string): KeyboardEvent {
	const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
	window.document.body.dispatchEvent(ev);
	return ev;
}

/** 名前（label の文）で数の欄を探す */
function field(root: Element, label: string): HTMLInputElement {
	const el = [...root.querySelectorAll('input')].find(x => x.closest('._selectable')?.textContent?.includes(label));
	if (el == null) throw new Error(`input not found: ${label}`);
	return el;
}

const scrolled = vi.fn();

beforeEach(() => {
	scrolled.mockClear();
	Element.prototype.scrollIntoView = scrolled;
});

afterEach(() => {
	cleanup();
	setAnimation(false);
	vi.restoreAllMocks();
	miLocalStorage.removeItem('miux:mechDragPuzzle');
	miLocalStorage.removeItem('miux:mechDragPuzzleStar');
});

describe('ギア比のパズル', () => {
	test.each(DRAG_PUZZLES.map((p, i) => [p.key, i] as const))('%s を直接開いて走らせられる', async (key, index) => {
		const problems = watchConsole();
		const r = render(MkMechDragPuzzle, { global, props: { index } });
		const text = (i18n.ts._mech._drag._puzzles as unknown as Record<string, { title: string }>)[key];
		expect(r.container.textContent).toContain(text.title);
		expect(r.container.textContent).toContain(i18n.ts._mech._drag._puzzle.notRun);
		await fireEvent.click(button(r.container, i18n.ts._mech._drag._puzzle.run));
		expect(r.container.textContent).not.toContain(i18n.ts._mech._drag._puzzle.notRun);
		// 始めの値では解けないので、記録は残らない
		expect(miLocalStorage.getItem('miux:mechDragPuzzle')).toBeNull();
		// 最高速が目標か条件にある問題だけ、注記を出す
		const { course, limits } = DRAG_PUZZLES[index];
		expect(r.container.textContent?.includes(i18n.ts._mech._drag._puzzle.topNote)).toBe(course === 'top' || limits.some(l => l.course === 'top'));
		expect(problems).toEqual([]);
	});

	test('値を変えて ★ を取ると、端末に残る', async () => {
		const p = DRAG_PUZZLES[0];
		const r = render(MkMechDragPuzzle, { global, props: { index: 0 } });
		// 変えられるのは変速の回転数だけ
		const [input, ...rest] = [...r.container.querySelectorAll('input')].filter(x => !x.disabled);
		expect(rest).toEqual([]);
		await fireEvent.update(input, p.example.shift.toString());
		await fireEvent.click(button(r.container, i18n.ts._mech._drag._puzzle.run));
		expect(r.container.textContent).toContain(i18n.ts._mech._drag._puzzle.starred);
		expect(miLocalStorage.getItem('miux:mechDragPuzzle')).toBe(JSON.stringify([p.key]));
		expect(miLocalStorage.getItem('miux:mechDragPuzzleStar')).toBe(JSON.stringify([p.key]));
	});

	test('走らせると欄は計算に使う桁に丸まり、結果は消えない。値を変えると結果を消す', async () => {
		const index = DRAG_PUZZLES.findIndex(p => p.key === 'fd');
		const r = render(MkMechDragPuzzle, { global, props: { index } });
		const input = field(r.container, i18n.ts._mech._drag._setup.fd);
		await fireEvent.update(input, '4.123');
		await fireEvent.click(button(r.container, i18n.ts._mech._drag._puzzle.run));
		await waitFor(() => expect(input.value).toBe('4.12'));
		expect(r.container.textContent).not.toContain(i18n.ts._mech._drag._puzzle.notRun);
		await fireEvent.update(input, '4.2');
		await waitFor(() => expect(r.container.textContent).toContain(i18n.ts._mech._drag._puzzle.notRun));
	});
});

describe('ギア比のゲーム', () => {
	const links = DRAG_CAR_KEYS.flatMap(car => DRAG_CARS[car].courses.map(course => [car, course] as const));

	test.each(links)('%s の %s を共有リンクから開いて、結果まで進められる', async (car, course) => {
		const problems = watchConsole();
		setAnimation(true);
		const props = Object.fromEntries(new URLSearchParams(dragLinkQuery({ car, course, setup: defaultSetup(car) })));
		const r = render(MkMechDragGame, { global, props });
		const t = i18n.ts._mech._drag._game;
		expect(r.container.textContent).toContain(t.sharedSetup);
		await fireEvent.click(button(r.container, t.start));
		await fireEvent.click(button(r.container, t.skip));
		expect(r.container.textContent).toContain(t.history);
		expect(problems).toEqual([]);
	});

	test('動きを減らす設定では、自動の結果をすぐ出す', async () => {
		setAnimation(false);
		const r = render(MkMechDragGame, { global, props: {} });
		const t = i18n.ts._mech._drag._game;
		await fireEvent.click(button(r.container, t.start));
		expect(r.container.textContent).toContain(t.history);
		expect(r.container.textContent).not.toContain(t.skip);
	});

	test('スタートを押すと、欄を丸めた値に戻し、計器と絵を見える所へ動かす', async () => {
		for (const animation of [false, true]) {
			setAnimation(animation);
			scrolled.mockClear();
			const r = render(MkMechDragGame, { global, props: {} });
			const t = i18n.ts._mech._drag;
			await fireEvent.update(field(r.container, t._setup.fd), '4.123');
			await fireEvent.update(field(r.container, t._setup.shift), '5503');
			await fireEvent.click(button(r.container, t._game.start));
			await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
			// 見えているときは動かない（nearest）。動きを減らす設定では、なめらかに動かさない
			expect(scrolled.mock.calls[0][0]).toMatchObject({ block: 'nearest', behavior: animation ? 'smooth' : 'auto' });
			expect((scrolled.mock.contexts[0] as Element).querySelector('svg')).not.toBeNull();
			if (animation) await fireEvent.click(button(r.container, t._game.quit));
			expect(field(r.container, t._setup.fd).value).toBe('4.12');
			expect(field(r.container, t._setup.shift).value).toBe('5500');
			cleanup();
		}
	});

	test('設定が範囲の外のままコースを替えても、前の走りの計器は残らない', async () => {
		setAnimation(false);
		const problems = watchConsole();
		const r = render(MkMechDragGame, { global, props: {} });
		const t = i18n.ts._mech._drag;
		await fireEvent.click(button(r.container, t._game.start));
		expect(r.container.textContent).toContain('100 km/h');
		const speed = () => r.container.querySelector('b')?.textContent;
		expect(speed()).toBe('100');
		await fireEvent.update(field(r.container, t._setup.fd), '99');
		await fireEvent.click(button(r.container, t._course.m400));
		expect(speed()).toBe('0');
		expect(r.container.textContent).toContain('0.00 s');
		expect(problems).toEqual([]);
	});

	test('壊れたリンクは、知らせてデフォルトの設定にする', () => {
		const problems = watchConsole();
		const r = render(MkMechDragGame, { global, props: { car: 'light', course: 'm400', fd: '999', ig: '1', n: 'x' } });
		expect(r.container.textContent).toContain(i18n.ts._mech._drag._game.badLink);
		expect(problems).toEqual([]);
	});

	test('手動は、走っている間だけキーで変速し、使ったキーの伝わりを止める', async () => {
		const problems = watchConsole();
		const r = render(MkMechDragGame, { global, props: {} });
		const t = i18n.ts._mech._drag._game;
		const seen: string[] = [];
		const listener = (ev: KeyboardEvent) => seen.push(ev.key);
		window.document.addEventListener('keydown', listener);
		press('w');
		expect(seen).toEqual(['w']);
		await fireEvent.click(button(r.container, t.manual));
		await fireEvent.click(button(r.container, t.start));
		expect(press('w').defaultPrevented).toBe(true);
		expect(seen).toEqual(['w']);
		await waitFor(() => expect(r.container.textContent).toMatch(/2 \/ 5/), { timeout: 3000 });
		// 止めている間は受けない
		await fireEvent.click(button(r.container, t.pause));
		expect(press('w').defaultPrevented).toBe(false);
		r.unmount();
		expect(press('w').defaultPrevented).toBe(false);
		window.document.removeEventListener('keydown', listener);
		expect(problems).toEqual([]);
	});

	test('シフトアップのボタン: 左ボタンだけ受け、変速中は押せず、Enter の押しっぱなしでは繰り返さない', async () => {
		const problems = watchConsole();
		const r = render(MkMechDragGame, { global, props: {} });
		const t = i18n.ts._mech._drag._game;
		await fireEvent.click(button(r.container, t.manual));
		await fireEvent.click(button(r.container, t.start));
		const shift = button(r.container, t.shiftUp);
		const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));
		expect(shift.disabled).toBe(false);
		// 右ボタンでは変速しない
		await fireEvent.pointerDown(shift, { button: 2 });
		await wait(150);
		expect(shift.disabled).toBe(false);
		// 左ボタン。変速中（0.35 秒）はボタンもキーも受けない
		await fireEvent.pointerDown(shift, { button: 0 });
		await waitFor(() => expect(shift.disabled).toBe(true));
		expect(r.container.textContent).toContain(t.shifting);
		press('w');
		await waitFor(() => expect(shift.disabled).toBe(false), { timeout: 3000 });
		expect(r.container.textContent).toMatch(/2 \/ 5/);
		await wait(150);
		// 変速中に押したキーが、あとから効かない
		expect(shift.disabled).toBe(false);
		// Enter の 1 回目は通し（ブラウザが click にする）、繰り返しは止める。どちらも外には出さない
		const enter = (repeat: boolean) => {
			const ev = new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
			shift.dispatchEvent(ev);
			return ev.defaultPrevented;
		};
		expect(enter(false)).toBe(false);
		expect(enter(true)).toBe(true);
		// キーボードで押したあと、変速が済んだらフォーカスを戻す
		shift.focus();
		await fireEvent.click(shift, { detail: 0 });
		await waitFor(() => expect(shift.disabled).toBe(true));
		// ブラウザは、押せなくなったボタンからフォーカスを外す
		const other = window.document.createElement('button');
		window.document.body.append(other);
		other.focus();
		other.remove();
		expect(window.document.activeElement).toBe(window.document.body);
		await waitFor(() => expect(shift.disabled).toBe(false), { timeout: 3000 });
		await waitFor(() => expect(window.document.activeElement).toBe(shift));
		expect(r.container.textContent).toMatch(/3 \/ 5/);
		expect(problems).toEqual([]);
	});
});
