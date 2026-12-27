/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の図面の、読み取りの上限と、少しずつ描く処理の試験（Mech-Misskey 2026.12.0-mech.9）

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import type { Stepper } from '@/utility/drawing-file.js';
import type { PaintResult } from '@/utility/drawing-paint.js';
import type { DrawingTransform, DrawingView } from '@/utility/drawing-view.js';
import MkMediaDrawing from '@/components/MkMediaDrawing.vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { createDrawingView, fitTransform, zoomTransform } from '@/utility/drawing-view.js';
import { DXF_MAX_LAYERS, DxfError, arcSpan, parseDxf } from '@/utility/dxf.js';
import { DXF_MAX_GROUPS, paintDxf, placeDxf, visibleBounds } from '@/utility/dxf-geom.js';
import { mtextLines, plainText } from '@/utility/dxf-text.js';
import { GERBER_MAX_COMMAND, GERBER_MAX_SWITCHES, paintGerber, parseGerber } from '@/utility/gerber.js';
import { ApertureError, MACRO_MAX_EXPR_LENGTH, MACRO_MAX_STATEMENTS, macroShape, parseMacro } from '@/utility/gerber-shape.js';

function run<T>(gen: Stepper<T>): T {
	for (;;) {
		const r = gen.next(false);
		if (r.done) return r.value;
	}
}

const gerber = (body: string) => run(parseGerber(`%FSLAX36Y36*%\n%MOMM*%\n%ADD10C,1*%\nD10*\n${body}`));

type Pair = [number, string | number];
const text = (pairs: Pair[]) => pairs.map(([c, v]) => `${c}\n${v}\n`).join('');
const section = (name: string, ...pairs: Pair[]) => text([[0, 'SECTION'], [2, name], ...pairs, [0, 'ENDSEC']]);
const line = (layer: string, ...more: Pair[]): Pair[] => [[0, 'LINE'], [8, layer], ...more, [10, 0], [20, 0], [11, 1], [21, 1]];
const dxf = (src: string) => run(placeDxf(run(parseDxf(`${src}0\nEOF\n`))));

function codeOf(fn: () => unknown): string {
	try {
		fn();
	} catch (err) {
		if (err instanceof DxfError || err instanceof ApertureError) return err.code;
		throw err;
	}
	return 'ok';
}

describe('Gerber の注釈', () => {
	test('数字で始まる注釈でも止まらない', () => {
		for (const c of ['G04 2025-12-25 rev A', 'G04 4 layers', 'G04 1', 'G04Layer', 'G04', 'G4 abc', 'G04 X1 ;', 'G04\n12']) {
			const d = gerber(`${c}*\nX0Y0D03*\nM02*`);
			expect([c, d.stop, d.items]).toEqual([c, null, 1]);
		}
		// 注釈ではないもの
		expect(gerber('G45*\nM02*').stop).toMatchObject({ reason: 'unsupported', code: 'G45' });
	});

	test('長い注釈と属性は、字数の上限に入れない', () => {
		const long = 'x'.repeat(GERBER_MAX_COMMAND * 3);
		expect(gerber(`G04 ${long}*\n%TF.Comment,${long}*%\nX0Y0D03*\nM02*`)).toMatchObject({ stop: null, items: 1 });
	});

	test('マクロの注釈は、図形にならない', () => {
		const count = (body: string) => run(macroShape(parseMacro(body.split('*')), [], 1)).length;
		expect(count('0 21,1,2,1,0,0,0*1,1,1,0,0')).toBe(1);
		expect(count('0 4 corners*1,1,1,0,0')).toBe(1);
		expect(count('\n0 $1=5*1,1,1,0,0')).toBe(1);
		// 0 の付いた番号は、注釈ではない
		expect(count('021,1,2,1,0,0,0*1,1,1,0,0')).toBe(2);
		const d = gerber('%AMT*0 21,1,9,9,0,0,0*1,1,1,0,0*%%ADD11T*%D11*X0Y0D03*M02*');
		expect([d.stop, d.bounds.maxX - d.bounds.minX]).toEqual([null, expect.closeTo(1, 9)]);
	});
});

describe('Gerber の読み取りの上限', () => {
	test('長い命令は断り、すぐ終わる', () => {
		const n = '1'.repeat(400000);
		const z = '0'.repeat(400000);
		const t0 = performance.now();
		for (const c of [`%LS${n}x*%`, `%LR${n}x*%`, `%SRX2Y2I${n}x*%`, `%ADD11C,${n}y*%`, `%OFA${z}x*%`, `X${n}*`, `${'G36G37'.repeat(60000)}*`]) {
			expect(gerber(`X0Y0D03*\n${c}M02*`)).toMatchObject({ items: 1, stop: { reason: 'long' } });
		}
		expect(performance.now() - t0).toBeLessThan(2000);
	});

	test('上限の中で、数でない終わり方をしても遅くならない', () => {
		const n = '1'.repeat(GERBER_MAX_COMMAND - 20);
		const t0 = performance.now();
		for (let i = 0; i < 100; i++) {
			for (const c of [`%LS${n}x*%`, `%LR${n}x*%`, `%SRX2Y2I${n}x*%`, `%ADD11C,${n}y*%`]) expect(gerber(`${c}M02*`).stop?.reason).toBe('syntax');
		}
		// 桁の数の 2 乗だけ掛かるなら、400 個で 30 秒ほど
		expect(performance.now() - t0).toBeLessThan(3000);
	});

	test('小数の書き方は、今までどおり', () => {
		for (const v of ['2', '2.5', '.5', '00.5']) expect(gerber(`%LS${v}*%X0Y0D03*M02*`)).toMatchObject({ stop: null, items: 1 });
		for (const v of ['', '.', '2.', '1.2.3', '-1', '1e2']) expect(gerber(`%LS${v}*%X0Y0D03*M02*`).stop?.reason).toBe('syntax');
		expect(gerber('%SRX2Y1I-.5J+1.25*%X0Y0D03*%SR*%M02*')).toMatchObject({ stop: null, items: 2 });
	});

	test('マクロの文の数・式の長さ・計算した字数の合計', () => {
		expect(parseMacro(Array.from({ length: MACRO_MAX_STATEMENTS }, () => '$1=1')).statements).toHaveLength(MACRO_MAX_STATEMENTS);
		expect(codeOf(() => parseMacro(Array.from({ length: MACRO_MAX_STATEMENTS + 1 }, () => '$1=1')))).toBe('macroHeavy');
		expect(codeOf(() => parseMacro([`$1=${'1'.repeat(MACRO_MAX_EXPR_LENGTH)}`]))).toBe('ok');
		expect(codeOf(() => parseMacro([`$1=${'1'.repeat(MACRO_MAX_EXPR_LENGTH + 1)}`]))).toBe('macroHeavy');
		expect(codeOf(() => parseMacro([`1,1,${'1'.repeat(MACRO_MAX_EXPR_LENGTH + 1)},0,0`]))).toBe('macroHeavy');
		// 1 つは小さくても、たくさんの開口で使い回すと止まる
		const uses = Array.from({ length: 1000 }, (_, i) => `%ADD${i + 11}Q*%D${i + 11}*X0Y0D03*`).join('');
		const d = gerber(`%AMQ*${'$1=1*'.repeat(9000)}%${uses}M02*`);
		expect(d.stop?.reason).toBe('macroHeavy');
		expect(d.items).toBeGreaterThan(100);
	});

	test('重いマクロの計算の途中でも、時計を見に戻る', () => {
		const gen = parseGerber(`%FSLAX36Y36*%%MOMM*%%AMQ*${`$1=${'1+'.repeat(400)}1*`.repeat(9000)}%%ADD10Q*%D10*X0Y0D03*M02*`);
		let n = 0;
		while (!gen.next(false).done) n++;
		expect(n).toBeGreaterThan(300);
	});

	test('極性の切り替えは 5,000 回まで。繰り返しを掛け算で数える', () => {
		const body = '%LPD*%X0Y0D03*%LPC*%X1000000Y0D03*';
		// 1 つの中で 1 回、並べた間で 1 回
		expect(gerber(`%SRX50Y50I0.01J0.01*%${body}%SR*%M02*`)).toMatchObject({ stop: null, items: 5000 });
		const over = gerber(`%SRX51Y50I0.01J0.01*%\n${body}%SR*%\nM02*`);
		expect(over).toMatchObject({ items: 2, stop: { reason: 'switches', line: 6 } });
		expect(over.runs).toHaveLength(2);
		const flat = gerber(`${body.repeat(GERBER_MAX_SWITCHES)}M02*`);
		expect(flat.stop?.reason).toBe('switches');
		expect(flat.runs).toHaveLength(GERBER_MAX_SWITCHES + 1);
		// 反転して置いたブロックも、中の極性で数える
		const block = `%ABD20*%${body}%AB*%D20*%LPC*%X0Y0D03*%LPD*%X0Y0D03*M02*`;
		expect(gerber(block).runs.map(r => r.dark)).toEqual([true, false]);
	});
});

describe('DXF の 1 周と上限', () => {
	test('1 周の楕円は、終わりの角の丸めで消えない', () => {
		const full = Math.PI * 2;
		for (const v of [full, 6.28318530718, 6.2831853072, 6.28318531, 6.283186, 6.28319, 6.2832, 6.28327, -full, 0, full * 2 + 1e-6]) expect([v, arcSpan(v)]).toEqual([v, full]);
		// 本当に小さい弧と、1 周に足りない弧は、そのまま
		expect(arcSpan(5e-5)).toBeCloseTo(5e-5, 15);
		expect(arcSpan(6.2831)).toBeCloseTo(6.2831, 12);
		expect(arcSpan(6.29)).toBeCloseTo(6.29 - full, 12);
		expect(arcSpan(-Math.PI / 2)).toBeCloseTo(Math.PI * 1.5, 12);
		// 359.995° から 0° は、0.005° の弧
		expect(arcSpan(-359.995 * Math.PI / 180)).toBeCloseTo(0.005 * Math.PI / 180, 12);
	});

	test('楕円と円弧の外形が、1 周の分になる', () => {
		const size = (...pairs: Pair[]) => {
			const b = visibleBounds(dxf(section('ENTITIES', ...pairs)), [true]);
			return b && [b.maxX - b.minX, b.maxY - b.minY];
		};
		expect(size([0, 'ELLIPSE'], [8, '0'], [10, 0], [20, 0], [11, 4], [21, 0], [40, 0.5], [41, '0.0'], [42, '6.2832'])).toEqual([expect.closeTo(8, 6), expect.closeTo(4, 6)]);
		expect(size([0, 'ARC'], [8, '0'], [10, 0], [20, 0], [40, 5], [50, 90], [51, '450.0000001'])).toEqual([expect.closeTo(10, 6), expect.closeTo(10, 6)]);
		// 半径 1000 で 0.005° なら、弦は 0.0873
		expect(size([0, 'ARC'], [8, '0'], [10, 0], [20, 0], [40, 1000], [50, '359.995'], [51, 0])).toEqual([expect.closeTo(0, 5), expect.closeTo(0.0872665, 6)]);
	});

	test('レイヤーは 5,000 まで。使っていない定義も数える', () => {
		const used = (n: number) => section('ENTITIES', ...Array.from({ length: n }, (_, i) => line(`L${i}`)).flat());
		expect(dxf(used(DXF_MAX_LAYERS)).layers).toHaveLength(DXF_MAX_LAYERS);
		expect(codeOf(() => dxf(used(DXF_MAX_LAYERS + 1)))).toBe('layers');
		const table = (n: number) => section('TABLES', ...Array.from({ length: n }, (_, i): Pair[] => [[0, 'LAYER'], [2, `T${i}`], [62, 1]]).flat());
		expect(codeOf(() => dxf(table(DXF_MAX_LAYERS) + used(1)))).toBe('ok');
		expect(codeOf(() => dxf(table(DXF_MAX_LAYERS + 1) + used(1)))).toBe('layers');
	});

	test('レイヤーと色の組は 10,000 まで。配置ごとに色を変えて増やしても断る', () => {
		const src = (k: number, inserts: number) => section('BLOCKS', [0, 'BLOCK'], [2, 'B'], ...Array.from({ length: k }, (_, i) => line(`q${i}`, [62, 0])).flat(), [0, 'ENDBLK'])
			+ section('ENTITIES', ...Array.from({ length: inserts }, (_, i): Pair[] => [[0, 'INSERT'], [2, 'B'], [8, '0'], [420, i], [10, i], [20, 0]]).flat());
		const d = dxf(src(2, DXF_MAX_GROUPS / 2));
		expect(d.groups).toHaveLength(DXF_MAX_GROUPS);
		expect(d.items).toBe(DXF_MAX_GROUPS);
		expect(codeOf(() => dxf(src(2, DXF_MAX_GROUPS / 2 + 1)))).toBe('groups');
	});

	test('長い名前は 255 字で切る', () => {
		const d = dxf(section('ENTITIES', ...line('n'.repeat(100000))));
		expect(d.layers[0].name).toBe('n'.repeat(255));
	});

	test('長い \\M+ の並びと、長い \\S の並び', () => {
		const t0 = performance.now();
		expect(plainText('\\M+182a0'.repeat(1000000))).toBe(`${'あ'.repeat(1000)}…`);
		expect(plainText('\\M+182a0'.repeat(1000))).toBe('あ'.repeat(1000));
		for (let i = 0; i < 20; i++) expect(mtextLines('\\S1;'.repeat(50000))[0]).toHaveLength(1001);
		expect(performance.now() - t0).toBeLessThan(2500);
	});
});

/** 描く命令を、描き終えさせる所（getImageData）ごとに数えるだけの canvas */
function counter() {
	const total = { edges: 0, draws: 0 };
	const steps: { edges: number; draws: number }[] = [];
	const paths: number[] = [];
	let cur = { edges: 0, draws: 0 };
	let path = 0;
	const draw = () => {
		if (path === 0) return;
		cur.draws++;
		total.draws++;
		paths.push(path);
	};
	const target: Record<string, unknown> = {
		moveTo: () => undefined,
		lineTo: () => {
			path++;
			cur.edges++;
			total.edges++;
		},
		beginPath: () => { path = 0; },
		fill: draw, stroke: draw,
		measureText: (s: string) => ({ width: s.length * 20 }),
		getImageData: () => {
			steps.push(cur);
			cur = { edges: 0, draws: 0 };
		},
	};
	const ctx = new Proxy(target, { get: (t, k: string) => k in t ? t[k] : () => undefined }) as unknown as CanvasRenderingContext2D;
	return { ctx, steps, paths, total, end: () => steps.push(cur) };
}

/** 画面の大きさ 640 × 480 に、z 倍して描く */
const viewOf = (b: Parameters<typeof fitTransform>[0], z = 1): DrawingTransform => {
	const t = fitTransform(b, 640, 480);
	return zoomTransform(t, t.scale * z, 320, 240);
};

describe('少しずつ描く', () => {
	const heavy = (step: { edges: number; draws: number }) => step.edges + step.draws * 100;

	test('DXF の塗りは 200 個ずつのパスに分け、区切りごとに描き終えさせる', () => {
		const solid: Pair[] = [[0, 'SOLID'], [8, '0'], [10, 0], [20, 0], [11, 100], [21, 0], [12, 0], [22, 60], [13, 100], [23, 65]];
		const d = dxf(section('BLOCKS', [0, 'BLOCK'], [2, 'B'], ...Array.from({ length: 20 }, () => solid).flat(), [0, 'ENDBLK'])
			+ section('ENTITIES', [0, 'INSERT'], [2, 'B'], [70, 100], [71, 99], [44, 0.01], [45, 0.01]));
		expect(d.items).toBe(198000);
		const c = counter();
		expect(run(paintDxf(c.ctx, viewOf(d.groups[0].bounds), d, [true], () => '#000'))).toEqual({ complete: true, skipped: 0 });
		c.end();
		expect(c.total).toEqual({ edges: 198000 * 3, draws: 990 });
		expect(Math.max(...c.paths)).toBe(600);
		expect(Math.max(...c.steps.map(heavy))).toBeLessThan(6000);
	});

	test('画面の外の円がたくさん続くときも、時計を見る', () => {
		const circle: Pair[] = [[0, 'CIRCLE'], [8, '0'], [10, 0], [20, 0], [40, 1]];
		const d = dxf(section('BLOCKS', [0, 'BLOCK'], [2, 'B'], ...Array.from({ length: 20 }, () => circle).flat(), [0, 'ENDBLK'])
			+ section('ENTITIES', [0, 'INSERT'], [2, 'B'], [70, 100], [71, 99], ...line('0'), [0, 'LINE'], [8, '0'], [10, 900], [20, 900], [11, 901], [21, 900]));
		const c = counter();
		run(paintDxf(c.ctx, viewOf(d.groups[0].bounds, 3), d, [true], () => '#000'));
		expect(c.steps.length).toBeGreaterThan(30);
	});

	test('Gerber の円と、極性の切り替え', () => {
		const discs = gerber('%ADD11C,100*%D11*%SRX100Y100I0.01J0.01*%X0Y0D03*%SR*%M02*');
		const c = counter();
		expect(run(paintGerber(c.ctx, viewOf(discs.bounds), discs, '#000')).complete).toBe(true);
		c.end();
		expect(Math.max(...c.steps.map(heavy))).toBeLessThan(16000);
		const alt = gerber(`%ADD11C,100*%D11*${'%LPD*%X0Y0D03*%LPC*%X1000000Y0D03*'.repeat(2400)}M02*`);
		const e = counter();
		run(paintGerber(e.ctx, viewOf(alt.bounds), alt, '#000'));
		e.end();
		expect(e.total.draws).toBe(4800);
		expect(Math.max(...e.steps.map(s => s.draws))).toBeLessThan(60);
	});

	test('時間切れを知らせると、そこまでで終わる', () => {
		const d = gerber('%ADD11C,100*%D11*%SRX100Y100I0.01J0.01*%X0Y0D03*%SR*%M02*');
		const c = counter();
		const gen = paintGerber(c.ctx, viewOf(d.bounds), d, '#000');
		expect(gen.next(false).done).toBe(false);
		expect(gen.next(true)).toEqual({ done: true, value: { complete: false, skipped: 0 } });
	});

	/** 点の並びを 1 つの領域にする（mm） */
	const region = (pts: [number, number][]) => `G36*${pts.map(([x, y], i) => `X${Math.round(x * 1e6)}Y${Math.round(y * 1e6)}${i === 0 ? 'D02' : 'D01'}*`).join('')}G37*M02*`;

	test('でたらめに交わる大きな領域は塗らずに数える。ほかの図形は描く', () => {
		let s = 1;
		const r = () => (s = s * 48271 % 2147483647) / 2147483647 * 90;
		const star = (n: number) => gerber(`X0Y0D03*${region(Array.from({ length: n }, () => [r(), r()]))}`);
		const paint = (n: number, z = 1) => {
			const d = star(n);
			const c = counter();
			return [run(paintGerber(c.ctx, viewOf(d.bounds, z), d, '#000')), c.total.draws] as [PaintResult, number];
		};
		expect(paint(10000)).toEqual([{ complete: true, skipped: 0 }, 2]);
		expect(paint(30000)).toEqual([{ complete: true, skipped: 1 }, 1]);
		expect(paint(30000, 5)[0].skipped).toBe(1);
	});

	test('穴の多い配線の面（1 つの輪郭で 10 万辺）は、そのまま塗る', () => {
		// 100 × 100 mm の板に、48 角形の穴 2,025 個を、左の辺からの切り込みでつなぐ
		const pts: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]];
		for (let row = 44; row >= 0; row--) {
			const y = 5 + row * 2;
			for (let i = 0; i < 45; i++) {
				const x = 6 + i * 2;
				pts.push([0, y]);
				for (let k = 0; k <= 48; k++) pts.push([x - 0.6 * Math.cos(k / 48 * 2 * Math.PI), y + 0.6 * Math.sin(k / 48 * 2 * Math.PI)]);
				pts.push([0, y]);
			}
		}
		const d = gerber(region([...pts, [0, 0]]));
		expect(d.stop).toBeNull();
		for (const z of [1, 4, 30]) {
			const c = counter();
			expect(run(paintGerber(c.ctx, viewOf(d.bounds, z), d, '#000'))).toEqual({ complete: true, skipped: 0 });
			expect(c.total.edges).toBeGreaterThan(100000);
		}
	});

	test('円弧でできた大きな領域は、分ける数に上限がある', () => {
		const d = gerber(`G75*G36*G03*X0Y0D02*${'X0Y0I500000000J0D01*'.repeat(30000)}G37*M02*`);
		const c = counter();
		expect(run(paintGerber(c.ctx, viewOf(d.bounds), d, '#000')).skipped).toBe(1);
		expect(c.total.edges).toBe(0);
	});
});

/** 大きさと drawImage だけが働く canvas */
function fakeCanvas() {
	const drawn: HTMLCanvasElement[] = [];
	const contexts = new WeakMap<object, unknown>();
	const spy = vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
		if (!contexts.has(this)) {
			const target: Record<string, unknown> = {
				drawImage: (from: HTMLCanvasElement) => { drawn.push(from); },
				getImageData: () => ({ data: [0, 0, 0, 255] }),
				measureText: (s: string) => ({ width: s.length * 20 }),
			};
			contexts.set(this, new Proxy(target, { get: (t, k: string) => k in t ? t[k] : () => undefined }));
		}
		return contexts.get(this) as never;
	} as never);
	return { drawn, spy };
}

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
vi.stubGlobal('ResizeObserver', FakeResizeObserver);

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const frame = () => new Promise<void>(resolve => window.requestAnimationFrame(() => window.setTimeout(resolve, 0)));
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));

describe('図の表示', () => {
	let clock = 0;
	let drawn: HTMLCanvasElement[] = [];
	let view: DrawingView | null = null;
	/** 描き始めた見え方 */
	let started: DrawingTransform[] = [];
	/** 進んだ区切りの数 */
	let stepped = 0;
	let results: PaintResult[] = [];
	let progress: (number | null)[] = [];

	/** steps 回に分け、1 回に cost [ms] 掛かる図を開く */
	function open(steps: number, cost: number): DrawingView {
		view = createDrawingView(window.document.createElement('canvas'), { clientWidth: 400, clientHeight: 300 } as HTMLElement, {
			bounds: { minX: -10, minY: -10, maxX: 10, maxY: 10 },
			maxZoom: 100,
			*paint(ctx, t) {
				started.push(t);
				for (let i = 0; i < steps; i++) {
					clock += cost;
					stepped++;
					if (yield i / steps) return { complete: false, skipped: 0 };
				}
				return { complete: true, skipped: 0 };
			},
			onPainted: (r) => { results.push(r); },
			onProgress: (p) => { progress.push(p); },
		});
		return view;
	}

	beforeEach(() => {
		clock = 1000;
		started = [];
		stepped = 0;
		results = [];
		progress = [];
		drawn = fakeCanvas().drawn;
		vi.spyOn(performance, 'now').mockImplementation(() => clock);
	});
	afterEach(() => {
		view?.dispose();
		view = null;
	});

	test('ふつうの図は、画面に返さずに描き終わり、動かすたびに 1 コマで描き直す', async () => {
		const v = open(3, 2);
		await Promise.resolve();
		await Promise.resolve();
		expect([started.length, results, drawn.length]).toEqual([1, [{ complete: true, skipped: 0 }], 1]);
		v.zoom(2);
		await frame();
		expect([started.length, results.length, drawn.length]).toEqual([2, 2, 2]);
		expect(started[1].scale).toBeCloseTo(started[0].scale * 2, 12);
		expect(progress.every(p => p == null)).toBe(true);
	});

	test('重い図は区切って描き、動かすと取り消して、止まってから描き直す', async () => {
		const v = open(200, 10);
		// はじめは途中の絵を見せる
		await waitFor(() => expect(drawn.length).toBeGreaterThan(1));
		expect(results).toHaveLength(0);
		expect(stepped).toBeLessThan(200);
		await waitFor(() => expect(progress.some(p => p != null && p > 0)).toBe(true));
		v.zoom(2);
		const at = stepped;
		const shown = drawn.length;
		await frame();
		// 取り消した描画は進まず、前の絵をずらして見せる
		expect([stepped, started.length, drawn.length]).toEqual([at, 1, shown + 1]);
		v.zoom(2);
		await frame();
		expect(started).toHaveLength(1);
		await waitFor(() => expect(started).toHaveLength(2), { timeout: 2000 });
		expect(started[1].scale).toBeCloseTo(started[0].scale * 4, 12);
		await waitFor(() => expect(results).toEqual([{ complete: true, skipped: 0 }]), { timeout: 5000 });
		expect(progress.at(-1)).toBeNull();
	});

	test('テーマなどで描き直すときは、描き終わるまで前の絵を見せる', async () => {
		const v = open(60, 10);
		await waitFor(() => expect(results).toHaveLength(1), { timeout: 5000 });
		const before = drawn.at(-1);
		const n = drawn.length;
		v.redraw();
		await waitFor(() => expect(results).toHaveLength(2), { timeout: 5000 });
		const after = drawn.slice(n);
		expect(after.slice(0, -1).every(c => c === before)).toBe(true);
		expect(after.at(-1)).not.toBe(before);
	});

	test('描く時間が 10 秒を超えたら、そこまでの絵を出して知らせる', async () => {
		open(100000, 250);
		await waitFor(() => expect(results).toEqual([{ complete: false, skipped: 0 }]), { timeout: 5000 });
		expect(stepped).toBeLessThan(50);
		expect(drawn.length).toBeGreaterThan(0);
	});

	test('閉じたら、描くのを止める', async () => {
		const v = open(1000, 10);
		await wait(10);
		v.dispose();
		const at = stepped;
		await wait(50);
		expect([stepped, results.length]).toEqual([at, 0]);
	});

	test('隠れている間は止め、戻ったら描き直す', async () => {
		const v = open(100, 10);
		await wait(10);
		v.pause();
		const at = stepped;
		v.redraw();
		await wait(50);
		expect([stepped, started.length]).toEqual([at, 1]);
		v.resume();
		await waitFor(() => expect(results).toHaveLength(1), { timeout: 5000 });
		expect(started).toHaveLength(2);
		// 描き終えていれば、戻っても描き直さない
		v.pause();
		v.resume();
		await frame();
		expect(started).toHaveLength(2);
	});
});

describe('図面の部品', () => {
	const media = (name: string) => ({ id: 'a', url: 'https://example.com/files/a', name, type: 'text/plain', size: 100, isSensitive: false });
	const mount = (name: string) => render(MkMediaDrawing, { props: { media: media(name) as never }, global: { directives, components } });
	const button = (root: Element, icon: string) => root.querySelector(`button:has(.${icon})`) as HTMLButtonElement | null;
	const good = '%FSLAX36Y36*%%MOMM*%%ADD10C,1*%D10*X0Y0D03*M02*';

	test('読めなかったあとも「図面を見る」が残り、押すと読み直す', async () => {
		fakeCanvas();
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const bodies = ['hello', good];
		vi.stubGlobal('fetch', vi.fn(async () => new Response(bodies.shift())));
		const { container } = mount('a.gbr');
		await fireEvent.click(button(container, 'ti-eye')!);
		await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
		expect(button(container, 'ti-x')).toBeNull();
		await fireEvent.click(button(container, 'ti-eye')!);
		await waitFor(() => expect(container.querySelector('canvas')?.getAttribute('tabindex')).toBe('0'));
		expect(container.querySelector('[role="alert"]')).toBeNull();
		expect(button(container, 'ti-eye')).toBeNull();
		await fireEvent.click(button(container, 'ti-x')!);
		expect(container.querySelector('canvas')).toBeNull();
		expect(button(container, 'ti-eye')).not.toBeNull();
	});
});
