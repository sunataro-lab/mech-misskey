/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した砂時計（$[countdown.sand=1h …]、mech.9）の試験

import { describe, expect, test } from 'vitest';
import { COUNTDOWN_SAND_ANIMATED, COUNTDOWN_SAND_MAX, COUNTDOWN_SAND_MIN, MECH_MFM_LIMITS, mechMfmAllowed, parseCountdownTime, parseSandLength, sandAnimated } from '@@/js/mfm-extra.js';
import { MFM_PARAMS } from '@@/js/const.js';
import { BULB, GRAIN_MAX, NECK, bulbHalfWidth, sandShape, sandTopFraction, stepGrains } from '@/utility/hourglass.js';
import type { Grain } from '@/utility/hourglass.js';

describe('砂時計の長さの読み取り', () => {
	test('単位 s・m・h・d と小数', () => {
		expect(parseSandLength('90s')).toBe(90_000);
		expect(parseSandLength('1m')).toBe(60_000);
		expect(parseSandLength('1.5h')).toBe(5_400_000);
		expect(parseSandLength('2d')).toBe(2 * 86_400_000);
	});

	test('1 分〜30 日の端は読め、外は読まない', () => {
		expect(parseSandLength('60s')).toBe(COUNTDOWN_SAND_MIN);
		expect(parseSandLength('30d')).toBe(COUNTDOWN_SAND_MAX);
		expect(parseSandLength('59s')).toBeNull();
		expect(parseSandLength('30.001d')).toBeNull();
		expect(parseSandLength('0m')).toBeNull();
	});

	test('値の無い sand・単位の無い数・大文字・負の数・ほかの型は読まない（原文のまま出す）', () => {
		expect(parseSandLength(true)).toBeNull();
		expect(parseSandLength(undefined)).toBeNull();
		expect(parseSandLength('60')).toBeNull();
		expect(parseSandLength('1H')).toBeNull();
		expect(parseSandLength('-1h')).toBeNull();
		expect(parseSandLength('1hh')).toBeNull();
		expect(parseSandLength('1.2345h')).toBeNull();
		expect(parseSandLength('1e3s')).toBeNull();
		expect(parseSandLength('')).toBeNull();
	});

	test('MFM の引数の候補に sand があり、時刻の読み取りは今までのまま', () => {
		expect(MFM_PARAMS.countdown).toContain('sand=');
		expect(parseCountdownTime('2027-01-01T00:00:00+09:00')).toBe(Date.parse('2027-01-01T00:00:00+09:00'));
		expect(parseCountdownTime('1798729200')).toBe(1798729200 * 1000);
	});
});

describe('1 つのノートの数え方', () => {
	test('砂が動くのは 2 つまで。カウントダウン全体の上限（16）は今までどおり', () => {
		const counts = new Map<string, number>();
		const animated: boolean[] = [];
		let allowed = 0;
		for (let k = 0; k < 20; k++) {
			if (!mechMfmAllowed(counts, 'countdown')) continue;
			allowed++;
			animated.push(sandAnimated(counts));
		}
		expect(allowed).toBe(MECH_MFM_LIMITS.countdown);
		expect(animated.filter(Boolean).length).toBe(COUNTDOWN_SAND_ANIMATED);
		expect(animated.slice(0, COUNTDOWN_SAND_ANIMATED).every(Boolean)).toBe(true);
		// 砂時計の数えは、ほかの MFM の数えに混ざらない
		expect(counts.get('countdown')).toBe(MECH_MFM_LIMITS.countdown);
		expect(counts.get('')).toBe(MECH_MFM_LIMITS.countdown);
	});

	test('hele は 1 つのノートに 2 つまで', () => {
		expect(MECH_MFM_LIMITS.hele).toBe(2);
	});
});

describe('砂の量と形', () => {
	test('残りが長さより長いと上が満杯、0 以下で下が満杯、途中は比例', () => {
		const H = 3_600_000;
		expect(sandTopFraction(2 * H, H)).toBe(1);
		expect(sandTopFraction(H, H)).toBe(1);
		expect(sandTopFraction(H / 4, H)).toBeCloseTo(0.25, 12);
		expect(sandTopFraction(0, H)).toBe(0);
		expect(sandTopFraction(-5000, H)).toBe(0);
	});

	test('上が満杯なら下は空、下が満杯なら上は空。上の面は砂が減るほど下がり、下の面は上がる', () => {
		const full = sandShape(1);
		expect(full.top).toBeGreaterThan(0.5);
		expect(full.bottom).toBe(-1);
		const empty = sandShape(0);
		expect(empty.top).toBe(0);
		expect(empty.bottom).toBeGreaterThan(-1);
		let prev = sandShape(1);
		for (let k = 19; k >= 0; k--) {
			const s = sandShape(k / 20);
			expect(s.top).toBeLessThanOrEqual(prev.top + 1e-12);
			expect(s.bottom).toBeGreaterThanOrEqual(prev.bottom - 1e-12);
			// 山は首を越えず、裾は底より下にならない
			if (s.bottom > -1) {
				expect(s.peak).toBeLessThan(0);
				expect(s.peak).toBeGreaterThanOrEqual(s.bottom);
				expect(s.foot).toBeLessThanOrEqual(s.bottom);
				expect(s.foot).toBeGreaterThanOrEqual(-1);
			}
			prev = s;
		}
	});

	test('形の幅は首で細く、端で広い', () => {
		expect(bulbHalfWidth(0)).toBeCloseTo(NECK, 12);
		expect(bulbHalfWidth(1)).toBeCloseTo(BULB, 12);
		expect(bulbHalfWidth(-1)).toBeCloseTo(NECK, 12);
		expect(bulbHalfWidth(2)).toBeCloseTo(BULB, 12);
	});
});

describe('落ちる粒', () => {
	test('流れているあいだは首から出て、数は上限まで。止まると出なくなり、山に着いた粒は消える', () => {
		const rand = () => 0.5;
		const carry = { spawn: 0 };
		let grains: Grain[] = [];
		for (let k = 0; k < 600; k++) {
			grains = stepGrains(grains, 1 / 30, true, -0.6, rand, carry);
			expect(grains.length).toBeLessThanOrEqual(GRAIN_MAX);
			for (const g of grains) expect(g.y).toBeGreaterThan(-0.6);
		}
		expect(grains.length).toBeGreaterThan(0);
		for (let k = 0; k < 120; k++) grains = stepGrains(grains, 1 / 30, false, -0.6, rand, carry);
		expect(grains.length).toBe(0);
	});

	test('出す数は経過時間で決まる（描く回数によらない）。長い間を空けても一度に出しすぎない', () => {
		const rand = () => 0.5;
		const a = { spawn: 0 }; const b = { spawn: 0 };
		let ga: Grain[] = []; let gb: Grain[] = [];
		// 首から山までが遠い（粒が消えない）ところで比べる
		for (let k = 0; k < 10; k++) ga = stepGrains(ga, 1 / 60, true, -100, rand, a);
		for (let k = 0; k < 5; k++) gb = stepGrains(gb, 1 / 30, true, -100, rand, b);
		expect(Math.abs(ga.length - gb.length)).toBeLessThanOrEqual(1);
		const c = { spawn: 0 };
		expect(stepGrains([], 60, true, -100, rand, c).length).toBeLessThanOrEqual(3);
	});
});
