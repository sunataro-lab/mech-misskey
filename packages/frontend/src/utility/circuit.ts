/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[circuit rc-low R=1k C=100n]: フィルタとオペアンプの基本回路（Mech-Misskey で追加）。
// 部品の値から伝達関数を組み、ボード線図・遮断周波数・Q を出す。単位は Ω・F・H・Hz、角周波数は rad/s。
//
// 式の導き方
// - RC・RLC: 直列の分圧。H = (出力を取る素子の Z の和) / (全部の Z の和)。出力には何もつながない
// - オペアンプ: 理想（利得が無限大）か、GBW を書いたときは開ループの利得を A(s) = ωt/s（ωt = 2π·GBW）とする。
//   入力抵抗は無限大、出力抵抗は 0。Vo = A(V+ − V−) と、各節点の電流の和 = 0 を連立して解く
//   （反転・非反転・差動では、帰還率 β = R1/(R1+R2) として極が β·ωt の 1 次遅れになる）
// - サレン・キー（利得 1、V− = Vo）: V+ = Vo(1 + s/ωt)。真ん中の節点 x と V+ の節点の式から x と V+ を消す。
//   理想の形の f0 と Q は、次の資料の式（K = 1）と一致する。資料では、低域の C1 と C2 の名前がここと逆
//   出典: J. Karki, "Analysis of the Sallen-Key Architecture", Application Report SLOA024B, Texas Instruments, 1999（2002 改訂）
//   https://www.ti.com/lit/an/sloa024b/sloa024b.pdf

import { bode, evalPolyComplex, normalizeTf } from '@/utility/control.js';
import type { Poly, TransferFunction } from '@/utility/control.js';
import { splitArgs } from '@/utility/mech-args.js';

// ---- 種類と部品 ----

export type CircuitPart = 'R' | 'L' | 'C' | 'R1' | 'R2' | 'C1' | 'C2';
export type CircuitKey = CircuitPart | 'GBW';

export const CIRCUIT_KINDS = {
	'rc-low': { parts: ['R', 'C'], opamp: false },
	'rc-high': { parts: ['R', 'C'], opamp: false },
	'rlc-low': { parts: ['R', 'L', 'C'], opamp: false },
	'rlc-high': { parts: ['R', 'L', 'C'], opamp: false },
	'rlc-band': { parts: ['R', 'L', 'C'], opamp: false },
	'rlc-notch': { parts: ['R', 'L', 'C'], opamp: false },
	'sk-low': { parts: ['R1', 'R2', 'C1', 'C2'], opamp: true },
	'sk-high': { parts: ['R1', 'R2', 'C1', 'C2'], opamp: true },
	inverting: { parts: ['R1', 'R2'], opamp: true },
	noninverting: { parts: ['R1', 'R2'], opamp: true },
	follower: { parts: [], opamp: true },
	difference: { parts: ['R1', 'R2'], opamp: true },
	integrator: { parts: ['R', 'C'], opamp: true },
	differentiator: { parts: ['R', 'C'], opamp: true },
} as const satisfies Record<string, { parts: readonly CircuitPart[]; opamp: boolean }>;

export type CircuitKind = keyof typeof CIRCUIT_KINDS;

export type CircuitUnit = 'Ω' | 'F' | 'H' | 'Hz';

/** 値の範囲。C や GBW では、m と M を取り違えた値がここで落ちる */
export const CIRCUIT_RANGES: Record<CircuitUnit, { min: number; max: number }> = {
	'Ω': { min: 1e-3, max: 1e9 },
	F: { min: 1e-13, max: 1 },
	H: { min: 1e-9, max: 1e3 },
	Hz: { min: 1e2, max: 1e11 },
};

export function unitOf(key: CircuitKey): CircuitUnit {
	return key === 'GBW' ? 'Hz' : key.startsWith('R') ? 'Ω' : key.startsWith('C') ? 'F' : 'H';
}

// ---- 値の読み書き ----

/** 接頭辞と 10 の何乗か。R は 4R7 の小数点 */
const PREFIX: Readonly<Record<string, number>> = { p: -12, n: -9, u: -6, '\u00b5': -6, '\u03bc': -6, m: -3, R: 0, k: 3, K: 3, M: 6, G: 9 };
const UNIT_PATTERN: Record<CircuitUnit, string> = { 'Ω': '(?:\\u03a9|\\u2126|[oO]hms?)', F: 'F', H: 'H', Hz: '(?:Hz)' };

/**
 * `10k`・`4k7`・`4R7`・`2n2`・`100nF`・`10kΩ`・`1e3` を数にする。m（ミリ）と M（メガ）は区別する。読めなければ null。
 * 4k7 は 4.7k。4R7 と 10R は抵抗だけ
 */
export function parseValue(raw: string, unit: CircuitUnit): number | null {
	if (raw.length > 24) return null;
	const u = UNIT_PATTERN[unit];
	const mark = unit === 'Ω' ? '[pnu\\u00b5\\u03bcmkKMGR]' : '[pnu\\u00b5\\u03bcmkKMG]';
	const split = new RegExp(`^(\\d+)(${mark})(\\d+)${u}?$`).exec(raw);
	const plain = split == null ? new RegExp(`^(\\d+\\.?\\d*|\\.\\d+)(?:([eE][+-]?\\d{1,2})|(${mark}))?${u}?$`).exec(raw) : null;
	const prefix = split?.[2] ?? plain?.[3];
	const digits = split != null ? `${split[1]}.${split[3]}` : plain?.[1];
	if (digits == null) return null;
	// 掛け算の丸めが入らないように、10 のべきを付けた文字から 1 度で数にする
	const v = Number(`${digits}${plain?.[2] ?? `e${prefix == null ? 0 : PREFIX[prefix]}`}`);
	return Number.isFinite(v) ? v : null;
}

const ENG = ['f', 'p', 'n', 'µ', 'm', '', 'k', 'M', 'G', 'T'];

/** 接頭辞と単位を付けた文字（`4.7 kΩ`）。表せない大きさは指数にする */
export function engText(v: number, unit: string, digits = 4): string {
	if (!Number.isFinite(v)) return v > 0 ? `∞ ${unit}` : '—';
	if (v === 0) return `0 ${unit}`;
	const r = Number(v.toPrecision(digits));
	const e = Math.floor(Math.log10(Math.abs(r)) / 3 + 1e-9);
	const i = e + 5;
	if (i < 0 || i >= ENG.length) return `${r.toExponential(digits - 1)} ${unit}`;
	return `${Number((r / 1000 ** e).toPrecision(digits))} ${ENG[i]}${unit}`;
}

// ---- 引数 ----

export const CIRCUIT_MAX_LENGTH = 400;

export type CircuitInput = {
	kind: CircuitKind;
	/** 書かれた部品の値（並びは CIRCUIT_KINDS の順） */
	parts: Partial<Record<CircuitPart, number>>;
	/** 利得帯域幅積 [Hz]。書かなければ理想のオペアンプ */
	gbw: number | null;
};

export type CircuitParse =
	| { kind: 'ok'; input: CircuitInput }
	| { kind: 'error'; code: 'tooLong' | 'kind' }
	| { kind: 'error'; code: 'option' | 'missing' | 'value' | 'range'; key: string; circuit: CircuitKind };

/** その種類で使える引数の名前 */
export function circuitKeys(kind: CircuitKind): CircuitKey[] {
	const k = CIRCUIT_KINDS[kind];
	return k.opamp ? [...k.parts, 'GBW'] : [...k.parts];
}

/** `$[circuit …]` の中身を読む。例外は投げない */
export function parseCircuit(src: string): CircuitParse {
	const a = src.length > CIRCUIT_MAX_LENGTH ? null : splitArgs(src);
	if (a == null) return { kind: 'error', code: 'tooLong' };
	const circuit = a.rest.at(0) as CircuitKind | undefined;
	if (circuit == null || !Object.hasOwn(CIRCUIT_KINDS, circuit)) return { kind: 'error', code: 'kind' };
	const keys = circuitKeys(circuit);
	const extra = a.rest.at(1) ?? a.dup.at(0) ?? [...a.kv.keys()].find(k => !(keys as string[]).includes(k));
	if (extra != null) return { kind: 'error', code: 'option', key: extra, circuit };
	const parts: CircuitInput['parts'] = {};
	let gbw: number | null = null;
	for (const key of keys) {
		const raw = a.kv.get(key);
		if (raw == null) {
			if (key === 'GBW') continue;
			return { kind: 'error', code: 'missing', key, circuit };
		}
		const unit = unitOf(key);
		const v = parseValue(raw, unit);
		if (v == null) return { kind: 'error', code: 'value', key, circuit };
		if (v < CIRCUIT_RANGES[unit].min || v > CIRCUIT_RANGES[unit].max) return { kind: 'error', code: 'range', key, circuit };
		if (key === 'GBW') gbw = v; else parts[key] = v;
	}
	return { kind: 'ok', input: { kind: circuit, parts, gbw } };
}

// ---- 伝達関数 ----

/** 部品の値から、伝達関数の分子と分母（s の低い次数から）。約分や大きさの調整はしない */
export function circuitTf({ kind, parts, gbw }: CircuitInput): { num: Poly; den: Poly } {
	const { R = 0, L = 0, C = 0, R1 = 0, R2 = 0, C1 = 0, C2 = 0 } = parts;
	/** 1/ωt。理想のオペアンプなら 0 */
	const e = gbw == null ? 0 : 1 / (2 * Math.PI * gbw);
	const rlc = [1, R * C, L * C];
	switch (kind) {
		case 'rc-low': return { num: [1], den: [1, R * C] };
		case 'rc-high': return { num: [0, R * C], den: [1, R * C] };
		case 'rlc-low': return { num: [1], den: rlc };
		case 'rlc-high': return { num: [0, 0, L * C], den: rlc };
		case 'rlc-band': return { num: [0, R * C], den: rlc };
		case 'rlc-notch': return { num: [1, 0, L * C], den: rlc };
		case 'sk-low': {
			// 節点 V+: x = V+(1 + sR2C2)。節点 x: (Vi − x)/R1 = V+·sC2 + sC1(x − Vo)
			// Vi/Vo = (1 + s/ωt)(1 + s·S + s²·P) − sR1C1、S = R1C1 + R2C2 + R1C2、P = R1R2C1C2
			// 理想では s の係数は S − R1C1 = (R1 + R2)C2（引き算をせずに書いて桁落ちを避ける）
			const S = R1 * C1 + R2 * C2 + R1 * C2;
			const P = R1 * R2 * C1 * C2;
			return { num: [1], den: [1, (R1 + R2) * C2 + e, P + S * e, P * e] };
		}
		case 'sk-high': {
			// 節点 V+: x = V+(1 + 1/(sR2C2))。節点 x: sC1(Vi − x) = V+/R2 + (x − Vo)/R1
			// Vi/Vo·s²P = (1 + s/ωt)(1 + s·S + s²·P) − sR2C2、S = R1C1 + R1C2 + R2C2、P = R1R2C1C2
			const S = R1 * C1 + R1 * C2 + R2 * C2;
			const P = R1 * R2 * C1 * C2;
			return { num: [0, 0, P], den: [1, R1 * (C1 + C2) + e, P + S * e, P * e] };
		}
		case 'follower': return { num: [1], den: [1, e] };
		// 帰還率 β = R1/(R1+R2)。Vo/Vi = (理想の利得)/(1 + s/(β·ωt))
		case 'inverting': return { num: [-R2 / R1], den: [1, e * (1 + R2 / R1)] };
		case 'noninverting': return { num: [1 + R2 / R1], den: [1, e * (1 + R2 / R1)] };
		// 差 V2 − V1 に対する利得。V+ = V2·R2/(R1+R2)
		case 'difference': return { num: [R2 / R1], den: [1, e * (1 + R2 / R1)] };
		// β = sRC/(1 + sRC)、Vo = −A(1 − β)Vi/(1 + Aβ)
		case 'integrator': return { num: [-1], den: [0, R * C + e, R * C * e] };
		// β = 1/(1 + sRC)、Vo = −A(1 − β)Vi/(1 + Aβ)
		case 'differentiator': return { num: [0, -R * C], den: [1, e, R * C * e] };
	}
}

// ---- 結果 ----

/** 特性の形。縦の線の意味と、出す値が変わる */
export type CircuitShape = 'low' | 'high' | 'band' | 'notch' | 'flat' | 'integ' | 'diff';

const SHAPES: Record<CircuitKind, CircuitShape> = {
	'rc-low': 'low', 'rc-high': 'high', 'rlc-low': 'low', 'rlc-high': 'high', 'rlc-band': 'band', 'rlc-notch': 'notch', 'sk-low': 'low', 'sk-high': 'high',
	inverting: 'flat', noninverting: 'flat', follower: 'flat', difference: 'flat', integrator: 'integ', differentiator: 'diff',
};

export type CircuitResult = {
	shape: CircuitShape;
	/** 通過域の利得（反転は負）。積分・微分では null */
	gain: number | null;
	/** 固有周波数（中心周波数）[Hz] と Q。サレン・キーでは理想のオペアンプでの値。2 次でなければ null */
	f0: number | null;
	q: number | null;
	/** 通過域の利得から −3 dB（1/√2）になる周波数 [Hz]、低い順。GBW を書いた高域は、上の端も入る */
	cutoffs: number[];
	/** GBW を書いたサレン・キーで、理想のオペアンプなら −3 dB になる周波数 [Hz] */
	idealCutoff: number | null;
	/** 帯域・帯域除去の幅 f2 − f1 = f0/Q [Hz] */
	bandwidth: number | null;
	/** 積分・微分で利得が 1 になる周波数 [Hz] */
	unity: number | null;
	/** 通過域より高い山（共振） */
	peak: { f: number; gain: number } | null;
	/** 横軸の範囲（log10 Hz） */
	range: [number, number];
	/** f は Hz。位相が跳ぶ所（帯域除去の中心）は NaN の点で切ってある */
	points: { f: number; gainDb: number; phaseDeg: number }[];
};

/** 2 次の低域で利得が 1/√2 になる x = f/f0。x⁴ + (1/Q² − 2)x² − 1 = 0 の正の根（引き算の桁落ちを避けた形） */
export function lowPassCutoffRatio(q: number): number {
	const b = 1 - 1 / (2 * q * q);
	const r = Math.hypot(b, 1);
	return Math.sqrt(b >= 0 ? b + r : 1 / (r - b));
}

function magnitude(tf: TransferFunction, w: number): number {
	const n = evalPolyComplex(tf.num, [0, w]);
	const d = evalPolyComplex(tf.den, [0, w]);
	return Math.hypot(...n) / Math.hypot(...d);
}

/**
 * |H| の形が変わりうる角周波数。分子と分母の項のうち、2 つの大きさが等しくなる所を全部取る
 * （GBW がとても低いサレン・キーの 1/√(S/ωt) や 1/S も、ここに入る）
 */
function cornersOf(tf: TransferFunction): number[] {
	const terms = [tf.num, tf.den].flatMap(p => p.map((c, i) => ({ c: Math.abs(c), i }))).filter(t => t.c > 0);
	return terms.flatMap(a => terms.filter(b => b.i > a.i).map(b => (a.c / b.c) ** (1 / (b.i - a.i)))).filter(w => w > 0 && Number.isFinite(w));
}

/** 山として出す、通過域の利得を超える割合 */
const PEAK_MIN = 1e-3;

/** ws（小さい順）のあいだで |H| = level になる角周波数を、低い順に全部 */
function crossings(tf: TransferFunction, ws: number[], level: number): number[] {
	const out: number[] = [];
	for (let i = 0; i + 1 < ws.length; i++) {
		let [lo, hi] = [ws[i], ws[i + 1]];
		const above = magnitude(tf, lo) >= level;
		if (above === magnitude(tf, hi) >= level) continue;
		for (let k = 0; k < 60; k++) {
			const mid = Math.sqrt(lo * hi);
			if (magnitude(tf, mid) >= level === above) lo = mid; else hi = mid;
		}
		out.push(Math.sqrt(lo * hi));
	}
	return out;
}

/** |H| がいちばん大きい所。端にあるか、level をほとんど超えなければ null */
function highest(tf: TransferFunction, ws: number[], level: number): { w: number; gain: number } | null {
	const mags = ws.map(w => magnitude(tf, w));
	const i = mags.indexOf(Math.max(...mags));
	if (i <= 0 || i >= ws.length - 1) return null;
	let [lo, hi] = [ws[i - 1], ws[i + 1]];
	for (let k = 0; k < 100; k++) {
		const r = (hi / lo) ** (1 / 3);
		if (magnitude(tf, lo * r) < magnitude(tf, hi / r)) lo *= r; else hi /= r;
	}
	const w = Math.sqrt(lo * hi);
	const gain = magnitude(tf, w);
	return gain > level * (1 + PEAK_MIN) ? { w, gain } : null;
}

const HZ = 2 * Math.PI;

/** 伝達関数・ボード線図と、読み取る値。計算できない値の組なら null（例外は投げない） */
export function solveCircuit(input: CircuitInput): CircuitResult | null {
	const { kind, parts, gbw } = input;
	const { R = 0, L = 0, C = 0, R1 = 0, R2 = 0, C1 = 0, C2 = 0 } = parts;
	const shape = SHAPES[kind];
	const out: Omit<CircuitResult, 'range' | 'points'> = { shape, gain: null, f0: null, q: null, cutoffs: [], idealCutoff: null, bandwidth: null, unity: null, peak: null };
	const raw = circuitTf(input);

	// 特性の角周波数 w0。ここを 1 にそろえてから根を求める（係数の桁が離れすぎないように）
	let w0: number;
	switch (kind) {
		case 'rc-low': case 'rc-high': case 'integrator': w0 = 1 / (R * C); break;
		case 'rlc-low': case 'rlc-high': case 'rlc-band': case 'rlc-notch': w0 = 1 / Math.sqrt(L * C); break;
		case 'sk-low': case 'sk-high': w0 = 1 / Math.sqrt(R1 * R2 * C1 * C2); break;
		case 'differentiator': w0 = gbw == null ? 1 / (R * C) : Math.sqrt(HZ * gbw / (R * C)); break;
		default: w0 = gbw == null ? HZ * 1e3 : 1 / raw.den[1];
	}
	const scaled = (p: Poly) => p.map((c, i) => c * w0 ** i);
	/** 角周波数 w0·x から Hz へ */
	const hz = (x: number) => x * w0 / HZ;
	try {
		const tf = normalizeTf({ num: scaled(raw.num), den: scaled(raw.den) });
		if (tf.den.length < 1 || ![w0, ...tf.num, ...tf.den].every(Number.isFinite)) return null;

		if (kind.startsWith('rlc') || kind.startsWith('sk')) {
			out.f0 = hz(1);
			out.q = kind.startsWith('rlc') ? Math.sqrt(L / C) / R : kind === 'sk-low' ? Math.sqrt(R1 * R2 * C1 / C2) / (R1 + R2) : Math.sqrt(R2 * C1 * C2 / R1) / (C1 + C2);
		} else if (kind === 'differentiator' && gbw != null) {
			// RC·s² + s + ωt の形
			out.f0 = hz(1);
			out.q = Math.sqrt(HZ * gbw * R * C);
		}
		const q = out.q;

		if (shape === 'low' || shape === 'high' || shape === 'band' || shape === 'notch') {
			out.gain = 1;
			if (q == null) out.cutoffs = [hz(1)];
			else if (shape === 'low' || shape === 'high') {
				const x = lowPassCutoffRatio(q);
				out.cutoffs = [hz(shape === 'low' ? x : 1 / x)];
				if (gbw == null && q > Math.SQRT1_2) {
					// |H|² を x² で微分して 0 と置く。低域は x² = 1 − 1/(2Q²)、高域はその逆数
					const xp = Math.sqrt(1 - 1 / (2 * q * q));
					const gain = q / Math.sqrt(1 - 1 / (4 * q * q));
					if (gain > 1 + PEAK_MIN) out.peak = { f: hz(shape === 'low' ? xp : 1 / xp), gain };
				}
			} else {
				const h = 1 / (2 * q);
				const upper = Math.hypot(1, h) + h;
				out.cutoffs = [hz(1 / upper), hz(upper)];
				out.bandwidth = hz(1 / q);
			}
		} else if (shape === 'flat') {
			out.gain = raw.num[0];
			if (gbw != null) out.cutoffs = [hz(1)];
		} else if (gbw == null) out.unity = 1 / (HZ * R * C);

		if (gbw != null && (kind.startsWith('sk') || shape === 'integ' || shape === 'diff')) {
			// 次数が上がって閉じた式にならないので、|H| そのものから探す
			const corners = [1, ...cornersOf(tf)];
			const lo = Math.log10(Math.min(...corners)) - 3;
			const hi = Math.log10(Math.max(...corners)) + 3;
			const ws = bode(tf, [lo, hi], 1200).points.map(p => p.w);
			if (kind.startsWith('sk')) {
				out.idealCutoff = out.cutoffs[0];
				out.cutoffs = crossings(tf, ws, Math.SQRT1_2).map(hz);
				const top = highest(tf, ws, 1);
				out.peak = top == null ? null : { f: hz(top.w), gain: top.gain };
			} else {
				out.unity = crossings(tf, ws, 1).map(hz).at(0) ?? null;
				// 分子が s、分母が s² + (w0/Q)s + w0² の形なので、山は w0 で高さは RC·ωt
				if (shape === 'diff') out.peak = { f: hz(1), gain: HZ * gbw * R * C };
			}
		}

		const marks = [out.f0, out.idealCutoff, out.unity, gbw, ...out.cutoffs].filter((f): f is number => f != null && f > 0 && Number.isFinite(f));
		const range: [number, number] = marks.length === 0 ? [1, 6] : [Math.floor(Math.log10(Math.min(...marks)) - 1.3), Math.ceil(Math.log10(Math.max(...marks)) + 1.3)];
		const shift = Math.log10(HZ / w0);
		// 反転して積分・増幅する回路の位相は、180° から数える（bode() は −180° から）
		const turn = kind === 'inverting' || kind === 'integrator' ? 360 : 0;
		const points: CircuitResult['points'] = [];
		for (const p of bode(tf, [range[0] + shift, range[1] + shift]).points) {
			const point = { f: hz(p.w), gainDb: p.gainDb, phaseDeg: p.phaseDeg + turn };
			const prev = points.at(-1);
			if (shape === 'notch' && prev != null && point.phaseDeg - prev.phaseDeg > 90) points.push({ f: point.f, gainDb: point.gainDb, phaseDeg: NaN });
			points.push(point);
		}
		return { ...out, range, points };
	} catch {
		return null;
	}
}
