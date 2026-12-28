/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[circuit] と $[shortfiber] を実際に描く試験（Mech-Misskey で追加）

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { Component } from 'vue';
import { MFM_PARAMS, MFM_TAGS } from '@@/js/const.js';
import { MECH_MFM_LIMITS } from '@@/js/mfm-extra.js';
import { components } from '@/components/index.js';
import Mfm from '@/components/global/MkMfm.js';
import MkMfmCircuit from '@/components/MkMfmCircuit.vue';
import MkMfmShortfiber from '@/components/MkMfmShortfiber.vue';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { hideStillControls } from '@/utility/mech-still.js';

async function draw(component: Component, source: string) {
	const r = render(component, { props: { source }, global: { directives, components } });
	await nextTick();
	await nextTick();
	return r;
}

/** 読めないときに出す原文。読めていれば null */
function fallback(r: { container: Element }, name: string): string | null {
	return [...r.container.querySelectorAll('code')].map(e => e.textContent ?? '').find(t => t.startsWith(`$[${name} `)) ?? null;
}

function text(r: { container: Element }): string {
	return r.container.textContent ?? '';
}

/** 値の抜けと、埋めていない引数が無い */
function expectClean(r: { container: Element }, source: string) {
	expect(r.container.innerHTML, source).not.toMatch(/NaN|undefined|Infinity|—|\{\w+\}|\[object/);
}

let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	// IntersectionObserver が無い環境では、すぐに見えたことになる（mech-seen.ts）
	vi.stubGlobal('IntersectionObserver', undefined);
	errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	// 無い文言や、足りない引数は console.error に出る
	expect(errors.mock.calls.map((c: unknown[]) => String(c[0])).filter((m: string) => m.includes('locale'))).toEqual([]);
	errors.mockRestore();
});

describe('$[circuit]', () => {
	const sources = [
		'rc-low R=1k C=100n', 'rc-high R=1k C=100n', 'rlc-low R=10 L=10m C=1u', 'rlc-high R=10 L=10m C=1u', 'rlc-band R=10 L=10m C=1u', 'rlc-notch R=100 L=10m C=1u',
		'sk-low R1=10k R2=10k C1=20n C2=10n', 'sk-low R1=10k R2=10k C1=20n C2=10n GBW=1M', 'sk-high R1=10k R2=20k C1=10n C2=10n', 'sk-high R1=10k R2=20k C1=10n C2=10n GBW=1M', 'sk-high R1=10k R2=20k C1=10n C2=10n GBW=300',
		'inverting R1=1k R2=10k', 'inverting R1=1k R2=10k GBW=1M', 'noninverting R1=1k R2=9k GBW=1M', 'follower', 'follower GBW=1M', 'difference R1=1k R2=2k GBW=1M',
		'integrator R=10k C=100n', 'integrator R=10k C=100n GBW=1M', 'differentiator R=10k C=100n', 'differentiator R=10k C=100n GBW=1M',
		// 範囲の端
		'rc-low R=1m C=0.1p', 'rlc-band R=1m L=1k C=0.1p', 'integrator R=1G C=1 GBW=100G',
	];

	test.each(sources)('%s: 回路図とボード線図の 3 枚が出て、値の抜けが無い', async (source) => {
		const r = await draw(MkMfmCircuit, source);
		expect(fallback(r, 'circuit')).toBeNull();
		expectClean(r, source);
		const figures = [...r.container.querySelectorAll('svg[role="img"]')];
		expect(figures.length).toBe(3);
		for (const f of figures) expect(f.getAttribute('aria-label')).toBeTruthy();
	});

	test('読んだ値を、図と表と読み上げに単位つきで出す', async () => {
		const r = await draw(MkMfmCircuit, 'sk-low R1=10k R2=4k7 C1=20n C2=1u GBW=2M');
		const svg = r.container.querySelector('svg')!;
		const labels = [...svg.querySelectorAll('text')].map(t => t.textContent);
		for (const v of ['10 kΩ', '4.7 kΩ', '20 nF', '1 µF', '2 MHz']) {
			expect(labels).toContain(v);
			expect(svg.getAttribute('aria-label')).toContain(v);
			expect(text(r).split(v).length - 1).toBeGreaterThanOrEqual(2);
		}
	});

	test('遮断周波数・Q・帯域を出す', async () => {
		expect(text(await draw(MkMfmCircuit, 'rc-low R=1k C=100n'))).toContain(i18n.tsx._mech._circuit.cutoff({ f: '1.592 kHz' }));
		const band = text(await draw(MkMfmCircuit, 'rlc-band R=10 L=10m C=1u'));
		expect(band).toContain(i18n.tsx._mech._circuit.center({ f: '1.592 kHz', q: '10' }));
		expect(band).toContain(i18n.tsx._mech._circuit.bandwidth({ b: '159.2 Hz' }));
		const amp = text(await draw(MkMfmCircuit, 'inverting R1=1k R2=10k GBW=1M'));
		expect(amp).toContain(i18n.tsx._mech._circuit.ampBand({ f: '90.91 kHz' }));
		expect(amp).toContain(i18n.tsx._mech._circuit.gain({ g: '−10', db: '20' }));
		expect(text(await draw(MkMfmCircuit, 'sk-high R1=10k R2=20k C1=10n C2=10n GBW=300'))).toContain(i18n.ts._mech._circuit.noCutoff);
	});

	test('読めない書き方は、理由と原文を出す', async () => {
		const cases: [string, string][] = [
			['foo', 'rlc-notch'],
			['rc-low R=1k', i18n.tsx._mech._circuit.missing({ key: 'C', keys: 'R C' })],
			['rc-low R=1k C=1n L=1m', i18n.tsx._mech._circuit.option({ key: 'L', keys: 'R C' })],
			['rc-low R=1k C=abc', i18n.tsx._mech._circuit.value({ key: 'C', example: '100n 2n2' })],
			['follower GBW=1m', i18n.tsx._mech._circuit.range({ key: 'GBW', min: '100 Hz', max: '100 GHz' })],
			['constructor', 'rlc-notch'],
		];
		for (const [source, message] of cases) {
			const r = await draw(MkMfmCircuit, source);
			expect(fallback(r, 'circuit')).toBe(`$[circuit ${source}]`);
			expect(text(r)).toContain(message);
			expect(r.container.querySelector('svg')).toBeNull();
			cleanup();
		}
	});
});

describe('$[shortfiber]', () => {
	const SAMPLE = 'Vf=0.3 l=3 d=0.007 a11=0.7 fiber=cf matrix=ep';

	test.each([SAMPLE, 'a11=0.5', 'a11=1', 'a11=0', 'Vf=0', 'Vf=0.8 l=0.007', 'fiber=gf Em=2000 l=0.3 d=0.01'])('%s: 図 2 枚とスライダー 2 本が出る', async (source) => {
		const r = await draw(MkMfmShortfiber, source);
		expect(fallback(r, 'shortfiber')).toBeNull();
		expectClean(r, source);
		expect(r.container.querySelectorAll('svg[role="img"][aria-label]').length).toBe(2);
		const sliders = [...r.container.querySelectorAll('input[type="range"]')];
		expect(sliders.map(s => s.getAttribute('aria-label'))).toEqual([i18n.ts._mech._shortfiber.a11, i18n.ts._mech._shortfiber.length]);
		// 仮定の断り
		expect(text(r)).toContain(i18n.ts._mech._shortfiber.noteAssume);
	});

	test('スライダーで a11 と長さを動かすと、値と絵が変わる', async () => {
		const r = await draw(MkMfmShortfiber, SAMPLE);
		const ex = () => /Ex = ([\d.]+) GPa/.exec(text(r))![1];
		const fibers = () => r.container.querySelector('g path')!.getAttribute('d');
		const [a11, length] = r.container.querySelectorAll('input[type="range"]');
		const before = [ex(), fibers()];
		await fireEvent.update(a11, '1');
		expect(Number(ex())).toBeGreaterThan(Number(before[0]));
		expect(fibers()).not.toBe(before[1]);
		const long = ex();
		await fireEvent.update(length, '0.1');
		expect(Number(ex())).toBeLessThan(Number(long));
		expectClean(r, 'スライダー');
	});

	test('読めない書き方は、理由と原文を出す', async () => {
		for (const source of ['a11=2', 'l=0', 'foo', 'fiber=xx']) {
			const r = await draw(MkMfmShortfiber, source);
			expect(fallback(r, 'shortfiber')).toBe(`$[shortfiber ${source}]`);
			expect(text(r)).toContain(i18n.ts._mech._shortfiber.invalid);
			cleanup();
		}
	});
});

describe('登録', () => {
	test('MFM の一覧と上限の表にあり、ノートの中で 8 個まで描く', async () => {
		for (const [name, body] of [['circuit', 'rc-low R=1k C=100n'], ['shortfiber', 'a11=0.7']]) {
			expect(MFM_TAGS).toContain(name);
			expect(MFM_PARAMS[name]).toEqual([]);
			expect(MECH_MFM_LIMITS[name]).toBe(8);
			const r = render(Mfm, { props: { text: Array(9).fill(`$[${name} ${body}]`).join('\n') }, global: { directives, components } });
			// 部品は、使うノートが出てから届く。並んだ図は 1 つずつ順に描く
			await vi.waitFor(() => expect(r.container.querySelectorAll('svg[role="img"]').length).toBe(8 * (name === 'circuit' ? 3 : 2)), { timeout: 5000 });
			expect(text(r).split(`$[${name} `).length - 1).toBe(1);
			cleanup();
		}
	});

	test('見えるまでは場所だけ取り、計算しない', async () => {
		vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
		for (const [component, source] of [[MkMfmCircuit, 'rc-low R=1k C=100n'], [MkMfmShortfiber, 'a11=0.7']] as const) {
			const r = await draw(component, source);
			expect(r.container.querySelector('svg')).toBeNull();
			expect(text(r).trim()).toBe('');
			cleanup();
		}
	});

	test('図を画像にするときは、スライダーを消して名前と値を残す', async () => {
		const r = await draw(MkMfmShortfiber, 'a11=0.7');
		hideStillControls(r.container as HTMLElement);
		expect([...r.container.querySelectorAll<HTMLElement>('input[type="range"]')].every(e => e.style.display === 'none')).toBe(true);
		expect(r.container.querySelectorAll('label').length).toBe(2);
	});
});
