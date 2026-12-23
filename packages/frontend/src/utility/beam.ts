/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[beam …]: はりの曲げ（せん断力図・曲げモーメント図・たわみ）（Mech-Misskey で追加。mech.5）。
// 反力とたわみはオイラー・ベルヌーイのはりの要素の有限要素法で解き（不静定のはりも同じ形で解ける）、
// せん断力と曲げモーメントは、反力と荷重からつり合いで出す（区間の中でも厳密）

import { finiteNumber, onlyKeys, splitKeyValues } from '@/utility/mech-expr.js';
import { SingularError, solveBanded } from '@/utility/mech-linear.js';

export type BeamSupport = 'cantilever' | 'simple' | 'fixed' | 'propped';

export type BeamParams = {
	support: BeamSupport;
	/** 長さ [m] */
	length: number;
	/** 単純支持の支点の位置 [m]（張り出しのはり）。simple のときだけ */
	at: [number, number];
	/** 集中荷重 [kN]（下向きが正）と位置 [m] */
	points: { p: number; x: number }[];
	/** 分布荷重 [kN/m]（下向きが正）と区間 [m] */
	distributed: { w: number; x0: number; x1: number }[];
	/** 集中モーメント [kN·m]（反時計回りが正）と位置 [m] */
	moments: { m: number; x: number }[];
	/** 曲げ剛性 [kN·m²]。無ければたわみは EI で割る前の値を出す */
	ei: number | null;
};

export const BEAM_MAX_LOADS = 10;
const MAX_LENGTH = 1e4;
const MAX_LOAD = 1e9;
/** 要素の数のめやす（荷重の点などで少し増える） */
const ELEMENTS = 120;
/** 節点の間の下限（等分の幅に対する比） */
const MIN_GAP = 1e-2;
/**
 * 支点・荷重の点どうしの間の下限（長さに対する比）。これより近いと、その間の要素の剛性（1/l³）がほかより桁違いに大きくなり、
 * 反力の桁が落ちるか、解けなくなる（L の 1e-9 倍より近いものは同じ点と見なす）
 */
export const BEAM_MIN_SPACING = 5e-5;

const SUPPORTS: Record<string, BeamSupport> = {
	cantilever: 'cantilever', 片持ち: 'cantilever',
	simple: 'simple', 単純: 'simple', 単純支持: 'simple',
	fixed: 'fixed', 両端固定: 'fixed',
	propped: 'propped', 一端固定: 'propped',
};

function parseList<T>(src: string, one: (s: string) => T | null): T[] | null {
	const out: T[] = [];
	for (const part of src.split(',')) {
		if (part === '') continue;
		const v = one(part);
		if (v == null) return null;
		out.push(v);
		if (out.length > BEAM_MAX_LOADS) return null;
	}
	return out;
}

/**
 * `cantilever L=2 P=5@2`、`simple L=6 w=2 P=10@3,5@4.5 EI=2000`、`simple L=8 at=0,6 w=1@0-8` などを読む。
 * 読めない・範囲の外は null
 */
export function parseBeam(src: string): BeamParams | null {
	const { kv, rest } = splitKeyValues(src);
	if (rest.length > 1) return null;
	const support = rest.length === 0 ? 'simple' : (Object.hasOwn(SUPPORTS, rest[0].toLowerCase()) ? SUPPORTS[rest[0].toLowerCase()] : undefined);
	if (support == null) return null;
	if (!onlyKeys(kv, ['L', 'l', 'P', 'w', 'M', 'at', 'EI'])) return null;
	const length = finiteNumber(kv.get('L') ?? kv.get('l'));
	if (length == null || !(length > 0) || length > MAX_LENGTH) return null;

	const inside = (x: number) => x >= 0 && x <= length;
	const load = (v: number) => Math.abs(v) <= MAX_LOAD;
	// @ を省いた P= と M= は片持ちの先端（x = L）。ほかの支え方では x = L が支点に当たり、
	// 荷重が梁に効かないので、@ を必須にする（読めないとして原文を出す）
	const tipDefault = support === 'cantilever' ? length : null;

	const points = parseList(kv.get('P') ?? '', (s) => {
		const [pv, xv] = s.split('@');
		const p = finiteNumber(pv);
		const x = xv == null ? tipDefault : finiteNumber(xv);
		if (p == null || x == null || !load(p) || !inside(x)) return null;
		return { p, x };
	});
	const distributed = parseList(kv.get('w') ?? '', (s) => {
		const [wv, range] = s.split('@');
		const w = finiteNumber(wv);
		if (w == null || !load(w)) return null;
		if (range == null) return { w, x0: 0, x1: length };
		const m = /^([0-9.eE+]+)-([0-9.eE+]+)$/.exec(range);
		if (m == null) return null;
		const x0 = finiteNumber(m[1]);
		const x1 = finiteNumber(m[2]);
		if (x0 == null || x1 == null || !inside(x0) || !inside(x1) || !(x1 > x0)) return null;
		return { w, x0, x1 };
	});
	const moments = parseList(kv.get('M') ?? '', (s) => {
		const [mv, xv] = s.split('@');
		const m = finiteNumber(mv);
		const x = xv == null ? tipDefault : finiteNumber(xv);
		if (m == null || x == null || !load(m) || !inside(x)) return null;
		return { m, x };
	});
	if (points == null || distributed == null || moments == null) return null;
	if (points.length + distributed.length + moments.length > BEAM_MAX_LOADS) return null;

	let at: [number, number] = [0, length];
	const atSrc = kv.get('at');
	if (atSrc != null) {
		if (support !== 'simple') return null;
		const list = atSrc.split(',').map(finiteNumber);
		if (list.length !== 2 || list[0] == null || list[1] == null) return null;
		const [a, b] = [Math.min(list[0], list[1]), Math.max(list[0], list[1])];
		if (!inside(a) || !inside(b) || !(b - a > length * 1e-6)) return null;
		at = [a, b];
	}

	let ei: number | null = null;
	const eiSrc = kv.get('EI');
	if (eiSrc != null) {
		ei = finiteNumber(eiSrc);
		if (ei == null || !(ei > 0) || ei > 1e15) return null;
	}
	return { support, length, at, points, distributed, moments, ei };
}

export type BeamReaction = { x: number; force: number; moment: number | null };

export type BeamResult = {
	reactions: BeamReaction[];
	/** せん断力 [kN]（左の部分の上向きの力の和）。不連続の点は左右の 2 点 */
	shear: [number, number][];
	/** 曲げモーメント [kN·m]（下に凸になる向きが正） */
	moment: [number, number][];
	/** たわみ（上向きが正）。EI があれば [mm]、無ければ EI·v [kN·m³] */
	deflection: [number, number][];
	maxShear: { x: number; v: number };
	maxMoment: { x: number; v: number };
	maxDeflection: { x: number; v: number };
	/** 静定か（不静定なら、反力に EI が要らないことの説明は同じ） */
	indeterminate: boolean;
};

/** 支点の拘束（自由度の番号）。0 = たわみ、1 = たわみ角 */
function supportsOf(p: BeamParams): { x: number; v: boolean; theta: boolean }[] {
	switch (p.support) {
		case 'cantilever': return [{ x: 0, v: true, theta: true }];
		case 'simple': return [{ x: p.at[0], v: true, theta: false }, { x: p.at[1], v: true, theta: false }];
		case 'fixed': return [{ x: 0, v: true, theta: true }, { x: p.length, v: true, theta: true }];
		case 'propped': return [{ x: 0, v: true, theta: true }, { x: p.length, v: true, theta: false }];
	}
}

/** 支点・荷重の点どうしが BEAM_MIN_SPACING より近い */
export class BeamSpacingError extends Error {
	constructor() {
		super('beam points are too close');
	}
}

export function solveBeam(p: BeamParams): BeamResult {
	const L = p.length;
	const supports = supportsOf(p);
	// 節点: 等分の点に、支点・荷重の点・分布荷重の端を足す。
	// 節点の間が短すぎると、その要素の剛性（1/l³）がほかより桁違いに大きく、解くときに特異と見なされる
	// （荷重の点が等分の点のすぐ近くにあるとき）。間が MIN_GAP より短い点は 1 つにまとめ、
	// 両端 → 支点 → 荷重の点などの順に残す（等分の点のほうを外すので、荷重の位置は変わらない）
	const minGap = L / ELEMENTS * MIN_GAP;
	const keyPoints = [...supports.map(s => s.x), ...p.points.map(q => q.x), ...p.moments.map(q => q.x), ...p.distributed.flatMap(d => [d.x0, d.x1])];
	const grid = Array.from({ length: ELEMENTS + 1 }, (_, i) => L * i / ELEMENTS);
	const nodes: number[] = [];
	// 両端・支点・荷重の点は残す（重なりは L·1e-9 で 1 つに）。等分の点は、それらに近すぎるものだけ外す
	for (const x of [0, L, ...keyPoints]) {
		if (!nodes.some(n => Math.abs(n - x) <= L * 1e-9)) nodes.push(x);
	}
	const keys = [...nodes].sort((a, b) => a - b);
	for (let i = 1; i < keys.length; i++) {
		if (keys[i] - keys[i - 1] < L * BEAM_MIN_SPACING * (1 - 1e-6)) throw new BeamSpacingError();
	}
	for (const x of grid) {
		if (!keys.some(n => Math.abs(n - x) <= minGap)) nodes.push(x);
	}
	nodes.sort((a, b) => a - b);
	const nearest = (x: number) => {
		let best = 0;
		for (let i = 1; i < nodes.length; i++) if (Math.abs(nodes[i] - x) < Math.abs(nodes[best] - x)) best = i;
		return best;
	};

	// EI = 1 で解き、あとで割る（反力は EI によらない）
	const n = nodes.length * 2;
	const k = Array.from({ length: n }, () => new Array<number>(n).fill(0));
	const f = new Array<number>(n).fill(0);
	for (let e = 0; e < nodes.length - 1; e++) {
		const l = nodes[e + 1] - nodes[e];
		const ke = [
			[12, 6 * l, -12, 6 * l],
			[6 * l, 4 * l * l, -6 * l, 2 * l * l],
			[-12, -6 * l, 12, -6 * l],
			[6 * l, 2 * l * l, -6 * l, 4 * l * l],
		].map(r => r.map(v => v / l ** 3));
		const dofs = [2 * e, 2 * e + 1, 2 * e + 2, 2 * e + 3];
		for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) k[dofs[i]][dofs[j]] += ke[i][j];
		// 分布荷重の等価な節点の力（要素の中で一様。区間の端は節点にある）
		const mid = (nodes[e] + nodes[e + 1]) / 2;
		let q = 0;
		for (const d of p.distributed) if (mid > d.x0 && mid < d.x1) q -= d.w;
		if (q !== 0) {
			f[dofs[0]] += q * l / 2;
			f[dofs[1]] += q * l * l / 12;
			f[dofs[2]] += q * l / 2;
			f[dofs[3]] -= q * l * l / 12;
		}
	}
	for (const q of p.points) f[2 * nearest(q.x)] -= q.p;
	for (const q of p.moments) f[2 * nearest(q.x) + 1] += q.m;

	const fixedDofs = new Set<number>();
	for (const s of supports) {
		const i = nearest(s.x);
		if (s.v) fixedDofs.add(2 * i);
		if (s.theta) fixedDofs.add(2 * i + 1);
	}
	const free = Array.from({ length: n }, (_, i) => i).filter(i => !fixedDofs.has(i));
	// たわみ角の自由度を L 倍した量（dv/d(x/L)）で解く。剛性行列のたわみの成分（1/l³）とたわみ角の成分（1/l）は
	// 長さの単位で比が変わり、そのままでは短いはり（L = 0.01 m など）を特異と見なすため。
	// 行と列に s を掛けると、行列は長さを L で割って作ったものの 1/L³ 倍になり、比が L によらなくなる
	const s = (dof: number) => dof % 2 === 1 ? 1 / L : 1;
	const kff = free.map(i => free.map(j => k[i][j] * s(i) * s(j)));
	// 要素は隣の節点どうしだけをつなぐので、自由度の順に並べた行列は帯の幅 3（拘束の自由度を抜いても広がらない）。
	// 密に解くと n³ になるので、帯の中だけで解く
	const uf = solveBanded(kff, free.map(i => f[i] * s(i)), 3, 1e-14);
	const u = new Array<number>(n).fill(0);
	free.forEach((dof, i) => { u[dof] = uf[i] * s(dof); });

	// 反力 = K u − F（支点の自由度）
	const reactionAt = (dof: number) => {
		let s = -f[dof];
		for (let j = 0; j < n; j++) s += k[dof][j] * u[j];
		return s;
	};
	const reactions: BeamReaction[] = supports.map((s) => {
		const i = nearest(s.x);
		return { x: nodes[i], force: reactionAt(2 * i), moment: s.theta ? reactionAt(2 * i + 1) : null };
	});

	// つり合いで、断面の左の部分から V と M を出す
	const upward: { x: number; f: number }[] = [
		...reactions.map(r => ({ x: r.x, f: r.force })),
		...p.points.map(q => ({ x: q.x, f: -q.p })),
	];
	const couples: { x: number; m: number }[] = [
		...reactions.filter(r => r.moment != null).map(r => ({ x: r.x, m: r.moment as number })),
		...p.moments,
	];
	const at = (x: number, side: 'left' | 'right'): { v: number; m: number } => {
		const leftOf = (xi: number) => side === 'left' ? xi < x - 1e-12 * L : xi <= x + 1e-12 * L;
		let v = 0;
		let m = 0;
		for (const q of upward) {
			if (!leftOf(q.x)) continue;
			v += q.f;
			m += q.f * (x - q.x);
		}
		for (const d of p.distributed) {
			const b = Math.min(x, d.x1);
			if (b <= d.x0) continue;
			const len = b - d.x0;
			v -= d.w * len;
			m -= d.w * len * (x - (d.x0 + len / 2));
		}
		for (const c of couples) if (leftOf(c.x)) m -= c.m;
		return { v, m };
	};

	const jumps = new Set([...upward.map(q => q.x), ...couples.map(c => c.x)]);
	const shear: [number, number][] = [];
	const moment: [number, number][] = [];
	for (const x of nodes) {
		if (jumps.has(x) && x > 0) {
			const l = at(x, 'left');
			shear.push([x, l.v]);
			moment.push([x, l.m]);
		}
		const r = at(x, x === L ? 'left' : 'right');
		shear.push([x, x === 0 && !jumps.has(0) ? 0 : r.v]);
		moment.push([x, r.m]);
	}
	// 端の外は 0（図を閉じる）
	shear.unshift([0, 0]);
	shear.push([L, 0]);

	const scale = p.ei == null ? 1 : 1000 / p.ei;
	const deflection: [number, number][] = nodes.map((x, i) => [x, u[2 * i] * scale]);

	const maxAbs = (pts: [number, number][]) => pts.reduce((best, [x, v]) => Math.abs(v) > Math.abs(best.v) + 1e-12 ? { x, v } : best, { x: 0, v: 0 });
	return {
		reactions,
		shear,
		moment,
		deflection,
		maxShear: maxAbs(shear),
		maxMoment: maxAbs(moment),
		maxDeflection: maxAbs(deflection),
		indeterminate: fixedDofs.size > 2,
	};
}

export { SingularError };
