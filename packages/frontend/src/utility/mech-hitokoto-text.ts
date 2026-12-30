/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ひとことの文の整え方と数え方（Mech-Misskey で追加）。packages/backend/src/misc/mech-hitokoto.ts とそろえる

import * as mfm from 'mfm-js';

/** 文の長さ（コードポイントの数） */
export const HITOKOTO_MAX_LENGTH = 60;

// 改行・タブ・行と段落の区切り
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;
// 制御文字、対になっていないサロゲート、文字の向きを変える記号、行間注釈の記号、タグ文字
const REMOVED = /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;
// 幅の無い文字と空白。点の無い点字 (U+2800) も空白に見える
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** 1 行に整える。サーバーでも同じように整える */
export function normalizeHitokotoText(text: string): string {
	return text.replace(BREAKS, ' ').replace(REMOVED, '').trim();
}

/** 残りの字数。超えていれば負 */
export function remainingHitokotoLength(text: string): number {
	return HITOKOTO_MAX_LENGTH - [...normalizeHitokotoText(text)].length;
}

/** 画面に出したときに、見える文字が 1 つも無いか */
export function isEmptyHitokotoText(text: string): boolean {
	return mfm.extract(mfm.parseSimple(text), node => node.type !== 'plain')
		.every(node => node.type === 'text' && node.props.text.replace(INVISIBLE, '') === '');
}
