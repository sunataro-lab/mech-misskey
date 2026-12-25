/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[windturbine B=3 R=40 tsr=7 naca=4412]: 風車の出力係数と翼に沿った分布（Mech-Misskey で追加。2026.12.0-mech.8）
// 計算の芯は bemt.ts。翼の形は、書いた周速比での理想の形か、chord=根元,先端 と twist=根元,先端 の直線

import type { SectionRow } from '@/utility/bemt.js';
import { atmosphere } from '@/utility/aerospace.js';
import { airfoilTable, bladesOverlap, goldenMax, idealTurbineCp, makeBlade, optimalShape, turbinePoint } from '@/utility/bemt.js';
import { splitArgs } from '@/utility/mech-args.js';
import { finiteNumber } from '@/utility/mech-expr.js';
import { naca4Params } from '@/utility/naca4.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const WINDTURBINE_MAX_LENGTH = 400;

export type WindturbineRange = { min: number; max: number; unit: string; open?: boolean; int?: boolean };

/** 引数の範囲。chord・twist は 2 つの値のそれぞれに当てる */
export const WINDTURBINE_RANGES = {
	/** 翼の枚数 */
	B: { min: 1, max: 12, unit: '', int: true },
	/** 半径 [m] */
	R: { min: 0.05, max: 200, unit: 'm' },
	/** 周速比 */
	tsr: { min: 0.5, max: 20, unit: '' },
	/** 翼全体のピッチ角 [°]（流れに平行になる向きが正） */
	pitch: { min: -20, max: 90, unit: '°' },
	/** 翼の根元の半径 [m] */
	hub: { min: 0, max: 200, unit: 'm', open: true },
	/** 風速 [m/s] */
	V: { min: 0.1, max: 70, unit: 'm/s' },
	chord: { min: 0, max: 200, unit: 'm', open: true },
	twist: { min: -30, max: 90, unit: '°' },
} as const satisfies Record<string, WindturbineRange>;

export type WindturbineKey = keyof typeof WINDTURBINE_RANGES;

const KNOWN = [...Object.keys(WINDTURBINE_RANGES), 'naca'];
/** 根元の半径の範囲（半径に対する比） */
export const HUB_RATIO = { def: 0.1, min: 0.02, max: 0.6 } as const;

export type WindturbineInput = {
	B: number;
	R: number;
	tsr: number;
	naca: string;
	pitch: number;
	hub: number;
	V: number | null;
	/** 根元と先端の翼弦 [m]・ねじり角 [°]。null なら自動 */
	shape: { chord: [number, number]; twist: [number, number] } | null;
};

/**
 * 読めないときの理由。syntax は 名前=値 でない語か同じ名前が 2 つ、option は知らない名前か数でない値、
 * pair は chord・twist が 2 つの値でない、both は chord と twist の片方だけ、hub・chordRatio は半径との比が範囲の外、
 * sonic は翼端の速さが音速以上
 */
export type WindturbineErrorCode = 'tooLong' | 'syntax' | 'option' | 'range' | 'naca' | 'pair' | 'both' | 'hub' | 'chordRatio' | 'sonic';

export type WindturbineParse = { kind: 'ok'; input: WindturbineInput } | { kind: 'error'; code: WindturbineErrorCode; key?: string };

function inRange(v: number, s: WindturbineRange): boolean {
	return v <= s.max && v >= s.min && !(s.open === true && v === s.min) && !(s.int === true && !Number.isInteger(v));
}

/** 海面の標準大気（風車の密度と音速に使う） */
export const SEA_LEVEL = (() => {
	const s = atmosphere(0);
	return { rho: s?.rho ?? 1.225, a: s?.a ?? 340.3 };
})();

/** `$[windturbine …]` の中身を読む。例外は投げない */
export function parseWindturbine(src: string): WindturbineParse {
	const err = (code: WindturbineErrorCode, key?: string): WindturbineParse => ({ kind: 'error', code, key });
	const a = splitArgs(src);
	if (a == null) return err('tooLong');
	if (a.rest.length > 0 || a.dup.length > 0) return err('syntax');
	for (const key of a.kv.keys()) {
		if (!KNOWN.includes(key)) return err('option', key);
	}
	const num: Partial<Record<WindturbineKey, number>> = {};
	for (const key of ['B', 'R', 'tsr', 'pitch', 'hub', 'V'] as const) {
		const raw = a.kv.get(key);
		if (raw == null) continue;
		const v = finiteNumber(raw);
		if (v == null) return err('option', key);
		if (!inRange(v, WINDTURBINE_RANGES[key])) return err('range', key);
		// −0 を 0 に
		num[key] = v + 0;
	}
	const pairs: Partial<Record<'chord' | 'twist', [number, number]>> = {};
	for (const key of ['chord', 'twist'] as const) {
		const raw = a.kv.get(key);
		if (raw == null) continue;
		const parts = raw.split(',');
		const v0 = finiteNumber(parts[0]);
		const v1 = finiteNumber(parts[1]);
		if (parts.length !== 2 || v0 == null || v1 == null) return err('pair', key);
		if (!inRange(v0, WINDTURBINE_RANGES[key]) || !inRange(v1, WINDTURBINE_RANGES[key])) return err('range', key);
		pairs[key] = [v0 + 0, v1 + 0];
	}
	if ((pairs.chord == null) !== (pairs.twist == null)) return err('both', pairs.chord == null ? 'chord' : 'twist');
	const naca = a.kv.get('naca') ?? '4412';
	if (naca4Params(naca) == null) return err('naca');
	const R = num.R ?? 40;
	const hub = num.hub ?? R * HUB_RATIO.def;
	if (hub < R * HUB_RATIO.min * (1 - 1e-9) || hub > R * HUB_RATIO.max * (1 + 1e-9)) return err('hub');
	if (pairs.chord != null && Math.max(...pairs.chord) > R) return err('chordRatio');
	const tsr = num.tsr ?? 7;
	const V = num.V ?? null;
	if (V != null && tipMach(tsr, V) >= 1) return err('sonic');
	return {
		kind: 'ok',
		input: {
			B: num.B ?? 3,
			R,
			tsr,
			naca,
			pitch: num.pitch ?? 0,
			hub,
			V,
			shape: pairs.chord != null && pairs.twist != null ? { chord: pairs.chord, twist: pairs.twist } : null,
		},
	};
}

/** 翼端の速さ（周速と風速を合わせたもの）のマッハ数 */
export function tipMach(tsr: number, V: number): number {
	return V * Math.hypot(1, tsr) / SEA_LEVEL.a;
}

export type WindturbineResult = {
	/** 書いた周速比での値 */
	cp: number;
	ct: number;
	rows: SectionRow[];
	/** 周速比ごとの値。最後に出力が正になる点の次まで（出力が正の点が無ければ全部）。書いた周速比の点までは必ず残す */
	curve: { tsr: number; cp: number; ct: number; ideal: number }[];
	/** 出力係数が最大の点（線図の範囲の中。端なら null） */
	max: { tsr: number; cp: number } | null;
	/** 後流の回転を入れた理想の出力係数（書いた周速比での値） */
	ideal: number;
	/** 根元と先端の翼弦 [m]・ねじり角 [°] */
	shape: { chord: [number, number]; twist: [number, number] };
	/** 自動の形に使った迎角 [°]・揚力係数・揚抗比（形を書いたときは null） */
	design: { alpha: number; cl: number; ld: number } | null;
	overlap: boolean;
	/** 翼弦が半径より長い所があるか（自動の形だけで起きる。書いた形は読むときに断る） */
	tooWide: boolean;
	/** 風速を書いたときの値 */
	wind: { power: number; thrust: number; rpm: number; tipSpeed: number; mach: number } | null;
};

/** 線図の点の数。周速比は、書いた値の 2 倍まで等間隔（12 番目が書いた値） */
export const WINDTURBINE_POINTS = 24;

/** 解く。翼型が解けないときは 'airfoil'、釣り合いが求まらないときは 'failed' */
export function solveWindturbine(input: WindturbineInput): WindturbineResult | 'airfoil' | 'failed' {
	const { B, R, tsr, naca, V } = input;
	const table = airfoilTable(naca);
	if (table == null) return 'airfoil';
	const hub = input.hub / R;
	const pitch = input.pitch * Math.PI / 180;
	const { best, polar } = table;
	const s = input.shape;
	const shapeAt = s == null ? optimalShape(B, tsr, best.cl, best.alpha) : (r: number) => {
		const t = (r - hub) / (1 - hub);
		return {
			chord: (s.chord[0] + (s.chord[1] - s.chord[0]) * t) / R,
			twist: (s.twist[0] + (s.twist[1] - s.twist[0]) * t) * Math.PI / 180,
		};
	};
	const blade = makeBlade(B, hub, shapeAt);
	const at = (x: number) => turbinePoint(blade, polar, x, pitch);
	const op = at(tsr);
	if (op == null) return 'failed';
	const curve: WindturbineResult['curve'] = [];
	let peak = 0;
	let lastPositive = -1;
	for (let k = 1; k <= WINDTURBINE_POINTS; k++) {
		const x = tsr * (2 * k / WINDTURBINE_POINTS);
		const p = at(x);
		if (p == null) continue;
		curve.push({ tsr: x, cp: p.cp, ct: p.ct, ideal: idealTurbineCp(x) });
		if (p.cp > curve[peak].cp) peak = curve.length - 1;
		if (p.cp > 0) lastPositive = curve.length - 1;
	}
	// 薄い翼型では、失速から抜けるまでの低い周速比で出力が一度負になるので、最初の負の点では打ち切らない
	// 書いた周速比の点（図の丸印）は、出力が負でも残す
	if (lastPositive >= 0) curve.length = Math.min(curve.length, Math.max(lastPositive + 2, curve.findIndex(p => p.tsr >= tsr * (1 - 1e-9)) + 1));
	let max: WindturbineResult['max'] = null;
	if (peak > 0 && peak < curve.length - 1 && curve[peak].cp > 0) {
		const x = goldenMax(v => at(v)?.cp ?? -Infinity, curve[peak - 1].tsr, curve[peak + 1].tsr);
		const cp = at(x)?.cp ?? -Infinity;
		// 失速で山が 2 つに分かれると黄金分割が低いほうに寄ることがあるので、線図の点のほうが高ければそちらを使う
		max = cp > curve[peak].cp ? { tsr: x, cp } : { tsr: curve[peak].tsr, cp: curve[peak].cp };
	}
	const root = shapeAt(hub);
	const tip = shapeAt(1);
	const deg = 180 / Math.PI;
	const area = Math.PI * R * R;
	return {
		cp: op.cp,
		ct: op.ct,
		rows: op.rows,
		curve,
		max,
		ideal: idealTurbineCp(tsr),
		shape: { chord: [root.chord * R, tip.chord * R], twist: [root.twist * deg, tip.twist * deg] },
		design: s == null ? { alpha: best.alpha * deg, cl: best.cl, ld: best.cl / best.cd } : null,
		overlap: bladesOverlap(blade, pitch),
		tooWide: Math.max(root.chord, tip.chord, ...blade.chord) > 1 + 1e-9,
		wind: V == null ? null : {
			power: 0.5 * SEA_LEVEL.rho * area * V ** 3 * op.cp,
			thrust: 0.5 * SEA_LEVEL.rho * area * V ** 2 * op.ct,
			rpm: tsr * V / R * 60 / (2 * Math.PI),
			tipSpeed: tsr * V,
			mach: tipMach(tsr, V),
		},
	};
}
