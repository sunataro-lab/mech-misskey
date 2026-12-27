/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の図面のうち、判定・区切って読む処理・見え方の計算と、DXF の読み取りの試験（Mech-Misskey 2026.12.0-mech.9）

import { describe, expect, test, vi } from 'vitest';
import type { DxfDrawing, DxfGroup } from '@/utility/dxf-geom.js';
import type { Stepper } from '@/utility/drawing-file.js';
import { DrawingBinaryError, DrawingTimeoutError, checkDrawingText, multiply, runStepper } from '@/utility/drawing-file.js';
import { clampTransform, contrastRatio, fitTransform, readableColor, zoomTransform } from '@/utility/drawing-view.js';
import { DxfError, parseDxf, splinePoints } from '@/utility/dxf.js';
import { LineClipper, aciColor, countDxf, dxfUnit, paintDxf, placeDxf, visibleBounds } from '@/utility/dxf-geom.js';
import { isDxfFile, isGerberFile } from '@/utility/preview-kind.js';
import { decodeDxf, dxfEncoding, mtextLines, plainText, wrapText } from '@/utility/dxf-text.js';

/** 途中で返さずに終わりまで進める */
function run<T>(gen: Stepper<T>): T {
	for (;;) {
		const r = gen.next(false);
		if (r.done) return r.value;
	}
}

type Pair = [number, string | number];

const text = (pairs: Pair[]) => pairs.map(([c, v]) => `${String(c).padStart(3)}\n${v}\n`).join('');

function entity(type: string, ...pairs: Pair[]): Pair[] {
	return [[0, type], [8, '0'], ...pairs];
}

type Source = { header?: Pair[]; layers?: Pair[][]; blocks?: { name: string; base?: [number, number]; entities: Pair[][] }[]; entities: Pair[][] };

function dxf(s: Source): string {
	const out: Pair[] = [];
	if (s.header) out.push([0, 'SECTION'], [2, 'HEADER'], ...s.header, [0, 'ENDSEC']);
	if (s.layers) out.push([0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LAYER'], [70, s.layers.length], ...s.layers.flat(), [0, 'ENDTAB'], [0, 'ENDSEC']);
	if (s.blocks) {
		out.push([0, 'SECTION'], [2, 'BLOCKS']);
		for (const b of s.blocks) out.push([0, 'BLOCK'], [8, '0'], [2, b.name], [70, 0], [10, b.base?.[0] ?? 0], [20, b.base?.[1] ?? 0], ...b.entities.flat(), [0, 'ENDBLK']);
		out.push([0, 'ENDSEC']);
	}
	return text([...out, [0, 'SECTION'], [2, 'ENTITIES'], ...s.entities.flat(), [0, 'ENDSEC'], [0, 'EOF']]);
}

const read = (s: Source | string): DxfDrawing => run(placeDxf(run(parseDxf(typeof s === 'string' ? s : dxf(s)))));

function codeOf(fn: () => unknown): string {
	try {
		fn();
	} catch (err) {
		if (err instanceof DxfError) return err.code;
		throw err;
	}
	return 'ok';
}

/** 元の座標に戻した線分 */
function segments(d: DxfDrawing, groups: DxfGroup[] = d.groups): number[][] {
	return groups.flatMap(g => Array.from({ length: g.lines.length / 4 }, (_, i) => [0, 1, 2, 3].map(k => g.lines[i * 4 + k] + d.origin[k % 2])));
}

/** 元の座標に戻した弧の、t の割合 f の点 */
function arcAt(d: DxfDrawing, n: number, f: number): [number, number] {
	const a = d.groups.flatMap(g => Array.from({ length: g.arcs.length / 8 }, (_, i) => g.arcs.slice(i * 8, i * 8 + 8)))[n];
	const t = a[6] + (a[7] - a[6]) * f;
	return [a[0] + a[2] * Math.cos(t) + a[4] * Math.sin(t) + d.origin[0], a[1] + a[3] * Math.cos(t) + a[5] * Math.sin(t) + d.origin[1]];
}

/** 弧の長さ（細かい折れ線で測る） */
function arcLength(d: DxfDrawing, n: number, steps = 4000): number {
	let l = 0;
	for (let i = 0; i < steps; i++) {
		const p = arcAt(d, n, i / steps);
		const q = arcAt(d, n, (i + 1) / steps);
		l += Math.hypot(q[0] - p[0], q[1] - p[1]);
	}
	return l;
}

function near(p: readonly number[], q: readonly number[], digits = 9): void {
	expect(p.length).toBe(q.length);
	p.forEach((v, i) => expect(v).toBeCloseTo(q[i], digits));
}

const line = (x0: number, y0: number, x1: number, y1: number, ...more: Pair[]) => entity('LINE', ...more, [10, x0], [20, y0], [30, 0], [11, x1], [21, y1], [31, 0]);
const insert = (name: string, x: number, y: number, ...more: Pair[]) => entity('INSERT', [2, name], [10, x], [20, y], [30, 0], ...more);

describe('ファイルの見分け', () => {
	test('DXF', () => {
		for (const type of ['application/octet-stream', 'text/plain', '', 'text/plain; charset=utf-8', 'image/vnd.dxf', 'application/dxf']) {
			expect(isDxfFile({ name: 'part.dxf', type })).toBe(true);
			expect(isDxfFile({ name: 'PART.DXF', type })).toBe(true);
		}
		expect(isDxfFile({ name: 'part.dxf', type: 'image/png' })).toBe(false);
		expect(isDxfFile({ name: 'part.dxf.txt', type: 'text/plain' })).toBe(false);
		expect(isDxfFile({ name: 'part.dwg', type: 'image/vnd.dxf' })).toBe(false);
	});

	test('Gerber', () => {
		for (const ext of ['gbr', 'ger', 'gtl', 'gbl', 'gts', 'gbs', 'gto', 'gbo', 'gko', 'gm1', 'GTL', 'Gbr']) {
			expect(isGerberFile({ name: `board.${ext}`, type: 'application/octet-stream' })).toBe(true);
			expect(isGerberFile({ name: `board.${ext}`, type: 'application/vnd.gerber' })).toBe(true);
		}
		expect(isGerberFile({ name: 'board.drl', type: 'text/plain' })).toBe(false);
		expect(isGerberFile({ name: 'board.gbr', type: 'application/zip' })).toBe(false);
		expect(isGerberFile({ name: 'gbr', type: '' })).toBe(false);
	});

	test('先頭に NUL があれば断る', () => {
		expect(() => checkDrawingText(new TextEncoder().encode('AutoCAD Binary DXF\r\n\u001a\0'))).toThrow(DrawingBinaryError);
		expect(() => checkDrawingText(new TextEncoder().encode('  0\nSECTION\n'))).not.toThrow();
	});
});

describe('区切って読む', () => {
	function* slow(n: number): Stepper<string> {
		for (let i = 0; i < n; i++) if (yield i / n) return 'late';
		return 'done';
	}

	const clock = (step: number) => {
		let t = 0;
		return () => (t += step);
	};

	test('chunkMs ごとに画面に返し、終わりまで進む', async () => {
		const yieldFn = vi.fn(() => Promise.resolve());
		const seen: number[] = [];
		expect(await runStepper(slow(100), { now: clock(10), chunkMs: 30, yieldFn, onProgress: p => seen.push(p) })).toBe('done');
		expect(yieldFn.mock.calls.length).toBeGreaterThan(20);
		expect(seen.at(-1)).toBe(1);
	});

	test('時間の上限を知らせ、それでも終わらなければ止める', async () => {
		const yieldFn = () => Promise.resolve();
		expect(await runStepper(slow(1e9), { now: clock(10), timeLimitMs: 1000, yieldFn })).toBe('late');

		// eslint-disable-next-line require-yield
		function* deaf(): Stepper<number> {
			for (;;) yield 0;
		}

		await expect(runStepper(deaf(), { now: clock(10), timeLimitMs: 1000, yieldFn })).rejects.toThrow(DrawingTimeoutError);
	});

	test('途中で止めたら null', async () => {
		const c = new AbortController();
		expect(await runStepper(slow(1e9), { now: clock(10), signal: c.signal, yieldFn: async () => c.abort() })).toBeNull();
	});
});

describe('見え方の計算', () => {
	const b = { minX: -10, minY: -5, maxX: 10, maxY: 5 };

	test('全体を見る', () => {
		// 余白 16 px を引いた 200 × 168 に 20 × 10 を収める
		const t = fitTransform(b, 232, 200);
		expect(t.scale).toBeCloseTo(10, 12);
		expect(t.ox).toBeCloseTo(116, 12);
		expect(t.oy).toBeCloseTo(100, 12);
		expect(fitTransform({ minX: 3, maxX: 3, minY: 4, maxY: 4 }, 100, 100)).toMatchObject({ scale: 1, ox: 47, oy: 54 });
	});

	test('拡大の中心は動かない', () => {
		const t = fitTransform(b, 232, 200);
		const z = zoomTransform(t, 25, 30, 40);
		expect((30 - z.ox) / z.scale).toBeCloseTo((30 - t.ox) / t.scale, 12);
		expect((z.oy - 40) / z.scale).toBeCloseTo((t.oy - 40) / t.scale, 12);
	});

	test('外へ出きらない', () => {
		const t = { ...fitTransform(b, 232, 200), ox: 5000, oy: -9000 };
		const c = clampTransform(t, b);
		expect(c.ox - 10 * c.scale).toBeCloseTo(232 - 40, 9);
		expect(c.oy + 5 * c.scale).toBeCloseTo(40, 9);
	});

	test('背景と見分けにくい色は、文字の色へ寄せる', () => {
		const white: [number, number, number] = [255, 255, 255];
		const black: [number, number, number] = [0, 0, 0];
		expect(contrastRatio(black, white)).toBeCloseTo(21, 9);
		expect(contrastRatio([255, 255, 0], white)).toBeLessThan(1.1);
		expect(contrastRatio(readableColor([255, 255, 0], white, black), white)).toBeGreaterThanOrEqual(3);
		expect(readableColor([255, 255, 0], black, white)).toEqual([255, 255, 0]);
		expect(contrastRatio(readableColor([0, 0, 255], [30, 30, 30], white), [30, 30, 30])).toBeGreaterThanOrEqual(3);
	});
});

describe('DXF の要素', () => {
	test('線と外形、単位', () => {
		const d = read({ header: [[9, '$INSUNITS'], [70, 4]], entities: [line(1, 2, 11, 7)] });
		near(segments(d)[0], [1, 2, 11, 7]);
		expect(dxfUnit(d.units)).toBe('mm');
		const b = visibleBounds(d, [true]);
		expect(b && b.maxX - b.minX).toBeCloseTo(10, 12);
		expect(dxfUnit(1)).toBe('in');
		expect(dxfUnit(0)).toBeNull();
		expect(dxfUnit(99)).toBeNull();
	});

	test('ふくらみ 1 は半円。左回りなら右から左へは上を通る', () => {
		const d = read({ entities: [entity('LWPOLYLINE', [90, 2], [70, 0], [10, 10], [20, 0], [42, 1], [10, 0], [20, 0])] });
		near(arcAt(d, 0, 0), [10, 0]);
		near(arcAt(d, 0, 1), [0, 0]);
		near(arcAt(d, 0, 0.5), [5, 5]);
		expect(arcLength(d, 0)).toBeCloseTo(5 * Math.PI, 4);
	});

	test('ふくらみ −tan(22.5°) は、右回りの四分円', () => {
		// (0,0) から (4,4) へ右回りに 90°。中心は (4,0)、半径 4
		const b = -Math.tan(Math.PI / 8);
		const d = read({ entities: [entity('LWPOLYLINE', [70, 0], [10, 0], [20, 0], [42, b], [10, 4], [20, 4])] });
		near(arcAt(d, 0, 0), [0, 0]);
		near(arcAt(d, 0, 1), [4, 4]);
		near(arcAt(d, 0, 0.5), [4 - 4 * Math.SQRT1_2, 4 * Math.SQRT1_2]);
		expect(arcLength(d, 0)).toBeCloseTo(2 * Math.PI, 4);
	});

	test('閉じた長円の折れ線: 外周は 2·20 + 2π·5', () => {
		const d = read({ entities: [entity('LWPOLYLINE', [70, 1], [10, 0], [20, 0], [10, 20], [20, 0], [42, 1], [10, 20], [20, 10], [10, 0], [20, 10], [42, 1])] });
		const straight = segments(d).reduce((l, s) => l + Math.hypot(s[2] - s[0], s[3] - s[1]), 0);
		expect(straight + arcLength(d, 0) + arcLength(d, 1)).toBeCloseTo(40 + 10 * Math.PI, 3);
		const b = visibleBounds(d, [true]);
		expect(b && [b.maxX - b.minX, b.maxY - b.minY]).toEqual([expect.closeTo(30, 9), expect.closeTo(10, 9)]);
	});

	test('古い形の折れ線（VERTEX と SEQEND）。枠の点は使わない', () => {
		const d = read({ entities: [[...entity('POLYLINE', [66, 1], [10, 0], [20, 0], [30, 0], [70, 1]),
			...entity('VERTEX', [10, 0], [20, 0]), ...entity('VERTEX', [10, 3], [20, 0]), ...entity('VERTEX', [10, 99], [20, 99], [70, 16]), ...entity('VERTEX', [10, 3], [20, 4]), [0, 'SEQEND']]] });
		expect(segments(d).map(s => Math.hypot(s[2] - s[0], s[3] - s[1]))).toEqual([3, 4, 5]);
	});

	test('円と円弧。350° から 10° は 20°', () => {
		const d = read({ entities: [entity('CIRCLE', [10, 5], [20, 5], [40, 2]), entity('ARC', [10, 0], [20, 0], [40, 9], [50, 350], [51, 10])] });
		expect(arcLength(d, 0)).toBeCloseTo(4 * Math.PI, 4);
		expect(arcLength(d, 1)).toBeCloseTo(9 * Math.PI / 9, 4);
		near(arcAt(d, 1, 0.5), [9, 0]);
	});

	test('押し出しの向きが −Z の円弧は、左右が裏返る', () => {
		const d = read({ entities: [entity('ARC', [10, 5], [20, 1], [40, 2], [50, 0], [51, 90], [210, 0], [220, 0], [230, -1])] });
		near(arcAt(d, 0, 0), [-7, 1]);
		near(arcAt(d, 0, 1), [-5, 3]);
	});

	test('楕円: 長軸 5・比 0.6 の周の長さは 25.527', () => {
		// 完全楕円積分による値 4·5·E(0.8) = 25.52699886…
		const d = read({ entities: [entity('ELLIPSE', [10, 1], [20, 2], [11, 3], [21, 4], [40, 0.6], [41, 0], [42, 2 * Math.PI])] });
		expect(arcLength(d, 0, 20000)).toBeCloseTo(25.526998863, 5);
		near(arcAt(d, 0, 0), [4, 6]);
		// 短軸の端は、長軸を左に 90° 回した向きに 3
		near(arcAt(d, 0, 0.25), [1 - 4 * 0.6, 2 + 3 * 0.6]);
	});

	test('楕円の一部', () => {
		const d = read({ entities: [entity('ELLIPSE', [10, 0], [20, 0], [11, 4], [21, 0], [40, 0.5], [41, 0], [42, Math.PI / 2])] });
		near(arcAt(d, 0, 0), [4, 0]);
		near(arcAt(d, 0, 1), [0, 2]);
		const b = visibleBounds(d, [true]);
		expect(b && [b.maxX - b.minX, b.maxY - b.minY]).toEqual([expect.closeTo(4, 9), expect.closeTo(2, 9)]);
	});

	test('スプライン: 有理 2 次の四分円は、どの点も半径 1', () => {
		const pts = splinePoints(2, [0, 0, 0, 1, 1, 1], [1, 0, 1, 1, 0, 1], [1, Math.SQRT1_2, 1]);
		expect(pts?.length).toBe(17 * 2);
		for (let i = 0; i < 17; i++) expect(Math.hypot(pts![i * 2], pts![i * 2 + 1])).toBeCloseTo(1, 12);
		near(pts!.slice(0, 2), [1, 0]);
		near(pts!.slice(-2), [0, 1]);
		near(pts!.slice(16, 18), [Math.SQRT1_2, Math.SQRT1_2]);
	});

	test('スプライン: 3 次はベジエの式と合う', () => {
		const c = [0, 0, 1, 3, 4, 3, 5, 0];
		const pts = splinePoints(3, [0, 0, 0, 0, 2, 2, 2, 2], c, [])!;
		for (let i = 0; i <= 16; i++) {
			const t = i / 16;
			const w = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
			near(pts.slice(i * 2, i * 2 + 2), [0, 1].map(k => w.reduce((s, v, j) => s + v * c[j * 2 + k], 0)), 12);
		}
	});

	test('スプライン: 数の合わないものは読まずに数え、次数 11 は断る', () => {
		expect(splinePoints(3, [0, 0, 1, 1], [0, 0, 1, 1], [])).toBeNull();
		expect(splinePoints(2, [0, 0, 0, 1, 0, 1], [1, 0, 1, 1, 0, 1], [])).toBeNull();
		const bad = entity('SPLINE', [71, 3], [40, 0], [40, 1], [10, 0], [20, 0], [10, 1], [20, 1]);
		expect(read({ entities: [bad, line(0, 0, 1, 1)] }).broken).toBe(1);
		expect(codeOf(() => read({ entities: [entity('SPLINE', [71, 11], [10, 0], [20, 0])] }))).toBe('degree');
	});

	test('塗りつぶし（SOLID）は 3 点目と 4 点目を入れ替えて四角形にする', () => {
		const d = read({ entities: [entity('SOLID', [10, 0], [20, 0], [11, 2], [21, 0], [12, 0], [22, 1], [13, 2], [23, 1])] });
		const f = d.groups[0].fills;
		let a = 0;
		for (let i = 0; i < 8; i += 2) a += (f[i] * f[(i + 3) % 8] - f[(i + 2) % 8] * f[i + 1]) / 2;
		expect(Math.abs(a)).toBeCloseTo(2, 12);
	});

	test('紙の空間と見えない要素は描かず、知らない種類は数える', () => {
		const d = read({ entities: [
			line(0, 0, 1, 0), line(0, 0, 99, 0, [67, 1]), line(0, 0, 99, 0, [60, 1]),
			entity('HATCH', [2, 'ANSI31']), entity('HATCH', [2, 'SOLID']), entity('3DFACE', [10, 0]), entity('VIEWPORT', [10, 0]),
		] });
		expect(segments(d)).toHaveLength(1);
		expect(d.undrawn).toEqual([['HATCH', 2], ['3DFACE', 1]]);
	});

	test('寸法は、絵のブロックがあれば描き、無ければ数える', () => {
		const d = read({
			blocks: [{ name: '*D1', entities: [line(0, 0, 10, 0), entity('TEXT', [10, 4], [20, 1], [40, 2], [1, '%%c10%%p0.1']), entity('POINT', [10, 0]).map(p => (p[0] === 8 ? [8, 'Defpoints'] : p) as Pair)] }],
			entities: [entity('DIMENSION', [2, '*D1'], [10, 0], [20, 0], [70, 0]), entity('DIMENSION', [10, 0], [20, 0], [70, 0])],
		});
		expect(segments(d)).toHaveLength(1);
		expect(d.groups.flatMap(g => g.texts.map(t => t.text))).toEqual(['⌀10±0.1']);
		expect(d.bareDimensions).toBe(1);
		expect(d.undrawn).toEqual([]);
	});

	test('半径 0 の円と長さ 0 の線で止まらない', () => {
		const d = read({ entities: [entity('CIRCLE', [10, 3], [20, 4], [40, 0]), line(3, 4, 3, 4)] });
		expect(d.origin).toEqual([3, 4]);
		expect(d.items).toBe(2);
	});
});

describe('DXF のブロック', () => {
	const unit = { name: 'U', base: [1, 1] as [number, number], entities: [line(1, 1, 2, 1)] };

	test('基準点・拡大・回転・移動の順', () => {
		// 基準点を引いて (0,0)-(1,0) → 3 倍 → 90° → (10, 20) へ
		const d = read({ blocks: [unit], entities: [insert('U', 10, 20, [41, 3], [42, 2], [50, 90])] });
		near(segments(d)[0], [10, 20, 10, 23]);
	});

	test('入れ子: 外の拡大と回転が内にも掛かる', () => {
		const d = read({ blocks: [unit, { name: 'V', entities: [insert('u', 5, 0)] }], entities: [insert('V', 0, 0, [41, 2], [42, 2], [50, 180])] });
		near(segments(d)[0], [-10, 0, -12, 0]);
	});

	test('行・列の配列: 間隔は回転するが、拡大は掛からない', () => {
		const d = read({ blocks: [unit], entities: [insert('U', 0, 0, [41, 10], [50, 90], [70, 3], [71, 2], [44, 4], [45, 7])] });
		expect(d.inserts).toBe(6);
		const starts = segments(d).map(s => s.slice(0, 2).map(v => Math.round(v * 1e6) / 1e6 + 0));
		// 列の向き (0, 4)、行の向き (−7, 0)
		expect(starts).toEqual([[0, 0], [0, 4], [0, 8], [-7, 0], [-7, 4], [-7, 8]]);
	});

	test('裏返した配置では、弧も裏返る', () => {
		const d = read({ blocks: [{ name: 'A', entities: [entity('ARC', [10, 0], [20, 0], [40, 1], [50, 0], [51, 90])] }], entities: [insert('A', 0, 0, [41, -2])] });
		near(arcAt(d, 0, 0), [-2, 0]);
		near(arcAt(d, 0, 1), [0, 1]);
		near(arcAt(d, 0, 0.5), [-2 * Math.SQRT1_2, Math.SQRT1_2]);
	});

	test('レイヤー 0 と「ブロックに従う」色は、参照した側に合わせる', () => {
		const onA = (p: Pair[]) => p.map(q => (q[0] === 8 ? [8, 'A'] : q) as Pair);
		const d = read({
			layers: [entity('LAYER', [2, 'A'], [70, 0], [62, 3]), entity('LAYER', [2, 'B'], [70, 1], [62, 5]), entity('LAYER', [2, 'C'], [70, 0], [62, -2])],
			blocks: [{ name: 'X', entities: [line(0, 0, 1, 0), line(0, 1, 1, 1, [62, 0]), line(0, 2, 1, 2, [62, 7]), line(0, 3, 1, 3, [420, 0x123456])] }],
			entities: [onA(insert('X', 0, 0, [62, 1])), line(0, 0, 1, 1).map(q => (q[0] === 8 ? [8, 'b'] : q) as Pair), line(0, 0, 1, 1).map(q => (q[0] === 8 ? [8, 'C'] : q) as Pair)],
		});
		expect(d.layers.map(l => [l.name, l.visible])).toEqual([['A', true], ['B', false], ['C', false]]);
		expect(d.groups.filter(g => g.layer === 0).map(g => g.color)).toEqual([0x00ff00, 0xff0000, -1, 0x123456]);
		// 隠れたレイヤーは外形に入れない
		const b = visibleBounds(d, d.layers.map(l => l.visible));
		expect(b && b.maxY - b.minY).toBeCloseTo(3, 12);
	});

	test('凍結したレイヤーにある参照は、中の別のレイヤーも隠す', () => {
		const d = read({
			layers: [entity('LAYER', [2, 'F'], [70, 1], [62, 3])],
			blocks: [{ name: 'X', entities: [line(0, 0, 1, 0).map(q => (q[0] === 8 ? [8, 'M'] : q) as Pair)] }],
			entities: [insert('X', 0, 0).map(q => (q[0] === 8 ? [8, 'F'] : q) as Pair)],
		});
		expect(visibleBounds(d, d.layers.map(l => l.visible))).toBeNull();
		expect(visibleBounds(d, d.layers.map(() => true))).not.toBeNull();
	});

	test('中身の無い参照は数えて、ほかを描く', () => {
		const d = read({ entities: [insert('NONE', 0, 0), line(0, 0, 1, 1)] });
		expect(d.missingBlocks).toBe(1);
	});
});

describe('DXF の上限', () => {
	const chain = (n: number, copies: number, leaf: Pair[][]) => [
		{ name: 'B0', entities: leaf },
		...Array.from({ length: n }, (_, i) => ({ name: `B${i + 1}`, entities: Array.from({ length: copies }, () => insert(`B${i}`, 0, 0)) })),
	];

	test('数え方: 参照 2 つずつの 3 段は、2·4 本と 2 + 4 個の配置', () => {
		const m = run(parseDxf(dxf({ blocks: chain(2, 2, [line(0, 0, 1, 0), line(0, 0, 0, 1)]), entities: [insert('B2', 0, 0)] })));
		// B2 が 1、B1 が 2、B0 が 4
		expect(countDxf(m)).toEqual({ items: 8, inserts: 7, depth: 3 });
	});

	test('配列は掛け算で数える。空のブロックでも、配置の数で断る', () => {
		const empty = { name: 'E', entities: [] };
		expect(codeOf(() => read({ blocks: [empty], entities: [insert('E', 0, 0, [70, 100], [71, 100]), line(0, 0, 1, 1)] }))).toBe('ok');
		expect(codeOf(() => read({ blocks: [empty], entities: [insert('E', 0, 0, [70, 100], [71, 101]), line(0, 0, 1, 1)] }))).toBe('inserts');
		expect(codeOf(() => read({ blocks: chain(7, 30, []), entities: [insert('B7', 0, 0)] }))).toBe('inserts');
		expect(codeOf(() => read({ entities: [insert('NONE', 0, 0, [70, 32767], [71, 32767])] }))).toBe('inserts');
	});

	test('線分の合計は 20 万まで', () => {
		const lines = Array.from({ length: 200 }, (_, i) => line(i, 0, i, 1));
		expect(codeOf(() => read({ blocks: [{ name: 'L', entities: lines }], entities: [insert('L', 0, 0, [70, 1000])] }))).toBe('ok');
		expect(codeOf(() => read({ blocks: [{ name: 'L', entities: lines }], entities: [insert('L', 0, 0, [70, 1000]), line(0, 0, 1, 1)] }))).toBe('items');
	});

	test('入れ子は 8 段まで。循環は断る', () => {
		expect(codeOf(() => read({ blocks: chain(7, 1, [line(0, 0, 1, 1)]), entities: [insert('B7', 0, 0)] }))).toBe('ok');
		expect(codeOf(() => read({ blocks: chain(8, 1, [line(0, 0, 1, 1)]), entities: [insert('B8', 0, 0)] }))).toBe('depth');
		// 深いところまで続く鎖と、浅いところで覚えたブロックを深いところから使う形
		expect(codeOf(() => read({ blocks: chain(20000, 1, []), entities: [insert('B20000', 0, 0)] }))).toBe('depth');
		expect(codeOf(() => read({ blocks: chain(8, 1, [line(0, 0, 1, 1)]), entities: [insert('B3', 0, 0), insert('B8', 0, 0)] }))).toBe('depth');
		expect(codeOf(() => read({ blocks: [{ name: 'P', entities: [insert('Q', 0, 0)] }, { name: 'Q', entities: [insert('P', 0, 0)] }], entities: [insert('P', 0, 0)] }))).toBe('depth');
	});

	test('要素は 5 万まで', () => {
		const many = (n: number) => dxf({ entities: Array.from({ length: n }, () => line(0, 0, 1, 1)) });
		expect(codeOf(() => read(many(50000)))).toBe('ok');
		expect(codeOf(() => read(many(50001)))).toBe('entities');
	});

	test('数でない座標・大きすぎる座標は断る', () => {
		for (const v of ['nan', '1e999', '', '-1e13', '0x']) {
			expect(codeOf(() => read({ entities: [entity('LINE', [10, v], [20, 0], [11, 1], [21, 1])] }))).toBe('coord');
		}
		// 配置したあとに大きくなりすぎる
		expect(codeOf(() => read({ blocks: [{ name: 'B', entities: [line(0, 0, 1e9, 0)] }], entities: [insert('B', 0, 0, [41, 1e9])] }))).toBe('coord');
	});

	test('原点から遠い図は、真ん中を引いて持つ', () => {
		const d = read({ entities: [line(4e9, 5e9, 4e9 + 1, 5e9 + 2)] });
		expect(Array.from(d.groups[0].lines)).toEqual([-0.5, -1, 0.5, 1]);
		expect(d.origin).toEqual([4e9 + 0.5, 5e9 + 1]);
	});

	test('書き方が違うもの・何も無いもの・途中で切れたもの', () => {
		expect(codeOf(() => read('hello\nworld\n'))).toBe('syntax');
		expect(codeOf(() => read(''))).toBe('syntax');
		expect(codeOf(() => read(dxf({ entities: [] })))).toBe('empty');
		expect(codeOf(() => read(dxf({ entities: [entity('HATCH')] })))).toBe('empty');
		const cut = dxf({ entities: [line(0, 0, 1, 1), line(0, 0, 2, 2)] }).split('\n').slice(0, -8).join('\n');
		const d = read(cut);
		expect(d.incomplete).toBe(true);
		expect(segments(d).length).toBeGreaterThan(0);
		// 改行の種類
		const src = dxf({ entities: [line(0, 0, 1, 1)] });
		for (const nl of ['\r\n', '\r']) expect(segments(read(src.replaceAll('\n', nl)))).toHaveLength(1);
	});

	test('時間の上限で DrawingTimeoutError', () => {
		const gen = parseDxf(dxf({ entities: Array.from({ length: 2000 }, () => line(0, 0, 1, 1)) }));
		gen.next(false);
		expect(() => gen.next(true)).toThrow(DrawingTimeoutError);
	});
});

describe('DXF の文字', () => {
	const sjis = (s: string) => {
		// 試験に要る字だけの Shift_JIS の表
		const table: Record<string, number[]> = { '表': [0x95, 0x5c], '面': [0x96, 0xca], '図': [0x90, 0x7d], 'ソ': [0x83, 0x5c] };
		return Uint8Array.from([...s].flatMap(c => table[c] ?? [c.charCodeAt(0)]));
	};

	test('文字コードの名前', () => {
		expect(dxfEncoding('ANSI_932')).toBe('shift_jis');
		expect(dxfEncoding('dos932')).toBe('shift_jis');
		expect(dxfEncoding('ANSI_1252')).toBe('windows-1252');
		expect(dxfEncoding('UTF-8')).toBe('utf-8');
		expect(dxfEncoding('ANSI_9999')).toBeNull();
	});

	test('Shift_JIS の「表」「ソ」（2 バイト目が \\）も読める', () => {
		const src = dxf({ header: [[9, '$ACADVER'], [1, 'AC1015'], [9, '$DWGCODEPAGE'], [3, 'ANSI_932']], entities: [entity('TEXT', [10, 0], [20, 0], [40, 3], [1, '表面図ソ']), entity('MTEXT', [10, 0], [20, 0], [40, 3], [1, '表\\P面'])] });
		const d = read(decodeDxf(sjis(src)));
		expect(d.groups.flatMap(g => g.texts.map(t => t.text))).toEqual(['表面図ソ', '表', '面']);
	});

	test('UTF-8 は、宣言が ANSI_932 でも UTF-8 として読む。1 字壊れていても崩れない', () => {
		const src = dxf({ header: [[9, '$ACADVER'], [1, 'AC1027'], [9, '$DWGCODEPAGE'], [3, 'ANSI_932']], entities: [entity('TEXT', [10, 0], [20, 0], [40, 3], [1, '断面図'])] });
		const data = new TextEncoder().encode(src);
		expect(decodeDxf(data)).toBe(src);
		const broken = Uint8Array.from([...data, 0xe3]);
		expect(decodeDxf(broken).slice(0, src.length)).toBe(src);
	});

	test('書式の記号', () => {
		expect(plainText('%%c20 %%p0.05 45%%d %%u下線%%u 100%%%')).toBe('⌀20 ±0.05 45° 下線 100%');
		expect(plainText('\\U+2205 \\M+1955C')).toBe('∅ 表');
		expect(mtextLines('{\\fMS Gothic|b0|i0;\\H2.5;A}\\PB\\~C\\\\D')).toEqual(['A', 'B C\\D']);
		expect(mtextLines('\\A1;10{\\H0.7x;\\S+0.1^ -0.2;}')).toEqual(['10 +0.1 -0.2']);
		expect(mtextLines('3\\S1/2;in')).toEqual(['3 1/2in']);
		expect(plainText('a\u0000b\tc')).toBe('a b c');
		expect(plainText('x'.repeat(5000)).length).toBe(1001);
	});

	test('折り返し', () => {
		expect(wrapText('aaaa bbbb cccc', 8)).toEqual(['aaaa bbbb'.slice(0, 9), 'cccc']);
		expect(wrapText('あいうえお', 3)).toEqual(['あい', 'うえ', 'お']);
		expect(wrapText('abc', 0)).toEqual(['abc']);
	});

	const only = (...pairs: Pair[]) => {
		const d = read({ entities: [entity(...(pairs.length > 0 ? ['TEXT', ...pairs] : ['TEXT']) as [string, ...Pair[]])] });
		const t = d.groups[0].texts[0];
		return { ...t, x: t.x + d.origin[0], y: t.y + d.origin[1] };
	};

	test('TEXT のそろえ方と回転', () => {
		const a = only([10, 1], [20, 2], [40, 3], [1, 'ab'], [50, 90]);
		near([a.x, a.y, ...a.ex, ...a.ey], [1, 2, 0, 3, -3, 0]);
		expect(a.align).toBe('left');
		// 右上（72 = 2、73 = 3）は 2 つ目の点を使う
		const b = only([10, 1], [20, 2], [40, 3], [1, 'ab'], [72, 2], [73, 3], [11, 50], [21, 60]);
		near([b.x, b.y], [50, 57]);
		expect(b.align).toBe('right');
		// 2 点の間に収める
		const c = only([10, 0], [20, 0], [40, 2], [1, 'ab'], [72, 5], [11, 6], [21, 8]);
		near([c.x, c.y, ...c.ex], [0, 0, 1.2, 1.6]);
		expect(c.fit).toBeCloseTo(5, 12);
	});

	test('MTEXT の基準点と行送り', () => {
		const d = read({ entities: [entity('MTEXT', [10, 0], [20, 100], [40, 3], [71, 5], [1, 'a\\Pb\\Pc'])] });
		const t = d.groups[0].texts;
		// 真ん中が (0, 100)、行送りは 5/3 · 3 = 5
		expect(t.map(v => v.y + d.origin[1])).toEqual([expect.closeTo(100 + 6.5 - 3, 9), expect.closeTo(100 + 1.5 - 3, 9), expect.closeTo(100 - 3.5 - 3, 9)]);
		expect(t.every(v => v.align === 'center')).toBe(true);
	});

	test('埋め込まれたオブジェクト（101 から後ろ）は読まない', () => {
		const d = read({ entities: [entity('MTEXT', [10, 0], [20, 0], [40, 3], [1, 'a'], [101, 'Embedded Object'], [1, 'zzz'], [40, 99])] });
		expect(d.groups[0].texts.map(t => t.text)).toEqual(['a']);
	});
});

describe('DXF の色', () => {
	test('色番号', () => {
		expect([1, 2, 3, 4, 5, 6].map(aciColor)).toEqual([0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff]);
		expect([10, 50, 90, 130, 170, 210].map(aciColor)).toEqual([0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff]);
		expect(aciColor(30)).toBe(0xff7f00);
		expect(aciColor(11)).toBe(0xffaaaa);
		expect(aciColor(7)).toBe(-1);
		expect(aciColor(255)).toBe(0xffffff);
		for (let i = 0; i <= 300; i++) expect(aciColor(i)).toBeLessThanOrEqual(0xffffff);
	});
});

/** 描く命令を記録するだけの canvas */
function recorder() {
	const calls: { name: string; args: number[] }[] = [];
	const target: Record<string, unknown> = {};
	const ctx = new Proxy(target, {
		get: (t, k: string) => {
			if (k in t) return t[k];
			if (k === 'measureText') return (s: string) => ({ width: s.length * 20 });
			return (...args: unknown[]) => {
				calls.push({ name: k, args: args.filter(v => typeof v === 'number') });
			};
		},
	}) as unknown as CanvasRenderingContext2D;
	return { ctx, calls };
}

describe('DXF を描く', () => {
	test('画面の外へ長く出る線は、範囲で切る', () => {
		const out: number[][] = [];
		const c = new LineClipper({ moveTo: (x, y) => void out.push([x, y]), lineTo: (x, y) => void out.push([x, y]) }, 100, 100);
		c.line(-1e9, 50, 1e9, 50);
		c.line(-1e9, -500, 1e9, -500);
		c.line(-300, -200, -200, -300);
		// 斜めに、どちらの端も外だが中は通らない
		c.line(-400, 100, 100, -400);
		expect(out).toHaveLength(2);
		near(out[0], [-100, 50], 5);
		near(out[1], [200, 50], 5);
	});

	test('大きく拡大しても、座標は有限で画面の近くだけ', () => {
		const d = read({ entities: [entity('CIRCLE', [10, 0], [20, 0], [40, 1000]), line(-1000, 0, 1000, 0), entity('TEXT', [10, 0], [20, 0], [40, 5], [1, 'abc'])] });
		for (const scale of [0.1, 1, 1e3, 1e6, 1e8]) {
			const { ctx, calls } = recorder();
			// 円の右端が画面の真ん中に来る
			run(paintDxf(ctx, { scale, ox: 200 - 1000 * scale, oy: 150, width: 400, height: 300 }, d, [true], () => '#000'));
			const pts = calls.filter(c => c.name === 'lineTo' || c.name === 'moveTo');
			expect(pts.length).toBeGreaterThan(1);
			expect(pts.length).toBeLessThan(1000);
			for (const p of pts) {
				expect(p.args[0]).toBeGreaterThanOrEqual(-100.001);
				expect(p.args[0]).toBeLessThanOrEqual(500.5);
			}
			// 円は右端を通る
			expect(Math.min(...pts.map(p => Math.hypot(p.args[0] - 200, p.args[1] - 150)))).toBeLessThan(200);
		}
	});
});

/** 決まった並びの乱数 */
function rng(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function mutate(src: Uint8Array, r: () => number): Uint8Array {
	const out = [...src];
	const n = 1 + Math.floor(r() * 3);
	for (let i = 0; i < n; i++) {
		const at = Math.floor(r() * out.length);
		const kind = r();
		if (kind < 0.2) out[at] = Math.floor(r() * 256);
		else if (kind < 0.7) out[at] = '0123456789-.eE\n *%XYD()$'.charCodeAt(Math.floor(r() * 24));
		else if (kind < 0.8) out.splice(at, Math.floor(r() * 40));
		else if (kind < 0.9) out.splice(at, 0, ...out.slice(at, at + Math.floor(r() * 200)));
		else out.length = Math.max(1, at);
	}
	return Uint8Array.from(out);
}

describe('乱れた DXF', () => {
	test('1,000 個で、決めた誤りのほかは出ず、描いても座標は有限', { timeout: 60000 }, () => {
		const src = new TextEncoder().encode(dxf({
			header: [[9, '$ACADVER'], [1, 'AC1015'], [9, '$INSUNITS'], [70, 4]],
			layers: [entity('LAYER', [2, 'A'], [70, 0], [62, 3])],
			blocks: [{ name: 'U', base: [1, 1], entities: [line(1, 1, 2, 1), entity('CIRCLE', [10, 0], [20, 0], [40, 1])] }, { name: 'V', entities: [insert('U', 1, 1, [70, 3], [71, 3], [44, 2], [45, 2])] }],
			entities: [
				line(0, 0, 10, 10), insert('V', 5, 5, [41, 2], [42, -1], [50, 30]),
				entity('LWPOLYLINE', [70, 1], [10, 0], [20, 0], [42, 0.5], [10, 20], [20, 0], [42, 1], [10, 20], [20, 10]),
				entity('ELLIPSE', [10, 1], [20, 2], [11, 3], [21, 4], [40, 0.6], [41, 0], [42, 3]),
				entity('SPLINE', [71, 2], [40, 0], [40, 0], [40, 0], [40, 1], [40, 1], [40, 1], [10, 1], [20, 0], [10, 1], [20, 1], [10, 0], [20, 1]),
				entity('MTEXT', [10, 0], [20, 0], [40, 3], [41, 20], [1, '{\\H2;ab \\S1/2;}\\Pcd']), entity('TEXT', [10, 0], [20, 0], [40, 3], [72, 5], [11, 9], [21, 9], [1, '%%c5']),
				entity('SOLID', [10, 0], [20, 0], [11, 2], [21, 0], [12, 0], [22, 1]),
			],
		}));
		const r = rng(20261225);
		const seen = new Map<string, number>();
		const t0 = performance.now();
		for (let i = 0; i < 1000; i++) {
			let result = 'ok';
			try {
				const d = read(decodeDxf(mutate(src, r)));
				const { ctx, calls } = recorder();
				const visible = d.layers.map(() => true);
				run(paintDxf(ctx, fitTransform(visibleBounds(d, visible)!, 400, 300), d, visible, () => '#000'));
				expect(calls.every(c => c.args.every(Number.isFinite))).toBe(true);
			} catch (err) {
				if (!(err instanceof DxfError)) throw err;
				result = err.code;
			}
			seen.set(result, (seen.get(result) ?? 0) + 1);
		}
		expect(performance.now() - t0).toBeLessThan(30000);
		// 読めるものと断るものが、どちらも十分にある
		expect(seen.get('ok') ?? 0).toBeGreaterThan(100);
		expect(1000 - (seen.get('ok') ?? 0)).toBeGreaterThan(100);
	});
});

test('変換の掛け算', () => {
	// 先に 2 倍、次に 90° 回して (1, 0) 動かす: (1, 0) → (2, 0) → (0, 2) → (1, 2)
	const m = multiply([0, 1, -1, 0, 1, 0], [2, 0, 0, 2, 0, 0]);
	near([m[0] + m[4], m[1] + m[5]], [1, 2]);
});
