/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 音響・騒音の芯（Mech-Misskey で追加。mech.10）: dB の合成と距離の減衰、管の共鳴、A 特性・C 特性、遮音の質量則。
// 単位: 音圧レベルは dB、距離・管の長さと内径は m、温度は ℃、周波数は Hz、面密度は kg/m²、板の厚さは mm、
// 密度は kg/m³、ヤング率は GPa
//
// 式の出典:
// - A 特性・C 特性: IEC 61672-1:2013 の附属書 E の式（極の周波数 f1〜f4 と 1 kHz で 0 dB にそろえる値 A1000・C1000）。
//   値は pyfar（frequency_weighting.py）が写した定数と表 3 の値で突き合わせた。規格の本文そのものは読んでいない
// - 帯の中心周波数: 1/3 オクターブ帯の正確な中心は 1000·10^(k/10)（10 を底にする並び）。オクターブ帯は k が 3 の倍数のもの
// - 暗騒音の補正: 合わせた値と暗騒音の差が 3 dB 未満なら音源だけの値は信頼できない、10 dB を超えれば補正しなくてよい
//   （計測器の会社の解説で確かめた目安。規格の本文は読んでいない）
// - 質量則: 限られた質量だけの壁の垂直入射の透過損失 TL0 = 10 log10(1 + (π f m / ρc)²) と、音場入射の目安 TL0 − 5 dB。
//   コインシデンスの周波数は、板の曲げ波と空気の波の波長がそろう所 fc = c²/(2π) · √(m/B)、B = E t³ / (12(1 − ν²))。
//   −5 dB の目安の出典は確かめていない
// - 空気の音速: c = 331.3 √(1 + T/273.15)（理想気体の目安）

import { finiteNumber } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

type Range = readonly [number, number];

/** 引数を表の範囲で読む（両端を含む）。知らない名前・範囲の外は null */
function readRanged<K extends string>(kv: Map<string, string>, ranges: Record<K, Range>, words: readonly string[] = []): Partial<Record<K, number>> | null {
	const out: Partial<Record<K, number>> = {};
	for (const [key, raw] of kv) {
		if (words.includes(key)) continue;
		if (!Object.hasOwn(ranges, key)) return null;
		const v = finiteNumber(raw);
		if (v == null) return null;
		const [lo, hi] = ranges[key as K];
		if (v < lo || v > hi) return null;
		out[key as K] = v;
	}
	return out;
}

/** dB の値をエネルギーで足す */
export function sumDb(levels: readonly number[]): number {
	return 10 * Math.log10(levels.reduce((s, L) => s + 10 ** (L / 10), 0));
}

/** 空気の音速 [m/s] */
export function speedOfSound(T: number): number {
	return 331.3 * Math.sqrt(1 + T / 273.15);
}

/** 空気の特性インピーダンス ρc [Pa·s/m]（20 ℃） */
export const AIR_RHO_C = 413;
/** 質量則で使う音速 [m/s]（20 ℃） */
const AIR_C = 343;

/** 周波数の対数の軸（10 の何乗か）の目盛り。100・1k・10k のように書く */
export function freqTicks(lo: number, hi: number): { v: number; label: string }[] {
	const ticks: { v: number; label: string }[] = [];
	for (let e = Math.ceil(lo - 1e-9); e <= Math.floor(hi + 1e-9); e++) {
		const f = 10 ** e;
		ticks.push({ v: e, label: f >= 1000 ? `${f / 1000}k` : String(f) });
	}
	return ticks;
}

// ---- dB の合成と距離の減衰 ----

export const SPL_RANGES = {
	/** 測った距離 [m] */
	r: [1e-3, 1e5],
	/** 求める距離 [m] */
	to: [1e-3, 1e5],
	/** 暗騒音 [dB] */
	bg: [-20, 200],
} as const satisfies Record<string, Range>;

/** 1 つの音源の値の範囲 [dB] */
const SPL_LEVEL_RANGE: Range = [-20, 200];
/** 音源の数の上限 */
export const SPL_MAX_SOURCES = 16;

export type SplSource = 'point' | 'line';

export type SplInput = {
	levels: number[];
	src: SplSource;
	r: number;
	to: number | null;
	bg: number | null;
};

export function parseSpl(src: string): SplInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 0) return null;
	const rawL = p.kv.get('L');
	if (rawL == null) return null;
	// 数える前に読まない
	const parts = rawL.split(',');
	if (parts.length > SPL_MAX_SOURCES) return null;
	const levels: number[] = [];
	for (const s of parts) {
		const v = finiteNumber(s);
		if (v == null || v < SPL_LEVEL_RANGE[0] || v > SPL_LEVEL_RANGE[1]) return null;
		levels.push(v);
	}
	const kind = p.kv.get('src') ?? 'point';
	if (kind !== 'point' && kind !== 'line') return null;
	const v = readRanged(p.kv, SPL_RANGES, ['L', 'src']);
	if (v == null) return null;
	const input: SplInput = { levels, src: kind, r: v.r ?? 1, to: v.to ?? null, bg: v.bg ?? null };
	// 合わせた値が暗騒音以下なら、音源だけの値は出せない
	if (input.bg != null && !(sumDb(levels) > input.bg)) return null;
	return input;
}

export type SplResult = {
	/** 測った距離で合わせた値 [dB] */
	total: number;
	/** 暗騒音を引いた、音源だけの値 [dB]（bg が無ければ total） */
	source: number;
	/** 合わせた値と暗騒音の差 [dB]（bg が無ければ null） */
	margin: number | null;
	/** 求める距離での音源だけの値 [dB] */
	atTo: number | null;
};

/** 距離 d での値（測った距離 r での値 L から、点音源は 20 log、線音源は 10 log で減らす） */
export function splAt(s: Pick<SplInput, 'src' | 'r'>, L: number, d: number): number {
	return L - (s.src === 'point' ? 20 : 10) * Math.log10(d / s.r);
}

export function solveSpl(s: SplInput): SplResult {
	const total = sumDb(s.levels);
	const source = s.bg == null ? total : 10 * Math.log10(10 ** (total / 10) - 10 ** (s.bg / 10));
	return {
		total,
		source,
		margin: s.bg == null ? null : total - s.bg,
		atTo: s.to == null ? null : splAt(s, source, s.to),
	};
}

/** 距離の軸の範囲（10 の何乗か）。測った距離と求める距離を含み、2 桁以上 */
export function splRange(s: SplInput): [number, number] {
	const a = Math.log10(s.r);
	const b = s.to == null ? a : Math.log10(s.to);
	const lo = Math.floor(Math.min(a, b));
	const hi = Math.max(Math.ceil(Math.max(a, b)), lo + 2);
	return [lo, hi];
}

// ---- 管の共鳴 ----

export const TUBE_RANGES = {
	/** 管の長さ [m] */
	L: [0.01, 100],
	/** 見るモードの番号 */
	n: [1, 20],
	/** 空気の温度 [℃] */
	T: [-50, 100],
	/** 管の内径 [m]（管端補正に使う。書かなければ補正しない） */
	d: [1e-4, 10],
} as const satisfies Record<string, Range>;

/** 管端補正の係数（片側あたり 0.6 × 半径） */
export const TUBE_END_CORRECTION = 0.6;

export type TubeKind = 'open' | 'closed';

export type TubeInput = {
	kind: TubeKind;
	L: number;
	n: number;
	T: number;
	d: number | null;
};

export function parseTube(src: string): TubeInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 1) return null;
	const kind = p.rest[0] ?? 'open';
	if (kind !== 'open' && kind !== 'closed') return null;
	const v = readRanged(p.kv, TUBE_RANGES);
	if (v == null || v.L == null) return null;
	const n = v.n ?? 1;
	if (!Number.isInteger(n)) return null;
	// 内径が長さより大きいものは管と言えない
	if (v.d != null && v.d > v.L) return null;
	return { kind, L: v.L, n, T: v.T ?? 20, d: v.d ?? null };
}

export type TubeResult = {
	/** 音速 [m/s] */
	c: number;
	/** 片側の管端補正 [m] */
	delta: number;
	/** 補正した長さ [m] */
	Leff: number;
	/** 1 番目から並べた共鳴周波数 [Hz] */
	freqs: number[];
	/** 見るモードの周波数 [Hz] と波長 [m] */
	f: number;
	lambda: number;
	/** 管の太さに比べて波長が短く、管端補正の目安が崩れる（k·a > 0.5） */
	thick: boolean;
};

/** 並べて見せる共鳴の数 */
const TUBE_LIST = 6;

export function solveTube(t: TubeInput): TubeResult {
	const c = speedOfSound(t.T);
	const delta = t.d == null ? 0 : TUBE_END_CORRECTION * t.d / 2;
	// 開管は両端、閉管は開いた側だけを補正する
	const Leff = t.L + (t.kind === 'open' ? 2 : 1) * delta;
	const freqOf = (k: number) => t.kind === 'open' ? k * c / (2 * Leff) : (2 * k - 1) * c / (4 * Leff);
	const freqs = Array.from({ length: Math.max(TUBE_LIST, t.n) }, (_, i) => freqOf(i + 1));
	const f = freqOf(t.n);
	const lambda = c / f;
	const thick = t.d != null && 2 * Math.PI / lambda * (t.d / 2) > 0.5;
	return { c, delta, Leff, freqs, f, lambda, thick };
}

/**
 * 管の中の位置 x [m]（0 が左の端。閉管は左が閉じた端）での、定在波の圧力と粒子の変位の形（大きさは 1 にそろえる）。
 * 時間の変化は、圧力が cos ωt、変位が sin ωt
 */
export function tubeShape(t: TubeInput, r: TubeResult, x: number): { p: number; xi: number } {
	if (t.kind === 'open') {
		// 両端の外 δ の所が圧力の節
		const arg = t.n * Math.PI * (x + r.delta) / r.Leff;
		return { p: Math.sin(arg), xi: Math.cos(arg) };
	}
	const arg = (2 * t.n - 1) * Math.PI * x / (2 * r.Leff);
	return { p: Math.cos(arg), xi: Math.sin(arg) };
}

// ---- A 特性・C 特性 ----

/** IEC 61672-1 附属書 E の極の周波数 [Hz] */
const F1 = 20.598997057618316;
const F2 = 107.65264864304629;
const F3 = 737.8622307362901;
const F4 = 12194.217147998012;
/** 1 kHz で 0 dB にそろえる値 [dB] */
const A1000 = -2.0;
const C1000 = -0.062;

/** A 特性の補正 [dB] */
export function aWeight(f: number): number {
	const f2 = f * f;
	const r = (F4 ** 2 * f2 * f2) / ((f2 + F1 ** 2) * Math.sqrt((f2 + F2 ** 2) * (f2 + F3 ** 2)) * (f2 + F4 ** 2));
	return 20 * Math.log10(r) - A1000;
}

/** C 特性の補正 [dB] */
export function cWeight(f: number): number {
	const f2 = f * f;
	const r = (F4 ** 2 * f2) / ((f2 + F1 ** 2) * (f2 + F4 ** 2));
	return 20 * Math.log10(r) - C1000;
}

/** 1/3 オクターブ帯の公称の名前（31.5 Hz〜16 kHz の 28 個）。k は 1 kHz からの帯の番号 */
export const BAND_NAMES = [
	'31.5', '40', '50', '63', '80', '100', '125', '160', '200', '250', '315', '400', '500', '630', '800',
	'1k', '1.25k', '1.6k', '2k', '2.5k', '3.15k', '4k', '5k', '6.3k', '8k', '10k', '12.5k', '16k',
] as const;
const BAND_K0 = -15;

/** 帯の番号 k の正確な中心周波数 [Hz] */
export function bandCenter(k: number): number {
	return 1000 * 10 ** (k / 10);
}

export const AWEIGHT_LEVEL_RANGE: Range = [-50, 200];
export const AWEIGHT_MAX_BANDS = BAND_NAMES.length;

export type AweightBand = { name: string; k: number; f: number; L: number };

export type AweightInput = {
	bands: AweightBand[];
	/** オクターブ帯だけで書いた */
	octave: boolean;
	/** C 特性も重ねる */
	c: boolean;
};

export function parseAweight(src: string): AweightInput | null {
	const p = splitArgs(src);
	if (p == null || p.kv.size > 0) return null;
	// 数える前に読まない（帯の数と c の 1 つ）
	if (p.rest.length > AWEIGHT_MAX_BANDS + 1) return null;
	let c = false;
	const bands: AweightBand[] = [];
	const seen = new Set<string>();
	for (const word of p.rest) {
		if (word === 'c') {
			if (c) return null;
			c = true;
			continue;
		}
		const m = /^([0-9.]+k?):(.+)$/.exec(word);
		if (m == null) return null;
		const i = (BAND_NAMES as readonly string[]).indexOf(m[1]);
		if (i < 0 || seen.has(m[1])) return null;
		seen.add(m[1]);
		const L = finiteNumber(m[2]);
		if (L == null || L < AWEIGHT_LEVEL_RANGE[0] || L > AWEIGHT_LEVEL_RANGE[1]) return null;
		const k = BAND_K0 + i;
		bands.push({ name: m[1], k, f: bandCenter(k), L });
	}
	if (bands.length === 0) return null;
	bands.sort((a, b) => a.k - b.k);
	return { bands, octave: bands.every(b => b.k % 3 === 0), c };
}

export type AweightResult = {
	/** 帯ごとの補正 [dB] と補正した値 [dB] */
	bands: (AweightBand & { A: number; LA: number; C: number; LC: number })[];
	LZ: number;
	LA: number;
	LC: number;
};

export function solveAweight(a: AweightInput): AweightResult {
	const bands = a.bands.map(b => {
		const A = aWeight(b.f);
		const C = cWeight(b.f);
		return { ...b, A, LA: b.L + A, C, LC: b.L + C };
	});
	return {
		bands,
		LZ: sumDb(bands.map(b => b.L)),
		LA: sumDb(bands.map(b => b.LA)),
		LC: sumDb(bands.map(b => b.LC)),
	};
}

// ---- 遮音の質量則 ----

export const MASSLAW_RANGES = {
	/** 面密度 [kg/m²] */
	m: [0.01, 1e4],
	/** 見る周波数 [Hz] */
	f: [20, 20000],
	/** 板の厚さ [mm] */
	t: [0.01, 1000],
	/** 板の密度 [kg/m³] */
	rho: [1, 30000],
	/** ヤング率 [GPa] */
	E: [1e-3, 1500],
	/** ポアソン比 */
	nu: [0, 0.49],
} as const satisfies Record<string, Range>;

export type MasslawInput = {
	/** 面密度 [kg/m²] */
	m: number;
	f: number | null;
	/** 厚さ [mm]（m を t と rho で書いたとき） */
	t: number | null;
	/** 曲げの剛さ B [N·m]（E を書いたとき） */
	B: number | null;
};

export function parseMasslaw(src: string): MasslawInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 0) return null;
	const v = readRanged(p.kv, MASSLAW_RANGES);
	if (v == null) return null;
	// 面密度は m か、t と rho の組のどちらか
	const byPlate = v.t != null || v.rho != null;
	if ((v.m != null) === byPlate) return null;
	if (byPlate && (v.t == null || v.rho == null)) return null;
	// E は厚さがあるときだけ、nu は E があるときだけ
	if (v.E != null && v.t == null) return null;
	if (v.nu != null && v.E == null) return null;
	const t = v.t ?? null;
	const m = v.m ?? v.rho! * t! / 1000;
	const B = v.E == null ? null : v.E * 1e9 * (t! / 1000) ** 3 / (12 * (1 - (v.nu ?? 0.3) ** 2));
	return { m, f: v.f ?? null, t, B };
}

/** 垂直入射の透過損失 [dB] */
export function tlNormal(m: number, f: number): number {
	return 10 * Math.log10(1 + (Math.PI * f * m / AIR_RHO_C) ** 2);
}

/** 音場入射の目安 [dB]（垂直入射から 5 dB 引く。質量則の効かない低い所で負にならないよう 0 で止める） */
export function tlField(m: number, f: number): number {
	return Math.max(0, tlNormal(m, f) - 5);
}

/** コインシデンスの周波数 [Hz]（B が無ければ null） */
export function coincidence(w: MasslawInput): number | null {
	return w.B == null ? null : AIR_C ** 2 / (2 * Math.PI) * Math.sqrt(w.m / w.B);
}
