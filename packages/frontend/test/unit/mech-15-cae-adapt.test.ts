/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の誤差の目安と自動の細分化（2026.12.0-mech.8）の試験。理論の値・便覧の式・細かいメッシュと比べる

import { describe, expect, test } from 'vitest';
import { CAE_MATERIALS, orthoPreset, withOrtho } from '@/utility/cae-model.js';
import type { CaeModel, Vec2 } from '@/utility/cae-model.js';
import { MeshError, buildMesh } from '@/utility/cae-mesh.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import { applyBoundary, bMatrix, solveStatic } from '@/utility/cae-fem.js';
import type { CaeField } from '@/utility/cae-fem.js';
import { ETA_TARGET, estimateError, refineStatic, sharpCorners, singularAt } from '@/utility/cae-adapt.js';
import type { AdaptRound } from '@/utility/cae-adapt.js';
import { parseCaeMfm, presetDefaults, presetModel } from '@/utility/cae-presets.js';

const SLOW = 60000;

// 長さ 200・幅 100 の板の中央に半径 r の穴。遠くの応力は 100 MPa（厚さ 1 mm で 10 kN）
const plate = (r = 10, extra: Partial<CaeModel> = {}): CaeModel => ({ ...presetModel('plate-hole', { w: 200, h: 100, r }, 10000)!, ...extra });
const bracket = (): CaeModel => presetModel('l-bracket', { a: 100, b: 30 }, 1000)!;
const rect = (extra: Partial<CaeModel>): CaeModel => ({
	type: 'mech-cae',
	version: 1,
	outline: [[0, 0], [60, 0], [60, 40], [0, 40]],
	holes: [],
	supports: [{ target: { kind: 'edge', i: 3 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }],
	loads: [],
	material: CAE_MATERIALS.steel,
	thickness: 2,
	plane: 'stress',
	dT: 0,
	meshSize: 8,
	...extra,
});

/** 荷重のする仕事 fᵀu（ひずみエネルギーの 2 倍） */
function work(m: CaeModel, mesh: CaeMesh, f: CaeField): number {
	return applyBoundary(m, mesh).force.reduce((s, v, i) => s + v * f.u[i], 0);
}

/** 節点の数がそろうように、要素の大きさを一様に変えたメッシュ */
function uniform(m: CaeModel, nodes: number): CaeMesh {
	let lo = 0.5; let hi = 20;
	let best: CaeMesh | null = null;
	for (let i = 0; i < 12; i++) {
		const mid = (lo + hi) / 2;
		try {
			best = buildMesh({ ...m, meshSize: mid }, { maxNodes: nodes });
			hi = mid;
		} catch {
			lo = mid;
		}
	}
	return best!;
}

/** 面積が形と合い、境界が閉じ、どの要素も裏返っていないか */
function checkMesh(m: CaeModel, mesh: CaeMesh) {
	const at = (n: number): Vec2 => [mesh.xy[n * 2], mesh.xy[n * 2 + 1]];
	const cross = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
	let area = 0;
	let worst = Infinity;
	for (let e = 0; e < mesh.tri.length / 6; e++) {
		const t = mesh.tri.subarray(e * 6, e * 6 + 6);
		area += cross(at(t[0]), at(t[1]), at(t[2])) / 2;
		for (const [xi, eta] of [[0, 0], [1, 0], [0, 1], [0.5, 0], [0.5, 0.5], [0, 0.5]]) worst = Math.min(worst, bMatrix(mesh.xy, t, xi, eta).det);
	}
	expect(worst).toBeGreaterThan(0);
	// どの辺も、付く三角形は 2 つまで（重なっていない）
	const shared = new Map<number, number>();
	for (let i = 0; i < mesh.tri.length; i++) if (i % 6 >= 3) shared.set(mesh.tri[i], (shared.get(mesh.tri[i]) ?? 0) + 1);
	expect(Math.max(...shared.values())).toBeLessThanOrEqual(2);
	// 境界の線分で囲んだ面積（外形は反時計回り、穴は時計回りにたどってある）と同じ
	let ring = 0;
	const ends = new Set<number>();
	for (const [a, , b] of mesh.boundary) {
		ring += (at(a)[0] * at(b)[1] - at(b)[0] * at(a)[1]) / 2;
		ends.add(a); ends.add(b);
	}
	expect(area / ring).toBeCloseTo(1, 8);
	expect(ends.size).toBe(mesh.boundary.length);
	mesh.holeNodes.forEach((nodes, i) => {
		for (const n of nodes) expect(Math.hypot(at(n)[0] - m.holes[i].x, at(n)[1] - m.holes[i].y) / m.holes[i].r).toBeCloseTo(1, 9);
	});
}

describe('誤差の目安', () => {
	test('応力が一様なら 0（引張、四方を止めた熱応力、平面ひずみ、直交異方性）', () => {
		const pull = { loads: [{ target: { kind: 'edge', i: 1 } as const, fx: 1000, fy: 0 }] };
		const clamp = { supports: [0, 1, 2, 3].map(i => ({ target: { kind: 'edge' as const, i }, fix: 'xy' as const })), dT: 80 };
		const cases = [
			rect(pull),
			rect({ ...pull, plane: 'strain' }),
			rect(clamp),
			rect({ ...clamp, plane: 'strain' }),
			withOrtho(rect({ ...pull, dT: 30 }), orthoPreset('cfrp', 0)),
			withOrtho(rect(clamp), orthoPreset('cfrp', 30)),
		];
		for (const m of cases) {
			const mesh = buildMesh(m);
			expect(estimateError(m, mesh, solveStatic(m, mesh)).eta).toBeLessThan(1e-6);
		}
	});

	test('節点の温度を渡したとき、一様なら dT と同じ値。自由に伸びるだけなら 0', () => {
		const m = plate(10, { loads: [], dT: 60, supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }, { target: { kind: 'edge', i: 1 }, fix: 'xy' }] });
		const mesh = buildMesh(m);
		const temp = new Float64Array(mesh.xy.length / 2).fill(60);
		const a = estimateError(m, mesh, solveStatic(m, mesh)).eta;
		const cold = { ...m, dT: 0 };
		expect(a).toBeGreaterThan(0.01);
		expect(estimateError(cold, mesh, solveStatic(cold, mesh, undefined, temp), temp).eta).toBeCloseTo(a, 10);
		// 温度が場所の 1 次式なら、ピンとローラーで支えた板に応力は出ない（変位は 2 次式で、要素で表せる）
		const free = rect({ supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }, { target: { kind: 'vertex', i: 1 }, fix: 'y' }] });
		const fm = buildMesh(free);
		const linear = Float64Array.from({ length: fm.xy.length / 2 }, (_, i) => 20 + fm.xy[i * 2] + 2 * fm.xy[i * 2 + 1]);
		expect(estimateError(free, fm, solveStatic(free, fm, undefined, linear), linear).eta).toBeLessThan(1e-6);
	});

	test('穴あき板: 細かいメッシュとのひずみエネルギーの差と同じ程度。要素ごとの値の二乗平均は全体の値', () => {
		const m = plate();
		const ref = refineStatic(m, { maxNodes: 4500, rounds: 2 }).rounds.at(-1)!;
		const exact = work(m, ref.mesh, ref.field);
		for (const meshSize of [14, 7.5]) {
			const mm = { ...m, meshSize };
			const mesh = buildMesh(mm);
			const f = solveStatic(mm, mesh);
			const est = estimateError(mm, mesh, f);
			// 誤差のエネルギーは、荷重だけの問題ではエネルギーの足りない分に等しい
			const real = Math.sqrt((exact - work(mm, mesh, f)) / exact);
			expect(real).toBeGreaterThan(0.004);
			expect(est.eta / real).toBeGreaterThan(0.7);
			expect(est.eta / real).toBeLessThan(1.4);
			expect(est.element.length).toBe(mesh.tri.length / 6);
			expect(Math.sqrt(est.element.reduce((s, v) => s + v * v, 0) / est.element.length)).toBeCloseTo(est.eta, 12);
		}
	}, SLOW);
});

describe('自動の細分化', () => {
	test('穴あき板: 誤差が下がり、同じ節点の数の一様なメッシュより小さい。最大の応力は Heywood の式の値に近い', () => {
		const m = plate();
		const seen: AdaptRound[] = [];
		const r = refineStatic(m, { maxNodes: 3000, onRound: q => seen.push(q) });
		expect(r.stop).toBe('rounds');
		expect(seen).toEqual(r.rounds);
		expect(r.rounds.map(q => q.round)).toEqual([0, 1, 2, 3]);
		for (let i = 1; i < r.rounds.length; i++) {
			expect(r.rounds[i].error.eta).toBeLessThan(r.rounds[i - 1].error.eta);
			expect(r.rounds[i].nodes).toBeGreaterThan(r.rounds[i - 1].nodes);
			expect(r.rounds[i].nodes).toBeLessThanOrEqual(3000);
			checkMesh(m, r.rounds[i].mesh);
		}
		const last = r.rounds[3];
		const flat = uniform(m, last.nodes);
		expect(flat.xy.length / 2).toBeGreaterThan(last.nodes * 0.85);
		expect(last.error.eta).toBeLessThan(estimateError(m, flat, solveStatic(m, flat)).eta * 0.6);
		// 断面の応力集中係数 Ktn = 2 + (1 − d/W)³
		const heywood = (2 + 0.8 ** 3) * 100 / 0.8;
		expect(last.peak.kind).toBe('mises');
		expect(last.peak.value / heywood).toBeGreaterThan(0.99);
		expect(last.peak.value / heywood).toBeLessThan(1.02);
		const n = last.peak.node;
		expect(Math.abs(Math.abs(last.mesh.xy[n * 2 + 1] - 50) - 10)).toBeLessThan(0.05);
	}, SLOW);

	test('L 形の入り隅: 節点は入り隅に集まり、最大の応力は細かくするほど上がり続ける', () => {
		const m = bracket();
		const r = refineStatic(m, { maxNodes: 3000 });
		const peaks = r.rounds.map(q => q.peak.value);
		for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeGreaterThan(peaks[i - 1] * 1.15);
		const last = r.rounds.at(-1)!;
		expect(last.error.eta).toBeLessThan(r.rounds[0].error.eta / 3);
		expect(last.peak.node).toBe(last.mesh.vertexNodes[3]);
		// 折れ角 90° の入り隅の応力は、要素の大きさの −0.455 乗で増える（Williams の固有値 0.545）
		const edge = (q: AdaptRound) => Math.min(...q.mesh.boundary.filter(b => b[0] === q.mesh.vertexNodes[3] || b[2] === q.mesh.vertexNodes[3])
			.map(b => Math.hypot(q.mesh.xy[b[0] * 2] - q.mesh.xy[b[2] * 2], q.mesh.xy[b[0] * 2 + 1] - q.mesh.xy[b[2] * 2 + 1])));
		const slope = Math.log(peaks.at(-1)! / peaks[0]) / Math.log(edge(r.rounds[0]) / edge(last));
		expect(slope).toBeGreaterThan(0.3);
		expect(slope).toBeLessThan(0.6);
	}, SLOW);

	test('折れ線で近い切欠きでは、最大の応力は上がり続けず、細かい折れ線の値にとどまる', () => {
		const m = presetModel('notch', { w: 200, h: 60, d: 10, r: 4 }, 5000)!;
		// 底の半円を 12 本でなく 48 本の折れ線にした同じ形
		const arc = (n: number, flip: boolean): Vec2[] => {
			const p: Vec2[] = [[96, 0], [96, 6]];
			for (let k = 1; k < n; k++) p.push([100 - 4 * Math.cos(Math.PI * k / n), 6 + 4 * Math.sin(Math.PI * k / n)]);
			p.push([104, 6], [104, 0]);
			return flip ? p.map(([x, y]): Vec2 => [x, 60 - y]).reverse() : p;
		};
		const bottom = arc(48, false);
		const outline: Vec2[] = [[0, 0], ...bottom, [200, 0], [200, 60], ...arc(48, true), [0, 60]];
		const fine: CaeModel = {
			...m,
			outline,
			supports: [{ target: { kind: 'edge', i: outline.length - 1 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }],
			loads: [{ target: { kind: 'edge', i: bottom.length + 1 }, fx: 5000, fy: 0 }],
		};
		const a = refineStatic(m, { maxNodes: 3000 }).rounds;
		const b = refineStatic(fine, { maxNodes: 3000 }).rounds.at(-1)!;
		expect(a.length).toBe(4);
		expect(a[3].error.eta).toBeLessThan(a[0].error.eta / 3);
		expect(a[3].peak.value / b.peak.value).toBeGreaterThan(0.95);
		expect(a[3].peak.value / b.peak.value).toBeLessThan(1.05);
	}, SLOW);

	test('細く深い切欠き・細い腕・大きい穴でも作れる', () => {
		const models = [
			presetModel('notch', { w: 200, h: 100, d: 35, r: 0.5 }, 5000)!,
			presetModel('l-bracket', { a: 200, b: 2 }, 1)!,
			plate(44),
			// 縁までの幅が 1 mm の穴と、大きい穴・小さい穴
			plate(10, { holes: [{ x: 60, y: 12, r: 11 }, { x: 90, y: 30, r: 20 }, { x: 150, y: 50, r: 2 }] }),
		];
		for (const m of models) {
			const r = refineStatic(m, { maxNodes: 3500, rounds: 2 });
			expect(r.rounds.length).toBe(3);
			expect(r.rounds[2].error.eta).toBeLessThan(r.rounds[0].error.eta / 2);
			for (const q of r.rounds.slice(1)) checkMesh(m, q.mesh);
		}
	}, SLOW);

	test('直交異方性: 穴の縁の応力が、無限に広い板の Lekhnitskii の式の値に近づく', () => {
		const o = orthoPreset('cfrp', 0);
		const m = withOrtho(plate(3), o);
		const r = refineStatic(m, { maxNodes: 4000 });
		const last = r.rounds.at(-1)!;
		expect(last.error.eta).toBeLessThan(r.rounds[0].error.eta / 3);
		expect(last.peak.kind).toBe('strength');
		expect(last.peak.value).toBe(last.field.maxStrength);
		const k = 1 + Math.sqrt(2 * (Math.sqrt(o.E1 / o.E2) - o.nu12) + o.E1 / o.G12);
		const top = Math.max(...last.field.sx);
		// 板の幅が穴の約 17 倍なので、式より 1 % ほど大きい
		expect(top / (100 * k)).toBeGreaterThan(0.97);
		expect(top / (100 * k)).toBeLessThan(1.04);
	}, SLOW);

	test('圧力のかかった小さい穴: 縁の応力は σr = −p、σθ = p（ミーゼス √3 p）。平面ひずみと熱応力でも誤差が下がる', () => {
		const press = plate(3, { loads: [], version: 3, pressures: [{ target: { kind: 'hole', i: 0 }, p: 100 }] });
		const p = refineStatic(press, { maxNodes: 3000, rounds: 2 }).rounds.at(-1)!;
		expect(p.peak.value / (100 * Math.sqrt(3))).toBeGreaterThan(0.99);
		expect(p.peak.value / (100 * Math.sqrt(3))).toBeLessThan(1.02);
		const hot = plate(10, { plane: 'strain', dT: 50, supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }] });
		const h = refineStatic(hot, { maxNodes: 2500, rounds: 2 }).rounds;
		expect(h.length).toBe(3);
		expect(h[2].error.eta).toBeLessThan(h[0].error.eta / 2);
	}, SLOW);

	test('誤差が十分小さければ止める。節点の上限に近いメッシュからは、並べ直して誤差を下げる', () => {
		const flat = refineStatic(rect({ loads: [{ target: { kind: 'edge', i: 1 }, fx: 1000, fy: 0 }] }), { maxNodes: 6000 });
		expect(flat.stop).toBe('target');
		expect(flat.rounds.length).toBe(1);
		expect(flat.rounds[0].error.eta).toBeLessThan(ETA_TARGET);
		const full = refineStatic(plate(10, { meshSize: 7 }), { maxNodes: 2400 });
		expect(full.rounds[0].nodes).toBeGreaterThan(2000);
		expect(full.rounds.length).toBeGreaterThan(1);
		for (const q of full.rounds) expect(q.nodes).toBeLessThanOrEqual(2400);
		expect(full.rounds.at(-1)!.error.eta).toBeLessThan(full.rounds[0].error.eta / 2);
		// 初めのメッシュが作れないときは、いつもの静解析と同じ例外
		expect(() => refineStatic(plate(10, { meshSize: 1 }), { maxNodes: 2000 })).toThrow(MeshError);
	}, SLOW);
});

describe('目標の大きさに合わせたメッシュ', () => {
	const m = plate();
	const bg = buildMesh(m);

	test('6,000 節点を超えない。目標が細かすぎるときは一様に緩める。1 回 2 秒以内', () => {
		for (const s of [2.5, 1, 0.05]) {
			const t = performance.now();
			const mesh = buildMesh(m, { maxNodes: 6000, target: { mesh: bg, size: new Float64Array(bg.corners).fill(s) } });
			expect(performance.now() - t).toBeLessThan(2000);
			expect(mesh.xy.length / 2).toBeLessThanOrEqual(6000);
			// 緩めすぎない
			expect(mesh.xy.length / 2).toBeGreaterThan(s === 2.5 ? 3500 : 5000);
			checkMesh(m, mesh);
		}
	}, SLOW);

	test('穴の縁を、場所ごとに違う刻みで分ける', () => {
		// 穴の上の縁 (100, 60) で 1 mm、離れるにつれて粗く
		const size = Float64Array.from({ length: bg.corners }, (_, i) => 1 + 0.3 * Math.hypot(bg.xy[i * 2] - 100, bg.xy[i * 2 + 1] - 60));
		const mesh = buildMesh(m, { maxNodes: 6000, target: { mesh: bg, size } });
		checkMesh(m, mesh);
		const gap = (sign: number) => {
			const g = mesh.boundary.filter(b => b[3] === 1 && sign * (mesh.xy[b[1] * 2 + 1] - 50) > 9)
				.map(b => Math.hypot(mesh.xy[b[0] * 2] - mesh.xy[b[2] * 2], mesh.xy[b[0] * 2 + 1] - mesh.xy[b[2] * 2 + 1]));
			return g.reduce((s, v) => s + v, 0) / g.length;
		};
		expect(gap(1)).toBeGreaterThan(0.8);
		expect(gap(1)).toBeLessThan(2);
		expect(gap(-1)).toBeGreaterThan(2.5);
	}, SLOW);
});

describe('最大の点が、応力がいくらでも大きくなる所か', () => {
	const at = (m: CaeModel) => {
		const last = refineStatic(m, { maxNodes: 4000 }).rounds.at(-1)!;
		return { where: singularAt(m, last.mesh, last.peak.node), peak: last.peak.value };
	};

	test('対称面で切った 4 分の 1 の穴あき板は、支えの端が最大でも、収まる所とみなす', () => {
		// 半径 1 の穴、幅 50。無限に広い板の応力集中係数は 3
		const arc = Array.from({ length: 25 }, (_, i): Vec2 => [Math.cos(Math.PI / 2 * (24 - i) / 24), Math.sin(Math.PI / 2 * (24 - i) / 24)]);
		arc[0][0] = 0; arc[24][1] = 0;
		const m = rect({
			outline: [...arc, [50, 0], [50, 50], [0, 50]],
			supports: [{ target: { kind: 'edge', i: 24 }, fix: 'y' }, { target: { kind: 'edge', i: 27 }, fix: 'x' }],
			loads: [{ target: { kind: 'edge', i: 25 }, fx: 2000, fy: 0 }],
			meshSize: null,
		});
		const r = at(m);
		expect(Math.abs(r.peak / 60 - 1)).toBeLessThan(0.03);
		expect(r.where).toBeNull();
	});

	test('固定した辺の端と、入り隅は、上がり続ける所とみなす', () => {
		expect(at(parseCaeMfm('cantilever')!.model).where).toBe('edge');
		expect(at(bracket()).where).toBe('sharp');
		expect(at(plate()).where).toBeNull();
	});

	test('対称面を頂点で分けても、軸の上の角でも、端とみなさない', () => {
		const y0 = { fix: 'y' as const };
		const split = rect({ outline: [[0, 0], [50, 0], [100, 0], [100, 40], [0, 40]], supports: [{ target: { kind: 'edge', i: 0 }, ...y0 }, { target: { kind: 'edge', i: 1 }, ...y0 }] });
		const nodeAt = (mesh: CaeMesh, x: number, y: number) => [...Array(mesh.corners).keys()].find(i => mesh.xy[i * 2] === x && mesh.xy[i * 2 + 1] === y)!;
		const a = buildMesh(split);
		expect(singularAt(split, a, nodeAt(a, 50, 0))).toBeNull();
		// 片方だけを支えたときの切れ目は含める
		expect(singularAt({ ...split, supports: split.supports.slice(0, 1) }, a, nodeAt(a, 50, 0))).toBe('edge');
		const disc = rect({ plane: 'axisym', supports: [{ target: { kind: 'edge', i: 0 }, ...y0 }] });
		const b = buildMesh(disc);
		expect(singularAt(disc, b, nodeAt(b, 0, 0))).toBeNull();
		expect(singularAt({ ...disc, supports: [{ target: { kind: 'edge', i: 0 }, fix: 'xy' }] }, b, nodeAt(b, 60, 0))).toBe('edge');
	});

	test('途中で切れる圧力の端は、応力が有限なので含めない', () => {
		const m = rect({ outline: [[0, 0], [100, 0], [100, 60], [60, 60], [40, 60], [0, 60]], supports: [{ target: { kind: 'edge', i: 0 }, fix: 'xy' }], pressures: [{ target: { kind: 'edge', i: 3 }, p: 10 }] });
		const mesh = buildMesh(m, { maxNodes: 4000 });
		const node = [...Array(mesh.corners).keys()].find(i => mesh.xy[i * 2] === 40 && mesh.xy[i * 2 + 1] === 60)!;
		expect(singularAt(m, mesh, node)).toBeNull();
		// 同じ所の荷重なら含める
		expect(singularAt({ ...m, pressures: [], loads: [{ target: { kind: 'edge', i: 3 }, fx: 0, fy: -100 }] }, mesh, node)).toBe('edge');
	});
});

describe('鋭い入り隅', () => {
	test('L 形は入り隅の 1 つ。向きが時計回りでも同じ頂点', () => {
		const m = bracket();
		expect(sharpCorners(m)).toEqual([3]);
		expect(sharpCorners({ outline: [...m.outline].reverse() })).toEqual([2]);
	});

	test('円弧を折れ線にした切欠き・円板の穴と、出隅だけの形では出ない', () => {
		for (const p of ['plate-hole', 'cantilever', 'notch', 'disk'] as const) {
			const d = presetDefaults(p);
			expect(sharpCorners(presetModel(p, d.dims, d.load)!)).toEqual([]);
		}
	});

	test('V 字の切欠きは底だけ。90° のすみ肉を 3 本の折れ線にした角（30° ずつ）は出ず、1 回で 45° 折れる面取りは出る', () => {
		expect(sharpCorners({ outline: [[0, 0], [40, 0], [50, 10], [60, 0], [100, 0], [100, 50], [0, 50]] })).toEqual([2]);
		const fillet = [0, 1, 2, 3].map((k): Vec2 => [40 - 10 * Math.sin(Math.PI * k / 6), 40 - 10 * Math.cos(Math.PI * k / 6)]);
		expect(sharpCorners({ outline: [[0, 0], [100, 0], [100, 30], ...fillet, [30, 100], [0, 100]] })).toEqual([]);
		expect(sharpCorners({ outline: [[0, 0], [100, 0], [100, 30], [40, 30], [30, 40], [30, 100], [0, 100]] })).toEqual([3, 4]);
	});
});
