/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[engine 1000,90;2000,130;…]（エンジンの性能曲線）と $[vehicle m=1200 T=150@4000 P=80@6000 …]（走行性能線図と加速）
// （Mech-Misskey で追加。2026.12.0-mech.8）
//
// エンジンの曲線は 2 通り:
//   点の表（回転数, トルク）。間は直線
//   最大トルク T_m@n_T と最高出力 P_N@n_N の 2 点。Leiderman–Khlystov の 3 次式で間を埋める:
//     P/P_N = Aλ + Bλ² − Cλ³、T/T_N = A + Bλ − Cλ²（λ = n/n_N、T_N = P_N/ω_N）
//     条件は、λ = 1 で P = P_N（A + B − C = 1）、トルクの山が n_T（B = 2Cλ_T）、山の高さが T_m。
//     解くと C = (T_m/T_N − 1)/(1 − λ_T)²。係数が 3 つなので「n_N が出力の山になる」ことまでは満たせない
//     （D. Szpica, "New Leiderman–Khlystov Coefficients for Estimating Engine Full Load Characteristics and Performance",
//     Chin. J. Mech. Eng., 2019 の係数の決め方と同じ）
//   正味平均有効圧 p_me = 4πT/V_d（4 ストローク。2 ストロークは 2πT/V_d）、平均ピストン速度 2Sn
//     （J. M. Hill, "MEGR3210 Equation Sheet", UNC Charlotte, 2013）
//
// 車（W = mg cosθ は路面に垂直な重さ、勾配 s = tanθ）:
//   駆動力 F = T i_g i_f η / r、走行抵抗 R = crr W + mg sinθ + ½ρ CdA v²
//     （P. Duysinx, "Vehicle Performance", MECA0527, Univ. of Liège, 2021–2022）
//   駆動輪の限界（荷重の移動 F h/L を入れて F について解いた形。前軸の割合 wf = l_r/L）:
//     前輪 μ W wf/(1 + μh/L)、後輪 μ W (1 − wf)/(1 − μh/L)、四輪 μ W（配分は理想とする）
//     後輪と四輪は、前輪が浮く力 W l_r/h でも止める。1 − μh/L ≤ 0 の後輪は、浮く力だけで決まる
//     （"Vehicle Dynamics and Control", Lecture 2, Linköping Univ. の形）
//   加速度は、回転する部分の慣性を足した見かけの質量 m_eff で (F − R)/m_eff。駆動輪の限界 F_max は路面を伝わる力の限界で、
//     回転する部分を加速する分の力は路面を通らないので、限界にあるときは車体の質量 m で (F_max − R)/m。2 つの小さいほうになる
//     （駆動しない車輪の慣性は無視する）
//   見かけの質量は 1.04 + 0.0025 (i_g i_f)² 倍。乗用車向けの目安で、元の出典は未確認
//   クラッチが滑る間はエンジンの回転が一定なので、変速中（クラッチを切る間）と同じくエンジンの慣性を除いた 1.04 倍にする

import { splitArgs } from '@/utility/mech-args.js';
import { finiteNumber } from '@/utility/mech-expr.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const VEHICLE_MAX_LENGTH = 400;
export const ENGINE_POINTS_MIN = 3;
export const ENGINE_POINTS_MAX = 20;
export const MAX_GEARS = 10;

/** ω [rad/s] にかけると [min⁻¹] になる */
export const RPM_PER_RADS = 60 / (2 * Math.PI);
const G = 9.80665;
/** 標準大気の海面の密度 [kg/m³] */
export const AIR_DENSITY = 1.225;

//#region エンジン（曲線と計算）

export type EnginePoint = { n: number; T: number };

/** 最大トルクと最高出力の 2 点と、そこから決まる 3 次式の係数 */
export type LkCurve = {
	kind: 'lk';
	/** 最大トルク [N·m] とその回転数 [min⁻¹] */
	Tm: number;
	nT: number;
	/** 最高出力 [kW] とその回転数 [min⁻¹] */
	PN: number;
	nN: number;
	/** 最高出力の点のトルク [N·m] */
	TN: number;
	A: number;
	B: number;
	C: number;
	/** 使ってよい回転数の下限（最大トルクの点は必ず入る）と、決めないときの上限 */
	lo: number;
	hi: number;
};

export type PointCurve = { kind: 'points'; points: EnginePoint[]; lo: number; hi: number };

export type EngineCurve = LkCurve | PointCurve;

/** 2 点の式で描く範囲（最高出力の回転数に対する比）と、nmax= で広げられる上限 */
export const LK_RANGE = { lo: 0.2, hi: 1.15, max: 1.5 } as const;
/** 書いた最高出力の回転数と、式の出力の山がこれより離れたら知らせる */
export const LK_SHIFT_LIMIT = 0.05;

/** 2 点から係数を決める。決められないときは理由 */
export function leidermanKhlystov(Tm: number, nT: number, PN: number, nN: number): LkCurve | 'speedOrder' | 'torqueOrder' {
	if (!(nT < nN)) return 'speedOrder';
	const TN = PN * 1000 / (nN / RPM_PER_RADS);
	const eT = Tm / TN;
	if (!(eT > 1)) return 'torqueOrder';
	const l = nT / nN;
	const C = (eT - 1) / ((1 - l) * (1 - l));
	const B = 2 * C * l;
	const A = 1 - B + C;
	return { kind: 'lk', Tm, nT, PN, nN, TN, A, B, C, lo: Math.min(LK_RANGE.lo * nN, nT), hi: LK_RANGE.hi * nN };
}

/** 曲線の折れ目か山の回転数 [min⁻¹]。等間隔の点で調べる・描くときに、とがった所を落とさないように足す */
export function engineKnees(c: EngineCurve): number[] {
	return c.kind === 'points' ? c.points.map(p => p.n) : [c.nT];
}

/** 回転数 n [min⁻¹] でのトルク [N·m]。点の表は、範囲の外では端の値（四則だけ） */
export function engineTorque(c: EngineCurve, n: number): number {
	if (c.kind === 'lk') {
		const x = n / c.nN;
		return c.TN * (c.A + x * (c.B - c.C * x));
	}
	const p = c.points;
	if (n <= p[0].n) return p[0].T;
	for (let k = 1; k < p.length; k++) {
		if (n <= p[k].n) return p[k - 1].T + (p[k].T - p[k - 1].T) * (n - p[k - 1].n) / (p[k].n - p[k - 1].n);
	}
	return p[p.length - 1].T;
}

/** トルク [N·m] と回転数 [min⁻¹] から出力 [kW] */
export function powerKw(T: number, n: number): number {
	return T * (n / RPM_PER_RADS) / 1000;
}

export type EnginePeak = { n: number; T: number; P: number };

/** 範囲 [lo, hi] の中の最大トルクと最高出力（同じ値なら低い回転のほう） */
export function enginePeaks(c: EngineCurve, lo: number, hi: number): { torque: EnginePeak; power: EnginePeak } {
	const at = (n: number): EnginePeak => { const T = engineTorque(c, n); return { n, T, P: powerKw(T, n) }; };
	const cand = [lo, hi];
	if (c.kind === 'lk') cand.push(c.nT, lkPowerPeak(c));
	else {
		for (let k = 0; k < c.points.length; k++) {
			cand.push(c.points[k].n);
			if (k === 0) continue;
			const a = c.points[k - 1];
			const b = c.points[k];
			const s = (b.T - a.T) / (b.n - a.n);
			// 区間の中の出力は n の 2 次式。下がる区間では途中に山がありうる
			if (s < 0) {
				const n = (s * a.n - a.T) / (2 * s);
				if (n > a.n && n < b.n) cand.push(n);
			}
		}
	}
	const all = cand.filter(n => n >= lo && n <= hi).sort((x, y) => x - y).map(at);
	let torque = all[0];
	let power = all[0];
	for (const p of all) {
		if (p.T > torque.T * (1 + 1e-12)) torque = p;
		if (p.P > power.P * (1 + 1e-12)) power = p;
	}
	return { torque, power };
}

/** 2 点の式で出力が山になる回転数。d(P/P_N)/dλ = A + 2Bλ − 3Cλ² = 0 の大きいほうの根 */
export function lkPowerPeak(c: LkCurve): number {
	return c.nN * (c.B + Math.sqrt(c.B * c.B + 3 * c.A * c.C)) / (3 * c.C);
}

/** 書いた最高出力の回転数に対する、式の出力の山のずれ（比） */
export function lkPeakShift(c: LkCurve): number {
	return lkPowerPeak(c) / c.nN - 1;
}

/** 正味平均有効圧 [MPa]（T [N·m]、排気量 [L]） */
export function meanEffectivePressure(T: number, vd: number, twoStroke: boolean): number {
	return (twoStroke ? 2 : 4) * Math.PI * T / (vd * 1e-3) / 1e6;
}

/** 平均ピストン速度 [m/s]（行程 [mm]、回転数 [min⁻¹]） */
export function meanPistonSpeed(strokeMm: number, n: number): number {
	return 2 * (strokeMm / 1000) * n / 60;
}

//#endregion

//#region 書き方の読み取り

/**
 * 読めないときの理由。key は引数の名前、min・max・unit は範囲、value は出す値。
 * atSpace は @ の前後に空白、pair は 値@回転数 の形でない、points は点の数、pointForm は点の書き方、pointOrder は回転数が増えていない、
 * speedOrder・torqueOrder・torqueSign は 2 点の式で描けない組、need は書いていない、engineBoth は 2 点と点の表の両方がある
 */
export type VehicleErrorCode = 'tooLong' | 'syntax' | 'option' | 'range' | 'rangeOpen' | 'need' | 'atSpace' | 'pair'
	| 'points' | 'pointForm' | 'pointOrder' | 'speedOrder' | 'torqueOrder' | 'torqueSign' | 'engineBoth' | 'engineNone' | 'needVd'
	| 'gears' | 'gearOrder' | 'drive' | 'needGm' | 'height';

export type VehicleError = { kind: 'error'; code: VehicleErrorCode; key?: string; min?: number; max?: number; unit?: string; value?: number };

type Range = { min: number; max: number; open?: boolean; unit: string };

const ENGINE_RANGES = {
	n: { min: 0, max: 100000, unit: 'min⁻¹' },
	T: { min: 0, max: 100000, open: true, unit: 'N·m' },
	P: { min: 0, max: 100000, open: true, unit: 'kW' },
	vd: { min: 0.001, max: 1000, unit: 'L' },
	s: { min: 1, max: 3000, unit: 'mm' },
} as const satisfies Record<string, Range>;

function fail(code: VehicleErrorCode, more: Omit<VehicleError, 'kind' | 'code'> = {}): VehicleError {
	return { kind: 'error', code, ...more };
}

function isError(x: unknown): x is VehicleError {
	return typeof x === 'object' && x != null && (x as { kind?: unknown }).kind === 'error';
}

function inRange(v: number, r: Range, key: string): number | VehicleError {
	if (v < r.min || v > r.max || (r.open === true && v === r.min)) return fail(r.open === true ? 'rangeOpen' : 'range', { key, min: r.min, max: r.max, unit: r.unit });
	// −0 を 0 に
	return v + 0;
}

function readNumber(raw: string | undefined, r: Range, key: string): number | VehicleError {
	const v = finiteNumber(raw);
	return v == null ? fail('option', { key }) : inRange(v, r, key);
}

/** T=150 @4000・T=150@ 4000 のように、@ の前後に空白がある */
function hasSpacedAt(a: { kv: Map<string, string>; rest: string[] }): boolean {
	return a.rest.some(w => w.startsWith('@')) || ['T', 'P'].some(k => a.kv.get(k)?.endsWith('@'));
}

/** 150@4000 の形（値と回転数）を読む */
function readPair(raw: string, key: 'T' | 'P'): { v: number; n: number } | VehicleError {
	const parts = raw.split('@');
	if (parts.length !== 2) return fail('pair', { key });
	const a = finiteNumber(parts[0]);
	const b = finiteNumber(parts[1]);
	if (a == null || b == null) return fail('pair', { key });
	const v = inRange(a, ENGINE_RANGES[key], key);
	if (isError(v)) return v;
	const n = inRange(b, { ...ENGINE_RANGES.n, open: true }, 'n');
	if (isError(n)) return n;
	return { v, n };
}

/** 1000,90;2000,130;… を読む（点の数は、数に直す前に数える） */
function readPoints(raw: string): PointCurve | VehicleError {
	const items = raw.split(';').filter(x => x !== '');
	if (items.length < ENGINE_POINTS_MIN || items.length > ENGINE_POINTS_MAX) return fail('points', { value: items.length });
	const points: EnginePoint[] = [];
	for (const item of items) {
		const parts = item.split(',');
		const n = finiteNumber(parts[0]);
		const T = finiteNumber(parts[1]);
		if (parts.length !== 2 || n == null || T == null) return fail('pointForm');
		const n1 = inRange(n, ENGINE_RANGES.n, 'n');
		if (isError(n1)) return n1;
		const T1 = inRange(T, ENGINE_RANGES.T, 'T');
		if (isError(T1)) return T1;
		if (points.length > 0 && !(n1 > points[points.length - 1].n)) return fail('pointOrder');
		points.push({ n: n1, T: T1 });
	}
	return { kind: 'points', points, lo: points[0].n, hi: points[points.length - 1].n };
}

/** nmax= で狭められる幅の下限（決めないときの幅に対する比） */
const MIN_SPAN = 0.01;

/** 点の表か 2 点から曲線を作り、上限の回転数まで決める。defaultMax は nmax= が無いときの決め方 */
function buildCurve(points: string | undefined, kv: Map<string, string>, defaultMax: (c: EngineCurve) => number): { curve: EngineCurve; nMax: number } | VehicleError {
	const rawT = kv.get('T');
	const rawP = kv.get('P');
	let curve: EngineCurve;
	if (points != null) {
		if (rawT != null || rawP != null) return fail('engineBoth');
		const c = readPoints(points);
		if (isError(c)) return c;
		curve = c;
	} else {
		if (rawT == null && rawP == null) return fail('engineNone');
		if (rawT == null || rawP == null) return fail('need', { key: rawT == null ? 'T' : 'P' });
		const t = readPair(rawT, 'T');
		if (isError(t)) return t;
		const p = readPair(rawP, 'P');
		if (isError(p)) return p;
		const c = leidermanKhlystov(t.v, t.n, p.v, p.n);
		if (typeof c === 'string') return fail(c);
		curve = c;
	}
	let nMax: number;
	if (kv.has('nmax')) {
		// 2 点の式は最大トルクの回転数より上、点の表は点の範囲の中。どちらも、図の幅が無くなるほど下限に近い値は断る
		const min = Math.max(curve.kind === 'lk' ? curve.nT : curve.lo, curve.lo + MIN_SPAN * (curve.hi - curve.lo));
		const max = curve.kind === 'lk' ? LK_RANGE.max * curve.nN : curve.hi;
		const v = readNumber(kv.get('nmax'), { min, max, open: true, unit: 'min⁻¹' }, 'nmax');
		if (isError(v)) return v;
		nMax = v;
	} else nMax = defaultMax(curve);
	// 2 点の式のトルクは上に凸なので、両端で正なら間も正
	if (curve.kind === 'lk' && (!(engineTorque(curve, curve.lo) > 0) || !(engineTorque(curve, nMax) > 0))) return fail('torqueSign');
	return { curve, nMax };
}

function unknownKey(kv: Map<string, string>, known: readonly string[]): VehicleError | null {
	for (const key of kv.keys()) {
		if (!known.includes(key)) return fail('option', { key });
	}
	return null;
}

export type EngineInput = {
	curve: EngineCurve;
	/** 描く範囲 [min⁻¹] */
	nMin: number;
	nMax: number;
	/** 排気量 [L]（無ければ null） */
	vd: number | null;
	/** 行程 [mm]（無ければ null） */
	stroke: number | null;
	twoStroke: boolean;
};

export type EngineParse = { kind: 'ok'; input: EngineInput } | VehicleError;

/** `$[engine …]` の中身を読む。例外は投げない */
export function parseEngine(src: string): EngineParse {
	const a = typeof src === 'string' ? splitArgs(src) : null;
	if (a == null) return fail('tooLong');
	if (hasSpacedAt(a)) return fail('atSpace');
	const words = a.rest.filter(w => w !== 'stroke2');
	const twoStroke = words.length < a.rest.length;
	if (a.dup.length > 0 || words.length > 1 || a.rest.length - words.length > 1) return fail('syntax');
	const bad = unknownKey(a.kv, ['T', 'P', 'vd', 's', 'nmax']);
	if (bad != null) return bad;
	// 名前の無い語は点の表だけ
	if (words.length === 1 && !/[,;]/.test(words[0])) return fail('syntax');
	const c = buildCurve(words[0], a.kv, curve => curve.hi);
	if (isError(c)) return c;
	let vd: number | null = null;
	let stroke: number | null = null;
	if (a.kv.has('vd')) {
		const v = readNumber(a.kv.get('vd'), ENGINE_RANGES.vd, 'vd');
		if (isError(v)) return v;
		vd = v;
	}
	if (a.kv.has('s')) {
		const v = readNumber(a.kv.get('s'), ENGINE_RANGES.s, 's');
		if (isError(v)) return v;
		stroke = v;
	}
	// 使われない語を黙って捨てない
	if (twoStroke && vd == null) return fail('needVd');
	return { kind: 'ok', input: { curve: c.curve, nMin: c.curve.lo, nMax: c.nMax, vd, stroke, twoStroke } };
}

/** $[vehicle] の数の引数。def が null のものは要る（nmax・n0・gm は別に決める） */
export const VEHICLE_RANGES = {
	m: { def: null, min: 50, max: 60000, unit: 'kg' },
	if: { def: null, min: 0.5, max: 20, unit: '' },
	r: { def: null, min: 0.1, max: 1.5, unit: 'm' },
	ts: { def: 0.3, min: 0, max: 3, unit: 's' },
	eta: { def: 0.9, min: 0.3, max: 1, unit: '' },
	CdA: { def: 0.65, min: 0, max: 15, unit: 'm²' },
	crr: { def: 0.012, min: 0, max: 0.3, unit: '' },
	grade: { def: 0, min: -30, max: 60, unit: '%' },
	mu: { def: 0.9, min: 0.05, max: 2, unit: '' },
	h: { def: 0.5, min: 0.01, max: 5, unit: 'm' },
	L: { def: 2.6, min: 0.3, max: 20, unit: 'm' },
	wf: { def: 0.6, min: 0.1, max: 0.9, unit: '' },
} as const satisfies Record<string, Range & { def: number | null }>;

export type VehicleKey = keyof typeof VEHICLE_RANGES;
const VEHICLE_KEYS = Object.keys(VEHICLE_RANGES) as VehicleKey[];
const RATIO_RANGE: Range = { min: 0.2, max: 30, unit: '' };
const GM_RANGE: Range = { min: 1, max: 15, unit: '' };
/** 見かけの質量の目安の式を使ってよい i_g i_f の上限 */
export const GAMMA_RATIO_LIMIT = 20;

export type DriveType = 'fwd' | 'rwd' | 'awd';
const DRIVES: readonly string[] = ['fwd', 'rwd', 'awd'];

export type VehicleInput = Record<VehicleKey, number> & {
	curve: EngineCurve;
	/** 各段の比（大きい順） */
	ig: number[];
	drive: DriveType;
	/** 回転の上限と発進の回転数 [min⁻¹] */
	nmax: number;
	n0: number;
	/** 見かけの質量の倍率（null なら目安の式） */
	gm: number | null;
	/** 書いていないので決めた値を使った引数 */
	defaults: string[];
};

export type VehicleParse = { kind: 'ok'; input: VehicleInput } | VehicleError;

/** `$[vehicle …]` の中身を読む。例外は投げない */
export function parseVehicle(src: string): VehicleParse {
	const a = typeof src === 'string' ? splitArgs(src) : null;
	if (a == null) return fail('tooLong');
	if (hasSpacedAt(a)) return fail('atSpace');
	if (a.rest.length > 0 || a.dup.length > 0) return fail('syntax');
	const { kv } = a;
	const bad = unknownKey(kv, [...VEHICLE_KEYS, 'T', 'P', 'curve', 'ig', 'nmax', 'n0', 'drive', 'gm']);
	if (bad != null) return bad;
	const defaults: string[] = [];

	const num = {} as Record<VehicleKey, number>;
	for (const key of VEHICLE_KEYS) {
		const s = VEHICLE_RANGES[key];
		if (kv.has(key)) {
			const v = readNumber(kv.get(key), s, key);
			if (isError(v)) return v;
			num[key] = v;
		} else {
			if (s.def == null) return fail('need', { key });
			num[key] = s.def;
			defaults.push(key);
		}
	}
	if (!(num.h < num.L)) return fail('height');

	const rawIg = kv.get('ig');
	if (rawIg == null) return fail('need', { key: 'ig' });
	const parts = rawIg.split(',');
	if (parts.length > MAX_GEARS) return fail('gears', { value: parts.length });
	const ig: number[] = [];
	for (const p of parts) {
		const v = readNumber(p, RATIO_RANGE, 'ig');
		if (isError(v)) return v;
		if (ig.length > 0 && !(v < ig[ig.length - 1])) return fail('gearOrder');
		ig.push(v);
	}

	const c = buildCurve(kv.get('curve'), kv, (curve) => {
		const top = curve.kind === 'lk' ? curve.nN : enginePeaks(curve, curve.lo, curve.hi).power.n;
		return Math.min(curve.hi, 1.1 * top);
	});
	if (isError(c)) return c;
	if (!kv.has('nmax')) defaults.push('nmax');
	const { curve, nMax } = c;
	let n0: number;
	if (kv.has('n0')) {
		// 上限のすぐ下で発進すると、使える回転の幅が無くなる
		const v = readNumber(kv.get('n0'), { min: curve.lo, max: Math.max(curve.lo, 0.95 * nMax), unit: 'min⁻¹' }, 'n0');
		if (isError(v)) return v;
		n0 = v;
	} else {
		n0 = Math.max(curve.lo, enginePeaks(curve, curve.lo, nMax).torque.n / 2);
		defaults.push('n0');
	}

	const drive = kv.get('drive') ?? 'fwd';
	if (!DRIVES.includes(drive)) return fail('drive');
	if (!kv.has('drive')) defaults.push('drive');

	let gm: number | null = null;
	if (kv.has('gm')) {
		const v = readNumber(kv.get('gm'), GM_RANGE, 'gm');
		if (isError(v)) return v;
		gm = v;
	} else if (ig[0] * num.if > GAMMA_RATIO_LIMIT) return fail('needGm', { value: ig[0] * num.if, max: GAMMA_RATIO_LIMIT });

	return { kind: 'ok', input: { ...num, curve, ig, drive: drive as DriveType, nmax: nMax, n0, gm, defaults } };
}

//#endregion

//#region 加速の芯
// ここから下の「芯」はギア比のゲームでも使う。端末で結果が変わらないように、四則と平方根だけで書く
// （三角関数や非整数のべき乗は、端末で末尾の桁が違ってよい決まりのため）

/** 走行抵抗 f0 + f2 v² [N] */
export type RoadLoad = { f0: number; f2: number };

/** 走らせる車。見かけの質量とトルクの関数は呼ぶ側が決める */
export type RunCar = {
	/** エンジンから車輪までの全体の減速比（段ごと） */
	ratios: readonly number[];
	/** 車の質量 [kg]。駆動輪の限界にあるときの加速度に使う */
	mass: number;
	/** クラッチをつないだときの、段ごとの見かけの質量 [kg] */
	effectiveMass: readonly number[];
	/** 変速中と、発進でクラッチを滑らせる間の見かけの質量（エンジンの慣性を除いた分）[kg] */
	coastMass: number;
	/** 回転数 [min⁻¹] からトルク [N·m] */
	torque: (n: number) => number;
	/** 回転の上限と、クラッチを滑らせて保つ発進の回転数 [min⁻¹] */
	nMax: number;
	nLaunch: number;
	radius: number;
	efficiency: number;
	/** 駆動輪が路面に伝えられる力の限界 [N]。回転する部分を加速する分は含まない */
	maxForce: number;
	road: RoadLoad;
	/** 変速の時間 [s]（刻みの倍数に丸める） */
	shiftTime: number;
};

/** 勾配 s = tanθ の cosθ と sinθ（平方根だけで出す） */
export function slope(s: number): { cos: number; sin: number } {
	const cos = 1 / Math.sqrt(1 + s * s);
	return { cos, sin: s * cos };
}

export function roadLoad(mass: number, crr: number, cda: number, grade: number): RoadLoad {
	const { cos, sin } = slope(grade);
	return { f0: mass * G * (crr * cos + sin), f2: 0.5 * AIR_DENSITY * cda };
}

/** 駆動輪が伝えられる力の限界を、路面に垂直な重さ W で割った値 */
export function tractionCoefficient(drive: DriveType, mu: number, hOverL: number, wf: number): number {
	if (drive === 'fwd') return mu * wf / (1 + mu * hOverL);
	/** 前輪が浮く力 W l_r / h */
	const lift = wf / hOverL;
	if (drive === 'awd') return Math.min(mu, lift);
	const d = 1 - mu * hOverL;
	return d > 0 ? Math.min(mu * (1 - wf) / d, lift) : lift;
}

/** 段 gear で速度 v [m/s] のときのエンジンの回転数（クラッチを滑らせないとき）[min⁻¹] */
export function gearRpm(car: RunCar, gear: number, v: number): number {
	return v * car.ratios[gear] / car.radius * RPM_PER_RADS;
}

/** 段 gear で回転数 n のときの速度 [m/s] */
export function gearSpeed(car: RunCar, gear: number, n: number): number {
	return n / RPM_PER_RADS * car.radius / car.ratios[gear];
}

/** エンジンが出す駆動力 [N]。発進の回転数より下はクラッチを滑らせる。駆動輪の限界は入れない */
export function engineForce(car: RunCar, gear: number, v: number): number {
	const n = Math.min(car.nMax, Math.max(car.nLaunch, gearRpm(car, gear, v)));
	return car.torque(n) * car.ratios[gear] * car.efficiency / car.radius;
}

/** 一定の速度で走るときに出せる駆動力 [N]（駆動輪の限界で頭打ち）。線図・最高速・登れる勾配に使う */
export function driveForce(car: RunCar, gear: number, v: number): number {
	return Math.min(car.maxForce, engineForce(car, gear, v));
}

export function resistance(road: RoadLoad, v: number): number {
	return road.f0 + road.f2 * v * v;
}

/** 段 gear での加速度 [m/s²]。エンジンの力で決まる加速度と、駆動輪の限界で決まる加速度の小さいほう */
export function driveAccel(car: RunCar, gear: number, v: number): number {
	const r = resistance(car.road, v);
	const slipping = gearRpm(car, gear, v) < car.nLaunch;
	const byEngine = (engineForce(car, gear, v) - r) / (slipping ? car.coastMass : car.effectiveMass[gear]);
	return Math.min(byEngine, (car.maxForce - r) / car.mass);
}

function coastAccel(car: RunCar, v: number): number {
	return -resistance(car.road, v) / car.coastMass;
}

/** 変速するかを決めるときに見る値 */
export type ShiftContext = {
	/** 計算の刻みの番号 */
	step: number;
	v: number;
	gear: number;
	/** 今の段の回転数（クラッチを滑らせないとき）[min⁻¹] */
	n: number;
	/** 回転の上限に達した */
	atLimit: boolean;
	accel: number;
	/** 次の段に入れたときの回転数と加速度 */
	nextN: number;
	nextAccel: number;
	/** 変速の間に速度が落ちたあとの、次の段の加速度 */
	nextAccelAfter: number;
	nLaunch: number;
};

/** true を返すと、次の段に変速する（いちばん上の段では呼ばれない） */
export type ShiftRule = (c: ShiftContext) => boolean;

export function shiftContext(car: RunCar, gear: number, v: number, step = 0): ShiftContext {
	const after = Math.max(0, v + coastAccel(car, v) * car.shiftTime);
	const n = gearRpm(car, gear, v);
	return {
		step,
		v,
		gear,
		n,
		atLimit: n >= car.nMax * (1 - 1e-12),
		accel: driveAccel(car, gear, v),
		nextN: gearRpm(car, gear + 1, v),
		nextAccel: driveAccel(car, gear + 1, v),
		nextAccelAfter: driveAccel(car, gear + 1, after),
		nLaunch: car.nLaunch,
	};
}

/**
 * 自動の変速。次の段の加速度が上回るか、回転の上限に達したら変速する。
 * 次の段で加速できないとき（変速すると遅くなる）は変速しない。上限の前では、次の段でクラッチが滑る速度では変速しない
 */
export const autoShift: ShiftRule = (c) => {
	if (!(c.nextAccel > 0) || !(c.nextAccelAfter > 0)) return false;
	return c.atLimit || (c.nextN >= c.nLaunch && c.nextAccel > c.accel);
};

export type RunState = {
	/** 済んだ刻みの数（時間は step × dt） */
	step: number;
	/** 速度 [m/s] と距離 [m] */
	v: number;
	x: number;
	/** 段（0 から） */
	gear: number;
	/** 変速の残りの刻み（0 なら駆動中） */
	shiftLeft: number;
};

export function startState(): RunState {
	return { step: 0, v: 0, x: 0, gear: 0, shiftLeft: 0 };
}

/** 4 次のルンゲ・クッタの 1 刻み。加速度は速度だけの関数 */
export function rk4Step(accel: (v: number) => number, v: number, dt: number): { v: number; dx: number } {
	const k1 = accel(v);
	const k2 = accel(v + dt / 2 * k1);
	const k3 = accel(v + dt / 2 * k2);
	const k4 = accel(v + dt * k3);
	return { v: v + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4), dx: dt * (v + dt / 6 * (k1 + k2 + k3)) };
}

/** 1 刻み進めた状態（元の状態は変えない） */
export function advance(car: RunCar, s: RunState, rule: ShiftRule, dt: number): RunState {
	let { gear, shiftLeft } = s;
	if (shiftLeft === 0 && gear < car.ratios.length - 1 && rule(shiftContext(car, gear, s.v, s.step))) {
		shiftLeft = Math.round(car.shiftTime / dt);
		if (shiftLeft === 0) gear++;
	}
	let r: { v: number; dx: number };
	if (shiftLeft > 0) {
		r = rk4Step(v => coastAccel(car, v), s.v, dt);
		shiftLeft--;
		if (shiftLeft === 0) gear++;
	} else {
		const g = gear;
		r = rk4Step(v => driveAccel(car, g, v), s.v, dt);
		// 回転の上限で頭打ち
		const vLimit = gearSpeed(car, g, car.nMax);
		if (r.v > vLimit) r = { v: vLimit, dx: dt * (s.v + vLimit) / 2 };
	}
	// 坂で止まったら、後ろへは下がらない
	if (r.v < 0) r = { v: 0, dx: dt * s.v / 2 };
	return { step: s.step + 1, v: r.v, x: s.x + r.dx, gear, shiftLeft };
}

export const RUN_DT = 0.01;
export const RUN_LIMIT_S = 120;

export type RunTargets = {
	/** 時間を測る速度 [m/s] と距離 [m] */
	speeds: readonly number[];
	distances: readonly number[];
};

export type RunResult = {
	/** noStart は動き出せない、stopped は途中で止まった、timeout は時間の上限 */
	status: 'done' | 'noStart' | 'stopped' | 'timeout';
	/** 目標ごとの時間 [s]（届かなければ null） */
	speeds: (number | null)[];
	distances: ({ t: number; v: number } | null)[];
	/** 変速を始めた時間・速度と、変速前の段（0 から） */
	shifts: { gear: number; t: number; v: number }[];
	last: RunState;
};

/** 止まった状態から走らせ、目標の時間を測る。全部そろったら打ち切る */
export function simulateRun(car: RunCar, targets: RunTargets, rule: ShiftRule = autoShift, dt = RUN_DT, limit = RUN_LIMIT_S): RunResult {
	const speeds: (number | null)[] = targets.speeds.map(() => null);
	const distances: ({ t: number; v: number } | null)[] = targets.distances.map(() => null);
	const shifts: RunResult['shifts'] = [];
	let left = speeds.length + distances.length;
	let s = startState();
	const end = (status: RunResult['status']): RunResult => ({ status, speeds, distances, shifts, last: s });
	if (!(driveAccel(car, 0, 0) > 0)) return end('noStart');
	const steps = Math.round(limit / dt);
	for (let k = 0; k < steps; k++) {
		const next = advance(car, s, rule, dt);
		if (s.shiftLeft === 0 && (next.shiftLeft > 0 || next.gear !== s.gear)) shifts.push({ gear: s.gear, t: s.step * dt, v: s.v });
		// 刻みの間は直線で内挿する
		for (let i = 0; i < speeds.length; i++) {
			if (speeds[i] == null && next.v >= targets.speeds[i]) {
				speeds[i] = (s.step + (targets.speeds[i] - s.v) / (next.v - s.v)) * dt;
				left--;
			}
		}
		for (let i = 0; i < distances.length; i++) {
			if (distances[i] == null && next.x >= targets.distances[i]) {
				const f = (targets.distances[i] - s.x) / (next.x - s.x);
				distances[i] = { t: (s.step + f) * dt, v: s.v + f * (next.v - s.v) };
				left--;
			}
		}
		s = next;
		if (left === 0) return end('done');
		if (s.v === 0 && s.shiftLeft === 0 && !(driveAccel(car, s.gear, 0) > 0)) return end('stopped');
	}
	return end('timeout');
}

//#endregion

//#region 走行性能

/** 見かけの質量の倍率の目安（i は i_g i_f） */
export function gammaOf(i: number): number {
	return 1.04 + 0.0025 * i * i;
}

/** エンジンの慣性が外れる間（変速中と、クラッチを滑らせる間）の倍率。目安の式の比によらない分で、gm がそれより小さければ gm */
export function coastGamma(gm: number | null): number {
	return Math.min(gm ?? Infinity, gammaOf(0));
}

export function vehicleCar(input: VehicleInput): RunCar {
	const { curve, m, gm } = input;
	const ratios = input.ig.map(i => i * input.if);
	const grade = input.grade / 100;
	return {
		ratios,
		mass: m,
		effectiveMass: ratios.map(i => m * (gm ?? gammaOf(i))),
		coastMass: m * coastGamma(gm),
		torque: n => engineTorque(curve, n),
		nMax: input.nmax,
		nLaunch: input.n0,
		radius: input.r,
		efficiency: input.eta,
		maxForce: tractionCoefficient(input.drive, input.mu, input.h / input.L, input.wf) * m * G * slope(grade).cos,
		road: roadLoad(m, input.crr, input.CdA, grade),
		shiftTime: input.ts,
	};
}

/** 1 つの段の回転の範囲を調べる点の数 */
const SCAN = 300;

/** 段 gear で、発進の回転数から上限までの調べる速度（等間隔の点と knees の回転数。低い順）[m/s] */
function scanSpeeds(car: RunCar, gear: number, knees: readonly number[]): number[] {
	const lo = gearSpeed(car, gear, car.nLaunch);
	const hi = gearSpeed(car, gear, car.nMax);
	const vs: number[] = [];
	for (let k = 0; k <= SCAN; k++) vs.push(lo + (hi - lo) * k / SCAN);
	for (const n of knees) {
		if (n > car.nLaunch && n < car.nMax) vs.push(gearSpeed(car, gear, n));
	}
	return vs.sort((a, b) => a - b);
}

export type TopSpeed = {
	v: number;
	gear: number;
	/** rev は回転の上限、balance は駆動力と抵抗の釣り合いで決まる */
	by: 'rev' | 'balance';
};

/**
 * 最高速。段ごとに、駆動力が抵抗以上のいちばん速い所を探す。クラッチを滑らせる範囲（発進の回転数より下）は含めない。
 * どの段でも釣り合う所が無ければ null。knees は、等間隔の点のほかに調べる回転数 [min⁻¹]
 */
export function topSpeed(car: RunCar, knees: readonly number[] = []): TopSpeed | null {
	let best: TopSpeed | null = null;
	for (let gear = 0; gear < car.ratios.length; gear++) {
		const net = (v: number) => driveForce(car, gear, v) - resistance(car.road, v);
		const lo = gearSpeed(car, gear, car.nLaunch);
		const hi = gearSpeed(car, gear, car.nMax);
		let found: TopSpeed | null = null;
		if (net(hi) >= 0) found = { v: hi, gear, by: 'rev' };
		else {
			const vs = scanSpeeds(car, gear, knees);
			for (let k = vs.length - 2; k >= 0; k--) {
				let a = vs[k];
				if (net(a) < 0) continue;
				let b = vs[k + 1];
				for (let j = 0; j < 50; j++) {
					const c = (a + b) / 2;
					if (net(c) >= 0) a = c;
					else b = c;
				}
				found = { v: a, gear, by: 'balance' };
				break;
			}
		}
		if (found != null && found.v > 0 && (best == null || found.v >= best.v)) best = found;
	}
	return best;
}

/** クラッチを滑らせて発進の回転数を保ったまま出せる速度のいちばん速いもの（駆動力は一定）。どの段でも動けなければ null */
export function slipSpeed(car: RunCar): { v: number; gear: number } | null {
	let best: { v: number; gear: number } | null = null;
	for (let gear = 0; gear < car.ratios.length; gear++) {
		const spare = driveForce(car, gear, 0) - car.road.f0;
		if (!(spare > 0)) continue;
		const v = Math.min(gearSpeed(car, gear, car.nLaunch), car.road.f2 > 0 ? Math.sqrt(spare / car.road.f2) : Infinity);
		if (best == null || v > best.v) best = { v, gear };
	}
	return best;
}

/** sinθ + c cosθ = q を満たす θ（−90°〜90°）。q が大きすぎて常に左辺が小さいなら 90°、小さすぎて届かないなら −90° */
function slopeAngle(c: number, q: number): number {
	const a = Math.sqrt(1 + c * c);
	if (q >= a) return Math.PI / 2;
	if (q <= -a) return -Math.PI / 2;
	return Math.max(-Math.PI / 2, Math.asin(q / a) - Math.atan(c));
}

export type Gradeability = {
	/** 登れる勾配 tanθ（0 以下なら平らな道でも進めない） */
	grade: number;
	/** 駆動輪の限界で決まる */
	byTraction: boolean;
};

/**
 * 段ごとに、一定の速度で登れるいちばん急な勾配。力の釣り合い F − ½ρCdA v² = mg (sinθ + crr cosθ) を、
 * エンジンの力（F が一定）と駆動輪の限界（F = k mg cosθ）のそれぞれで θ について解き、小さいほうを取る
 */
export function gradeability(input: VehicleInput): Gradeability[] {
	const car = vehicleCar(input);
	const weight = input.m * G;
	const k = tractionCoefficient(input.drive, input.mu, input.h / input.L, input.wf);
	const free = { ...car, maxForce: Infinity };
	const knees = engineKnees(input.curve);
	return car.ratios.map((_, gear) => {
		let best = { angle: -Infinity, byTraction: false };
		for (const v of scanSpeeds(car, gear, knees)) {
			const drag = car.road.f2 * v * v;
			const engine = slopeAngle(input.crr, (driveForce(free, gear, v) - drag) / weight);
			const tire = slopeAngle(input.crr - k, -drag / weight);
			const angle = Math.min(engine, tire);
			if (angle > best.angle) best = { angle, byTraction: tire < engine };
		}
		return { grade: Math.tan(best.angle), byTraction: best.byTraction };
	});
}

/** 段ごとの最大の駆動力 [N] と、それが駆動輪の限界で決まるか。図の点からではなく、曲線の最大トルクから出す */
export function maxDriveForces(input: VehicleInput): { force: number; byTraction: boolean }[] {
	const car = vehicleCar(input);
	const { T } = enginePeaks(input.curve, input.n0, input.nmax).torque;
	return car.ratios.map((ratio) => {
		const engine = T * ratio * car.efficiency / car.radius;
		return { force: Math.min(engine, car.maxForce), byTraction: engine >= car.maxForce };
	});
}

/** 自動の変速で、段ごとの次の段に変速する速度 [m/s]（変速しないなら null。いちばん上の段は含まない） */
export function shiftSpeeds(car: RunCar): (number | null)[] {
	const out: (number | null)[] = [];
	let from = 0;
	for (let gear = 0; gear < car.ratios.length - 1; gear++) {
		const hi = gearSpeed(car, gear, car.nMax);
		const ok = (v: number) => autoShift(shiftContext(car, gear, v));
		let found: number | null = null;
		if (out.length === 0 || out[gear - 1] != null) {
			for (let k = 0; k <= SCAN; k++) {
				let b = from + (hi - from) * k / SCAN;
				if (!ok(b)) continue;
				if (k > 0) {
					let a = from + (hi - from) * (k - 1) / SCAN;
					for (let j = 0; j < 40; j++) {
						const c = (a + b) / 2;
						if (ok(c)) b = c;
						else a = c;
					}
				}
				found = b;
				break;
			}
		}
		out.push(found);
		if (found != null) from = found;
	}
	return out;
}

export type VehicleResult = {
	car: RunCar;
	top: TopSpeed | null;
	/** クラッチを滑らせたままのほうが最高速より速いとき、その速度（そうでなければ null） */
	slip: { v: number; gear: number } | null;
	forces: { force: number; byTraction: boolean }[];
	grades: Gradeability[];
	shifts: (number | null)[];
	run: RunResult;
	/** 0–100 km/h [s]、0–400 m [s] と通過速度 [m/s] */
	t100: number | null;
	t400: { t: number; v: number } | null;
};

export function solveVehicle(input: VehicleInput): VehicleResult {
	const car = vehicleCar(input);
	const run = simulateRun(car, { speeds: [100 / 3.6], distances: [400] });
	const top = topSpeed(car, engineKnees(input.curve));
	const slip = slipSpeed(car);
	return {
		car,
		top,
		slip: slip != null && slip.v > (top?.v ?? 0) * (1 + 1e-9) ? slip : null,
		forces: maxDriveForces(input),
		grades: gradeability(input),
		shifts: shiftSpeeds(car),
		run,
		t100: run.speeds[0],
		t400: run.distances[0],
	};
}

//#endregion
