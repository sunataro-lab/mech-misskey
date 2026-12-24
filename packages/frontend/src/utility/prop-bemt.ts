/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[prop D=0.25 pitch=0.11 B=2 n=8000]: プロペラの推力係数・パワー係数・効率と静止推力（Mech-Misskey で追加。2026.12.0-mech.8）
// 計算の芯は bemt.ts。ねじりは一定の幾何ピッチ（どの半径でも 1 回転で pitch だけ進む角度。翼弦線で測る）、翼弦は一定

import { atmosphere } from '@/utility/aerospace.js';
import { airfoilTable, bladesOverlap, goldenMax, makeBlade, propIdealEfficiency, propPoint } from '@/utility/bemt.js';
import { splitArgs } from '@/utility/mech-args.js';
import { finiteNumber } from '@/utility/mech-expr.js';
import { naca4Params } from '@/utility/naca4.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const PROP_MAX_LENGTH = 400;

export type PropRange = { min: number; max: number; unit: string; open?: boolean; int?: boolean };

export const PROP_RANGES = {
	/** 直径 [m] */
	D: { min: 0.02, max: 20, unit: 'm' },
	/** 幾何ピッチ [m] */
	pitch: { min: 0, max: 60, unit: 'm', open: true },
	/** 翼の枚数 */
	B: { min: 1, max: 12, unit: '', int: true },
	/** 回転数 [min⁻¹] */
	n: { min: 1, max: 300000, unit: 'min⁻¹' },
	/** 翼弦 [m] */
	chord: { min: 0, max: 10, unit: 'm', open: true },
	/** 高度 [m] */
	alt: { min: 0, max: 30000, unit: 'm' },
} as const satisfies Record<string, PropRange>;

export type PropKey = keyof typeof PROP_RANGES;

const KEYS = Object.keys(PROP_RANGES) as PropKey[];
const REQUIRED: readonly PropKey[] = ['D', 'pitch', 'n'];
/** ピッチと直径の比の範囲 */
export const PITCH_RATIO = { min: 0.1, max: 3 } as const;
/** 翼弦の、直径に対する初めの比と上限の比 */
export const CHORD_RATIO = { def: 0.1, max: 0.4 } as const;
/** 翼の根元の半径（半径に対する比） */
export const PROP_HUB = 0.2;

export type PropInput = { D: number; pitch: number; B: number; n: number; chord: number; alt: number; naca: string };

/**
 * 読めないときの理由。need は要る引数が無い、pitchRatio・chordRatio は直径との比が範囲の外、sonic は静止で翼端の周速が音速以上。
 * ほかは windturbine.ts と同じ
 */
export type PropErrorCode = 'tooLong' | 'syntax' | 'option' | 'range' | 'need' | 'naca' | 'pitchRatio' | 'chordRatio' | 'sonic';

export type PropParse = { kind: 'ok'; input: PropInput } | { kind: 'error'; code: PropErrorCode; key?: string };

function air(alt: number): { rho: number; a: number } {
	const s = atmosphere(alt);
	return { rho: s?.rho ?? NaN, a: s?.a ?? NaN };
}

/** `$[prop …]` の中身を読む。例外は投げない */
export function parseProp(src: string): PropParse {
	const err = (code: PropErrorCode, key?: string): PropParse => ({ kind: 'error', code, key });
	const a = splitArgs(src);
	if (a == null) return err('tooLong');
	if (a.rest.length > 0 || a.dup.length > 0) return err('syntax');
	for (const key of a.kv.keys()) {
		if (key !== 'naca' && !(KEYS as string[]).includes(key)) return err('option', key);
	}
	const num: Partial<Record<PropKey, number>> = {};
	for (const key of KEYS) {
		const raw = a.kv.get(key);
		if (raw == null) {
			if (REQUIRED.includes(key)) return err('need', key);
			continue;
		}
		const v = finiteNumber(raw);
		if (v == null) return err('option', key);
		const s: PropRange = PROP_RANGES[key];
		if (v > s.max || v < s.min || (s.open === true && v === s.min) || (s.int === true && !Number.isInteger(v))) return err('range', key);
		num[key] = v + 0;
	}
	const naca = a.kv.get('naca') ?? '4412';
	if (naca4Params(naca) == null) return err('naca');
	const { D = 0, pitch = 0, n = 0, B = 2, alt = 0 } = num;
	const pd = pitch / D;
	if (pd < PITCH_RATIO.min * (1 - 1e-9) || pd > PITCH_RATIO.max * (1 + 1e-9)) return err('pitchRatio');
	const chord = num.chord ?? D * CHORD_RATIO.def;
	if (chord > D * CHORD_RATIO.max * (1 + 1e-9)) return err('chordRatio');
	if (Math.PI * n / 60 * D / air(alt).a >= 1) return err('sonic');
	return { kind: 'ok', input: { D, pitch, B, n, chord, alt, naca } };
}

export type PropCurvePoint = {
	/** 前進率 V/(nD) */
	J: number;
	ct: number;
	cp: number;
	/** 効率 Ct J / Cp */
	eta: number;
	/** 運動量理論の上限 */
	ideal: number;
};

export type PropResult = {
	rho: number;
	/** 推力が正の範囲（最後の点は推力がほぼ 0） */
	curve: PropCurvePoint[];
	/** 静止（前進率 0）の推力 [N]・軸の出力 [W]・トルク [N·m]・翼端のマッハ数 */
	still: { ct: number; cp: number; thrust: number; power: number; torque: number; mach: number };
	/** 効率が最大の点。V は飛ぶ速さ [m/s] */
	best: PropCurvePoint & { V: number; thrust: number; power: number; mach: number };
	overlap: boolean;
};

/** 線図の点の数 */
export const PROP_POINTS = 24;

/** 解く。翼型が解けないときは 'airfoil'、静止で推力が出ないか釣り合いが求まらないときは 'failed' */
export function solveProp(input: PropInput): PropResult | 'airfoil' | 'failed' {
	const { D, pitch, B, chord, alt, naca } = input;
	const table = airfoilTable(naca);
	if (table == null) return 'airfoil';
	const { rho, a } = air(alt);
	const rps = input.n / 60;
	const pd = pitch / D;
	const blade = makeBlade(B, PROP_HUB, r => ({ chord: 2 * chord / D, twist: Math.atan(pd / (Math.PI * r)) }));
	const at = (J: number) => propPoint(blade, table.polar, J);
	const zero = at(0);
	if (zero == null || !(zero.ct > 0) || !(zero.cp > 0)) return 'failed';
	const point = (J: number): PropCurvePoint | null => {
		const p = J === 0 ? zero : at(J);
		if (p == null) return null;
		return { J, ct: p.ct, cp: p.cp, eta: p.cp > 0 ? p.ct * J / p.cp : 0, ideal: propIdealEfficiency(p.ct, J) };
	};
	// 推力が 0 になる前進率。解けない所は推力が負の側とみなす
	const pushes = (J: number) => (at(J)?.ct ?? -1) > 0;
	let hi = 1.2 * pd + 0.2;
	for (let i = 0; i < 6 && pushes(hi); i++) hi *= 1.4;
	let lo = 0;
	for (let i = 0; i < 16; i++) {
		const m = (lo + hi) / 2;
		if (pushes(m)) lo = m;
		else hi = m;
	}
	const curve: PropCurvePoint[] = [];
	let peak = 0;
	for (let k = 0; k < PROP_POINTS; k++) {
		const p = point(lo * k / (PROP_POINTS - 1));
		if (p == null) continue;
		curve.push(p);
		if (p.eta > curve[peak].eta) peak = curve.length - 1;
	}
	if (curve.length < 3) return 'failed';
	const jBest = goldenMax(J => point(J)?.eta ?? 0, curve[Math.max(0, peak - 1)].J, curve[Math.min(curve.length - 1, peak + 1)].J);
	const refined = point(jBest);
	// 効率の山が 2 つに分かれると黄金分割が低いほうに寄ることがあるので、線図の点のほうが高ければそちらを使う
	const best = refined != null && refined.eta > curve[peak].eta ? refined : curve[peak];
	const kT = rho * rps ** 2 * D ** 4;
	const kP = rho * rps ** 3 * D ** 5;
	const tip = Math.PI * rps * D;
	const V = best.J * rps * D;
	return {
		rho,
		curve,
		still: {
			ct: zero.ct,
			cp: zero.cp,
			thrust: zero.ct * kT,
			power: zero.cp * kP,
			torque: zero.cp * kP / (2 * Math.PI * rps),
			mach: tip / a,
		},
		best: { ...best, V, thrust: best.ct * kT, power: best.cp * kP, mach: Math.hypot(tip, V) / a },
		overlap: bladesOverlap(blade),
	};
}
