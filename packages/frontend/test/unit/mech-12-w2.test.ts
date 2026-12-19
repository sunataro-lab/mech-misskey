/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey mech.12 の数の扱いの直し（calc の換算後の範囲、matrix の改行、frame3d のほぼ鉛直の部材、
// ode の大きな t、式のかっこの入れ子）の試験

import { describe, expect, test } from 'vitest';
import { CalcError, runCalc } from '@/utility/mech-calc.js';
import { convertUnitSource, parseUnit, UnitError } from '@/utility/unit.js';
import { evaluateMatrix, MatrixError, parseMatrix, readMatrix, runMatrix } from '@/utility/mech-matrix.js';
import { memberAxes, parseFrame3d, solveFrame3d } from '@/utility/frame3d.js';
import { OdeError, parseOde, solveOde } from '@/utility/mech-ode.js';
import { compileExpr, ExprError, parseExpr } from '@/utility/mech-expr.js';

function calcCode(src: string): string {
	try {
		runCalc(src);
	} catch (err) {
		if (err instanceof CalcError) return err.code;
		throw err;
	}
	return 'ok';
}

function unitCode(fn: () => unknown): string {
	try {
		fn();
	} catch (err) {
		if (err instanceof UnitError) return err.code;
		throw err;
	}
	return 'ok';
}

function matrixCode(fn: () => unknown): string {
	try {
		fn();
	} catch (err) {
		if (err instanceof MatrixError) return err.code;
		throw err;
	}
	return 'ok';
}

function odeCode(src: string): string {
	try {
		parseOde(src);
	} catch (err) {
		if (err instanceof OdeError) return err.code;
		throw err;
	}
	return 'ok';
}

function exprCode(src: string): string {
	try {
		parseExpr(src, ['t']);
	} catch (err) {
		if (err instanceof ExprError) return err.code;
		throw err;
	}
	return 'ok';
}

describe('calc: 換算のあとの値の範囲', () => {
	test('数は読めても SI に直すと範囲を超えるものは range', () => {
		expect(calcCode('1e300 Gm^2')).toBe('range');
		expect(calcCode('1e299 km')).toBe('range');
		expect(calcCode('x=1e300 Gm^2; 1')).toBe('range');
		// 範囲の中なら今までどおり
		expect(calcCode('1e280 Gm^2')).toBe('ok');
	});
	test('倍率が Infinity・0 になる単位は range（短く読み直さない）', () => {
		expect(calcCode(`2 ${Array(5).fill('Tm^6').join('·')}`)).toBe('range');
		expect(calcCode(`2 ${Array(7).fill('nm^6').join('·')}`)).toBe('range');
		expect(calcCode('1 m to=((km^6)^6)^6')).toBe('range');
	});
	test('to= で直した値も範囲を確かめる', () => {
		expect(calcCode('1e299 m to=nm')).toBe('range');
		expect(calcCode('1e280 m to=nm')).toBe('ok');
	});
	test('次元の指数が大きすぎるものは range', () => {
		expect(calcCode('(1 m)^100')).toBe('range');
		expect(calcCode('(1 m)^1e300')).toBe('range');
		expect(calcCode('(1 m)^60')).toBe('ok');
	});
	test('説明の例は len= で書く（L はリットル）', () => {
		const r = runCalc('F=12 kN; len=2.5 m; F*len to=kN·m');
		expect(Number(r.lines[2].value)).toBeCloseTo(30, 9);
		expect(calcCode('F=12 kN; L=2.5 m; F*L to=kN·m')).toBe('reserved');
	});
});

describe('unit: 倍率が有限の正の数にならない単位', () => {
	test('parseUnit は range', () => {
		expect(unitCode(() => parseUnit('((Tm^6)^6)^6'))).toBe('range');
		expect(unitCode(() => parseUnit('((nm^6)^6)^6'))).toBe('range');
		expect(unitCode(() => parseUnit('km^6'))).toBe('ok');
	});
	test('$[unit] も range（前は 0 や — を並べていた）', () => {
		expect(unitCode(() => convertUnitSource('1 ((nm^6)^6)^6'))).toBe('range');
		expect(unitCode(() => convertUnitSource('1 ((Tm^6)^6)^6'))).toBe('range');
		expect(convertUnitSource('1 km to=m').results[0].value).toBe('1000');
	});
});

describe('matrix: 行を改行で区切る', () => {
	test('改行は ; と同じ', () => {
		expect(parseMatrix('1,2\n3,4').a).toEqual([[1, 2], [3, 4]]);
		expect(parseMatrix('1,2\r\n3,4').a).toEqual([[1, 2], [3, 4]]);
		expect(parseMatrix('1,2;\n3,4').a).toEqual([[1, 2], [3, 4]]);
	});
	test('空の行・空白だけの行は無視する', () => {
		expect(parseMatrix('\n1,2\n\n   \n3,4\n').a).toEqual([[1, 2], [3, 4]]);
	});
	test(', の前後・かっこの中の改行は行の続き', () => {
		expect(parseMatrix('1,\n2;3,4').a).toEqual([[1, 2], [3, 4]]);
		expect(parseMatrix('1\n,2\n3,4').a).toEqual([[1, 2], [3, 4]]);
		expect(parseMatrix('max(1,\n2),0\n0,1').a).toEqual([[2, 0], [0, 1]]);
	});
	test('op= と b= は行の後ろの行に書いてもよい', () => {
		expect(runMatrix(parseMatrix('1,2\n3,4\nop=det')).det).toBeCloseTo(-2, 12);
		const r = runMatrix(parseMatrix('2,1\n1,3\nb=3,5'));
		expect(r.x![0]).toBeCloseTo(0.8, 12);
		expect(r.x![1]).toBeCloseTo(1.4, 12);
	});
	test('改行で区切っても形の確かめは同じ', () => {
		expect(matrixCode(() => parseMatrix('1,2\n3'))).toBe('ragged');
		expect(matrixCode(() => parseMatrix(Array(7).fill('1').join('\n')))).toBe('tooLarge');
	});
	test('readMatrix は成分の式を計算しない（計算は evaluateMatrix）', () => {
		const shape = readMatrix('1,abc\n1/0,3');
		expect(shape.cells).toEqual([['1', 'abc'], ['1/0', '3']]);
		expect(matrixCode(() => evaluateMatrix(shape))).toBe('cell');
		expect(evaluateMatrix(readMatrix('sqrt(4),1;0,1')).a).toEqual([[2, 1], [0, 1]]);
		// 長さの上限は形を読むときに確かめる
		expect(matrixCode(() => readMatrix(`${'1+'.repeat(30)}1,1;1,1`))).toBe('cell');
	});
});

describe('frame3d: ほぼ鉛直の部材', () => {
	const tip = (top: string) => {
		const m = parseFrame3d(`nodes=0,0,0;${top} members=1-2 fix=1 load=2:0,10,0 sec=rect:100x300`);
		return solveFrame3d(m).disp[1][1];
	};
	test('傾きが小さい間は、どちらに傾けても結果が連続している（強軸と弱軸が入れ替わらない）', () => {
		const v = tip('0,0,3');
		for (const d of [1e-6, 1e-5, 1e-4, 1e-3, 2e-3]) {
			expect(Math.abs(tip(`${d},0,3`) / v - 1)).toBeLessThan(1e-4);
			expect(Math.abs(tip(`0,${d},3`) / v - 1)).toBeLessThan(1e-4);
			expect(Math.abs(tip(`${-d},${d},3`) / v - 1)).toBeLessThan(1e-4);
		}
	});
	test('ほぼ鉛直でも局所の軸は直交する単位ベクトル', () => {
		for (const q of [[1e-4, 0, 3], [0, 2e-3, 3], [-1e-3, 1e-3, -3]] as [number, number, number][]) {
			const { ex, ey, ez } = memberAxes([0, 0, 0], q, 0);
			const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
			expect(Math.abs(dot(ex, ey))).toBeLessThan(1e-12);
			expect(Math.abs(dot(ex, ez))).toBeLessThan(1e-12);
			expect(Math.abs(dot(ey, ey) - 1)).toBeLessThan(1e-12);
			expect(ey[0]).toBeGreaterThan(0.999);
		}
	});
	test('はっきり傾いた部材は今までどおり（y\' は x\' と Z を含む面の中）', () => {
		const { ey } = memberAxes([0, 0, 0], [0.03, 0, 3], 0);
		expect(ey[0]).toBeLessThan(-0.99);
		expect(ey[2]).toBeGreaterThan(0);
	});
});

describe('ode: 大きな t', () => {
	test('t の分解能に比べて短すぎる区間は range', () => {
		expect(odeCode("x'=-x x0=1 t=1e12,1000000000000.001")).toBe('range');
		expect(odeCode("x'=-x x0=1 t=-1e12,-999999999999.9")).toBe('range');
		// 小さい t では細かい区間も今までどおり
		expect(odeCode("x'=-x x0=1 t=1000,1000.0000001")).toBe('ok');
		expect(odeCode("x'=-x x0=1 t=1e12,1000000000001")).toBe('ok');
	});
	test('t が大きくても、t と y の進んだ幅がそろう', () => {
		const inp = parseOde("x'=-1000*x x0=1 t=1e9,1000000000.001");
		const r = solveOde(inp);
		expect(r.stop).toBeNull();
		expect(r.tEnd).toBe(inp.t1);
		const exact = Math.exp(-1000 * (inp.t1 - inp.t0));
		expect(Math.abs(r.y[0].at(-1)! / exact - 1)).toBeLessThan(1e-5);
	});
	test('刻みが t の分解能を下回るときは、進まないまま回らずに hmin で止める', () => {
		const r = solveOde(parseOde("x'=-1e5*x x0=1 t=1e12,1000000000001"));
		expect(r.stop).toBe('hmin');
		expect(r.steps + r.rejected).toBeLessThan(100);
		expect(r.y[0].every(Number.isFinite)).toBe(true);
	});
	test('1e12 で 10 進めても終わりまで解ける', () => {
		const inp = parseOde("x'=cos(t) x0=0 t=1e12,1000000000010");
		const r = solveOde(inp);
		expect(r.stop).toBeNull();
		expect(r.tEnd).toBe(inp.t1);
		// t の値そのものの丸め（1e12 で 1.2e-4）より大きくはずれない
		expect(Math.abs(r.y[0].at(-1)! - (Math.sin(inp.t1) - Math.sin(inp.t0)))).toBeLessThan(1e-3);
	});
});

describe('式: かっこの入れ子', () => {
	const nested = (n: number) => `${'('.repeat(n)}t+1${')'.repeat(n)}`;
	const calls = (n: number) => `${'sin('.repeat(n)}t${')'.repeat(n)}`;
	test('かっこは 40 段まで通る', () => {
		expect(exprCode(nested(40))).toBe('ok');
		expect(compileExpr(parseExpr(nested(40), ['t']))({ t: 2 })).toBe(3);
		expect(exprCode(nested(41))).toBe('tooLong');
	});
	test('関数の呼び出しも 1 段に数える', () => {
		expect(exprCode(calls(40))).toBe('ok');
		expect(exprCode(calls(41))).toBe('tooLong');
		expect(exprCode(`${'abs(('.repeat(20)}t${'))'.repeat(20)}`)).toBe('ok');
		expect(exprCode(`${'abs(('.repeat(21)}t${'))'.repeat(21)}`)).toBe('tooLong');
	});
	test('閉じたかっこは段数から引く（並んだかっこは深くならない）', () => {
		expect(exprCode(Array(30).fill('(t)').join('+'))).toBe('ok');
		expect(exprCode(Array(5).fill(nested(20)).join('*'))).toBe('ok');
	});
	test('前から読めたものは今までどおり読める', () => {
		expect(compileExpr(parseExpr('sin(2*pi*50*t) + 0.5', ['t']))({ t: 0 })).toBeCloseTo(0.5, 12);
		expect(compileExpr(parseExpr('2^-1', []))({})).toBe(0.5);
		expect(compileExpr(parseExpr('3(t+1)', ['t']))({ t: 1 })).toBe(6);
		expect(compileExpr(parseExpr('-'.repeat(30) + '1', []))({})).toBe(1);
	});
	test('節の数と長さの上限は変わらない', () => {
		// 2t は 3 つの節（数・変数・掛け算）。300 文字の中で節が 300 を超える
		expect(exprCode('2t+'.repeat(99) + '2t')).toBe('tooLong');
		expect(exprCode('t+'.repeat(150) + 't')).toBe('tooLong');
	});
});

describe('matrix の改行（2 回目の審査）', () => {
	test('演算子のあとの改行は行の続き、長い入力も一度で読む', () => {
		expect(parseMatrix('1 +\n2, 3').a).toEqual([[3, 3]]);
		expect(parseMatrix('1,2\n\n3,4').a).toEqual([[1, 2], [3, 4]]);
		expect(parseMatrix('1,2\n\n,3').a.length).toBe(1);
		const t0 = performance.now();
		expect(() => parseMatrix('1\n'.repeat(290) + '1')).toThrow();
		expect(performance.now() - t0).toBeLessThan(200);
	});
});
