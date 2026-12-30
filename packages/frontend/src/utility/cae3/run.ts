/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE の 1 回の計算（Mech-Misskey で追加）。粗い格子と細かい格子で 2 回解き、値がどれだけ変わったかも出す。
// Web Worker の中と試験で、同じものを使う

import { SHARP_TURN } from '@/utility/cae-adapt.js';
import { materialProblem } from '@/utility/cae-model.js';
import { DOFS, NODES, PACKED, lame } from '@/utility/cae3/element.js';
import { GridError, buildGrid, chooseCellSize, countCells, estimateMemory } from '@/utility/cae3/grid.js';
import type { Grid } from '@/utility/cae3/grid.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import type { Cae3Load, Cae3Model } from '@/utility/cae3/model.js';
import { buildNeighbors, buildShape, concaveEdges, faceArea, selectFace, shapeProblem } from '@/utility/cae3/shape.js';
import type { Cae3Shape, Cae3ShapeProblem, Vec3 } from '@/utility/cae3/shape.js';
import { COARSE_ENTRIES, Cae3SolveError, solveSystem } from '@/utility/cae3/solve.js';
import { recoverStress } from '@/utility/cae3/stress.js';
import type { FieldGrid, StressField } from '@/utility/cae3/stress.js';
import { addSupports, addTraction, countPieces, freeMotions, supportReactions } from '@/utility/cae3/surface.js';
import type { FreeMotion, SupportFace } from '@/utility/cae3/surface.js';
import { buildSurface, surfaceStep } from '@/utility/cae3/view.js';
import type { Cae3Surface } from '@/utility/cae3/view.js';

export type Cae3Request = {
	/** readStlTriangles の値（もとのファイルの順） */
	triangles: Float32Array;
	model: Pick<Cae3Model, 'unit' | 'material' | 'supports' | 'loads' | 'gravity' | 'cells'>;
};

export type Cae3ErrorCode =
	/** 形が解析できない（detail に理由と場所） */
	| 'shape'
	/** 格子に埋め込むと、中と外の答えが割れる・重なっている */
	| 'overlap'
	/** 細長すぎて、格子が大きくなりすぎる */
	| 'tooSlender'
	/** メモリの見積もりが上限を超える・要素が多すぎる */
	| 'memory' | 'tooMany'
	| 'material'
	/** 面の番号が、この STL に無い */
	| 'faceMissing'
	| 'noSupport' | 'noLoad'
	/** 支えで止まらない動きがある（motions に向き） */
	| 'free'
	| 'notConverged' | 'failed' | 'timeout' | 'cancelled' | 'unsupported';

export type Cae3Failure = { ok: false; code: Cae3ErrorCode; detail?: Cae3ShapeProblem; motions?: FreeMotion[] };

/** 値と、その場所 [mm] */
export type Cae3Peak = { value: number; at: Vec3 };

/** 1 つの細かさの結果 */
export type Cae3Solution = {
	/** 要素の数・そのうち面にかかるもの・節点の数・要素の大きさ [mm]・反復の数 */
	cells: number;
	cut: number;
	nodes: number;
	size: Vec3;
	iterations: number;
	surface: Cae3Surface;
	/** 断面の値を読むためのもの（view.ts の sliceField に、そのまま渡す） */
	grid: FieldGrid;
	u: Float32Array;
	field: StressField;
	max: { disp: Cae3Peak; mises: Cae3Peak; principal: Cae3Peak };
	/**
	 * ミーゼス応力がいちばん大きい所が、応力が細かさで上がり続けうる所の近くか。
	 * sharp = 鋭い入り隅、edge = 完全固定の面か、力をかけた面のふち、null = どちらでもない
	 */
	singular: 'sharp' | 'edge' | null;
	/** かけた力の合計 [N]（面全体の力・圧力・重力）と、支えごとの反力 [N] */
	load: Vec3;
	reactions: Vec3[];
	/** かけた力の大きさの合計 [N]。つり合っていて load が 0 でも、0 にならない */
	applied: number;
	/** 反力の合計と荷重の差の大きさ（かけた力の大きさの合計に対する割合） */
	imbalance: number;
	/**
	 * 荷重の仕事の多くを、物の変形でなく支えのばねの縮みが受けているか（支えの面に直接かけた荷重の分は除く）。
	 * 支えの面が小さすぎるか、ほとんど止めない向きへ動いた結果で、変位も応力も当てにならない
	 */
	weak: boolean;
	/** 要素 1 つより薄い所・狭いすき間。ratio は要素の大きさに対する割合。無ければ null */
	thin: { ratio: number; at: Vec3 } | null;
	gap: { ratio: number; at: Vec3 } | null;
};

export type Cae3Success = {
	ok: true;
	solution: Cae3Solution;
	/** 粗い格子の値と、そこから細かい格子への変わり方（細かいほうの値に対する割合）。粗いほうだけのときは null */
	coarse: { cells: number; disp: number; mises: number; principal: number; change: { disp: number; mises: number; principal: number } } | null;
	/** 細かい格子まで進めなかった理由。終わりまで解けたら null */
	stop: 'timeout' | 'cancelled' | 'notConverged' | 'memory' | 'failed' | null;
	/** 頼まれた数ではメモリに収まらず、要素の数のめやすを減らしたとき、その減らしためやす。減らしていなければ無い */
	reduced?: number;
};

export type Cae3Result = Cae3Success | Cae3Failure;

/** waiting は、ほかの計算が終わるのを待っている間だけ true。partial は、粗い格子の結果 */
export type Cae3Progress = { p: number; waiting?: boolean; partial?: Cae3Success };

class Failure extends Error {
	constructor(public readonly result: Cae3Failure) {
		super(result.code);
	}
}

type Prepared = {
	shape: Cae3Shape;
	supports: SupportFace[];
	loads: { load: Cae3Load; tris: Int32Array; area: number; vector: Vec3 }[];
	/** 単位体積あたりの力 [N/mm³] */
	body: Vec3 | null;
	total: Vec3;
	/** かけた力の大きさの合計 [N] */
	scale: number;
	/** 応力が細かさで上がり続けうる線（端点 6 つずつ） */
	sharp: Float64Array;
	rims: Float64Array;
};

/** 面のふち（選んだ三角形と、選んでいない三角形の間の辺）の両端 */
function rim(s: Cae3Shape, neighbors: Int32Array, tris: Int32Array): number[] {
	const inside = new Set(tris);
	const out: number[] = [];
	for (const t of tris) for (let e = 0; e < 3; e++) {
		if (inside.has(neighbors[3 * t + e])) continue;
		const a = 3 * s.tri[3 * t + e]; const b = 3 * s.tri[3 * t + (e + 1) % 3];
		out.push(...s.vertices.subarray(a, a + 3), ...s.vertices.subarray(b, b + 3));
	}
	return out;
}

function prepare(req: Cae3Request): Prepared {
	const m = req.model;
	if (materialProblem(m.material) != null) throw new Failure({ ok: false, code: 'material' });
	if (req.triangles.length === 0 || req.triangles.length % 9 !== 0 || req.triangles.length / 9 > CAE3_LIMITS.triangles) throw new Failure({ ok: false, code: 'shape' });
	const shape = buildShape(req.triangles, m.unit);
	const detail = shapeProblem(shape);
	if (detail != null) throw new Failure({ ok: false, code: 'shape', detail });
	const neighbors = buildNeighbors(shape);
	const pick = (face: Cae3Load['face']) => {
		const tris = selectFace(shape, neighbors, face);
		if (tris.length === 0) throw new Failure({ ok: false, code: 'faceMissing' });
		return tris;
	};
	if (m.supports.length === 0) throw new Failure({ ok: false, code: 'noSupport' });
	const supports = m.supports.map(s => ({ tris: pick(s.face), fix: s.fix }));
	const total: Vec3 = [0, 0, 0];
	let scale = 0;
	const loads = m.loads.map(load => {
		const tris = pick(load.face);
		const { area, vector } = faceArea(shape, tris);
		const f = load.kind === 'force' ? load.f : vector.map(x => -load.p * x);
		for (let d = 0; d < 3; d++) total[d] += f[d];
		scale += load.kind === 'force' ? Math.hypot(...load.f) : Math.abs(load.p) * area;
		return { load, tris, area, vector };
	});
	// kg/m³ × m/s² → N/mm³
	const body = m.gravity == null || m.gravity.every(x => x === 0) ? null : m.gravity.map(x => x * m.material.rho * 1e-9) as Vec3;
	if (body != null) {
		for (let d = 0; d < 3; d++) total[d] += body[d] * shape.volume;
		scale += Math.hypot(...body) * shape.volume;
	}
	if (!(scale > 0)) throw new Failure({ ok: false, code: 'noLoad' });
	const motions = freeMotions(shape, supports);
	if (motions.length > 0) throw new Failure({ ok: false, code: 'free', motions });
	return {
		shape, supports, loads, body, total, scale,
		sharp: concaveEdges(shape, neighbors, SHARP_TURN),
		rims: Float64Array.from([
			...supports.filter(s => s.fix === 'all').flatMap(s => rim(shape, neighbors, s.tris)),
			...loads.filter(l => l.load.kind === 'force').flatMap(l => rim(shape, neighbors, l.tris)),
		]),
	};
}

/** 点から、線分の集まりまでの距離が limit 以下か */
function nearLines(p: Vec3, lines: Float64Array, limit: number): boolean {
	for (let i = 0; i < lines.length; i += 6) {
		const d = [0, 1, 2].map(k => lines[i + 3 + k] - lines[i + k]);
		const w = [0, 1, 2].map(k => p[k] - lines[i + k]);
		const len2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
		const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (d[0] * w[0] + d[1] * w[1] + d[2] * w[2]) / len2));
		if (Math.hypot(w[0] - t * d[0], w[1] - t * d[1], w[2] - t * d[2]) <= limit) return true;
	}
	return false;
}

function peak(position: Float32Array, value: (i: number) => number, signed = false): Cae3Peak {
	let best = 0;
	for (let i = 1; i < position.length / 3; i++) if (value(i) > value(best)) best = i;
	return { value: signed ? value(best) : Math.max(0, value(best)), at: [position[3 * best], position[3 * best + 1], position[3 * best + 2]] };
}

function bodyForce(g: Grid, body: Vec3, f: Float64Array): void {
	for (let c = 0; c < g.cells; c++) for (let i = 0; i < NODES; i++) {
		const v = g.own[c] < 0 ? g.fullLoads[i] : g.cutLoads[g.own[c] * NODES + i];
		for (let d = 0; d < 3; d++) f[3 * g.nodes[c * NODES + i] + d] += v * body[d];
	}
}

/** 支えのばねが受ける仕事の割合の上限。ふつうの固定では 1% に届かない（ばねの縮みは、棒なら伸びの h / (1000 × 長さ) 倍） */
const WEAK_SHARE = 0.1;

/**
 * 支えの面に直接かけた荷重のうち、その支えのばねがそのまま受ける分の、自由度ごとの力。無ければ null。
 * 完全固定なら全部、垂直だけの固定なら面に垂直な成分
 */
function directLoad(pre: Prepared, g: Grid): Float64Array | null {
	const held = new Map<number, 'all' | 'normal'>();
	for (const { tris, fix } of pre.supports) for (const t of tris) if (held.get(t) !== 'all') held.set(t, fix);
	const f = new Float64Array(3 * g.nodeCount);
	let found = false;
	for (const { load, tris, area } of pre.loads) for (const fix of ['all', 'normal'] as const) {
		const own = tris.filter(t => held.get(t) === fix);
		if (own.length === 0) continue;
		found = true;
		addTraction(pre.shape, g, own, n => {
			if (load.kind === 'pressure') return [-load.p * n[0], -load.p * n[1], -load.p * n[2]];
			const t = load.f.map(x => x / area) as Vec3;
			const across = t[0] * n[0] + t[1] * n[1] + t[2] * n[2];
			return fix === 'all' ? t : [across * n[0], across * n[1], across * n[2]];
		}, f);
	}
	return found ? f : null;
}

/** 荷重のした仕事のうち、支えのばねの縮みにたまった割合。direct（ばねがそのまま受ける荷重）の仕事は、どちらからも除く */
function springShare(g: Grid, f: Float64Array, u: Float64Array, direct: Float64Array | null): number {
	let work = 0;
	let stored = 0;
	for (let i = 0; i < f.length; i++) {
		const past = direct?.[i] ?? 0;
		work += (f[i] - past) * u[i];
		stored -= past * u[i];
	}
	const at = new Float64Array(DOFS);
	for (let c = 0; c < g.cells; c++) {
		if (g.held[c] < 0) continue;
		for (let i = 0; i < NODES; i++) for (let d = 0; d < 3; d++) at[3 * i + d] = u[3 * g.nodes[c * NODES + i] + d];
		let k = g.held[c] * PACKED;
		for (let i = 0; i < DOFS; i++) {
			let sum = 0;
			for (let j = 0; j < i; j++) sum += g.springs[k++] * at[j];
			stored += at[i] * (2 * sum + g.springs[k++] * at[i]);
		}
	}
	return work > 0 ? stored / work : 0;
}

/** 要素の数のめやすから決めた、升の大きさ [mm]。fits は、配列の見積もりが上限に収まるか */
type Level = { size: number; fits: boolean };

function planLevel(pre: Prepared, cells: number): Level {
	const { shape, supports } = pre;
	const size = chooseCellSize(shape, cells);
	const count = countCells(shape, size);
	// 支えの付く升の数は、面積から多めに見積もる
	const held = Math.min(count.total, Math.ceil(supports.reduce((s, x) => s + 3 * faceArea(shape, x.tris).area / (size * size) + 8, 0)));
	const pieces = countPieces(shape, surfaceStep(count.h));
	return { size, fits: estimateMemory(count.total, count.cut, held, count.grid, COARSE_ENTRIES, shape.area.length, pieces) <= CAE3_LIMITS.memory };
}

/** メモリに収まる、いちばん大きい要素の数のめやす（cells まで。差が 5% になるまで挟み込む）。CAE3_LIMITS.cellsMin でも収まらなければ null */
function fitCells(pre: Prepared, cells: number): { cells: number; level: Level } | null {
	const full = planLevel(pre, cells);
	if (full.fits) return { cells, level: full };
	const least = planLevel(pre, CAE3_LIMITS.cellsMin);
	if (cells <= CAE3_LIMITS.cellsMin || !least.fits) return null;
	let lo = { cells: CAE3_LIMITS.cellsMin as number, level: least };
	let hi = cells;
	while (hi > 1.05 * lo.cells) {
		const mid = Math.round(Math.sqrt(lo.cells * hi));
		const level = planLevel(pre, mid);
		if (level.fits) lo = { cells: mid, level }; else hi = mid;
	}
	return lo;
}

function solveLevel(req: Cae3Request, pre: Prepared, level: Level, onProgress: (p: number) => void): Cae3Solution {
	const { E, nu } = req.model.material;
	const { shape, supports } = pre;
	if (!level.fits) throw new GridError('memory');
	const g = buildGrid(shape, level.size, lame(E, nu), CAE3_LIMITS.cellsMax * 2);
	addSupports(shape, g, supports, E);
	const f = new Float64Array(3 * g.nodeCount);
	for (const { load, tris, area } of pre.loads) {
		if (load.kind === 'force') {
			const t = load.f.map(x => x / area) as Vec3;
			addTraction(shape, g, tris, () => t, f);
		} else {
			addTraction(shape, g, tris, n => [-load.p * n[0], -load.p * n[1], -load.p * n[2]], f);
		}
	}
	if (pre.body != null) bodyForce(g, pre.body, f);
	onProgress(0.15);
	const solved = solveSystem(g, f, { maxIterations: CAE3_LIMITS.iterations, onProgress: (_, p) => onProgress(0.15 + 0.75 * p) });
	const field = recoverStress(g, solved.u);
	const surface = buildSurface(shape, g, solved.u, field);
	const reactions = supportReactions(shape, g, supports, E, solved.u);
	const sum = [0, 1, 2].map(d => pre.total[d] + reactions.reduce((s, r) => s + r[d], 0));
	const disp = (i: number) => Math.hypot(surface.disp[3 * i], surface.disp[3 * i + 1], surface.disp[3 * i + 2]);
	const max = { disp: peak(surface.position, disp), mises: peak(surface.position, i => surface.mises[i]), principal: peak(surface.position, i => surface.principal[i], true) };
	if (![max.disp.value, max.mises.value, max.principal.value].every(Number.isFinite)) throw new Cae3SolveError('failed');
	// 最大が線の隣の要素に出ることもあるので、要素の大きさの 2 倍までを近くとみなす
	const near = 2 * Math.max(...g.h);
	return {
		cells: g.cells, cut: g.cut, nodes: g.nodeCount, size: g.h, iterations: solved.iterations, surface,
		grid: { n: g.n, h: g.h, lo: g.lo, cellAt: g.cellAt, place: g.place, nodes: g.nodes }, u: Float32Array.from(solved.u), field, max,
		singular: nearLines(max.mises.at, pre.sharp, near) ? 'sharp' : nearLines(max.mises.at, pre.rims, near) ? 'edge' : null,
		load: pre.total, reactions, applied: pre.scale, imbalance: Math.hypot(...sum) / pre.scale,
		weak: springShare(g, f, solved.u, directLoad(pre, g)) > WEAK_SHARE, thin: g.thin, gap: g.gap,
	};
}

function errorCode(err: unknown): 'overlap' | 'tooMany' | 'tooSlender' | 'memory' | 'notConverged' | 'failed' {
	return err instanceof GridError || err instanceof Cae3SolveError ? err.code : 'failed';
}

/** 粗いほうの要素の数 */
export function coarseCells(cells: number): number {
	return Math.max(CAE3_LIMITS.coarseMin, Math.round(cells * CAE3_LIMITS.coarseRatio));
}

export function runCae3(req: Cae3Request, onProgress?: (p: Cae3Progress) => void): Cae3Result {
	const cells = Math.round(req.model.cells);
	if (!(cells >= CAE3_LIMITS.cellsMin && cells <= CAE3_LIMITS.cellsMax)) return { ok: false, code: 'tooMany' };
	let pre: Prepared;
	try {
		pre = prepare(req);
	} catch (err) {
		return err instanceof Failure ? err.result : { ok: false, code: 'failed' };
	}
	onProgress?.({ p: 0.05 });
	let first: Cae3Solution;
	let plan: { cells: number; level: Level };
	try {
		const fit = fitCells(pre, cells);
		if (fit == null) return { ok: false, code: 'memory' };
		plan = fit;
		first = solveLevel(req, pre, planLevel(pre, coarseCells(plan.cells)), p => onProgress?.({ p: 0.05 + 0.2 * p }));
	} catch (err) {
		return { ok: false, code: errorCode(err) };
	}
	const reduced = plan.cells < cells ? { reduced: plan.cells } : {};
	const rough: Cae3Success = { ok: true, solution: first, coarse: null, stop: null, ...reduced };
	const low = { cells: first.cells, disp: first.max.disp.value, mises: first.max.mises.value, principal: first.max.principal.value };
	onProgress?.({ p: 0.25, partial: rough });
	try {
		const fine = solveLevel(req, pre, plan.level, p => onProgress?.({ p: 0.25 + 0.75 * p }));
		const change = (a: number, b: number) => (b === a ? 0 : Math.abs(b - a) / Math.max(Math.abs(b), 1e-300));
		return {
			ok: true, solution: fine, stop: null, ...reduced,
			coarse: { ...low, change: { disp: change(low.disp, fine.max.disp.value), mises: change(low.mises, fine.max.mises.value), principal: change(low.principal, fine.max.principal.value) } },
		};
	} catch (err) {
		const code = errorCode(err);
		return { ...rough, stop: code === 'memory' || code === 'notConverged' ? code : 'failed' };
	}
}

/** 結果の中の大きな配列（Worker から写さずに渡すもの） */
export function transferables(r: Cae3Result): ArrayBufferLike[] {
	if (!r.ok) return [];
	const { surface: s, grid, u, field } = r.solution;
	return [s.position, s.disp, s.mises, s.principal, s.index, s.origin, grid.cellAt, grid.place, grid.nodes, u, field.vertexAt, field.poly].map(a => a.buffer);
}

