/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の帯の、覆い・フォーカス・読めなかったときの表示の試験（Mech-Misskey で追加）

import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Component } from 'vue';
import type * as Misskey from 'misskey-js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { prefer } from '@/preferences.js';
import MkMedia3dfile from '@/components/MkMedia3dfile.vue';
import MkMediaBanner from '@/components/MkMediaBanner.vue';
import MkMediaCae from '@/components/MkMediaCae.vue';
import MkMediaCif from '@/components/MkMediaCif.vue';
import MkMediaCsv from '@/components/MkMediaCsv.vue';
import MkMediaDynamics from '@/components/MkMediaDynamics.vue';
import MkMediaGcode from '@/components/MkMediaGcode.vue';
import MkMediaList from '@/components/MkMediaList.vue';
import MkMediaModel from '@/components/MkMediaModel.vue';
import MkMediaNotebook from '@/components/MkMediaNotebook.vue';
import MkMediaSph from '@/components/MkMediaSph.vue';
import { i18n } from '@/i18n.js';
import { finalizeModel } from '@/utility/cae-model.js';
import { presetDefaults, presetModel } from '@/utility/cae-presets.js';
import { buildFigureAlt } from '@/utility/mech-figure-alt.js';
import 'intersection-observer';

const { default: MkMediaDrawing } = await vi.importActual<{ default: Component }>('@/components/MkMediaDrawing.vue');

const confirm = vi.hoisted(() => vi.fn());
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), confirm }));
// 部品の読み込みに失敗した（回線切れや、版が変わったあと）のと同じにする
vi.mock('@/components/MkMediaDrawing.vue', () => { throw new Error('chunk'); });
vi.mock('@/components/MkMechFigureBand.vue', () => { throw new Error('chunk'); });

const global = { components, directives };
const media = (name: string, o: Partial<Misskey.entities.DriveFile> = {}) => ({ id: name, name, type: 'application/octet-stream', size: 100, url: `https://example.com/files/${name}`, isSensitive: false, properties: {}, comment: null, ...o }) as Misskey.entities.DriveFile;
const active = () => window.document.activeElement;

const bands: [string, Component, string][] = [
	['3D', MkMedia3dfile, 'a.glb'],
	['CAE', MkMediaCae, 'a.mechcae.json'],
	['CIF', MkMediaCif, 'a.cif'],
	['CSV', MkMediaCsv, 'a.csv'],
	['図面', MkMediaDrawing, 'a.dxf'],
	['力学の砂場', MkMediaDynamics, 'a.mechdyn.json'],
	['G コード', MkMediaGcode, 'a.nc'],
	['STL', MkMediaModel, 'a.stl'],
	['ノートブック', MkMediaNotebook, 'a.mechnote.json'],
	['粒子法', MkMediaSph, 'a.mechsph.json'],
];

beforeEach(() => {
	confirm.mockReset().mockResolvedValue({ canceled: false });
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
	(prefer.s as { confirmWhenRevealingSensitiveMedia: boolean }).confirmWhenRevealingSensitiveMedia = false;
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('閲覧注意の覆い', () => {
	const cover = (component: Component, file: Misskey.entities.DriveFile) => {
		const { container } = render(component, { props: { media: file }, global });
		return { container, button: container.querySelector('button')! };
	};

	test.each([...bands, ['ふつうの添付', MkMediaBanner, 'a.zip'] as const])('%s: キーボードで押せるボタンで、Enter は外に届かない', async (_, component, name) => {
		const { container, button } = cover(component, media(name, { isSensitive: true }));
		const outer = vi.fn();
		container.addEventListener('keydown', outer);
		expect([button.type, button.querySelector('.ti-alert-triangle') != null, container.querySelector('a')]).toEqual(['button', true, null]);
		await fireEvent.keyDown(button, { key: 'Enter' });
		expect(outer).not.toHaveBeenCalled();
	});

	test.each(bands)('%s: 押すと「見る」へフォーカスが移る', async (_, component, name) => {
		const { container, button } = cover(component, media(name, { isSensitive: true }));
		button.focus();
		await fireEvent.click(button);
		await waitFor(() => expect(active()).toBe(container.querySelector('button:has(.ti-eye)')));
		expect(active()).not.toBeNull();
	});

	test.each([['ふつうの添付', MkMediaBanner, 'a.zip', 100], ['大きすぎる STL', MkMediaModel, 'a.stl', 1e10]] as const)('%s: 「見る」が無ければダウンロードへ', async (_, component, name, size) => {
		const { container, button } = cover(component, media(name, { isSensitive: true, size }));
		button.focus();
		await fireEvent.click(button);
		await waitFor(() => expect(container.querySelector('a[download]')).not.toBeNull());
		await waitFor(() => expect(active()).toBe(container.querySelector('a[download]')));
	});

	test('確認の窓にフォーカスが移っていても、開いたら帯に戻る。やめたら覆いのまま', async () => {
		(prefer.s as { confirmWhenRevealingSensitiveMedia: boolean }).confirmWhenRevealingSensitiveMedia = true;
		const dialog = window.document.createElement('button');
		window.document.body.append(dialog);
		const { container, button } = cover(MkMediaCsv, media('a.csv', { isSensitive: true }));
		confirm.mockImplementationOnce(async () => { dialog.focus(); return { canceled: true }; });
		button.focus();
		await fireEvent.click(button);
		await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
		expect(container.querySelector('button')).toBe(button);
		confirm.mockImplementationOnce(async () => { dialog.focus(); return { canceled: false }; });
		button.focus();
		await fireEvent.click(button);
		await waitFor(() => expect(active()).toBe(container.querySelector('button:has(.ti-eye)')));
		dialog.remove();
	});

	/** 覆いをキーボードで開き、フォーカスが移るまで待つ */
	const reveal = async () => {
		const { container, button } = cover(MkMediaCsv, media('a.csv', { isSensitive: true }));
		button.focus();
		await fireEvent.click(button);
		await waitFor(() => expect(active()).toBe(container.querySelector('button:has(.ti-eye)')));
	};
	/** いまのフォーカスでキーを押し、止められたかを返す */
	const press = (key: string, repeat = false) => {
		const ev = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
		active()!.dispatchEvent(ev);
		return ev.defaultPrevented;
	};

	test('押したままの Enter と Space の繰り返しは、離すまで、移った先のボタンを押さない', async () => {
		const on = vi.spyOn(window, 'addEventListener');
		const off = vi.spyOn(window, 'removeEventListener');
		const left = () => on.mock.calls.filter(c => ['keydown', 'keyup', 'blur'].includes(c[0]) && !off.mock.calls.some(o => o[0] === c[0] && o[1] === c[1] && o[2] === c[2])).length;
		await reveal();
		expect(left()).toBe(3);
		expect([press('Enter', true), press(' ', true), press('Tab', true)]).toEqual([true, true, false]);
		// 先に押していた Tab や Shift を離しただけでは、やめない
		await fireEvent.keyUp(active()!, { key: 'Shift' });
		expect([press('Enter', true), left()]).toEqual([true, 3]);
		await fireEvent.keyUp(active()!, { key: 'Enter' });
		expect([press('Enter'), press('Enter', true), left()]).toEqual([false, false, 0]);
	});

	test('離したことが届かなくても、新しく押したキーと、窓を離れたあとのキーは止めない', async () => {
		for (const end of [() => press('Enter'), () => window.dispatchEvent(new Event('blur'))]) {
			await reveal();
			end();
			expect(press('Enter', true)).toBe(false);
			cleanup();
		}
	});

	test('覆いにフォーカスが無ければ、フォーカスを取らない', async () => {
		const { container, button } = cover(MkMediaCsv, media('a.csv', { isSensitive: true }));
		const other = window.document.createElement('input');
		window.document.body.append(other);
		other.focus();
		await fireEvent.click(button);
		await waitFor(() => expect(container.querySelector('button:has(.ti-eye)')).not.toBeNull());
		expect(active()).toBe(other);
		other.remove();
	});
});

test('CAE の計算の切り替えは、まとまりとして読み上げられる', async () => {
	const { dims, load } = presetDefaults('column');
	vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(finalizeModel(presetModel('column', dims, load)!)))));
	const { container } = render(MkMediaCae, { props: { media: media('a.mechcae.json') }, global: { ...global, stubs: { MkCaePanel: true } } });
	await fireEvent.click(container.querySelector('button:has(.ti-eye)')!);
	const group = await waitFor(() => {
		const found = container.querySelector('[role="group"]');
		if (found == null) throw new Error('まだ読み込んでいない');
		return found;
	});
	expect(group.getAttribute('aria-label')).toBe(i18n.ts._mech._viewSwitch);
	const tabs = [...group.querySelectorAll('button')];
	expect(tabs.length).toBeGreaterThan(1);
	expect(tabs.map(b => b.getAttribute('aria-pressed'))).toEqual(tabs.map((_, i) => String(i === 0)));
	await fireEvent.click(tabs[1]);
	expect(tabs.map(b => b.getAttribute('aria-pressed'))).toEqual(tabs.map((_, i) => String(i === 1)));
});

describe('帯の部品を読めなかったとき', () => {
	test('ふつうの添付の帯になり、ダウンロードできる', async () => {
		const { container } = render(MkMediaList, { props: { mediaList: [media('a.dxf'), media('b.dxf', { isSensitive: true })] }, global });
		await waitFor(() => expect(container.querySelector('a[download="a.dxf"]')).not.toBeNull(), { timeout: 5000 });
		const link = container.querySelector('a[download="a.dxf"]')!;
		expect(link.getAttribute('href')).toBe('https://example.com/files/a.dxf');
		// 読めなかった理由を、属性として出さない
		expect(container.innerHTML).not.toContain('error=');
		// 閲覧注意は、覆いのまま
		expect(container.querySelector('a[download="b.dxf"]')).toBeNull();
		await fireEvent.click(container.querySelector('button:has(.ti-alert-triangle)')!);
		await waitFor(() => expect(container.querySelector('a[download="b.dxf"]')).not.toBeNull());
	});

	test('本文の図の画像の帯は、画像ごとのダウンロードになる', async () => {
		const source = '$[gear m2 z20 z40]';
		const image = media('gear.png', { type: 'image/png', thumbnailUrl: 'about:blank', comment: buildFigureAlt('平歯車', source, 'ja'), properties: { width: 960, height: 600 } });
		const { container } = render(MkMediaList, { props: { mediaList: [image], note: { text: source, cw: null } }, global });
		await waitFor(() => expect(container.querySelector('a[download="gear.png"]')).not.toBeNull(), { timeout: 5000 });
	});
});
