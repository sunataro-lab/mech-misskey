/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 結晶構造（.cif）の帯の試験。3D の描画は、本物の WebGL が無いので差し替える

import { cleanup, fireEvent, render } from '@testing-library/vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import type { CrystalModel } from '@/utility/cif.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';

const views = vi.hoisted(() => [] as { models: CrystalModel[]; styles: string[]; disposed: number; resets: number }[]);
const webgl = vi.hoisted(() => ({ ok: true }));
vi.mock('@/utility/crystal-viewer.js', () => ({
	createCrystalViewer: (_canvas: unknown, _stage: unknown, first: CrystalModel) => {
		if (!webgl.ok) throw new Error('no webgl');
		const view = { models: [first], styles: [] as string[], disposed: 0, resets: 0 };
		views.push(view);
		return {
			reset: () => { view.resets++; }, rotate: () => {}, zoom: () => {}, setFrameColor: () => {},
			setModel: (m: CrystalModel) => { view.models.push(m); }, setStyle: (s: string) => { view.styles.push(s); }, dispose: () => { view.disposed++; },
		};
	},
}));

const { default: MkMediaCif } = await import('@/components/MkMediaCif.vue');

const HEAD = 'data_a\n_chemical_formula_sum \'Cs Cl\'\n_cell_length_a 4.123(1)\n_cell_length_b 4.123(1)\n_cell_length_c 4.123(1)\n_symmetry_space_group_name_H-M \'P m -3 m\'\n';
const OPS = 'loop_\n_symmetry_equiv_pos_as_xyz\nx,y,z\n-x,-y,-z\n';
const ATOMS = 'loop_\n_atom_site_label\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\nCs1 0 0 0\nCl1 0.5 0.5 0.5\n';

let body = '';
const settle = async () => {
	for (let i = 0; i < 12; i++) await new Promise(resolve => window.setTimeout(resolve, 5));
};
const file = (extra = {}) => ({ id: 'a', name: 'cscl.cif', type: 'text/plain', size: 300, url: 'https://example.com/a', isSensitive: false, ...extra }) as unknown as Misskey.entities.DriveFile;
const show = (extra = {}) => render(MkMediaCif, { props: { media: file(extra) }, global: { components, directives } });
type View = ReturnType<typeof show>;
const button = (view: View, label: string) => {
	const found = [...view.container.querySelectorAll('button')].find(b => b.textContent!.trim() === label);
	if (found == null) throw new Error(`${label} が無い`);
	return found;
};
const text = (view: View) => view.container.textContent!;

beforeEach(() => {
	views.length = 0;
	webgl.ok = true;
	body = HEAD + OPS + ATOMS;
	vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
	window.fetch = globalThis.fetch;
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function opened(extra = {}) {
	const view = show(extra);
	await fireEvent.click(button(view, i18n.ts._mech._model.view3d));
	await settle();
	return view;
}

describe('結晶構造の帯', () => {
	test('押すまで読まない。開くと、化学式・空間群・格子定数・原子の数・元素が文字で出る', async () => {
		const view = show();
		await settle();
		expect(window.fetch).not.toHaveBeenCalled();
		await fireEvent.click(button(view, i18n.ts._mech._model.view3d));
		await settle();
		expect(views).toHaveLength(1);
		for (const s of ['Cs Cl', 'P m -3 m', '4.123(1)', i18n.tsx._mech._cif.atoms({ n: '2' }), i18n.tsx._mech._cif.drawn({ atoms: '9', bonds: '20' })]) expect(text(view)).toContain(s);
		expect([...view.container.querySelectorAll('li')].map(li => li.textContent!.trim())).toEqual(['Cs 1', 'Cl 1']);
		expect(text(view)).not.toContain(i18n.ts._mech._cif.lacking);
		await fireEvent.click(button(view, i18n.ts._mech._model.close));
		expect(views[0].disposed).toBe(1);
		expect(view.container.querySelector('canvas')).toBeNull();
	});

	test('繰り返しと、球の大きさを変える', async () => {
		const view = await opened();
		await fireEvent.click(button(view, '3×3×3'));
		await settle();
		expect(views[0].models.map(m => m.repeat)).toEqual([1, 3]);
		expect(button(view, '3×3×3').getAttribute('aria-pressed')).toBe('true');
		await fireEvent.click(button(view, i18n.ts._mech._cif.space));
		expect(views[0].styles).toEqual(['space']);
		expect(text(view)).toContain(i18n.ts._mech._cif.spaceNote);
	});

	test('続けて押したら、最後に選んだものだけを描く', async () => {
		const view = await opened();
		fireEvent.click(button(view, '2×2×2'));
		fireEvent.click(button(view, '3×3×3'));
		await settle();
		expect(views[0].models.map(m => m.repeat)).toEqual([1, 3]);
	});

	test('対称操作が書かれていないと、足りない図だと知らせる', async () => {
		body = HEAD + ATOMS;
		expect(text(await opened())).toContain(i18n.ts._mech._cif.lacking);
	});

	test('3D を描けない端末でも、中身は文字で出る', async () => {
		webgl.ok = false;
		const view = await opened();
		expect(text(view)).toContain(i18n.ts._mech._file3d.noWebgl);
		expect(text(view)).toContain('P m -3 m');
		expect(view.container.querySelector('canvas')).toBeNull();
	});

	test('壊れているときは理由を出し、もう一度押せる', async () => {
		body = HEAD + OPS + ATOMS.slice(0, -5);
		const view = await opened();
		expect(view.container.querySelector('[role="alert"]')!.textContent).toContain(i18n.ts._mech._cif.broken);
		body = HEAD + OPS.replace('-x,-y,-z', 'x,x,<img>') + ATOMS;
		await fireEvent.click(button(view, i18n.ts._mech._model.view3d));
		await settle();
		// ファイルの中の文字は、文字として出る
		expect(view.container.querySelector('[role="alert"]')!.textContent).toContain('x,x,<img>');
		expect(view.container.querySelector('img')).toBeNull();
	});

	test('大きすぎるファイルは、見るボタンを出さない。読み取りの途中で閉じたら何も出さない', async () => {
		const big = show({ size: 2 * 1024 * 1024 + 1 });
		expect(text(big)).not.toContain(i18n.ts._mech._model.view3d);
		cleanup();
		const view = show();
		await fireEvent.click(button(view, i18n.ts._mech._model.view3d));
		await fireEvent.click(button(view, i18n.ts._mech._model.close));
		await settle();
		expect(views).toHaveLength(0);
		expect(button(view, i18n.ts._mech._model.view3d)).toBeTruthy();
	});

	test('閲覧注意のファイルは、覆いのボタンを出す', async () => {
		const view = show({ isSensitive: true });
		expect(text(view)).not.toContain('cscl.cif');
		expect(view.container.querySelector('button')!.getAttribute('type')).toBe('button');
	});
});
