/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 衛星の地上軌跡 $[groundtrack]（Mech-Misskey で追加。mech.13）。
// 2 体問題の楕円軌道に、J2 による Ω・ω・M の永年変化だけを加える（短周期項は入れない）。
//
//   n = √(μ/a³)、p = a(1 − e²)
//   Ω̇ = −(3/2) n J2 (R/p)² cos i
//   ω̇ = (3/4) n J2 (R/p)² (5 cos²i − 1)
//   n̄ = n [1 + (3/4) J2 (R/p)² √(1 − e²) (3 cos²i − 1)]（平均近点角の進み。j2=off なら n̄ = n）
//   M(t) = M0 + n̄ t、M = E − e sin E
//   点は離心近点角 E を等間隔に取り、時刻は t = (E − e sin E − M0)/n̄ で出す（近地点のそばでも線が粗くならない）
//   近点座標 (a(cos E − e), a√(1 − e²) sin E, 0) → R3(−Ω) R1(−i) R3(−ω) で慣性系
//   θG(t) = θG0 + ω⊕ t、経度 = atan2(Y, X) − θG、緯度 = atan2(Z, √(X² + Y²))（球の地球の地心緯度）
//
// θG0 は date=（UTC）を書けば USNO の略式の GMST、書かなければ 0（t = 0 でグリニッジの真上から）。
// 軌跡の長さと 1 周ごとの西へのずれ Δλ = (ω⊕ − Ω̇) T_N は、節の周期 T_N = 2π/(n̄ + ω̇) で数える。
// 表示するずれは Δλ を −90 以上 270 未満に畳んだもの（静止軌道の 359.99° は東へ 0.01°、12 時間周期の 180.5° は西へ 180.5°）
// 極のそばで経度が大きく跳ぶ所は、E を 2 分して間の点を足す。それでも 90° より大きく跳ぶ所は極を通ったとみなし、
// 前の線を (前の経度, ±90) で終え、次の線を (次の経度, ±90) から始める

import { finiteNumber } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

/** 地球の重力定数 μ [km³/s²] */
export const GT_MU = 398600.4418;
/** 地球の赤道半径 R [km] */
export const GT_RE = 6378.137;
/** J2 */
export const GT_J2 = 1.08263e-3;
/** 地球の自転の角速度 ω⊕ [rad/s] */
export const GT_OMEGA_EARTH = 7.292115e-5;
/** 1 太陽年 [日]（太陽同期の Ω̇ = 360°/これ） */
export const GT_TROPICAL_YEAR = 365.2422;

/** 原文の長さの上限（文字） */
export const GROUNDTRACK_MAX_LENGTH = 300;
/** 周回の数の上限 */
export const GROUNDTRACK_MAX_ORBITS = 30;
/** 1 周あたりの点の数 */
export const GROUNDTRACK_POINTS_PER_ORBIT = 180;
/** 等間隔に取る点の数の上限（日付変更線と極で切るときに足す端の点は別） */
export const GROUNDTRACK_MAX_POINTS = GROUNDTRACK_MAX_ORBITS * GROUNDTRACK_POINTS_PER_ORBIT + 1;
/**
 * 極のそばで足す間の点の取り置き。等間隔の点の残りに加えて使う。
 * 周の数によらず足せるようにして、図の中で周ごとに描き方が変わらないようにする。
 * orbits=30 で a・e・ω・i を振ったとき、足した点の最大は約 800 だった
 */
export const GROUNDTRACK_REFINE_RESERVE = 1500;
/** 近地点の高度の下限 [km] */
export const GROUNDTRACK_MIN_PERIGEE = 150;
/** 長半径の上限 [km] */
export const GROUNDTRACK_MAX_A = 50000;
/** 離心率の上限（これ未満） */
export const GROUNDTRACK_MAX_E = 0.9;
/** date= で書ける年 */
export const GROUNDTRACK_YEAR_RANGE = [1950, 2100] as const;
/** 極のそばとみなす緯度 [°]（前後の点のどちらかがここより極に近いとき、経度の跳びを細かく見る） */
export const GROUNDTRACK_POLAR_LAT = 80;
/** 極のそばで、間の点を足して細かくする経度の跳び [°] */
export const GROUNDTRACK_REFINE_JUMP = 20;
/** 間の点を足すとき、E を 2 分する段の数の上限 */
export const GROUNDTRACK_REFINE_DEPTH = 6;
/** 細かくしても残った跳びがこれより大きければ、極を通ったか、極のすぐそばを回ったとみなす [°] */
export const GROUNDTRACK_POLAR_JUMP = 90;
/**
 * 極を通る軌道とみなす緯度の差 [°]。地心緯度の最大は min(i, 180 − i) なので、
 * 90° との差がこれより小さいときだけ線を極で切る。それ以外は軌跡の頂点の点を足してつなぐ
 */
export const GROUNDTRACK_POLAR_ORBIT_TOL = 1e-3;
/** 極の真上とみなす緯度の差 [°] */
const GROUNDTRACK_POLE_EPS = 1e-6;
/** ケプラー方程式のニュートン法の回数の上限 */
export const KEPLER_MAX_ITER = 50;

export type GroundtrackErrorCode =
	| 'syntax' // key=value でない語がある
	| 'tooLong' // 長すぎる
	| 'unknown' // 知らない引数（detail に名前）
	| 'duplicate' // 同じ引数が 2 つ（detail に名前）
	| 'conflict' // a= と alt= を両方書いた
	| 'value' // 数が読めない・範囲の外（detail に名前）
	| 'eccentricity' // e が 0〜0.9 の外
	| 'perigee' // 近地点の高度が低すぎる
	| 'tooLarge' // 長半径が大きすぎる
	| 'date'; // date= が読めない

export class GroundtrackError extends Error {
	constructor(public code: GroundtrackErrorCode, public detail = '') {
		super(`groundtrack: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

export type GroundtrackInput = {
	/** 長半径 [km] */
	a: number;
	e: number;
	/** 角はどれも [°] */
	i: number;
	raan: number;
	argp: number;
	M0: number;
	orbits: number;
	j2: boolean;
	/** 開始の日時（UTC、Unix ms）。書かなければ null */
	date: number | null;
};

const KEYS = ['a', 'alt', 'e', 'i', 'raan', 'argp', 'M0', 'orbits', 'j2', 'date'] as const;

/** 数の引数の範囲（a と alt は、このあと近地点と長半径の上限で見る） */
const RANGES: Record<'a' | 'alt' | 'e' | 'i' | 'raan' | 'argp' | 'M0' | 'orbits', { min: number; max: number; open?: boolean; int?: boolean }> = {
	a: { min: 0, max: 1e6, open: true },
	alt: { min: 0, max: 1e6, open: true },
	e: { min: 0, max: 1 },
	i: { min: 0, max: 180 },
	raan: { min: -360, max: 360 },
	argp: { min: -360, max: 360 },
	M0: { min: -360, max: 360 },
	orbits: { min: 1, max: GROUNDTRACK_MAX_ORBITS, int: true },
};

/** 既定は ISS に近い円軌道 */
export const GROUNDTRACK_DEFAULTS = { alt: 420, e: 0, i: 51.6, raan: 0, argp: 0, M0: 0, orbits: 3 } as const;

/** `2026-12-20T12:00`（秒と末尾の Z は書いてもよい）を UTC の Unix ms に。読めなければ null */
export function parseUtc(s: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?Z?$/.exec(s);
	if (m == null) return null;
	const [y, mo, d, h, mi] = [1, 2, 3, 4, 5].map(k => Number(m[k]));
	const sec = m[6] != null ? Number(m[6]) : 0;
	if (y < GROUNDTRACK_YEAR_RANGE[0] || y > GROUNDTRACK_YEAR_RANGE[1]) return null;
	if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || sec >= 60) return null;
	const ms = Date.UTC(y, mo - 1, d, h, mi, 0) + sec * 1000;
	// 2 月 30 日のような日は、繰り上がって月が変わる
	if (new Date(ms).getUTCDate() !== d) return null;
	return ms;
}

/** `$[groundtrack alt=420 i=51.6]` の中身。読めなければ GroundtrackError */
export function parseGroundtrack(src: string): GroundtrackInput {
	if (src.length > GROUNDTRACK_MAX_LENGTH) throw new GroundtrackError('tooLong');
	const args = splitArgs(src);
	if (args == null) throw new GroundtrackError('tooLong');
	if (args.rest.length > 0) throw new GroundtrackError('syntax');
	for (const key of args.kv.keys()) {
		if (!(KEYS as readonly string[]).includes(key)) throw new GroundtrackError('unknown', key);
	}
	if (args.dup.length > 0) throw new GroundtrackError('duplicate', args.dup[0]);
	const kv = args.kv;
	if (kv.has('a') && kv.has('alt')) throw new GroundtrackError('conflict');

	const num = (key: keyof typeof RANGES, def: number | null): number | null => {
		const raw = kv.get(key);
		if (raw == null) return def;
		const v = finiteNumber(raw);
		const r = RANGES[key];
		if (v == null || v < r.min || v > r.max || (r.open === true && v === r.min) || (r.int === true && !Number.isInteger(v))) {
			throw new GroundtrackError('value', key);
		}
		return v;
	};

	const aRaw = num('a', null);
	const a = aRaw ?? GT_RE + num('alt', GROUNDTRACK_DEFAULTS.alt)!;
	const e = num('e', GROUNDTRACK_DEFAULTS.e)!;
	if (e >= GROUNDTRACK_MAX_E) throw new GroundtrackError('eccentricity');
	if (a > GROUNDTRACK_MAX_A) throw new GroundtrackError('tooLarge');
	if (a * (1 - e) - GT_RE < GROUNDTRACK_MIN_PERIGEE) throw new GroundtrackError('perigee');

	let j2 = true;
	const j2Raw = kv.get('j2');
	if (j2Raw != null) {
		if (j2Raw === 'on') j2 = true;
		else if (j2Raw === 'off') j2 = false;
		else throw new GroundtrackError('value', 'j2');
	}

	let date: number | null = null;
	const dateRaw = kv.get('date');
	if (dateRaw != null) {
		date = parseUtc(dateRaw);
		if (date == null) throw new GroundtrackError('date');
	}

	return {
		a,
		e,
		i: num('i', GROUNDTRACK_DEFAULTS.i)!,
		raan: num('raan', GROUNDTRACK_DEFAULTS.raan)!,
		argp: num('argp', GROUNDTRACK_DEFAULTS.argp)!,
		M0: num('M0', GROUNDTRACK_DEFAULTS.M0)!,
		orbits: num('orbits', GROUNDTRACK_DEFAULTS.orbits)!,
		j2,
		date,
	};
}

/** Unix ms をユリウス日に */
export function julianDate(ms: number): number {
	return ms / 86400000 + 2440587.5;
}

/** USNO の略式のグリニッジ平均恒星時 [時]（0〜24） */
export function gmstHours(ms: number): number {
	const jd = julianDate(ms);
	const jd0 = Math.floor(jd - 0.5) + 0.5; // その日の 0h UT
	const H = (jd - jd0) * 24;
	const D = jd0 - 2451545.0;
	const g = (6.697375 + 0.065709824279 * D + 1.0027379 * H) % 24;
	return g < 0 ? g + 24 : g;
}

/** ケプラー方程式 M = E − e sin E を E について解く（M は rad。返す E は M を −π〜π に畳んだものに対応） */
export function solveKepler(M: number, e: number): number {
	const m = Math.atan2(Math.sin(M), Math.cos(M));
	let E = e < 0.8 ? m : Math.PI * Math.sign(m || 1);
	for (let k = 0; k < KEPLER_MAX_ITER; k++) {
		const f = E - e * Math.sin(E) - m;
		const d = f / (1 - e * Math.cos(E));
		E -= d;
		if (Math.abs(d) < 1e-14) break;
	}
	return E;
}

/** ケプラー方程式を、M を畳まずに解く（M − (E − e sin E) = 0 を満たす、M と同じ周の E） */
export function solveKeplerUnwrapped(M: number, e: number): number {
	const m = Math.atan2(Math.sin(M), Math.cos(M));
	return solveKepler(M, e) + (M - m);
}

export type GroundtrackRates = {
	/** 平均運動 √(μ/a³) [rad/s] */
	n: number;
	/** J2 の補正を入れた平均近点角の進み n̄ [rad/s]（j2=off なら n） */
	nBar: number;
	/** Ω̇・ω̇ [rad/s]（j2=off なら 0） */
	raanDot: number;
	argpDot: number;
	/** ケプラーの周期 2π/n [s] */
	T: number;
	/** 節の周期 2π/(n̄ + ω̇) [s] */
	TN: number;
	/** 1 周（T_N）ごとの西へのずれ (ω⊕ − Ω̇) T_N [rad]（畳んでいない値） */
	dLon: number;
};

/** J2 の永年変化の係数 n J2 (R/p)² */
function j2Factor(a: number, e: number): number {
	const n = Math.sqrt(GT_MU / (a * a * a));
	const p = a * (1 - e * e);
	return n * GT_J2 * (GT_RE / p) ** 2;
}

export function groundtrackRates(a: number, e: number, iDeg: number, j2 = true): GroundtrackRates {
	const n = Math.sqrt(GT_MU / (a * a * a));
	const ci = Math.cos(iDeg * Math.PI / 180);
	const k = j2 ? j2Factor(a, e) : 0;
	// j2=off は符号つきの 0（−0）にしない
	const raanDot = j2 ? -1.5 * k * ci : 0;
	const argpDot = j2 ? 0.75 * k * (5 * ci * ci - 1) : 0;
	const nBar = j2 ? n + 0.75 * k * Math.sqrt(1 - e * e) * (3 * ci * ci - 1) : n;
	const T = 2 * Math.PI / n;
	const TN = 2 * Math.PI / (nBar + argpDot);
	return { n, nBar, raanDot, argpDot, T, TN, dLon: (GT_OMEGA_EARTH - raanDot) * TN };
}

/** 太陽同期（Ω̇ = 360°/1 太陽年）になる傾斜角 [°]。解けなければ null */
export function sunSyncInclination(a: number, e: number): number | null {
	const target = 2 * Math.PI / (GT_TROPICAL_YEAR * 86400);
	const c = -target / (1.5 * j2Factor(a, e));
	if (!(Math.abs(c) <= 1)) return null;
	return Math.acos(c) * 180 / Math.PI;
}

/** 経度 [°] を −180 以上 180 未満に */
export function wrapLon(deg: number): number {
	const w = ((deg + 180) % 360 + 360) % 360 - 180;
	return w;
}

/**
 * 1 周ごとの西へのずれ [°] を −90 以上 270 未満に畳む。
 * −180〜180 に畳むと、12 時間周期の軌道（Δλ ≈ 180°）が、180.0° の西と 179.5° の東の間で入れ替わる。
 * 境目を 270°（= 東へ 90°）に置けば、静止軌道は 0 のそば、ISS は西へ約 24°、12 時間周期は西へ約 180° に、
 * どれも境目から離れて落ち着く
 */
export function foldShiftWest(deg: number): number {
	return ((deg + 90) % 360 + 360) % 360 - 90;
}

export type GroundtrackResult = {
	rates: GroundtrackRates;
	/** 1 周ごとの経度のずれ [°]。西を正にして −90 以上 270 未満に畳んだもの（負なら東へ） */
	shiftWest: number;
	/** 日付変更線で切った線。各要素は [経度, 緯度, 経度, 緯度, …]（°） */
	segments: number[][];
	/** 開始点 [経度, 緯度]（°） */
	start: [number, number];
	/** 計算した点の数（極のそばで足した間の点を含む。切るときに足した端の点と、極のすぐそばを回るときに足した頂点の点は数えない）。GROUNDTRACK_MAX_POINTS + GROUNDTRACK_REFINE_RESERVE まで */
	points: number;
	/** 計算した時間の長さ [s] */
	duration: number;
	/** 開始のグリニッジ恒星時 [時]（date= が無ければ null で、θG0 = 0） */
	gmst0: number | null;
	perigeeAlt: number;
	apogeeAlt: number;
	/** 太陽同期になる傾斜角 [°]（解けなければ null） */
	sunSync: number | null;
};

/** 時刻 t [s] の地心の [経度, 緯度]（°） */
export function subSatellite(input: GroundtrackInput, rates: GroundtrackRates, theta0: number, t: number): [number, number] {
	const M = input.M0 * Math.PI / 180 + rates.nBar * t;
	return subSatelliteAt(input, rates, theta0, t, solveKepler(M, input.e));
}

/** 時刻 t [s]・離心近点角 E [rad] の地心の [経度, 緯度]（°）。E は t の M から解いたものを渡す */
function subSatelliteAt(input: GroundtrackInput, rates: GroundtrackRates, theta0: number, t: number, E: number): [number, number] {
	const k = Math.PI / 180;
	const xp = input.a * (Math.cos(E) - input.e);
	const yp = input.a * Math.sqrt(1 - input.e * input.e) * Math.sin(E);
	const W = input.raan * k + rates.raanDot * t;
	const w = input.argp * k + rates.argpDot * t;
	const inc = input.i * k;
	const cW = Math.cos(W); const sW = Math.sin(W);
	const cw = Math.cos(w); const sw = Math.sin(w);
	const ci = Math.cos(inc); const si = Math.sin(inc);
	// R3(−Ω) R1(−i) R3(−ω) の第 1・2 列
	const X = xp * (cW * cw - sW * sw * ci) + yp * (-cW * sw - sW * cw * ci);
	const Y = xp * (sW * cw + cW * sw * ci) + yp * (-sW * sw + cW * cw * ci);
	const Z = xp * (sw * si) + yp * (cw * si);
	const theta = theta0 + GT_OMEGA_EARTH * t;
	const lon = wrapLon((Math.atan2(Y, X) - theta) / k);
	const lat = Math.atan2(Z, Math.hypot(X, Y)) / k;
	return [lon, lat];
}

/** 軌跡を計算する（点は orbits × 180 + 1 個に、極のそばで足す間の点を加えて、GROUNDTRACK_MAX_POINTS + GROUNDTRACK_REFINE_RESERVE まで） */
export function computeGroundtrack(input: GroundtrackInput): GroundtrackResult {
	const rates = groundtrackRates(input.a, input.e, input.i, input.j2);
	const gmst0 = input.date != null ? gmstHours(input.date) : null;
	const theta0 = gmst0 != null ? gmst0 / 24 * 2 * Math.PI : 0;
	const steps = Math.min(GROUNDTRACK_MAX_POINTS - 1, Math.round(input.orbits * GROUNDTRACK_POINTS_PER_ORBIT));
	const duration = input.orbits * rates.TN;
	// 離心近点角 E を等間隔に取る。始めは M0、終わりは M0 + n̄ × duration（周の数は時刻で取ったときと同じ）
	const e = input.e;
	const M0 = input.M0 * Math.PI / 180;
	const E0 = solveKeplerUnwrapped(M0, e);
	const E1 = solveKeplerUnwrapped(M0 + rates.nBar * duration, e);
	const dE = (E1 - E0) / steps;
	// 極のそばで足せる間の点の数（等間隔の点の残りと取り置き）
	let budget = GROUNDTRACK_MAX_POINTS - (steps + 1) + GROUNDTRACK_REFINE_RESERVE;
	// 地心緯度の最大 [°] と、極の真上を通る軌道か
	const latTop = Math.min(input.i, 180 - input.i);
	const throughPole = 90 - latTop < GROUNDTRACK_POLAR_ORBIT_TOL;
	let extra = 0;

	const segments: number[][] = [];
	let cur: number[] = [];
	let prev: [number, number] | null = null;

	/** 点を線に足す。経度の跳びを見て、日付変更線か極で線を切る */
	const add = (p: [number, number]): void => {
		if (prev != null) {
			// 前の点からの経度の差を −180〜180 で見る
			const d = wrapLon(p[0] - prev[0]);
			const raw = prev[0] + d;
			if (Math.abs(d) > GROUNDTRACK_POLAR_JUMP && Math.max(Math.abs(p[1]), Math.abs(prev[1])) > GROUNDTRACK_POLAR_LAT && !throughPole) {
				// 極の真上を通らない軌道で、細かくしても経度が大きく跳んだ（点を足せなかったときなど）。
				// 軌跡の頂点（緯度 ±latTop、経度は前後の真ん中）の点を足してつなぐ。|d| ≤ 180 なので半分ずつは 90° 以下
				const top = prev[1] + p[1] >= 0 ? latTop : -latTop;
				add([wrapLon(prev[0] + d / 2), top]);
				add(p);
				return;
			}
			if (Math.abs(d) > GROUNDTRACK_POLAR_JUMP && Math.max(Math.abs(p[1]), Math.abs(prev[1])) > GROUNDTRACK_POLAR_LAT) {
				// 細かくしても経度が大きく跳んだ。極を通ったとみなし、前の線を極で終え、次の線を極から始める。
				// 端の点は前後の点と同じ経度にする（地図の上下の端に沿った横線を出さない）。向きの符号は緯度から
				const pole = prev[1] + p[1] >= 0 ? 90 : -90;
				if (Math.abs(prev[1]) < 90) cur.push(prev[0], pole);
				if (cur.length >= 4) segments.push(cur);
				cur = Math.abs(p[1]) < 90 ? [p[0], pole] : [];
			} else if (raw >= 180 || raw < -180) {
				// 日付変更線をまたいだ。線を切り、±180 の端の点を足す
				const edge = raw >= 180 ? 180 : -180;
				const f = (edge - prev[0]) / d;
				const latEdge = prev[1] + f * (p[1] - prev[1]);
				cur.push(edge, latEdge);
				segments.push(cur);
				cur = [-edge, latEdge];
			}
		}
		cur.push(p[0], p[1]);
		prev = p;
	};

	/** 時刻を E から出して点を計算する（E は M0 と同じ周の値） */
	const pointAt = (E: number, t: number): [number, number] => subSatelliteAt(input, rates, theta0, t, E);

	/**
	 * 極のそばで経度が大きく跳んだ区間 (Ea, Eb) を、E を 2 分して埋める（両端は足さない）。
	 * 跳びが小さい半分は分けない。足した点は上限の残りから引き、残りが無ければ足すのをやめる
	 */
	const refine = (Ea: number, pa: [number, number], Eb: number, pb: [number, number], depth: number): void => {
		if (depth >= GROUNDTRACK_REFINE_DEPTH || budget <= 0) return;
		if (Math.abs(wrapLon(pb[0] - pa[0])) <= GROUNDTRACK_REFINE_JUMP) return;
		if (Math.max(Math.abs(pa[1]), Math.abs(pb[1])) <= GROUNDTRACK_POLAR_LAT) return;
		const Em = (Ea + Eb) / 2;
		const pm = pointAt(Em, (Em - e * Math.sin(Em) - M0) / rates.nBar);
		// 極の真上では経度が決まらないので、手前の端の経度を使う
		if (Math.abs(pm[1]) > 90 - GROUNDTRACK_POLE_EPS) pm[0] = pa[0];
		budget--;
		extra++;
		refine(Ea, pa, Em, pm, depth + 1);
		add(pm);
		refine(Em, pm, Eb, pb, depth + 1);
	};

	let start: [number, number] = [0, 0];
	let prevE = E0;
	for (let s = 0; s <= steps; s++) {
		// 両端は E と時刻をそのまま使う（丸めの誤差で 0 や duration からずれないように）
		const E = s === steps ? E1 : E0 + s * dE;
		const t = s === 0 ? 0 : s === steps ? duration : (E - e * Math.sin(E) - M0) / rates.nBar;
		const p = pointAt(E, t);
		// 極の真上では経度が決まらない（atan2 が丸めの誤差を拾う）ので、前の点の経度を使う。
		// 始めの点が極の真上なら、次の点の経度を使う
		if (prev != null && Math.abs(p[1]) > 90 - GROUNDTRACK_POLE_EPS) p[0] = prev[0];
		if (s === 1 && Math.abs(start[1]) > 90 - GROUNDTRACK_POLE_EPS) {
			start = [p[0], start[1]];
			prev = start;
			cur[0] = p[0];
		}
		if (prev == null) {
			start = p;
		} else {
			refine(prevE, prev, E, p, 0);
		}
		add(p);
		prevE = E;
	}
	if (cur.length >= 4) segments.push(cur);

	const dLonDeg = rates.dLon * 180 / Math.PI;
	return {
		rates,
		shiftWest: foldShiftWest(dLonDeg),
		segments,
		start,
		points: steps + 1 + extra,
		duration,
		gmst0,
		perigeeAlt: input.a * (1 - input.e) - GT_RE,
		apogeeAlt: input.a * (1 + input.e) - GT_RE,
		sunSync: sunSyncInclination(input.a, input.e),
	};
}
