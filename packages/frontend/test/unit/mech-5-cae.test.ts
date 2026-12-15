/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した 2 次元の CAE（mech.5）の芯の試験。理論の値と比べる

import { describe, expect, test } from 'vitest';
import { CAE_MATERIALS, checkGeometry, normalizeOrientation, validateCaeModel } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import { buildMesh, delaunay } from '@/utility/cae-mesh.js';
import { presetModel } from '@/utility/cae-presets.js';
import { solveBanded, solveDense } from '@/utility/mech-linear.js';
import { CaeSolveError, applyBoundary, optimizeTopology, solveModes, solveStatic } from '@/utility/cae-fem.js';

function base(extra: Partial<CaeModel>): CaeModel {
	return {
		type: 'mech-cae',
		version: 1,
		outline: [[0, 0], [100, 0], [100, 10], [0, 10]],
		holes: [],
		supports: [],
		loads: [],
		material: CAE_MATERIALS.steel,
		thickness: 1,
		plane: 'stress',
		dT: 0,
		meshSize: null,
		...extra,
	};
}

// 辺の番号: 0 が下、1 が右、2 が上、3 が左（反時計回り）
const cantilever = (meshSize: number | null = 2.5) => base({
	supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }],
	loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -100 }],
	meshSize,
});

describe('メッシュ', () => {
	test('ドロネー分割: 正方形の 4 点は 2 つの三角形', () => {
		expect(delaunay([[0, 0], [1, 0], [1, 1], [0, 1]]).length).toBe(2);
	});

	test('面積が形の面積に一致し、境界の節点がそろう', () => {
		const m = base({ holes: [{ x: 50, y: 5, r: 3 }], meshSize: 2 });
		const mesh = buildMesh(m);
		let area = 0;
		const ne = mesh.tri.length / 6;
		for (let e = 0; e < ne; e++) {
			const [a, b, c] = [mesh.tri[e * 6], mesh.tri[e * 6 + 1], mesh.tri[e * 6 + 2]];
			const x = (i: number) => mesh.xy[i * 2];
			const y = (i: number) => mesh.xy[i * 2 + 1];
			const ar = ((x(b) - x(a)) * (y(c) - y(a)) - (x(c) - x(a)) * (y(b) - y(a))) / 2;
			expect(ar).toBeGreaterThan(0);
			area += ar;
		}
		// 穴は多角形で近似するので、円の面積より少し小さく引かれる
		expect(area).toBeGreaterThan(1000 - Math.PI * 9 - 0.5);
		expect(area).toBeLessThan(1000 - Math.PI * 9 + 0.5);
		expect(mesh.edgeNodes[1].length).toBeGreaterThanOrEqual(3);
		expect(mesh.holeNodes[0].length).toBeGreaterThanOrEqual(32);
	});

	test('節点が多すぎるなら止める', () => {
		expect(() => buildMesh(base({ meshSize: 0.05 }), { maxNodes: 4000 })).toThrow();
	});
});

describe('メッシュの境界が抜けない', () => {
	// 細く深い切欠き・細い腕の L 字は、境界を拘束しないドロネー分割だと境界の線分が残らないことがある（mech.5 の審査）。
	// 線分を分けて作り直すので、閉じた境界の線分の数 = 境界の隅の節点の数（抜けた線分があると少なくなる）
	const shapes: [string, Record<string, number>][] = [
		['notch', { w: 200, h: 100, d: 35, r: 0.5 }],
		['notch', { w: 200, h: 100, d: 10, r: 1 }],
		['notch', { w: 200, h: 100, d: 20, r: 0.5 }],
		['l-bracket', { a: 200, b: 2 }],
		['plate-hole', { w: 200, h: 100, r: 44 }],
	];
	for (const [preset, dims] of shapes) {
		test(`${preset} ${JSON.stringify(dims)}`, () => {
			const m = presetModel(preset as never, dims, 1000)!;
			const mesh = buildMesh(m);
			const ends = new Set<number>();
			for (const [a, , b] of mesh.boundary) { ends.add(a); ends.add(b); }
			expect(mesh.boundary.length).toBe(ends.size);
			// 外形の辺は全部、節点を持つ
			for (const nodes of mesh.edgeNodes) expect(nodes.length).toBeGreaterThanOrEqual(3);
		});
	}
	test('時計回りの外形でも作れる', () => {
		const m = presetModel('l-bracket', { a: 100, b: 20 }, 1000)!;
		const cw = { ...m, outline: [...m.outline].reverse() };
		expect(() => buildMesh(cw)).not.toThrow();
	});
});

describe('帯の連立方程式', () => {
	test('密に解いたものと同じ', () => {
		const n = 30;
		const a = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 4 + i * 0.1 : Math.abs(i - j) <= 3 ? -0.5 / (1 + Math.abs(i - j)) : 0)));
		const b = Array.from({ length: n }, (_, i) => Math.sin(i));
		const x1 = solveBanded(a, b, 3);
		const x2 = solveDense(a, b);
		for (let i = 0; i < n; i++) expect(x1[i]).toBeCloseTo(x2[i], 10);
	});
});

describe('静解析', () => {
	test('片持ちはりの先のたわみ（曲げ＋せん断のたわみ）', () => {
		const m = cantilever();
		const r = solveStatic(m, buildMesh(m));
		const { E, nu } = m.material;
		const I = 1 * 10 ** 3 / 12;
		const G = E / (2 * (1 + nu));
		const expected = 100 * 100 ** 3 / (3 * E * I) + 100 * 100 / (5 / 6 * G * 10);
		expect(r.maxDisp).toBeGreaterThan(expected * 0.97);
		expect(r.maxDisp).toBeLessThan(expected * 1.03);
		// 反力が荷重とつり合う
		expect(r.reaction[0]).toBeCloseTo(0, 3);
		expect(r.reaction[1]).toBeCloseTo(100, 3);
		// 根元の曲げ応力 M c / I = 100·100·5 / I = 600 MPa（根元の角は特異なので、ミーゼスは大きめに出る）
		expect(r.maxMises).toBeGreaterThan(600 * 0.9);
	});

	test('穴あき板の引張: 応力集中係数（Heywood の式 Ktn = 2 + (1 − d/W)³）', () => {
		const W = 100;
		const d = 20;
		const sigma = 100;
		const m = base({
			outline: [[0, 0], [200, 0], [200, W], [0, W]],
			holes: [{ x: 100, y: W / 2, r: d / 2 }],
			supports: [{ target: { kind: 'edge', i: 3 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }],
			loads: [{ target: { kind: 'edge', i: 1 }, fx: sigma * W, fy: 0 }],
		});
		const mesh = buildMesh(m);
		const r = solveStatic(m, mesh);
		const ktn = 2 + (1 - d / W) ** 3;
		const expected = ktn * sigma / (1 - d / W);
		expect(r.maxMises).toBeGreaterThan(expected * 0.9);
		expect(r.maxMises).toBeLessThan(expected * 1.1);
		// 最大は穴の上か下の縁
		const n = r.maxMisesNode;
		expect(Math.abs(mesh.xy[n * 2] - 100)).toBeLessThan(2);
		expect(Math.abs(Math.abs(mesh.xy[n * 2 + 1] - W / 2) - d / 2)).toBeLessThan(0.1);
	});

	test('熱応力: 両端を止めた棒は σ = −EαΔT（平面応力・横は自由）', () => {
		const m = base({
			supports: [{ target: { kind: 'edge', i: 3 }, fix: 'x' }, { target: { kind: 'edge', i: 1 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }],
			dT: 50,
			meshSize: 5,
		});
		const r = solveStatic(m, buildMesh(m));
		const { E, alpha } = m.material;
		const mid = [...r.sx].reduce((s, v) => s + v, 0) / r.sx.length;
		expect(mid).toBeCloseTo(-E * alpha * 50, 1);
		expect(r.maxMises).toBeCloseTo(E * alpha * 50, 1);
	});

	test('支えが足りなければ止める。支えが無い・荷重が無いも止める', () => {
		const m = base({ supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }], loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -1 }], meshSize: 5 });
		expect(() => solveStatic(m, buildMesh(m))).toThrow(CaeSolveError);
		const n = base({ loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -1 }], meshSize: 5 });
		expect(() => solveStatic(n, buildMesh(n))).toThrow(CaeSolveError);
		const o = base({ supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }], meshSize: 5 });
		expect(() => solveStatic(o, buildMesh(o))).toThrow(CaeSolveError);
	});

	test('ピン 1 つだけの支えは、ヤング率や材料によらず止める（丸めの誤差の符号に頼らない）', () => {
		for (const E of [200000, 206000, 68900, 2300, 1e6]) {
			for (const meshSize of [4, 5, 7]) {
				const m = base({ material: { ...CAE_MATERIALS.steel, E }, supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }], loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -1 }], meshSize });
				expect(() => solveStatic(m, buildMesh(m))).toThrow(CaeSolveError);
			}
		}
	});

	test('穴に掛けた荷重は、合計が指定の力になる', () => {
		const m = base({
			outline: [[0, 0], [60, 0], [60, 40], [0, 40]],
			holes: [{ x: 40, y: 20, r: 6 }],
			supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }],
			loads: [{ target: { kind: 'hole', i: 0 }, fx: 300, fy: -400 }],
			meshSize: 3,
		});
		const bc = applyBoundary(m, buildMesh(m));
		let fx = 0; let fy = 0;
		for (let i = 0; i < bc.force.length; i += 2) { fx += bc.force[i]; fy += bc.force[i + 1]; }
		expect(fx).toBeCloseTo(300, 6);
		expect(fy).toBeCloseTo(-400, 6);
	});
});

describe('固有振動', () => {
	test('片持ちはりの 1 次の振動数（オイラー・ベルヌーイ）', () => {
		const m = base({ outline: [[0, 0], [200, 0], [200, 10], [0, 10]], supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }], meshSize: 4 });
		const modes = solveModes(m, buildMesh(m), 2);
		const { E, rho } = m.material;
		const I = 10 ** 3 / 12;
		const A = 10;
		const rhoT = rho * 1e-12;
		const f1 = 1.875104 ** 2 / (2 * Math.PI) * Math.sqrt(E * I / (rhoT * A * 200 ** 4));
		expect(modes[0].freq).toBeGreaterThan(f1 * 0.95);
		expect(modes[0].freq).toBeLessThan(f1 * 1.03);
		const f2 = 4.694091 ** 2 / (2 * Math.PI) * Math.sqrt(E * I / (rhoT * A * 200 ** 4));
		expect(modes[1].freq).toBeGreaterThan(f2 * 0.93);
		expect(modes[1].freq).toBeLessThan(f2 * 1.03);
	});

	test('支えが無ければ剛体のモード（0 Hz）が 3 つ出る', () => {
		const m = base({ meshSize: 5 });
		const modes = solveModes(m, buildMesh(m), 4);
		expect(modes[0].freq).toBeLessThan(modes[3].freq * 1e-3);
		expect(modes[2].freq).toBeLessThan(modes[3].freq * 1e-3);
	});
});

describe('トポロジー最適化', () => {
	test('体積の割合が守られ、コンプライアンスが下がる', () => {
		const m = base({ outline: [[0, 0], [60, 0], [60, 20], [0, 20]], supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }], loads: [{ target: { kind: 'vertex', i: 1 }, fx: 0, fy: -100 }], meshSize: 2.5 });
		const steps: number[] = [];
		const last = optimizeTopology(m, buildMesh(m), { volFrac: 0.4, iterations: 20, onStep: s => steps.push(s.compliance) });
		expect(last.volume).toBeGreaterThan(0.38);
		expect(last.volume).toBeLessThan(0.42);
		expect(steps[steps.length - 1]).toBeLessThan(steps[0]);
	});
});

describe('モデルの JSON', () => {
	test('正しいものは通し、壊れたものは通さない', () => {
		const ok = cantilever();
		expect(validateCaeModel(JSON.parse(JSON.stringify(ok)))).not.toBeNull();
		expect(validateCaeModel({ ...ok, version: 2 })).toBeNull();
		expect(validateCaeModel({ ...ok, outline: [[0, 0], [1, 1]] })).toBeNull();
		expect(validateCaeModel({ ...ok, thickness: Number.NaN })).toBeNull();
		expect(validateCaeModel({ ...ok, material: { ...ok.material, nu: 0.5 } })).toBeNull();
		expect(validateCaeModel({ ...ok, loads: [{ target: { kind: 'edge', i: 9 }, fx: 0, fy: 1 }] })).toBeNull();
		expect(validateCaeModel({ ...ok, holes: [{ x: 500, y: 5, r: 1 }] })).toBeNull();
		// 自分と交わる外形
		expect(checkGeometry({ ...ok, outline: [[0, 0], [20, 0], [20, 10], [5, -5], [0, 10]] })).toBe('selfIntersect');
	});

	test('時計回りの外形は向きを直し、辺の番号も付け直す', () => {
		const cw = base({ outline: [[0, 10], [100, 10], [100, 0], [0, 0]], loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -1 }] });
		const n = normalizeOrientation(cw);
		// もとの辺 1 は (100,10)→(100,0) の右の辺
		const i = (n.loads[0].target as { i: number }).i;
		const a = n.outline[i];
		const b = n.outline[(i + 1) % 4];
		expect(a[0]).toBe(100);
		expect(b[0]).toBe(100);
	});
});
