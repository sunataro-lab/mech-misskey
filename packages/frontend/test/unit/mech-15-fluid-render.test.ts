/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2026.12.0-mech.8 の MFM（windturbine・prop・specspeed）を実際に描く試験

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { Component } from 'vue';
import { components } from '@/components/index.js';
import MkMfmProp from '@/components/MkMfmProp.vue';
import MkMfmSpecspeed from '@/components/MkMfmSpecspeed.vue';
import MkMfmWindturbine from '@/components/MkMfmWindturbine.vue';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';

/** 描いて、見えたことになったあとの中身を返す */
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

/** 値の抜け（NaN・undefined など。fmt は有限でない数を — にする）と、埋めていない引数が無い */
function expectClean(r: { container: Element }, source: string) {
	expect(r.container.innerHTML, source).not.toMatch(/NaN|undefined|Infinity|∞|—|\{\w+\}|\[object/);
}

/** 図の丸印と、凡例の丸印の数（凡例は viewBox が小さい） */
function dots(r: { container: Element }) {
	return {
		plot: r.container.querySelectorAll('svg[role="img"] circle').length,
		legend: r.container.querySelectorAll('svg[aria-hidden="true"] circle').length,
	};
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

describe('$[windturbine]', () => {
	test('見本: 図 2 つと値、出力と推力の切り替え、翼に沿った分布の切り替え', async () => {
		const r = await draw(MkMfmWindturbine, 'B=3 R=40 tsr=7 naca=4412 V=10');
		expect(fallback(r, 'windturbine')).toBeNull();
		expect(r.container.querySelectorAll('svg[role="img"]').length).toBe(2);
		expect(text(r)).toContain(i18n.tsx._mech._windturbine.atWind({ v: '10' }));
		expect(text(r)).toMatch(/Cp = 0\.4\d/);
		expect(text(r)).toContain(i18n.ts._mech._windturbine.betz);
		expect(dots(r)).toEqual({ plot: 1, legend: 1 });
		const buttons = [...r.container.querySelectorAll('button[aria-pressed]')];
		expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'true', 'false']);
		await fireEvent.click(buttons[1]);
		await fireEvent.click(buttons[3]);
		expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false', 'true']);
		expect(text(r)).not.toContain(i18n.ts._mech._windturbine.betz);
		expect(dots(r)).toEqual({ plot: 1, legend: 1 });
		expectClean(r, '見本');
	});

	test('出力が出ないときは、丸印を図にも凡例にも出さない', async () => {
		const r = await draw(MkMfmWindturbine, 'pitch=90');
		expect(text(r)).toContain(i18n.ts._mech._windturbine.noPower);
		expect(dots(r)).toEqual({ plot: 0, legend: 0 });
		expectClean(r, 'pitch=90');
	});

	test('翼弦が半径より長い形と、隣の翼と重なる形の注意', async () => {
		const wide = text(await draw(MkMfmWindturbine, 'B=1 tsr=0.5'));
		expect(wide).toContain(i18n.ts._mech._windturbine.tooWide);
		expect(wide).not.toContain(i18n.ts._mech._windturbine.overlap);
		cleanup();
		const overlap = text(await draw(MkMfmWindturbine, 'R=40 chord=14,1 twist=0,0'));
		expect(overlap).toContain(i18n.ts._mech._windturbine.overlap);
		expect(overlap).not.toContain(i18n.ts._mech._windturbine.tooWide);
	});

	test('推力係数の丸印は、出力が負の周速比でも枠の中', async () => {
		const r = await draw(MkMfmWindturbine, 'tsr=7 pitch=15');
		await fireEvent.click([...r.container.querySelectorAll('button')].find(b => b.textContent.trim() === i18n.ts._mech._windturbine.ct)!);
		const circle = r.container.querySelector('svg[role="img"] circle')!;
		const box = circle.closest('svg')!.getAttribute('viewBox')!.split(' ').map(Number);
		const frame = circle.closest('svg')!.querySelector('clipPath rect')!;
		const top = Number(frame.getAttribute('y'));
		expect(Number(circle.getAttribute('cy'))).toBeGreaterThanOrEqual(top);
		expect(Number(circle.getAttribute('cy'))).toBeLessThanOrEqual(top + Number(frame.getAttribute('height')));
		expect(box[3]).toBeGreaterThan(top);
	});

	test.each([
		'',
		'B=1 R=0.05 tsr=0.5 pitch=-20 V=0.1',
		'B=12 R=200 tsr=20 pitch=90 V=0.1',
		'B=12 R=200 tsr=0.5 hub=120 V=70',
		'R=40 hub=0.8 naca=0006 tsr=9',
		'R=40 chord=40,40 twist=-30,90',
		'R=40 chord=1e-300,1e-300 twist=90,-30 pitch=90',
	])('範囲の端でも描ける（%s）', async (source) => {
		const r = await draw(MkMfmWindturbine, source);
		expect(fallback(r, 'windturbine')).toBeNull();
		expectClean(r, source);
		for (const b of r.container.querySelectorAll('button[aria-pressed="false"]')) await fireEvent.click(b);
		expectClean(r, source);
	});

	test.each([
		'3', 'x=1', '__proto__=1', 'R=0', 'R=1e999', 'R=NaN', 'B=2.5', 'tsr=-1', 'hub=100 R=10', 'chord=3', 'chord=3 twist=1,1', 'R=2 chord=3,1 twist=1,1',
		'naca=9999x', 'tsr=20 V=70', 'B=3 B=4', '<b>x</b>', 'B='.repeat(300),
	])('読めない書き方は、理由と原文（%s）', async (source) => {
		const r = await draw(MkMfmWindturbine, source);
		expect(fallback(r, 'windturbine')).not.toBeNull();
		expect(r.container.querySelector('svg[role="img"]')).toBeNull();
		expect(text(r)).not.toMatch(/undefined|\{\w+\}/);
	});
});

describe('$[prop]', () => {
	test('見本: 図 2 つ、静止推力と最大効率、丸印の凡例', async () => {
		const r = await draw(MkMfmProp, 'D=0.25 pitch=0.11 B=2 n=8000');
		expect(fallback(r, 'prop')).toBeNull();
		expect(r.container.querySelectorAll('svg[role="img"]').length).toBe(2);
		// 静止推力 10.9 N（別に作った試作の値）、使った翼弦 25 mm
		expect(text(r)).toMatch(/10\.[89]\d* N/);
		expect(text(r)).toContain('25 mm');
		expect(dots(r)).toEqual({ plot: 1, legend: 1 });
		expect(text(r)).not.toContain(i18n.ts._mech._prop.mach);
		expect(text(r)).not.toContain(i18n.ts._mech._prop.bestSonic);
		expectClean(r, '見本');
	});

	test('最大効率の点の翼端が音速以上なら、値は使えないと出す。0.7 を超えるだけなら圧縮性の注意', async () => {
		const sonic = text(await draw(MkMfmProp, 'D=0.25 pitch=0.7 n=20000'));
		expect(sonic).toContain(i18n.ts._mech._prop.bestSonic);
		expect(sonic).not.toContain(i18n.ts._mech._prop.mach);
		expect(sonic).toContain(i18n.tsx._mech._prop.bestMach({ m: '1.04' }));
		cleanup();
		const fast = text(await draw(MkMfmProp, 'D=0.25 pitch=0.11 n=20000'));
		expect(fast).toContain(i18n.ts._mech._prop.mach);
		expect(fast).not.toContain(i18n.ts._mech._prop.bestSonic);
	});

	test.each([
		'D=0.02 pitch=0.002 B=1 n=1',
		'D=0.02 pitch=0.06 B=12 n=300000 chord=0.008',
		'D=20 pitch=60 B=12 n=1 chord=8 alt=30000',
		'D=20 pitch=2 B=1 n=200 naca=0006',
		'D=1 pitch=1 n=1000 chord=1e-9',
	])('範囲の端でも描ける（%s）', async (source) => {
		const r = await draw(MkMfmProp, source);
		expect(fallback(r, 'prop')).toBeNull();
		expectClean(r, source);
	});

	test.each([
		'', 'D=0.25', 'D=0.25 pitch=0.11', 'D=0 pitch=1 n=1', 'D=0.25 pitch=0.11 n=8000 B=1.5', 'D=0.25 pitch=5 n=8000', 'D=0.25 pitch=0.11 n=8000 chord=0.2',
		'D=0.25 pitch=0.11 n=90000', 'D=0.25 pitch=0.11 n=8000 naca=x', 'D=0.25 pitch=0.11 n=8000 z=1', 'D=0.25 pitch=1/0 n=8000', 'D='.repeat(300),
	])('読めない書き方は、理由と原文（%s）', async (source) => {
		const r = await draw(MkMfmProp, source);
		expect(fallback(r, 'prop')).not.toBeNull();
		expect(r.container.querySelector('svg[role="img"]')).toBeNull();
		expect(text(r)).not.toMatch(/undefined|\{\w+\}/);
	});
});

describe('$[specspeed]', () => {
	test('見本: 値と単位、目安の形式', async () => {
		const pump = await draw(MkMfmSpecspeed, 'pump Q=2 H=30 n=1450');
		// 手計算 159.97
		expect(text(pump)).toMatch(/ns = 160/);
		expect(text(pump)).toContain('m³/min, m, min⁻¹');
		expect(text(pump)).toContain(i18n.tsx._mech._specspeed.form({ form: i18n.ts._mech._specspeed.centrifugal }));
		expectClean(pump, 'pump');
		cleanup();
		const turbine = await draw(MkMfmSpecspeed, 'turbine P=1000 H=100 n=300');
		expect(text(turbine)).toMatch(/ns = 30/);
		expect(text(turbine)).toContain(i18n.tsx._mech._specspeed.form({ form: i18n.ts._mech._specspeed.pelton }));
		expectClean(turbine, 'turbine');
	});

	test.each([
		'pump double Q=2 H=30 n=1450 stages=3',
		'pump Q=0.000001 H=0.000001 n=200000 stages=100',
		'pump Qs=2000 H=0.000001 n=200000 stages=100',
		'pump double Q=0.000001 H=10000 n=0.000001',
		'turbine P=2000000 H=0.000001 n=200000',
		'turbine P=0.000001 H=10000 n=0.000001',
		'turbine P=1000 H=100 n=400',
	])('範囲の端でも描ける（%s）', async (source) => {
		const r = await draw(MkMfmSpecspeed, source);
		expect(fallback(r, 'specspeed')).toBeNull();
		expect(r.container.querySelector('svg[role="img"]')).not.toBeNull();
		expectClean(r, source);
	});

	test('小さすぎる値は、範囲を出して断る', async () => {
		const r = await draw(MkMfmSpecspeed, 'turbine P=1 H=1e-262 n=300');
		expect(fallback(r, 'specspeed')).not.toBeNull();
		expect(text(r)).toContain(i18n.tsx._mech._specspeed.range({ key: 'H', min: '0.000001', max: '10000 m' }));
	});

	test.each([
		'', 'pump', 'turbine', 'pump turbine', 'fan Q=1 H=1 n=1', 'pump Q=1 Qs=1 H=1 n=1', 'pump Q=1 n=1', 'pump Q=0 H=1 n=1', 'pump Q=1 H=1 n=1 stages=0',
		'turbine Q=1 H=1 n=1', 'turbine double P=1 H=1 n=1', 'pump Q=1 H=1 n=1 z=1', 'pump Q=1 H=1/0 n=1', 'pump pump Q=1 H=1 n=1', 'pump '.repeat(100),
	])('読めない書き方は、理由と原文（%s）', async (source) => {
		const r = await draw(MkMfmSpecspeed, source);
		expect(fallback(r, 'specspeed')).not.toBeNull();
		expect(r.container.querySelector('svg[role="img"]')).toBeNull();
		expect(text(r)).not.toMatch(/undefined|\{\w+\}/);
	});
});
