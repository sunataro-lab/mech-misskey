/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[groundtrack …]（衛星の地上軌跡）の計算の試験

import { describe, expect, test } from 'vitest';
import {
	GROUNDTRACK_MAX_LENGTH,
	GROUNDTRACK_MAX_POINTS,
	GT_RE,
	GroundtrackError,
	computeGroundtrack,
	gmstHours,
	groundtrackRates,
	parseGroundtrack,
	parseUtc,
	solveKepler,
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

	test('wrapLon は −180 以上 180 未満', () => {
		expect(wrapLon(180)).toBe(-180);
		expect(wrapLon(-180)).toBe(-180);
		expect(wrapLon(540.5)).toBeCloseTo(-179.5, 12);
		expect(wrapLon(-190)).toBeCloseTo(170, 12);
	});
});

describe('GMST', () => {
	test('2000-01-01T12:00 UT で GMST ≈ 18.697 時（USNO の略式の定数）', () => {
		const ms = parseUtc('2000-01-01T12:00')!;
		expect(Math.abs(gmstHours(ms) - 18.697375)).toBeLessThan(1e-6);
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
