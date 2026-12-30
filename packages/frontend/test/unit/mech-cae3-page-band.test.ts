/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3 次元 CAE の添付の帯（STL の「解析する」と *.mechcae3.json）と、入口の試験（Mech-Misskey で追加）

import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import type * as Misskey from 'misskey-js';
import { box, toBinaryStl } from './mech-cae3-shapes.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkMediaCae3 from '@/components/MkMediaCae3.vue';
import MkMediaList from '@/components/MkMediaList.vue';
import MkMediaModel from '@/components/MkMediaModel.vue';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import { isCaeFile } from '@/utility/cae-file.js';
import { isCae3File } from '@/utility/cae3/file.js';
import { takeCae3Handoff } from '@/utility/cae3/handoff.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { isNotebookFile, isDynFile } from '@/utility/preview-kind.js';
import { isSphFile } from '@/utility/sph-file.js';
import { STL_MAX_BYTES, isStlFile } from '@/utility/stl.js';
import '@/router.js';
import { ROUTE_DEF } from '@/router.definition.js';
import 'intersection-observer';

const { push, confirm } = vi.hoisted(() => ({ push: vi.fn(), confirm: vi.fn() }));
vi.mock('@/router.js', async importOriginal => ({ ...await importOriginal<object>(), useRouter: () => ({ push, useListener: () => {} }) }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), confirm }));

const global = { components, directives };
const T = i18n.ts._mech._cae3;
const beam = toBinaryStl(box(40, 10, 10).out);
const media = (name: string, o: Partial<Misskey.entities.DriveFile> = {}) => ({ id: name, name, type: 'application/octet-stream', size: beam.byteLength, url: `https://example.com/files/${name}`, isSensitive: false, properties: {}, comment: null, ...o }) as Misskey.entities.DriveFile;
const json = {
	type: 'mech-cae3', version: 1, unit: 'inch', stl: { sha256: 'a'.repeat(64), bytes: beam.byteLength, name: 'beam.stl', url: 'https://evil.example/x.stl' }, url: 'https://evil.example/y.stl',
	material: { name: 'SS400', E: 200000, nu: 0.3, rho: 7850, alpha: 1e-5, sy: 245 }, supports: [{ face: { tri: 0, angle: 10 }, fix: 'all' }], loads: [], gravity: [0, 0, -9.8],
	cells: 500, view: { quantity: 'mises', dir: [0, -1, 0], up: [0, 0, 1] },
};
const conditions = (o: Partial<Misskey.entities.DriveFile> = {}) => media('beam.mechcae3.json', { type: 'application/json', size: 700, ...o });
let body = '';

const button = (root: Element, label: string) => {
	const b = [...root.querySelectorAll('button')].find(x => x.textContent!.trim() === label);
	if (b == null) throw new Error(`${label} が無い`);
	return b;
};
const settle = () => new Promise(resolve => window.setTimeout(resolve, 20));

beforeEach(() => {
	body = JSON.stringify(json);
	push.mockReset();
	confirm.mockReset().mockResolvedValue({ canceled: false });
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(window, 'fetch').mockImplementation(async () => new Response(body));
	takeCae3Handoff();
});
afterEach(() => {
	(prefer.s as { confirmWhenRevealingSensitiveMedia: boolean }).confirmWhenRevealingSensitiveMedia = false;
	cleanup();
	vi.restoreAllMocks();
});

describe('見分け', () => {
	test.each([['a.mechcae3.json', 'application/json'], ['A.MECHCAE3.JSON', 'text/plain'], ['a.mechcae3.json', 'application/octet-stream']])('%s（%s）は、3 次元の条件だけに当たる', (name, type) => {
		const f = media(name, { type });
		expect(isCae3File(f)).toBe(true);
		expect([isCaeFile, isSphFile, isNotebookFile, isDynFile, isStlFile].some(fn => fn(f))).toBe(false);
	});

	test('2 次元の条件や、種類の違うファイルは当たらない', () => {
		for (const f of [media('a.mechcae.json', { type: 'application/json' }), media('a.json', { type: 'application/json' }), media('a.mechcae3.json', { type: 'text/html' })]) expect(isCae3File(f)).toBe(false);
	});

	test('ページの道。引数は open だけ', () => {
		expect(ROUTE_DEF.find(r => r.path === '/mech-cae3')).toMatchObject({ query: { open: 'open' }, loginRequired: false });
	});
});

describe('STL の帯', () => {
	test('「解析する」は、ファイルを読まずに渡して、ページを開く。引数にアドレスを書かない', async () => {
		const file = media('beam.stl');
		const { container } = render(MkMediaModel, { props: { media: file }, global });
		await fireEvent.click(button(container, T._file.analyze));
		expect(window.fetch).not.toHaveBeenCalled();
		expect(push).toHaveBeenCalledWith('/mech-cae3', { query: { open: 'handoff' } });
		expect(takeCae3Handoff()).toEqual({ model: null, stls: [{ url: file.url, name: 'beam.stl', size: beam.byteLength }] });
	});

	test('大きすぎる STL と、覆いの付いた STL には出さない', () => {
		for (const o of [{ size: STL_MAX_BYTES + 1 }, { isSensitive: true }]) {
			const { container } = render(MkMediaModel, { props: { media: media('beam.stl', o) }, global });
			expect(container.textContent).not.toContain(T._file.analyze);
			cleanup();
		}
	});
});

describe('条件の帯', () => {
	const show = (files: Misskey.entities.DriveFile[], file = conditions()) => render(MkMediaCae3, { props: { media: file, files: [file, ...files] }, global }).container;

	test('押すまで読まない。押すと中身が出て、STL は読まない', async () => {
		const root = show([media('beam.stl')]);
		await settle();
		expect(window.fetch).not.toHaveBeenCalled();
		await fireEvent.click(button(root, T._file.viewModel));
		await waitFor(() => expect(root.textContent).toContain('SS400'));
		expect(vi.mocked(window.fetch).mock.calls.map(c => c[0])).toEqual([conditions().url]);
		expect(root.textContent).toContain(i18n.tsx._mech._cae3._file.counts({ supports: 1, loads: 1 }));
		expect(root.textContent).not.toContain(T._file.noStlHere);
	});

	test('「解析する」で、大きさの合う同じノートの STL だけを渡す。中の URL は渡さない', async () => {
		const root = show([media('beam.stl'), media('big.stl', { size: 9999 }), media('a.png', { type: 'image/png' })]);
		await fireEvent.click(button(root, T._file.viewModel));
		await waitFor(() => expect(root.textContent).toContain('SS400'));
		await fireEvent.click(button(root, T._file.analyze));
		await waitFor(() => expect(push).toHaveBeenCalledWith('/mech-cae3', { query: { open: 'handoff' } }));
		const h = takeCae3Handoff()!;
		expect(h.stls.map(f => f.name)).toEqual(['beam.stl']);
		expect(JSON.stringify(h)).not.toContain('evil.example');
	});

	test('STL が付いていなければ知らせる。それでもページは開ける', async () => {
		const root = show([]);
		await fireEvent.click(button(root, T._file.viewModel));
		await waitFor(() => expect(root.textContent).toContain(T._file.noStlHere));
		await fireEvent.click(button(root, T._file.analyze));
		await waitFor(() => expect(push).toHaveBeenCalled());
		expect(takeCae3Handoff()!.stls).toEqual([]);
	});

	test('閲覧注意の STL は、確かめてから渡す', async () => {
		(prefer.s as { confirmWhenRevealingSensitiveMedia: boolean }).confirmWhenRevealingSensitiveMedia = true;
		confirm.mockResolvedValueOnce({ canceled: true });
		const root = show([media('beam.stl', { isSensitive: true })]);
		await fireEvent.click(button(root, T._file.viewModel));
		await waitFor(() => expect(root.textContent).toContain('SS400'));
		await fireEvent.click(button(root, T._file.analyze));
		await waitFor(() => expect(push).toHaveBeenCalled());
		expect(takeCae3Handoff()!.stls).toEqual([]);
	});

	test('壊れたもの・新しい版は理由を出し、もう一度押せる。大きすぎるものは押せない', async () => {
		body = '{';
		const root = show([]);
		await fireEvent.click(button(root, T._file.viewModel));
		await waitFor(() => expect(root.querySelector('[role="alert"]')!.textContent).toContain(i18n.ts._mech._caeFile.loadFailed));
		body = JSON.stringify({ ...json, version: 9 });
		await fireEvent.click(button(root, T._file.viewModel));
		await waitFor(() => expect(root.querySelector('[role="alert"]')!.textContent).toContain(i18n.ts._mech._caeFile.newer));
		cleanup();
		expect(show([], conditions({ size: CAE3_LIMITS.fileBytes + 1 })).querySelector('button')).toBeNull();
	});

	test('覆いの付いた条件は、開くまで名前も出さない', async () => {
		const root = show([], conditions({ isSensitive: true }));
		expect(root.textContent).not.toContain('beam');
		await fireEvent.click(root.querySelector('button')!);
		await waitFor(() => expect(root.textContent).toContain('beam.mechcae3.json'));
		expect(window.fetch).not.toHaveBeenCalled();
	});

	test('添付の一覧では、STL と条件が 1 つずつの帯になり、同じノートの STL が渡る', async () => {
		const { container } = render(MkMediaList, { props: { mediaList: [media('beam.stl'), conditions()] }, global });
		await waitFor(() => expect(container.textContent).toContain(T._file.viewModel));
		await nextTick();
		expect(window.fetch).not.toHaveBeenCalled();
		await fireEvent.click(button(container, T._file.viewModel));
		await waitFor(() => expect(container.textContent).toContain('SS400'));
		expect(container.textContent).not.toContain(T._file.noStlHere);
	});
});
