/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3 次元 CAE の画面の部品: 面の一覧・矢印・色の範囲・失敗の文・押して選ぶ操作（Mech-Misskey で追加）

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as THREE from 'three';
import { CAD_MESHES, cadSoup } from './mech-cae3-cad.js';
import { Soup, box, circleAngles, lever, plateWithHole, prism, toBinaryStl, trianglesWhere, turned, twoPinBeam } from './mech-cae3-shapes.js';
import { CAE_GRADIENT, caeColor } from '@/utility/cae-color.js';
import { faceInfo, featureEdges, listFaces, loadArrows, roundFaceAngle, sectionMax, surfaceValues, valueRange } from '@/utility/cae3/faces.js';
import type { Cae3Section, Cae3Surface } from '@/utility/cae3/view.js';
import { buildNeighbors, buildShape, selectFace } from '@/utility/cae3/shape.js';
import type { Vec3 } from '@/utility/cae3/shape.js';
import { vFieldName } from '@/utility/cae3/field-name.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { StlTooManyTrianglesError, readStlTriangles } from '@/utility/cae3/read-stl.js';
import { CAE3_ERROR_CODES, CAE3_SHAPE_CODES, CAE3_STOP_CODES, cae3ErrorText, cae3StopText, directionText, faceText, modelErrorText, pointText, readNumber, shapeProblemText, stlErrorText } from '@/utility/cae3/text.js';
import { createCae3Viewer } from '@/utility/cae3/viewer.js';
import type { Cae3Colors, Cae3ResultScene } from '@/utility/cae3/viewer.js';
import { CAE_MATERIALS } from '@/utility/cae-model.js';
import { coarseCells, runCae3 } from '@/utility/cae3/run.js';
import { StlFormatError, StlTooLargeError } from '@/utility/stl.js';
import { i18n } from '@/i18n.js';

const renderer = vi.hoisted(() => ({ renders: 0, disposed: 0, lost: 0, scene: null as unknown, camera: null as unknown }));
vi.mock('three', async importOriginal => ({
	...await importOriginal<object>(),
	// 試験の環境に WebGL は無いので、描く所だけを数に替える
	WebGLRenderer: class {
		public localClippingEnabled = false;
		setPixelRatio() { /* 何もしない */ }
		setSize() { /* 何もしない */ }
		render(scene: unknown, camera: unknown) { Object.assign(renderer, { renders: renderer.renders + 1, scene, camera }); }
		dispose() { renderer.disposed++; }
		forceContextLoss() { renderer.lost++; }
	},
}));

const shapeOf = (tris: number[]) => {
	const s = buildShape(tris, 'mm');
	return { s, n: buildNeighbors(s) };
};

describe('面の一覧', () => {
	test('直方体は 6 面。大きい順に、向きと面積と中心が出る', () => {
		const { s, n } = shapeOf(box(40, 20, 10).out);
		const { total, faces } = listFaces(s, n, 10);
		expect(total).toBe(6);
		expect(faces.map(f => f.info.area)).toEqual([800, 800, 400, 400, 200, 200]);
		expect(new Set(faces.map(f => directionText(f.info.normal!)))).toEqual(new Set(['+X', '−X', '+Y', '−Y', '+Z', '−Z']));
		const top = faces.find(f => directionText(f.info.normal!) === '+Z')!;
		expect(pointText(top.info.center)).toBe('(20, 10, 10)');
		// 一覧の三角形から選び直しても、同じ面になる
		for (const f of faces) expect([...selectFace(s, n, { tri: f.tri, angle: 10 })]).toEqual([...f.info.tris]);
	});

	test('穴の面は、角度を広げると 1 つの曲面になる。数は上限で切り、全部の数を返す', () => {
		const { s, n } = shapeOf(plateWithHole(5, 20, 20, 4, 16).out);
		const narrow = listFaces(s, n, 1);
		const wide = listFaces(s, n, 10);
		expect(narrow.total).toBeGreaterThan(wide.total);
		// 表・裏・対称面 2 つ・外の 2 辺・穴
		expect(wide.total).toBe(7);
		expect(wide.faces.filter(f => f.info.normal == null)).toHaveLength(1);
		const cut = listFaces(s, n, 1, 3);
		expect([cut.faces.length, cut.total]).toEqual([3, narrow.total]);
	});

	test('稜線は、直方体の 12 本だけ（面の対角線は入らない）', () => {
		const { s, n } = shapeOf(box(3, 2, 1).out);
		expect(featureEdges(s, n)).toHaveLength(12 * 6);
	});

	test('場所は、丸めの誤差を 0 と書く', () => {
		expect(pointText([1e-15, -3e-9, 40])).toBe('(0, 0, 40)');
		expect(pointText([1e-15, 0, 0])).toBe('(1.00e-15, 0, 0)');
		const { s, n } = shapeOf(box(40, 20, 10, [-20, -10, -5]).out);
		for (const f of listFaces(s, n, 10).faces) expect(f.info.center.filter(x => x === 0)).toHaveLength(2);
	});

	test('形に無い面は、無いと書く', () => {
		const { s } = shapeOf(box(1, 1, 1).out);
		const none = faceInfo(s, new Int32Array(0));
		expect(faceText(none)).toBe(i18n.ts._mech._cae3.faceMissing);
	});
});

describe('丸い面の一部だけを選んだか', () => {
	/** STL に書いて読んだ形で、条件に合う三角形（step 個おき）ごとに、選んだ数・出す角度・その角度で選べる数 */
	const hints = (soup: { out: number[] }, where: (c: [number, number, number]) => boolean, angle = 10, step = 1) => {
		const { s, n } = shapeOf([...readStlTriangles(toBinaryStl(soup.out))]);
		return trianglesWhere(soup.out, where).filter((_, i) => i % step === 0).map(tri => {
			const tris = selectFace(s, n, { tri, angle });
			const a = roundFaceAngle(s, n, { tri, angle }, tris);
			return [tris.length, a, typeof a !== 'number' ? null : selectFace(s, n, { tri, angle: a }).length];
		});
	};
	const inHole = (r: number, t: number) => (c: [number, number, number]) => Math.hypot(c[0], c[1]) < r + 0.01 && c[2] > 0.01 && c[2] < t - 0.01;

	test('24・12 分割の穴と、間隔のそろわない穴は、全体を選べる角度を出す', () => {
		const h24 = hints(lever(circleAngles(24)), inHole(5, 5));
		expect(h24).toHaveLength(48);
		for (const x of h24) expect(x).toEqual([2, 16, 48]);
		for (const x of hints(lever(circleAngles(12)), inHole(5, 5))) expect(x).toEqual([2, 31, 24]);
		// 間隔の違う 24 分割は、1 枚だけのことも、数枚つながることもある
		for (const [, a, count] of hints(lever(circleAngles(24, true)), inHole(5, 5))) {
			expect(a).toBeGreaterThan(10);
			expect(count).toBe(48);
		}
		for (const x of hints(twoPinBeam(circleAngles(24)), inHole(3, 5))) expect(x).toEqual([2, 16, 48]);
	});

	test('軸の側面でも出す。もう全体が選べていれば出さない', () => {
		const shaft = turned([[5, 0], [5, 40]], circleAngles(24));
		const side = (c: [number, number, number]) => c[2] > 0.1 && c[2] < 39.9;
		for (const x of hints(shaft, side)) expect(x).toEqual([2, 16, 48]);
		for (const x of hints(shaft, side, 16)) expect(x).toEqual([48, null, null]);
		for (const x of hints(turned([[5, 0], [5, 40]], circleAngles(48)), side)) expect(x).toEqual([96, null, null]);
	});

	const RAD = Math.PI / 180;
	const side = (lo: number, hi: number) => (c: [number, number, number]) => c[2] > lo && c[2] < hi;
	const A = circleAngles(24);
	/** 半径 5 の軸（z が 0〜40）の先 */
	const shaft = (tip: [number, number][], angles = A) => turned([[5, 0], [5, 40], ...tip], angles);

	test('面取りやテーパーのある軸・円すい・球は、その面だけを選ぶ角度を出す', () => {
		for (const [deg, length] of [[30, 2], [20, 10], [20, 30], [45, 1]]) {
			for (const x of hints(shaft([[5 - Math.tan(deg * RAD) * Math.min(length, 12), 40 + Math.min(length, 12)]]), side(0.1, 39.9), 10, 5)) expect(x).toEqual([2, 16, 48]);
		}
		for (const x of hints(turned([[8, 0], [3, 20]], A), side(0.1, 19.9))) expect(x).toEqual([2, 15, 48]);
		const ball = turned(Array.from({ length: 13 }, (_, i): [number, number] => [i % 12 === 0 ? 0 : 10 * Math.sin(i * 15 * RAD), -10 * Math.cos(i * 15 * RAD)]), A);
		for (const [, a, count] of hints(ball, () => true, 10, 5)) expect([a, count]).toEqual([16, ball.out.length / 9]);
	});

	test('端や隅の丸みのある軸: 軸だけを選べる角度があればそれを出し、無ければ一部らしいことだけを知らせる', () => {
		const edge = (n: number) => Array.from({ length: n + 1 }, (_, i): [number, number] => [4 + Math.cos(i * 90 / n * RAD), 40 + Math.sin(i * 90 / n * RAD)]).slice(1);
		const shoulder = (n: number): [number, number][] => [...Array.from({ length: n + 1 }, (_, i): [number, number] => [7 - 2 * Math.cos(i * 90 / n * RAD), 40 + 2 * Math.sin(i * 90 / n * RAD)]).slice(1), [12, 42], [12, 50]];
		// 丸みの 1 段めまでの折れ角は 22.5° で、軸の 15° より大きい
		for (const tip of [edge(2), shoulder(2)]) for (const x of hints(shaft(tip), side(0.1, 39.9), 10, 5)) expect(x).toEqual([2, 16, 48]);
		// 1 段めまでの折れ角は 7.5° で、軸だけを選べる角度が無い
		for (const tip of [edge(6), shoulder(6)]) for (const [, a] of hints(shaft(tip), side(0.1, 39.9), 10, 5)) expect(a).toBe('part');
	});

	test('丸みの 1 段だけでは、全体とは書かない', () => {
		const edge = Array.from({ length: 5 }, (_, i): [number, number] => [15 + 5 * Math.cos(i * 22.5 * RAD), 40 + 5 * Math.sin(i * 22.5 * RAD)]);
		const soup = turned([[20, 0], ...edge], circleAngles(30));
		const list = hints(soup, c => c[2] > 40.1 && c[2] < 44.9 && Math.hypot(c[0], c[1]) > 15, 10, 7);
		expect(list).toHaveLength(Math.ceil(4 * 60 / 7));
		// 上の段は、隣との角度が小さいので、もう 1 周が選べている
		for (const [count, a] of list) expect(a).toBe(Number(count) < 60 ? 'part' : null);
		expect(list.filter(([, a]) => a === 'part').length).toBeGreaterThan(0);
	});

	test('長円の柱は、丸い所だけ一部らしいと知らせる。平らな所には出さない', () => {
		for (const L of [2, 6, 20]) {
			const outline = [90, 270].flatMap((q, k) => Array.from({ length: 13 }, (_, i): [number, number] => [(k === 0 ? -1 : 1) * L / 2 + 5 * Math.cos((q + 15 * i) * RAD), 5 * Math.sin((q + 15 * i) * RAD)]));
			for (const [, a] of hints(prism(outline, 5), c => side(0.1, 4.9)(c) && Math.abs(c[0]) > L / 2 + 0.01)) expect(a).toBe('part');
			for (const [, a] of hints(prism(outline, 5), c => side(0.1, 4.9)(c) && Math.abs(c[0]) < L / 2 - 0.01)) expect(a).toBeNull();
		}
	});

	test('平らな面・六角と八角の柱・角に丸みのある板の平らな面・波板・翼には出さない', () => {
		const everywhere = () => true;
		const polygon = (n: number): [number, number][] => circleAngles(n).map(a => [10 * Math.cos(a), 10 * Math.sin(a)]);
		for (const soup of [box(40, 20, 10), prism(polygon(6), 5), prism(polygon(8), 5)]) for (const [, a] of hints(soup, everywhere)) expect(a).toBeNull();
		// 角に半径 2 の丸み（18° ずつ）がある板。丸みは 5 枚で、側面につながる
		const outline = [[18, 8], [-18, 8], [-18, -8], [18, -8]].flatMap(([x, y], q) => Array.from({ length: 6 }, (_, i): [number, number] => {
			const a = (q * 90 + 18 * i) * RAD;
			return [x + 2 * Math.cos(a), y + 2 * Math.sin(a)];
		}));
		for (const [, a] of hints(prism(outline, 5), c => c[2] < 0.01 || c[2] > 4.99 || Math.abs(c[0]) < 17.9 || Math.abs(c[1]) < 7.9)) expect(a).toBeNull();
		for (const [, a] of hints(prism(outline, 5), c => side(0.1, 4.9)(c) && Math.abs(c[0]) > 18 && Math.abs(c[1]) > 8)) expect(a).toBe('part');
		const wave = new Soup();
		const z = (i: number) => 1.2 * Math.sin(i * Math.PI / 4);
		for (let i = 0; i < 40; i++) {
			const [x0, x1, z0, z1] = [1.5 * i, 1.5 * (i + 1), z(i), z(i + 1)];
			wave.quad([x0, 0, z0 + 1], [x1, 0, z1 + 1], [x1, 20, z1 + 1], [x0, 20, z0 + 1]);
			wave.quad([x0, 0, z0], [x0, 20, z0], [x1, 20, z1], [x1, 0, z1]);
		}
		for (const angle of [10, 20]) for (const [, a] of hints(wave, everywhere, angle, 3)) expect(a).toBeNull();
		const y = (x: number) => 60 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
		const xs = Array.from({ length: 21 }, (_, i) => (1 + Math.cos(i * Math.PI / 20)) / 2);
		const wing = prism([...xs.map((x): [number, number] => [100 * (x - 0.4), y(x)]), ...xs.slice(1, -1).reverse().map((x): [number, number] => [100 * (x - 0.4), -y(x)])], 50);
		for (const [, a] of hints(wing, everywhere)) expect(a).toBeNull();
	});

	test('CAD で書き出した穴・横穴のある軸・斜めに切った軸・球でも、出す角度は、その面だけを選ぶ', () => {
		for (const key of ['plateWithOilHole', 'rodCrossHole', 'rodCutEnd', 'ballBand'] as const) {
			const soup = cadSoup(CAD_MESHES[key]);
			const { faces } = CAD_MESHES[key];
			const list = hints(soup, () => true, 3).slice(0, faces);
			expect(list.some(([, a]) => typeof a === 'number')).toBe(true);
			for (const [, a, count] of list) if (typeof a === 'number') expect(count).toBeLessThanOrEqual(faces);
		}
	});

	test('三角形の多い形でも待たせない', () => {
		const fine = (nu: number, nv: number, f: (u: number, v: number) => [number, number, number]) => {
			const s = new Soup();
			for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) s.quad(f(i, j), f(i + 1, j), f(i + 1, j + 1), f(i, j + 1));
			return s.out;
		};
		// 20 万枚の、折れ角の大きいでこぼこの面と、細かい筒
		const shapes = [
			fine(316, 316, (u, v) => [u, v, 0.35 * Math.sin(u * 1.3) * Math.cos(v * 1.1) + 0.2 * Math.sin(0.37 * u * v)]),
			fine(48, 40, (u, v) => [u, v, 0.35 * Math.sin(u * 1.3) * Math.cos(v * 1.1)]),
			fine(24, 100, (u, v) => [5 * Math.cos(u * Math.PI / 12), 5 * Math.sin(u * Math.PI / 12), 2 * v]),
		];
		for (const out of shapes) {
			const { s, n } = shapeOf(out);
			let worst = 0;
			for (let k = 0; k < 8; k++) {
				const tri = Math.floor(out.length / 9 * (k + 0.5) / 8);
				const tris = selectFace(s, n, { tri, angle: 10 });
				const t = performance.now();
				roundFaceAngle(s, n, { tri, angle: 10 }, tris);
				worst = Math.max(worst, performance.now() - t);
			}
			expect(worst).toBeLessThan(1000);
		}
	});
});

describe('粗い格子の細かさ', () => {
	test('粗いほうは、細かいほうの 0.35 倍を目安にし、細かさの下限でも同じ数にそろえない', () => {
		expect([CAE3_LIMITS.cellsMin, 1000, CAE3_LIMITS.cellsMax].map(coarseCells)).toEqual([70, 350, 2100]);
		const face = (tri: number) => ({ tri, angle: 10 });
		for (const soup of [box(40, 10, 10), box(100, 100, 2), lever(circleAngles(24))]) {
			const r = runCae3({ triangles: Float32Array.from(soup.out), model: { unit: 'mm', material: CAE_MATERIALS.steel, supports: [{ face: face(0), fix: 'all' }], loads: [{ kind: 'force', face: face(3), f: [0, 0, -1] }], gravity: null, cells: CAE3_LIMITS.cellsMin } });
			if (!r.ok) throw new Error(r.code);
			expect(r.coarse!.cells).toBeLessThanOrEqual(CAE3_LIMITS.coarseClose * r.solution.cells);
			expect(r.coarse!.change.disp).toBeGreaterThan(0);
		}
	}, 30_000);

	test('かけた力の大きさは、つり合っていても 0 にならない。反力の誤差はそれに比べて 0 とみなせる', () => {
		const face = (tri: number) => ({ tri, angle: 10 });
		const r = runCae3({ triangles: Float32Array.from(box(40, 10, 10).out), model: { unit: 'mm', material: CAE_MATERIALS.steel, supports: [{ face: face(0), fix: 'all' }], loads: [{ kind: 'force', face: face(4), f: [0, 100, 0] }, { kind: 'force', face: face(6), f: [0, -100, 0] }], gravity: null, cells: CAE3_LIMITS.cellsMin } });
		if (!r.ok) throw new Error(r.code);
		const { applied, load, reactions } = r.solution;
		expect(applied).toBe(200);
		expect([pointText(load, applied), pointText([0, 1, 2].map(d => reactions.reduce((a, x) => a + x[d], 0)) as Vec3, applied)]).toEqual(['(0, 0, 0)', '(0, 0, 0)']);
		// 小さくても、誤差でない値は残す
		expect(pointText([0, 0, 0.01], 200)).toBe('(0, 0, 0.01)');
	}, 30_000);
});

describe('荷重の矢印', () => {
	const { s, n } = shapeOf(box(40, 20, 10).out);
	const face = { tri: 2, angle: 10 };
	const info = faceInfo(s, selectFace(s, n, face));

	test('面を押す力は矢印の先を、引く力は根もとを面に置く', () => {
		expect(info.normal).toEqual([1, 0, 0]);
		const [push] = loadArrows(s, info, { kind: 'force', face, f: [-5, 0, 0] });
		expect([pointText(push.at), directionText(push.dir), push.push]).toEqual(['(40, 10, 5)', '−X', true]);
		expect(loadArrows(s, info, { kind: 'force', face, f: [5, 0, 0] })[0].push).toBe(false);
		expect(loadArrows(s, info, { kind: 'force', face, f: [0, 0, 0] })).toEqual([]);
	});

	test('正の圧力は、面を押す向き', () => {
		const push = loadArrows(s, info, { kind: 'pressure', face, p: 2 });
		expect(push.length).toBeGreaterThan(0);
		for (const a of push) expect([a.dir[0], a.push]).toEqual([-1, true]);
		for (const a of loadArrows(s, info, { kind: 'pressure', face, p: -2 })) expect([a.dir[0], a.push]).toEqual([1, false]);
	});
});

describe('色', () => {
	const surface = { disp: Float32Array.from([3, 4, 0, 0, 0, 0]), mises: Float32Array.from([2, 7]), principal: Float32Array.from([-3, 5]) } as unknown as Cae3Surface;

	test('ミーゼスと変位は 0 から、最大主応力は最小から', () => {
		expect([...surfaceValues(surface, 'disp')]).toEqual([5, 0]);
		expect(valueRange(surfaceValues(surface, 'disp'), 'disp')).toEqual([0, 5]);
		expect(valueRange(surfaceValues(surface, 'mises'), 'mises')).toEqual([0, 7]);
		expect(valueRange(surfaceValues(surface, 'principal'), 'principal')).toEqual([-3, 5]);
	});

	test('値が一様でも、範囲の幅は 0 にならない', () => {
		for (const [v, q] of [[0, 'mises'], [0, 'principal'], [4, 'principal'], [-4, 'principal']] as const) {
			const [lo, hi] = valueRange(Float32Array.from([v, v]), q);
			expect(hi).toBeGreaterThan(lo);
			expect(v >= lo && v <= hi).toBe(true);
		}
	});

	test('断面の最大は、形の外を飛ばす', () => {
		const at = (v: number[]) => sectionMax({ mises: Float32Array.from(v) } as unknown as Cae3Section, 'mises');
		expect(at([NaN, 2, 6, NaN])).toBe(6);
		expect(at([NaN])).toBeNull();
	});

	test('配色は 2 次元の CAE のカラーバーと同じ', () => {
		const css = fs.readFileSync(path.resolve(import.meta.dirname, '../../src/components/MkCaeView.vue'), 'utf8');
		expect(css).toContain(CAE_GRADIENT);
		expect([caeColor(-1), caeColor(0.5), caeColor(2)]).toEqual(['rgb(48,18,200)', 'rgb(60,200,100)', 'rgb(220,40,30)']);
	});
});

describe('失敗の文', () => {
	/** 型の定義に並ぶ code */
	const codesOf = (file: string, start: string, end: string) => {
		const text = fs.readFileSync(path.resolve(import.meta.dirname, '../../src/utility/cae3', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
		const at = text.indexOf(start);
		expect(at).toBeGreaterThan(0);
		return [...text.slice(at + start.length, text.indexOf(end, at)).matchAll(/'(\w+)'/g)].map(m => m[1]).sort();
	};
	const ok = (text: string) => {
		expect(text).toMatch(/\S/);
		expect(text).not.toMatch(/undefined|NaN|\{\w+\}/);
	};

	test('解けなかった理由の全部の code に、文がある', () => {
		expect([...CAE3_ERROR_CODES].sort()).toEqual(codesOf('run.ts', 'export type Cae3ErrorCode =', ';'));
		for (const code of CAE3_ERROR_CODES) ok(cae3ErrorText({ ok: false, code }));
		expect(new Set(CAE3_ERROR_CODES.map(code => cae3ErrorText({ ok: false, code }))).size).toBe(CAE3_ERROR_CODES.length);
	});

	test('粗い格子の結果で終わった理由も、全部に文がある', () => {
		expect([...CAE3_STOP_CODES].sort()).toEqual(codesOf('run.ts', '\tstop:', ';'));
		for (const code of CAE3_STOP_CODES) ok(cae3StopText(code));
	});

	test('形の困った所は、数と場所（3 つまで）を添える', () => {
		expect([...CAE3_SHAPE_CODES].sort()).toEqual(codesOf('shape.ts', '\tcode:', ';'));
		for (const code of CAE3_SHAPE_CODES) {
			const at = Array.from({ length: 5 }, (_, i): Vec3 => [i, 0, 0]);
			const text = shapeProblemText({ code, count: 5, at, triangles: [] });
			ok(text);
			expect(text).toContain('(2, 0, 0), …');
			expect(text).not.toContain('(3, 0, 0)');
			expect(cae3ErrorText({ ok: false, code: 'shape', detail: { code, count: 5, at, triangles: [] } })).toBe(text);
		}
	});

	test('並べた場所は、順番によらず同じ書き方になる', () => {
		const at: Vec3 = [1.5e-5, 0, 0];
		const text = shapeProblemText({ code: 'open', count: 3, at: [at, at, at], triangles: [] });
		expect(text).toContain([at, at, at].map(p => pointText(p)).join(', '));
	});

	test('固定が足りないときは、動ける向きと回れる軸を書く', () => {
		const text = cae3ErrorText({ ok: false, code: 'free', motions: [
			{ translation: [0, 0, 1], rotation: [0, 0, 0], center: [0, 0, 0] },
			{ translation: [0, 0, 0], rotation: [1, 0, 0], center: [1, 2, 3] },
		] });
		expect(text.split('\n')).toHaveLength(3);
		expect(text).toContain('+Z');
		expect(text).toContain('(1, 2, 3)');
	});

	test('ファイルを読めない理由', () => {
		const all = [new StlTooLargeError(), new StlTooManyTrianglesError(200_001), new StlFormatError('x'), new Error('HTTP 404')].map(stlErrorText);
		expect(new Set(all).size).toBe(4);
		all.forEach(ok);
		(['tooLarge', 'newer', 'broken'] as const).map(modelErrorText).forEach(ok);
	});

	test('数の欄: 空・数でない・範囲の外は使わない', () => {
		expect([readNumber('', 0, 1), readNumber(null, 0, 1), readNumber(NaN, 0, 1), readNumber('x', 0, 1), readNumber(1.01, 0, 1), readNumber('0.5', 0, 1), readNumber(1, 0, 1)]).toEqual([null, null, null, null, null, 0.5, 1]);
		expect(readNumber(CAE3_LIMITS.force, -CAE3_LIMITS.force, CAE3_LIMITS.force)).toBe(1e9);
	});
});

describe('3D の図の操作', () => {
	const colors: Cae3Colors = { fg: '#222222', panel: '#ffffff', support: '#222222', load: 'rgb(10, 20, 30)', pick: 'nope', problem: '#f00' };
	let canvas: HTMLCanvasElement;
	let box3: HTMLElement;

	beforeEach(() => {
		vi.stubGlobal('ResizeObserver', class {
			observe() { /* 大きさは変わらない */ }
			disconnect() { /* 同上 */ }
		});
		Object.assign(renderer, { renders: 0, disposed: 0, lost: 0 });
		box3 = window.document.createElement('div');
		canvas = window.document.createElement('canvas');
		canvas.tabIndex = 0;
		box3.append(canvas);
		window.document.body.append(box3);
		Object.defineProperty(box3, 'clientWidth', { value: 400 });
		Object.defineProperty(box3, 'clientHeight', { value: 300 });
		canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300 }) as DOMRect;
		canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
	});
	afterEach(() => {
		box3.remove();
		vi.unstubAllGlobals();
	});

	const open = () => {
		const pick = vi.fn();
		const lost = vi.fn();
		const v = createCae3Viewer(canvas, box3, colors, { pick, lost });
		const { s, n } = shapeOf(box(40, 40, 40).out);
		v.setShape(s, featureEdges(s, n));
		return { v, pick, lost, s };
	};
	const send = (type: string, x: number, y: number, o: Partial<PointerEventInit> = {}) => canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, button: 0, pointerType: 'mouse', isPrimary: true, ...o }));

	test('押すと、手前の面の三角形を選ぶ。何も無い所では null', () => {
		const { v, pick, s } = open();
		v.look([0, 0, 1]);
		send('pointerdown', 210, 160);
		send('pointerup', 210, 160);
		expect(pick).toHaveBeenCalledTimes(1);
		expect(s.normal[3 * pick.mock.calls[0][0] + 2]).toBe(1);
		send('pointerdown', 2, 2);
		send('pointerup', 2, 2);
		expect(pick.mock.lastCall).toEqual([null]);
		v.dispose();
	});

	test('回したとき・スクロールになったとき・2 本の指・右のボタンでは選ばない', () => {
		const { v, pick } = open();
		send('pointerdown', 200, 150);
		send('pointermove', 230, 150);
		// 元の所に戻って離しても、押したことにしない
		send('pointermove', 200, 150);
		send('pointerup', 200, 150);
		send('pointerdown', 200, 150, { pointerType: 'touch' });
		send('pointercancel', 200, 150, { pointerType: 'touch' });
		send('pointerup', 200, 150, { pointerType: 'touch' });
		send('pointerdown', 180, 150, { pointerType: 'touch' });
		send('pointerdown', 220, 150, { pointerType: 'touch', pointerId: 2, isPrimary: false });
		send('pointerup', 220, 150, { pointerType: 'touch', pointerId: 2, isPrimary: false });
		send('pointerup', 180, 150, { pointerType: 'touch' });
		send('pointerdown', 200, 150, { button: 2 });
		send('pointerup', 200, 150, { button: 2 });
		expect(pick).not.toHaveBeenCalled();
		// そのあとの 1 本の指では、また選べる
		send('pointerdown', 200, 150, { pointerType: 'touch' });
		send('pointermove', 206, 150, { pointerType: 'touch' });
		send('pointerup', 206, 150, { pointerType: 'touch' });
		expect(pick).toHaveBeenCalledTimes(1);
		v.dispose();
	});

	test('縦のスワイプはページに残し、ホイールは図を選んでいるときだけ使う', () => {
		const { v } = open();
		expect(canvas.style.touchAction).toBe('pan-y');
		const wheel = () => {
			const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });
			canvas.dispatchEvent(ev);
			return ev.defaultPrevented;
		};
		expect(wheel()).toBe(false);
		canvas.focus();
		expect(wheel()).toBe(true);
		v.dispose();
	});

	test('操作しなければ描かない。視点は単位ベクトルで返し、渡した向きに戻せる', () => {
		const { v } = open();
		const count = renderer.renders;
		v.rotate(0.3, 0.1);
		expect(renderer.renders).toBeGreaterThan(count);
		const { dir, up } = v.view();
		expect(Math.hypot(...dir)).toBeCloseTo(1, 6);
		expect(Math.hypot(...up)).toBeCloseTo(1, 6);
		expect(dir[0] * up[0] + dir[1] * up[1] + dir[2] * up[2]).toBeCloseTo(0, 6);
		v.reset();
		v.look(dir);
		v.view().dir.forEach((x, i) => expect(x).toBeCloseTo(dir[i], 6));
		v.dispose();
	});

	const find = <T extends THREE.Object3D>(ok: (o: THREE.Object3D) => boolean): T => {
		let found: THREE.Object3D | null = null;
		(renderer.scene as THREE.Scene).traverse(o => { if (found == null && ok(o)) found = o; });
		if (found == null) throw new Error('無い');
		return found;
	};

	test('光は、形の大きさや向きによらず、見ている向きに当たる', () => {
		const { v } = open();
		for (const size of [0.01, 1, 1000]) {
			const { s, n } = shapeOf(box(size, size, size).out);
			v.setShape(s, featureEdges(s, n));
			v.rotate(0.4, 0.2);
			(renderer.scene as THREE.Scene).updateMatrixWorld(true);
			const light = find<THREE.DirectionalLight>(o => o instanceof THREE.DirectionalLight);
			const to = new THREE.Vector3().setFromMatrixPosition(light.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(light.target.matrixWorld)).normalize();
			expect(to.dot(new THREE.Vector3(...v.view().dir))).toBeCloseTo(1, 6);
		}
		v.dispose();
	});

	test('面を選び直しても色の配列は作り直さず、前の印を元の色に戻す', () => {
		const { v } = open();
		const color = () => find<THREE.Mesh>(o => o instanceof THREE.Mesh && o.geometry.getAttribute('color') != null).geometry.getAttribute('color') as THREE.BufferAttribute;
		const first = color();
		const of = (t: number) => [...first.array.slice(9 * t, 9 * t + 3)];
		const plain = of(0);
		const scene = (tris: number[], kind: 'pick' | 'support' = 'pick') => ({ marks: [{ kind, tris }], arrows: [], points: [] });
		v.setScene(scene([0, 1]));
		const yellow = of(0);
		expect(yellow).not.toEqual(plain);
		const version = first.version;
		v.setScene(scene([4, 5]));
		expect(color().array).toBe(first.array);
		expect(first.version).toBeGreaterThan(version);
		expect([of(0), of(1), of(4), of(5)]).toEqual([plain, plain, yellow, yellow]);
		// テーマの色を変えても、印は残る
		v.setColors({ ...colors, pick: '#0000ff', panel: '#000000' });
		expect(of(4)).toEqual([0, 0, 255]);
		expect(of(0)).not.toEqual(plain);
		v.dispose();
	});

	test('断面の位置だけを変えたときは、表面を作り直さない', () => {
		const { v } = open();
		const surface = { position: Float32Array.from([0, 0, 0, 40, 0, 0, 0, 40, 0]), disp: new Float32Array(9), index: Uint32Array.from([0, 1, 2]) } as unknown as Cae3Surface;
		const at = (x: number, o: Partial<Cae3ResultScene> = {}): Cae3ResultScene => ({ surface, values, range, scale: 0, peak: 1, cut: { point: [x, 0, 0], normal: [1, 0, 0], section: null, values: null }, ...o });
		const values = Float32Array.from([0, 1, 2]);
		const range: [number, number] = [0, 2];
		const mesh = () => find<THREE.Mesh>(o => o instanceof THREE.Mesh && o.geometry.getAttribute('uv') != null && o.geometry.index != null && o.geometry.index.array === surface.index);
		v.setResult(at(10));
		const g = mesh().geometry;
		const plane = () => (mesh().material as THREE.Material).clippingPlanes![0].constant;
		expect(plane()).toBeCloseTo(-10, 6);
		v.setResult(at(30));
		expect(mesh().geometry).toBe(g);
		expect(plane()).toBeCloseTo(10, 6);
		// 変形の倍率が変われば作り直し、形に戻してからでも描ける
		v.setResult(at(30, { scale: 2 }));
		expect(mesh().geometry).not.toBe(g);
		v.setResult(null);
		v.setResult(at(30, { scale: 2 }));
		expect(mesh().geometry.getAttribute('position').count).toBe(3);
		v.dispose();
	});

	test('WebGL の文脈が失われたら知らせる。閉じたら文脈を返し、もう反応しない', () => {
		const { v, lost, pick } = open();
		canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
		expect(lost).toHaveBeenCalledTimes(1);
		v.dispose();
		expect([renderer.disposed, renderer.lost]).toEqual([1, 1]);
		canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
		send('pointerdown', 200, 150);
		send('pointerup', 200, 150);
		expect(lost).toHaveBeenCalledTimes(1);
		expect(pick).not.toHaveBeenCalled();
	});
});

describe('欄の読み上げの名前', () => {
	test('付ける相手が見つからなければ、開発のときに知らせる。見つかれば黙っている', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const mounted = vFieldName.mounted as unknown as (el: HTMLElement, b: { value: { name: string } }) => void;
		const el = window.document.createElement('div');
		mounted(el, { value: { name: 'ヤング率' } });
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0].join(' ')).toContain('ヤング率');
		const input = window.document.createElement('input');
		el.append(input);
		mounted(el, { value: { name: 'ヤング率' } });
		expect(warn).toHaveBeenCalledTimes(1);
		expect(input.getAttribute('aria-label')).toBe('ヤング率');
		warn.mockRestore();
	});
});
