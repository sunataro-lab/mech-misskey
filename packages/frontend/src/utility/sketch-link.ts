/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 描いた絵と風洞の条件を、リンク /mech-sketch?s=… に入れる短い文字にする・読む（Mech-Misskey で追加）
// 先頭に版の 1 字、次に条件の 1 字。線 1 本は、太さの 1 字・点の数の 2 字・はじめの点の 4 字と、前の点からの動き（x と y を 1 字ずつ）。
// 動きが 1 字に収まらないときは、印の 1 字のあとに座標そのものを 4 字で書く。使うのは英数字と - _ だけ

import { BOARD_H, BOARD_W, PEN_WIDTHS, SKETCH_MAX_POINTS, SKETCH_MAX_STROKES, validStrokes } from '@/utility/sketch.js';
import type { Pt, Stroke } from '@/utility/sketch.js';
import { SKETCH_RES } from '@/utility/cfd-sketch-plan.js';
import type { SketchRe } from '@/utility/cfd-sketch-plan.js';

const VERSION = '1';
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const WIDTHS: readonly Stroke['width'][] = [0, ...PEN_WIDTHS];
/** 1 字で書ける動きの大きさ（−31〜31 を 0〜62 に） */
const STEP = 31;
/** 座標そのものが続く印 */
const ABSOLUTE = 63;

export const SKETCH_LINK_MAX = 1000;
const PATTERN = new RegExp(`^${VERSION}[A-Za-z0-9_-]{8,${SKETCH_LINK_MAX - 1}}$`);

export type SketchSetup = { strokes: Stroke[]; re: SketchRe };

const two = (n: number): string => DIGITS[n >> 6] + DIGITS[n & 63];

/** 長さが上限を超えたら null */
export function encodeSketch({ strokes, re }: SketchSetup): string | null {
	if (!validStrokes(strokes)) return null;
	let out = VERSION + DIGITS[SKETCH_RES.indexOf(re)];
	for (const { width, points } of strokes) {
		out += DIGITS[WIDTHS.indexOf(width)] + two(points.length);
		let prev: Pt | null = null;
		for (const [x, y] of points) {
			const dx = prev == null ? Infinity : x - prev[0];
			const dy = prev == null ? Infinity : y - prev[1];
			if (Math.abs(dx) <= STEP && Math.abs(dy) <= STEP) out += DIGITS[dx + STEP] + DIGITS[dy + STEP];
			else out += (prev == null ? '' : DIGITS[ABSOLUTE]) + two(x) + two(y);
			prev = [x, y];
		}
	}
	return out.length <= SKETCH_LINK_MAX ? out : null;
}

/** 読めない文字・知らない版・範囲の外の値があれば null */
export function decodeSketch(src: unknown): SketchSetup | null {
	if (typeof src !== 'string' || !PATTERN.test(src)) return null;
	let at = 1;
	const next = (): number => at < src.length ? DIGITS.indexOf(src[at++]) : NaN;
	const re = SKETCH_RES[next()] as SketchRe | undefined;
	if (re == null) return null;
	const strokes: Stroke[] = [];
	let total = 0;
	while (at < src.length) {
		const width = WIDTHS[next()] as Stroke['width'] | undefined;
		const count = next() * 64 + next();
		total += count;
		if (width == null || !(count > 0) || total > SKETCH_MAX_POINTS || strokes.length >= SKETCH_MAX_STROKES) return null;
		const points: Pt[] = [];
		for (let i = 0; i < count; i++) {
			const prev = points[i - 1] as Pt | undefined;
			const a = prev == null ? ABSOLUTE : next();
			const p: Pt = prev == null || a === ABSOLUTE
				? [next() * 64 + next(), next() * 64 + next()]
				: [prev[0] + a - STEP, prev[1] + next() - STEP];
			if (!(p[0] >= 0 && p[0] <= BOARD_W && p[1] >= 0 && p[1] <= BOARD_H)) return null;
			points.push(p);
		}
		strokes.push({ width, points });
	}
	return validStrokes(strokes) ? { strokes, re } : null;
}
