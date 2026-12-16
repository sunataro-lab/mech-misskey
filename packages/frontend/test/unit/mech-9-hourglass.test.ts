/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した砂時計（mech.9 の $[countdown.sand=…] を、mech.2 で $[sandglass 10m] に分けた）の試験

import { describe, expect, test } from 'vitest';
import { MECH_MFM_LIMITS, SANDGLASS_ANIMATED, SANDGLASS_MAX, SANDGLASS_MIN, mechMfmAllowed, parseCountdownTime, parseSandglassLength, sandglassAnimated } from '@@/js/mfm-extra.js';
import { MFM_PARAMS, MFM_TAGS } from '@@/js/const.js';
import { BULB, GRAIN_MAX, NECK, bulbHalfWidth, formatSandglass, sandShape, sandTopFraction, stepGrains } from '@/utility/hourglass.js';
import type { Grain } from '@/utility/hourglass.js';

describe('砂時計の長さの読み取り', () => {
	test('単位 s・m・h と小数。単位が無ければ分', () => {
		expect(parseSandglassLength('90s')).toBe(90_000);
		expect(parseSandglassLength('3m')).toBe(180_000);
		expect(parseSandglassLength('3')).toBe(180_000);
		expect(parseSandglassLength(' 1.5h ')).toBe(5_400_000);
		expect(parseSandglassLength('0.5')).toBe(30_000);
	});

	test('10 秒〜24 時間の端は読め、外は読まない', () => {
		expect(parseSandglassLength('10s')).toBe(SANDGLASS_MIN);
		expect(parseSandglassLength('24h')).toBe(SANDGLASS_MAX);
		expect(parseSandglassLength('9s')).toBeNull();
		expect(parseSandglassLength('1441')).toBeNull();
		expect(parseSandglassLength('0')).toBeNull();
	});

	test('日・大文字・負の数・指数・余計な文字は読まない（原文のまま出す）', () => {
		for (const t of ['1d', '1H', '-1m', '1e3s', '1mm', '1.234m', '', '10 m', 'm']) expect(parseSandglassLength(t), t).toBeNull();
	});

	test('MFM の関数と引数の候補。countdown からは sand を外した（時刻の読み取りは今までのまま）', () => {
		expect(MFM_TAGS).toContain('sandglass');
		expect(MFM_PARAMS.sandglass).toEqual(['posted']);
		expect(MFM_PARAMS.countdown).toEqual([]);
		expect(parseCountdownTime('2027-01-01T00:00:00+09:00')).toBe(Date.parse('2027-01-01T00:00:00+09:00'));
	});

	test('残り時間の表示は秒を切り上げ、1 時間からは h:mm:ss', () => {
		expect(formatSandglass(180_000)).toBe('3:00');
		expect(formatSandglass(179_001)).toBe('3:00');
		expect(formatSandglass(1)).toBe('0:01');
		expect(formatSandglass(0)).toBe('0:00');
		expect(formatSandglass(-5)).toBe('0:00');
		expect(formatSandglass(3_600_000)).toBe('1:00:00');
		expect(formatSandglass(5_400_000)).toBe('1:30:00');
	});
});

describe('1 つのノートの数え方', () => {
	test('砂時計は 4 つまで、砂が動くのは 2 つまで', () => {
		const counts = new Map<string, number>();
		const animated: boolean[] = [];
		let allowed = 0;
		for (let k = 0; k < 10; k++) {
			if (!mechMfmAllowed(counts, 'sandglass')) continue;
			allowed++;
			animated.push(sandglassAnimated(counts));
		}
		expect(allowed).toBe(MECH_MFM_LIMITS.sandglass);
		expect(MECH_MFM_LIMITS.sandglass).toBe(4);
		expect(animated.filter(Boolean).length).toBe(SANDGLASS_ANIMATED);
		expect(animated.slice(0, SANDGLASS_ANIMATED).every(Boolean)).toBe(true);
		// 砂の数えは、ほかの MFM の数えに混ざらない
		expect(counts.get('')).toBe(MECH_MFM_LIMITS.sandglass);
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
