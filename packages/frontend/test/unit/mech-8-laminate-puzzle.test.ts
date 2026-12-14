/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の積層の設計パズル（mech.8）の判定の試験。目安の層の数が総当たりの最小と一致するかを確かめる

import { describe, expect, test } from 'vitest';
import {
	LAMINATE_PLY_ANGLES, LAMINATE_PUZZLES, LAMINATE_PUZZLE_INPUT, LAMINATE_PUZZLE_F12, bestOfSize, fullStack, inputLimit, judgeLaminate, puzzleIndexOf, puzzleStar,
} from '@/utility/laminate-puzzles.js';
import { LAMINA_PRESETS, abd, firstPlyFailure } from '@/utility/composite.js';

describe('問題の並び', () => {
	test('10 問で、鍵が重ならない', () => {
		expect(LAMINATE_PUZZLES.length).toBe(10);
		expect(new Set(LAMINATE_PUZZLES.map(p => p.key)).size).toBe(10);
	});

	test('対称を求める問題の目安は偶数で、入力の上限の中', () => {
		for (const p of LAMINATE_PUZZLES) {
			if (p.symmetric) expect(p.par % 2).toBe(0);
			const n = p.symmetric ? p.par / 2 : p.par;
			expect(n).toBeLessThanOrEqual(inputLimit(p));
		}
	});

	test('鍵から番号（知らない鍵と無しは最初の問題）', () => {
		expect(puzzleIndexOf('bend')).toBe(LAMINATE_PUZZLES.findIndex(p => p.key === 'bend'));
		expect(puzzleIndexOf(undefined)).toBe(0);
		expect(puzzleIndexOf('nope')).toBe(0);
	});
});

describe('目安の層の数（総当たり）', () => {
	for (const p of LAMINATE_PUZZLES) {
		test(`${p.key}: 目安の数で解けて、倍率 1.02 以上。それより少ない数ではどれも 0.98 未満`, () => {
			const n = p.symmetric ? p.par / 2 : p.par;
			const best = bestOfSize(p, n);
			expect(best).not.toBeNull();
			expect(best!.factor).toBeGreaterThanOrEqual(1.02);
			const v = judgeLaminate(p, best!.plies);
			expect(v.solved).toBe(true);
			expect(v.plies).toBe(p.par);
			expect(puzzleStar(p, v)).toBe(true);
			for (let k = 1; k < n; k++) {
				const b = bestOfSize(p, k);
				expect(b == null ? 0 : b.factor).toBeLessThan(0.98);
			}
		});
	}
});

describe('判定', () => {
	const pull = LAMINATE_PUZZLES[puzzleIndexOf('pull')];
	const shear = LAMINATE_PUZZLES[puzzleIndexOf('shear')];

	test('空と、上限を超える入力と、知らない向き', () => {
		expect(judgeLaminate(pull, []).failure).toBe('empty');
		expect(judgeLaminate(pull, Array(LAMINATE_PUZZLE_INPUT.maxPlies + 1).fill(0)).failure).toBe('input');
		expect(judgeLaminate(shear, Array(LAMINATE_PUZZLE_INPUT.maxHalf + 1).fill(0)).failure).toBe('input');
		expect(judgeLaminate(pull, [30]).failure).toBe('input');
		expect(judgeLaminate(pull, [Number.NaN]).failure).toBe('input');
	});

	test('倍率は composite.ts の最初の層の破壊（Tsai-Wu）と同じ', () => {
		for (const p of LAMINATE_PUZZLES) {
			const plies = [0, 45, -45, 90];
			const v = judgeLaminate(p, plies);
			const lam = { angles: fullStack(p, plies), lamina: LAMINA_PRESETS[p.mat] };
			const fp = firstPlyFailure(lam, abd(lam)!, { N: p.N, M: p.M, dT: 0 }, 'tsaiwu', LAMINATE_PUZZLE_F12);
			expect(Math.abs(v.factor! - fp!.factor) / fp!.factor).toBeLessThan(1e-12);
			expect(v.weakest).toBe(fp!.ply);
		}
	});

	test('一方向の引張りは手計算（0° を n 枚で Xt·t·n / Nx。Tsai-Wu でも σ2 = 0 なら一致）', () => {
		const l = LAMINA_PRESETS.cfrp;
		for (const n of [1, 2, 3, 5]) {
			const v = judgeLaminate(pull, Array(n).fill(0));
			expect(Math.abs(v.factor! - l.Xt * l.t * n / pull.N[0]) / v.factor!).toBeLessThan(1e-9);
		}
	});

	test('つり合いを求める問題で、+45 と −45 の数が違うと解けない', () => {
		const v = judgeLaminate(shear, [45, 45]);
		expect(v.failure).toBe('unbalanced');
		expect(v.solved).toBe(false);
		expect(judgeLaminate(shear, [45, -45]).failure).toBe(null);
	});

	test('対称の問題は鏡に写した全体で数える', () => {
		const v = judgeLaminate(shear, [45, -45]);
		expect(v.angles).toEqual([45, -45, -45, 45]);
		expect(v.plies).toBe(4);
		expect(v.label).toBe('(45/-45)s');
	});

	test('★ は解けて目安以下のときだけ', () => {
		expect(puzzleStar(pull, judgeLaminate(pull, [0, 0, 0]))).toBe(true);
		const four = judgeLaminate(pull, [0, 0, 0, 0]);
		expect(four.solved).toBe(true);
		expect(puzzleStar(pull, four)).toBe(false);
		expect(puzzleStar(pull, judgeLaminate(pull, [0, 0]))).toBe(false);
	});

	test('非対称の積層は、同じ層でも並べ方で倍率が変わる（曲がりとの連成）', () => {
		const cross = LAMINATE_PUZZLES[puzzleIndexOf('cross')];
		const mid = judgeLaminate(cross, [0, 0, 90, 0, 0]);
		const side = judgeLaminate(cross, [0, 0, 0, 0, 90]);
		expect(mid.solved).toBe(true);
		expect(side.factor!).toBeLessThan(mid.factor!);
	});

	test('層ごとの倍率の最小が全体の倍率', () => {
		const wing = LAMINATE_PUZZLES[puzzleIndexOf('wing')];
		const v = judgeLaminate(wing, [0, 0, 45, -45]);
		expect(v.plyFactors.length).toBe(8);
		expect(Math.min(...v.plyFactors)).toBe(v.factor);
		expect(v.plyFactors[v.weakest!]).toBe(v.factor);
	});

	test('積める向きは 4 つ', () => {
		expect([...LAMINATE_PLY_ANGLES]).toEqual([0, 45, -45, 90]);
	});
});
