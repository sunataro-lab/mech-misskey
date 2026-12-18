/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 画面の改善 B（mech.11）の判定の試験: ハッシュタグの候補、キャプションの無い画像、確認を 1 回だけにする覚え、今日のサンプル

import { describe, expect, test } from 'vitest';
import { AskedOnce, HASHTAG_SUGGESTION_MAX, MECH_FIELD_HASHTAGS, missingCaptions, withFieldHashtags } from '@/utility/mech-community.js';
import { MFM_CATALOG, todaysSample } from '@/utility/mech-mfm-catalog.js';

describe('分野のハッシュタグの候補', () => {
	test('12 個で、# は付けない', () => {
		expect(MECH_FIELD_HASHTAGS.length).toBe(12);
		for (const t of MECH_FIELD_HASHTAGS) expect(t.startsWith('#')).toBe(false);
		expect(new Set(MECH_FIELD_HASHTAGS).size).toBe(12);
	});

	test('最近使ったものが先で、順は変えない。重なり（# の有無・大文字小文字）は 1 つにする', () => {
		const out = withFieldHashtags(['misskey', '#制御', 'cae', '自作']);
		expect(out.slice(0, 4)).toEqual(['misskey', '制御', 'cae', '自作']);
		expect(out.filter(t => t.toLowerCase() === 'cae').length).toBe(1);
		expect(out.filter(t => t === '制御').length).toBe(1);
		expect(out.length).toBe(4 + 12 - 2);
	});

	test('壊れた localStorage の中身でも落ちない', () => {
		expect(withFieldHashtags(null)).toEqual([...MECH_FIELD_HASHTAGS]);
		expect(withFieldHashtags({ a: 1 })).toEqual([...MECH_FIELD_HASHTAGS]);
		expect(withFieldHashtags([1, null, '', '  ', '#', 'ok'])).toEqual(['ok', ...MECH_FIELD_HASHTAGS]);
	});

	test('数に上限がある', () => {
		const many = Array.from({ length: 200 }, (_, i) => `t${i}`);
		const out = withFieldHashtags(many);
		expect(out.length).toBe(HASHTAG_SUGGESTION_MAX);
		expect(out[0]).toBe('t0');
	});
});

describe('キャプションの無い画像', () => {
	const img = (id: string, comment: string | null) => ({ id, type: 'image/png', comment });

	test('画像だけを数え、空白だけのキャプションは無いのと同じ', () => {
		const files = [img('a', null), img('b', '  '), img('c', '歯車'), { id: 'd', type: 'video/mp4', comment: null }, { id: 'e', type: 'application/pdf', comment: null }];
		const items = [
			{ id: 'x', file: { type: 'image/jpeg' }, caption: null },
			{ id: 'y', file: { type: 'image/webp' }, caption: 'グラフ' },
			{ id: 'z', file: { type: 'audio/mpeg' } },
			{ id: 'w', file: { type: 'image/gif' } },
		];
		const m = missingCaptions(files, items);
		expect(m.map(x => x.id)).toEqual(['f:a', 'f:b', 'i:x', 'i:w']);
	});

	test('無ければ空', () => {
		expect(missingCaptions([], [])).toEqual([]);
		expect(missingCaptions([img('a', 'ok')], [])).toEqual([]);
	});

	test('確認は同じファイルについて 1 回だけ。新しい画像が増えたらもう一度聞く', () => {
		const asked = new AskedOnce();
		const first = missingCaptions([img('a', null)], []);
		expect(asked.shouldAsk(first)).toBe(true);
		asked.remember(first);
		expect(asked.shouldAsk(first)).toBe(false);
		const second = missingCaptions([img('a', null), img('b', null)], []);
		expect(asked.shouldAsk(second)).toBe(true);
	});

	test('覚えの数に上限がある', () => {
		const asked = new AskedOnce(3);
		for (let i = 0; i < 10; i++) asked.remember(missingCaptions([img(`f${i}`, null)], []));
		expect(asked.shouldAsk(missingCaptions([img('f9', null)], []))).toBe(false);
		expect(asked.shouldAsk(missingCaptions([img('f0', null)], []))).toBe(true);
	});
});

describe('今日のサンプル', () => {
	test('同じ日は同じもの、次の日は別のもの', () => {
		const a = todaysSample(new Date(2026, 11, 17, 0, 0, 1));
		const b = todaysSample(new Date(2026, 11, 17, 23, 59, 59));
		const c = todaysSample(new Date(2026, 11, 18, 9, 0, 0));
		expect(a).not.toBeNull();
		expect(a).toBe(b);
		expect(c).not.toBe(a);
	});

	test('一覧の数の日数で、全部を 1 回ずつ通る', () => {
		const n = MFM_CATALOG.length;
		const seen = new Set<string>();
		for (let d = 0; d < n; d++) seen.add(todaysSample(new Date(2027, 0, 1 + d))!.name);
		expect(seen.size).toBe(n);
	});

	test('続く日に同じ分野が並ぶのは少ない', () => {
		let same = 0;
		const days = 365;
		for (let d = 0; d < days; d++) {
			if (todaysSample(new Date(2027, 0, 1 + d))!.field === todaysSample(new Date(2027, 0, 2 + d))!.field) same++;
		}
		expect(same).toBeLessThan(days * 0.2);
	});

	test('数が 37 の倍数でも、続く日に同じ分野が並ぶのは少ない', () => {
		// 前半と後半で 2 分野に分けた 74 個。1 ずつ進めると、ほとんど毎日同じ分野が続く
		const list = Array.from({ length: 74 }, (_, i) => ({ name: `m${i}`, field: (i < 37 ? 'common' : 'structure') as 'common' | 'structure', example: `$[m${i} a]` }));
		let same = 0;
		for (let d = 0; d < 74; d++) {
			if (todaysSample(new Date(2027, 0, 1 + d), list)!.field === todaysSample(new Date(2027, 0, 2 + d), list)!.field) same++;
		}
		expect(same).toBeLessThan(74 * 0.6);
	});

	test('空の一覧・不正な日付は null。数が 37 の倍数でも全部を通る', () => {
		expect(todaysSample(new Date(), [])).toBeNull();
		expect(todaysSample(new Date(Number.NaN))).toBeNull();
		const list = Array.from({ length: 74 }, (_, i) => ({ name: `m${i}`, field: 'common' as const, example: `$[m${i} a]` }));
		const seen = new Set<string>();
		for (let d = 0; d < 74; d++) seen.add(todaysSample(new Date(2027, 0, 1 + d), list)!.name);
		expect(seen.size).toBe(74);
	});

	test('チュートリアルの 6 枚目で使うはりの見本が一覧にある', () => {
		expect(MFM_CATALOG.find(e => e.name === 'beam')?.example.startsWith('$[beam ')).toBe(true);
	});

	test('見本は $[名前 …] の形', () => {
		const s = todaysSample(new Date(2026, 11, 17))!;
		expect(s.example.startsWith(`$[${s.name} `)).toBe(true);
	});
});
