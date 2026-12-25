/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックのページ（/mech-notebook）と、読む形の部品の試験（Mech-Misskey 2026.12.0-mech.9）

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import MkMechNotebook from '@/components/MkMechNotebook.vue';
import XNotebook from '@/pages/mech-notebook.vue';
import XLab from '@/pages/mech-lab.vue';
import { NOTEBOOK_HANDOFF_KEY, serializeNotebook } from '@/utility/notebook-file.js';
import type { Notebook, NotebookCell } from '@/utility/notebook-file.js';
import 'intersection-observer';

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

const KEY = 'miux:mechNotebook';
const global = { directives, components };
const book = (title: string, ...cells: NotebookCell[]): Notebook => ({ type: 'mech-notebook', version: 1, title, cells });
const mine = book('mine', { kind: 'calc', text: 'L = 2 m # len\nS = L^2' });

beforeEach(() => {
	window.localStorage.clear();
	window.sessionStorage.clear();
});
afterEach(cleanup);

const button = (root: Element, icon: string) => root.querySelector(`button:has(.${icon})`) as HTMLButtonElement;
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));

describe('編集ページ', () => {
	test('書きかけを開き、値を変えると計算し直して、端末に残す', async () => {
		window.localStorage.setItem(KEY, serializeNotebook(mine));
		const { container } = render(XNotebook, { global });
		const input = container.querySelector('input[type="number"]') as HTMLInputElement;
		expect(input.value).toBe('2');
		expect(input.getAttribute('aria-label')).toBe('L len m');
		expect(container.textContent).toContain('4\u00a0m²');
		await fireEvent.update(input, '3');
		await waitFor(() => expect(container.textContent).toContain('9\u00a0m²'));
		await waitFor(() => expect(window.localStorage.getItem(KEY)).toContain('L = 3 m # len'), { timeout: 2000 });
	});

	test('セルの追加・元に戻す・やり直す。元に戻せるのは 50 回まで', async () => {
		const { container } = render(XNotebook, { global });
		const add = container.querySelector('[data-add] button') as HTMLButtonElement;
		const count = () => container.querySelectorAll('section').length;
		for (let i = 0; i < 60; i++) await fireEvent.click(add);
		expect(count()).toBe(60);
		// 60 個で、もう足せない
		expect(add.disabled).toBe(true);
		const undo = button(container, 'ti-arrow-back-up');
		let n = 0;
		while (!undo.disabled) {
			await fireEvent.click(undo);
			n++;
		}
		expect([n, count()]).toEqual([50, 10]);
		await fireEvent.click(button(container, 'ti-arrow-forward-up'));
		expect(count()).toBe(11);
	}, 30_000);

	test('渡されたノートブックは、聞くまで書きかけを変えない', async () => {
		const saved = serializeNotebook(mine);
		window.localStorage.setItem(KEY, saved);
		window.sessionStorage.setItem(NOTEBOOK_HANDOFF_KEY, serializeNotebook(book('theirs', { kind: 'text', text: 'a' })));
		const { container } = render(XNotebook, { props: { open: 'handoff' }, global });
		await wait(700);
		expect((container.querySelector('input') as HTMLInputElement).value).toBe('mine');
		expect(window.localStorage.getItem(KEY)).toBe(saved);
		// 受け取りは 1 回だけ
		expect(window.sessionStorage.getItem(NOTEBOOK_HANDOFF_KEY)).toBeNull();
	});

	test('書きかけが無ければ、聞かずに開く', async () => {
		window.sessionStorage.setItem(NOTEBOOK_HANDOFF_KEY, serializeNotebook(book('theirs', { kind: 'text', text: 'a' })));
		const { container } = render(XNotebook, { props: { open: 'handoff' }, global });
		await waitFor(() => expect((container.querySelector('input') as HTMLInputElement).value).toBe('theirs'));
	});

	test('読めない書きかけは、別の鍵に移して残す', () => {
		window.localStorage.setItem(KEY, '{"broken');
		const { container } = render(XNotebook, { global });
		expect(container.querySelectorAll('section')).toHaveLength(0);
		expect(window.localStorage.getItem('miux:mechNotebookUnreadable')).toBe('{"broken');
	});
});

describe('読む形', () => {
	test('値を変えても、元のノートブックと端末は変わらない', async () => {
		const { container } = render(MkMechNotebook, { props: { book: mine }, global });
		expect(container.querySelector('button')).toBeNull();
		await fireEvent.update(container.querySelector('input[type="number"]')!, '5');
		await waitFor(() => expect(container.textContent).toContain('25\u00a0m²'));
		expect(mine.cells[0].text).toBe('L = 2 m # len\nS = L^2');
		await wait(600);
		expect(window.localStorage.getItem(KEY)).toBeNull();
		await fireEvent.click(container.querySelector('button')!);
		await waitFor(() => expect(container.textContent).toContain('4\u00a0m²'));
	});

	test('外から来た文字は、文字のまま出す', () => {
		const { container } = render(MkMechNotebook, { props: { book: book('<img src=x>', { kind: 'text', text: '<img src=x> @user' }, { kind: 'calc', text: '# <b>x</b>' }) }, global });
		expect(container.querySelector('img, a')).toBeNull();
		expect(container.textContent).toContain('<b>x</b>');
	});
});

test('工房に入口がある', () => {
	const { container } = render(XLab, { global });
	expect(container.querySelectorAll('a[href="/mech-notebook"]')).toHaveLength(1);
});
