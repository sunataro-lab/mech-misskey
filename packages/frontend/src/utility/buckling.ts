/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[buckling …]: 柱の座屈（オイラーの式とジョンソンの放物線の式）（Mech-Misskey で追加。mech.5）。
// 細長比 λ = KL/r が λc = π√(2E/σy) より大きければオイラー、小さければジョンソン（どちらも接する）

import { finiteNumber, onlyKeys, splitKeyValues } from '@/utility/mech-expr.js';

export type Section =
	| { kind: 'round'; d: number }
	| { kind: 'pipe'; d: number; t: number }
	| { kind: 'rect'; b: number; h: number }
	| { kind: 'custom'; a: number; i: number };

export type BucklingParams = {
	/** 長さ [mm] */
	length: number;
	/** 有効長さの係数 K */
	k: number;
	/** 端の条件の名前（K を名前で選んだとき） */
	end: string | null;
	/** ヤング率 [GPa] */
	e: number;
	/** 降伏応力（比例限度の代わり） [MPa] */
	sy: number;
	section: Section;
};

export type BucklingResult = {
	area: number;
	/** 断面二次モーメント（弱い軸） [mm⁴] */
	inertia: number;
	/** 断面二次半径 [mm] */
	r: number;
	slenderness: number;
	transition: number;
	formula: 'euler' | 'johnson';
	/** 座屈応力 [MPa] */
	sigmaCr: number;
	/** 座屈荷重 [kN] */
	load: number;
	/** 曲線の点（λ, σcr） */
	euler: [number, number][];
	johnson: [number, number][];
	lambdaMax: number;
};

/** 端の条件と、理論の有効長さの係数 */
export const END_CONDITIONS: Record<string, number> = {
	pinned: 1,
	fixed: 0.5,
	'fixed-pinned': 0.7,
	cantilever: 2,
	両端回転: 1,
	両端固定: 0.5,
	一端固定他端回転: 0.7,
	一端固定他端自由: 2,
};

const pos = (v: number | null, max = 1e7): v is number => v != null && v > 0 && v <= max;

/** `L=1000 d=20 E=200 sy=245 end=pinned` など（E の既定は鋼の 200 GPa）。断面は d= / pipe=外径x厚さ / rect=幅x高さ / A= と I= */
export function parseBuckling(src: string): BucklingParams | null {
	const { kv, rest } = splitKeyValues(src);
	if (!onlyKeys(kv, ['L', 'E', 'sy', 'K', 'end', 'd', 'pipe', 'rect', 'A', 'I'])) return null;
	let end: string | null = null;
	let k = 1;
	for (const word of rest) {
		if (!Object.hasOwn(END_CONDITIONS, word)) return null;
		end = word;
	}
	if (kv.has('end')) {
		const name = kv.get('end') as string;
		if (!Object.hasOwn(END_CONDITIONS, name)) return null;
		end = name;
	}
	if (end != null) k = END_CONDITIONS[end];
	if (kv.has('K')) {
		const kk = finiteNumber(kv.get('K'));
		if (!pos(kk, 10)) return null;
		k = kk;
		end = null;
	}
	const length = finiteNumber(kv.get('L'));
	const e = finiteNumber(kv.get('E') ?? '200');
	const sy = finiteNumber(kv.get('sy') ?? '245');
	if (!pos(length) || !pos(e, 1e4) || !pos(sy, 1e5)) return null;

	const pair = (s: string | undefined) => {
		if (s == null) return null;
		const m = /^([0-9.eE+]+)[x×*]([0-9.eE+]+)$/.exec(s);
		if (m == null) return null;
		const a = finiteNumber(m[1]);
		const b = finiteNumber(m[2]);
		return pos(a) && pos(b) ? [a, b] as const : null;
	};
	let section: Section | null = null;
	if (kv.has('d')) {
		const d = finiteNumber(kv.get('d'));
		if (!pos(d)) return null;
		section = { kind: 'round', d };
	} else if (kv.has('pipe')) {
		const p = pair(kv.get('pipe'));
		if (p == null || !(p[1] < p[0] / 2)) return null;
		section = { kind: 'pipe', d: p[0], t: p[1] };
	} else if (kv.has('rect')) {
		const p = pair(kv.get('rect'));
		if (p == null) return null;
		section = { kind: 'rect', b: p[0], h: p[1] };
	} else if (kv.has('A') || kv.has('I')) {
		const a = finiteNumber(kv.get('A'));
		const i = finiteNumber(kv.get('I'));
		if (!pos(a) || !pos(i, 1e15)) return null;
		section = { kind: 'custom', a, i };
	}
	if (section == null) return null;
	return { length, k, end, e, sy, section };
}

export function sectionProps(s: Section): { area: number; inertia: number } {
	switch (s.kind) {
		case 'round': return { area: Math.PI * s.d ** 2 / 4, inertia: Math.PI * s.d ** 4 / 64 };
		case 'pipe': {
			const di = s.d - 2 * s.t;
			return { area: Math.PI * (s.d ** 2 - di ** 2) / 4, inertia: Math.PI * (s.d ** 4 - di ** 4) / 64 };
		}
		// 弱い軸（小さい方の辺が曲がる向き）
		case 'rect': return { area: s.b * s.h, inertia: Math.max(s.b, s.h) * Math.min(s.b, s.h) ** 3 / 12 };
		case 'custom': return { area: s.a, inertia: s.i };
	}
}

export function buckling(p: BucklingParams): BucklingResult {
	const { area, inertia } = sectionProps(p.section);
	const E = p.e * 1000;
	const r = Math.sqrt(inertia / area);
	const slenderness = p.k * p.length / r;
	const transition = Math.PI * Math.sqrt(2 * E / p.sy);
	const formula = slenderness >= transition ? 'euler' : 'johnson';
	const sigmaCr = formula === 'euler'
		? Math.PI ** 2 * E / slenderness ** 2
		: p.sy - (p.sy ** 2 / (4 * Math.PI ** 2 * E)) * slenderness ** 2;
	const lambdaMax = Math.max(transition * 2, slenderness * 1.25);
	const euler: [number, number][] = [];
	const johnson: [number, number][] = [];
	const N = 120;
	for (let i = 0; i <= N; i++) {
		const l = lambdaMax * i / N;
		if (l > 0) {
			const s = Math.PI ** 2 * E / l ** 2;
			// 降伏応力の 2 倍より上は図の外（切る）
			if (s <= p.sy * 2) euler.push([l, s]);
		}
		if (l <= transition) johnson.push([l, p.sy - (p.sy ** 2 / (4 * Math.PI ** 2 * E)) * l ** 2]);
	}
	johnson.push([transition, p.sy / 2]);
	return { area, inertia, r, slenderness, transition, formula, sigmaCr, load: sigmaCr * area / 1000, euler, johnson, lambdaMax };
}
