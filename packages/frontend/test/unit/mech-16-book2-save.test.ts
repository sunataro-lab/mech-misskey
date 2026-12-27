/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックに書いた内容が、本人の操作なしに端末から消えないことの試験（Mech-Misskey 2026.12.0-mech.9）

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import XNotebook from '@/pages/mech-notebook.vue';
import { NOTEBOOK_HANDOFF_KEY, NOTEBOOK_LIMITS, serializeNotebook } from '@/utility/notebook-file.js';
import { NOTEBOOK_KEPT_KEY, NOTEBOOK_KEPT_MAX, NOTEBOOK_STORAGE_KEY, loadNotebook, readKept, saveNotebook } from '@/utility/notebook-store.js';
import 'intersection-observer';

const { confirm, toast } = vi.hoisted(() => ({ confirm: vi.fn(), toast: vi.fn() }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), confirm, toast }));

const UNREADABLE = 'miux:mechNotebookUnreadable';
const global = { directives, components };
const json = (title: string) => serializeNotebook({ type: 'mech-notebook', version: 1, title, cells: [{ kind: 'text', text: 'a' }] });
const titleOf = (s: string) => JSON.parse(s).title as string;
const stored = () => titleOf(window.localStorage.getItem(NOTEBOOK_STORAGE_KEY)!);
const kept = () => readKept().map(k => titleOf(k.json));
const putKept = (...titles: string[]) => window.localStorage.setItem(NOTEBOOK_KEPT_KEY, JSON.stringify(titles.map(t => ({ id: `id-${t}`, at: 1, json: json(t) }))));

const realSetItem = window.localStorage.setItem;

/** 決めた鍵に書けない端末にする（空きが無いときと同じに投げる） */
function full(...keys: string[]): void {
	window.localStorage.setItem = (key: string, value: string) => {
		if (keys.length === 0 || keys.includes(key)) throw new Error('quota');
		realSetItem.call(window.localStorage, key, value);
	};
}

const notFull = () => { window.localStorage.setItem = realSetItem; };

beforeEach(() => {
	window.localStorage.clear();
	window.sessionStorage.clear();
	toast.mockReset();
	confirm.mockReset().mockResolvedValue({ canceled: false });
});
afterEach(() => {
	notFull();
	cleanup();
	vi.restoreAllMocks();
});

function open(props: { open?: string } = {}) {
	const { container } = render(XNotebook, { props, global });
	return page(container);
}

function page(container: Element) {
	const title = () => container.querySelector('input')!;
	const button = (icon: string) => container.querySelector(`button:has(.${icon})`) as HTMLButtonElement;
	return {
		container, button,
		shown: () => title().value,
		type: (s: string) => fireEvent.update(title(), s),
		write: async (s: string) => {
			await fireEvent.update(title(), s);
			await leave();
		},
		openKept: async (name: string) => {
			const row = [...container.querySelectorAll('[data-kept]')].find(k => k.querySelector('b')!.textContent === name)!;
			await fireEvent.click(row.querySelector('button')!);
		},
	};
}

/** ページを離れるときと同じに、待たずに保存する */
const leave = async () => {
	window.dispatchEvent(new Event('pagehide'));
	await nextTick();
};

/** 裏に回せるページ */
function openCached() {
	const show = ref(true);
	const { container } = render(defineComponent({ setup: () => () => h(KeepAlive, null, [show.value ? h(XNotebook) : h('p')]) }), { global });
	return {
		...page(container),
		hide: async () => { show.value = false; await nextTick(); },
		back: async () => { show.value = true; await nextTick(); await nextTick(); },
	};
}

describe('取り分けた内容を開く', () => {
	test('上限まであっても、開いた分が空くので、ほかは消えない', async () => {
		const names = Array.from({ length: NOTEBOOK_KEPT_MAX }, (_, i) => `k${i}`);
		for (const name of names) {
			window.localStorage.clear();
			putKept(...names);
			window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, json('いま'));
			const a = open();
			await a.openKept(name);
			expect([a.shown(), stored()]).toEqual([name, name]);
			expect(kept()).toEqual([...names.filter(n => n !== name), 'いま']);
			cleanup();
		}
	});

	test('元に戻しても、開いた内容は取り分けに残る。やり直しても同じ', async () => {
		putKept('k');
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, json('いま'));
		const a = open();
		await a.openKept('k');
		await fireEvent.click(a.button('ti-arrow-back-up'));
		await leave();
		expect([a.shown(), stored(), kept()]).toEqual(['いま', 'いま', ['k']]);
		await fireEvent.click(a.button('ti-arrow-forward-up'));
		await leave();
		expect([a.shown(), stored(), kept()]).toEqual(['k', 'k', ['いま']]);
	});

	test('ほかのタブが続きを保存したあとに開いても、この画面の内容と続きの両方が残る', async () => {
		const a = open();
		await a.write('A');
		const b = open();
		await b.write('A の続き');
		putKept('k');
		window.dispatchEvent(new StorageEvent('storage', { key: NOTEBOOK_KEPT_KEY }));
		await nextTick();
		await a.openKept('k');
		expect([stored(), kept()]).toEqual(['k', ['A の続き', 'A']]);
	});

	test('いまの内容を保存できなければ、入れ替えずに知らせる', async () => {
		putKept('k');
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, json('前'));
		const a = open();
		await a.type('いま');
		full();
		await a.openKept('k');
		notFull();
		expect([a.shown(), stored(), kept()]).toEqual(['いま', '前', ['k']]);
		expect(toast).toHaveBeenCalledTimes(1);
		await leave();
		expect([stored(), kept()]).toEqual(['いま', ['k']]);
	});
});

describe('端末に書けないとき', () => {
	test('途中で書けなくなれば、取り分けを元に戻す', () => {
		saveNotebook(json('a1'), null, 'A');
		saveNotebook(json('b1'), null, 'B');
		expect([stored(), kept()]).toEqual(['b1', ['a1']]);
		full(NOTEBOOK_STORAGE_KEY);
		expect(() => saveNotebook(json('a2'), json('a1'), 'A')).toThrow('quota');
		notFull();
		expect([stored(), kept()]).toEqual(['b1', ['a1']]);
		saveNotebook(json('a2'), json('a1'), 'A');
		expect(readKept()).toMatchObject([{ id: 'B', json: json('b1') }]);
	});

	test('空けば、何も変えなくても、離れるときに保存する', async () => {
		const a = open();
		await a.write('1');
		full();
		await a.write('2');
		await a.write('3');
		expect(toast).toHaveBeenCalledTimes(1);
		notFull();
		expect(stored()).toBe('1');
		await leave();
		expect(stored()).toBe('3');
	});

	test('読めない保存を移せなくても開ける。移せるまでは上書きしない', async () => {
		const newer = '{"type":"mech-notebook","version":2}';
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, newer);
		full();
		const a = open();
		expect(loadNotebook().json).toBeNull();
		notFull();
		full(UNREADABLE);
		await a.write('新');
		expect(window.localStorage.getItem(NOTEBOOK_STORAGE_KEY)).toBe(newer);
		notFull();
		await leave();
		expect([stored(), window.localStorage.getItem(UNREADABLE)]).toEqual(['新', newer]);
	});
});

describe('裏に回っているあいだに、ほかのタブが保存する', () => {
	test('保存できていない内容は、戻っても画面に残り、相手の内容は取り分ける', async () => {
		const a = openCached();
		await a.write('A');
		full();
		await a.write('A の続き');
		await a.hide();
		notFull();
		saveNotebook(json('B'), json('A'), 'B');
		await a.back();
		expect(a.shown()).toBe('A の続き');
		await waitFor(() => expect(stored()).toBe('A の続き'));
		expect(kept()).toEqual(['B']);
	});

	test('上限を超えた内容も残り、直せば保存する', async () => {
		const a = openCached();
		await a.write('A');
		const long = 'x'.repeat(NOTEBOOK_LIMITS.title + 1);
		await a.write(long);
		await a.hide();
		saveNotebook(json('B'), json('A'), 'B');
		await a.back();
		expect([a.shown(), stored()]).toEqual([long, 'B']);
		await a.write('短い');
		expect([stored(), kept()]).toEqual(['短い', ['B']]);
	});

	test('保存できていれば相手に合わせる。元に戻しても、相手の内容は残る', async () => {
		const a = openCached();
		await a.write('A');
		await a.hide();
		saveNotebook(json('B'), window.localStorage.getItem(NOTEBOOK_STORAGE_KEY), 'B');
		await a.back();
		expect([a.shown(), kept()]).toEqual(['B', []]);
		await fireEvent.click(a.button('ti-arrow-back-up'));
		await leave();
		expect([a.shown(), stored(), kept()]).toEqual(['A', 'A', ['B']]);
	});

	test('読めないものに変わっていれば、画面は変えない', async () => {
		const a = openCached();
		await a.write('A');
		await a.hide();
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, '{"broken');
		await a.back();
		expect(a.shown()).toBe('A');
		await a.write('A2');
		expect([stored(), window.localStorage.getItem(UNREADABLE)]).toEqual(['A2', '{"broken']);
	});
});

describe('「置き換えますか」のあいだに、ほかのタブが保存する', () => {
	const start = async () => {
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, json('元'));
		window.sessionStorage.setItem(NOTEBOOK_HANDOFF_KEY, json('添付'));
		let answer!: (v: { canceled: boolean }) => void;
		confirm.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
		const a = open({ open: 'handoff' });
		saveNotebook(json('B'), json('元'), 'B');
		window.dispatchEvent(new StorageEvent('storage', { key: NOTEBOOK_STORAGE_KEY }));
		await nextTick();
		// 聞いている内容を変えない
		expect(a.shown()).toBe('元');
		return { a, answer };
	};
	test('置き換えれば、相手の内容は取り分ける', async () => {
		const { a, answer } = await start();
		answer({ canceled: false });
		await waitFor(() => expect(a.shown()).toBe('添付'));
		await leave();
		expect([stored(), kept()]).toEqual(['添付', ['B']]);
	});
	test('やめれば、相手の内容に合わせる', async () => {
		const { a, answer } = await start();
		answer({ canceled: true });
		await waitFor(() => expect(a.shown()).toBe('B'));
		await leave();
		expect([stored(), kept()]).toEqual(['B', []]);
	});
});

test('3 つのタブで、書く・元に戻す・やり直す・取り分けを開くを乱数で続けても、画面にある内容は端末にある', async () => {
	let seed = 11;
	const rnd = (n: number) => Math.floor((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32 * n);
	for (let k = 0; k < 12; k++) {
		window.localStorage.clear();
		cleanup();
		const tabs = [open(), open(), open()];
		/** 続きを書いた、もとの内容と、2 つのタブで開いて片方で離れた内容。端末には、同じ文のものは 1 つだけで、書いたあとのものが残る */
		const old = new Set(['']);
		let checked = 0;
		for (let i = 0; i < 20; i++) {
			const t = tabs[rnd(3)];
			const act = rnd(8);
			if (tabs.some(q => q !== t && q.shown() === t.shown())) old.add(t.shown());
			const back = t.button('ti-arrow-back-up');
			const forward = t.button('ti-arrow-forward-up');
			const names = [...t.container.querySelectorAll('[data-kept] b')].map(b => b.textContent!);
			if (act === 0 && !back.disabled) await fireEvent.click(back);
			else if (act === 1 && !forward.disabled) await fireEvent.click(forward);
			else if (act <= 3 && names.length > 0) await t.openKept(names[rnd(names.length)]);
			else {
				old.add(t.shown());
				await t.type(`${k}-${i}`);
			}
			await leave();
			window.dispatchEvent(new StorageEvent('storage', { key: NOTEBOOK_KEPT_KEY }));
			await nextTick();
			const have = [stored(), ...kept()];
			if (have.length > NOTEBOOK_KEPT_MAX) break;
			for (const q of tabs) {
				if (old.has(q.shown())) continue;
				expect(have).toContain(q.shown());
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(10);
	}
}, 60_000);
