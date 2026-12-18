/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[matrix …]（小さい行列の計算）の試験

import { describe, expect, test } from 'vitest';
import { MFM_TAGS } from '@@/js/const.js';
import { MECH_MFM_LIMITS } from '@@/js/mfm-extra.js';
import { MFM_CATALOG, builderForm, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { runCalc } from '@/utility/mech-calc.js';
import { eigen, luDecompose, MATRIX_MAX_LENGTH, MatrixError, parseMatrix, runMatrix, singularValues, texMatrix, texNumber } from '@/utility/mech-matrix.js';

function run(src: string) {
	return runMatrix(parseMatrix(src));
}

function errCode(src: string): string {
	try {
		run(src);
	} catch (err) {
		if (err instanceof MatrixError) return err.code;
		throw err;
	}
	return 'ok';
}

function mul(a: number[][], b: number[][]): number[][] {
	return a.map(r => b[0].map((_, j) => r.reduce((s, v, k) => s + v * b[k][j], 0)));
}

function closeMatrix(a: number[][], b: number[][], tol = 1e-10) {
	for (let i = 0; i < a.length; i++) {
		for (let j = 0; j < a[0].length; j++) expect(Math.abs(a[i][j] - b[i][j])).toBeLessThan(tol);
	}
}

const identity = (n: number) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));

// 対称でない 6×6
const A6 = [
	[1, 2, 0, 3, 1, 4],
	[2, -1, 5, 0, 2, 1],
	[0, 3, 2, -2, 1, 0],
	[4, 1, 0, 1, -3, 2],
	[1, 0, 2, 3, 1, -1],
	[-2, 1, 1, 0, 4, 2],
];

describe('読み取り', () => {
	test('行は ;、列は ,。成分は式で書ける', () => {
		const p = parseMatrix('sqrt(2), max(1,2); pi, 1/3');
		expect(p.a[0][0]).toBeCloseTo(Math.SQRT2, 12);
		expect(p.a[0][1]).toBe(2);
		expect(p.a[1][0]).toBeCloseTo(Math.PI, 12);
		expect(p.op).toBe('summary');
	});
	test('b= を書くと連立方程式', () => {
		expect(parseMatrix('2,1;1,3 b=3,5').op).toBe('solve');
	});
	test('読めないもの', () => {
		expect(errCode('1,2;3')).toBe('ragged');
		expect(errCode('1,2;3,4 op=foo')).toBe('unknownOp');
		expect(errCode('1,2;3,abc')).toBe('cell');
		expect(errCode('1,2;3,1/0')).toBe('cell');
		expect(errCode(Array(7).fill('1').join(';'))).toBe('tooLarge');
		expect(errCode(Array(7).fill('1').join(','))).toBe('tooLarge');
		expect(errCode('1,2;3,4 op=solve')).toBe('noB');
		expect(errCode('1,2;3,4 b=1,2,3')).toBe('bSize');
		expect(errCode('1,2;3,4 b=1,2 op=eig')).toBe('syntax');
		expect(errCode('1,2;3,4 x=1')).toBe('syntax');
		expect(errCode('1,2,3;4,5,6 op=det')).toBe('notSquare');
		expect(errCode('1,'.repeat(MATRIX_MAX_LENGTH) + '1')).toBe('tooLong');
		expect(errCode('1+'.repeat(30) + '1,0;0,1')).toBe('cell');
	});
});

describe('計算', () => {
	test('行列式・トレース・階数', () => {
		const r = run('1,2,3;4,5,6;7,8,10');
		expect(r.det).toBeCloseTo(-3, 10);
		expect(r.trace).toBe(16);
		expect(r.rank).toBe(3);
	});
	test('特異な行列は階数が落ち、行列式は 0、逆行列は出さない', () => {
		const r = run('1,2,3;4,5,6;7,8,9');
		expect(r.rank).toBe(2);
		expect(r.det).toBe(0);
		expect(r.singular).toBe(true);
		expect(r.cond).toBe(Infinity);
		expect(errCode('1,2,3;4,5,6;7,8,9 op=inv')).toBe('singular');
		expect(errCode('1,2;2,4 b=1,2')).toBe('singular');
	});
	test('長方形の行列の階数', () => {
		expect(run('1,2,3;2,4,6').rank).toBe(1);
		expect(run('1,0;0,1;1,1').rank).toBe(2);
	});
	test('悪条件の注記', () => {
		const r = run('1,1;1,1+1e-12');
		expect(r.singular).toBe(false);
		expect(r.illConditioned).toBe(true);
	});
	test('逆行列', () => {
		const r = run('1,2;3,4 op=inv');
		closeMatrix(mul(r.a, r.inv!), identity(2));
		const r6 = runMatrix({ a: A6, op: 'inv', b: null });
		closeMatrix(mul(A6, r6.inv!), identity(6), 1e-9);
	});
	test('連立方程式', () => {
		const r = run('2,1;1,3 b=3,5');
		expect(r.x![0]).toBeCloseTo(0.8, 12);
		expect(r.x![1]).toBeCloseTo(1.4, 12);
	});
	test('LU 分解（PA = LU）', () => {
		const lu = luDecompose(A6);
		const pa = lu.perm.map(i => A6[i]);
		closeMatrix(mul(lu.l, lu.u), pa, 1e-12);
	});
	test('特異値', () => {
		const sv = singularValues([[3, 0], [0, -4]]);
		expect(sv[0]).toBeCloseTo(4, 12);
		expect(sv[1]).toBeCloseTo(3, 12);
	});
	test('大きな値・小さな値でも特異値があふれない', () => {
		const big = singularValues([[1e200, 1e200], [1e200, -1e200]]);
		expect(big[0] / (Math.SQRT2 * 1e200)).toBeCloseTo(1, 12);
		expect(big[1] / (Math.SQRT2 * 1e200)).toBeCloseTo(1, 12);
		const small = singularValues([[3e-200, 0], [0, -4e-200]]);
		expect(small[0] / 4e-200).toBeCloseTo(1, 12);
		expect(small[1] / 3e-200).toBeCloseTo(1, 12);
		expect(singularValues([[0, 0], [0, 0]])).toEqual([0, 0]);
	});
});

describe('固有値', () => {
	test('対称な行列は固有ベクトルまで', () => {
		const e = eigen([[4, 1], [1, 3]]);
		expect(e.symmetric).toBe(true);
		expect(e.values[0].re).toBeCloseTo((7 - Math.sqrt(5)) / 2, 12);
		expect(e.values[1].re).toBeCloseTo((7 + Math.sqrt(5)) / 2, 12);
		e.vectors!.forEach((v, k) => {
			const av = [4 * v[0] + v[1], v[0] + 3 * v[1]];
			expect(av[0]).toBeCloseTo(e.values[k].re * v[0], 12);
			expect(av[1]).toBeCloseTo(e.values[k].re * v[1], 12);
			expect(Math.hypot(...v)).toBeCloseTo(1, 12);
		});
	});
	test('回転の行列は ±i', () => {
		const e = eigen([[0, 1], [-1, 0]]);
		expect(e.symmetric).toBe(false);
		expect(e.vectors).toBe(null);
		expect(e.values[0].im).toBeCloseTo(1, 12);
		expect(e.values[1].im).toBeCloseTo(-1, 12);
	});
	test('コンパニオン行列から多項式の根（1〜6）', () => {
		// (x−1)(x−2)…(x−6) = x^6 − 21x^5 + 175x^4 − 735x^3 + 1624x^2 − 1764x + 720
		const c = [-21, 175, -735, 1624, -1764, 720];
		const m = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === 0 ? -c[j] : (i === j + 1 ? 1 : 0))));
		const e = eigen(m);
		e.values.forEach((v, k) => {
			expect(v.re).toBeCloseTo(k + 1, 8);
			expect(Math.abs(v.im)).toBeLessThan(1e-8);
		});
	});
	test('対称でない 6×6: 和はトレース、積は行列式、二乗の和は A² のトレース', () => {
		const e = eigen(A6);
		let sum = 0;
		let sq = 0;
		let pr = { re: 1, im: 0 };
		for (const v of e.values) {
			sum += v.re;
			sq += v.re * v.re - v.im * v.im;
			pr = { re: pr.re * v.re - pr.im * v.im, im: pr.re * v.im + pr.im * v.re };
		}
		const r = runMatrix({ a: A6, op: 'det', b: null });
		const a2 = mul(A6, A6);
		expect(sum).toBeCloseTo(r.trace!, 9);
		expect(sq).toBeCloseTo(a2.reduce((s, row, i) => s + row[i], 0), 8);
		expect(pr.re).toBeCloseTo(r.det!, 7);
		expect(Math.abs(pr.im)).toBeLessThan(1e-7);
		// 複素数は共役の組で出る
		const complex = e.values.filter(v => v.im !== 0);
		expect(complex.length).toBe(2);
		expect(complex[0].im).toBeCloseTo(-complex[1].im, 12);
	});
	test('すでに三角の行列', () => {
		const e = eigen([[1, 5, 2], [0, 3, 7], [0, 0, -2]]);
		expect(e.values.map(v => v.re)).toEqual([-2, 1, 3]);
	});
});

describe('表示', () => {
	test('TeX は計算した数だけから作る', () => {
		const p = parseMatrix('sqrt(2),0;0,1');
		const tex = texMatrix(p.a);
		expect(tex).not.toContain('sqrt');
		expect(tex).toContain('1.414');
	});
	test('指数と丸めの残り', () => {
		expect(texNumber(1.5e-5)).toBe('1.5\\times10^{-5}');
		expect(texNumber(-2.5e7)).toBe('-2.5\\times10^{7}');
		expect(texMatrix([[1, 1e-17], [0, 1]])).toBe('\\begin{bmatrix}1&0\\\\0&1\\end{bmatrix}');
	});
});

describe('登録', () => {
	test('calc と matrix は MFM_TAGS・上限・工房の一覧にあり、サンプルが読める', () => {
		for (const n of ['calc', 'matrix']) {
			expect(MFM_TAGS).toContain(n);
			const e = MFM_CATALOG.find(x => x.name === n)!;
			expect(e.field).toBe('common');
			// 式や行列は組み立て器では扱わない
			expect(builderForm(e)).toBeNull();
		}
		expect(MECH_MFM_LIMITS.calc).toBe(16);
		expect(MECH_MFM_LIMITS.matrix).toBe(8);
		const calc = runCalc(exampleBody(MFM_CATALOG.find(x => x.name === 'calc')!)!);
		expect(calc.lines[calc.lines.length - 1].unit).toBe('J');
		const m = runMatrix(parseMatrix(exampleBody(MFM_CATALOG.find(x => x.name === 'matrix')!)!));
		expect(m.eig!.symmetric).toBe(true);
	});
});
