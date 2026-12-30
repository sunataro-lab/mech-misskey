/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE: STL の読み取りと、形の確かめ・面の選択・動いてしまう向き・直線での中と外（Mech-Misskey で追加）

import { describe, expect, test } from 'vitest';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { Soup, box, cavityCube, hollowSphere, tilt, toBinaryStl, trianglesWhere } from './mech-cae3-shapes.js';
import type { P3 } from './mech-cae3-shapes.js';
import { StlFormatError, StlTooLargeError } from '@/utility/stl.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { StlTooManyTrianglesError, readStlTriangles, sha256Hex } from '@/utility/cae3/read-stl.js';
import { buildNeighbors, buildShape, concaveEdges, faceArea, selectFace, shapeProblem } from '@/utility/cae3/shape.js';
import type { Cae3Unit } from '@/utility/cae3/shape.js';
import { freeMotions } from '@/utility/cae3/surface.js';
import { castLines } from '@/utility/cae3/lines.js';
import { buildGrid, chooseCellSize, countCells, estimateMemory } from '@/utility/cae3/grid.js';
import { lame } from '@/utility/cae3/element.js';

const shapeOf = (s: Soup, unit: Cae3Unit = 'mm') => buildShape(Float32Array.from(s.out), unit);
const ascii = (tris: number[], name = 'x') => `solid ${name}\n${Array.from({ length: tris.length / 9 }, (_, t) => `facet normal 0 0 0\n outer loop\n${[0, 1, 2].map(i => `  vertex ${tris.slice(9 * t + 3 * i, 9 * t + 3 * i + 3).join(' ')}\n`).join('')} endloop\nendfacet\n`).join('')}endsolid ${name}\n`;
const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe('STL の読み取り', () => {
	const soup = hollowSphere(1, 2, 4).map(tilt().to);

	test('バイナリも ASCII も、STLLoader と同じ頂点を同じ順で返す', () => {
		for (const buf of [toBinaryStl(soup.out), bytes(ascii(soup.out))]) {
			const theirs = new STLLoader().parse(buf).getAttribute('position').array;
			expect(Array.from(readStlTriangles(buf))).toEqual(Array.from(theirs));
		}
	});

	test('壊れたファイルは断る', () => {
		const cut = toBinaryStl(box(1, 1, 1).out).slice(0, 200);
		expect(() => readStlTriangles(cut)).toThrow(StlFormatError);
		const nan = toBinaryStl(box(1, 1, 1).out);
		new DataView(nan).setFloat32(84 + 12, NaN, true);
		expect(() => readStlTriangles(nan)).toThrow(StlFormatError);
		expect(() => readStlTriangles(bytes(ascii(box(1, 1, 1).out).replace(/ {2}vertex.*\n/, '')))).toThrow(StlFormatError);
		expect(() => readStlTriangles(bytes(ascii(box(1, 1, 1).out).replace('vertex 0', 'vertex abc')))).toThrow(StlFormatError);
	});

	test('三角形の数と大きさの上限のちょうど前後', () => {
		const n = CAE3_LIMITS.triangles;
		const make = (count: number) => {
			const buf = new ArrayBuffer(84 + 50 * count);
			new DataView(buf).setUint32(80, count, true);
			return buf;
		};
		expect(readStlTriangles(make(n))).toHaveLength(9 * n);
		expect(() => readStlTriangles(make(n + 1))).toThrow(StlTooManyTrianglesError);
		expect(() => readStlTriangles(new ArrayBuffer(CAE3_LIMITS.stlBytes + 1))).toThrow(StlTooLargeError);
	});

	test('SHA-256', async () => {
		expect(await sha256Hex(bytes('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
	});
});

describe('形の確かめ', () => {
	test('頂点をまとめ、体積・大きさを単位で換算する', () => {
		for (const [unit, k] of [['mm', 1], ['cm', 10], ['m', 1000], ['inch', 25.4]] as const) {
			const s = shapeOf(box(1, 2, 3), unit);
			expect(s.vertices).toHaveLength(24);
			expect(s.volume).toBeCloseTo(6 * k ** 3, 3);
			expect(s.hi.map((v, d) => v - s.lo[d])).toEqual([k, 2 * k, 3 * k]);
			expect(shapeProblem(s)).toBeNull();
		}
	});

	test('つぶれた三角形を除いても、番号はもとのファイルの順', () => {
		const s = new Soup();
		s.tri([0, 0, 0], [0, 0, 0], [1, 0, 0]);
		s.out.push(...box(1, 1, 1).out);
		const shape = shapeOf(s);
		expect(shape.tri).toHaveLength(36);
		expect(shape.fromOrigin[0]).toBe(-1);
		expect(Array.from(shape.origin)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
		expect(shapeProblem(shape)).toBeNull();
		// 番号 3 は +x の面（box の番号 2 に、除いた 1 つを足したもの）
		const face = selectFace(shape, buildNeighbors(shape), { tri: 3, angle: 10 });
		expect(Array.from(face, t => shape.origin[t])).toEqual([3, 4]);
		expect(selectFace(shape, buildNeighbors(shape), { tri: 0, angle: 10 })).toHaveLength(0);
		expect(selectFace(shape, buildNeighbors(shape), { tri: 13, angle: 10 })).toHaveLength(0);
	});

	test('辺の途中の頂点をつなぐ、面積 0 の三角形があっても閉じているとみなし、面の選択は通り抜ける', () => {
		const s = box(2, 1, 1);
		// 上の面を、手前の辺の中点 m で分けたものに置き換え、手前の面との間を面積 0 の三角形で埋める
		s.out.length = 9 * 10;
		const m: P3 = [1, 0, 1];
		s.tri([0, 0, 1], m, [0, 1, 1]);
		s.tri(m, [2, 0, 1], [2, 1, 1]);
		s.tri(m, [2, 1, 1], [0, 1, 1]);
		s.tri([0, 0, 1], [2, 0, 1], m);
		const shape = shapeOf(s);
		expect(shapeProblem(shape)).toBeNull();
		expect(shape.area[13]).toBe(0);
		const top = selectFace(shape, buildNeighbors(shape), { tri: 10, angle: 5 });
		expect(faceArea(shape, top).area).toBeCloseTo(2, 9);
	});

	test('開いた形は、開いた辺の場所を返す', () => {
		const s = box(1, 1, 1);
		s.out.length -= 9;
		const p = shapeProblem(shapeOf(s));
		expect(p?.code).toBe('open');
		expect(p?.count).toBe(3);
		// 除いた三角形は (0,0,1) (1,1,1) (0,1,1)
		expect(p?.at).toEqual(expect.arrayContaining([[0.5, 0.5, 1], [0.5, 1, 1], [0, 0.5, 1]]));
	});

	test('単精度の最後の桁のずれは、閉じているとみなす', () => {
		const out = Float32Array.from(box(1, 1, 1, [1000, 1000, 1000]).out);
		out[0] += 6.1e-5;
		expect(out[0]).not.toBe(1000);
		expect(shapeProblem(buildShape(out, 'mm'))).toBeNull();
		out[0] = 1000.01;
		expect(shapeProblem(buildShape(out, 'mm'))?.code).toBe('open');
	});

	test('裏返った面・全部が裏返った形', () => {
		const one = box(1, 1, 1);
		for (let k = 0; k < 3; k++) [one.out[k], one.out[3 + k]] = [one.out[3 + k], one.out[k]];
		const p = shapeProblem(shapeOf(one));
		expect(p?.code).toBe('flipped');
		expect(p?.triangles).toContain(0);
		expect(shapeProblem(shapeOf(box(-1, 1, 1)))?.code).toBe('flipped');
	});

	test('自分と交わる形・離れた 2 つの部品・体積の無い形・大きさの範囲', () => {
		// 三角すいの頂点を、底を突き抜けて引いた形。1 つにつながっていて、閉じている
		const s = new Soup();
		const [a, b, c, d]: P3[] = [[0, 0, 0], [4, 0, 0], [0, 4, 0], [1, 1, 3]];
		const [e, f, g]: P3[] = [[0.8, 0.8, 1], [1.2, 0.8, 1], [1, 1.2, 1]];
		const tip: P3 = [1, 1, -2];
		s.tri(a, c, b);
		s.tri(a, b, d); s.tri(b, c, d); s.tri(c, a, d);
		expect(shapeProblem(shapeOf(s))).toBeNull();
		s.out.length = 0;
		s.tri(a, c, b);
		s.tri(a, b, f); s.tri(a, f, e); s.tri(b, c, g); s.tri(b, g, f); s.tri(c, a, e); s.tri(c, e, g);
		s.tri(e, f, tip); s.tri(f, g, tip); s.tri(g, e, tip);
		expect(shapeProblem(shapeOf(s))?.code).toBe('intersect');
		expect(shapeProblem(shapeOf(s), true)).toBeNull();

		const two = box(1, 1, 1);
		two.out.push(...box(1, 1, 1, [3, 0, 0]).out);
		expect(shapeProblem(shapeOf(two))).toMatchObject({ code: 'bodies', count: 2, triangles: [0, 12] });
		// 中の空洞（内向きの面）は、部品に数えない
		const hollow = box(3, 3, 3);
		const inner = box(1, 1, 1, [1, 1, 1]).out;
		for (let t = 0; t < 12; t++) hollow.tri(inner.slice(9 * t, 9 * t + 3) as P3, inner.slice(9 * t + 6, 9 * t + 9) as P3, inner.slice(9 * t + 3, 9 * t + 6) as P3);
		expect(shapeProblem(shapeOf(hollow))).toBeNull();
		expect(shapeOf(hollow).volume).toBeCloseTo(26, 9);

		const flat = new Soup();
		flat.tri([0, 0, 0], [1, 0, 0], [0, 1, 0]);
		flat.tri([0, 0, 0], [0, 1, 0], [1, 0, 0]);
		expect(shapeProblem(shapeOf(flat))?.code).toBe('empty');
		expect(shapeProblem(buildShape(new Float32Array(9), 'mm'))?.code).toBe('empty');
		expect(shapeProblem(shapeOf(box(1.1e6, 1, 1)))?.code).toBe('size');
		expect(shapeProblem(shapeOf(box(1, 1, 1), 'mm'))).toBeNull();
		expect(shapeProblem(shapeOf(box(5e-4, 5e-4, 5e-4)))?.code).toBe('size');
	});
});

describe('面の選択', () => {
	test('角度より大きく曲がる所で止まる', () => {
		const b = shapeOf(box(1, 2, 3));
		const nb = buildNeighbors(b);
		expect(Array.from(selectFace(b, nb, { tri: 11, angle: 80 }))).toEqual([10, 11]);
		// 1/8 の球の内面。隣との角度はおよそ 90° / 12 = 7.5°
		const n = 12;
		const s = shapeOf(hollowSphere(1, 2, n));
		const ns = buildNeighbors(s);
		expect(selectFace(s, ns, { tri: 5, angle: 20 })).toHaveLength(n * n);
		expect(selectFace(s, ns, { tri: 5, angle: 0.5 }).length).toBeLessThan(n);
	});

	test('谷の稜線だけを拾う', () => {
		const b = shapeOf(box(1, 1, 1));
		expect(concaveEdges(b, buildNeighbors(b), 30)).toHaveLength(0);
		// 空洞の角は谷（12 本）。外側の角は山
		const s = box(3, 3, 3);
		const inner = box(1, 1, 1, [1, 1, 1]).out;
		for (let t = 0; t < 12; t++) s.tri(inner.slice(9 * t, 9 * t + 3) as P3, inner.slice(9 * t + 6, 9 * t + 9) as P3, inner.slice(9 * t + 3, 9 * t + 6) as P3);
		const h = shapeOf(s);
		expect(concaveEdges(h, buildNeighbors(h), 30)).toHaveLength(12 * 6);
	});
});

describe('動いてしまう向き', () => {
	const r = tilt();
	const s = shapeOf(box(10, 20, 30).map(r.to));
	const nb = buildNeighbors(s);
	const face = (tri: number) => selectFace(s, nb, { tri, angle: 10 });

	test('完全固定なら無い。1 つの平面を垂直だけなら、面の中の移動 2 つと回転 1 つ', () => {
		expect(freeMotions(s, [{ tris: face(0), fix: 'all' }])).toEqual([]);
		const free = freeMotions(s, [{ tris: face(0), fix: 'normal' }]);
		const normal = r.to([1, 0, 0]);
		const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
		expect(free).toHaveLength(3);
		const moves = free.filter(m => Math.hypot(...m.rotation) === 0);
		expect(moves).toHaveLength(2);
		for (const m of moves) {
			// 頂点は単精度に丸めてある
			expect(Math.abs(dot(m.translation, normal))).toBeLessThan(1e-6);
			expect(Math.hypot(...m.translation)).toBeCloseTo(1, 9);
		}
		const turn = free.find(m => Math.hypot(...m.rotation) > 0)!;
		expect(Math.abs(dot(turn.rotation, normal))).toBeCloseTo(1, 9);
	});

	test('3 つの面を垂直だけで止めれば無い。2 つなら、残りの軸の移動だけ', () => {
		expect(freeMotions(s, [0, 4, 8].map(t => ({ tris: face(t), fix: 'normal' as const })))).toEqual([]);
		const free = freeMotions(s, [0, 4].map(t => ({ tris: face(t), fix: 'normal' as const })));
		expect(free).toHaveLength(1);
		expect(free[0].rotation).toEqual([0, 0, 0]);
		const z = r.to([0, 0, 1]);
		expect(Math.abs(free[0].translation[0] * z[0] + free[0].translation[1] * z[1] + free[0].translation[2] * z[2])).toBeCloseTo(1, 9);
	});

	test('曲がった面と 3 つの対称面を、垂直だけで止めれば無い', () => {
		const n = 8;
		const ball = shapeOf(hollowSphere(10, 20, n));
		const outer = Int32Array.from({ length: n * n }, (_, i) => n * n + i);
		const planes = [0, 1, 2].map(d => Int32Array.from(trianglesWhere(hollowSphere(10, 20, n).out, c => Math.abs(c[d]) < 1e-9)));
		expect(freeMotions(ball, [{ tris: outer, fix: 'normal' }, ...planes.map(tris => ({ tris, fix: 'normal' as const }))])).toEqual([]);
	});
});

describe('格子への埋め込み', () => {
	test('直線が辺・頂点・面の真上を通っても、当たる数は偶数で、長さが合う', () => {
		const s = shapeOf(box(4, 4, 4));
		const at = Float64Array.from([0, 1, 2, 4]);
		for (const dir of [0, 1, 2]) {
			const set = castLines(s, dir, at, at);
			expect([set.reversed, set.doubled]).toEqual([0, 0]);
			// 真ん中を通る直線（面を分ける対角線の真上も含む）
			for (const l of [5, 6, 9, 10]) {
				expect(set.start[l + 1] - set.start[l]).toBe(1);
				expect([set.from[set.start[l]], set.to[set.start[l]]]).toEqual([0, 4]);
			}
		}
	});

	test('升の数は頼んだ数を超えず、体積は形の体積に合う', () => {
		for (const soup of [box(100, 10, 10).map(tilt().to), hollowSphere(10, 20, 16), cavityCube(10, 30, 16)]) {
			const s = shapeOf(soup);
			expect(shapeProblem(s)).toBeNull();
			for (const cells of [200, 700]) {
				const h = chooseCellSize(s, cells);
				const c = countCells(s, h);
				expect(c.total).toBeLessThanOrEqual(cells);
				expect(c.total).toBeGreaterThan(0.6 * cells);
				const g = buildGrid(s, h, lame(1, 0.3), cells);
				expect(g.cells).toBeLessThanOrEqual(c.total);
				expect(g.volume / s.volume).toBeCloseTo(1, 3);
			}
		}
	});

	test('軸に沿った直方体は、全部が形の中の升になる', () => {
		const s = shapeOf(box(100, 10, 10));
		const g = buildGrid(s, chooseCellSize(s, 300), lame(1, 0.3), 300);
		expect(g.cut).toBe(0);
		expect(g.thin).toBeNull();
		expect(g.gap).toBeNull();
	});

	test('要素より薄い所と、狭いすき間を知らせる', () => {
		const thin = shapeOf(box(50, 50, 1).map(tilt().to));
		const h = chooseCellSize(thin, 300);
		const g = buildGrid(thin, h, lame(1, 0.3), 300);
		expect(g.thin?.ratio).toBeCloseTo(1 / Math.min(...g.h), 2);
		// 幅 1 の溝が入ったコの字（厚みは 10 ずつ）
		const u = new Soup();
		const outline: [number, number][] = [[0, 0], [40, 0], [40, 10], [10, 10], [10, 11], [40, 11], [40, 21], [0, 21]];
		const rects = [[0, 0, 10, 10], [10, 0, 40, 10], [0, 10, 10, 11], [0, 11, 10, 21], [10, 11, 40, 21]];
		const xs = [0, 10, 40]; const ys = [0, 10, 11, 21];
		for (const [x0, y0, x1, y1] of rects) {
			u.quad([x0, y0, 20], [x1, y0, 20], [x1, y1, 20], [x0, y1, 20]);
			u.quad([x0, y0, 0], [x0, y1, 0], [x1, y1, 0], [x1, y0, 0]);
		}
		for (let i = 0; i < outline.length; i++) {
			const [p, q] = [outline[i], outline[(i + 1) % outline.length]];
			const d = p[0] === q[0] ? 1 : 0;
			const stops = (d === 1 ? ys : xs).filter(v => v > Math.min(p[d], q[d]) && v < Math.max(p[d], q[d])).sort((a, b) => (p[d] < q[d] ? a - b : b - a));
			const line = [p, ...stops.map(v => (d === 1 ? [p[0], v] : [v, p[1]]) as [number, number]), q];
			for (let k = 0; k + 1 < line.length; k++) u.quad([...line[k], 0], [...line[k + 1], 0], [...line[k + 1], 20], [...line[k], 20]);
		}
		const slot = shapeOf(u);
		expect(shapeProblem(slot)).toBeNull();
		const gs = buildGrid(slot, 5, lame(1, 0.3), 1000);
		expect(gs.gap?.ratio).toBeCloseTo(1 / Math.min(...gs.h), 6);
		expect(gs.thin).toBeNull();
	});

	test('細長すぎる形と、升の数・メモリの見積もり', () => {
		const long = shapeOf(box(1000, 1, 1).map(tilt().to));
		expect(countCells(long, 0.5).total).toBe(Infinity);
		expect(() => buildGrid(long, 0.5, lame(1, 0.3), 1e6)).toThrow('tooSlender');
		const s = shapeOf(box(10, 10, 10));
		expect(() => buildGrid(s, 1, lame(1, 0.3), 999)).toThrow('tooMany');
		expect(buildGrid(s, 1, lame(1, 0.3), 1000).cells).toBe(1000);
		// 面にかかる 3,000 要素の剛性は、対称の半分・単精度でおよそ 40 MB
		expect((estimateMemory(3000, 3000, 0, 0, 0) - estimateMemory(3000, 0, 3000, 0, 0) + 3000 * 3321 * 8) / 1e6).toBeCloseTo(39.9, 0);
		// 要素の上限までは、全部が面にかかっても収まる
		expect(estimateMemory(CAE3_LIMITS.cellsMax, CAE3_LIMITS.cellsMax, 100, 1e5, 4e6)).toBeLessThan(CAE3_LIMITS.memory);
	});
});
