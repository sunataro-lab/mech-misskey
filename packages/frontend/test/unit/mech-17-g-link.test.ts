/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 自分の翼の設計を入れるリンクの文字の試験（往復と、細工した文字）

import { describe, expect, test } from 'vitest';
import type { WingDesign } from '@/utility/wing-flight.js';
import type { FourPoints } from '@/utility/wing-shape.js';
import { DEFAULT_WING, WING_MODES, WING_PARAMS, WING_PARAM_KEYS, snap, snapDesign } from '@/utility/wing-flight.js';
import { WING_LINK_LENGTH, decodeWing, encodeWing } from '@/utility/wing-link.js';
import { LOWER_RANGE, UPPER_RANGE } from '@/utility/wing-shape.js';

const base = encodeWing({ design: DEFAULT_WING, mode: 'far', wind: false });

function random(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
}

function pick(rand: () => number): WingDesign {
	const between = (r: { min: number; max: number }) => r.min + (r.max - r.min) * rand();
	const params = Object.fromEntries(WING_PARAM_KEYS.map(k => [k, between(WING_PARAMS[k])])) as unknown as WingDesign;
	return snapDesign({
		...params,
		upper: [0, 1, 2, 3].map(() => between(UPPER_RANGE)) as unknown as FourPoints,
		lower: [0, 1, 2, 3].map(() => between(LOWER_RANGE)) as unknown as FourPoints,
	});
}

describe('往復', () => {
	test('初めの設計はそのまま戻り、刻みに乗っている', () => {
		expect(snapDesign(DEFAULT_WING)).toEqual(DEFAULT_WING);
		expect(decodeWing(base)).toEqual({ design: DEFAULT_WING, mode: 'far', wind: false });
	});

	test('短く、URL にそのまま入る字だけ', () => {
		expect(base).toHaveLength(WING_LINK_LENGTH);
		expect(WING_LINK_LENGTH).toBeLessThanOrEqual(120);
		expect(encodeURIComponent(base)).toBe(base);
		expect(base[0]).toBe('1');
	});

	test('ばらばらの設計 300 個と、範囲の両端', () => {
		const rand = random(7);
		const ends = (['min', 'max'] as const).map(e => ({
			...Object.fromEntries(WING_PARAM_KEYS.map(k => [k, WING_PARAMS[k][e]])),
			upper: [0, 1, 2, 3].map(() => UPPER_RANGE[e]), lower: [0, 1, 2, 3].map(() => LOWER_RANGE[e]),
		}) as unknown as WingDesign);
		[...ends, ...Array.from({ length: 300 }, () => pick(rand))].forEach((design, i) => {
			const setup = { design, mode: WING_MODES[i % 3], wind: i % 2 === 1 };
			const src = encodeWing(setup);
			expect(decodeWing(src)).toEqual(setup);
			expect(encodeWing(decodeWing(src)!)).toBe(src);
		});
	});

	test('刻みにそろえる', () => {
		expect(snap(1.4749999, WING_PARAMS.span)).toBe(1.45);
		expect(snap(99, WING_PARAMS.span)).toBe(3);
		expect(snap(-99, WING_PARAMS.tailAngle)).toBe(-10);
		expect(snap(NaN, WING_PARAMS.span)).toBe(0.4);
	});
});

describe('細工した文字', () => {
	test.each([
		['空', ''],
		['短い', base.slice(0, -1)],
		['長い', base + 'A'],
		['とても長い', base.repeat(5000)],
		['知らない版', '2' + base.slice(1)],
		['知らない遊び方', '1G' + base.slice(2)],
		['使わない字', base.slice(0, -1) + '%'],
		['改行', base + '\n'],
		['全角', base.slice(0, -1) + 'Ａ'],
		['__proto__', '__proto__'],
		['HTML', '<img src=x onerror=alert(1)>'.padEnd(WING_LINK_LENGTH, 'A').slice(0, WING_LINK_LENGTH)],
	])('%s は読まない', (_, src) => {
		expect(decodeWing(src)).toBeNull();
	});

	test('文字列でないものは読まない', () => {
		for (const v of [null, undefined, 1, [base], { toString: () => base }]) expect(decodeWing(v)).toBeNull();
	});

	test('どの値も、範囲のいちばん上の 1 つ先を断る', () => {
		// 2 字ずつの番号を、上限ちょうどと 1 つ先に置き換える
		const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
		const order = ['span', 'root', 'taper', 'cg', 'tailArea', 'tailArm', 'tailAngle', 'speed', 'angle'] as const;
		const ranges = [...Array(4).fill(UPPER_RANGE), ...Array(4).fill(LOWER_RANGE), ...order.map(k => WING_PARAMS[k])];
		ranges.forEach((r, i) => {
			const top = Math.round((r.max - r.min) / r.step);
			const put = (n: number) => base.slice(0, 2 + i * 2) + digits[n >> 6] + digits[n & 63] + base.slice(4 + i * 2);
			expect(decodeWing(put(top)), `${i}`).not.toBeNull();
			expect(decodeWing(put(top + 1)), `${i}`).toBeNull();
			expect(decodeWing(put(4095)), `${i}`).toBeNull();
		});
	});
});
