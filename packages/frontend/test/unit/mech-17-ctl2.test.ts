/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[matrix]・$[place]・$[pendulum] の計算の試験

import { describe, expect, test } from 'vitest';
import type { PendulumGains } from '@/utility/pendulum.js';
import { eigen, parseMatrix, runMatrix, texDet } from '@/utility/mech-matrix.js';
import { exactRank, parsePlace, solvePlace } from '@/utility/place.js';
import { FALLEN_ANGLE, initialState, stepPendulum } from '@/utility/pendulum.js';

/** 決まった並びの乱数（0 以上 1 未満。mulberry32） */
function mulberry32(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s + 0x6D2B79F5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

describe('matrix: 重なった固有値', () => {
	test('−1 が 4 重の整数の行列で、固有値の反復が収まる', () => {
		const r = runMatrix(parseMatrix('-13,-40,32,3;-24,-121,97,6;-32,-156,125,8;-24,-88,71,5 op=eig'));
		// 4 重根の計算値は ε^(1/4) ≈ 1e-4 ほど散らばるが、平均は元の値に戻る
		for (const v of r.eig!.values) expect(Math.hypot(v.re + 1, v.im)).toBeLessThan(2e-3);
		expect(r.eig!.values.reduce((s, v) => s + v.re, 0) / 4).toBeCloseTo(-1, 8);
	});

	test.each([4, 5, 6])('−1 が %i 重の整数の行列 500 個が全部収まる', (n) => {
		const rnd = mulberry32(n);
		for (let k = 0; k < 500; k++) {
			// ジョルダン細胞に、整数の相似変換を重ねる
			const a = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? -1 : j === i + 1 ? 1 + Math.floor(rnd() * 4) : 0)));
			for (let q = 0; q < 10; q++) {
				const i = Math.floor(rnd() * n);
				const j = Math.floor(rnd() * n);
				if (i === j) continue;
				const f = Math.round((rnd() * 2 - 1) * 4);
				for (let c = 0; c < n; c++) a[i][c] += f * a[j][c];
				for (let c = 0; c < n; c++) a[c][j] -= f * a[c][i];
			}
			expect(eigen(a).values.length).toBe(n);
		}
	});
});

describe('matrix: 数の範囲に収まらない行列式', () => {
	const det = (src: string) => texDet(runMatrix(parseMatrix(src)));

	test.each([
		['1e200,0;0,1e200 op=det', '1\\times10^{400}'],
		['1e-200,0;0,1e-200 op=det', '1\\times10^{-400}'],
		['-2e200,0;0,3e200', '-6\\times10^{400}'],
		// 行の入れ替えの符号
		['0,1e200;1e200,0', '-1\\times10^{400}'],
		// 丸めで 10 になったら指数に繰り上げる
		['1e200,0;0,9.99999e200', '1\\times10^{401}'],
		// 消去の途中の 2e308 があふれても出る
		['1e308,1e308;-1e308,1e308', '2\\times10^{616}'],
	])('%s → %s', (src, want) => {
		expect(det(src)).toBe(want);
	});

	test('ふつうの大きさ・特異な行列は今までどおり', () => {
		const r = runMatrix(parseMatrix('2,1;1,3 op=det'));
		expect(r.det).toBe(5);
		expect(r.detScaled).toBeNull();
		expect(det('1,2;2,4')).toBe('0');
		expect(det('0,0;0,0')).toBe('0');
	});
});

describe('place: 可制御性行列の階数', () => {
	const solve = (src: string) => solvePlace(parsePlace(src));

	test('A = −11.2,−22;7.2,14.2、B = −8.4;4.2 は AB = −0.2·B なので階数 1', () => {
		// −11.2·(−8.4) − 22·4.2 = 1.68 = −0.2·(−8.4)、7.2·(−8.4) + 14.2·4.2 = −0.84 = −0.2·4.2
		const r = solve('A=-11.2,-22;7.2,14.2 B=-8.4;4.2 poles=-1,-2');
		expect(r.kind).toBe('uncontrollable');
		if (r.kind === 'uncontrollable') expect(r.rank).toBe(1);
	});

	test('小数 1 桁の不可制御な系で、階数を多く数えない', () => {
		const rnd = mulberry32(21);
		for (let t = 0; t < 1500; t++) {
			// 上三角のブロックの、下の側に入力が届かない形（可制御な部分は k 次元以下）を、整数の相似変換で混ぜる
			const n = 2 + Math.floor(rnd() * 5);
			const k = 1 + Math.floor(rnd() * (n - 1));
			const value = () => Math.round((rnd() * 2 - 1) * 100);
			const a = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i >= k && j < k ? 0 : value())));
			const b = Array.from({ length: n }, (_, i) => (i < k ? value() : 0));
			for (let q = 0; q < 3; q++) {
				const i = Math.floor(rnd() * n);
				const j = Math.floor(rnd() * n);
				if (i === j) continue;
				for (let c = 0; c < n; c++) a[i][c] += a[j][c];
				for (let c = 0; c < n; c++) a[c][j] -= a[c][i];
				b[i] += b[j];
			}
			const r = solvePlace({
				n, a: a.map(row => row.map(v => v / 10)), b: b.map(v => v / 10), c: b.map((_, i) => (i === 0 ? 1 : 0)),
				target: b.map((_, i) => [-1 - i, 0]), from: 'poles', zeta: null, wn: null, x0: null, t: null,
			});
			expect(r.kind).toBe('uncontrollable');
			if (r.kind === 'uncontrollable') expect(r.rank).toBeLessThanOrEqual(k);
		}
	});

	test('桁の幅が広すぎるときは厳密に数えず、特異値で数える', () => {
		expect(exactRank([[0, 1], [1e-300, 0]], [0, 1])).toBeNull();
		expect(exactRank([[0, 0], [0, 0]], [0, 0])).toBe(0);
		expect(exactRank([[1, 0], [0, 2]], [1, 1e-20])).toBe(2);
		const r = solve('A=0,1;1e-300,0 B=0;1 poles=-1,-2');
		if (r.kind !== 'ok') throw new Error(r.kind);
		expect(r.k[0]).toBeCloseTo(2, 12);
		expect(r.k[1]).toBeCloseTo(3, 12);
	});

	test('厳密には可制御でも、K を解けないほど条件が悪ければ singular', () => {
		for (const d of ['1.00000000000001', '1.0000000000000002']) {
			const r = solve(`A=1,0;0,${d} B=1;1 poles=-1,-2`);
			expect(r.kind).toBe('failed');
			if (r.kind === 'failed') {
				expect(r.reason).toBe('singular');
				expect(r.open.length).toBe(2);
			}
		}
	});
});

describe('倒立振子: 実際には無い発散を出さない', () => {
	function run(gains: PendulumGains, fmax: number, seconds: number): { fellAt: number | null; late: number } {
		let s = initialState(6);
		let late = 0;
		while (s.t < seconds) {
			s = stepPendulum(s, gains, fmax, 1 / 240).state;
			if (Math.abs(s.theta) >= FALLEN_ANGLE) return { fellAt: s.t, late };
			if (s.t > seconds - 5) late = Math.max(late, Math.abs(s.theta) * 180 / Math.PI);
		}
		return { fellAt: null, late };
	}

	test('Kp だけなら、減衰も発散もせず、初めの 6° のまま振れ続ける', () => {
		const r = run({ kp: 100, ki: 0, kd: 0 }, 1000, 60);
		expect(r.fellAt).toBeNull();
		expect(Math.abs(r.late - 6)).toBeLessThan(0.05);
	});

	test('Kp = 1000・Kd = 1 は収まる', () => {
		const r = run({ kp: 1000, ki: 0, kd: 1 }, 1000, 20);
		expect(r.fellAt).toBeNull();
		expect(r.late).toBeLessThan(1e-3);
	});
});
