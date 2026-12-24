/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元 CAE の線形座屈（2026.12.0-mech.8）

import { describe, expect, test } from 'vitest';
import type { CaeModel, CaeTarget, Vec2 } from '@/utility/cae-model.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import { finalizeModel, orthoPreset, withOrtho } from '@/utility/cae-model.js';
import { CaeSolveError, GAUSS6, applyBoundary, assemble, elasticity, shape } from '@/utility/cae-fem.js';
import { solveBuckling } from '@/utility/cae-buckling.js';
import { buildMesh } from '@/utility/cae-mesh.js';
import { presetModel } from '@/utility/cae-presets.js';

const E = 200000;
const T = 10; // 板の厚さ [mm]

const edge = (i: number): CaeTarget => ({ kind: 'edge', i });
const vertex = (i: number): CaeTarget => ({ kind: 'vertex', i });

/** ν = 0 の鋼（はりの理論と比べるときに、支えの所でポアソン比の分だけ固くなるのを除く） */
function shapeModel(outline: Vec2[], extra: Partial<CaeModel>): CaeModel {
	const base = presetModel('cantilever', { l: 100, h: 10 }, 1)!;
	return finalizeModel({ ...base, material: { ...base.material, E, nu: 0 }, thickness: T, outline, supports: [], loads: [], ...extra });
}

/** 長さ L・高さ h の横に寝かせた柱。両端の辺は真ん中の点（頂点 2 と 5）で 2 つに分けてある */
const bar = (L: number, h: number, extra: Partial<CaeModel>) => shapeModel([[0, 0], [L, 0], [L, h / 2], [L, h], [0, h], [0, h / 2]], extra);
const push = (P: number): CaeModel['loads'] => [{ target: edge(1), fx: -P / 2, fy: 0 }, { target: edge(2), fx: -P / 2, fy: 0 }];
const pushLeft = (P: number): CaeModel['loads'] => [{ target: edge(4), fx: P / 2, fy: 0 }, { target: edge(5), fx: P / 2, fy: 0 }];
const clampLeft: CaeModel['supports'] = [{ target: edge(4), fix: 'xy' }, { target: edge(5), fix: 'xy' }];

const solve = (m: CaeModel, opts: Parameters<typeof solveBuckling>[2] = {}) => {
	const mesh = buildMesh(m, { maxNodes: 4000 });
	return { mesh, ...solveBuckling(m, mesh, opts) };
};

/**
 * せん断の変形を入れた、軸の力 P の柱の座屈荷重（自分で導いた式）。
 * はりの式 EI*θ'' + S(v' − θ) = 0 と S(v' − θ) − P v' = −R（S = GA·5/6、R は端の横の反力）から v' を消すと、
 * θ'' + k²θ = 一定、k² = P / (EI*(1 − P/S))。両端の条件から決まる kL を渡す関数 kL(P/S) が分かれば P が決まる。
 * 断面の回転による軸方向の変位 −yθ にも応力がかかるので、曲げの剛性は E·I でなく (E − P/A)·I になる
 */
function timoshenko(L: number, h: number, kL: (ps: number) => number, Ex = E, G = E / 2): number {
	const A = T * h;
	const I = T * h ** 3 / 12;
	const S = G * A * 5 / 6;
	let P = 0;
	for (let i = 0; i < 200; i++) {
		const pe = kL(P / S) ** 2 * (Ex - P / A) * I / L ** 2;
		P = pe / (1 + pe / S);
	}
	return P;
}

const cantilever = () => Math.PI / 2;
const pinned = () => Math.PI;
const fixedFixed = () => 2 * Math.PI;
/** 固定・ピン: tan kL = kL(1 − P/S) の、π と 3π/2 の間の根 */
const fixedPinned = (ps: number) => {
	let a = Math.PI; let b = 1.5 * Math.PI - 1e-9;
	for (let i = 0; i < 100; i++) {
		const c = (a + b) / 2;
		if (Math.tan(c) < c * (1 - ps)) a = c; else b = c;
	}
	return a;
};
const rel = (a: number, b: number) => Math.abs(a / b - 1);

describe('柱のオイラー荷重', () => {
	test('片持ち（細い柱と、せん断の効く太い柱）', () => {
		// せん断の補正は、細い柱で 0.1 %、太い柱で 4 % 効く
		for (const [L, h, tol] of [[1000, 50, 1e-3], [400, 100, 3e-3]]) {
			const r = solve(bar(L, h, { supports: clampLeft, loads: push(1000), meshSize: h / 4 }));
			expect(rel(r.modes[0].factor * 1000, timoshenko(L, h, cantilever))).toBeLessThan(tol);
			expect(r.modes.every(m => m.converged)).toBe(true);
			expect(r.modes).toHaveLength(3);
			// 確かめた範囲は、最小の倍率のすぐ手前まで
			expect(r.safeUpTo).toBeLessThan(r.modes[0].factor);
			expect(r.safeUpTo).toBeGreaterThan(0.99 * r.modes[0].factor);
		}
	});

	test('片持ちの 2 つ目・3 つ目は 3π/2・5π/2 の形', () => {
		const r = solve(bar(1000, 25, { supports: clampLeft, loads: push(1000), meshSize: 9 }));
		[0.5, 1.5, 2.5].forEach((c, i) => expect(rel(r.modes[i].factor * 1000, timoshenko(1000, 25, () => c * Math.PI))).toBeLessThan(2e-3));
	});

	test('両端ピン', () => {
		// 両端から押し合い、支えは真ん中の点で動きを止めるだけ
		const r = solve(bar(600, 40, { supports: [{ target: vertex(5), fix: 'xy' }, { target: vertex(2), fix: 'y' }], loads: [...push(1000), ...pushLeft(1000)], meshSize: 10 }));
		expect(rel(r.modes[0].factor * 1000, timoshenko(600, 40, pinned))).toBeLessThan(2e-3);
		// 形は sin。最大の変位が 1 で、長さの真ん中にある
		let max = 0; let at = 0;
		for (let n = 0; n < r.mesh.xy.length / 2; n++) {
			const v = Math.hypot(r.modes[0].shape[n * 2], r.modes[0].shape[n * 2 + 1]);
			if (v > max) { max = v; at = r.mesh.xy[n * 2]; }
		}
		expect(max).toBeCloseTo(1, 12);
		expect(Math.abs(at - 300)).toBeLessThan(15);
	});

	test('固定・ピン', () => {
		const r = solve(bar(600, 30, { supports: [...clampLeft, { target: vertex(2), fix: 'y' }], loads: push(1000), meshSize: 9 }));
		expect(rel(r.modes[0].factor * 1000, timoshenko(600, 30, fixedPinned))).toBeLessThan(3e-3);
		// せん断が無ければ 4.4934² に戻る
		expect(fixedPinned(0)).toBeCloseTo(4.493409, 5);
	});

	test('自重で座屈する柱は q·L³ = 7.8373·E·I（Greenhill）', () => {
		const m = shapeModel([[0, 0], [20, 0], [20, 1000], [0, 1000]], { supports: [{ target: edge(0), fix: 'xy' }], body: { ax: 0, ay: -9.80665, omega: 0, cx: 0, cy: 0 }, meshSize: 8 });
		const q = 7850e-12 * 9806.65 * 20 * T;
		const r = solve(m);
		expect(rel(r.modes[0].factor * q * 1000 ** 3, 7.8373 * E * T * 20 ** 3 / 12)).toBeLessThan(2e-3);
	});

	test('平面ひずみでは E/(1 − ν²)、直交異方性では軸の向きの E と G', () => {
		const load = { supports: clampLeft, loads: push(100), meshSize: 5 };
		const ps = bar(400, 16, { ...load, plane: 'strain' });
		ps.material.nu = 0.3;
		expect(rel(solve(ps).modes[0].factor * 100, timoshenko(400, 16, cantilever, E / 0.91, E / 2.6))).toBeLessThan(3e-3);
		const o = orthoPreset('cfrp');
		for (const [angle, Ex] of [[0, o.E1], [90, o.E2]]) {
			const r = solve(withOrtho(bar(400, 16, load), { ...o, angle }));
			expect(rel(r.modes[0].factor * 100, timoshenko(400, 16, cantilever, Ex, o.G12))).toBeLessThan(3e-3);
		}
	});
});

describe('荷重の倍率', () => {
	test('荷重を 10 倍にすると倍率は 1/10、逆にすると正と負が入れ替わる', () => {
		const at = (P: number) => solve(bar(300, 20, { supports: clampLeft, loads: push(P), meshSize: 8 }));
		const a = at(1000); const b = at(10000); const c = at(-1000);
		a.modes.forEach((m, i) => expect(rel(b.modes[i].factor * 10, m.factor)).toBeLessThan(1e-6));
		expect(rel(c.negative!, a.modes[0].factor)).toBeLessThan(1e-6);
		expect(c.negativeConverged).toBe(true);
	});

	test('引張だけの形は「座屈しない」。調べた上限を返す', () => {
		const r = solve(bar(300, 20, { supports: clampLeft, loads: push(-1000), meshSize: 8 }));
		expect(r.modes).toEqual([]);
		expect(r.safeUpTo).toBe(r.searchLimit);
		// 一様な引張の応力 P/A = 5 MPa なら、ひずみが 1 になる倍率は E/5
		expect(rel(r.searchLimit, E / 5)).toBeLessThan(1e-6);
		expect(rel(r.negative! * 1000, timoshenko(300, 20, cantilever))).toBeLessThan(2e-3);
	});

	test('要素の平均の応力から出したミーゼス応力は、一様な圧縮で P/A', () => {
		const r = solve(bar(300, 20, { supports: clampLeft, loads: push(1000), meshSize: 8 }));
		expect(r.elementMises).toHaveLength(r.mesh.tri.length / 6);
		for (const v of r.elementMises) expect(v).toBeCloseTo(5, 8);
		expect(r.maxElementMises).toBeCloseTo(5, 8);
	});

	test('進み具合は戻らず、1 で終わる', () => {
		const ps: number[] = [];
		solve(bar(300, 20, { supports: clampLeft, loads: push(1000), meshSize: 8 }), { onProgress: p => ps.push(p) });
		expect(ps.length).toBeGreaterThan(3);
		ps.forEach((p, i) => expect(p).toBeGreaterThan(i > 0 ? ps[i - 1] : 0));
		expect(ps[ps.length - 1]).toBe(1);
	});

	test('圧力・遠心力は断る。荷重や支えが無いときは静解析と同じ理由', () => {
		const m = bar(300, 20, { supports: clampLeft, loads: push(1000), meshSize: 8 });
		const mesh = buildMesh(m);
		expect(() => solveBuckling({ ...m, pressures: [{ target: edge(0), p: 1 }] }, mesh)).toThrow('follower load');
		expect(() => solveBuckling({ ...m, body: { ax: 0, ay: 0, omega: 10, cx: 0, cy: 0 } }, mesh)).toThrow('follower load');
		expect(() => solveBuckling({ ...m, loads: [] }, mesh)).toThrow(CaeSolveError);
		expect(() => solveBuckling({ ...m, supports: [] }, mesh)).toThrow(CaeSolveError);
	});
});

/** 対称な行列の、値 v より小さい固有値の数を返す関数。ハウスホルダー変換で三重対角にし、スツルムの列で数える */
function sturm(a: number[][]): (v: number) => number {
	const n = a.length;
	for (let k = 0; k < n - 2; k++) {
		let s = 0;
		for (let i = k + 1; i < n; i++) s += a[i][k] ** 2;
		if (s === 0) continue;
		const alpha = a[k + 1][k] > 0 ? -Math.sqrt(s) : Math.sqrt(s);
		const v = new Float64Array(n);
		for (let i = k + 1; i < n; i++) v[i] = a[i][k];
		v[k + 1] -= alpha;
		let vv = 0;
		for (let i = k + 1; i < n; i++) vv += v[i] ** 2;
		if (vv === 0) continue;
		// A ← HAH、H = 1 − 2vvᵀ/|v|²
		const w = a.map(row => { let c = 0; for (let j = k + 1; j < n; j++) c += row[j] * v[j]; return 2 * c / vv; });
		let vw = 0;
		for (let i = k + 1; i < n; i++) vw += v[i] * w[i];
		for (let i = 0; i < n; i++) w[i] -= v[i] * vw / vv;
		for (let i = k; i < n; i++) for (let j = k; j < n; j++) a[i][j] -= v[i] * w[j] + w[i] * v[j];
	}
	return x => {
		let count = 0; let q = 1;
		for (let i = 0; i < n; i++) {
			q = a[i][i] - x - (i > 0 ? a[i][i - 1] ** 2 / q : 0);
			if (q === 0) q = 1e-300;
			if (q < 0) count++;
		}
		return count;
	};
}

/**
 * 密な行列での別の解き方。K はコレスキー分解し、L⁻¹(−Kσ)L⁻ᵀ の固有値 μ から λ = 1/μ。
 * Kσ は、形状関数の微分から試験の中で組み立てる。戻り値は、正と負の λ の小さいほうから 3 つ、
 * いちばん小さい正の λ より大きさの小さい負の λ の数、形 φ のつり合いの残り |(K + λKσ)φ| / |Kφ|
 */
function denseSpectrum(m: CaeModel, mesh: CaeMesh, u: Float64Array): { positive: number[]; negative: number[]; crowd: number; residual: (lambda: number, shape: Float64Array) => number } {
	const asm = assemble(m, mesh, applyBoundary(m, mesh));
	const n = asm.nFree;
	const K = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => asm.k.get(i, j)));
	const G = Array.from({ length: n }, () => new Array<number>(n).fill(0));
	const d = elasticity(m.material.E, m.material.nu, m.plane);
	for (let e = 0; e < mesh.tri.length / 6; e++) {
		const nd = [...mesh.tri.subarray(e * 6, e * 6 + 6)];
		for (const [xi, eta, w] of GAUSS6) {
			const s = shape(xi, eta);
			const J = [0, 0, 0, 0];
			nd.forEach((v, k) => { J[0] += s.dxi[k] * mesh.xy[v * 2]; J[1] += s.dxi[k] * mesh.xy[v * 2 + 1]; J[2] += s.deta[k] * mesh.xy[v * 2]; J[3] += s.deta[k] * mesh.xy[v * 2 + 1]; });
			const det = J[0] * J[3] - J[1] * J[2];
			const grad = nd.map((_, k) => [(J[3] * s.dxi[k] - J[1] * s.deta[k]) / det, (J[0] * s.deta[k] - J[2] * s.dxi[k]) / det]);
			// 変位の勾配 H_ij = ∂u_i/∂x_j
			const H = [0, 0, 0, 0];
			nd.forEach((v, k) => { for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) H[i * 2 + j] += u[v * 2 + i] * grad[k][j]; });
			const sig = [d[0] * H[0] + d[1] * H[3], d[8] * (H[1] + H[2]), d[3] * H[0] + d[4] * H[3]];
			nd.forEach((va, a) => nd.forEach((vb, b) => {
				const g = w * det * m.thickness * (grad[a][0] * sig[0] * grad[b][0] + sig[1] * (grad[a][0] * grad[b][1] + grad[a][1] * grad[b][0]) + grad[a][1] * sig[2] * grad[b][1]);
				for (let c = 0; c < 2; c++) {
					const i = asm.map[va * 2 + c]; const j = asm.map[vb * 2 + c];
					if (i >= 0 && j >= 0) G[i][j] -= g;
				}
			}));
		}
	}
	const L = K.map(r => r.map(() => 0));
	for (let i = 0; i < n; i++) {
		for (let j = 0; j <= i; j++) {
			let s = K[i][j];
			for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
			L[i][j] = i === j ? Math.sqrt(s) : s / L[j][j];
		}
	}
	// 前進代入を行と列の両方に
	const half = (M: number[][]) => {
		const X = M.map(r => [...r]);
		for (let c = 0; c < n; c++) for (let i = 0; i < n; i++) { let s = X[i][c]; for (let k = 0; k < i; k++) s -= L[i][k] * X[k][c]; X[i][c] = s / L[i][i]; }
		return X;
	};
	const Y = half(G);
	const A = half(Y[0].map((_, j) => Y.map(r => r[j])));
	const count = sturm(A.map((r, i) => r.map((v, j) => (v + A[j][i]) / 2)));
	let bound = 0;
	for (const r of A) bound = Math.max(bound, r.reduce((c, v) => c + Math.abs(v), 0));
	/** 小さいほうから k 番目（0 から）の μ */
	const mu = (k: number) => {
		let lo = -bound; let hi = bound;
		for (let i = 0; i < 80; i++) {
			const c = (lo + hi) / 2;
			if (count(c) > k) hi = c; else lo = c;
		}
		return (lo + hi) / 2;
	};
	const nNeg = count(-1e-12 * bound);
	const nPos = n - count(1e-12 * bound);
	const positive = [0, 1, 2].filter(k => k < nPos).map(k => 1 / mu(n - 1 - k));
	return {
		positive,
		negative: [0, 1, 2].filter(k => k < nNeg).map(k => -1 / mu(k)),
		crowd: count(-1 / positive[0]),
		residual: (lambda, sh) => {
			const x = new Array<number>(n).fill(0);
			for (let i = 0; i < asm.map.length; i++) if (asm.map[i] >= 0) x[asm.map[i]] = sh[i];
			let r2 = 0; let k2 = 0;
			for (let i = 0; i < n; i++) {
				let k = 0; let g = 0;
				for (let j = 0; j < n; j++) { k += K[i][j] * x[j]; g += G[i][j] * x[j]; }
				r2 += (k - lambda * g) ** 2; k2 += k ** 2;
			}
			return Math.sqrt(r2 / k2);
		},
	};
}

/** 左の壁から、長い棒（P1 で引く）と短い棒（P2 で押す）が出た形。引く棒の負の倍率が、0 の近くにたくさん集まる */
const fork = (P1: number, P2: number, meshSize: number) => shapeModel(
	[[0, 0], [15, 0], [15, 5], [75, 5], [75, 13], [15, 13], [15, 26], [315, 26], [315, 30], [15, 30], [15, 35], [0, 35]],
	{ supports: [{ target: edge(11), fix: 'xy' }], loads: [{ target: edge(7), fx: P1, fy: 0 }, { target: edge(3), fx: -P2, fy: 0 }], meshSize });

describe('正の倍率を見落とさない', () => {
	test('負の倍率が多い形。全部の固有値を密な行列で解いた値と比べる', () => {
		const m = fork(1000, 50, 14);
		const r = solve(m);
		const ref = denseSpectrum(m, r.mesh, r.field.u);
		// いちばん小さい正の倍率より、大きさの小さい負の倍率が 10 個以上ある
		expect(ref.crowd).toBeGreaterThan(10);
		const inRange = ref.positive.filter(v => v <= r.searchLimit);
		expect(r.modes).toHaveLength(inRange.length);
		expect(inRange.length).toBeGreaterThan(0);
		r.modes.forEach((mode, i) => {
			expect(rel(mode.factor, inRange[i])).toBeLessThan(1e-6);
			expect(mode.converged).toBe(true);
			expect(ref.residual(mode.factor, mode.shape)).toBeLessThan(1e-3);
		});
		expect(rel(r.negative!, ref.negative[0])).toBeLessThan(1e-6);
	});

	test('細かいメッシュでも、押す棒のオイラー荷重を見つける', () => {
		const r = solve(fork(1000, 50, 4));
		// 根元は幅 15 mm の帯なので、固定よりいくらかやわらかい
		const p = timoshenko(60, 8, cantilever);
		expect(r.modes[0].converged).toBe(true);
		expect(r.modes[0].factor * 50 / p).toBeGreaterThan(0.75);
		expect(r.modes[0].factor * 50 / p).toBeLessThan(1);
		expect(r.negative!).toBeLessThan(r.modes[0].factor / 1000);
	});

	test('曲げのはりは正と負の両方。全部の固有値を密な行列で解いた値と比べる', () => {
		const m = bar(120, 12, { supports: clampLeft, loads: [{ target: edge(1), fx: 0, fy: -50 }, { target: edge(2), fx: 0, fy: -50 }], meshSize: 6 });
		m.material.nu = 0.3;
		const r = solve(m);
		const ref = denseSpectrum(m, r.mesh, r.field.u);
		r.modes.forEach((mode, i) => expect(rel(mode.factor, ref.positive[i])).toBeLessThan(1e-6));
		expect(r.modes).toHaveLength(3);
		expect(rel(r.negative!, ref.negative[0])).toBeLessThan(1e-6);
		// 上下の対称な形なので、荷重を逆にしてもほぼ同じ（違いはメッシュの分）
		expect(rel(r.negative!, r.modes[0].factor)).toBeLessThan(0.05);
	});

	test('同じ柱が 6 本あれば、同じ倍率が 6 つ。重なった倍率も抜けない', () => {
		// 1 本分のメッシュを、つながりなしで 6 つ並べる（まったく同じ固有値が 6 つずつになる）
		const copies = 6;
		const m = bar(100, 8, { supports: clampLeft, loads: push(1000), meshSize: 4 });
		const a = buildMesh(m, { maxNodes: 4000 });
		const nn = a.xy.length / 2;
		const each = <T>(f: (offset: number) => T[]) => Array.from({ length: copies }, (_, c) => f(c * nn)).flat();
		const mesh: CaeMesh = {
			...a,
			xy: Float64Array.from(each(() => [...a.xy])),
			tri: Int32Array.from(each(o => [...a.tri].map(v => v + o))),
			edgeNodes: a.edgeNodes.map(list => each(o => list.map(v => v + o))),
			boundary: each(o => a.boundary.map(([p, q, r, k, i]): CaeMesh['boundary'][number] => [p + o, q + o, r + o, k, i])),
		};
		const many = { ...m, loads: push(1000 * copies) };
		const single = solveBuckling(m, a);
		const p = single.modes[0].factor;
		expect(rel(p * 1000, timoshenko(100, 8, cantilever))).toBeLessThan(2e-3);
		for (const count of [3, 6]) {
			const r = solveBuckling(many, mesh, { count });
			expect(r.modes).toHaveLength(count);
			expect(r.complete).toBe(true);
			for (const v of r.modes) {
				expect(v.converged).toBe(true);
				expect(rel(v.factor, p)).toBeLessThan(1e-6);
			}
		}
	});

	test('幅の大きい板で端の角の応力が高くても、値と印がそろう', () => {
		const m = bar(80, 80, { supports: clampLeft, loads: [{ target: vertex(2), fx: 300, fy: -1000 }], meshSize: 14 });
		m.material.nu = 0.3;
		const r = solve(m);
		const ref = denseSpectrum(m, r.mesh, r.field.u);
		r.modes.forEach((mode, i) => expect(rel(mode.factor, ref.positive[i])).toBeLessThan(1e-6));
		expect(rel(r.negative!, ref.negative[0])).toBeLessThan(1e-6);
		expect(r.modes.every(v => v.converged) && r.negativeConverged).toBe(true);
	});
});

describe('骨組と熱応力', () => {
	test('門形の枠（柱の根元を固定）の横に倒れる座屈', () => {
		// 柱の高さ H、はりの長さ B（中心線の長さ）、幅 h はみな同じ。はりは S 字に曲がり、節点の回転を 6EI/B で止める。
		// 柱の式 EI·v'' = P(δ − v) − M と M = (6EI/B)·θ から、tan kH = −kB/6（π/2 < kH < π）
		const h = 8; const H = 400; const B = 300;
		const y = H + h / 2;
		const m = shapeModel([[0, 0], [h, 0], [h, y - h], [B, y - h], [B, 0], [B + h, 0], [B + h, y], [B, y], [h, y], [0, y]], {
			supports: [{ target: edge(0), fix: 'xy' }, { target: edge(4), fix: 'xy' }],
			loads: [{ target: edge(6), fx: 0, fy: -1000 }, { target: edge(8), fx: 0, fy: -1000 }],
			meshSize: 4,
		});
		let a = Math.PI / 2 + 1e-9; let b = Math.PI;
		for (let i = 0; i < 100; i++) {
			const c = (a + b) / 2;
			if (Math.tan(c) < -c * B / H / 6) a = c; else b = c;
		}
		const p = (a / H) ** 2 * E * T * h ** 3 / 12;
		const r = solve(m);
		expect(r.modes[0].converged).toBe(true);
		// 角の部分は中心線のはりより固いので、いくらか高めに出る
		expect(r.modes[0].factor * 1000 / p).toBeGreaterThan(1);
		expect(r.modes[0].factor * 1000 / p).toBeLessThan(1.03);
	});

	const hot = (extra: Partial<CaeModel>) => bar(400, 12, { supports: [...clampLeft, { target: edge(1), fix: 'xy' }, { target: edge(2), fix: 'xy' }], meshSize: 5, ...extra });

	test('両端を止めた柱の温度上昇。倍率 × ΔT × EαA = オイラー荷重', () => {
		const m = hot({ dT: 20 });
		const p = timoshenko(400, 12, fixedFixed);
		const r = solve(m);
		expect(rel(r.modes[0].factor * 20 * E * m.material.alpha * 12 * T, p)).toBeLessThan(3e-3);
		// 冷やすと引張なので座屈しない
		const cold = solve(hot({ dT: -20 }));
		expect(cold.modes).toEqual([]);
		expect(rel(cold.negative!, r.modes[0].factor)).toBeLessThan(1e-6);
	});

	test('節点ごとの温度では、一様な ΔT を使わず、長さの平均の温度で決まる', () => {
		const m = hot({ dT: 20 });
		const r = solve(m);
		const temp = Float64Array.from({ length: r.mesh.xy.length / 2 }, (_, n) => 40 * r.mesh.xy[n * 2] / 400);
		const g = solveBuckling({ ...m, dT: 999 }, r.mesh, { temp });
		expect(rel(g.modes[0].factor, r.modes[0].factor)).toBeLessThan(2e-3);
	});

	test('自由に伸びる形では、丸めの誤差の応力を座屈にしない', () => {
		const r = solve(bar(200, 20, { supports: [{ target: vertex(5), fix: 'xy' }, { target: vertex(2), fix: 'y' }], dT: 50, meshSize: 8 }));
		expect(r.modes).toEqual([]);
		expect(r.negative).toBeNull();
		expect(Number.isFinite(r.safeUpTo)).toBe(true);
		// 細長い形・平面ひずみ
		for (const plane of ['stress', 'strain'] as const) {
			const long = solve(bar(1000, 4, { plane, supports: [{ target: vertex(5), fix: 'xy' }, { target: vertex(2), fix: 'y' }], dT: 50, meshSize: 8 }));
			expect(long.modes).toEqual([]);
			expect(long.negative).toBeNull();
		}
		// 荷重が全部、止めた辺にかかるとき（どこも変形しない）も同じ
		const z = solve(bar(200, 20, { supports: clampLeft, loads: pushLeft(1000), meshSize: 8 }));
		expect(z.modes).toEqual([]);
		expect(z.complete).toBe(true);
		expect(z.safeUpTo).toBe(z.searchLimit);
	});
});
