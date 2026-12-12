/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[cycle otto r=10]: 空気標準サイクル（理想気体・比熱一定）の p-v 線図・T-s 線図と熱効率（Mech-Misskey で追加。mech.6）。
// 作動流体 1 kg あたりで計算する。蒸気や冷媒のように表の値が要るものは扱わない

import { readNumbers, splitArgs } from '@/utility/mech-args.js';

export const CYCLE_KINDS = ['otto', 'diesel', 'sabathe', 'brayton', 'carnot'] as const;
export type CycleKind = typeof CYCLE_KINDS[number];

const ALIASES: Record<string, CycleKind> = {
	otto: 'otto', diesel: 'diesel', sabathe: 'sabathe', dual: 'sabathe', brayton: 'brayton', carnot: 'carnot',
};

export type CycleInput = {
	kind: CycleKind;
	/** 圧縮比（オットー・ディーゼル・サバテ） */
	r: number;
	/** 締切比（ディーゼル・サバテ） */
	rc: number;
	/** 圧力比（ブレイトンは圧縮機の圧力比、サバテは等積で上がる圧力の比） */
	rp: number;
	/** 比熱比 */
	k: number;
	/** 気体定数 [kJ/(kg·K)] */
	R: number;
	/** 吸気の温度 [K]・圧力 [kPa] */
	T1: number;
	p1: number;
	/** 最高温度 [K]（オットー・ブレイトン） */
	T3: number;
	/** カルノーの高温・低温の熱源 [K] と、等温で膨張する体積の比 */
	TH: number;
	TL: number;
	ve: number;
};

/** 主なつまみ（種類ごとに 1 つ） */
export function mainKnob(kind: CycleKind): { key: 'r' | 'rp' | 'TH'; min: number; max: number } {
	if (kind === 'brayton') return { key: 'rp', min: 1.5, max: 40 };
	if (kind === 'carnot') return { key: 'TH', min: 350, max: 3000 };
	return { key: 'r', min: 2, max: 25 };
}

export function parseCycle(src: string): CycleInput | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 1) return null;
	const name = (a.rest[0] ?? 'otto').toLowerCase();
	if (!Object.hasOwn(ALIASES, name)) return null;
	const kind = ALIASES[name];
	const v = readNumbers(a.kv, {
		r: { def: kind === 'otto' ? 10 : 18, min: 1, max: 50, open: true },
		rc: { def: kind === 'sabathe' ? 1.5 : 2, min: 1, max: 20, open: true },
		rp: { def: kind === 'sabathe' ? 1.5 : 10, min: 1, max: 100, open: true },
		k: { def: 1.4, min: 1, max: 2, open: true },
		R: { def: 0.287, min: 0, max: 10, open: true },
		T1: { def: 300, min: 0, max: 3000, open: true },
		p1: { def: 100, min: 0, max: 1e5, open: true },
		T3: { def: kind === 'brayton' ? 1400 : 1800, min: 0, max: 5000, open: true },
		TH: { def: 1000, min: 0, max: 5000, open: true },
		TL: { def: 300, min: 0, max: 5000, open: true },
		ve: { def: 3, min: 1, max: 100, open: true },
	});
	if (v == null) return null;
	return { kind, ...v };
}

export type CycleState = { p: number; v: number; T: number; s: number };
export type ProcessKind = 'isentropic' | 'isochoric' | 'isobaric' | 'isothermal';

export type CycleResult = {
	states: CycleState[];
	processes: { from: number; to: number; kind: ProcessKind; q: number }[];
	/** 線図に描く点の並び（p-v と T-s） */
	pv: [number, number][];
	ts: [number, number][];
	/** 受け取る熱・捨てる熱・正味の仕事 [kJ/kg] */
	qIn: number;
	qOut: number;
	wNet: number;
	eta: number;
	/** 教科書の式で出した熱効率（確かめ用） */
	etaFormula: number;
	/** 平均有効圧 [kPa] */
	mep: number;
};

/** 読めない組み合わせ（締切比が圧縮比より大きい・最高温度が圧縮後より低いなど）は理由の名前 */
export type CycleError = 'rc' | 'T3' | 'TH';

export function solveCycle(c: CycleInput): CycleResult | CycleError {
	const { k, R, T1, p1 } = c;
	const cv = R / (k - 1);
	const cp = k * cv;
	const st = (T: number, v: number) => ({ T, v });
	const s1v = R * T1 / p1;
	const list: { T: number; v: number }[] = [];
	const kinds: ProcessKind[] = [];
	let etaFormula = NaN;
	const isen = (T: number, v: number, v2: number) => T * (v / v2) ** (k - 1);
	switch (c.kind) {
		case 'otto': {
			const v2 = s1v / c.r;
			const T2 = isen(T1, s1v, v2);
			if (c.T3 <= T2) return 'T3';
			const T4 = isen(c.T3, v2, s1v);
			list.push(st(T1, s1v), st(T2, v2), st(c.T3, v2), st(T4, s1v));
			kinds.push('isentropic', 'isochoric', 'isentropic', 'isochoric');
			etaFormula = 1 - c.r ** (1 - k);
			break;
		}
		case 'diesel': {
			if (c.rc >= c.r) return 'rc';
			const v2 = s1v / c.r;
			const T2 = isen(T1, s1v, v2);
			const v3 = v2 * c.rc;
			const T3 = T2 * c.rc;
			const T4 = isen(T3, v3, s1v);
			list.push(st(T1, s1v), st(T2, v2), st(T3, v3), st(T4, s1v));
			kinds.push('isentropic', 'isobaric', 'isentropic', 'isochoric');
			etaFormula = 1 - (c.rc ** k - 1) / (c.r ** (k - 1) * k * (c.rc - 1));
			break;
		}
		case 'sabathe': {
			if (c.rc >= c.r) return 'rc';
			const v2 = s1v / c.r;
			const T2 = isen(T1, s1v, v2);
			const T2b = T2 * c.rp;
			const v3 = v2 * c.rc;
			const T3 = T2b * c.rc;
			const T4 = isen(T3, v3, s1v);
			list.push(st(T1, s1v), st(T2, v2), st(T2b, v2), st(T3, v3), st(T4, s1v));
			kinds.push('isentropic', 'isochoric', 'isobaric', 'isentropic', 'isochoric');
			etaFormula = 1 - (c.rp * c.rc ** k - 1) / (c.r ** (k - 1) * ((c.rp - 1) + k * c.rp * (c.rc - 1)));
			break;
		}
		case 'brayton': {
			const T2 = T1 * c.rp ** ((k - 1) / k);
			if (c.T3 <= T2) return 'T3';
			const p2 = p1 * c.rp;
			const T4 = c.T3 / c.rp ** ((k - 1) / k);
			list.push(st(T1, s1v), st(T2, R * T2 / p2), st(c.T3, R * c.T3 / p2), st(T4, R * T4 / p1));
			kinds.push('isentropic', 'isobaric', 'isentropic', 'isobaric');
			etaFormula = 1 - c.rp ** ((1 - k) / k);
			break;
		}
		case 'carnot': {
			if (c.TH <= c.TL) return 'TH';
			const v1 = R * c.TL / p1;
			const v2 = v1 * (c.TL / c.TH) ** (1 / (k - 1));
			const v3 = v2 * c.ve;
			const v4 = v3 * (c.TH / c.TL) ** (1 / (k - 1));
			list.push(st(c.TL, v1), st(c.TH, v2), st(c.TH, v3), st(c.TL, v4));
			kinds.push('isentropic', 'isothermal', 'isentropic', 'isothermal');
			etaFormula = 1 - c.TL / c.TH;
			break;
		}
	}
	const T0 = list[0].T;
	const v0 = list[0].v;
	const entropy = (T: number, v: number) => cv * Math.log(T / T0) + R * Math.log(v / v0);
	const states = list.map(({ T, v }) => ({ T, v, p: R * T / v, s: entropy(T, v) }));
	const pv: [number, number][] = [];
	const ts: [number, number][] = [];
	const processes: CycleResult['processes'] = [];
	let qIn = 0;
	let qOut = 0;
	const N = 40;
	for (let i = 0; i < states.length; i++) {
		const a = states[i];
		const b = states[(i + 1) % states.length];
		const kind = kinds[i];
		for (let j = 0; j <= N; j++) {
			const f = j / N;
			let T: number;
			let v: number;
			switch (kind) {
				case 'isentropic':
					v = a.v * (b.v / a.v) ** f;
					T = a.T * (a.v / v) ** (k - 1);
					break;
				case 'isothermal':
					v = a.v * (b.v / a.v) ** f;
					T = a.T;
					break;
				case 'isochoric':
					T = a.T + (b.T - a.T) * f;
					v = a.v;
					break;
				case 'isobaric':
					T = a.T + (b.T - a.T) * f;
					v = R * T / a.p;
					break;
			}
			pv.push([v, R * T / v]);
			ts.push([entropy(T, v), T]);
		}
		const q = kind === 'isochoric' ? cv * (b.T - a.T)
			: kind === 'isobaric' ? cp * (b.T - a.T)
			: kind === 'isothermal' ? R * a.T * Math.log(b.v / a.v)
			: 0;
		if (q > 0) qIn += q; else qOut -= q;
		processes.push({ from: i, to: (i + 1) % states.length, kind, q });
	}
	const wNet = qIn - qOut;
	const vs = states.map(s => s.v);
	return { states, processes, pv, ts, qIn, qOut, wNet, eta: wNet / qIn, etaFormula, mep: wNet / (Math.max(...vs) - Math.min(...vs)) };
}
