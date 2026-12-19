/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[groundtrack …]（衛星の地上軌跡）の計算の試験

import { describe, expect, test } from 'vitest';
import {
	GROUNDTRACK_MAX_LENGTH,
	GROUNDTRACK_MAX_POINTS,
	GT_J2,
	GT_MU,
	GT_RE,
	GroundtrackError,
	computeGroundtrack,
	gmstHours,
	groundtrackRates,
	parseGroundtrack,
	parseUtc,
	solveKepler,
	subSatellite,
	sunSyncInclination,
	wrapLon,
} from '@/utility/groundtrack.js';
import type { GroundtrackErrorCode } from '@/utility/groundtrack.js';

const DAY = 86400;
const DEG = 180 / Math.PI;

function errorCode(src: string): GroundtrackErrorCode | null {
	try {
		parseGroundtrack(src);
		return null;
	} catch (err) {
		return err instanceof GroundtrackError ? err.code : null;
	}
}

describe('J2 の永年変化と周期', () => {
	test('高度 800 km・i = 56° の円軌道: Ω̇ ≈ −3.68°/日、ケプラーの周期 ≈ 6052 s', () => {
		const r = groundtrackRates(GT_RE + 800, 0, 56);
		expect(Math.abs(r.raanDot * DEG * DAY - (-3.68))).toBeLessThan(0.02);
		expect(Math.abs(r.T - 6052)).toBeLessThan(2);
		// 節の周期は ω̇ の分だけ短い・長い（56° は 5cos²i − 1 > 0 なので ω̇ > 0、T_N < T）
		expect(r.argpDot).toBeGreaterThan(0);
		expect(r.TN).toBeLessThan(r.T);
	});

	test('j2=off なら Ω̇ = ω̇ = 0 で、T_N = T', () => {
		const r = groundtrackRates(GT_RE + 800, 0, 56, false);
		expect(r.raanDot).toBe(0);
		expect(r.argpDot).toBe(0);
		expect(r.TN).toBeCloseTo(r.T, 9);
	});

	test('太陽同期の傾斜角: 500 km で 97.40°、800 km で 98.60°', () => {
		expect(Math.abs(sunSyncInclination(GT_RE + 500, 0)! - 97.40)).toBeLessThan(0.05);
		expect(Math.abs(sunSyncInclination(GT_RE + 800, 0)! - 98.60)).toBeLessThan(0.05);
		// その傾斜角で Ω̇ は 360°/365.2422 日（式の自己整合）
		const i = sunSyncInclination(GT_RE + 800, 0)!;
		const r = groundtrackRates(GT_RE + 800, 0, i);
		expect(r.raanDot * DEG * DAY).toBeCloseTo(360 / 365.2422, 9);
	});

	test('太陽同期にできない高い軌道は null', () => {
		expect(sunSyncInclination(45000, 0)).toBeNull();
	});
});

describe('平均近点角への J2 の補正（n̄）', () => {
	// 自己整合の試験: 教科書の式 n̄ = n[1 + (3/4) J2 (R/p)² √(1 − e²)(3cos²i − 1)] をここで書き直して、
	// 実装の T_N = 2π/(n̄ + ω̇) と、補正を入れない 2π/(n + ω̇) との差を照らす（外の資料の値との照合ではない）
	function tnWithoutMdot(a: number, e: number, iDeg: number): number {
		const r = groundtrackRates(a, e, iDeg);
		return 2 * Math.PI / (r.n + r.argpDot);
	}
	function nBarFormula(a: number, e: number, iDeg: number): number {
		const n = Math.sqrt(GT_MU / a ** 3);
		const p = a * (1 - e * e);
		const c = Math.cos(iDeg * Math.PI / 180);
		return n * (1 + 0.75 * GT_J2 * (GT_RE / p) ** 2 * Math.sqrt(1 - e * e) * (3 * c * c - 1));
	}

	test('ISS（高度 420 km・i = 51.6°）: T_N は補正なしより約 0.6 s 短い', () => {
		const a = GT_RE + 420;
		const r = groundtrackRates(a, 0, 51.6);
		expect(r.nBar).toBeCloseTo(nBarFormula(a, 0, 51.6), 15);
		expect(r.TN).toBeCloseTo(2 * Math.PI / (nBarFormula(a, 0, 51.6) + r.argpDot), 9);
		const diff = tnWithoutMdot(a, 0, 51.6) - r.TN;
		expect(diff).toBeGreaterThan(0.55);
		expect(diff).toBeLessThan(0.7);
	});

	test('i = 0 の低軌道（高度 420 km）では約 8 s 短い', () => {
		const a = GT_RE + 420;
		const diff = tnWithoutMdot(a, 0, 0) - groundtrackRates(a, 0, 0).TN;
		expect(diff).toBeGreaterThan(7);
		expect(diff).toBeLessThan(9);
	});

	test('離心率があると √(1 − e²) が掛かる', () => {
		const a = 26600;
		const r = groundtrackRates(a, 0.74, 30);
		expect(r.nBar).toBeCloseTo(nBarFormula(a, 0.74, 30), 15);
	});

	test('j2=off なら n̄ = n で、T_N も今までと同じ', () => {
		const r = groundtrackRates(GT_RE + 420, 0, 51.6, false);
		expect(r.nBar).toBe(r.n);
		expect(r.TN).toBe(2 * Math.PI / r.n);
	});
});

describe('ケプラー方程式', () => {
	test('解を M に戻すと一致する', () => {
		for (const e of [0, 0.1, 0.5, 0.7, 0.89]) {
			for (let k = -12; k <= 12; k++) {
				const M = k * 0.27;
				const E = solveKepler(M, e);
				const back = E - e * Math.sin(E);
				expect(Math.abs(Math.atan2(Math.sin(back - M), Math.cos(back - M)))).toBeLessThan(1e-12);
			}
		}
	});
});

describe('軌跡', () => {
	test('経度は −180〜180 に入り、日付変更線で線が切れる', () => {
		const res = computeGroundtrack(parseGroundtrack('alt=420 i=51.6 orbits=3'));
		expect(res.segments.length).toBeGreaterThan(1);
		for (const seg of res.segments) {
			for (let k = 0; k < seg.length; k += 2) {
				expect(seg[k]).toBeGreaterThanOrEqual(-180);
				expect(seg[k]).toBeLessThanOrEqual(180);
				// 線の中で隣の点が地図の反対側へ跳ばない
				if (k >= 2) expect(Math.abs(seg[k] - seg[k - 2])).toBeLessThan(30);
			}
		}
		// 切ったところは ±180 の端でつながる
		for (let s = 1; s < res.segments.length; s++) {
			const a = res.segments[s - 1];
			const b = res.segments[s];
			expect(Math.abs(a[a.length - 2])).toBe(180);
			expect(b[0]).toBe(-a[a.length - 2]);
			expect(b[1]).toBeCloseTo(a[a.length - 1], 12);
		}
		expect(res.points).toBe(3 * 180 + 1);
	});

	test('i = 0 の円軌道は緯度 0 のまま', () => {
		const res = computeGroundtrack(parseGroundtrack('alt=800 i=0 orbits=2'));
		for (const seg of res.segments) {
			for (let k = 1; k < seg.length; k += 2) expect(Math.abs(seg[k])).toBeLessThan(1e-9);
		}
	});

	test('i = 90 の極軌道は緯度 ±90 近くに届く', () => {
		const res = computeGroundtrack(parseGroundtrack('alt=800 i=90 orbits=1'));
		const lats = res.segments.flatMap(seg => seg.filter((_, k) => k % 2 === 1));
		expect(Math.max(...lats)).toBeGreaterThan(89);
		expect(Math.min(...lats)).toBeLessThan(-89);
	});

	test('date= を書かなければ t = 0 でグリニッジの真上（Ω = ω = M0 = 0）から', () => {
		const res = computeGroundtrack(parseGroundtrack(''));
		expect(res.start[0]).toBeCloseTo(0, 12);
		expect(res.start[1]).toBeCloseTo(0, 12);
		expect(res.gmst0).toBeNull();
	});

	test('点の数は上限まで', () => {
		const res = computeGroundtrack(parseGroundtrack('orbits=30'));
		expect(res.points).toBe(GROUNDTRACK_MAX_POINTS);
	});

	/** 同じ線の中の隣り合う点の経度の差の最大 [°]（日付変更線や極のそばで切った所は線が別なので入らない） */
	function maxLonStep(src: string): number {
		const res = computeGroundtrack(parseGroundtrack(src));
		let mx = 0;
		for (const seg of res.segments) {
			for (let k = 2; k < seg.length; k += 2) mx = Math.max(mx, Math.abs(seg[k] - seg[k - 2]));
		}
		return mx;
	}

	test('離心率が大きくても近地点のそばで線が粗くならない（隣の点の経度の差が 30° 未満）', () => {
		// E を等間隔に取る前は、a=50000 e=0.869 で 1 歩 38° 跳んでいた
		for (const src of [
			'a=26600 e=0.74 argp=270 i=63.4 orbits=2',
			'a=26600 e=0.74 argp=270 i=63.4 orbits=30',
			'a=50000 e=0.869 i=63.4 orbits=1',
			'a=50000 e=0.869 i=63.4 orbits=30',
			'a=50000 e=0.869 i=0 M0=-100 orbits=2',
		]) {
			expect(maxLonStep(src)).toBeLessThan(30);
		}
	});

	test('E を等間隔に取っても、開始は M0 で、長さは orbits × T_N', () => {
		const input = parseGroundtrack('a=26600 e=0.74 argp=270 i=63.4 M0=40 orbits=2');
		const res = computeGroundtrack(input);
		expect(res.duration).toBeCloseTo(2 * res.rates.TN, 6);
		expect(res.points).toBe(2 * 180 + 1);
		const p0 = subSatellite(input, res.rates, 0, 0);
		expect(res.start[0]).toBeCloseTo(p0[0], 9);
		expect(res.start[1]).toBeCloseTo(p0[1], 9);
		// 終わりの点も時刻 duration の位置と一致する
		const last = res.segments[res.segments.length - 1];
		const p1 = subSatellite(input, res.rates, 0, res.duration);
		expect(last[last.length - 2]).toBeCloseTo(p1[0], 6);
		expect(last[last.length - 1]).toBeCloseTo(p1[1], 6);
	});

	test('e = 0 なら、時刻を等間隔に取ったときと同じ点になる', () => {
		const input = parseGroundtrack('alt=420 i=51.6 M0=30 orbits=1');
		const res = computeGroundtrack(input);
		const dt = res.duration / (res.points - 1);
		// 日付変更線で足した点を除いて並べ直す
		const pts: number[] = [];
		for (const seg of res.segments) {
			for (let k = 0; k < seg.length; k += 2) if (Math.abs(seg[k]) !== 180) pts.push(seg[k], seg[k + 1]);
		}
		expect(pts.length).toBe(res.points * 2);
		for (let s = 0; s < res.points; s++) {
			const p = subSatellite(input, res.rates, 0, s * dt);
			expect(Math.abs(wrapLon(pts[2 * s] - p[0]))).toBeLessThan(1e-8);
			expect(Math.abs(pts[2 * s + 1] - p[1])).toBeLessThan(1e-8);
		}
	});

	test('極を通る軌道で、地図の上下の端に沿った横線が出ない', () => {
		for (const src of ['alt=800 i=90 orbits=3', 'i=90 orbits=30', 'alt=800 i=90 argp=90 orbits=3', 'a=26600 e=0.74 i=90 argp=90 orbits=3']) {
			const res = computeGroundtrack(parseGroundtrack(src));
			for (const seg of res.segments) {
				for (let k = 2; k < seg.length; k += 2) {
					if (Math.abs(seg[k - 1]) > 85 && Math.abs(seg[k + 1]) > 85) {
						expect(Math.abs(seg[k] - seg[k - 2])).toBeLessThanOrEqual(90);
					}
				}
			}
			// 極の真上の点の経度は丸めの誤差で決めない（i = 90 は 1 歩の経度の差が 1° 未満）
			if (src.startsWith('alt=800 i=90') || src.startsWith('i=90')) expect(maxLonStep(src)).toBeLessThan(1);
		}
	});

	test('wrapLon は −180 以上 180 未満', () => {
		expect(wrapLon(180)).toBe(-180);
		expect(wrapLon(-180)).toBe(-180);
		expect(wrapLon(540.5)).toBeCloseTo(-179.5, 12);
		expect(wrapLon(-190)).toBeCloseTo(170, 12);
	});
});

describe('1 周ごとのずれ', () => {
	test('静止軌道（alt=35786 i=0）は −180〜180° に畳むとほぼ 0', () => {
		const res = computeGroundtrack(parseGroundtrack('alt=35786 i=0'));
		// 畳まない値は 360° 近く
		expect(res.rates.dLon * DEG).toBeGreaterThan(359);
		expect(Math.abs(res.shiftWest)).toBeLessThan(0.05);
	});

	test('ISS（既定）は西へ約 23.6°', () => {
		// 直す前の値は 23.610°（n̄ の補正で T_N が約 0.6 s 短くなり、0.003° ほど小さくなる）
		const res = computeGroundtrack(parseGroundtrack(''));
		expect(res.shiftWest).toBeGreaterThan(0);
		expect(Math.abs(res.shiftWest - 23.61)).toBeLessThan(0.01);
		expect(res.shiftWest).toBeCloseTo(res.rates.dLon * DEG, 12);
	});

	test('a=50000 の 465° は西へ 105°（畳んだ値）', () => {
		const res = computeGroundtrack(parseGroundtrack('a=50000'));
		expect(res.shiftWest).toBeGreaterThanOrEqual(-180);
		expect(res.shiftWest).toBeLessThan(180);
		expect(res.shiftWest).toBeCloseTo(wrapLon(res.rates.dLon * DEG), 12);
		expect(Math.abs(res.shiftWest - 105)).toBeLessThan(0.2);
	});
});

describe('GMST', () => {
	test('2000-01-01T12:00 UT で GMST ≈ 18.697 時（USNO の略式の定数）', () => {
		const ms = parseUtc('2000-01-01T12:00')!;
		expect(Math.abs(gmstHours(ms) - 18.697375)).toBeLessThan(1e-6);
	});

	// Meeus, Astronomical Algorithms 2nd ed., 例 12.a・12.b。USNO の略式は T² の項を省くが、1987 年ではその差は 1 秒より十分小さい
	test('1987-04-10 0h UT で GMST = 13h10m46.3668s（Meeus 例 12.a）を 1 秒以内', () => {
		const ms = parseUtc('1987-04-10T00:00')!;
		const want = 13 + 10 / 60 + 46.3668 / 3600;
		expect(Math.abs(gmstHours(ms) - want) * 3600).toBeLessThan(1);
	});

	test('1987-04-10 19:21 UT で GMST = 8h34m57.0896s（Meeus 例 12.b）を 1 秒以内', () => {
		const ms = parseUtc('1987-04-10T19:21')!;
		const want = 8 + 34 / 60 + 57.0896 / 3600;
		expect(Math.abs(gmstHours(ms) - want) * 3600).toBeLessThan(1);
	});

	test('date= の GMST が開始の経度に効く（恒星時の分だけ西へ）', () => {
		const res = computeGroundtrack(parseGroundtrack('date=2000-01-01T12:00'));
		expect(res.gmst0).toBeCloseTo(18.697375, 6);
		expect(res.start[0]).toBeCloseTo(wrapLon(-18.697375 * 15), 4);
	});

	test('読めない日時は null', () => {
		expect(parseUtc('2026-02-30T00:00')).toBeNull();
		expect(parseUtc('2026-12-20 12:00')).toBeNull();
		expect(parseUtc('2026-12-20T24:00')).toBeNull();
		expect(parseUtc('1900-01-01T00:00')).toBeNull();
		expect(parseUtc('2026-12-20T12:00:30Z')).toBe(Date.UTC(2026, 11, 20, 12, 0, 30));
	});
});

describe('読み取り', () => {
	test('既定は ISS に近い円軌道', () => {
		const p = parseGroundtrack('');
		expect(p.a).toBeCloseTo(GT_RE + 420, 9);
		expect(p.e).toBe(0);
		expect(p.i).toBe(51.6);
		expect(p.orbits).toBe(3);
		expect(p.j2).toBe(true);
		expect(p.date).toBeNull();
	});

	test('a= で長半径を書ける。j2=off も読める', () => {
		const p = parseGroundtrack('a=7000 e=0.01 i=98 raan=10 argp=-20 M0=30 orbits=5 j2=off');
		expect(p).toMatchObject({ a: 7000, e: 0.01, i: 98, raan: 10, argp: -20, M0: 30, orbits: 5, j2: false });
	});

	test('範囲の外・知らない引数は読めない', () => {
		expect(errorCode('alt=100')).toBe('perigee');
		expect(errorCode('a=7000 e=0.1')).toBe('perigee'); // 近地点の高度は約 −78 km
		expect(errorCode('a=20000 e=0.9')).toBe('eccentricity');
		expect(errorCode('a=20000 e=0.95')).toBe('eccentricity');
		expect(errorCode('a=60000')).toBe('tooLarge');
		expect(errorCode('foo=1')).toBe('unknown');
		expect(errorCode('i=10 i=20')).toBe('duplicate');
		expect(errorCode('a=7000 alt=500')).toBe('conflict');
		expect(errorCode('i=181')).toBe('value');
		expect(errorCode('orbits=31')).toBe('value');
		expect(errorCode('orbits=2.5')).toBe('value');
		expect(errorCode('j2=yes')).toBe('value');
		expect(errorCode('e=-0.1')).toBe('value');
		expect(errorCode('date=2026-13-01T00:00')).toBe('date');
		expect(errorCode('alt=420 iss')).toBe('syntax');
		expect(errorCode(`alt=420 ${'i=1 '.repeat(100)}`)).toBe('tooLong');
		expect('x'.repeat(GROUNDTRACK_MAX_LENGTH + 1).length).toBeGreaterThan(GROUNDTRACK_MAX_LENGTH);
	});
});
