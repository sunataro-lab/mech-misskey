/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケットの設計を、リンク /mech-rocket?r=… に入れる短い文字にする・読む（Mech-Misskey で追加）
// 先頭に版の 1 字、お題の 1 字、先端の形・フィンの枚数・エンジンの 1 字。残りは値を刻みの番号に直して 2 字ずつ（64 進、範囲の下限が 0）。英数字と - _ だけ。

import type { RocketDesign, RocketParams } from '@/utility/model-rocket.js';
import { CD_RANGE, ENGINE_CLASSES, FIN_COUNTS, NOSE_SHAPES, ROCKET_PARAMS, snapValue } from '@/utility/model-rocket.js';
import { ROCKET_MISSIONS } from '@/utility/model-rocket-missions.js';

const VERSION = '1';
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 並びは版の一部。変えるときは VERSION を上げる */
const PARAM_ORDER = ['diameter', 'bodyLength', 'noseLength', 'finRoot', 'finTip', 'finSpan', 'finSweep', 'ballast', 'delay', 'tilt'] as const;
/** 値の 2 字の組は、上の並びと、最後に抗力係数（0 は見積もりを使う、1 から範囲の下限） */
export const ROCKET_LINK_LENGTH = 3 + (PARAM_ORDER.length + 1) * 2;
const PATTERN = new RegExp(`^${VERSION}[A-Za-z0-9_-]{${ROCKET_LINK_LENGTH - 1}}$`);

/** 設計と、お題の番号（ROCKET_MISSIONS の位置。null は自由に飛ばす） */
export type RocketSetup = { design: RocketDesign; mission: number | null };

const pair = (n: number) => DIGITS[n >> 6] + DIGITS[n & 63];

export function encodeRocket({ design: d, mission }: RocketSetup): string {
	const kind = (NOSE_SHAPES.indexOf(d.nose) * FIN_COUNTS.length + FIN_COUNTS.indexOf(d.finCount)) * ENGINE_CLASSES.length + ENGINE_CLASSES.indexOf(d.engine);
	const body = PARAM_ORDER.map(k => {
		const r = ROCKET_PARAMS[k];
		return pair(Math.round((snapValue(d[k], r) - r.min) / r.step));
	});
	const cd = d.cd == null ? 0 : Math.round((snapValue(d.cd, CD_RANGE) - CD_RANGE.min) / CD_RANGE.step) + 1;
	return VERSION + DIGITS[mission == null ? 0 : mission + 1] + DIGITS[kind] + body.join('') + pair(cd);
}

/** 読めない文字・知らない版・範囲の外の値があれば null */
export function decodeRocket(src: unknown): RocketSetup | null {
	if (typeof src !== 'string' || !PATTERN.test(src)) return null;
	const mission = DIGITS.indexOf(src[1]);
	const kind = DIGITS.indexOf(src[2]);
	if (mission > ROCKET_MISSIONS.length || kind >= NOSE_SHAPES.length * FIN_COUNTS.length * ENGINE_CLASSES.length) return null;
	const number = (i: number) => DIGITS.indexOf(src[3 + i * 2]) * 64 + DIGITS.indexOf(src[4 + i * 2]);
	const params = {} as RocketParams;
	for (const [i, k] of PARAM_ORDER.entries()) {
		const r = ROCKET_PARAMS[k];
		const n = number(i);
		if (n > Math.round((r.max - r.min) / r.step)) return null;
		params[k] = snapValue(r.min + n * r.step, r);
	}
	const cd = number(PARAM_ORDER.length);
	if (cd > Math.round((CD_RANGE.max - CD_RANGE.min) / CD_RANGE.step) + 1) return null;
	const shape = Math.floor(kind / ENGINE_CLASSES.length);
	return {
		design: {
			...params,
			nose: NOSE_SHAPES[Math.floor(shape / FIN_COUNTS.length)],
			finCount: FIN_COUNTS[shape % FIN_COUNTS.length],
			engine: ENGINE_CLASSES[kind % ENGINE_CLASSES.length],
			cd: cd === 0 ? null : snapValue(CD_RANGE.min + (cd - 1) * CD_RANGE.step, CD_RANGE),
		},
		mission: mission === 0 ? null : mission - 1,
	};
}
