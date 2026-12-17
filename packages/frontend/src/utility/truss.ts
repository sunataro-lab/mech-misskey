/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[truss …]: 平面トラス（Mech-Misskey で追加。mech.5）。
// 棒要素の有限要素法（剛性マトリクス法）で、節点の変位・部材の軸力・反力を解く。2 次元の CAE の芯の第 1 段

import { finiteNumber, onlyKeys, splitKeyValues } from '@/utility/mech-expr.js';
import { SingularError, solveDense } from '@/utility/mech-linear.js';

export const TRUSS_MAX_NODES = 40;
export const TRUSS_MAX_MEMBERS = 80;
const MAX_COORD = 1e4;
const MAX_LOAD = 1e9;

export type TrussModel = {
	/** 節点の座標 [m] */
	nodes: [number, number][];
	/** 部材（節点の番号。0 から） */
	members: [number, number][];
	/** 支点: xy = ピン、y = 横に動けるローラー（鉛直を止める）、x = 縦に動けるローラー */
	supports: { node: number; fix: 'xy' | 'x' | 'y' }[];
	/** 荷重 [kN] */
	loads: { node: number; fx: number; fy: number }[];
	/** 軸剛性 EA [kN]（既定は鋼 E = 200 GPa（道路橋の設計で使う 2.0×10⁵ N/mm²）、A = 1000 mm²） */
	ea: number;
};

export const DEFAULT_EA = 200000;

function preset(kind: 'warren' | 'pratt' | 'howe', panels: number, span: number, h: number, p: number): TrussModel {
	const nodes: [number, number][] = [];
	const members: [number, number][] = [];
	const dx = span / panels;
	// 下弦の節点 0..panels、上弦の節点
	for (let i = 0; i <= panels; i++) nodes.push([i * dx, 0]);
	const bottom = (i: number) => i;
	if (kind === 'warren') {
		for (let i = 0; i < panels; i++) nodes.push([(i + 0.5) * dx, h]);
		const top = (i: number) => panels + 1 + i;
		for (let i = 0; i < panels; i++) {
			members.push([bottom(i), bottom(i + 1)]);
			members.push([bottom(i), top(i)]);
			members.push([top(i), bottom(i + 1)]);
			if (i < panels - 1) members.push([top(i), top(i + 1)]);
		}
	} else {
		for (let i = 1; i < panels; i++) nodes.push([i * dx, h]);
		const top = (i: number) => panels + i;
		for (let i = 0; i < panels; i++) members.push([bottom(i), bottom(i + 1)]);
		for (let i = 1; i < panels - 1; i++) members.push([top(i), top(i + 1)]);
		for (let i = 1; i < panels; i++) members.push([bottom(i), top(i)]);
		members.push([bottom(0), top(1)]);
		members.push([top(panels - 1), bottom(panels)]);
		for (let i = 1; i < panels - 1; i++) {
			// 斜材の向き: プラットは中央へ下がる、ハウは中央へ上がる
			const leftHalf = i < panels / 2;
			const pratt = kind === 'pratt';
			if (leftHalf === pratt) members.push([top(i), bottom(i + 1)]);
			else members.push([bottom(i), top(i + 1)]);
		}
	}
	const loads = [];
	for (let i = 1; i < panels; i++) loads.push({ node: bottom(i), fx: 0, fy: -p });
	return { nodes, members, supports: [{ node: 0, fix: 'xy' }, { node: panels, fix: 'y' }], loads, ea: DEFAULT_EA };
}

const ints = (s: string | undefined, max: number): number[] | null => {
	if (s == null || s === '') return [];
	const out: number[] = [];
	for (const part of s.split(',')) {
		const v = finiteNumber(part);
		if (v == null || !Number.isInteger(v) || v < 1 || v > max) return null;
		out.push(v - 1);
	}
	return out;
};

/**
 * `n=0,0;4,0;2,3 m=1-2,2-3,3-1 pin=1 roll=2 load=3,0,-10`（節点は 1 から数える。座標は m、荷重は kN）。
 * 部材を書かなければ、`m=` の代わりに決まった形 `warren panels=4 span=12 h=3 P=10` / `pratt` / `howe`
 */
export function parseTruss(src: string): TrussModel | null {
	const { kv, rest } = splitKeyValues(src);
	let model: TrussModel;
	if (rest.length === 1 && ['warren', 'pratt', 'howe'].includes(rest[0].toLowerCase())) {
		if (!onlyKeys(kv, ['panels', 'span', 'h', 'P', 'EA'])) return null;
		const panels = finiteNumber(kv.get('panels') ?? '4');
		const span = finiteNumber(kv.get('span') ?? '12');
		const h = finiteNumber(kv.get('h') ?? '3');
		const p = finiteNumber(kv.get('P') ?? '10');
		if (panels == null || !Number.isInteger(panels) || panels < 2 || panels > 12) return null;
		if (span == null || !(span > 0) || span > MAX_COORD || h == null || !(h > 0) || h > MAX_COORD) return null;
		if (p == null || Math.abs(p) > MAX_LOAD) return null;
		model = preset(rest[0].toLowerCase() as 'warren' | 'pratt' | 'howe', panels, span, h, p);
	} else {
		if (rest.length > 0) return null;
		if (!onlyKeys(kv, ['n', 'm', 'pin', 'roll', 'rollx', 'load', 'EA'])) return null;
		const nodeSrc = kv.get('n');
		if (nodeSrc == null) return null;
		const nodes: [number, number][] = [];
		for (const part of nodeSrc.split(';')) {
			if (part === '') continue;
			const [x, y, extra] = part.split(',').map(finiteNumber);
			if (x == null || y == null || extra !== undefined || Math.abs(x) > MAX_COORD || Math.abs(y) > MAX_COORD) return null;
			nodes.push([x, y]);
			if (nodes.length > TRUSS_MAX_NODES) return null;
		}
		if (nodes.length < 2) return null;
		const members: [number, number][] = [];
		for (const part of (kv.get('m') ?? '').split(',')) {
			if (part === '') continue;
			const mm = /^(\d+)-(\d+)$/.exec(part);
			if (mm == null) return null;
			const a = Number(mm[1]) - 1;
			const b = Number(mm[2]) - 1;
			if (a < 0 || b < 0 || a >= nodes.length || b >= nodes.length || a === b) return null;
			if (members.some(([p, q]) => (p === a && q === b) || (p === b && q === a))) return null;
			members.push([a, b]);
			if (members.length > TRUSS_MAX_MEMBERS) return null;
		}
		if (members.length === 0) return null;
		const supports: TrussModel['supports'] = [];
		for (const [key, fix] of [['pin', 'xy'], ['roll', 'y'], ['rollx', 'x']] as const) {
			const list = ints(kv.get(key), nodes.length);
			if (list == null) return null;
			for (const node of list) supports.push({ node, fix });
		}
		const loads: TrussModel['loads'] = [];
		for (const part of (kv.get('load') ?? '').split(';')) {
			if (part === '') continue;
			const [nv, fx, fy, extra] = part.split(',').map(finiteNumber);
			if (nv == null || fx == null || fy == null || extra !== undefined) return null;
			if (!Number.isInteger(nv) || nv < 1 || nv > nodes.length || Math.abs(fx) > MAX_LOAD || Math.abs(fy) > MAX_LOAD) return null;
			loads.push({ node: nv - 1, fx, fy });
			if (loads.length > TRUSS_MAX_NODES) return null;
		}
		model = { nodes, members, supports, loads, ea: DEFAULT_EA };
	}
	if (kv.has('EA')) {
		const ea = finiteNumber(kv.get('EA'));
		if (ea == null || !(ea > 0) || ea > 1e15) return null;
		model.ea = ea;
	}
	// 長さ 0 の部材は解けない
	if (model.members.some(([a, b]) => Math.hypot(model.nodes[a][0] - model.nodes[b][0], model.nodes[a][1] - model.nodes[b][1]) === 0)) return null;
	return model;
}

export type TrussResult = {
	/** 変位 [mm] */
	displacements: [number, number][];
	/** 軸力 [kN]（引張が正） */
	forces: number[];
	/** 反力 [kN]（支点ごと） */
	reactions: { node: number; rx: number; ry: number }[];
	maxDisplacement: number;
	/** 静定の次数（m + r − 2j。0 なら静定、正なら不静定） */
	degree: number;
};

export class TrussUnstableError extends Error {
	constructor() {
		super('truss is unstable');
	}
}

export function solveTruss(model: TrussModel): TrussResult {
	const { nodes, members, supports, loads, ea } = model;
	const n = nodes.length * 2;
	const k = Array.from({ length: n }, () => new Array<number>(n).fill(0));
	const geo = members.map(([a, b]) => {
		const dx = nodes[b][0] - nodes[a][0];
		const dy = nodes[b][1] - nodes[a][1];
		const l = Math.hypot(dx, dy);
		return { c: dx / l, s: dy / l, l };
	});
	members.forEach(([a, b], e) => {
		const { c, s, l } = geo[e];
		const t = [c * c, c * s, s * s];
		const local = [[t[0], t[1]], [t[1], t[2]]];
		const dofs = [2 * a, 2 * a + 1, 2 * b, 2 * b + 1];
		for (let i = 0; i < 4; i++) {
			for (let j = 0; j < 4; j++) {
				const sign = (i < 2) === (j < 2) ? 1 : -1;
				k[dofs[i]][dofs[j]] += sign * local[i % 2][j % 2] * ea / l;
			}
		}
	});
	const f = new Array<number>(n).fill(0);
	for (const ld of loads) {
		f[2 * ld.node] += ld.fx;
		f[2 * ld.node + 1] += ld.fy;
	}
	const fixed = new Set<number>();
	for (const s of supports) {
		if (s.fix !== 'y') fixed.add(2 * s.node);
		if (s.fix !== 'x') fixed.add(2 * s.node + 1);
	}
	const free = Array.from({ length: n }, (_, i) => i).filter(i => !fixed.has(i));
	const u = new Array<number>(n).fill(0);
	if (free.length > 0) {
		let uf: number[];
		try {
			uf = solveDense(free.map(i => free.map(j => k[i][j])), free.map(i => f[i]), 1e-9);
		} catch (err) {
			if (err instanceof SingularError) throw new TrussUnstableError();
			throw err;
		}
		free.forEach((dof, i) => { u[dof] = uf[i]; });
	}
	const forces = members.map(([a, b], e) => {
		const { c, s, l } = geo[e];
		const du = u[2 * b] - u[2 * a];
		const dv = u[2 * b + 1] - u[2 * a + 1];
		return ea / l * (c * du + s * dv);
	});
	const reactionDof = (dof: number) => {
		let r = -f[dof];
		for (let j = 0; j < n; j++) r += k[dof][j] * u[j];
		return Math.abs(r) < 1e-9 ? 0 : r;
	};
	const bySupportNode = new Map<number, { rx: number; ry: number }>();
	for (const s of supports) {
		const cur = bySupportNode.get(s.node) ?? { rx: 0, ry: 0 };
		if (s.fix !== 'y') cur.rx = reactionDof(2 * s.node);
		if (s.fix !== 'x') cur.ry = reactionDof(2 * s.node + 1);
		bySupportNode.set(s.node, cur);
	}
	// 変位は m → mm
	const displacements: [number, number][] = nodes.map((_, i) => [u[2 * i] * 1000, u[2 * i + 1] * 1000]);
	return {
		displacements,
		forces: forces.map(v => Math.abs(v) < 1e-9 * Math.max(1, ...forces.map(Math.abs)) ? 0 : v),
		reactions: [...bySupportNode].map(([node, r]) => ({ node, ...r })),
		maxDisplacement: Math.max(0, ...displacements.map(([x, y]) => Math.hypot(x, y))),
		degree: members.length + fixed.size - 2 * nodes.length,
	};
}
