/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの計算（utility/notebook-eval.ts）と、分け直した電卓の芯の試験（Mech-Misskey 2026.12.0-mech.9）。
// 期待値は手計算（式を各試験に書く）

import { describe, expect, test } from 'vitest';
import type { Notebook, NotebookCell } from '@/utility/notebook-file.js';
import { NOTEBOOK_LIMITS } from '@/utility/notebook-file.js';
import { applyNotebookInputs, evaluateNotebook, figureNumber, setInputLine, setInputValue } from '@/utility/notebook-eval.js';
import type { NotebookCellResult, NotebookRow } from '@/utility/notebook-eval.js';
import { calcDimsOver, calcFunctionOf, compileCalc, evalCalc } from '@/utility/mech-calc.js';
import { parseTransferFunction } from '@/utility/control.js';
import { compileExpr, parseExpr } from '@/utility/mech-expr.js';

const calc = (...lines: string[]): NotebookCell => ({ kind: 'calc', text: lines.join('\n') });
const figure = (text: string): NotebookCell => ({ kind: 'figure', text });
const plot = (text: string, x: Partial<Extract<NotebookCell, { kind: 'plot' }>['x']> = {}, y: Partial<Extract<NotebookCell, { kind: 'plot' }>['y']> = {}): NotebookCell =>
	({ kind: 'plot', text, x: { name: 'x', unit: '', from: '0', to: '1', ...x }, y: { unit: '', from: '', to: '', ...y } });
const book = (...cells: NotebookCell[]): Notebook => ({ type: 'mech-notebook', version: 1, title: 't', cells });

function rowsOf(...lines: string[]): NotebookRow[] {
	const c = evaluateNotebook(book(calc(...lines))).cells[0];
	if (c.kind !== 'calc') throw new Error('calc');
	return c.rows;
}

const last = (...lines: string[]) => rowsOf(...lines).at(-1)!;
const codeOf = (...lines: string[]) => last(...lines).error?.code ?? 'ok';

function kindOf<K extends NotebookCellResult['kind']>(kind: K, ...cells: NotebookCell[]): Extract<NotebookCellResult, { kind: K }> {
	const c = evaluateNotebook(book(...cells)).cells.at(-1)!;
	if (c.kind !== kind) throw new Error(c.kind);
	return c as Extract<NotebookCellResult, { kind: K }>;
}

describe('上から下への計算', () => {
	test('片持ちはりのたわみ PL³/(3EI)', () => {
		// I = 20×10³/12 mm⁴ = 1.667×10⁻⁹ m⁴、δ = 100×1³/(3×200×10⁹×I) = 0.1 m
		const r = last('P = 100 N', 'L = 1 m', 'E = 200 GPa', 'b = 20 mm', 'h = 10 mm', 'I = b*h^3/12 → mm^4', 'delta = P*L^3/(3*E*I) → mm');
		expect(r).toMatchObject({ value: '100', unit: 'mm', error: null });
	});

	test('丸軸のねじり 16T/(πd³)', () => {
		// 16×100/(π×0.02³) = 63.66 MPa
		expect(last('T = 100 N*m', 'd = 20 mm', 'tau = 16*T/(pi*d^3) → MPa')).toMatchObject({ value: '63.66', unit: 'MPa' });
	});

	test('別のセルの値を、下のセルで使う', () => {
		const r = evaluateNotebook(book(calc('a = 2 m'), { kind: 'text', text: 'x' }, calc('a*3')));
		expect(r.cells[2]).toMatchObject({ kind: 'calc', rows: [{ value: '6', unit: 'm' }] });
	});

	test('下の名前・知らない名前・自分自身', () => {
		const rows = rowsOf('y = x*2', 'x = 1', 'z = nothing', 'w = w + 1');
		expect(rows.map(r => r.error?.code ?? 'ok')).toEqual(['notYet', 'ok', 'unknownName', 'notYet']);
		expect(rows[0].error?.detail).toBe('x');
	});

	test('同じ名前を 2 回決めたら誤りで、下の行でも使えない', () => {
		const rows = rowsOf('a = 1', 'a = 2', 'b = a', 'c = 3');
		expect(rows.map(r => r.error?.code ?? 'ok')).toEqual(['ok', 'duplicate', 'upstream', 'ok']);
	});

	test('誤りは下に伝わり、関係ない行は続ける', () => {
		const rows = rowsOf('a = 1 m + 1 s', 'b = a*2', 'c = b + 1', 'd = 5 m');
		expect(rows.map(r => [r.error?.code ?? 'ok', r.error?.detail ?? ''])).toEqual([
			['dimAdd', 'm / s'], ['upstream', 'a'], ['upstream', 'b'], ['ok', ''],
		]);
	});

	test('注釈・空の行・注釈だけの行', () => {
		const rows = rowsOf('# はり', '', 'L = 2 m # 長さ');
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({ line: 0, name: null, expr: '', note: 'はり', error: null });
		expect(rows[1]).toMatchObject({ line: 2, name: 'L', note: '長さ', value: '2', unit: 'm' });
	});

	test('関数・定数・to は名前に使えない。単位と同じ名前は使える', () => {
		for (const name of ['pi', 'π', 'e', 'g0', 'sin', 'min', 'to']) expect(codeOf(`${name} = 1`)).toBe('reserved');
		for (const name of ['L', 'A', 'T', 'm', 'h', 't', 'N', 'V']) expect(codeOf(`${name} = 1`)).toBe('ok');
	});

	test('Object のプロパティ名も、ふつうの名前として扱う', () => {
		for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
			expect(codeOf(`a = ${name}`)).toBe('unknownName');
			expect(last(`${name} = 3 m`, `${name}*2`)).toMatchObject({ value: '6', unit: 'm', error: null });
		}
		expect(kindOf('figure', calc('__proto__ = 3 m'), figure('$[beam simple L={__proto__:m} P=1@1]')).source).toBe('$[beam simple L=3 P=1@1]');
		expect(kindOf('figure', figure('$[beam simple L={constructor:m} P=1@1]')).error?.code).toBe('unknownName');
	});

	test('0 での割り算と大きすぎる値', () => {
		expect(codeOf('1/0')).toBe('range');
		expect(codeOf('10^400')).toBe('range');
	});

	test('角度と Hz の注記の印', () => {
		expect(kindOf('calc', calc('w = 3000 rpm'))).toMatchObject({ flags: { angle: true }, hzAngle: false });
		expect(kindOf('calc', calc('w = 3000 rpm'), calc('w → Hz')).hzAngle).toBe(true);
	});
});

describe('単位と同じ名前の変数', () => {
	test('数の後ろの単位の中に変数の名前があれば止める', () => {
		expect(last('L = 2 m', '100 N*L').error).toEqual({ code: 'unitVar', detail: 'L' });
		expect(last('L = 2 m', '2 kN/L').error).toEqual({ code: 'unitVar', detail: 'L' });
		expect(last('h = 3 s', '5 m*h').error).toEqual({ code: 'unitVar', detail: 'h' });
		expect(last('L = 2 m', '12 kN*L^2/8').error).toEqual({ code: 'unitVar', detail: 'L' });
		expect(last('m = 5 kg', '3 m').error).toEqual({ code: 'unitVar', detail: 'm' });
		expect(last('L = 2 m', '100 N/(L)').error?.code).toBe('unitVar');
	});

	test('かっこで囲むか、空白を空ければ変数として掛ける', () => {
		expect(last('L = 2 m', '(100 N)*L')).toMatchObject({ value: '200', unit: 'N·m', error: null });
		expect(last('L = 2 m', '100 N * L')).toMatchObject({ value: '200', unit: 'N·m', error: null });
		expect(last('L = 2 m', '(12 kN)*L^2/8 → N*m^2')).toMatchObject({ value: '6000', error: null });
	});

	test('誤りになった名前でも、紛らわしい書き方は止める', () => {
		expect(codeOf('L = 1 m + 1 s', '100 N*L')).toBe('unitVar');
	});

	test('→ の後ろは単位として読む', () => {
		expect(last('m = 5 kg', 'x = 0.002 km', 'x → m').error?.code).toBeUndefined();
		expect(last('L = 2 m', 'V = 3 m^3', 'V → L')).toMatchObject({ value: '3000', unit: 'L' });
	});

	test('決める前の行では単位のまま。下で変数にしていれば、つないだ単位だけ知らせる', () => {
		const rows = rowsOf('x = 3 m', 'v = 3 m/s', 'W = 100 N*L', 's = 1', 'L = 1 m', 'm = 5 kg');
		expect(rows.every(r => r.error == null)).toBe(true);
		expect(rows.map(r => r.asUnit)).toEqual([[], ['s'], ['L'], [], [], []]);
	});

	test('決めていない名前と同じ単位は、そのまま使える', () => {
		expect(last('a = 2 m', '100 N*m')).toMatchObject({ value: '100', unit: 'N·m', error: null, asUnit: [] });
	});
});

describe('値の入力欄', () => {
	const input = (line: string) => last(line).input;

	test('名前 = 数 単位 だけの行が入力欄になる', () => {
		expect(input('L = 2.5 m # 長さ')).toEqual({ value: 2.5, unit: 'm' });
		expect(input('n = 4')).toEqual({ value: 4, unit: '' });
		expect(input('dT = -20 K')).toEqual({ value: -20, unit: 'K' });
		expect(input('q = 1.5e3 N/m^2')).toEqual({ value: 1500, unit: 'N/m²' });
		for (const line of ['L = 2 m + 1 m', '2 m', 'x = 2 m → mm', 'x = (2 m)', 'x = 2*3', 'x = 2pi', 'x = sqrt(4)', 'x = --2']) expect(input(line)).toBeNull();
	});

	test('書き換えても、単位・注釈・空白は残る', () => {
		expect(setInputLine('L = 2.5 m # 長さ 2.5', 3)).toBe('L = 3 m # 長さ 2.5');
		expect(setInputLine('dT=-20 K', 5)).toBe('dT=5 K');
		expect(setInputLine('dT = 5 K', -5)).toBe('dT = -5 K');
		expect(setInputLine('x2 = 2', 7)).toBe('x2 = 7');
		expect(setInputLine('L = 2 m + 1 m', 3)).toBe('L = 2 m + 1 m');
		expect(setInputLine('L = 2 m', Number.NaN)).toBe('L = 2 m');
		expect(last(setInputLine('L = 2 m', 1e-9)).input).toEqual({ value: 1e-9, unit: 'm' });
		expect(setInputValue('a = 1\nb = 2 m', 1, 9)).toBe('a = 1\nb = 9 m');
		expect(setInputValue('a = 1', 5, 9)).toBe('a = 1');
	});

	test('読む人が変えた値で計算し、元のノートブックは変えない', () => {
		const b = book(calc('L = 2 m', 'S = L^2'));
		const r = evaluateNotebook(b, new Map([['L', 3], ['nothing', 1], ['__proto__', 5]]));
		expect(r.cells[0]).toMatchObject({ rows: [{ input: { value: 3 } }, { value: '9', unit: 'm²' }] });
		expect(b.cells[0].text).toBe('L = 2 m\nS = L^2');
		expect(applyNotebookInputs(b, new Map([['L', 3]])).cells[0].text).toBe('L = 3 m\nS = L^2');
	});
});

describe('上限', () => {
	test('計算は全体で 200 行まで', () => {
		const n = NOTEBOOK_LIMITS.calcLines;
		const lines = (k: number, p: string) => Array.from({ length: k }, (_, i) => `${p}${i} = ${i}`);
		const count = (r: ReturnType<typeof evaluateNotebook>) => r.cells.flatMap(c => c.kind === 'calc' ? c.rows : []);
		expect(count(evaluateNotebook(book(calc(...lines(150, 'a')), calc(...lines(n - 150, 'b'))))).every(r => r.error == null)).toBe(true);
		const over = count(evaluateNotebook(book(calc(...lines(150, 'a')), calc(...lines(n - 149, 'b')))));
		expect(over.filter(r => r.error != null)).toHaveLength(1);
		expect(over.at(-1)?.error?.code).toBe('overLimit');
	});

	test('1 行は 300 字まで（注釈を含む）', () => {
		const line = (k: number) => `a = 1 #${'x'.repeat(k - 7)}`;
		expect(codeOf(line(300))).toBe('ok');
		expect(codeOf(line(301))).toBe('tooLong');
	});

	test('グラフと図は 8 個まで', () => {
		const r = evaluateNotebook(book(...Array.from({ length: 9 }, () => plot('x')), ...Array.from({ length: 9 }, () => figure('$[ra 1.6]'))));
		const codes = r.cells.map(c => 'error' in c ? c.error?.code ?? 'ok' : '');
		expect(codes.slice(0, 9)).toEqual([...Array.from({ length: 8 }, () => 'ok'), 'overLimit']);
		expect(codes.slice(9)).toEqual([...Array.from({ length: 8 }, () => 'ok'), 'overLimit']);
	});
});

describe('グラフ', () => {
	const beam = calc('P = 100 N', 'L = 2 m');

	test('上のセルの値を使い、軸の単位で 400 点を並べる', () => {
		// M(x) = P(L − x)。x = 0 で 200 N·m、x = 2 m で 0
		const g = kindOf('plot', beam, plot('P*(L - x)', { unit: 'mm', from: '0', to: 'L' }, { unit: 'N*m' }));
		expect(g.error).toBeNull();
		const d = g.draw!();
		expect(d.series).toHaveLength(1);
		expect(d.series[0]).toHaveLength(NOTEBOOK_LIMITS.plotPoints);
		expect(d.series[0][0]).toEqual([0, 200]);
		expect(d.series[0].at(-1)![0]).toBeCloseTo(2000, 9);
		expect(d.series[0].at(-1)![1]).toBeCloseTo(0, 9);
		expect(d.xRange).toEqual([0, 2000]);
		expect([d.xLabel, d.yLabel]).toEqual(['x [mm]', '[N·m]']);
	});

	test('単位を書かなければ、端の値と結果から選ぶ', () => {
		const d = kindOf('plot', beam, plot('P*(L - x)', { from: '0', to: 'L' })).draw!();
		expect([d.xLabel, d.yLabel]).toEqual(['x [m]', '[N·m]']);
		expect(d.xRange).toEqual([0, 2]);
	});

	test('数だけの端は軸の単位の数とみなし、変数や単位のある端は次元を合わせる', () => {
		const deg = kindOf('plot', plot('sin(x)', { unit: 'deg', from: '0', to: '180' })).draw!();
		expect(deg.xRange[1]).toBeCloseTo(180, 9);
		// sin は 90° で 1
		expect(Math.max(...deg.series[0].map(p => p[1]))).toBeCloseTo(1, 4);
		expect(kindOf('plot', beam, plot('x', { unit: 'm', from: '0', to: 'P' })).error?.code).toBe('dimTo');
		expect(kindOf('plot', beam, plot('x', { from: '1', to: 'L' })).error?.code).toBe('dimTo');
	});

	test('次元の合わない式・無次元でない指数', () => {
		const g = kindOf('plot', beam, plot('P*x\nx^2\nexp(x)\n(1 m)^(x/L)\n', { from: '0', to: 'L' }));
		expect(g.lines.map(l => l.error?.code ?? 'ok')).toEqual(['ok', 'plotDim', 'dimFunc', 'dimPow']);
		// 描ける式だけは描く
		expect(g.draw!().series.map(s => s.length > 0)).toEqual([true, false, false, false]);
		expect(kindOf('plot', beam, plot('P*x', { from: '0', to: 'L' }, { unit: 'mm' })).error?.code).toBe('dimTo');
	});

	test('横軸の変数の名前', () => {
		expect(kindOf('plot', beam, plot('L', { name: 'L' })).error).toEqual({ code: 'axisUsed', detail: 'L' });
		expect(kindOf('plot', plot('1', { name: 'pi' })).error?.code).toBe('axisName');
		expect(kindOf('plot', plot('1', { name: '1x' })).error?.code).toBe('axisName');
		// 横軸の変数も、数の後ろの単位と紛れれば止める
		expect(kindOf('plot', plot('2 N*s', { name: 's' })).lines[0].error).toEqual({ code: 'unitVar', detail: 's' });
		expect(kindOf('plot', plot('a*x\na = 1'), ).lines[0].error?.code).toBe('unknownName');
	});

	test('範囲の逆・幅 0・空・式なし', () => {
		expect(kindOf('plot', plot('x', { from: '1', to: '0' })).error).toEqual({ code: 'axisRange', detail: 'x' });
		expect(kindOf('plot', plot('x', { from: '1', to: '1' })).error?.code).toBe('axisRange');
		expect(kindOf('plot', plot('x', { to: '' })).error?.code).toBe('axisRange');
		expect(kindOf('plot', plot('x', {}, { from: '0' })).error).toEqual({ code: 'axisRange', detail: 'y' });
		expect(kindOf('plot', plot('\n')).error?.code).toBe('plotEmpty');
		expect(kindOf('plot', plot('x', {}, { from: '-1', to: '2' })).draw!().yRange).toEqual([-1, 2]);
	});

	test('計算できない点は線を切り、跳ぶ所はつながない', () => {
		const d = kindOf('plot', plot('sqrt(x)\n1/x', { from: '-1', to: '1' })).draw!();
		expect(d.series[0].filter(p => Number.isNaN(p[1])).length).toBe(200);
		// 1/x は 0 で跳ぶので、切れ目が 1 つ入る
		expect(d.series[1].filter(p => Number.isNaN(p[0])).length).toBe(1);
		expect(kindOf('plot', plot('ln(x)', { from: '-2', to: '-1' })).draw!().empty).toBe(true);
	});

	test('注釈と名前は凡例に使う', () => {
		expect(kindOf('plot', plot('x # 直線\ny = x^2\nx^3')).lines.map(l => l.label)).toEqual(['直線', 'y', 'x^3']);
	});
});

describe('図のセル', () => {
	const vars = calc('L = 2 m', 'P = 1 kN/3', 'z = 0 m', 'n = 4', 'third = 1/3', 'neg = -1500 mm', 'big = 1e10 m', 'tiny = 1e-7 m');
	const fig = (text: string) => kindOf('figure', vars, figure(text));

	test('値は有効 6 桁の数字で入り、書いた単位に直る', () => {
		expect(fig('$[beam cantilever L={L:m} P={P:kN}@{L:m}]').source).toBe('$[beam cantilever L=2 P=0.333333@2]');
		expect(fig('$[beam simple L={L:mm} P=1@{z:m}]').source).toBe('$[beam simple L=2000 P=1@0]');
		expect(fig('$[mohr sx={neg:m} sy={third} txy={n:}]').source).toBe('$[mohr sx=-1.5 sy=0.333333 txy=4]');
	});

	test('入れる数の形', () => {
		expect(figureNumber(0)).toBe('0');
		expect(figureNumber(-0)).toBe('0');
		expect(figureNumber(1 / 3)).toBe('0.333333');
		expect(figureNumber(-2 / 3)).toBe('-0.666667');
		expect(figureNumber(1e-6)).toBe('0.000001');
		expect(figureNumber(1.234567e-6)).toBe('0.00000123457');
		expect(figureNumber(1e9)).toBe('1000000000');
		expect(figureNumber(123456789)).toBe('123457000');
		for (const v of [9e-7, -9e-7, 1.00001e9, -2e9, Number.NaN, Number.POSITIVE_INFINITY]) expect(figureNumber(v)).toBeNull();
		for (const v of [1e-6, 3.3e-5, 0.1, 12.5, 1e9, -7e8]) expect(figureNumber(v)).toMatch(/^-?[0-9]+(\.[0-9]+)?$/);
	});

	test('大きさ・次元・名前の誤り', () => {
		expect(fig('$[beam simple L={big:m} P=1@1]').error).toEqual({ code: 'figureRange', detail: 'big' });
		expect(fig('$[beam simple L={tiny:m} P=1@1]').error?.code).toBe('figureRange');
		expect(fig('$[beam simple L={tiny:µm} P=1@1]').source).toBe('$[beam simple L=0.1 P=1@1]');
		expect(fig('$[beam simple L={L:kN} P=1@1]').error?.code).toBe('dimTo');
		expect(fig('$[beam simple L={L} P=1@1]').error?.code).toBe('dimTo');
		expect(fig('$[beam simple L={L:foo} P=1@1]').error).toEqual({ code: 'unknownUnit', detail: 'foo' });
		expect(fig('$[beam simple L={nope:m} P=1@1]').error?.code).toBe('unknownName');
		expect(fig('$[beam simple L={2*L:m} P=1@1]').error).toEqual({ code: 'figureHole', detail: '{2*L:m}' });
		expect(fig('$[beam simple L={} P=1@1]').error?.code).toBe('figureHole');
		expect(fig('$[beam simple L=1{n} P=1@1]').error?.code).toBe('figureJoined');
		expect(fig('$[beam simple L={n}{n} P=1@1]').error?.code).toBe('figureJoined');
	});

	test('下のセルの値は使えない', () => {
		expect(evaluateNotebook(book(figure('$[beam simple L={L:m} P=1@1]'), vars)).cells[0]).toMatchObject({ error: { code: 'notYet', detail: 'L' } });
	});

	test('独自の MFM 1 つだけ', () => {
		expect(fig(' $[naca 2412]\n').source).toBe('$[naca 2412]');
		expect(fig('$[naca 2412] $[naca 0012]').error?.code).toBe('figureShape');
		expect(fig('text').error?.code).toBe('figureShape');
		expect(fig('').error?.code).toBe('figureShape');
		expect(fig('$[x2 a]').error).toEqual({ code: 'figureUnknown', detail: 'x2' });
		expect(fig('$[constructor a]').error?.code).toBe('figureUnknown');
		expect(fig('$[naca $[ra 1.6]]').error?.code).toBe('figureNested');
		expect(fig('$[naca @foo]').error?.code).toBe('figureNested');
		expect(fig('$[naca https://example.com/]').error?.code).toBe('figureNested');
		expect(fig(`$[naca ${'1'.repeat(392)}]`).error).toBeNull();
		expect(fig(`$[naca ${'1'.repeat(393)}]`).error?.code).toBe('tooLong');
	});
});

describe('1 つの変数の関数', () => {
	const env = new Map([['a', { v: 2, dim: [1, 0, 0, 0, 0, 0] as [number, number, number, number, number, number], force: false }]]);

	test('点ごとの計算は、値を入れて計算し直したものと同じ', () => {
		for (const src of ['x^2 + 3*x - 1', 'sin(x)/x', 'min(x, 1, 2)', 'hypot(x, a/(1 m))', 'atan2(x, 1)', '2^x', '-x^2', '2π*x', '(a/a)*x', 'max(x,0)^0.5', '1/(x-1)']) {
			const p = compileCalc(src);
			const f = calcFunctionOf(p, env, 'x');
			for (const x of [-2, -0.5, 0, 0.3, 1, 2.5]) {
				let expected = Number.NaN;
				try {
					expected = evalCalc(p, new Map([...env, ['x', { v: x, dim: [0, 0, 0, 0, 0, 0], force: false }]])).v;
				} catch { /* 計算できない点 */ }
				expect(f(x)).toEqual(expected);
			}
		}
	});

	test('次元は x の値によらず決まる', () => {
		expect(calcDimsOver(compileCalc('a*x^2'), env, 'x', [1, 0, 0, 0, 0, 0]).dim).toEqual([3, 0, 0, 0, 0, 0]);
		expect(() => calcDimsOver(compileCalc('a^x'), env, 'x', [0, 0, 0, 0, 0, 0])).toThrow('dimPow');
	});
});

describe('単位の長さの上限と、空白', () => {
	// 39 文字。kg⁴·m⁴·s⁴·A³·K³
	const long = 'kg*m*s*K*A*kg*m*s*K*A*kg*m*s*K*A*kg*s*m';
	test('40 字の切れ目で、残りのべきや単位を数の式として読まない', () => {
		expect(long).toHaveLength(39);
		expect(last(`x = 2 ${long}`).value).toBe('2');
		// 切ったまま読むと 2² = 4 になる
		for (const tail of ['^2', '*K', '/s^2', '*(m/s)']) expect(last(`x = 2 ${long}${tail}`).error, tail).toEqual({ code: 'tooLong', detail: '40' });
		// 単位の続きでなければ、今までどおり掛ける
		expect(last(`x = 2 ${long}*3`).value).toBe('6');
		expect(last('k = 3', `x = 2 ${long}*k`).value).toBe('6');
		// かっこで分ければ読める
		expect(last('x = (2 kg)*(3 m^2) → kg*m^2').value).toBe('6');
	});
	test('$[calc] の長さには上限が無い', () => {
		const q = evalCalc(compileCalc(`2 ${long}^2`), new Map());
		// 最後の m だけが 2 乗になる。長さの次元は 3 + 2
		expect([q.v, q.dim.reduce((a, b) => a + b, 0)]).toEqual([2, 4 + 5 + 4 + 3 + 3]);
	});
	test('数と単位の間の空白が 2 つでも、入力欄になる', () => {
		expect(last('a = 5  mm').input).toEqual({ value: 5, unit: 'mm' });
		expect(setInputLine('a = 5  mm # x', 3)).toBe('a = 3  mm # x');
		expect(setInputLine('a  =  -  5   mm', 3)).toBe('a  =  3   mm');
	});
});

describe('温度の注記と、図の符号', () => {
	const flag = (...lines: string[]) => kindOf('calc', calc(...lines)).flags.tempOffset;
	test('°C に直して表示しただけでも、注記の印が付く', () => {
		expect([flag('T = 300 K → °C'), flag('T = 300 K → K'), flag('T = 20 °C')]).toEqual([true, false, true]);
		expect(last('T = 300 K → °C').value).toBe('300');
	});
	test('グラフの軸と、図に差し込む値', () => {
		expect(kindOf('plot', plot('x', {}, { unit: '' })).tempOffset).toBe(false);
		expect(kindOf('plot', plot('x', { unit: '°C' })).tempOffset).toBe(true);
		expect(kindOf('figure', calc('T = 423 K'), figure('$[hx Th={T:°C}]'))).toMatchObject({ source: '$[hx Th=423]', tempOffset: true });
		expect(kindOf('figure', calc('T = 423 K'), figure('$[hx Th={T:K}]'))).toMatchObject({ source: '$[hx Th=423]', tempOffset: false });
	});
	test('負の値の前に符号があれば知らせる。式の中ではかっこで包む', () => {
		const fig = (n: number, s: string) => kindOf('figure', calc(`a = ${n}`), figure(s));
		for (const s of ['$[mohr sx=-{a} sy=0 txy=1]', '$[plot x^2 x=-{a},9]', '$[mohr sx=+{a} sy=0 txy=1]', '$[xbar 1 -{a} 2]']) expect(fig(-3, s).error, s).toEqual({ code: 'figureSign', detail: '{a}' });
		expect(fig(3, '$[mohr sx=-{a} sy=0 txy=1]').source).toBe('$[mohr sx=-3 sy=0 txy=1]');
		expect(fig(-3, '$[bode 1/(s-{a})]').source).toBe('$[bode 1/(s-(-3))]');
		expect(fig(-3, '$[plot -{a}*x]').source).toBe('$[plot -(-3)*x]');
		// 図の側で読める（s − (−3) = s + 3、−(−3)·2 = 6）
		expect(parseTransferFunction('1/(s-(-3))').den).toEqual([3, 1]);
		expect(compileExpr(parseExpr('-(-3)*x', ['x']))({ x: 2 })).toBe(6);
	});
});
