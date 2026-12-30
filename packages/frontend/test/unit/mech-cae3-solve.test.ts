/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE の精度: 理論の式・2 次元の CAE・つり合いとの比べ（Mech-Misskey で追加）。
// 線は、直方体の引張 1%（斜めは 3%）、はりのたわみ 2%・曲げ応力 5%、中空の球の応力の平均 5%・変位 2%・ばらつき 20%、
// 球の空洞の応力集中 10%、円い穴の板 10%、つり合い 0.1%

import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Soup, box, cavityCube, hollowSphere, plateWithHole, tilt, trianglesWhere } from './mech-cae3-shapes.js';
import type { P3 } from './mech-cae3-shapes.js';
import { CAE_MATERIALS } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import { runCae } from '@/utility/cae-run.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { lame, stiffness } from '@/utility/cae3/element.js';
import { buildGrid, chooseCellSize } from '@/utility/cae3/grid.js';
import type { Cae3Load, Cae3Support } from '@/utility/cae3/model.js';
import { runCae3 } from '@/utility/cae3/run.js';
import type { Cae3Progress, Cae3Request, Cae3Result, Cae3Solution, Cae3Success } from '@/utility/cae3/run.js';
import { buildNeighbors, buildShape, selectFace } from '@/utility/cae3/shape.js';
import type { Vec3 } from '@/utility/cae3/shape.js';
import { solveSystem } from '@/utility/cae3/solve.js';
import { fieldAt, maxPrincipal, mises } from '@/utility/cae3/stress.js';
import { addSupports, addTraction } from '@/utility/cae3/surface.js';
import { sliceField } from '@/utility/cae3/view.js';

const material = CAE_MATERIALS.steel;
const { E, nu } = material;
const NONE: P3 = [0, 0, 0];

function request(soup: Soup, model: Partial<Cae3Request['model']>): Cae3Request {
	return { triangles: Float32Array.from(soup.out), model: { unit: 'mm', material, supports: [], loads: [], gravity: null, cells: 1000, ...model } };
}

function solve(soup: Soup, model: Partial<Cae3Request['model']>): { fine: Cae3Solution; rough: Cae3Solution; result: Cae3Success } {
	let rough: Cae3Success | null = null;
	const start = performance.now();
	const result = runCae3(request(soup, model), p => { rough = p.partial ?? rough; });
	if (!result.ok || rough == null) throw new Error(JSON.stringify(result).slice(0, 300));
	expect(result.stop).toBeNull();
	table.push(`粗いのと細かいので ${((performance.now() - start) / 1000).toFixed(1)} 秒`);
	return { fine: result.solution, rough: (rough as Cae3Success).solution, result };
}

/** 点 p の応力 6 つと変位 3 つ。outward は面の外向き */
function at(s: Cae3Solution, p: P3, outward: P3 = NONE): number[] {
	const out = new Float64Array(9);
	expect(fieldAt(s.grid, s.u, s.field, p, out, outward.map(x => -x))).toBe(true);
	return Array.from(out);
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** 向き d の垂直応力 */
const along = (s: number[], d: P3) => d[0] ** 2 * s[0] + d[1] ** 2 * s[1] + d[2] ** 2 * s[2] + 2 * (d[0] * d[1] * s[3] + d[1] * d[2] * s[4] + d[0] * d[2] * s[5]);
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
/** 下から 2% と上から 98% の値 */
const spread = (a: number[]) => {
	const b = [...a].sort((x, y) => x - y);
	return [b[Math.floor((b.length - 1) * 0.02)], b[Math.ceil((b.length - 1) * 0.98)]];
};
const face = (tri: number, angle = 10) => ({ tri, angle });
const fixed = (tri: number, fix: 'all' | 'normal' = 'all'): Cae3Support => ({ face: face(tri), fix });
const force = (tri: number, f: P3): Cae3Load => ({ kind: 'force', face: face(tri), f });
/** 1/8 の形の、3 つの対称面 */
const symmetry = (soup: Soup): Cae3Support[] => [0, 1, 2].map(d => fixed(trianglesWhere(soup.out, c => Math.abs(c[d]) < 1e-9)[0], 'normal'));

const table: string[] = [];
const row = (name: string, s: Cae3Solution, text: string) => table.push(`${name}: 要素 ${s.cells}（面にかかる ${s.cut}）節点 ${s.nodes} 反復 ${s.iterations} つり合い ${s.imbalance.toExponential(1)} ${text}`);
let started = 0;
beforeAll(() => { started = performance.now(); });
afterAll(() => {
	// 数を見比べるときだけ出す
	if (process.env.CAE3_TABLE != null) process.stdout.write([...table, `合計 ${((performance.now() - started) / 1000).toFixed(1)} 秒`, ''].join('\n'));
});

describe('直方体の引張', () => {
	for (const tilted of [false, true]) test(tilted ? '斜めに置いたもの（3%）' : '格子に沿わせたもの（1%）', () => {
		const to = tilted ? tilt().to : (p: P3) => p;
		const x = to([1, 0, 0]);
		const levels = solve(box(40, 15, 10).map(to), { cells: 600, supports: [fixed(0, 'normal'), fixed(4, 'normal'), fixed(8, 'normal')], loads: [force(2, x.map(v => 15000 * v) as P3)] });
		const line = tilted ? 0.03 : 0.01;
		for (const s of [levels.rough, levels.fine]) {
			const stress: number[] = [];
			// 面の上の点と、角・稜線の点も含める
			for (let a = 0; a <= 40; a += 4) for (let b = 0; b <= 15; b += 3) for (const c of [0, 5, 10]) {
				const v = at(s, to([a, b, c]), to([a === 0 ? -1 : a === 40 ? 1 : 0, b === 0 ? -1 : b === 15 ? 1 : 0, c === 0 ? -1 : c === 10 ? 1 : 0]));
				stress.push(along(v, x) / 100, mises(v) / 100, maxPrincipal(v) / 100);
			}
			const [lo, hi] = [Math.min(...stress), Math.max(...stress)];
			const stretch = dot(at(s, to([40, 7, 5]), x).slice(6), x) / (100 / E * 40);
			row(`引張 ${tilted ? '斜め' : '沿わせた'}`, s, `応力/理論 ${lo.toFixed(4)}〜${hi.toFixed(4)} 伸び/理論 ${stretch.toFixed(4)}`);
			expect(Math.max(Math.abs(lo - 1), Math.abs(hi - 1))).toBeLessThan(line);
			expect(Math.abs(stretch - 1)).toBeLessThan(line);
			expect(s.max.mises.value / 100).toBeLessThan(1 + line);
			expect(s.imbalance).toBeLessThan(1e-3);
		}
	}, 90_000);
});

describe('片持ちはり 10×10×100 mm', () => {
	const F = 100;
	const { to } = tilt();
	const down = to([0, 0, -1]);
	const x = to([1, 0, 0]);
	const up = to([0, 0, 1]);
	/** はりの理論（せん断のたわみを含む。せん断の係数 5/6） */
	const theory = (poisson: number) => F * 100 ** 3 / (3 * E * 1e4 / 12) + F * 100 / (5 / 6 * E / (2 * (1 + poisson)) * 100);
	const tip = (s: Cae3Solution, d: P3, end: P3, out: P3) => dot(at(s, end, out).slice(6), d) / theory(nu);

	test('斜めに置いて、3 通りの細かさ（たわみ 2%、曲げ応力 5%、つり合い 0.1%）。細かくすると、軸に沿わせた細かい格子の値に近づく', () => {
		const model = (d: P3): Partial<Cae3Request['model']> => ({ supports: [fixed(0)], loads: [force(2, d.map(v => F * v) as P3)] });
		const start = performance.now();
		const a = solve(box(100, 10, 10).map(to), { ...model(down), cells: CAE3_LIMITS.cellsDefault });
		const time = performance.now() - start;
		// 既定の細かさで 60 秒以内
		expect(time).toBeLessThan(60_000);
		const b = solve(box(100, 10, 10).map(to), { ...model(down), cells: 300 });
		const levels = [b.rough, a.rough, a.fine];
		// 全部が形の中の升になるので、外側の剛性の影響が無い
		const straight = solve(box(100, 10, 10), { ...model([0, 0, -1]), cells: 1000 }).fine;
		const reference = tip(straight, [0, 0, -1], [100, 5, 5], [1, 0, 0]);
		const off = levels.map(s => Math.abs(tip(s, down, to([100, 5, 5]), x) - reference));
		for (const s of levels) {
			const w = tip(s, down, to([100, 5, 5]), x);
			const bend: number[] = [];
			for (let l = 20; l <= 80; l += 4) for (const y of [1, 3, 5, 7, 9]) {
				const m = F * (100 - l) * 5 / (1e4 / 12);
				bend.push(along(at(s, to([l, y, 10]), up), x) / m, -along(at(s, to([l, y, 0]), down), x) / m);
			}
			row('斜めのはり', s, `たわみ/理論 ${w.toFixed(4)}（沿わせた細かい格子 ${reference.toFixed(4)}）曲げ応力/理論 ${Math.min(...bend).toFixed(3)}〜${Math.max(...bend).toFixed(3)}`);
			expect(Math.abs(w - 1)).toBeLessThan(0.02);
			expect(Math.max(...bend.map(v => Math.abs(v - 1)))).toBeLessThan(0.05);
			expect(s.imbalance).toBeLessThan(1e-3);
			// 反力は荷重と逆向き
			expect(dot(s.reactions[0], down)).toBeCloseTo(-F, 1);
			expect(s.singular).toBe('edge');
		}
		table.push(`  既定の細かさ（粗いのと細かいの）${(time / 1000).toFixed(1)} 秒`);
		expect(off[1]).toBeLessThan(off[0]);
		expect(off[2]).toBeLessThan(off[1]);
		expect(off[2]).toBeLessThan(1e-3);
		expect(a.result.coarse!.change.disp).toBeLessThan(0.01);
	}, 60_000);

	test('ポアソン比が 0 なら、根元の縮みを止める影響が無く、はりの理論に 0.1% で合う', () => {
		const { fine } = solve(box(100, 10, 10), { material: { ...material, nu: 0 }, supports: [fixed(0)], loads: [force(2, [0, 0, -F])], cells: 300 });
		const w = -at(fine, [100, 5, 5], [1, 0, 0])[8] / theory(0);
		row('はり ν=0', fine, `たわみ/理論 ${w.toFixed(5)}`);
		expect(Math.abs(w - 1)).toBeLessThan(1e-3);
	}, 90_000);

	test('重力だけの柱の縮み', () => {
		const g = 9.81;
		const { fine } = solve(box(10, 10, 100).map(to), { supports: [fixed(8, 'normal'), fixed(0, 'normal'), fixed(4, 'normal')], gravity: down.map(v => g * v) as P3, cells: 600 });
		const w = dot(at(fine, to([5, 5, 100]), up).slice(6), down) / (material.rho * 1e-9 * g * 100 ** 2 / (2 * E));
		row('重力の柱', fine, `縮み/理論 ${w.toFixed(4)}`);
		expect(Math.abs(w - 1)).toBeLessThan(0.01);
		expect(dot(fine.load, down)).toBeCloseTo(material.rho * 1e-9 * g * 1e4, 6);
		expect(fine.imbalance).toBeLessThan(1e-3);
	}, 90_000);
});

test('中空の球の内圧（1/8）: 内面の応力の平均 5%、変位 2%、ばらつき 20%', () => {
	const [a, b, p, n] = [10, 20, 50, 20];
	const soup = hollowSphere(a, b, n);
	const { fine, rough } = solve(soup, { cells: 1000, supports: symmetry(soup), loads: [{ kind: 'pressure', face: face(5, 20), p }] });
	const hoopTheory = p * (2 * a ** 3 + b ** 3) / (2 * (b ** 3 - a ** 3));
	const moveTheory = p * a / (E * (b ** 3 - a ** 3)) * ((1 - 2 * nu) * a ** 3 + (1 + nu) * b ** 3 / 2);
	for (const s of [rough, fine]) {
		const hoop: number[] = [];
		const move: number[] = [];
		const radial: number[] = [];
		for (let t = 0; t < n * n; t++) {
			const c = [0, 1, 2].map(d => (soup.out[9 * t + d] + soup.out[9 * t + 3 + d] + soup.out[9 * t + 6 + d]) / 3) as P3;
			const r = c.map(v => v / Math.hypot(...c)) as P3;
			const v = at(s, c, r.map(q => -q) as P3);
			radial.push(-along(v, r) / p);
			hoop.push((v[0] + v[1] + v[2] - along(v, r)) / 2 / hoopTheory);
			move.push(dot(v.slice(6), r) / moveTheory);
		}
		const [lo, hi] = spread(hoop);
		row('中空の球', s, `周方向の応力/理論 平均 ${mean(hoop).toFixed(3)}（${lo.toFixed(3)}〜${hi.toFixed(3)}）半径方向/圧力 ${mean(radial).toFixed(3)} 変位/理論 ${mean(move).toFixed(4)}`);
		expect(s.imbalance).toBeLessThan(1e-3);
		if (s === rough) continue;
		expect(Math.abs(mean(hoop) - 1)).toBeLessThan(0.05);
		expect(Math.abs(mean(move) - 1)).toBeLessThan(0.02);
		expect(Math.max(1 - lo, hi - 1)).toBeLessThan(0.2);
	}
}, 60_000);

test('球の空洞の引張（1/8）: 応力集中係数 10%', () => {
	// (27 − 15ν) / (2 (7 − 5ν))。無限に広い物の球の空洞の、赤道の縁の値。
	// R. V. Southwell と H. J. Gough の解（arXiv:2502.17217 の付録 G の σzz）で、r = R = a と置いたもの
	const theory = (27 - 15 * nu) / (2 * (7 - 5 * nu));
	const [a, L] = [10, 40];
	const soup = cavityCube(a, L, 20);
	const { fine } = solve(soup, { cells: 1500, supports: symmetry(soup), loads: [force(trianglesWhere(soup.out, c => Math.abs(c[2] - L) < 1e-9)[0], [0, 0, 100 * L * L])] });
	const k = Array.from({ length: 31 }, (_, i) => {
		const d: P3 = [Math.cos(i * Math.PI / 60), Math.sin(i * Math.PI / 60), 0];
		return at(fine, d.map(v => a * v) as P3, d.map(v => -v) as P3)[2] / 100;
	});
	row('球の空洞', fine, `応力集中 平均 ${mean(k).toFixed(3)}（${Math.min(...k).toFixed(3)}〜${Math.max(...k).toFixed(3)}）理論 ${theory.toFixed(3)}`);
	expect(Math.abs(mean(k) / theory - 1)).toBeLessThan(0.1);
	expect(Math.max(...k.map(v => Math.abs(v / theory - 1)))).toBeLessThan(0.1);
	expect(fine.imbalance).toBeLessThan(1e-3);
}, 60_000);

test('円い穴のある板（1/4）: 穴の縁の応力が、2 次元の CAE の結果と 10% で合う', () => {
	const [r, w, t] = [10, 50, 5];
	const flat: CaeModel = {
		type: 'mech-cae', version: 1, outline: [[-w, -w], [w, -w], [w, w], [-w, w]], holes: [{ x: 0, y: 0, r }],
		supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }, { target: { kind: 'vertex', i: 3 }, fix: 'x' }],
		loads: [{ target: { kind: 'edge', i: 1 }, fx: 100 * 2 * w * 2 * t, fy: 0 }, { target: { kind: 'edge', i: 3 }, fx: -100 * 2 * w * 2 * t, fy: 0 }],
		material, thickness: 2 * t, plane: 'stress', dT: 0, meshSize: null,
	};
	const two = runCae({ analysis: 'static', model: flat, refine: true });
	if (!two.ok || two.analysis !== 'static') throw new Error('2d');
	const soup = plateWithHole(r, w, w, t, 32);
	const pull = trianglesWhere(soup.out, c => Math.abs(c[0] - w) < 1e-9)[0];
	const { fine, result } = solve(soup, { cells: 1000, supports: symmetry(soup), loads: [force(pull, [100 * w * t, 0, 0])] });
	const edge = mean([0, t / 4, t / 2, t * 3 / 4, t].map(z => mises(at(fine, [0, r, z], [0, -1, 0]))));
	row('円い穴の板', fine, `穴の縁のミーゼス応力 ${edge.toFixed(1)}（面の最大 ${fine.max.mises.value.toFixed(1)}）2 次元 ${two.field.maxMises.toFixed(1)}`);
	expect(Math.abs(edge / two.field.maxMises - 1)).toBeLessThan(0.1);
	expect(Math.abs(fine.max.mises.value / two.field.maxMises - 1)).toBeLessThan(0.1);
	expect(Math.hypot(fine.max.mises.at[0], fine.max.mises.at[1] - r)).toBeLessThan(1.5);
	expect(fine.singular).toBeNull();
	expect(result.coarse!.change.mises).toBeLessThan(0.05);
	expect(fine.imbalance).toBeLessThan(1e-3);

	// 断面: 点の数の割合は、断面の面積の割合。穴の中は NaN
	const shape = buildShape(Float32Array.from(soup.out), 'mm');
	const cut = sliceField(shape, fine.grid, fine.u, fine.field, { point: [0, 0, t / 2], normal: [0, 0, 1] }, 101)!;
	const inside = cut.mises.filter(v => !Number.isNaN(v)).length / cut.mises.length;
	expect(inside).toBeCloseTo(1 - Math.PI * r * r / 4 / (w * w), 1);
	let best = 0;
	cut.mises.forEach((v, i) => { if (v > (cut.mises[best] || 0)) best = i; });
	const p = cut.origin.map((o, d) => o + (best % cut.nu) * cut.du[d] + Math.floor(best / cut.nu) * cut.dv[d]);
	expect(Math.hypot(p[0], p[1] - r)).toBeLessThan(1.5);
	expect(p[2]).toBeCloseTo(t / 2, 6);
	expect(cut.mises[best] / fine.max.mises.value).toBeGreaterThan(0.9);
	expect(sliceField(shape, fine.grid, fine.u, fine.field, { point: [0, 0, 2 * t], normal: [0, 0, 1] })).toBeNull();

	// 色を付ける面: 面積と、もとの三角形の番号、変位
	const { surface } = fine;
	const area = new Map<number, number>();
	for (let i = 0; i < surface.index.length; i += 3) {
		const [a, b, c] = [0, 1, 2].map(k => surface.position.subarray(3 * surface.index[i + k], 3 * surface.index[i + k] + 3));
		const u = [0, 1, 2].map(d => b[d] - a[d]); const v = [0, 1, 2].map(d => c[d] - a[d]);
		const s = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
		area.set(surface.origin[i / 3], (area.get(surface.origin[i / 3]) ?? 0) + s);
	}
	expect(area.size).toBe(soup.out.length / 9);
	for (const [i, s] of area) expect(s / shape.area[shape.fromOrigin[i]]).toBeCloseTo(1, 3);
}, 60_000);

describe('解き方', () => {
	const soup = box(60, 10, 10).map(tilt().to);
	const shape = buildShape(Float32Array.from(soup.out), 'mm');
	const nb = buildNeighbors(shape);
	const setup = (cells: number) => {
		const g = buildGrid(shape, chooseCellSize(shape, cells), lame(E, nu), cells);
		addSupports(shape, g, [{ tris: selectFace(shape, nb, { tri: 0, angle: 10 }), fix: 'all' }], E);
		const f = new Float64Array(3 * g.nodeCount);
		addTraction(shape, g, selectFace(shape, nb, { tri: 2, angle: 10 }), () => [0, 0, -1] as Vec3, f);
		return { g, f };
	};

	test('升のまとまりと粗い格子の両方で、反復がいちばん少なく、答えは同じ', () => {
		const { g, f } = setup(200);
		const both = solveSystem(g, f);
		const blocks = solveSystem(g, f, { coarse: false, maxIterations: 20_000 });
		table.push(`前処理の反復（要素 ${g.cells}）: 両方 ${both.iterations}、升のまとまりだけ ${blocks.iterations}`);
		expect(both.iterations).toBeLessThan(120);
		expect(both.iterations).toBeLessThan(blocks.iterations / 2);
		// 節点ごとの前処理だけでは、その 2 倍でも終わらない
		expect(() => solveSystem(g, f, { coarse: false, blocks: false, maxIterations: 2 * blocks.iterations })).toThrow('notConverged');
		const top = both.u.reduce((s, v) => Math.max(s, Math.abs(v)), 0);
		expect(blocks.u.reduce((s, v, i) => Math.max(s, Math.abs(v - both.u[i])), 0) / top).toBeLessThan(1e-3);
	}, 60_000);

	test('反復の上限で終わらなければ、結果を出さない', () => {
		const { g, f } = setup(200);
		expect(() => solveSystem(g, f, { maxIterations: 5 })).toThrow('notConverged');
		expect(solveSystem(g, new Float64Array(f.length)).u.every(v => v === 0)).toBe(true);
	}, 90_000);

	test('要素の剛性: 剛体の動きで力が出ず、一様なひずみのエネルギーが合う', () => {
		const h = [2, 3, 4];
		const { lam, mu } = lame(E, nu);
		const k = new Float64Array(81 * 82 / 2);
		const w = new Float64Array(125);
		// ガウスの 5 点の重み × 体積 / 8
		const g5 = [0.23692688505618908, 0.47862867049936647, 0.5688888888888889, 0.47862867049936647, 0.23692688505618908];
		for (let i = 0; i < 125; i++) w[i] = g5[i % 5] * g5[Math.floor(i / 5) % 5] * g5[Math.floor(i / 25)] * 3;
		stiffness(w, h, lam, mu, k);
		const energy = (f: (x: P3) => P3) => {
			const u = Array.from({ length: 27 }, (_, i) => f([i % 3 * h[0] / 2, Math.floor(i / 3) % 3 * h[1] / 2, Math.floor(i / 9) * h[2] / 2])).flat();
			let s = 0;
			for (let i = 0; i < 81; i++) for (let j = 0; j < 81; j++) s += u[i] * u[j] * k[Math.max(i, j) * (Math.max(i, j) + 1) / 2 + Math.min(i, j)];
			return s;
		};
		const V = 24;
		expect(Math.abs(energy(() => [1, 2, 3])) / (E * V)).toBeLessThan(1e-9);
		expect(Math.abs(energy(([x, y]) => [-y, x, 0])) / (E * V)).toBeLessThan(1e-9);
		// εx = 1、γxy = 1、体積が一様に増える動き
		expect(energy(([x]) => [x, 0, 0]) / ((lam + 2 * mu) * V)).toBeCloseTo(1, 9);
		expect(energy(([, y]) => [y, 0, 0]) / (mu * V)).toBeCloseTo(1, 9);
		expect(energy(([x, y, z]) => [x, y, z]) / ((9 * lam + 6 * mu) * V)).toBeCloseTo(1, 9);
	});

	test('ミーゼス応力と最大主応力', () => {
		expect(mises([100, 0, 0, 0, 0, 0])).toBeCloseTo(100, 9);
		expect(mises([50, 50, 50, 0, 0, 0])).toBeCloseTo(0, 9);
		expect(mises([0, 0, 0, 10, 0, 0])).toBeCloseTo(10 * Math.sqrt(3), 9);
		expect(maxPrincipal([-5, -7, -9, 0, 0, 0])).toBeCloseTo(-5, 9);
		expect(maxPrincipal([0, 0, 0, 10, 0, 0])).toBeCloseTo(10, 9);
		expect(maxPrincipal([4, 4, 4, 0, 0, 0])).toBe(4);
	});
});

test('角のある空洞の内圧: 荷重の合計が 0 でもつり合いを見られ、最大は入り隅の近く。体積が変わりにくい材料でも解ける', () => {
	const s = box(30, 30, 30);
	const inner = box(10, 10, 10, [10, 10, 10]).out;
	for (let t = 0; t < 12; t++) s.tri(inner.slice(9 * t, 9 * t + 3) as P3, inner.slice(9 * t + 6, 9 * t + 9) as P3, inner.slice(9 * t + 3, 9 * t + 6) as P3);
	const { fine } = solve(s, { material: { ...material, nu: 0.49 }, supports: [fixed(0)], loads: Array.from({ length: 6 }, (_, i) => ({ kind: 'pressure' as const, face: face(12 + 2 * i), p: 10 })), cells: 1000 });
	expect(Math.hypot(...fine.load)).toBeLessThan(1e-6);
	expect(fine.imbalance).toBeLessThan(1e-3);
	expect(fine.singular).toBe('sharp');
	for (const v of fine.max.mises.at) expect(v).toBeGreaterThan(5);
}, 60_000);

describe('断る条件', () => {
	const bar = box(40, 10, 10);
	const ok: Partial<Cae3Request['model']> = { supports: [fixed(0)], loads: [force(2, [0, 0, -1])], cells: CAE3_LIMITS.cellsMin };
	const run = (soup: Soup, model: Partial<Cae3Request['model']>): Cae3Result => runCae3(request(soup, model));

	test('支えが無い・荷重が無い・面の番号が無い・材料が範囲の外・要素の数の上限の前後', () => {
		expect(run(bar, { ...ok, supports: [] })).toEqual({ ok: false, code: 'noSupport' });
		expect(run(bar, { ...ok, loads: [] })).toEqual({ ok: false, code: 'noLoad' });
		expect(run(bar, { ...ok, loads: [force(2, [0, 0, 0])] })).toEqual({ ok: false, code: 'noLoad' });
		expect(run(bar, { ...ok, loads: [force(12, [0, 0, 1])] })).toEqual({ ok: false, code: 'faceMissing' });
		expect(run(bar, { ...ok, material: { ...material, nu: 0.5 } })).toEqual({ ok: false, code: 'material' });
		expect(run(bar, { ...ok, cells: CAE3_LIMITS.cellsMin - 1 })).toEqual({ ok: false, code: 'tooMany' });
		expect(run(bar, { ...ok, cells: CAE3_LIMITS.cellsMax + 1 })).toEqual({ ok: false, code: 'tooMany' });
		expect(run(bar, ok).ok).toBe(true);
	}, 90_000);

	test('メモリに収まらない数なら、収まる最大の数に減らして解き、減らした数を返す', () => {
		const limits = CAE3_LIMITS as { memory: number };
		const before = limits.memory;
		const soup = bar.map(tilt().to);
		try {
			const full = run(soup, { ...ok, cells: 900 });
			if (!full.ok) throw new Error(full.code);
			expect(full.reduced).toBeUndefined();
			limits.memory = 47e6;
			const less = run(soup, { ...ok, cells: 900 });
			if (!less.ok) throw new Error(less.code);
			expect(less.stop).toBeNull();
			expect(less.coarse).not.toBeNull();
			expect(less.reduced).toBeGreaterThan(CAE3_LIMITS.cellsMin);
			expect(less.reduced).toBeLessThan(900);
			expect(less.solution.cells).toBeLessThanOrEqual(less.reduced!);
			expect(less.solution.cells).toBeGreaterThan(less.coarse!.cells);
			limits.memory = 20e6;
			expect(run(soup, { ...ok, cells: 900 })).toEqual({ ok: false, code: 'memory' });
		} finally {
			limits.memory = before;
		}
	}, 90_000);

	test('動いてしまう向き・開いた形は、解かずに理由を返す', () => {
		const seen: Cae3Progress[] = [];
		const free = runCae3(request(bar, { ...ok, supports: [fixed(0, 'normal')] }), p => seen.push(p));
		expect(free).toMatchObject({ ok: false, code: 'free' });
		expect(free.ok ? 0 : free.motions?.length).toBe(3);
		expect(seen).toEqual([]);
		const open = new Soup();
		open.out.push(...bar.out.slice(9));
		expect(run(open, ok)).toMatchObject({ ok: false, code: 'shape', detail: { code: 'open', count: 3 } });
	});

	test('進み具合は減らず、粗い格子の結果が 1 回届く', () => {
		const seen: Cae3Progress[] = [];
		const r = runCae3(request(bar, { ...ok, cells: 400 }), p => seen.push(p));
		expect(r.ok).toBe(true);
		for (let i = 1; i < seen.length; i++) expect(seen[i].p).toBeGreaterThanOrEqual(seen[i - 1].p);
		const partial = seen.filter(p => p.partial != null);
		expect(partial).toHaveLength(1);
		expect(partial[0].partial).toMatchObject({ coarse: null, stop: null });
		expect(partial[0].partial!.solution.cells).toBeLessThanOrEqual(200);
	}, 90_000);
});
