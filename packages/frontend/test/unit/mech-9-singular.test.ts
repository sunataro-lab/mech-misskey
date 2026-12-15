/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の CAE の特異の判定（mech.9 の段 C で直したもの）の試験。
// 支えの足りなさは形から確かめて止め、正しい構造（細長い・直交異方性・抜けの多いトポロジー最適化・熱伝達だけの伝熱）は止めない

import { describe, expect, test } from 'vitest';
import { CAE_MATERIALS, orthoPreset, withOrtho } from '@/utility/cae-model.js';
import type { CaeHeat, CaeModel } from '@/utility/cae-model.js';
import { buildMesh } from '@/utility/cae-mesh.js';
import { CaeSolveError, applyBoundary, optimizeTopology, solveModes, solveStatic, supportsHoldRigid } from '@/utility/cae-fem.js';
import { solveHeat } from '@/utility/cae-heat.js';
import { SingularError, SparseSolver, SparseSym } from '@/utility/mech-linear.js';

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

function unstable(f: () => unknown): boolean {
	try {
		f();
		return false;
	} catch (err) {
		return err instanceof CaeSolveError && err.code === 'unstable';
	}
}

describe('支えが剛体の動きを止めているか（形だけで決める）', () => {
	// 頂点の番号: 0 (0,0)、1 (100,0)、2 (100,10)、3 (0,10)
	const cases: [string, CaeModel['supports'], boolean][] = [
		['ピン 1 つ', [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }], false],
		['ピンと、横に離れたローラー（y）', [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }, { target: { kind: 'vertex', i: 1 }, fix: 'y' }], true],
		['ピンと、真上のローラー（y）', [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }, { target: { kind: 'vertex', i: 3 }, fix: 'y' }], false],
		['ピンと、真上のローラー（x）', [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }, { target: { kind: 'vertex', i: 3 }, fix: 'x' }], true],
		['ローラー（y）2 つだけ', [{ target: { kind: 'vertex', i: 0 }, fix: 'y' }, { target: { kind: 'vertex', i: 1 }, fix: 'y' }], false],
		['辺を固定', [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }], true],
		['下の辺をローラー（y）、左下をピン', [{ target: { kind: 'edge', i: 0 }, fix: 'y' }, { target: { kind: 'vertex', i: 0 }, fix: 'xy' }], true],
		['水平な下の辺を x だけで支える', [{ target: { kind: 'edge', i: 0 }, fix: 'x' }], false],
		['水平な下の辺を x、左下を y', [{ target: { kind: 'edge', i: 0 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }], false],
	];
	for (const [name, supports, ok] of cases) {
		test(name, () => {
			const m = base({ supports, loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -1 }], meshSize: 5 });
			const mesh = buildMesh(m);
			expect(supportsHoldRigid(mesh, applyBoundary(m, mesh).fixed)).toBe(ok);
			expect(unstable(() => solveStatic(m, mesh))).toBe(!ok);
		});
	}

	test('穴の周りの支え: xy なら止まり、x だけなら止まらない', () => {
		for (const [fix, ok] of [['xy', true], ['x', false]] as const) {
			const m = base({ outline: [[0, 0], [60, 0], [60, 40], [0, 40]], holes: [{ x: 20, y: 20, r: 6 }], supports: [{ target: { kind: 'hole', i: 0 }, fix }], loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -1 }], meshSize: 3 });
			const mesh = buildMesh(m);
			expect(supportsHoldRigid(mesh, applyBoundary(m, mesh).fixed)).toBe(ok);
			expect(unstable(() => solveStatic(m, mesh))).toBe(!ok);
		}
	});

	test('細かいメッシュ（3,500 節点を超える）でも、ピン 1 つは止める', () => {
		const m = base({ outline: [[0, 0], [100, 0], [100, 40], [0, 40]], supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }], loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -1 }], meshSize: 2.2 });
		const mesh = buildMesh(m);
		expect(mesh.xy.length / 2).toBeGreaterThan(3500);
		expect(unstable(() => solveStatic(m, mesh))).toBe(true);
		expect(unstable(() => optimizeTopology(m, mesh, { iterations: 1 }))).toBe(true);
	}, 30000);

	test('固有振動は、ピン 1 つでも止めずに、剛体の回転を 0 Hz のモードとして出す', () => {
		const m = base({ supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }], meshSize: 5 });
		const modes = solveModes(m, buildMesh(m), 3);
		expect(modes[0].freq).toBeLessThan(1);
		expect(modes[1].freq).toBeGreaterThan(100);
	});
});

describe('分解の特異の判定（大きな行列）', () => {
	// 2,500 元の格子のラプラシアン（重みはばらばら）。定数のベクトルが零空間なので特異
	function laplacian(nx: number, ny: number, extra: number): SparseSym {
		const n = nx * ny;
		const a = new SparseSym(n);
		let seed = 7;
		const rand = () => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return 0.5 + seed / 2147483648;
		};
		const link = (i: number, j: number) => {
			const w = rand();
			a.add(i, i, w);
			a.add(j, j, w);
			a.add(i, j, -w);
			a.add(j, i, -w);
		};
		for (let y = 0; y < ny; y++) {
			for (let x = 0; x < nx; x++) {
				const i = y * nx + x;
				if (x + 1 < nx) link(i, i + 1);
				if (y + 1 < ny) link(i, i + nx);
				if (extra > 0) a.add(i, i, extra);
			}
		}
		return a;
	}

	test('特異な大きな行列は止める', () => {
		expect(() => new SparseSolver(laplacian(50, 50, 0))).toThrow(SingularError);
	}, 30000);

	test('対角に少し足して正定値にしたものは解ける', () => {
		const a = laplacian(50, 50, 1e-4);
		const s = new SparseSolver(a);
		const b = new Float64Array(2500).fill(1);
		const x = s.solve(b);
		// 一様な右辺には一様な解 x = 1 / 1e-4
		for (const v of x) expect(v).toBeCloseTo(1e4, 3);
	}, 30000);
});

describe('正しい構造は止めない', () => {
	test('細長い片持ち（L/H = 300）: 先端のたわみはおよそ PL³/(3EI)', () => {
		const L = 300;
		const m = base({ outline: [[0, 0], [L, 0], [L, 1], [0, 1]], supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }], loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -0.001 }], meshSize: 1 });
		const mesh = buildMesh(m);
		const r = solveStatic(m, mesh);
		const I = 1 / 12;
		const expected = 0.001 * L ** 3 / (3 * m.material.E * I);
		expect(r.maxDisp).toBeGreaterThan(expected * 0.85);
		expect(r.maxDisp).toBeLessThan(expected * 1.1);
	});

	test('繊維が 90° の直交異方性（E2 が小さい向きに曲げる片持ち）', () => {
		const c = orthoPreset('cfrp', 90);
		const m = withOrtho(base({ outline: [[0, 0], [200, 0], [200, 5], [0, 5]], supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }], loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -1 }], meshSize: 2 }), c);
		const r = solveStatic(m, buildMesh(m));
		expect(Number.isFinite(r.maxDisp)).toBe(true);
		expect(r.maxDisp).toBeGreaterThan(0);
	});

	test('抜けの多いトポロジー最適化（体積 10%）が最後まで回る', () => {
		const m = base({ outline: [[0, 0], [120, 0], [120, 40], [0, 40]], supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }], loads: [{ target: { kind: 'vertex', i: 1 }, fx: 0, fy: -100 }], meshSize: 3 });
		const step = optimizeTopology(m, buildMesh(m), { volFrac: 0.1, iterations: 40 });
		expect(step.iteration).toBe(40);
		expect(Number.isFinite(step.compliance)).toBe(true);
		expect(step.volume).toBeCloseTo(0.1, 1);
	}, 60000);

	test('熱伝達だけで冷やす伝熱（熱伝達率 1 W/(m²·K)、銅の熱伝導率）', () => {
		const heat: CaeHeat = { k: 400, c: 385, T0: 20, bcs: [{ target: { kind: 'edge', i: 1 }, kind: 'conv', h: 1, Tinf: 20 }, { target: { kind: 'edge', i: 3 }, kind: 'flux', q: 100 }], time: null };
		const m = base({ outline: [[0, 0], [100, 0], [100, 2], [0, 2]], meshSize: 1, heat });
		const r = solveHeat(m, buildMesh(m));
		expect(Number.isFinite(r.maxT)).toBe(true);
		expect(r.maxT).toBeGreaterThan(20);
	});
});
