/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元 CAE の軸対称（2026.12.0-mech.8）の画面。$[cae cylinder …] と編集ページで、使えない欄・量のボタン・理由・単位を見る

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkMfmCae from '@/components/MkMfmCae.vue';
import XMechCae from '@/pages/mech-cae.vue';
import { runCae } from '@/utility/cae-run.js';
import type { CaeRequest } from '@/utility/cae-run.js';
import { i18n } from '@/i18n.js';

// Worker の代わりに、その場で解く
vi.mock('@/utility/cae-client.js', () => ({
	startCae: (req: CaeRequest) => ({ promise: Promise.resolve(runCae(JSON.parse(JSON.stringify(req)) as CaeRequest)), cancel: () => {} }),
}));

const global = { directives, components };
const cae = i18n.ts._mech._cae;
const editor = i18n.ts._mech._caeEditor;

/** 見張り始めたらすぐに、見えたと知らせる（カードは見えてから中を描く） */
class VisibleObserver {
	constructor(private cb: (entries: { isIntersecting: boolean; target: Element }[]) => void) {}
	observe(target: Element) { this.cb([{ isIntersecting: true, target }]); }
	unobserve() {}
	disconnect() {}
}

beforeEach(() => {
	vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
	vi.stubGlobal('IntersectionObserver', VisibleObserver);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function button(root: Element, label: string): HTMLButtonElement {
	const b = [...root.querySelectorAll('button')].find(x => x.textContent.trim() === label);
	if (b == null) throw new Error(`button not found: ${label}`);
	return b;
}

function labels(root: Element): string[] {
	return [...root.querySelectorAll('button')].map(b => b.textContent.trim());
}

describe('$[cae cylinder]', () => {
	test('内圧を MPa で出し、板の厚さは出さない。解くと σr・σz・σθ と、軸方向の反力が出る', async () => {
		const { container } = render(MkMfmCae, { global, props: { source: 'cylinder ri=50 ro=100 pin=10' } });
		await nextTick();
		expect(container.textContent).toContain(`ri = 50, ro = 100 mm, ${cae.loadPin} 10 MPa`);
		expect(container.textContent).not.toMatch(/t = \d/);
		expect(container.textContent).toContain(cae.noteAxisym);
		await fireEvent.click(button(container, cae.solve));
		await waitFor(() => expect(container.textContent).toContain(cae.reactionAxial));
		expect(labels(container)).toEqual(expect.arrayContaining(['σr', 'σz', 'σθ', 'τrz']));
		expect(labels(container)).not.toContain('σx');
		expect(container.textContent).not.toContain('Rx =');
		await fireEvent.click(button(container, 'σθ'));
		expect(button(container, 'σθ').getAttribute('aria-pressed')).toBe('true');
	});

	test('平面のひな形は今までどおり', async () => {
		const { container } = render(MkMfmCae, { global, props: { source: 'plate-hole' } });
		await nextTick();
		expect(container.textContent).toContain('t = 1 mm');
		await fireEvent.click(button(container, cae.solve));
		await waitFor(() => expect(container.textContent).toContain('Rx ='));
		expect(labels(container)).toContain('σx');
		expect(labels(container)).not.toContain('σθ');
	});

	test('熱伝導は、1 周分の熱を出す', async () => {
		const { container } = render(MkMfmCae, { global, props: { source: 'cylinder mode=heat' } });
		await nextTick();
		expect(container.textContent).not.toMatch(/t = \d/);
		expect(container.textContent).toContain(cae.noteAxisymHeat);
		expect(container.textContent).toContain(cae.noteHeatSolid);
	});
});

describe('編集ページ', () => {
	test('軸対称にすると、板の厚さの欄が消え、荷重の説明と向きの名前が替わる', async () => {
		const { container } = render(XMechCae, { global, props: { mfm: 'cantilever' } });
		expect(container.textContent).toContain(editor.thickness);
		await fireEvent.click(button(container, editor.planes.axisym));
		expect(container.textContent).not.toContain(editor.thickness);
		expect(container.textContent).not.toContain(editor.accelX);
		expect(container.textContent).toContain(editor.accelZ);
		expect(container.textContent).toContain(editor.planeNoteAxisym);
		expect(container.textContent).toContain(editor.version3Note);
		// 使えるので、理由は出ない
		expect(container.querySelector('[role="alert"]')).toBeNull();
		await fireEvent.click(button(container, editor.planes.stress));
		expect(container.textContent).toContain(editor.thickness);
	});

	test('使えない計算の種類では、理由を出して解かせない', async () => {
		const { container } = render(XMechCae, { global, props: { mfm: 'cylinder' } });
		await fireEvent.click(button(container, cae.analysis.modal));
		expect(container.textContent).toContain(cae.errors.axisymOnly);
		expect(button(container, cae.solve).disabled).toBe(true);
	});

	test('平面の条件が残っていて軸対称にならないときは、理由と、直すための欄を出す', async () => {
		// 4 分の 1 の円板: 回転の中心は (0, 0) なので、そのまま使える
		const { container } = render(XMechCae, { global, props: { mfm: 'disk' } });
		await fireEvent.click(button(container, editor.planes.axisym));
		expect(container.querySelector('[role="alert"]')).toBeNull();
		cleanup();
		// 横向きの荷重がかかった穴あき板は使えるが、左の辺（軸の上）に熱の条件があると断る
		const heat = render(XMechCae, { global, props: { mfm: 'plate-hole mode=heat' } }).container;
		await fireEvent.click(button(heat, editor.planes.axisym));
		const alert = heat.querySelector('[role="alert"]');
		expect(alert?.textContent).toBe(cae.geometry.axisHeat);
		expect(button(heat, cae.solve).disabled).toBe(true);
	});
});
