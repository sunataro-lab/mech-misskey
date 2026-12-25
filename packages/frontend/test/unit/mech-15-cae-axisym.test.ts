/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元 CAE の軸対称（2026.12.0-mech.8）。期待値は、厚肉円筒・球殻・回転円板などの理論解と、釣り合いから取る

import { describe, expect, test } from 'vitest';
import type { CaeModel, CaeTarget, Vec2 } from '@/utility/cae-model.js';
import { CAE_MATERIALS, axisTolerance, axisymProblem, checkGeometry, finalizeModel, isAxisym, modelVersion, onAxis, orthoPreset, validateCaeModel, withOrtho, withPlane } from '@/utility/cae-model.js';
import { insertVertex, setBody, setHeatBc, setLoad, setPressure, setSupport, thermalKey } from '@/utility/cae-edit.js';
import { CaeSolveError, applyBoundary, elasticity, optimizeTopology, solveModes, solveStatic } from '@/utility/cae-fem.js';
import type { CaeField } from '@/utility/cae-fem.js';
import { solveBuckling } from '@/utility/cae-buckling.js';
import { solveHeat } from '@/utility/cae-heat.js';
import { boreTooCoarse, buildMesh } from '@/utility/cae-mesh.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import { estimateError, sharpCorners } from '@/utility/cae-adapt.js';
import { meshFingerprint, safetyFactor } from '@/utility/cae-export.js';
import { CAE_ANALYSES, analysisProblem, parseCaeMfm, presetDefaults, presetOrthoProblem, presetSource, readPressure } from '@/utility/cae-presets.js';
import type { CaeAnalysis } from '@/utility/cae-presets.js';
import { runCae } from '@/utility/cae-run.js';

const G = 9.80665;
const steel = CAE_MATERIALS.steel;
const { E, nu, alpha } = steel;
const edge = (i: number): CaeTarget => ({ kind: 'edge', i });
const vertex = (i: number): CaeTarget => ({ kind: 'vertex', i });

/** 半断面が長方形（r = a〜b、z = 0〜l）の回転体。辺 0 が下、1 が外、2 が上、3 が内（a = 0 なら軸の上） */
function solid(a: number, b: number, l: number, extra: Partial<CaeModel> = {}): CaeModel {
	return finalizeModel({
		type: 'mech-cae',
		version: 1,
		outline: [[a, 0], [b, 0], [b, l], [a, l]],
		holes: [],
		supports: [{ target: edge(0), fix: 'y' }],
		loads: [],
		material: steel,
		thickness: 7,
		plane: 'axisym',
		dT: 0,
		meshSize: null,
		...extra,
	});
}

function sum(force: Float64Array): [number, number] {
	let r = 0; let z = 0;
	for (let i = 0; i < force.length; i += 2) { r += force[i]; z += force[i + 1]; }
	return [r, z];
}

function solve(m: CaeModel, temp: Float64Array | null = null): { mesh: CaeMesh; f: CaeField } {
	expect(checkGeometry(m)).toBe('ok');
	const mesh = buildMesh(m, { maxNodes: 6000 });
	return { mesh, f: solveStatic(m, mesh, undefined, temp) };
}

/** 全部の節点で、値と理論の差の最大 */
function worst(mesh: CaeMesh, value: ArrayLike<number>, theory: (r: number, z: number) => number, stride = 1, offset = 0): number {
	let w = 0;
	for (let n = 0; n < mesh.xy.length / 2; n++) w = Math.max(w, Math.abs(value[n * stride + offset] - theory(mesh.xy[n * 2], mesh.xy[n * 2 + 1])));
	return w;
}

/** 原点を中心とする 4 分の 1 の円弧の点（r 軸の上から z 軸の上まで） */
function arc(r: number, segs: number): Vec2[] {
	return Array.from({ length: segs + 1 }, (_, k): Vec2 => {
		const th = Math.PI / 2 * k / segs;
		return k === 0 ? [r, 0] : k === segs ? [0, r] : [r * Math.cos(th), r * Math.sin(th)];
	});
}

describe('厚肉円筒（ラメの式）', () => {
	test('内圧: σr・σθ・変位が合い、反力は 0', () => {
		const [ri, ro, p] = [50, 100, 10];
		const { mesh, f } = solve(parseCaeMfm('cylinder ri=50 ro=100 pin=10')!.model);
		const A = p * ri ** 2 / (ro ** 2 - ri ** 2);
		const B = A * ro ** 2;
		// 節点の応力は要素の値の平均なので、いちばん急な内面でも 1 % 以内
		expect(worst(mesh, f.st!, r => A + B / r ** 2)).toBeLessThan(0.01 * p);
		expect(worst(mesh, f.sx, r => A - B / r ** 2)).toBeLessThan(0.02 * p);
		expect(worst(mesh, f.sy, () => 0)).toBeLessThan(0.01 * p);
		expect(worst(mesh, f.txy, () => 0)).toBeLessThan(0.01 * p);
		// 端が自由なので σz = 0。u_r = [(1−ν)A r + (1+ν)B/r]/E、u_z = −2νA z/E
		const u = (r: number) => ((1 - nu) * A * r + (1 + nu) * B / r) / E;
		expect(worst(mesh, f.u, u, 2, 0)).toBeLessThan(1e-3 * u(ri));
		expect(worst(mesh, f.u, (_, z) => -2 * nu * A * z / E, 2, 1)).toBeLessThan(1e-3 * u(ri));
		// 内面のミーゼス応力（σr = −p、σθ = 5p/3、σz = 0）
		expect(Math.abs(f.maxMises / (p * Math.sqrt(1 + 25 / 9 + 5 / 3)) - 1)).toBeLessThan(0.01);
		expect(mesh.xy[f.maxMisesNode * 2]).toBeCloseTo(ri, 9);
		expect(f.reaction[0]).toBe(0);
		expect(f.reaction[1]).toBeCloseTo(0, 6);
	});

	test('板の厚さは効かない', () => {
		const m = parseCaeMfm('cylinder')!.model;
		const mesh = buildMesh(m);
		expect(solveStatic({ ...m, thickness: 123 }, mesh)).toEqual(solveStatic(m, mesh));
	});

	test('内面を押す半径方向の荷重（1 周で足した大きさ）は、同じ大きさの圧力と同じ', () => {
		const [a, b, l, p] = [30, 45, 20, 4];
		const q = solve(solid(a, b, l, { pressures: [{ target: edge(3), p }] }));
		const F = p * 2 * Math.PI * a * l;
		const w = solve(solid(a, b, l, { loads: [{ target: edge(3), fx: F, fy: 0 }] }));
		for (let i = 0; i < q.f.u.length; i++) expect(Math.abs(q.f.u[i] - w.f.u[i])).toBeLessThan(1e-12);
	});

	test('半径の比が上限の 10 でも、内面のミーゼス応力は 3 %、周方向の応力は 8 % 以内', () => {
		const { mesh, f } = solve(parseCaeMfm('cylinder ri=10 ro=100 pin=10')!.model);
		const st = 10 * (100 ** 2 + 10 ** 2) / (100 ** 2 - 10 ** 2);
		for (const n of mesh.edgeNodes[3]) expect(Math.abs(f.st![n] / st - 1)).toBeLessThan(0.08);
		expect(Math.abs(f.maxMises / Math.sqrt(st ** 2 + 100 + st * 10) - 1)).toBeLessThan(0.03);
	});
});

describe('中実の円柱', () => {
	test('一様な引張: σz = F/πR²、ほかは 0。軸の上も同じ', () => {
		const [R, l, F] = [20, 50, 1e5];
		const { mesh, f } = solve(solid(0, R, l, { loads: [{ target: edge(2), fx: 0, fy: F }] }));
		const s = F / (Math.PI * R ** 2);
		expect(worst(mesh, f.sy, () => s)).toBeLessThan(1e-7 * s);
		for (const v of [f.sx, f.txy, f.st!]) expect(worst(mesh, v, () => 0)).toBeLessThan(1e-7 * s);
		expect(worst(mesh, f.u, r => -nu * s / E * r, 2, 0)).toBeLessThan(1e-9 * s);
		expect(worst(mesh, f.u, (_, z) => s / E * z, 2, 1)).toBeLessThan(1e-9 * s);
		expect(f.reaction[1]).toBeCloseTo(-F, 4);
		expect(mesh.edgeNodes[3].length).toBeGreaterThan(3);
		for (const n of mesh.edgeNodes[3]) expect(f.u[n * 2]).toBe(0);
		expect(safetyFactor(solid(0, R, l), f)[0]).toBeCloseTo(steel.sy / s, 6);
	});

	test('外からの圧力: σr = σθ = −p で、軸の上でも σθ = σr', () => {
		const { mesh, f } = solve(solid(0, 30, 30, { pressures: [{ target: edge(1), p: 6 }] }));
		for (const v of [f.sx, f.st!]) expect(worst(mesh, v, () => -6)).toBeLessThan(1e-6);
		expect(worst(mesh, f.sy, () => 0)).toBeLessThan(1e-6);
	});

	test('まわり全部に同じ圧力をかけると、どこでも静水圧', () => {
		const { mesh, f } = solve(solid(0, 30, 40, { pressures: [0, 1, 2].map(i => ({ target: edge(i), p: 5 })) }));
		for (const v of [f.sx, f.sy, f.st!]) expect(worst(mesh, v, () => -5)).toBeLessThan(1e-6);
		expect(f.maxMises).toBeLessThan(1e-6);
	});

	test('軸の上の頂点への軸方向の荷重は使え、反力と釣り合う', () => {
		const { f } = solve(solid(0, 30, 40, { loads: [{ target: vertex(3), fx: 0, fy: -800 }] }));
		expect(f.reaction[1]).toBeCloseTo(800, 5);
	});
});

describe('球殻と、輪の形の空洞', () => {
	test('内圧を受ける厚い球殻の応力と変位', () => {
		const [a, b, p] = [40, 80, 10];
		const segs = 48;
		const outer = arc(b, segs);
		const outline = [...outer, ...arc(a, segs).reverse()];
		// 辺: 外の円弧 0〜47、軸の上の 48、内の円弧 49〜96、下の 97
		const m = solid(0, 1, 1, {
			outline,
			supports: [{ target: edge(outline.length - 1), fix: 'y' }],
			// 荷重の数の上限を超えるので、ここでは checkGeometry を通すだけで、ファイルにはしない
			pressures: Array.from({ length: segs }, (_, k) => ({ target: edge(segs + 1 + k), p })),
		});
		const { mesh, f } = solve(m);
		// σr = A − 2B/R³、σt = A + B/R³（A = p a³/(b³−a³)、B = A b³/2）
		const A = p * a ** 3 / (b ** 3 - a ** 3);
		const B = A * b ** 3 / 2;
		const u = (R: number) => ((1 - 2 * nu) * A * R + (1 + nu) * B / R ** 2) / E;
		let checked = 0;
		for (let n = 0; n < mesh.xy.length / 2; n++) {
			const [r, z] = [mesh.xy[n * 2], mesh.xy[n * 2 + 1]];
			const R = Math.hypot(r, z);
			expect(Math.abs(Math.hypot(f.u[n * 2], f.u[n * 2 + 1]) / u(R) - 1)).toBeLessThan(0.01);
			// 応力は、折れ線にした縁の角から離れた所で見る。周方向の応力は、どの向きでも σt
			if (R < a * 1.15 || R > b * 0.95) continue;
			checked++;
			expect(Math.abs(f.st![n] - (A + B / R ** 3))).toBeLessThan(0.03 * p);
		}
		expect(checked).toBeGreaterThan(200);
	});

	test('穴（輪の形の空洞）の圧力: 合力は 0、Σ F·x = 3pV', () => {
		const p = 10;
		const m = solid(0, 60, 60, { holes: [{ x: 30, y: 30, r: 8 }], pressures: [{ target: { kind: 'hole', i: 0 }, p }] });
		const mesh = buildMesh(m, { maxNodes: 6000 });
		const { force } = applyBoundary(m, mesh);
		// 発散定理: 縁の圧力の仕事 ∮ p n·x dA = 3 p V（V = 2πR·πr² は空洞の体積。押す向きは空洞の外向き）
		const V = 2 * Math.PI * 30 * Math.PI * 8 ** 2;
		let virial = 0;
		for (const n of mesh.holeNodes[0]) virial += force[n * 2] * mesh.xy[n * 2] + force[n * 2 + 1] * mesh.xy[n * 2 + 1];
		expect(virial / (3 * p * V)).toBeCloseTo(1, 3);
		expect(sum(force)[1]).toBeCloseTo(0, 6);
		const { f } = solve(m);
		expect(f.reaction[1]).toBeCloseTo(0, 5);
	});
});

describe('熱応力', () => {
	test('一様な温度差で自由に伸びれば、応力は 0', () => {
		for (const a of [0, 20]) {
			const { mesh, f } = solve(solid(a, 50, 30, { dT: 100 }));
			expect(f.maxMises).toBeLessThan(1e-6);
			expect(worst(mesh, f.u, r => alpha * 100 * r, 2, 0)).toBeLessThan(1e-10);
			expect(worst(mesh, f.u, (_, z) => alpha * 100 * z, 2, 1)).toBeLessThan(1e-10);
		}
	});

	test('熱伝導の温度で解いた厚肉円筒（両端を軸方向に止める）は、理論解と合う', () => {
		const [a, b, l] = [40, 80, 40];
		const m = solid(a, b, l, {
			supports: [{ target: edge(0), fix: 'y' }, { target: edge(2), fix: 'y' }],
			heat: { k: 50, c: 470, T0: 20, time: null, bcs: [{ target: edge(3), kind: 'temp', T: 120 }, { target: edge(1), kind: 'temp', T: 20 }] },
		});
		const mesh = buildMesh(m, { maxNodes: 6000 });
		const h = solveHeat(m, mesh);
		const dT = h.T.map(v => v - 20);
		const f = solveStatic(m, mesh, undefined, dT);
		const D = 100 / Math.log(b / a);
		const t = (r: number) => D * Math.log(b / r);
		// ∫ₐʳ ΔT ρ dρ（部分積分）
		const I = (r: number) => D * (r ** 2 / 2 * Math.log(b / r) - a ** 2 / 2 * Math.log(b / a) + (r ** 2 - a ** 2) / 4);
		const c = E * alpha / (1 - nu);
		const sr = (r: number) => c / r ** 2 * ((r ** 2 - a ** 2) / (b ** 2 - a ** 2) * I(b) - I(r));
		const st = (r: number) => c / r ** 2 * ((r ** 2 + a ** 2) / (b ** 2 - a ** 2) * I(b) + I(r) - t(r) * r ** 2);
		const sz = (r: number) => nu * (sr(r) + st(r)) - E * alpha * t(r);
		const scale = Math.abs(st(a));
		expect(scale).toBeGreaterThan(100);
		expect(worst(mesh, f.st!, st)).toBeLessThan(0.01 * scale);
		expect(worst(mesh, f.sx, sr)).toBeLessThan(0.01 * scale);
		expect(worst(mesh, f.sy, sz)).toBeLessThan(0.01 * scale);
	});
});

describe('熱伝導', () => {
	const ends = (a: number, b: number, l: number, bcs: NonNullable<CaeModel['heat']>['bcs'], time: number | null = null) =>
		solid(a, b, l, { heat: { k: 50, c: 470, T0: 20, time, bcs } });

	test('円筒の定常は対数の温度分布で、入る熱と出る熱が釣り合う', () => {
		const p = parseCaeMfm('cylinder ri=50 ro=100 mode=heat Th=150 Tc=30')!;
		expect(p.model.heat!.bcs).toEqual([{ target: edge(3), kind: 'temp', T: 150 }, { target: edge(1), kind: 'temp', T: 30 }]);
		const mesh = buildMesh(p.model, { maxNodes: 6000 });
		const h = solveHeat(p.model, mesh);
		expect(worst(mesh, h.T, r => 150 - 120 * Math.log(r / 50) / Math.log(2))).toBeLessThan(0.05);
		// Q = 2πkL ΔT/ln(ro/ri)、長さは 50 mm
		const Q = 2 * Math.PI * 50 * 0.05 * 120 / Math.log(2);
		expect(h.bcHeat[0]! / Q).toBeCloseTo(1, 4);
		expect(h.bcHeat[1]! / Q).toBeCloseTo(-1, 4);
		// 熱流束は Q/(2πrL)
		expect(worst(mesh, h.qx, r => Q / (2 * Math.PI * r * 1e-3 * 0.05))).toBeLessThan(0.02 * h.maxFlux);
	});

	test('外面が熱伝達のとき、熱抵抗の直列の式と合う', () => {
		const p = parseCaeMfm('cylinder ri=50 ro=100 mode=heat Th=150 htc=200 Tinf=25')!;
		expect(p.model.heat!.bcs[1]).toEqual({ target: edge(1), kind: 'conv', h: 200, Tinf: 25 });
		const h = solveHeat(p.model, buildMesh(p.model, { maxNodes: 6000 }));
		const Q = 125 / (Math.log(2) / (2 * Math.PI * 50 * 0.05) + 1 / (200 * 2 * Math.PI * 0.1 * 0.05));
		expect(h.bcHeat[1]! / Q).toBeCloseTo(-1, 4);
		expect(h.bcHeat[0]! / Q).toBeCloseTo(1, 4);
	});

	test('熱流束は、当てた面の 1 周分の面積をかけた熱になる', () => {
		const m = ends(10, 40, 30, [{ target: edge(2), kind: 'flux', q: 5000 }, { target: edge(0), kind: 'temp', T: 20 }]);
		const h = solveHeat(m, buildMesh(m));
		const Q = 5000 * Math.PI * (0.04 ** 2 - 0.01 ** 2);
		expect(h.bcHeat[0]! / Q).toBeCloseTo(1, 9);
		expect(h.bcHeat[1]! / Q).toBeCloseTo(-1, 6);
		// 上下に流れるだけなので、温度の差は q l/k
		expect(h.maxT - 20).toBeCloseTo(5000 * 0.03 / 50, 6);
	});

	test('非定常の中実の円柱: 熱容量と、薄い（ビオ数が小さい）ときの冷え方', () => {
		// 熱流束だけで温めると、平均の温度は Q t/(ρ c V) だけ上がる
		const heat = ends(0, 5, 10, [{ target: edge(1), kind: 'flux', q: 2e4 }], 30);
		const mesh = buildMesh(heat);
		const rise = 2e4 * 2 / (7850 * 470 * 0.005) * 30;
		const T = solveHeat(heat, mesh).T;
		// ビオ数にあたる q R/k = 2 K の範囲で一様
		for (const v of T) expect(Math.abs(v - 20 - rise)).toBeLessThan(2);
		// 熱伝達で冷やすと、T − T∞ = (T0 − T∞) (1 + Δt/τ)^−40（後退オイラー法、τ = ρcR/2h）
		const cool = ends(0, 5, 10, [{ target: edge(1), kind: 'conv', h: 20, Tinf: 120 }], 400);
		const tau = 7850 * 470 * 0.005 / (2 * 20);
		const theta = (1 + 10 / tau) ** -40;
		for (const v of solveHeat(cool, mesh).T) expect(Math.abs((v - 120) / (20 - 120) - theta)).toBeLessThan(2e-3);
	});

	test('非定常の中実の円柱: 表面の温度を急に変えたときの中心の温度（ベッセル関数の級数）', () => {
		const R = 0.02;
		const Fo = 0.2;
		const time = Fo * R ** 2 / (50 / (7850 * 470));
		const m = ends(0, 20, 20, [{ target: edge(1), kind: 'temp', T: 120 }], time);
		const mesh = buildMesh(m);
		const T = solveHeat(m, mesh).T;
		// J0 の零点と、そこでの J1 の値（数表）
		const zeros = [[2.404826, 0.519147], [5.520078, -0.340265], [8.653728, 0.271452]];
		const theta = zeros.reduce((s, [z, j1]) => s + 2 / (z * j1) * Math.exp(-z * z * Fo), 0);
		for (const n of mesh.edgeNodes[3]) expect(Math.abs((T[n] - 120) / (20 - 120) - theta)).toBeLessThan(0.015);
	});
});

describe('体積力', () => {
	const omega = 1000;
	const c = 7850e-12 * omega ** 2;

	test('薄い回転円板は、平面応力の理論解と合う（中実・穴あき）', () => {
		const disk = solve(solid(0, 100, 4, { body: { ax: 0, ay: 0, omega, cx: 0, cy: 0 }, supports: [{ target: vertex(0), fix: 'y' }], meshSize: 2 }));
		// 中心: σr = σθ = (3+ν)/8 ρω²R²
		const s0 = (3 + nu) / 8 * c * 100 ** 2;
		const n0 = disk.mesh.vertexNodes[3];
		expect(Math.abs(disk.f.sx[n0] / s0 - 1)).toBeLessThan(0.005);
		expect(Math.abs(disk.f.st![n0] / s0 - 1)).toBeLessThan(0.005);
		// 穴の縁: σθ = ρω²/4·[(3+ν)Ro² + (1−ν)Ri²]
		const ring = solve(solid(20, 100, 4, { body: { ax: 0, ay: 0, omega, cx: 0, cy: 0 }, supports: [{ target: vertex(0), fix: 'y' }], meshSize: 1.5 }));
		const s1 = c / 4 * ((3 + nu) * 100 ** 2 + (1 - nu) * 20 ** 2);
		for (const n of ring.mesh.edgeNodes[3]) expect(Math.abs(ring.f.st![n] / s1 - 1)).toBeLessThan(0.01);
		// 外の縁: σθ = ρω²/4·[(1−ν)Ro² + (3+ν)Ri²]
		const s2 = c / 4 * ((1 - nu) * 100 ** 2 + (3 + nu) * 20 ** 2);
		for (const n of ring.mesh.edgeNodes[1]) expect(Math.abs(ring.f.st![n] / s2 - 1)).toBeLessThan(0.01);
	});

	test('回転は z の向きの力を出さず、中心の z の値も効かない', () => {
		const at = (cy: number) => {
			const m = solid(0, 30, 30, { body: { ax: 0, ay: 0, omega, cx: 0, cy } });
			return applyBoundary(m, buildMesh(m)).force;
		};
		expect(Math.max(...at(0).filter((_, i) => i % 2 === 1).map(Math.abs))).toBe(0);
		expect(at(100)).toEqual(at(0));
	});

	test('自重の反力は 1 周分の重さ', () => {
		const { f } = solve(solid(10, 40, 100, { body: { ax: 0, ay: -G, omega: 0, cx: 0, cy: 0 } }));
		const w = 7850 * Math.PI * (0.04 ** 2 - 0.01 ** 2) * 0.1 * G;
		expect(f.reaction[1] / w).toBeCloseTo(1, 9);
	});
});

describe('反力と釣り合い', () => {
	test('斜めの面の圧力の軸方向の合力は、圧力 × 軸の向きから見た面積', () => {
		// 円すい台（下の半径 50、上の半径 20）。斜めの面（辺 1）を押すと、下向きに pπ(50² − 20²)
		const m = solid(0, 1, 1, { outline: [[0, 0], [50, 0], [20, 40], [0, 40]], pressures: [{ target: edge(1), p: 3 }] });
		const mesh = buildMesh(m, { maxNodes: 6000 });
		const F = 3 * Math.PI * (50 ** 2 - 20 ** 2);
		expect(sum(applyBoundary(m, mesh).force)[1] / F).toBeCloseTo(-1, 9);
		expect(solveStatic(m, mesh).reaction[1] / F).toBeCloseTo(1, 7);
	});

	test('時計回りの外形でも、圧力の向きは同じ', () => {
		const m = solid(20, 40, 30, { pressures: [{ target: edge(2), p: 3 }] });
		const cw: CaeModel = { ...m, outline: [...m.outline].reverse(), pressures: [{ target: edge(0), p: 3 }] };
		const f = (a: CaeModel) => sum(applyBoundary(a, buildMesh(a)).force)[1];
		expect(f(cw)).toBeCloseTo(f(m), 8);
		expect(f(m)).toBeCloseTo(-3 * Math.PI * (40 ** 2 - 20 ** 2), 8);
	});

	test('辺を分けても、圧力の合力は変わらない', () => {
		const m = solid(20, 40, 30, { pressures: [{ target: edge(2), p: 3 }] });
		const f = (a: CaeModel) => sum(applyBoundary(a, buildMesh(a)).force)[1];
		expect(f(insertVertex(m, 2))).toBeCloseTo(f(m), 8);
	});
});

describe('支え', () => {
	const pull = { loads: [{ target: edge(2), fx: 0, fy: 1000 }] };

	test('軸方向を止める支えが要り、それだけで足りる', () => {
		const run = (m: CaeModel) => runCae({ analysis: 'static', model: m });
		// 支えが無ければ、軸の上の節点を自動で止めていても「支えが無い」
		expect(run(solid(0, 20, 20, { ...pull, supports: [] }))).toEqual({ ok: false, code: 'noSupport' });
		expect(run(solid(0, 20, 20, { ...pull, supports: [{ target: edge(1), fix: 'x' }] }))).toEqual({ ok: false, code: 'unstable' });
		expect(run(solid(10, 20, 20, { ...pull, supports: [{ target: vertex(0), fix: 'y' }] })).ok).toBe(true);
		expect(run(solid(0, 20, 20))).toEqual({ ok: false, code: 'noLoad' });
	});
});

describe('軸対称にならないものを断る', () => {
	const base = solid(0, 50, 40, { holes: [{ x: 25, y: 20, r: 5 }] });
	const json = (m: CaeModel) => JSON.parse(JSON.stringify(m)) as unknown;
	test.each([
		['半径が負の頂点', { ...base, outline: [[-1, 0], [50, 0], [50, 40], [0, 40]] }, 'axisRadius'],
		['半径が負の側の穴', { ...base, outline: [[-50, 0], [50, 0], [50, 40], [-50, 40]], holes: [{ x: -25, y: 20, r: 5 }] }, 'axisRadius'],
		['直交異方性の材料', { ...base, ortho: orthoPreset('cfrp') }, 'axisOrtho'],
	] as [string, CaeModel, string][])('形: %s', (_, m, why) => {
		expect(axisymProblem(m)).toBe(why);
		expect(checkGeometry(m)).toBe(why);
		expect(runCae({ analysis: 'static', model: m })).toEqual({ ok: false, code: 'geometry' });
		expect(validateCaeModel(json({ ...finalizeModel(m), version: 3 }))).toBeNull();
		expect(axisymProblem({ ...m, plane: 'stress' })).toBeNull();
	});

	test.each([
		['穴への荷重', setLoad(base, { kind: 'hole', i: 0 }, 0, 10), 'static', 'axisHoleLoad'],
		['軸の上の頂点への半径方向の荷重', setLoad(base, vertex(0), 10, 0), 'static', 'axisLoad'],
		['軸の上の辺への荷重', setLoad(base, edge(3), 0, 10), 'static', 'axisLoad'],
		['軸の上の辺への圧力', setPressure(base, edge(3), 10), 'static', 'axisLoad'],
		['軸の上の辺で軸方向を止める支え', setSupport(base, edge(3), 'y'), 'static', 'axisSupport'],
		['半径の向きの加速度', setBody(base, { ax: 1 }), 'static', 'axisBody'],
		['中心が軸の上に無い回転', setBody(base, { omega: 10, cx: 5 }), 'static', 'axisBody'],
		['軸の上の辺の熱流束', setHeatBc(base, edge(3), { kind: 'flux', q: 100 }), 'heat', 'axisHeat'],
		['軸の上の辺の熱伝達', setHeatBc(base, edge(3), { kind: 'conv', h: 10, Tinf: 20 }), 'heat', 'axisHeat'],
		['軸の上の辺の温度', setHeatBc(base, edge(3), { kind: 'temp', T: 100 }), 'heat', 'axisHeat'],
		['軸の上の頂点の温度', setHeatBc(base, vertex(0), { kind: 'temp', T: 100 }), 'heat', 'axisHeat'],
	] as [string, CaeModel, CaeAnalysis, string][])('条件: %s は、それを使う計算でだけ断り、ファイルは開ける', (_, m, analysis, why) => {
		expect(analysisProblem(m, analysis)).toBe(why);
		expect(runCae({ analysis, model: m })).toEqual({ ok: false, code: why });
		expect(analysisProblem(m, analysis === 'static' ? 'heat' : 'static')).toBeNull();
		expect(validateCaeModel(json(finalizeModel(m)))).toEqual(finalizeModel(m));
		// 平面なら、同じ条件でも断らない
		expect(analysisProblem({ ...m, plane: 'stress' }, analysis)).toBeNull();
	});

	test('使えるものは断らない', () => {
		let ok = setLoad(base, vertex(0), 0, 10);
		ok = setLoad(ok, vertex(1), 10, 10);
		ok = setLoad(ok, edge(1), 10, 10);
		ok = setPressure(ok, { kind: 'hole', i: 0 }, 10);
		ok = setSupport(ok, edge(3), 'x');
		ok = setBody(ok, { ay: -G, omega: 10, cy: 7 });
		ok = setHeatBc(ok, vertex(1), { kind: 'temp', T: 100 });
		expect(checkGeometry(ok)).toBe('ok');
		for (const m of [ok, setBody(base, { cx: 5 })]) { // 回していなければ、中心は効かない
			expect(analysisProblem(m, 'static')).toBeNull();
			expect(analysisProblem(m, 'heat')).toBeNull();
		}
		expect(validateCaeModel(json(finalizeModel(ok)))).toEqual(finalizeModel(ok));
	});

	test('固有振動・位相最適化・座屈は、画面でも入口でも計算の中でも断る', () => {
		const m = solid(0, 20, 20, { loads: [{ target: edge(2), fx: 0, fy: -100 }] });
		for (const a of CAE_ANALYSES) {
			const want = a === 'static' || a === 'heat' ? null : 'axisymOnly';
			expect(analysisProblem(m, a)).toBe(want);
			if (want != null) expect(runCae({ analysis: a, model: m })).toEqual({ ok: false, code: want });
		}
		const mesh = buildMesh(m);
		expect(() => solveModes(m, mesh)).toThrow(CaeSolveError);
		expect(() => optimizeTopology(m, mesh)).toThrow(CaeSolveError);
		expect(() => solveBuckling(m, mesh)).toThrow();
	});

	test('形に比べてごく小さい半径は、軸の上とみなす', () => {
		const tol = axisTolerance(base);
		expect(tol).toBeCloseTo(50e-6, 12);
		const near: CaeModel = { ...solid(0, 50, 40, { loads: [{ target: edge(2), fx: 0, fy: 1e4 }] }), outline: [[1e-9, 0], [50, 0], [50, 40], [-1e-9, 40]] };
		expect(checkGeometry(near)).toBe('ok');
		expect(onAxis(near, edge(3))).toBe(true);
		const { mesh, f } = solve(near);
		const s = 1e4 / (Math.PI * 50 ** 2);
		expect(worst(mesh, f.sy, () => s)).toBeLessThan(1e-6 * s);
		expect(worst(mesh, f.st!, () => 0)).toBeLessThan(1e-6 * s);
		// 小さくても穴があれば、軸の上ではない
		expect(onAxis(solid(0.01, 50, 40), edge(3))).toBe(false);
	});
});

describe('version 3', () => {
	test('軸対称にすると 3、戻すと 1 か 2。行き来で変わらない', () => {
		const flat = parseCaeMfm('plate-hole')!.model;
		expect(flat.version).toBe(1);
		const m = withPlane(flat, 'axisym');
		expect(m.version).toBe(3);
		expect(isAxisym(m)).toBe(true);
		expect(withPlane(m, 'strain').version).toBe(1);
		expect(modelVersion({ plane: 'axisym' })).toBe(3);
		// 直交異方性の材料を付けると、平面応力に戻る
		const o = withOrtho(m, orthoPreset('cfrp'));
		expect([o.plane, o.version]).toEqual(['stress', 2]);
		const cyl = parseCaeMfm('cylinder')!.model;
		expect(validateCaeModel(JSON.parse(JSON.stringify(cyl)))).toEqual(cyl);
		for (const version of [1, 2, 4]) expect(validateCaeModel({ ...cyl, version })).toBeNull();
		// 体積力も圧力も無い軸対称も 3
		const plain = solid(0, 10, 10);
		expect(plain.version).toBe(3);
		expect(validateCaeModel(JSON.parse(JSON.stringify(plain)))).toEqual(plain);
		expect(validateCaeModel({ ...plain, plane: 'axi' })).toBeNull();
	});
});

describe('平面で解いた温度を、軸対称の応力に使わない', () => {
	const m = parseCaeMfm('cylinder mode=heat')!.model;
	const flat = withPlane(m, 'stress');

	test('編集ページの印は、軸対称かどうかで変わり、平面応力と平面ひずみでは変わらない', () => {
		expect(thermalKey(flat)).not.toBe(thermalKey(m));
		expect(thermalKey(flat)).toBe(thermalKey(withPlane(m, 'strain')));
		expect(thermalKey(setPressure(m, edge(1), 3))).toBe(thermalKey(m));
	});

	test('計算の入口でも、メッシュが同じでも断る', () => {
		const mesh = buildMesh(m, { maxNodes: 6000 });
		const T = solveHeat(m, mesh).T;
		const other = solveHeat(flat, mesh).T;
		// 平面なら直線、軸対称なら対数の分布なので、真ん中の温度が違う（60 と 53.2 °C）
		const mid = (t: Float64Array) => {
			let best = 0;
			for (let n = 0; n < t.length; n++) if (Math.hypot(mesh.xy[n * 2] - 75, mesh.xy[n * 2 + 1] - 25) < Math.hypot(mesh.xy[best * 2] - 75, mesh.xy[best * 2 + 1] - 25)) best = n;
			return t[best];
		};
		expect(Math.abs(mid(other) - mid(T))).toBeGreaterThan(5);
		expect(runCae({ analysis: 'static', model: m, temp: { dT: [...other], fingerprint: meshFingerprint(mesh, flat) } })).toEqual({ ok: false, code: 'tempMismatch' });
		expect(runCae({ analysis: 'static', model: m, temp: { dT: [...T], fingerprint: meshFingerprint(mesh, m) } }).ok).toBe(true);
	});
});

describe('細い中心の穴', () => {
	// 外圧 10 MPa、外半径 50。内面のミーゼスは σθ = −2p·ro²/(ro² − ri²)
	const bored = (ri: number, extra: Partial<CaeModel> = {}) => ({ ...solid(ri, 50, 30), pressures: [{ target: edge(1), p: 10 }], ...extra });
	const exact = (ri: number) => 20 * 2500 / (2500 - ri * ri);

	test('内面の応力が、初めのメッシュで 4 % 以内。粗いままのときは知らせる', () => {
		for (const ri of [2.5, 1, 0.5]) {
			const m = bored(ri);
			const r = runCae({ analysis: 'static', model: m });
			if (!r.ok || r.analysis !== 'static') throw new Error('static');
			expect(Math.abs(r.field.maxMises / exact(ri) - 1), `ri = ${ri}`).toBeLessThan(0.04);
			expect(boreTooCoarse(m, r.mesh), `ri = ${ri}`).toBe(false);
		}
		for (const ri of [0.1, 0.01]) {
			const m = bored(ri);
			expect(boreTooCoarse(m, buildMesh(m)), `ri = ${ri}`).toBe(true);
		}
		// 中実・平面では出さない
		expect(boreTooCoarse(solid(0, 50, 30), buildMesh(solid(0, 50, 30)))).toBe(false);
		expect(boreTooCoarse({ ...bored(0.01), plane: 'stress' }, buildMesh({ ...bored(0.01), plane: 'stress' }))).toBe(false);
	});

	test('自動の細分化では、0.1 mm の穴まで合い、それより細ければ知らせが残る', () => {
		for (const [ri, ok] of [[1, true], [0.1, true], [0.001, false]] as const) {
			const m = bored(ri);
			const r = runCae({ analysis: 'static', model: m, refine: true });
			if (!r.ok || r.analysis !== 'static') throw new Error('static');
			expect(r.mesh.xy.length / 2).toBeLessThanOrEqual(6000);
			expect(boreTooCoarse(m, r.mesh), `ri = ${ri}`).toBe(!ok);
			if (ok) expect(Math.abs(r.field.maxMises / exact(ri) - 1), `ri = ${ri}`).toBeLessThan(0.02);
		}
	}, 60_000);

	test('細長い管と深い穴も、要素の大きさを書かずに解ける（穴の面の細かさは、節点の数に収まるまで緩める）', () => {
		for (const [ri, ro, l, tol] of [[0.5, 2, 200, 0.04], [1, 5, 500, 0.06], [0.5, 1, 1000, 0.04], [0.1, 10, 1000, 0.4]] as const) {
			const m = solid(ri, ro, l, { pressures: [{ target: edge(1), p: 10 }] });
			const mises = 20 * ro * ro / (ro * ro - ri * ri);
			for (const refine of [false, true]) {
				const r = runCae({ analysis: 'static', model: m, refine });
				if (!r.ok || r.analysis !== 'static') throw new Error(`static: ${ri}-${ro}, ${l}`);
				const err = Math.abs(r.field.maxMises / mises - 1);
				expect(err, `${ri}-${ro}, ${l}, ${refine}`).toBeLessThan(tol);
				// 細分化で、初めの回より悪くならない（初めの回は、節点を残すために穴の面を粗めにする）
				if (r.adapt != null) expect(err).toBeLessThan(Math.abs(r.adapt.rounds[0].peak / mises - 1) + 0.005);
				// 1 割以上ずれるときは、必ず知らせる
				if (err > 0.1) expect(boreTooCoarse(m, r.mesh)).toBe(true);
			}
			expect(runCae({ analysis: 'heat', model: setHeatBc(setHeatBc(m, edge(1), { kind: 'temp', T: 20 }), edge(3), { kind: 'temp', T: 100 }) }).ok).toBe(true);
		}
	}, 60_000);

	test('要素の大きさを小さくすると、穴の面の応力は良くなる', () => {
		const err = (meshSize: number | null) => {
			const r = runCae({ analysis: 'static', model: bored(0.3, { meshSize }) });
			if (!r.ok || r.analysis !== 'static') throw new Error('static');
			return Math.abs(r.field.maxMises / exact(0.3) - 1);
		};
		const errs = [null, 2.5, 2].map(err);
		expect(errs[1]).toBeLessThan(errs[0]);
		expect(errs[2]).toBeLessThan(errs[1]);
	});

	test('細い穴のある長い軸でも、溝の底の応力は、短い軸と同じ値になる', () => {
		const shaft = (l: number, refine: boolean) => {
			// 外周の半円の溝（半径 5）。端から十分離れているので、長さで変わらないはず
			const arc = Array.from({ length: 23 }, (_, i): Vec2 => { const t = Math.PI * (i + 1) / 24; return [20 - 5 * Math.sin(t), l / 2 - 5 * Math.cos(t)]; });
			const outline: Vec2[] = [[1, 0], [20, 0], [20, l / 2 - 5], ...arc, [20, l / 2 + 5], [20, l], [1, l]];
			const r = runCae({ analysis: 'static', model: solid(1, 20, l, { outline, loads: [{ target: edge(outline.length - 2), fx: 0, fy: 1000 }] }), refine });
			if (!r.ok || r.analysis !== 'static') throw new Error('static');
			return { peak: r.field.maxMises, rounds: r.adapt?.rounds.length ?? 1 };
		};
		const short = shaft(100, true);
		for (const l of [200, 300]) {
			const long = shaft(l, true);
			expect(long.rounds).toBeGreaterThan(1);
			expect(Math.abs(long.peak / short.peak - 1), `L = ${l}`).toBeLessThan(0.03);
		}
	}, 60_000);
});

describe('誤差の目安と、自動の細分化', () => {
	test('応力が一様なら 0', () => {
		for (const m of [solid(0, 20, 30, { loads: [{ target: edge(2), fx: 0, fy: 1000 }] }), solid(0, 20, 20, { pressures: [{ target: edge(1), p: 3 }] }), solid(10, 20, 30, { dT: 50 })]) {
			const { mesh, f } = solve(m);
			expect(estimateError(m, mesh, f).eta).toBeLessThan(1e-6);
		}
	});

	test('厚肉円筒で、理論解との本当の誤差の 0.6〜1.3 倍に出る', () => {
		const [a, b, p] = [20, 100, 10];
		const A = p * a ** 2 / (b ** 2 - a ** 2);
		const B = A * b ** 2;
		for (const h of [12, 6, 3]) {
			const m = solid(a, b, 40, { pressures: [{ target: edge(3), p }], meshSize: h });
			const { mesh, f } = solve(m);
			// ひずみエネルギーの差（外力の仕事の差に等しい）: U = p × 内面の体積の増え /2
			const ua = ((1 - nu) * A * a + (1 + nu) * B / a) / E;
			const exact = p * 2 * Math.PI * a * 40 * ua;
			const { force } = applyBoundary(m, mesh);
			let work = 0;
			for (let i = 0; i < force.length; i++) work += force[i] * f.u[i];
			const real = Math.sqrt((exact - work) / exact);
			const ratio = estimateError(m, mesh, f).eta / real;
			expect(ratio).toBeGreaterThan(0.6);
			expect(ratio).toBeLessThan(1.3);
		}
	});

	test('細分化すると誤差の目安が減り、内面の応力が理論に近づく', () => {
		const r = runCae({ analysis: 'static', model: parseCaeMfm('cylinder ri=10 ro=100 pin=10')!.model, refine: true });
		if (!r.ok || r.analysis !== 'static') throw new Error('static');
		const rounds = r.adapt!.rounds;
		expect(rounds.length).toBeGreaterThan(1);
		for (let i = 1; i < rounds.length; i++) expect(rounds[i].eta).toBeLessThan(rounds[i - 1].eta);
		expect(r.adapt!.sharp).toEqual([]);
		// 内面のミーゼス応力（σr = −p、σθ = p(ro²+ri²)/(ro²−ri²)、σz = 0）
		const st = 10 * (100 ** 2 + 10 ** 2) / (100 ** 2 - 10 ** 2);
		const mises = Math.sqrt(st ** 2 + 100 + st * 10);
		expect(Math.abs(r.field.maxMises / mises - 1)).toBeLessThan(0.005);
	}, 60_000);

	test('軸の上の円すい形のくぼみの底は、鋭い入り隅とみなす', () => {
		// 上の面が軸に向かって 45° で下がる（折り返すと 90° のくぼみ）
		const pit = solid(0, 1, 1, { outline: [[0, 0], [40, 0], [40, 40], [20, 40], [0, 20]] });
		expect(sharpCorners(pit)).toEqual([4]);
		expect(sharpCorners({ ...pit, plane: 'stress' })).toEqual([]);
		// 平らな面・とがった先は含めない
		expect(sharpCorners(solid(0, 10, 10))).toEqual([]);
		expect(sharpCorners(solid(0, 1, 1, { outline: [[0, 0], [40, 0], [0, 40]] }))).toEqual([]);
	});
});

describe('ひな形 cylinder', () => {
	test('既定の値・別名・単位・量', () => {
		const p = parseCaeMfm('cylinder')!;
		expect(p.dims).toEqual([['ri', 50], ['ro', 100]]);
		expect([p.load, p.loadUnit, p.show]).toEqual([10, 'MPa', 'mises']);
		expect(p.model.outline).toEqual([[50, 0], [100, 0], [100, 50], [50, 50]]);
		expect(parseCaeMfm('厚肉円筒 ri=50 ro=100 pin=10')!.model).toEqual(p.model);
		expect(parseCaeMfm('cylinder pin=0.01GPa')!.model).toEqual(p.model);
		expect(parseCaeMfm('cylinder pin=10000kPa')!.model).toEqual(p.model);
		expect(parseCaeMfm('cylinder ri=5cm ro=0.1m show=st')!.show).toBe('st');
		expect(parseCaeMfm('cylinder pin=0 dT=50')!.model.pressures).toBeUndefined();
		const d = presetDefaults('cylinder');
		expect(parseCaeMfm(presetSource('cylinder', d.dims, d.load, false)!)!.model).toEqual(p.model);
		expect(readPressure('-3 kPa')).toBeCloseTo(-0.003, 15);
	});

	test('熱伝導では、書いたときだけ内圧を付ける。応力の名前は画面と同じものも読む', () => {
		expect(parseCaeMfm('cylinder mode=heat')!.model.pressures ?? []).toEqual([]);
		expect(parseCaeMfm('cylinder mode=heat pin=5')!.model.pressures).toEqual([{ target: edge(3), p: 5 }]);
		expect(parseCaeMfm('cylinder show=sr')!.show).toBe('sx');
		expect(parseCaeMfm('cylinder show=trz')!.show).toBe('txy');
		expect(parseCaeMfm('plate-hole show=sr')).toBeNull();
	});

	test('読まないもの', () => {
		for (const s of ['cylinder t=5', 'cylinder plane=strain', 'cylinder plane=axisym', 'cylinder load=100', 'cylinder p=10', 'cylinder rpm=100', 'cylinder pin=-1', 'cylinder pin=2e5', 'cylinder pin=10N', 'cylinder pin=',
			'cylinder ri=100 ro=100', 'cylinder ri=120', 'cylinder ri=0', 'cylinder ri=5', 'cylinder ri=99.95', 'cylinder mode=modal', 'cylinder mode=buckling', 'cylinder mode=topology',
			'plate-hole pin=10', 'disk pin=10', 'plate-hole show=st', 'plate-hole plane=axisym', 'cylinder mode=heat show=st']) {
			expect(parseCaeMfm(s), s).toBeNull();
		}
	});

	test('直交異方性の材料のままでは作れない', () => {
		expect(presetOrthoProblem('cylinder', orthoPreset('cfrp'))).toBe('axisym');
		expect(presetOrthoProblem('cylinder', undefined)).toBeNull();
		expect(presetOrthoProblem('disk', orthoPreset('cfrp', 45))).toBe('skewed');
		expect(presetOrthoProblem('disk', orthoPreset('cfrp', 90))).toBeNull();
		expect(presetOrthoProblem('plate-hole', orthoPreset('cfrp', 45))).toBeNull();
	});
});

describe('弾性の行列', () => {
	test('軸対称の D は、ひずみ = (σ − ν の項)/E の逆', () => {
		const d = elasticity(E, nu, 'axisym');
		// 一軸の σθ = 1 のひずみ [−ν, −ν, 0, 1]/E
		const eps = [-nu / E, -nu / E, 0, 1 / E];
		const s = [0, 1, 2, 3].map(r => eps.reduce((v, e, c2) => v + d[r * 4 + c2] * e, 0));
		s.forEach((v, i) => expect(v).toBeCloseTo(i === 3 ? 1 : 0, 12));
		expect(d[10]).toBeCloseTo(E / (2 * (1 + nu)), 6);
	});
});

describe('平面の結果は変わらない（軸対称を足す前の値）', () => {
	// 軸対称を足す前のコードで求めた値。足した時点では、変位・応力・温度の全部の節点の値がビットまで同じことも確かめた
	const same = (got: (number | null)[], want: (number | null)[]) => got.forEach((v, i) => {
		const w = want[i];
		if (w == null || v == null) expect(v).toBe(w); else expect(Math.abs(v / w - 1)).toBeLessThan(1e-9);
	});

	test('静解析（荷重・圧力・体積力・温度差）と誤差の目安', () => {
		const m = finalizeModel({
			...parseCaeMfm('plate-hole mat=al t=3 dT=40')!.model,
			body: { ax: 3, ay: -9.8, omega: 50, cx: 10, cy: 5 },
			pressures: [{ target: { kind: 'hole', i: 0 }, p: 5 }, { target: edge(2), p: -2 }],
		});
		const before = {
			stress: [157.37673853816224, 0.3324253566141015, -10036.35581140383, -1216.3760606632984, 0.06568386638958965],
			strain: [144.21449901936063, 0.3802142444530175, -10036.355811403884, -1216.3760606622295, 0.06624484423429208],
		};
		for (const plane of ['stress', 'strain'] as const) {
			const r = runCae({ analysis: 'static', model: { ...m, plane } });
			if (!r.ok || r.analysis !== 'static') throw new Error('static');
			same([r.field.maxMises, r.field.maxDisp, ...r.field.reaction, r.error.eta], before[plane]);
			expect('st' in r.field).toBe(false);
		}
	});

	test('熱伝導（定常・非定常）', () => {
		const before: [string, (number | null)[]][] = [
			['plate-hole mode=heat htc=50 t=2', [6847.71289646783, 115172.60060945035, 0.6630776671166295, -0.6630776671167172]],
			['notch mode=heat time=60 t=2', [80105.49163101081, 30536.32900497578, null, null]],
		];
		for (const [src, want] of before) {
			const r = runCae({ analysis: 'heat', model: parseCaeMfm(src)!.model });
			if (!r.ok || r.analysis !== 'heat') throw new Error('heat');
			same([r.heat.maxFlux, r.heat.T.reduce((a, b) => a + b, 0), ...r.heat.bcHeat], want);
		}
	});
});
