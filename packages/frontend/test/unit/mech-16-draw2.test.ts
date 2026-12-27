/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の図面を塗る手間の見積もり・区切り方と、添付の帯のフォーカスの試験（Mech-Misskey 2026.12.0-mech.9）

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import type { Component } from 'vue';
import type { Stepper } from '@/utility/drawing-file.js';
import type { PaintResult } from '@/utility/drawing-paint.js';
import MkMedia3dfile from '@/components/MkMedia3dfile.vue';
import MkMediaCsv from '@/components/MkMediaCsv.vue';
import MkMediaDrawing from '@/components/MkMediaDrawing.vue';
import MkMediaNotebook from '@/components/MkMediaNotebook.vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { FillLoad, SHAPE_MAX_WORK, STROKE_MAX_EDGES } from '@/utility/drawing-paint.js';
import { fitTransform, zoomTransform } from '@/utility/drawing-view.js';
import { placeDxf } from '@/utility/dxf-geom.js';
import { parseDxf } from '@/utility/dxf.js';
import { paintGerber, parseGerber } from '@/utility/gerber.js';

const W = 640;
const H = 480;

function run<T>(gen: Stepper<T>): T {
	for (;;) {
		const r = gen.next(false);
		if (r.done) return r.value;
	}
}

type Point = [number, number];

/** 決まった順の乱数（0〜1） */
function random(): () => number {
	let s = 1;
	return () => (s = s * 48271 % 2147483647) / 2147483647;
}

const list = (n: number, f: (i: number) => Point): Point[] => Array.from({ length: n }, (_, i) => f(i));

/** 辺の数 n の、1 本の輪郭の形（px） */
const shapes: Record<string, (n: number) => Point[]> = {
	でたらめ: (n) => { const r = random(); return list(n, () => [r() * W, r() * H]); },
	帯: (n) => { const r = random(); return list(n, i => [(i % 2 ? 20 : 610) + r() * 10, 200 + r() * 8]); },
	帯と高い辺: (n) => { const r = random(); return [...list(n, (i): Point => [(i % 2 ? 20 : 610) + r() * 10, 200 + r() * 8]), [20, 470], [20, 10]]; },
	二つの帯: (n) => { const r = random(); return list(n, i => [(i % 2 ? 20 : 610) + r() * 10, (i % 200 < 100 ? 100 : 300) + r() * 5]); },
	階段の帯: (n) => { const r = random(); return list(n, i => [(i % 2 ? 20 : 610) + r() * 10, Math.floor(i / n * 5) * 90 + r() * 3]); },
	斜めの帯: (n) => { const r = random(); return list(n, (i) => { const t = i % 2 ? 0 : 1; const w = r() * 30; return [20 + t * 560 + w, 20 + t * 400 - w + 30]; }); },
	縦の帯: (n) => { const r = random(); return list(n, i => [300 + r() * 8, (i % 2 ? 5 : 470) + r() * 5]); },
	ごく薄い帯: (n) => { const r = random(); return list(n, i => [(i % 2 ? 20 : 610) + r() * 10, 200 + r() * 0.02]); },
	帯の境目: (n) => { const r = random(); return list(n, i => [(i % 2 ? 20 : 610) + r() * 10, 240 + (r() - 0.5) * 1e-3]); },
	小さな塊: (n) => { const r = random(); return list(n, () => [300 + r() * 10, 200 + r() * 10]); },
	一点に集まる: (n) => { const r = random(); return list(n, i => i % 2 ? [320.3, 240.2] : [r() * W, r() * H]); },
	一点を通る: (n) => list(n, (i) => {
		const a = Math.floor(i / 2) / n * 2 * Math.PI;
		const s = i % 4 === 0 || i % 4 === 3 ? 1 : -1;
		return [320 + 230 * s * Math.cos(a), 240 + 230 * s * Math.sin(a)];
	}),
	画面からはみ出す: (n) => { const r = random(); return list(n, () => [(r() * 3 - 1) * W, (r() * 3 - 1) * H]); },
};

/** 画面の中で交わる組を、総当たりで数える */
function crossings(p: Point[]): number {
	const side = (a: Point, b: Point, c: Point) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
	let n = 0;
	for (let i = 0; i < p.length; i++) {
		const a = p[i];
		const b = p[(i + 1) % p.length];
		for (let j = i + 1; j < p.length; j++) {
			const c = p[j];
			const d = p[(j + 1) % p.length];
			if (side(a, b, c) * side(a, b, d) >= 0 || side(c, d, a) * side(c, d, b) >= 0) continue;
			const k = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / ((b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]));
			const x = a[0] + (b[0] - a[0]) * k;
			const y = a[1] + (b[1] - a[1]) * k;
			if (x >= 0 && x <= W && y >= 0 && y <= H) n++;
		}
	}
	return n;
}

function loadOf(p: Point[]): FillLoad {
	const load = new FillLoad(W, H);
	for (let i = 0; i < p.length; i++) load.add(...p[i], ...p[(i + 1) % p.length]);
	return load;
}

test('交わらなくても、1 行が横切る辺が平均で 4 万を超える形は塗らない', () => {
	const load = new FillLoad(W, H);
	const band = H / 64;
	// 帯 1 つの高さいっぱいの細い線を、横に並べる
	const add = (n: number, height: number) => { for (let i = 0; i < n; i++) load.add(i / n * W, 27 * band, i / n * W + 0.01, 27 * band + height); };
	add(39_000, band);
	expect(load.work()).toBeLessThan(SHAPE_MAX_WORK);
	add(2_000, band);
	expect(load.work()).toBe(Infinity);
	// 細長い基板のように、短い辺が多いだけなら塗る
	load.clear();
	add(100_000, 0.05);
	expect(load.work()).toBeLessThan(SHAPE_MAX_WORK);
});

describe('塗る手間の見積もり', () => {
	test('どの形でも、実際に交わる数より少なくならない', () => {
		for (const [name, shape] of Object.entries(shapes)) {
			const p = shape(1000);
			const real = crossings(p);
			expect([name, real > 0 || name === '一点に集まる']).toEqual([name, true]);
			expect([name, loadOf(p).pairs() >= real]).toEqual([name, true]);
		}
	});

	test('でたらめな形では、実際の 3 倍を超えない', () => {
		const p = shapes['でたらめ'](3000);
		expect(loadOf(p).pairs()).toBeLessThan(crossings(p) * 3);
	});

	test('水平な辺だけなら 0。clear で初めに戻る', () => {
		const load = loadOf(list(1001, i => [i % 2 ? 20 : 620, 100]));
		expect(load.work()).toBe(0);
		load.add(0, 0, 640, 480);
		load.add(640, 0, 0, 480);
		expect(load.pairs()).toBeGreaterThanOrEqual(1);
		load.clear();
		expect(load.work()).toBe(0);
	});

	test('辺の数だけから出す上限は、数えた手間より小さくならない', () => {
		// 数えた方は、同じ組を帯ごとに数えるので、組の数は総当たりの数で比べる
		const p = shapes['縦の帯'](1000);
		expect(FillLoad.most(1000, H)).toBeGreaterThan(crossings(p) + 1000 * 470 * 6);
	});

	test('縦に長い辺が多くても、数えるのは短い時間で終わる', () => {
		const p = shapes['縦の帯'](400000);
		const t0 = performance.now();
		expect(loadOf(p).work()).toBeGreaterThan(SHAPE_MAX_WORK);
		expect(performance.now() - t0).toBeLessThan(1000);
	});
});

const gerber = (body: string) => run(parseGerber(`%FSLAX36Y36*%\n%MOMM*%\n%ADD10C,1*%\nD10*\n${body}`));
const xy = (p: Point, op: string) => `X${Math.round(p[0] * 1e6)}Y${Math.round(p[1] * 1e6)}${op}*`;
const contour = (p: Point[]) => `${xy(p[0], 'D02')}${p.slice(1).map(q => xy(q, 'D01')).join('')}${xy(p[0], 'D01')}`;
const region = (...list: Point[][]) => `G36*${list.map(contour).join('')}G37*M02*`;

/** 描く命令を数えるだけの canvas */
function counter() {
	const paths: number[] = [];
	let path = 0;
	const draw = () => { if (path > 0) paths.push(path); };
	const target: Record<string, unknown> = {
		moveTo: () => undefined,
		lineTo: () => { path++; },
		beginPath: () => { path = 0; },
		fill: draw, stroke: draw,
	};
	return { ctx: new Proxy(target, { get: (t, k: string) => k in t ? t[k] : () => undefined }) as unknown as CanvasRenderingContext2D, paths };
}

function paint(d: ReturnType<typeof gerber>, z = 1): { result: PaintResult; paths: number[] } {
	const fit = fitTransform(d.bounds, W, H);
	const c = counter();
	return { result: run(paintGerber(c.ctx, zoomTransform(fit, fit.scale * z, W / 2, H / 2), d, '#000')), paths: c.paths };
}

describe('Gerber の大きな図形', () => {
	test('辺が狭い所に集まって交わる図形は塗らない。高い辺が混ざっても見逃さない', () => {
		for (const name of ['でたらめ', '帯', '帯と高い辺', '二つの帯', '階段の帯', '斜めの帯', '縦の帯', '小さな塊', '一点を通る']) {
			const d = gerber(region(shapes[name](60000)));
			expect(d.stop).toBeNull();
			const { result, paths } = paint(d);
			expect([name, result.skipped, paths.length]).toEqual([name, 1, 0]);
		}
	});

	test('円弧でできた細い帯も見逃さない', () => {
		const r = random();
		const body = Array.from({ length: 3000 }, (_, i) => `G0${i % 2 + 2}*X${i % 2 ? 0 : 600000000}Y${Math.floor(r() * 5e6)}I${i % 2 ? -300000000 : 300000000}J0D01*`).join('');
		const d = gerber(`G75*G36*X0Y0D02*${body}G01*X0Y0D01*G37*M02*`);
		expect(d.stop).toBeNull();
		expect(paint(d).result.skipped).toBe(1);
	});

	/** 100 × 80 mm の面に、48 角形の穴 3,000 個を、端からの切り込みでつなぐ */
	const pour = (vertical: boolean): Point[] => {
		const out: Point[] = [[0, 0]];
		for (let k = 0; k < 3000; k++) {
			const x = (k % 60 + 0.5) * 100 / 60;
			const y = (Math.floor(k / 60) + 0.5) * 80 / 50;
			const from: Point = vertical ? [x, 0] : [0, y];
			const a0 = vertical ? -Math.PI / 2 : Math.PI;
			out.push(from, ...list(49, (i) => {
				const a = a0 - i / 48 * 2 * Math.PI;
				return [x + 0.4 * Math.cos(a), y + 0.4 * Math.sin(a)];
			}), from);
		}
		return [...out, [100, 0], [100, 80], [0, 80]];
	};
	const mesh = (nx: number, ny: number): Point[][] => Array.from({ length: nx * ny }, (_, k) => {
		const x = k % nx * 0.5;
		const y = Math.floor(k / nx) * 0.5;
		return [[x, y], [x + 0.3, y], [x + 0.3, y + 0.3], [x, y + 0.3]];
	});

	test('穴の多い面と格子は、どの大きさでも塗る', () => {
		const files = {
			横の切り込み: region(pour(false)), 縦の切り込み: region(pour(true)),
			格子: region(...mesh(200, 150)), 横に長い格子: region(...mesh(1500, 26)), 縦に長い格子: region(...mesh(26, 1500)),
		};
		for (const [name, src] of Object.entries(files)) {
			const d = gerber(src);
			expect([name, d.stop]).toEqual([name, null]);
			for (const z of [1, 1.5, 3, 10, 50]) expect([name, z, paint(d, z).result]).toEqual([name, z, { complete: true, skipped: 0 }]);
		}
	});

	test('円弧の線は、少しずつのパスに分けて引く', () => {
		const d = gerber(`%ADD11C,100*%D11*G75*G03*${'X0Y0D02*X0Y0I20000000J0D01*'.repeat(300)}M02*`);
		const { paths } = paint(d);
		const one = paths.reduce((a, b) => a + b, 0) / 300;
		expect(paths.length).toBeGreaterThan(10);
		expect(Math.max(...paths)).toBeLessThan(STROKE_MAX_EDGES + one);
	});
});

describe('点の多い要素の読み取り', () => {
	test('点の多いマクロを並べるときも、時計を見る', () => {
		const gen = parseGerber(`%FSLAX36Y36*%%MOMM*%%AMQ*${'5,1,12,0,0,1,0*'.repeat(900)}%%ADD10Q*%D10*${'X1Y1D03*'.repeat(100)}M02*`);
		let n = 0;
		while (!gen.next(false).done) n++;
		// 点は 900 × 13 × 100 = 117 万
		expect(n).toBeGreaterThan(200);
	});

	test('頂点の多い 1 本の折れ線の途中でも、時計を見て、時間切れなら止まる', () => {
		const n = 100000;
		const src = `0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\n0\n${Array.from({ length: n }, (_, i) => `10\n${i % 97}\n20\n${i % 89}\n42\n${i % 2}\n`).join('')}0\nENDSEC\n0\nEOF\n`;
		const read = parseDxf(src);
		const ratios: number[] = [];
		let model;
		for (;;) {
			const r = read.next(false);
			if (r.done) {
				model = r.value;
				break;
			}
			ratios.push(r.value);
		}
		// 終わりまで読んだあとに、頂点を並べる
		expect(ratios.filter(r => r === ratios.at(-1)).length).toBeGreaterThan(20);
		const place = placeDxf(model);
		let steps = 0;
		for (;;) {
			const r = place.next(false);
			if (r.done) {
				expect(r.value.items).toBe(n - 1);
				break;
			}
			steps++;
		}
		expect(steps).toBeGreaterThan(20);
		const late = placeDxf(model);
		late.next(false);
		expect(() => late.next(true)).toThrow('too long');
	});
});

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
vi.stubGlobal('ResizeObserver', FakeResizeObserver);

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('添付の帯のフォーカス', () => {
	const files: [string, Component, string, string, string | null][] = [
		['図面', MkMediaDrawing, 'a.gbr', 'text/plain', '%FSLAX36Y36*%%MOMM*%%ADD10C,1*%D10*X0Y0D03*M02*'],
		['表', MkMediaCsv, 'a.csv', 'text/csv', 'a,b\n1,2\n3,4\n'],
		['ノートブック', MkMediaNotebook, 'a.mechnote.json', 'application/json', JSON.stringify({ type: 'mech-notebook', version: 1, title: 't', cells: [{ kind: 'text', text: 'a' }] })],
		// WebGL の無い試験では開けない
		['3D', MkMedia3dfile, 'a.3mf', 'model/3mf', null],
	];
	const button = (root: Element, icon: string) => root.querySelector(`button:has(.${icon})`) as HTMLButtonElement | null;

	function mount(component: Component, name: string, type: string, body: string) {
		const target: Record<string, unknown> = { measureText: () => ({ width: 1 }), getImageData: () => ({ data: [0, 0, 0, 255] }) };
		vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => new Proxy(target, { get: (t, k: string) => k in t ? t[k] : () => undefined })) as never);
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
		const media = { id: 'a', url: 'https://example.com/files/a', name, type, size: 100, isSensitive: false };
		const { container } = render(component, { props: { media: media as never }, global: { directives, components, stubs: { MkMechNotebook: true } } });
		return container;
	}

	test.each(files.filter(f => f[4] != null))('%s: 開くと「閉じる」へ、閉じると元のボタンへ移る', async (_, component, name, type, body) => {
		const root = mount(component, name, type, body!);
		button(root, 'ti-eye')!.focus();
		await fireEvent.click(button(root, 'ti-eye')!);
		await waitFor(() => expect(button(root, 'ti-x')).not.toBeNull());
		await waitFor(() => expect(window.document.activeElement).toBe(button(root, 'ti-x')));
		// 読み終わっても、そのまま
		await new Promise(resolve => window.setTimeout(resolve, 100));
		expect(root.querySelector('.ti-alert-triangle')).toBeNull();
		expect(window.document.activeElement).toBe(button(root, 'ti-x'));
		await fireEvent.click(button(root, 'ti-x')!);
		await waitFor(() => expect(button(root, 'ti-eye')).not.toBeNull());
		await waitFor(() => expect(window.document.activeElement).toBe(button(root, 'ti-eye')));
	});

	test.each(files)('%s: 読めなかったら、もう一度開くボタンへ戻る', async (_, component, name, type) => {
		const root = mount(component, name, type, '\0broken');
		button(root, 'ti-eye')!.focus();
		await fireEvent.click(button(root, 'ti-eye')!);
		await waitFor(() => expect(root.querySelector('.ti-alert-triangle')).not.toBeNull(), { timeout: 5000 });
		await waitFor(() => expect(window.document.activeElement).toBe(button(root, 'ti-eye')));
	});

	test.each(files)('%s: ほかの所を使っている間は、フォーカスを取らない', async (_, component, name, type) => {
		const root = mount(component, name, type, '\0broken');
		const other = window.document.createElement('input');
		window.document.body.append(other);
		button(root, 'ti-eye')!.focus();
		await fireEvent.click(button(root, 'ti-eye')!);
		other.focus();
		await waitFor(() => expect(root.querySelector('.ti-alert-triangle')).not.toBeNull(), { timeout: 5000 });
		await new Promise(resolve => window.setTimeout(resolve, 20));
		expect(window.document.activeElement).toBe(other);
		other.remove();
	});
});
