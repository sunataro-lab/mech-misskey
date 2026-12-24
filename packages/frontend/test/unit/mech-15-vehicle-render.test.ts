/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2026.12.0-mech.8 の MFM（engine・vehicle・quartercar・tire）を実際に描く試験

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { Component } from 'vue';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import { i18n } from '@/i18n.js';
import MkMfmEngine from '@/components/MkMfmEngine.vue';
import MkMfmQuartercar from '@/components/MkMfmQuartercar.vue';
import MkMfmTire from '@/components/MkMfmTire.vue';
import MkMfmVehicle from '@/components/MkMfmVehicle.vue';

const ENGINE = 'T=150@4000 P=80@6000';
const POINTS = '1000,90;2000,130;4000,150;6000,135';
const VEHICLE = 'm=1200 T=150@4000 P=80@6000 ig=3.5,2.0,1.4,1.0,0.8 if=4.1 r=0.3';
const QUARTERCAR = 'ms=350 mu=40 ks=20 cs=1.5 kt=200';
const TIRE = 'Fz=4000 C=60 mu=0.9 Fx=0,1500,3000';

/** MkMfmPlot の図（凡例の小さな図を除く） */
const PLOT = 'svg[role="img"][viewBox="0 0 300 140"]';

type Drawn = { container: Element };

/** 描いて、見えたことになったあと（1 回待ったあと）の中身を返す */
async function draw(component: Component, source: string): Promise<Drawn> {
	const r = render(component, { props: { source }, global: { directives, components } });
	await nextTick();
	await nextTick();
	return r;
}

/** 読めないときに出す原文。読めていれば null */
function fallback(r: Drawn, name: string): string | null {
	return [...r.container.querySelectorAll('code')].map(e => e.textContent ?? '').find(t => t.startsWith(`$[${name} `)) ?? null;
}

function text(r: Drawn): string {
	return r.container.textContent ?? '';
}

/** 図の座標にも文にも、数でない値が無い */
function expectClean(r: Drawn, label: string) {
	expect(text(r), label).not.toMatch(/NaN|Infinity|undefined|null|\[object/);
	const svgs = r.container.querySelectorAll(PLOT);
	expect(svgs.length, label).toBeGreaterThan(0);
	for (const el of r.container.querySelectorAll('svg, svg *')) {
		for (const a of el.attributes) expect(a.value, `${label}: ${el.tagName} ${a.name}`).not.toMatch(/NaN|Infinity|undefined/);
	}
	// どの線にも、横に幅がある（図の幅が 0 になっていない）
	for (const svg of svgs) {
		const xs = [...svg.querySelectorAll('path')].flatMap(p => [...(p.getAttribute('d') ?? '').matchAll(/[ML]([-\d.]+),/g)].map(m => Number(m[1])));
		expect(Math.max(...xs) - Math.min(...xs), label).toBeGreaterThan(100);
	}
}

/** 横軸の目盛りの字が、右下の軸の名前に重ならない（字の幅は、字の大きさ 7 の 0.55 倍で見積もる） */
function expectTicksClear(r: Drawn, label: string) {
	const width = (e: Element) => [...(e.textContent ?? '')].length * 7 * 0.55;
	for (const svg of r.container.querySelectorAll(PLOT)) {
		const texts = [...svg.querySelectorAll('text')];
		const axis = texts.find(e => e.getAttribute('text-anchor') === 'end' && e.getAttribute('y') === '139');
		const ticks = texts.filter(e => e.getAttribute('text-anchor') === 'middle' && e.getAttribute('y') === '135');
		expect(axis, label).toBeDefined();
		expect(ticks.length, label).toBeGreaterThan(1);
		const left = Number(axis!.getAttribute('x')) - width(axis!);
		for (const t of ticks) expect(Number(t.getAttribute('x')) + width(t) / 2, `${label}: ${t.textContent}`).toBeLessThanOrEqual(left);
	}
}

/** 文言の鍵や引数が足りないと、開発用の i18n が console.error に出す */
let errors: string[] = [];

beforeEach(() => {
	// IntersectionObserver が無い環境では、すぐに見えたことになる（mech-seen.ts）
	vi.stubGlobal('IntersectionObserver', undefined);
	errors = [];
	vi.spyOn(console, 'error').mockImplementation((...args) => { errors.push(args.map(String).join(' ')); });
	vi.spyOn(console, 'warn').mockImplementation((...args) => { errors.push(args.map(String).join(' ')); });
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.stubGlobal('IntersectionObserver', undefined);
	expect(errors.filter(e => /locale|Vue warn/.test(e))).toEqual([]);
});

describe('見本で描ける', () => {
	test('engine: 2 点の式。山の値、図 2 つ', async () => {
		const r = await draw(MkMfmEngine, ENGINE);
		expectClean(r, 'engine');
		expect(r.container.querySelectorAll(PLOT).length).toBe(2);
		const at = i18n.tsx._mech._engine.at;
		expect(text(r)).toContain(at({ v: '150 N·m', n: 4000 }));
		// 山は 5,922 min⁻¹ で、書いた回転数より 1.3 % 低い。符号は付けない
		expect(text(r)).toContain(i18n.tsx._mech._engine.peakNote({ n: 5922, d: 1.3 }));
		expect(r.container.querySelector('.ti-alert-triangle')).toBeNull();
	});

	test('engine: 式の山が大きくずれるときの注意は、上にずれても下にずれても符号を付けない', async () => {
		// 書いた回転数より 18 % 高い、11 % 低い
		for (const [source, d] of [['T=250@1750 P=110@5000', '18'], ['T=170@4000 P=80@6000', '11']]) {
			const r = await draw(MkMfmEngine, source);
			const warn = r.container.querySelector('.ti-alert-triangle')?.parentElement?.textContent ?? '';
			expect(/(\S+)%/.exec(warn)?.[1], source).toBe(d);
			cleanup();
		}
	});

	test('engine: 点の表、平均有効圧、平均ピストン速度', async () => {
		const r = await draw(MkMfmEngine, `${POINTS} vd=1.5 s=86`);
		expectClean(r, 'points');
		// 4π × 150 / 0.0015 = 1.257 MPa、4π × 135 / 0.0015 = 1.131 MPa、2 × 0.086 × 100 = 17.2 m/s
		expect(text(r)).toContain(i18n.tsx._mech._engine.pmeValue({ a: 1.26, b: 1.13 }));
		expect(text(r)).toContain(i18n.tsx._mech._engine.pistonValue({ a: 17.2, n: 6000, b: 17.2 }));
	});

	test('vehicle: 線図・時間・段ごとの表', async () => {
		const r = await draw(MkMfmVehicle, VEHICLE);
		expectClean(r, 'vehicle');
		expect(text(r)).toContain(i18n.tsx._mech._vehicle.topBalance({ v: 195.8, g: 5 }));
		const rows = [...r.container.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent));
		expect(rows.length).toBe(5);
		// 1 段は前輪の限界 5,417 N で頭打ち。3 段は 150 × 1.4 × 4.1 × 0.9 / 0.3 = 2,583 N
		expect(rows[0].slice(0, 3)).toEqual(['1', '5.42', '52']);
		expect(rows[2][1]).toBe('2.58');
		expect(rows[4][2]).toBe('—');
	});

	test('vehicle: 段ごとの表は、横に送る所をキーボードで選べて、矢印キーを外に出さない', async () => {
		const r = await draw(MkMfmVehicle, VEHICLE);
		const region = r.container.querySelector('[role="region"]')!;
		expect(region.querySelector('table')).not.toBeNull();
		expect(region.getAttribute('tabindex')).toBe('0');
		expect(region.getAttribute('aria-label')).toBe(i18n.ts._mech._vehicle.table);
		const outside = vi.fn();
		r.container.addEventListener('keydown', outside);
		await fireEvent.keyDown(region, { key: 'ArrowRight' });
		await fireEvent.keyDown(region, { key: 'ArrowLeft' });
		expect(outside).not.toHaveBeenCalled();
		await fireEvent.keyDown(region, { key: 'ArrowDown' });
		expect(outside).toHaveBeenCalledTimes(1);
	});

	test('quartercar: 量を切り替える。段差と粗い路面', async () => {
		const r = await draw(MkMfmQuartercar, `${QUARTERCAR} bump=10 gd=16 v=20`);
		expectClean(r, 'quartercar');
		expect(r.container.querySelectorAll(PLOT).length).toBe(2);
		// 静的な接地荷重は 390 × 9.80665 = 3,825 N
		expect(text(r)).toContain(i18n.tsx._mech._quartercar.static({ w: 3825 }));
		const buttons = [...r.container.querySelectorAll('button[aria-pressed]')];
		expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
		const curve = () => r.container.querySelector('svg path')!.getAttribute('d');
		const before = curve();
		for (const b of buttons.slice(1)) {
			await fireEvent.click(b);
			expect(b.getAttribute('aria-pressed')).toBe('true');
			expect(curve()).not.toBe(before);
			expectClean(r, b.textContent ?? '');
			expectTicksClear(r, b.textContent ?? '');
		}
	});

	test('tire: 縦の力ごとの線と、摩擦円', async () => {
		const r = await draw(MkMfmTire, TIRE);
		expectClean(r, 'tire');
		// √(3600² − 1500²) = 3,273 N、√(3600² − 3000²) = 1,990 N
		expect(text(r)).toContain(i18n.tsx._mech._tire.limitValue({ f: 3600 }));
		for (const v of ['3600 N', '3273 N', '1990 N']) expect(text(r)).toContain(v);
	});
});

describe('横軸の右の端の目盛りが、軸の名前に重ならない', () => {
	const cases: [string, Component, string[]][] = [
		['engine', MkMfmEngine, [ENGINE, POINTS, '0,90;2000,130;10000,150', '100,900;2000,1300;12500,1500', `${ENGINE} nmax=7500`, 'T=400@1000 P=100@6000 nmax=1100']],
		['vehicle', MkMfmVehicle, [VEHICLE, VEHICLE.replace('if=4.1', 'if=3'), VEHICLE.replace('if=4.1', 'if=2'), VEHICLE.replace('r=0.3', 'r=0.1')]],
		['quartercar', MkMfmQuartercar, [QUARTERCAR, 'ms=350 mu=40 ks=20 cs=3 kt=200', 'ms=1 mu=0.1 ks=1 cs=0.01 kt=10']],
		['tire', MkMfmTire, [TIRE, 'Fz=4000 C=30', 'Fz=50000 C=600', 'Fz=20 C=0.1 mu=1']],
	];
	test.each(cases)('%s', async (_name, component, sources) => {
		for (const source of sources) {
			expectTicksClear(await draw(component, source), source);
			cleanup();
		}
	});
});

describe('読めない入力では理由と原文を出し、例外を投げない', () => {
	const cases: [string, Component, string[]][] = [
		['engine', MkMfmEngine, [
			'', 'foo', 'T=150@4000', 'T=150 @4000 P=80@6000', 'T=150 P=80@6000', 'T=NaN@4000 P=80@6000', 'T=0@4000 P=80@6000', 'T=1e999@4000 P=80@6000',
			'T=150@6000 P=80@6000', 'T=127@4000 P=80@6000', 'T=200@5500 P=80@6000', `${ENGINE} nmax=4000`, `${ENGINE} x=1`, `${ENGINE} vd=0`, `${ENGINE} stroke2`,
			'1000,90;2000,130', '1000,90;2000;4000,150', '1000,90;3000,130;2000,150', `${POINTS} ${ENGINE}`, '1000,90;'.repeat(21), '1,'.repeat(3000),
		]],
		['vehicle', MkMfmVehicle, [
			'', 'foo', 'm=1200 if=4 r=0.3', 'm=1200 if=4 r=0.3 ig=3,2', 'm=NaN', VEHICLE.replace('m=1200', 'm=0'), VEHICLE.replace('r=0.3', 'r=-1'),
			VEHICLE.replace('3.5,2.0', '2.0,3.5'), VEHICLE.replace('3.5,2.0,1.4,1.0,0.8', '11,10,9,8,7,6,5,4,3,2,1'), VEHICLE.replace('4.1', '5.8'),
			VEHICLE.replace('150@4000', '150 @4000'), VEHICLE.replace('150@4000', '127@4000'), VEHICLE.replace('150@4000', '150@6000'), VEHICLE.replace('150@4000', '200@5500'),
			VEHICLE.replace('150@4000', '150'), `${VEHICLE} curve=${POINTS}`, 'm=1200 if=4 r=0.3 ig=3,2 curve=1,2', 'm=1200 if=4 r=0.3 ig=3,2 curve=1,2;3;4', 'm=1200 if=4 r=0.3 ig=3,2 curve=3,2;2,2;1,2',
			`${VEHICLE} drive=4wd`, `${VEHICLE} h=2.6`, `${VEHICLE} n0=6600`, `${VEHICLE} mu=0`, 'm=1 '.repeat(3000),
		]],
		['quartercar', MkMfmQuartercar, ['', 'foo', 'ms=350', `${QUARTERCAR} zz=1`, `${QUARTERCAR} gd=16`, QUARTERCAR.replace('cs=1.5', 'cs=0'), QUARTERCAR.replace('ms=350', 'ms=1e999'), 'ms=1 '.repeat(3000)]],
		['tire', MkMfmTire, ['', 'foo', 'Fz=4000', `${TIRE} zz=1`, 'Fz=4000 C=60 Fx=3600', 'Fz=4000 C=60 Fx=1,2,3,4,5,6', 'Fz=0 C=60', 'Fz=4000 C=x', 'Fz=4000 C=60 mu=6', 'Fz=1 '.repeat(3000)]],
	];
	test.each(cases)('%s', async (name, component, sources) => {
		for (const source of sources) {
			const r = await draw(component, source);
			const label = source.slice(0, 80);
			expect(r.container.querySelector('.ti-alert-triangle'), label).not.toBeNull();
			expect(fallback(r, name), label).toBe(`$[${name} ${source}]`);
			expect(r.container.querySelector('svg'), label).toBeNull();
			expect(text(r).replace(source, ''), label).not.toMatch(/NaN|Infinity|undefined|null|\{\w+\}/);
			cleanup();
		}
	});
});

describe('範囲の端でも、図と文に NaN・Infinity・undefined を出さない', () => {
	const cases: [string, Component, string[]][] = [
		['engine', MkMfmEngine, [
			// 最大トルクの回転数が、最高出力の回転数の 0.2 倍より低い
			'T=400@1000 P=100@6000', 'T=400@1000 P=100@6000 nmax=1100', 'T=400@1000 P=100@6000 nmax=1060', 'T=150@0.001 P=80@6000',
			'T=10000@1 P=100000@100000', 'T=0.001@1 P=2e-7@2', '0,1e-9;1,1e-9;2,1e-9', '0,100000;1,1;100000,100000', '1000,90;1000.001,95;1000.002,90', `${POINTS} nmax=1060 vd=0.001 s=3000 stroke2`,
		]],
		['vehicle', MkMfmVehicle, [
			'm=1200 T=400@1000 P=100@6000 nmax=1100 ig=3.5,2.0,1.4,1.0,0.8 if=4.1 r=0.3',
			// 高い段では登れない
			'm=60 T=150@4000 P=80@6000 ig=3.5,2.0,1.4,1.0,0.8 if=1 r=0.3',
			// クラッチをつないで走れる速度が無い
			'm=200 T=60@8000 P=57@10000 ig=2.6,2,1.6,1.3,0.8 if=2 r=0.3 CdA=1.5 n0=7000',
			`${VEHICLE} grade=60`, `${VEHICLE} grade=-30`, `${VEHICLE} CdA=0 crr=0`, `${VEHICLE} CdA=15 crr=0.3 eta=0.3 mu=0.05`, `${VEHICLE} ts=0 drive=awd mu=2 h=2.5`, `${VEHICLE} drive=rwd mu=2 h=2.5 wf=0.1`,
			`${VEHICLE} gm=15`, `m=50 curve=0,100000;1,1;100000,100000 ig=30,0.2 if=20 r=0.1 gm=1`, 'm=60000 curve=0,1e-9;1,1e-9;2,1e-9 ig=0.2 if=0.5 r=1.5',
			'm=1200 curve=1000,90;1040,400;1080,90;6000,90 ig=3.5,2.0,1.4,1.0,0.8 if=4.1 r=0.3', 'm=1200 curve=0,250;4000,250;12000,80 ig=1 if=8 r=0.3',
		]],
		['quartercar', MkMfmQuartercar, [
			'ms=0.05 mu=0.005 ks=0.001 cs=0.0001 kt=0.01', 'ms=50000 mu=20000 ks=50000 cs=5000 kt=100000', 'ms=50000 mu=0.005 ks=0.001 cs=5000 kt=100000 bump=1000 gd=1000000 v=150',
			'ms=0.05 mu=20000 ks=50000 cs=0.0001 kt=0.01 bump=0.01 gd=0.001 v=0.1', `${QUARTERCAR} bump=60`, `${QUARTERCAR} bump=0.01`, `${QUARTERCAR} gd=1000000 v=150`,
		]],
		['tire', MkMfmTire, [
			'Fz=0.1 C=0.001 mu=0.01', 'Fz=500000 C=100000 mu=5 Fx=-2499999,-1000000,0,1000000,2499999', 'Fz=0.1 C=100000 mu=0.01', 'Fz=500000 C=0.001 mu=5', 'Fz=4000 C=60 Fx=3599.999999', 'Fz=4000 C=60 Fx=0,0',
		]],
	];
	test.each(cases)('%s', async (name, component, sources) => {
		for (const source of sources) {
			const r = await draw(component, source);
			expect(fallback(r, name), source).toBeNull();
			expectClean(r, source);
			cleanup();
		}
	});
});

describe('vehicle: 画面の中で食い違わない', () => {
	function rowsOf(r: Drawn): string[][] {
		return [...r.container.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent ?? ''));
	}

	test('登れない段の勾配は「—」', async () => {
		const r = await draw(MkMfmVehicle, 'm=60 T=150@4000 P=80@6000 ig=3.5,2.0,1.4,1.0,0.8 if=1 r=0.3');
		const grades = rowsOf(r).map(c => c[3]);
		expect(grades).toContain('—');
		// 前輪の限界は 0.9 × 0.6 / (1 + 0.9 × 0.5 / 2.6) = 0.46 で、これを超える勾配は登れない
		for (const g of grades.filter(g => g !== '—')) expect(Number(g.replace('*', ''))).toBeLessThan(46.1);
	});

	test('クラッチをつないで走れる速度が無いときは、調べた回転数の範囲と、滑らせたままの最高速を書く', async () => {
		const t = i18n.ts._mech._vehicle;
		const r = await draw(MkMfmVehicle, 'm=200 T=60@8000 P=57@10000 ig=2.6,2,1.6,1.3,0.8 if=2 r=0.3 CdA=1.5 n0=7000');
		expect(text(r)).toContain(i18n.tsx._mech._vehicle.topEngaged({ n: 7000 }));
		expect(text(r)).toContain(t.slip);
		expect(text(r)).not.toContain(t.topNone);
		cleanup();
		// 本当に走れない坂では、今までどおり
		const steep = await draw(MkMfmVehicle, `${VEHICLE} grade=60`);
		expect(text(steep)).toContain(t.topNone);
		expect(text(steep)).toContain(t.noStart);
		expect(text(steep)).not.toContain(t.slip);
	});

	test('クラッチが滑る間と変速の間の倍率、駆動輪の限界にある間の加速度の注記', async () => {
		const note = (f: string) => i18n.tsx._mech._vehicle.noteCoast({ f });
		const traction = i18n.ts._mech._vehicle.noteTraction;
		// 見本は 1 速が限界に当たる
		const r = await draw(MkMfmVehicle, VEHICLE);
		expect(text(r)).toContain(note('1.04'));
		expect(text(r)).toContain(traction);
		cleanup();
		// gm= を書いても 1.04 倍。1.04 より小さければ、書いた値
		expect(text(await draw(MkMfmVehicle, `${VEHICLE} gm=1.5`))).toContain(note('1.04'));
		cleanup();
		const light = await draw(MkMfmVehicle, `${VEHICLE} gm=1.02 drive=awd mu=2`);
		expect(text(light)).toContain(note('1.02'));
		expect(text(light)).not.toContain(traction);
	});

	test('とがった点の表でも、駆動輪の限界に届くことと、図の頂点を落とさない', async () => {
		const r = await draw(MkMfmVehicle, 'm=1200 curve=1000,90;1040,400;1080,90;6000,90 ig=3.5,2.0,1.4,1.0,0.8 if=4.1 r=0.3');
		// 400 N·m では 1〜3 段が限界の 5,417 N に届く。4 段は 4,920 N、5 段は 3,936 N
		expect(rowsOf(r).map(c => c[1])).toEqual(['5.42', '5.42', '5.42', '4.92', '3.94']);
		expect(text(r)).toContain(i18n.ts._mech._vehicle.legendLimit);
		// 縦軸の上端は 5.417 × 1.15、図の枠は y = 6〜126。4 段の線の頂点は 4.92 kN の高さにある
		const paths = r.container.querySelectorAll('svg path');
		const ys = [...(paths[3].getAttribute('d') ?? '').matchAll(/,([-\d.]+)/g)].map(m => Number(m[1]));
		expect(Math.min(...ys)).toBeCloseTo(6 + (1 - 4.92 / (5.41713 * 1.15)) * 120, 1);
	});
});
