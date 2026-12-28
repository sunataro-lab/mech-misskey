/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 自分の翼の設計を、リンク /mech-glider?wing=… に入れる短い文字にする・読む（Mech-Misskey で追加）
// 先頭に版の 1 字、次に遊び方と風の 1 字、残りは値を刻みの番号に直して 2 字ずつ（64 進、範囲の下限が 0）。英数字と - _ だけ。

import type { ParamRange, WingDesign, WingMode } from '@/utility/wing-flight.js';
import type { FourPoints } from '@/utility/wing-shape.js';
import { WING_MODES, WING_PARAMS, snap } from '@/utility/wing-flight.js';
import { LOWER_RANGE, UPPER_RANGE } from '@/utility/wing-shape.js';

const VERSION = '1';
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 並びは版の一部。変えるときは VERSION を上げる */
const PARAM_ORDER = ['span', 'root', 'taper', 'cg', 'tailArea', 'tailArm', 'tailAngle', 'speed', 'angle'] as const;
const RANGES: ParamRange[] = [
	UPPER_RANGE, UPPER_RANGE, UPPER_RANGE, UPPER_RANGE,
	LOWER_RANGE, LOWER_RANGE, LOWER_RANGE, LOWER_RANGE,
	...PARAM_ORDER.map(k => WING_PARAMS[k]),
];
export const WING_LINK_LENGTH = 2 + RANGES.length * 2;
const PATTERN = new RegExp(`^${VERSION}[A-Za-z0-9_-]{${WING_LINK_LENGTH - 1}}$`);

/** 設計と、遊び方・向かい風の有無 */
export type WingSetup = { design: WingDesign; mode: WingMode; wind: boolean };

export function encodeWing({ design: d, mode, wind }: WingSetup): string {
	const values = [...d.upper, ...d.lower, ...PARAM_ORDER.map(k => d[k])];
	const body = values.map((v, i) => {
		const r = RANGES[i];
		const n = Math.round((snap(v, r) - r.min) / r.step);
		return DIGITS[n >> 6] + DIGITS[n & 63];
	});
	return VERSION + DIGITS[WING_MODES.indexOf(mode) * 2 + (wind ? 1 : 0)] + body.join('');
}

/** 読めない文字・知らない版・範囲の外の値があれば null */
export function decodeWing(src: unknown): WingSetup | null {
	if (typeof src !== 'string' || !PATTERN.test(src)) return null;
	const flags = DIGITS.indexOf(src[1]);
	if (flags >= WING_MODES.length * 2) return null;
	const values: number[] = [];
	for (let i = 0; i < RANGES.length; i++) {
		const r = RANGES[i];
		const n = DIGITS.indexOf(src[2 + i * 2]) * 64 + DIGITS.indexOf(src[3 + i * 2]);
		if (n > Math.round((r.max - r.min) / r.step)) return null;
		values.push(snap(r.min + n * r.step, r));
	}
	const [span, root, taper, cg, tailArea, tailArm, tailAngle, speed, angle] = values.slice(8);
	return {
		design: {
			upper: values.slice(0, 4) as unknown as FourPoints,
			lower: values.slice(4, 8) as unknown as FourPoints,
			span, root, taper, cg, tailArea, tailArm, tailAngle, speed, angle,
		},
		mode: WING_MODES[flags >> 1],
		wind: (flags & 1) === 1,
	};
}
