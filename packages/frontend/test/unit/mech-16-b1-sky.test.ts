/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { assumePlace, skyColors, skyGradient, stars, sunPlace, sunPosition } from '@/utility/mech-sky.js';
import type { Rgb } from '@/utility/mech-sky.js';

const HOUR = 3600000;

/** from から to までで太陽の上の端が地平線に来る時刻（高さ −0.833°）を二分法で */
function crossing(from: number, to: number, lat: number, lon: number): number {
	const f = (t: number) => sunPosition(t, lat, lon).altitude + 0.833;
	expect(Math.sign(f(from))).not.toBe(Math.sign(f(to)));
	let [a, b] = [from, to];
	for (let i = 0; i < 40; i++) {
		const m = (a + b) / 2;
		if (Math.sign(f(m)) === Math.sign(f(a))) a = m; else b = m;
	}
	return a;
}

describe('太陽の高さ', () => {
	// 国立天文台「令和 8 年 (2026) 暦要項」東京の日の出入り（北緯 35.6581°、東経 139.7414°、日本標準時）
	// https://eco.mtk.nao.ac.jp/koyomi/yoko/2026/rekiyou264.html
	test.each([
		['2026-03-22', '05:42', '17:54'],
		['2026-06-20', '04:25', '19:00'],
		['2026-12-17', '06:44', '16:30'],
		['2026-12-27', '06:49', '16:35'],
	])('%s の東京の日の出 %s と日の入り %s に 5 分以内で合う', (day, rise, set) => {
		const at = (hm: string) => Date.parse(`${day}T${hm}:00+09:00`);
		const noon = at('12:00');
		expect(Math.abs(crossing(noon - 9 * HOUR, noon, 35.6581, 139.7414) - at(rise)) / 60000).toBeLessThan(5);
		expect(Math.abs(crossing(noon, noon + 9 * HOUR, 35.6581, 139.7414) - at(set)) / 60000).toBeLessThan(5);
	});

	test('南中の高さは 90° − 緯度 + 赤緯（夏至・冬至の赤緯 ±23.44°）', () => {
		const top = (day: string) => Math.max(...Array.from({ length: 240 }, (_, i) => sunPosition(Date.parse(`${day}T00:00:00Z`) + i * 360000, 35, 135).altitude));
		expect(top('2026-06-21')).toBeCloseTo(90 - 35 + 23.44, 0);
		expect(top('2026-12-22')).toBeCloseTo(90 - 35 - 23.44, 0);
	});
});

describe('見ている所の決め打ち', () => {
	test('時差 −12〜+14 のどこでも、標準時の正午に太陽がほぼ真南（均時差の 17 分以内）', () => {
		for (let h = -12; h <= 14; h++) {
			const place = assumePlace([h * 60, h * 60], '');
			for (const month of [0, 3, 6, 9]) {
				const sun = sunPosition(Date.UTC(2026, month, 15, 12) - h * HOUR, place.latitude, place.longitude);
				expect(Math.abs(sun.hourAngle)).toBeLessThan(17 / 4);
				expect(sun.altitude).toBeGreaterThan(30);
			}
		}
	});

	test('夏時間のある所では、小さいほうの時差を標準時とみなす', () => {
		expect(assumePlace([60, 120], 'Europe/Paris')).toEqual({ latitude: 35, longitude: 15 });
		expect(assumePlace([-300, -240], 'America/New_York')).toEqual({ latitude: 35, longitude: -75 });
		// 南半球は 1 月が夏時間
		expect(assumePlace([660, 600], 'Australia/Sydney')).toEqual({ latitude: -35, longitude: 150 });
	});

	test('南半球の時間帯では季節が逆になる', () => {
		for (const zone of ['Pacific/Auckland', 'Africa/Johannesburg', 'America/Argentina/Buenos_Aires', 'America/Santiago']) expect(assumePlace([0, 0], zone).latitude).toBe(-35);
		for (const zone of ['Asia/Tokyo', 'America/Bogota', 'Africa/Cairo', 'Pacific/Honolulu', '']) expect(assumePlace([0, 0], zone).latitude).toBe(35);
		const noon = Date.UTC(2026, 11, 22, 2);
		expect(sunPosition(noon, -35, 150).altitude).toBeGreaterThan(sunPosition(noon, 35, 150).altitude + 40);
	});
});

/** WCAG 2 の相対輝度 */
function luminance(c: Rgb): number {
	const [r, g, b] = c.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('空の色', () => {
	const altitudes = Array.from({ length: 721 }, (_, i) => -90 + i / 4);

	test('上の端は、どの高さでも白との比が 4.5 以上。上から 100 px まで同じ色', () => {
		for (const morning of [true, false]) {
			for (const a of altitudes) {
				const c = skyColors(a, morning);
				expect(1.05 / (luminance(c.top) + 0.05)).toBeGreaterThanOrEqual(4.5);
				const top = `rgb(${c.top.join(' ')})`;
				expect(skyGradient(c).startsWith(`linear-gradient(180deg, ${top} 0, ${top} 100px, `)).toBe(true);
			}
		}
	});

	test('色は切れ目なくつながる（1/4 度で 1 色あたり 10 段以下）。どの値も 0〜255 の整数', () => {
		for (const morning of [true, false]) {
			for (let i = 1; i < altitudes.length; i++) {
				const [p, q] = [skyColors(altitudes[i - 1], morning), skyColors(altitudes[i], morning)];
				for (const k of ['top', 'middle', 'bottom', 'sun'] as const) {
					q[k].forEach((v, j) => {
						expect(Number.isInteger(v) && v >= 0 && v <= 255).toBe(true);
						expect(Math.abs(v - p[k][j])).toBeLessThanOrEqual(10);
					});
				}
			}
		}
	});

	test('朝と夕方は色が違い、昼と夜は同じ。星は夜だけ、太陽は昼だけ', () => {
		expect(skyColors(0, true).bottom).not.toEqual(skyColors(0, false).bottom);
		expect(skyColors(30, true)).toEqual(skyColors(30, false));
		expect(skyColors(-30, true).bottom).toEqual(skyColors(-30, false).bottom);
		expect([skyColors(-20, true).starOpacity, skyColors(-20, true).sunOpacity]).toEqual([1, 0]);
		expect([skyColors(5, true).starOpacity, skyColors(5, true).sunOpacity]).toEqual([0, 1]);
	});

	test('太陽は北半球では左から右、南半球では右から左へ動き、高いほど上にある', () => {
		const at = (hourAngle: number, altitude: number, south = false) => sunPlace({ hourAngle, altitude }, south);
		expect(at(-60, 20).x).toBeLessThan(at(60, 20).x);
		expect(at(-60, 20, true).x).toBeGreaterThan(at(60, 20, true).x);
		expect(at(0, 78).y).toBeLessThan(at(0, 31).y);
		expect(at(0, 78.5).y).toBeGreaterThan(20); // 上の端には掛からない
	});

	test('星は毎回同じ並びで、画面の中にある', () => {
		expect(stars(80)).toHaveLength(80);
		expect(stars(80)).toEqual(stars(80));
		for (const s of stars(80)) expect(s.x >= 0 && s.x < 1 && s.y >= 0 && s.y < 1).toBe(true);
	});
});
