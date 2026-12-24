/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[specspeed pump Q=2 H=30 n=1450] / $[specspeed turbine P=1000 H=100 n=300]: ポンプと水車の比速度（Mech-Misskey で追加。2026.12.0-mech.8）
//
// ポンプ ns = n √Q / H^(3/4)（m³/min・m・min⁻¹）、水車 ns = n √P / H^(5/4)（kW・m・min⁻¹）。
// 両吸込は流量を半分に、多段は揚程を段数で割って、羽根車 1 つの片側で比べる。
// 単位で値が変わるので、ほかの単位の値と無次元の値も出す

import { G0 } from '@/utility/aerospace.js';
import { splitArgs } from '@/utility/mech-args.js';
import { finiteNumber } from '@/utility/mech-expr.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const SPECSPEED_MAX_LENGTH = 400;

export type SpecspeedKind = 'pump' | 'turbine';

export type SpecspeedRange = { min: number; max: number; unit: string; int?: boolean };

/** 引数の範囲。下限が 0 だと、とても小さい値で比速度が無限大になるので、0 より大きい値にしてある */
export const SPECSPEED_RANGES = {
	/** 流量 [m³/min] */
	Q: { min: 1e-6, max: 1e5, unit: 'm³/min' },
	/** 流量 [m³/s] */
	Qs: { min: 1e-6, max: 2000, unit: 'm³/s' },
	/** 全揚程か有効落差 [m] */
	H: { min: 1e-6, max: 10000, unit: 'm' },
	/** 回転数 [min⁻¹] */
	n: { min: 1e-6, max: 200000, unit: 'min⁻¹' },
	/** 段数 */
	stages: { min: 1, max: 100, unit: '', int: true },
	/** 水車の出力 [kW] */
	P: { min: 1e-6, max: 2e6, unit: 'kW' },
} as const satisfies Record<string, SpecspeedRange>;

export type SpecspeedKey = keyof typeof SPECSPEED_RANGES;

const KEYS: Record<SpecspeedKind, readonly SpecspeedKey[]> = {
	pump: ['Q', 'Qs', 'H', 'n', 'stages'],
	turbine: ['P', 'H', 'n'],
};

export type SpecspeedInput =
	| { kind: 'pump'; /** 流量 [m³/min] */ Q: number; H: number; n: number; stages: number; double: boolean }
	| { kind: 'turbine'; P: number; H: number; n: number };

/**
 * 読めないときの理由。kind は pump・turbine が無い、word は知らない語、notFor はもう一方でしか使えない引数、
 * need は要る引数が無い、flow は Q と Qs の両方か、どちらも無い
 */
export type SpecspeedErrorCode = 'tooLong' | 'syntax' | 'kind' | 'word' | 'option' | 'notFor' | 'need' | 'flow' | 'range';

export type SpecspeedParse = { kind: 'ok'; input: SpecspeedInput } | { kind: 'error'; code: SpecspeedErrorCode; key?: string };

/** `$[specspeed …]` の中身を読む。例外は投げない */
export function parseSpecspeed(src: string): SpecspeedParse {
	const err = (code: SpecspeedErrorCode, key?: string): SpecspeedParse => ({ kind: 'error', code, key });
	const a = splitArgs(src);
	if (a == null) return err('tooLong');
	if (a.dup.length > 0 || new Set(a.rest).size !== a.rest.length) return err('syntax');
	const bad = a.rest.find(w => w !== 'pump' && w !== 'turbine' && w !== 'double');
	if (bad != null) return err('word', bad);
	const kinds = a.rest.filter((w): w is SpecspeedKind => w === 'pump' || w === 'turbine');
	if (kinds.length !== 1) return err('kind');
	const kind = kinds[0];
	const double = a.rest.includes('double');
	if (double && kind === 'turbine') return err('notFor', 'double');
	const num: Partial<Record<SpecspeedKey, number>> = {};
	for (const [key, raw] of a.kv) {
		if (!Object.hasOwn(SPECSPEED_RANGES, key)) return err('option', key);
		const k = key as SpecspeedKey;
		if (!KEYS[kind].includes(k)) return err('notFor', key);
		const v = finiteNumber(raw);
		if (v == null) return err('option', key);
		const s: SpecspeedRange = SPECSPEED_RANGES[k];
		if (v > s.max || v < s.min || (s.int === true && !Number.isInteger(v))) return err('range', key);
		num[k] = v;
	}
	if (kind === 'pump' && (num.Q == null) === (num.Qs == null)) return err('flow');
	if (num.H == null) return err('need', 'H');
	if (num.n == null) return err('need', 'n');
	if (kind === 'turbine') {
		if (num.P == null) return err('need', 'P');
		return { kind: 'ok', input: { kind, P: num.P, H: num.H, n: num.n } };
	}
	return { kind: 'ok', input: { kind, Q: num.Q ?? (num.Qs ?? 0) * 60, H: num.H, n: num.n, stages: num.stages ?? 1, double } };
}

export type SpecspeedForm = 'centrifugal' | 'mixed' | 'axial' | 'pelton' | 'francis' | 'kaplan';

export type SpecspeedBand = { form: SpecspeedForm; min: number; max: number };

/**
 * 形式の目安の範囲（ポンプは m³/min・m・min⁻¹、水車は kW・m・min⁻¹ の比速度）。
 * 資料ごとに境目が違うので、読んだ資料の範囲をだいたい含む、重なりのある丸めた帯にした。
 * 読んだもの: D. Apsley, "Pumps and Turbines"（マンチェスター大学の講義資料）、Sulzer Pumps, "Centrifugal Pump Handbook"、
 * アイアール技術者教育研究所「ターボポンプの比速度と吸込比速度」、JICA の小水力の設計の手引き（Design of Generation Equipment）、
 * H. Ramos 編, "Guidelines for Design of Small Hydropower Plants"。ペルトン水車はノズル 1 つ当たりの値
 */
export const SPECSPEED_BANDS: Record<SpecspeedKind, readonly SpecspeedBand[]> = {
	pump: [
		{ form: 'centrifugal', min: 80, max: 600 },
		{ form: 'mixed', min: 400, max: 1300 },
		{ form: 'axial', min: 900, max: 2700 },
	],
	turbine: [
		{ form: 'pelton', min: 8, max: 30 },
		{ form: 'francis', min: 50, max: 400 },
		{ form: 'kaplan', min: 200, max: 1000 },
	],
};

/** 図の横軸（対数）の範囲 */
export const SPECSPEED_AXIS: Record<SpecspeedKind, [number, number]> = { pump: [30, 5000], turbine: [3, 2000] };

const FOOT = 0.3048;
/** 1 米ガロン = 231 立方インチ */
const GALLON = 231 * 0.0254 ** 3;
/** 1 馬力（550 ft·lbf/s）[kW] */
export const HP_KW = 550 * FOOT * 0.45359237 * G0 / 1000;
/** 水の密度 [kg/m³]（水車の無次元の値に使う） */
export const WATER_RHO = 1000;

export type SpecspeedResult = {
	/** 主な値（ポンプは m³/min・m・min⁻¹、水車は kW・m・min⁻¹） */
	ns: number;
	/** ポンプの m³/s・m・min⁻¹ の値（水車は null） */
	nq: number | null;
	/** 米国の単位の値（ポンプは US gal/min・ft、水車は hp・ft） */
	us: number;
	/** 無次元の値（回転数は rad/s。ポンプは形式数 ω√Q/(gH)^(3/4)、水車は ω√(P/ρ)/(gH)^(5/4)） */
	omega: number;
	/** 比速度に使った流量 [m³/min] か出力 [kW] と、揚程か落差 [m] */
	used: { q: number; h: number };
	/** 目安の範囲に入る形式（無ければ空） */
	forms: SpecspeedForm[];
	/** どの範囲にも入らないとき、範囲の全体より小さい・大きい・間 */
	outside: 'below' | 'above' | 'between' | null;
};

export function solveSpecspeed(input: SpecspeedInput): SpecspeedResult {
	const w = input.n * 2 * Math.PI / 60;
	let ns: number;
	let nq: number | null = null;
	let us: number;
	let omega: number;
	let used: { q: number; h: number };
	if (input.kind === 'pump') {
		const q = input.double ? input.Q / 2 : input.Q;
		const h = input.H / input.stages;
		used = { q, h };
		ns = input.n * Math.sqrt(q) / h ** 0.75;
		nq = input.n * Math.sqrt(q / 60) / h ** 0.75;
		us = input.n * Math.sqrt(q / GALLON) / (h / FOOT) ** 0.75;
		omega = w * Math.sqrt(q / 60) / (G0 * h) ** 0.75;
	} else {
		const { P, H } = input;
		used = { q: P, h: H };
		ns = input.n * Math.sqrt(P) / H ** 1.25;
		us = input.n * Math.sqrt(P / HP_KW) / (H / FOOT) ** 1.25;
		omega = w * Math.sqrt(P * 1000 / WATER_RHO) / (G0 * H) ** 1.25;
	}
	const bands = SPECSPEED_BANDS[input.kind];
	const forms = bands.filter(b => ns >= b.min * (1 - 1e-9) && ns <= b.max * (1 + 1e-9)).map(b => b.form);
	const outside = forms.length > 0 ? null : ns < bands[0].min ? 'below' : ns > bands[bands.length - 1].max ? 'above' : 'between';
	return { ns, nq, us, omega, used, forms, outside };
}
