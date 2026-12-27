/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, fireEvent, render } from '@testing-library/vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { collectFigures } from '@/utility/mech-figure-list.js';

const uploads = vi.hoisted(() => [] as { resolve: (file: unknown) => void; reject: (err?: unknown) => void; aborted: boolean }[]);
vi.mock('@/utility/drive.js', () => ({
	uploadFile: () => {
		const upload = { aborted: false } as typeof uploads[number];
		const filePromise = new Promise((resolve, reject) => Object.assign(upload, { resolve, reject }));
		uploads.push(upload);
		return { filePromise, abort: () => { upload.aborted = true; upload.reject(new Error('aborted')); } };
	},
}));
vi.mock('@/utility/mech-figure-image.js', () => ({
	FIGURE_MAX_BYTES: 500_000,
	renderFigureImage: async () => ({ blob: new Blob(['x'], { type: 'image/png' }), width: 10, height: 10, mode: 'full', scale: 2 }),
}));
const lookups = vi.hoisted(() => [] as AbortSignal[]);
vi.mock('@/utility/doi.js', async importOriginal => ({
	...await importOriginal<typeof import('@/utility/doi.js')>(),
	hasDoiConsent: () => true,
	lookupDoi: (_doi: string, { signal }: { signal: AbortSignal }) => {
		lookups.push(signal);
		return new Promise(resolve => signal.addEventListener('abort', () => resolve({ error: 'aborted' })));
	},
}));

const { default: MkMechFigureAttachDialog } = await import('@/components/MkMechFigureAttachDialog.vue');
const { default: MkMechDoiDialog } = await import('@/components/MkMechDoiDialog.vue');

let now = 0;
const settle = () => new Promise(resolve => window.setTimeout(resolve, 20));
const button = (label: string) => {
	const found = [...window.document.querySelectorAll('button')].find(b => b.textContent!.trim() === label);
	if (found == null) throw new Error(`${label} が無い`);
	return found;
};

beforeEach(() => {
	uploads.length = 0;
	lookups.length = 0;
	now = 10_000;
	vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('図を画像で添付する窓', () => {
	async function open() {
		const view = render(MkMechFigureAttachDialog, {
			props: { figures: collectFigures('$[ra 1.6] $[ra 3.2]').map(figure => ({ figure, attached: false })), filesNow: 0 },
			global: { components, directives },
		});
		await settle();
		return view;
	}

	const { attach, stop } = { attach: i18n.ts._mech._figureAttach.attach, stop: i18n.ts._mech._figureAttach.stop };

	test('「添付」を二重押ししても、中止にならない。間を空けて押すと中止になる', async () => {
		await open();
		await fireEvent.click(button(attach));
		now += 200;
		await fireEvent.click(button(stop));
		await settle();
		expect(uploads.map(u => u.aborted)).toEqual([false]);
		now += 400;
		await fireEvent.click(button(stop));
		await settle();
		expect(uploads.map(u => u.aborted)).toEqual([true]);
	});

	test('中止したあとは「添付」に焦点が移り、もう一度始められる', async () => {
		const view = await open();
		await fireEvent.click(button(attach));
		await settle();
		expect(window.document.activeElement).toBe(button(stop));
		now += 1000;
		await fireEvent.click(button(stop));
		await settle();
		expect(window.document.activeElement).toBe(button(attach));
		await fireEvent.click(button(attach));
		await settle();
		uploads[1].resolve({ id: 'a' });
		await settle();
		uploads[2].resolve({ id: 'b' });
		await settle();
		expect(view.emitted('attached')).toHaveLength(2);
		expect(view.emitted('done')).toHaveLength(1);
	});

	test('上げられなかったら選ぶ画面に戻り、残りだけをもう一度試せる', async () => {
		const view = await open();
		await fireEvent.click(button(attach));
		await settle();
		uploads[0].resolve({ id: 'a' });
		await settle();
		uploads[1].reject();
		await settle();
		expect(uploads).toHaveLength(2);
		expect(window.document.body.textContent).toContain(i18n.ts.failedToUpload);
		await fireEvent.click(button(attach));
		await settle();
		uploads[2].resolve({ id: 'b' });
		await settle();
		expect(view.emitted('attached')!.map(e => (e as [{ source: string }])[0].source)).toEqual(['$[ra 1.6]', '$[ra 3.2]']);
		expect(view.emitted('done')).toHaveLength(1);
	});
});

describe('DOI の窓', () => {
	test('調べるボタンを二重押ししても、中止にならない', async () => {
		render(MkMechDoiDialog, { props: { initial: '10.1000/xyz123' }, global: { components, directives } });
		await settle();
		await fireEvent.click(button(i18n.ts._mech._doi.search));
		now += 200;
		await fireEvent.click(button(i18n.ts._mech._figureAttach.stop));
		expect(lookups.map(s => s.aborted)).toEqual([false]);
		now += 400;
		await fireEvent.click(button(i18n.ts._mech._figureAttach.stop));
		expect(lookups.map(s => s.aborted)).toEqual([true]);
	});
});
