/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	checkHitokotoText,
	isHitokotoAlive,
	isInHitokotoRange,
	normalizeHitokotoText,
	packHitokoto,
	sortHitokotos,
} from '@/misc/mech-hitokoto.js';

const DAY = 1000 * 60 * 60 * 24;
const T0 = Date.UTC(2026, 11, 30, 3, 0, 0);

describe('ひとことの文', () => {
	test.each([
		['そのまま', '論文を書いています', '論文を書いています'],
		['前後の空白', '  実験中\u3000', '実験中'],
		['改行', '1 行目\r\n\n2 行目\u2028終わり', '1 行目 2 行目 終わり'],
		['タブ', 'a\tb', 'a b'],
		['制御文字', 'a\0b\x1b[31mc\x7f\u009b', 'ab[31mc'],
		['向きを変える記号', '\u202eabc\u202c\u2066d\u2069\u200f\u061c', 'abcd'],
		['対になっていないサロゲート', 'a\ud83db\ude00', 'ab'],
		['つないだ絵文字', '👩‍🔬', '👩‍🔬'],
		['カスタム絵文字', ':gear: 稼働中', ':gear: 稼働中'],
		['タグ文字', 'a\u{e0001}\u{e0041}\u{e007f}b', 'ab'],
		['漢字の異体字', '葛\u{e0100}城', '葛\u{e0100}城'],
	])('%s', (_, input, expected) => {
		expect(normalizeHitokotoText(input)).toBe(expected);
	});

	test('60 字まで。絵文字も 1 字と数える', () => {
		expect(checkHitokotoText('あ'.repeat(60))).toBeNull();
		expect(checkHitokotoText('あ'.repeat(61))).toBe('tooLong');
		expect(checkHitokotoText('😀'.repeat(60))).toBeNull();
		expect(checkHitokotoText('😀'.repeat(61))).toBe('tooLong');
	});

	test.each(['', ' ', '\u3000', '\u200b\u200d', '\ufeff', '\u2060', '\u00ad', '\u3164', '\u115f', '\u2800', '\ufe0f', '\u{e0041}', '\n\n', '<plain> </plain>', '\u200b<plain>\u3000</plain> <plain>\u2800</plain>'])('見えない文字だけなら断る: %j', (text) => {
		expect(checkHitokotoText(normalizeHitokotoText(text))).toBe('empty');
	});

	test('見える文字が 1 つでもあれば書ける', () => {
		for (const text of ['\u200b。\u200b', '<plain>a</plain>', '<plain> </plain>a', '<plain></plain>', '👍', ':gear:']) {
			expect(checkHitokotoText(normalizeHitokotoText(text))).toBeNull();
		}
	});
});

describe('ひとことの範囲と並び', () => {
	test.each([
		// 範囲, 本人, フォロー中, 見える
		['followers', true, false, true],
		['followers', false, true, true],
		['followers', false, false, false],
		['everyone', true, false, true],
		['everyone', false, true, true],
		['everyone', false, false, true],
	] as const)('%s・本人 %s・フォロー中 %s → %s', (visibility, isMe, isFollowing, expected) => {
		expect(isInHitokotoRange({ visibility }, { isMe, isFollowing })).toBe(expected);
	});

	test('24 時間ちょうどで消える', () => {
		expect(isHitokotoAlive({ writtenAt: T0 }, T0)).toBe(true);
		expect(isHitokotoAlive({ writtenAt: T0 }, T0 + DAY - 1)).toBe(true);
		expect(isHitokotoAlive({ writtenAt: T0 }, T0 + DAY)).toBe(false);
		expect(packHitokoto({ text: 'a', visibility: 'everyone', writtenAt: T0 })).toEqual({
			text: 'a',
			visibility: 'everyone',
			writtenAt: '2026-12-30T03:00:00.000Z',
			expiresAt: '2026-12-31T03:00:00.000Z',
		});
	});

	test('自分、フォロー中の新しい順、ほかの人の新しい順', () => {
		const items = [
			{ userId: 'other-old', writtenAt: 1 },
			{ userId: 'me', writtenAt: 2 },
			{ userId: 'follow-old', writtenAt: 3 },
			{ userId: 'other-new', writtenAt: 9 },
			{ userId: 'follow-new', writtenAt: 4 },
		];
		expect(sortHitokotos(items, 'me', new Set(['follow-old', 'follow-new'])).map(x => x.userId))
			.toEqual(['me', 'follow-new', 'follow-old', 'other-new', 'other-old']);
	});
});
