/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの保存・共有・帯と、CSV の表の試験（Mech-Misskey 2026.12.0-mech.9）

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import type * as Misskey from 'misskey-js';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import MkMechNotebookFigure from '@/components/MkMechNotebookFigure.vue';
import MkMechNotebookPlot from '@/components/MkMechNotebookPlot.vue';
import MkMediaCsv from '@/components/MkMediaCsv.vue';
import MkMediaNotebook from '@/components/MkMediaNotebook.vue';
import XNotebook from '@/pages/mech-notebook.vue';
import { i18n } from '@/i18n.js';
import { evaluateNotebook } from '@/utility/notebook-eval.js';
import { NOTEBOOK_HANDOFF_KEY, serializeNotebook } from '@/utility/notebook-file.js';
import type { Notebook, NotebookCell } from '@/utility/notebook-file.js';
import { NOTEBOOK_KEPT_KEY, NOTEBOOK_KEPT_MAX, NOTEBOOK_STORAGE_KEY, readKept, saveNotebook } from '@/utility/notebook-store.js';
import 'intersection-observer';

const { uploadFile, confirm, post, alert } = vi.hoisted(() => ({ uploadFile: vi.fn(), confirm: vi.fn(), post: vi.fn(), alert: vi.fn() }));
vi.mock('@/utility/drive.js', async importOriginal => ({ ...await importOriginal<object>(), uploadFile }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), confirm, post, alert }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), $i: { id: 'me', policies: {} } }));
const renderNotebookImages = vi.hoisted(() => vi.fn());
vi.mock('@/utility/notebook-image.js', () => ({ renderNotebookImages }));
// ログインしていると、部品の読み込みで設定を取りに行く
const showFile = vi.hoisted(() => vi.fn());
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: async (endpoint: string, params: { fileId: string }) => endpoint === 'i/registry/keys' ? [] : endpoint === 'drive/files/show' ? showFile(params.fileId) : {} }));

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

const global = { directives, components };
const text = (s: string): NotebookCell => ({ kind: 'text', text: s });
const book = (title: string, ...cells: NotebookCell[]): Notebook => ({ type: 'mech-notebook', version: 1, title, cells });
const json = (title: string) => serializeNotebook(book(title, text('a')));
const driveFile = (name: string, o: Partial<Misskey.entities.DriveFile> = {}) => ({ id: name, type: 'application/octet-stream', name, url: `https://example.invalid/${name}`, size: 10, isSensitive: false, properties: {}, comment: null, ...o }) as Misskey.entities.DriveFile;

beforeEach(() => {
	window.localStorage.clear();
	window.sessionStorage.clear();
	uploadFile.mockReset();
	post.mockReset();
	alert.mockReset();
	showFile.mockReset().mockResolvedValue({});
	confirm.mockReset().mockResolvedValue({ canceled: false });
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const stored = () => JSON.parse(window.localStorage.getItem(NOTEBOOK_STORAGE_KEY)!).title;

describe('保存の取り合い', () => {
	test('知らない内容があれば、取り分けてから書く', () => {
		saveNotebook(json('a1'), null, 'A');
		saveNotebook(json('b1'), null, 'B');
		expect(stored()).toBe('b1');
		expect(readKept()).toMatchObject([{ id: 'A', json: json('a1') }]);
		// 交互に保存しても、相手の最後の内容が 1 つ残るだけ
		saveNotebook(json('a2'), json('a1'), 'A');
		expect(readKept()).toMatchObject([{ id: 'B', json: json('b1') }]);
		saveNotebook(json('a3'), json('a2'), 'A');
		saveNotebook(json('b2'), json('b1'), 'B');
		expect(readKept()).toMatchObject([{ id: 'A', json: json('a3') }]);
		expect(stored()).toBe('b2');
	});
	test('続きを保存するだけなら、取り分けない。空のものも取り分けない', () => {
		saveNotebook(json('a1'), null, 'A');
		saveNotebook(json('a2'), json('a1'), 'B');
		saveNotebook(json('a2'), json('a1'), 'A');
		expect(readKept()).toEqual([]);
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, serializeNotebook(book('')));
		saveNotebook(json('a3'), json('a2'), 'A');
		expect(readKept()).toEqual([]);
	});
	test('数は上限まで。壊れた控えは無いものとして扱う', () => {
		for (let i = 0; i < NOTEBOOK_KEPT_MAX + 3; i++) saveNotebook(json(`t${i}`), null, `T${i}`);
		expect(readKept().map(k => k.id)).toEqual(['T2', 'T3', 'T4', 'T5', 'T6']);
		for (const s of ['{', '{}', '[null,1,{"id":1}]']) {
			window.localStorage.setItem(NOTEBOOK_KEPT_KEY, s);
			expect(readKept()).toEqual([]);
		}
	});
	test('取り分けられなければ、上書きもしない', () => {
		saveNotebook(json('a1'), null, 'A');
		const setItem = window.localStorage.setItem;
		window.localStorage.setItem = (key: string, value: string) => {
			if (key === NOTEBOOK_KEPT_KEY) throw new Error('quota');
			setItem.call(window.localStorage, key, value);
		};
		try {
			expect(() => saveNotebook(json('b1'), null, 'B')).toThrow('quota');
		} finally {
			window.localStorage.setItem = setItem;
		}
		expect(stored()).toBe('a1');
	});
});

describe('2 つのタブ', () => {
	const open = (props: { open?: string } = {}) => {
		const { container } = render(XNotebook, { props, global });
		const title = () => container.querySelector('input')!;
		return {
			container, title,
			kept: () => [...container.querySelectorAll('[data-kept]')],
			// ページを離れるときと同じに、待たずに保存する
			write: async (s: string) => {
				await fireEvent.update(title(), s);
				window.dispatchEvent(new Event('pagehide'));
				await nextTick();
			},
		};
	};
	/** ほかのタブの保存を知らせる（同じタブには届かない） */
	const notify = async (key: string) => {
		window.dispatchEvent(new StorageEvent('storage', { key, newValue: window.localStorage.getItem(key) }));
		await nextTick();
	};

	test('先に開いたタブが書いても、後のタブの内容が残り、入れ替えて開ける', async () => {
		const a = open();
		await a.write('A の本');
		const b = open();
		expect(b.title().value).toBe('A の本');
		await b.write('B の本');
		// 続きを書いただけなので、まだぶつかっていない
		expect([a.kept().length, b.kept().length, readKept().length]).toEqual([0, 0, 0]);
		await a.write('A の続き');
		expect(stored()).toBe('A の続き');
		expect(a.kept().map(k => k.querySelector('b')!.textContent)).toEqual(['B の本']);
		expect(confirm).not.toHaveBeenCalled();
		await a.write('A の続きの続き');
		expect(a.kept()).toHaveLength(1);

		await fireEvent.click(a.kept()[0].querySelector('button')!);
		expect(a.title().value).toBe('B の本');
		expect(stored()).toBe('B の本');
		expect(a.kept().map(k => k.querySelector('b')!.textContent)).toEqual(['A の続きの続き']);
		// 元に戻すこともできる
		await fireEvent.click(a.container.querySelector('button:has(.ti-arrow-back-up)')!);
		expect(a.title().value).toBe('A の続きの続き');
	});

	test('自分の内容は、相手の側にだけ出る。消すときは聞く', async () => {
		const a = open();
		await a.write('A');
		const b = open();
		await b.write('B');
		await a.write('A2');
		await notify(NOTEBOOK_KEPT_KEY);
		expect([a.kept().length, b.kept().length]).toEqual([1, 0]);
		confirm.mockResolvedValueOnce({ canceled: true });
		await fireEvent.click(a.kept()[0].querySelector('button:has(.ti-trash)')!);
		expect(readKept()).toHaveLength(1);
		await fireEvent.click(a.kept()[0].querySelector('button:has(.ti-trash)')!);
		await waitFor(() => expect(a.kept()).toHaveLength(0));
		expect(readKept()).toEqual([]);
	});

	test('何も変えていないタブは、ほかのタブの保存に合わせる。変えたタブは変えない', async () => {
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, json('old'));
		const a = open();
		const b = open();
		await b.write('new');
		await notify(NOTEBOOK_STORAGE_KEY);
		expect([a.title().value, b.title().value]).toEqual(['new', 'new']);
		await b.write('newer');
		await notify(NOTEBOOK_STORAGE_KEY);
		expect(a.title().value).toBe('newer');
		await a.write('mine');
		await notify(NOTEBOOK_STORAGE_KEY);
		expect(b.title().value).toBe('newer');
		// 読めない形が入っても、表示は変えない
		const c = open();
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, '{"broken');
		await notify(NOTEBOOK_STORAGE_KEY);
		expect(c.title().value).toBe('mine');
	});

	test('添付から別のタブで開いて置き換えても、元のタブの続きとぶつからない', async () => {
		const a = open();
		await a.write('mine');
		window.sessionStorage.setItem(NOTEBOOK_HANDOFF_KEY, json('theirs'));
		const b = open({ open: 'handoff' });
		await waitFor(() => expect(b.title().value).toBe('theirs'));
		window.dispatchEvent(new Event('pagehide'));
		expect(stored()).toBe('theirs');
		await a.write('mine 2');
		expect([stored(), ...readKept().map(k => k.json)]).toEqual(['mine 2', json('theirs')]);
	});
});

describe('共有', () => {
	const share = () => document.querySelector('button:has(.ti-share)') as HTMLButtonElement;

	test('上げられなければボタンが戻り、もう一度試せる', async () => {
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, json('t'));
		render(XNotebook, { global });
		let fail!: () => void;
		uploadFile.mockReturnValueOnce({ filePromise: new Promise((_, reject) => { fail = () => reject(); }), abort: () => {} });
		await fireEvent.click(share());
		await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1));
		await nextTick();
		expect(share().disabled).toBe(true);
		// 回線切れや 502 では、理由なしで reject される
		fail();
		await waitFor(() => expect(share().disabled).toBe(false));
		expect(post).not.toHaveBeenCalled();

		const file = driveFile('t.mechnote.json');
		uploadFile.mockReturnValueOnce({ filePromise: Promise.resolve(file), abort: () => {} });
		await fireEvent.click(share());
		await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
		expect(post.mock.calls[0][0].initialFiles).toEqual([file]);
		await waitFor(() => expect(share().disabled).toBe(false));
	});

	/** 画像つきで共有する。ok は、上げるたびの成否 */
	async function press(...ok: boolean[]) {
		uploadFile.mockReset().mockImplementation((_blob: Blob, o: { name: string }) => ({
			filePromise: ok.shift() ? Promise.resolve(driveFile(o.name)) : Promise.reject(),
			abort: () => {},
		}));
		await fireEvent.click(share());
		await waitFor(() => expect(share().disabled).toBe(false));
		return uploadFile.mock.calls.map(c => c[1].name);
	}

	const posted = () => post.mock.calls.map(c => c[0].initialFiles.map((f: Misskey.entities.DriveFile) => f.name));
	const ALL = ['t.mechnote.json', 't-1.png', 't-2.png'];

	function openWithImages() {
		renderNotebookImages.mockReset().mockImplementation(async () => ({ blobs: [new Blob(['1']), new Blob(['2'])], omitted: 0 }));
		window.localStorage.setItem(NOTEBOOK_STORAGE_KEY, json('t'));
		const { container } = render(XNotebook, { global });
		const images = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
		return { container, toggle: () => fireEvent.click(images) };
	}

	test('途中で失敗したら、押し直したときは続きから上げる。済んだら、次は新しく上げる', async () => {
		const { toggle } = openWithImages();
		await toggle();
		expect(await press(true, true, false)).toEqual(ALL);
		expect(await press(false)).toEqual(['t-2.png']);
		expect(post).not.toHaveBeenCalled();
		expect(await press(true)).toEqual(['t-2.png']);
		expect(renderNotebookImages).toHaveBeenCalledTimes(1);
		expect(posted()).toEqual([ALL]);
		expect(await press(true, true, true)).toEqual(ALL);
		expect(posted()).toEqual([ALL, ALL]);
	});

	test('続きから上げる前に、上がった分がドライブから消えていれば、そのファイルだけ上げ直す', async () => {
		const { toggle } = openWithImages();
		await toggle();
		await press(true, true, false);
		expect(showFile).not.toHaveBeenCalled();
		showFile.mockImplementation(async (id: string) => {
			if (id === 't-1.png') throw Object.assign(new Error('No such file.'), { code: 'NO_SUCH_FILE' });
			return {};
		});
		expect(await press(true, true)).toEqual(['t-1.png', 't-2.png']);
		expect(showFile.mock.calls).toEqual([['t.mechnote.json'], ['t-1.png']]);
		expect(posted()).toEqual([ALL]);
		expect(alert).not.toHaveBeenCalled();
	});

	test('ドライブを確かめられないときは、知らせてやめ、覚えた分は残る', async () => {
		const { toggle } = openWithImages();
		await toggle();
		await press(true, true, false);
		showFile.mockRejectedValue(new TypeError('Failed to fetch'));
		expect(await press()).toEqual([]);
		expect(alert.mock.calls).toEqual([[{ type: 'error', title: i18n.ts.failedToUpload, text: i18n.ts.serverIsDead }]]);
		expect(post).not.toHaveBeenCalled();
		showFile.mockResolvedValue({});
		expect(await press(true)).toEqual(['t-2.png']);
		expect(posted()).toEqual([ALL]);
	});

	test('途中で失敗したあとに、内容か画像の有無を変えたら、はじめから上げる', async () => {
		const { container, toggle } = openWithImages();
		await toggle();
		await press(true, false);
		await fireEvent.update(container.querySelector('input')!, 'u');
		expect(await press(true, false)).toEqual(['u.mechnote.json', 'u-1.png']);
		await toggle();
		expect(await press(true)).toEqual(['u.mechnote.json']);
		expect(posted()).toEqual([['u.mechnote.json']]);
	});
});

describe('ノートブックの帯', () => {
	test('閲覧注意の覆いは、キーボードで開けるボタン', async () => {
		const outer = vi.fn();
		const { container } = render(MkMediaNotebook, { props: { media: driveFile('a.mechnote.json', { isSensitive: true }) }, global });
		container.addEventListener('keydown', outer);
		const cover = container.querySelector('button')!;
		expect(cover.type).toBe('button');
		expect(container.querySelector('a[download]')).toBeNull();
		await fireEvent.keyDown(cover, { key: 'Enter' });
		expect(outer).not.toHaveBeenCalled();
		await fireEvent.click(cover);
		await waitFor(() => expect(container.querySelector('a[download]')).not.toBeNull());
	});
	test('開いているあいだも、名前とダウンロードがある', async () => {
		vi.spyOn(window, 'fetch').mockResolvedValue(new Response(json('t')));
		const { container } = render(MkMediaNotebook, { props: { media: driveFile('a.mechnote.json') }, global });
		await fireEvent.click(container.querySelector('button:has(.ti-eye)')!);
		await waitFor(() => expect(container.querySelector('button:has(.ti-x)')).not.toBeNull());
		expect(container.querySelector('b')!.textContent).toBe('a.mechnote.json');
		expect(container.querySelector('a[download]')).not.toBeNull();
	});
});

describe('温度の注記', () => {
	const last = (...cells: NotebookCell[]) => evaluateNotebook(book('', ...cells)).cells.at(-1)!;
	const calc: NotebookCell = { kind: 'calc', text: 'T = 423 K' };
	const about = (el: Element) => [...el.querySelectorAll('div')].filter(d => /about/.test(d.className)).length;

	test('図に °C で入れたときだけ、図の下に出す', async () => {
		for (const [unit, n] of [['°C', 1], ['K', 0]] as const) {
			const result = last(calc, { kind: 'figure', text: `$[hx Th={T:${unit}} Tc=20 Ch=2000 Cc=4000 UA=1500 flow=counter]` });
			if (result.kind !== 'figure') throw new Error(result.kind);
			// 温度の差として換算するので、数は 423 のまま
			expect(result.source).toContain('Th=423 ');
			const { container } = render(MkMechNotebookFigure, { props: { result }, global });
			expect(about(container)).toBe(n);
			cleanup();
		}
	});
	test('グラフの軸が °C のときだけ、グラフの下に出す', async () => {
		for (const [unit, n] of [['°C', 1], ['K', 0]] as const) {
			const result = last(calc, { kind: 'plot', text: 'T*x', x: { name: 'x', unit: '', from: '0', to: '1' }, y: { unit, from: '', to: '' } });
			if (result.kind !== 'plot') throw new Error(result.kind);
			const { container } = render(MkMechNotebookPlot, { props: { result }, global });
			await waitFor(() => expect(container.querySelector('svg')).not.toBeNull(), { timeout: 3000 });
			expect(about(container)).toBe(n);
			cleanup();
		}
	});
});

describe('CSV の表', () => {
	async function openCsv(body: string) {
		vi.spyOn(window, 'fetch').mockResolvedValue(new Response(body));
		const outer = vi.fn();
		const { container } = render(MkMediaCsv, { props: { media: driveFile('a.csv') }, global });
		container.addEventListener('keydown', ev => outer((ev as KeyboardEvent).key));
		await fireEvent.click(container.querySelector('button:has(.ti-eye)')!);
		await waitFor(() => expect(container.querySelector('table')).not.toBeNull());
		return { container, outer };
	}

	test('表を動かすキーと、横軸の Enter は、ノートに届かない', async () => {
		const { container, outer } = await openCsv('t,v\n0,1\n1,2\n');
		const region = container.querySelector('[role="region"]')!;
		for (const key of ['ArrowUp', 'ArrowDown', 'PageDown', 'Home', 'End', 'Enter']) await fireEvent.keyDown(region, { key });
		expect(outer).not.toHaveBeenCalled();
		const select = container.querySelector('[role="combobox"], [tabindex="0"]:not([role="region"])')!;
		await fireEvent.keyDown(select, { key: 'Enter' });
		expect(outer).not.toHaveBeenCalled();
		// ほかのキー（次のノートへの j など）は、そのまま届く
		await fireEvent.keyDown(region, { key: 'j' });
		expect(outer.mock.calls).toEqual([['j']]);
	});
	test('長いセルは切って出す', async () => {
		const { container } = await openCsv(`a,b\n1,${'x'.repeat(500)}\n`);
		const cell = container.querySelector('tbody td:last-child')!;
		expect(cell.textContent).toBe(`${'x'.repeat(200)}…`);
		expect(cell.getAttribute('title')).toBe(cell.textContent);
	});
});
