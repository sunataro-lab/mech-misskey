/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で追加: ひとことの文と見える範囲
// 文の整え方と数え方は、packages/frontend/src/utility/mech-hitokoto-text.ts とそろえる

import * as mfm from 'mfm-js';

/** 文の長さ (コードポイントの数) */
export const HITOKOTO_MAX_LENGTH = 60;
/** 書いてから消えるまでの時間 */
export const HITOKOTO_LIFETIME_MS = 1000 * 60 * 60 * 24;

export const hitokotoVisibilities = ['followers', 'everyone'] as const;
export type HitokotoVisibility = typeof hitokotoVisibilities[number];

export type Hitokoto = {
	text: string;
	visibility: HitokotoVisibility;
	/** 書いた時刻 (ミリ秒)。書き直すと、必ず前より大きくなる */
	writtenAt: number;
};

// 改行・タブ・行と段落の区切り
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;
// 制御文字、対になっていないサロゲート、文字の向きを変える記号、行間注釈の記号、タグ文字
const REMOVED = /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;
// 幅の無い文字と空白。点の無い点字 (U+2800) も空白に見える
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu;
// 幅の無い文字。空白に見えるハングルの埋め草 (U+115F・U+3164・U+FFA0) は含めない
const ZERO_WIDTH = /(?![\u115f\u3164\uffa0])\p{Default_Ignorable_Code_Point}/gu;

/** 1 行に整える。改行は空白に置き換え、制御文字と文字の向きを変える記号を除く */
export function normalizeHitokotoText(text: string): string {
	return text.replace(BREAKS, ' ').replace(REMOVED, '').trim();
}

/** 幅の無い文字だけを除いた文。空白は残す。禁止ワードの判定に使う */
export function stripZeroWidth(text: string): string {
	return text.replace(ZERO_WIDTH, '');
}

/** 画面に出したときに、見える文字が 1 つも無いか */
export function isEmptyHitokotoText(text: string): boolean {
	return mfm.extract(mfm.parseSimple(text), node => node.type !== 'plain')
		.every(node => node.type === 'text' && node.props.text.replace(INVISIBLE, '') === '');
}

/** 整えた文を調べる。書けるなら null */
export function checkHitokotoText(text: string): 'empty' | 'tooLong' | null {
	if (isEmptyHitokotoText(text)) return 'empty';
	if ([...text].length > HITOKOTO_MAX_LENGTH) return 'tooLong';
	return null;
}

/** 24 時間のうちか */
export function isHitokotoAlive(hitokoto: Pick<Hitokoto, 'writtenAt'>, now: number): boolean {
	return now < hitokoto.writtenAt + HITOKOTO_LIFETIME_MS;
}

/** API で返す形。時刻は ISO 8601 */
export function packHitokoto({ text, visibility, writtenAt }: Hitokoto): { text: string; visibility: HitokotoVisibility; writtenAt: string; expiresAt: string } {
	return {
		text,
		visibility,
		writtenAt: new Date(writtenAt).toISOString(),
		expiresAt: new Date(writtenAt + HITOKOTO_LIFETIME_MS).toISOString(),
	};
}

/** 本人か、範囲が全員か、フォローしているか */
export function isInHitokotoRange(hitokoto: Pick<Hitokoto, 'visibility'>, relation: { isMe: boolean; isFollowing: boolean }): boolean {
	return relation.isMe || hitokoto.visibility === 'everyone' || relation.isFollowing;
}

/** 自分 → フォロー中の新しい順 → ほかの人の新しい順 */
export function sortHitokotos<T extends Pick<Hitokoto, 'writtenAt'> & { userId: string }>(items: T[], meId: string, following: ReadonlySet<string>): T[] {
	const rank = (item: T) => item.userId === meId ? 0 : following.has(item.userId) ? 1 : 2;
	return items.toSorted((a, b) => rank(a) - rank(b) || b.writtenAt - a.writtenAt || (a.userId < b.userId ? 1 : -1));
}
