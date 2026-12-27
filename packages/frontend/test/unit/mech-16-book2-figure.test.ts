/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの図に差し込む値が、まわりの文字とつながって別の値にならないことの試験（Mech-Misskey 2026.12.0-mech.9）。
// 差し込んだ図を、図の部品と同じ読み取りの関数で読んで、値を確かめる

import * as mfm from 'mfm-js';
import { describe, expect, test } from 'vitest';
import { evaluateNotebook } from '@/utility/notebook-eval.js';
import { compileExpr, parseExpr } from '@/utility/mech-expr.js';
import { parsePlot } from '@/utility/fn-plot.js';
import { parseMatrix } from '@/utility/mech-matrix.js';
import { parseOde } from '@/utility/mech-ode.js';
import { parseUncertainty } from '@/utility/uncertainty.js';
import { parseFft } from '@/utility/fft.js';
import { parseTransferFunction, splitControlSource } from '@/utility/control.js';
import { runCalc } from '@/utility/mech-calc.js';
import { parseMohr } from '@/utility/mohr.js';
import { parseRbd } from '@/utility/reliability.js';
import { readGcodeMfm } from '@/utility/gcode.js';
import { MFM_CATALOG, exampleBody } from '@/utility/mech-mfm-catalog.js';

const VALUES: Record<string, number> = { a: -2, b: 3, c: -0.5, d: 1.5, z: 0 };
const DEFS = Object.entries(VALUES).map(([k, v]) => `${k} = ${v}`).join('\n');

function figure(text: string, defs = DEFS) {
	const r = evaluateNotebook({ type: 'mech-notebook', version: 1, title: '', cells: [{ kind: 'calc', text: defs }, { kind: 'figure', text }] }).cells[1];
	if (r.kind !== 'figure') throw new Error(r.kind);
	return r;
}

const code = (text: string, defs?: string) => figure(text, defs).error?.code ?? null;

/** 差し込んだ図の中身（図の部品が受け取る形。式の * は斜体として読まれることがある） */
function body(text: string, defs?: string): string {
	const { source, error } = figure(text, defs);
	if (source == null) throw new Error(error?.code);
	const fn = mfm.parse(source)[0];
	if (fn.type !== 'fn') throw new Error(source);
	return mfm.toString(fn.children).trim();
}

const plotAt = (text: string, x: number) => {
	const p = parsePlot(body(text));
	if (p == null) throw new Error(`読めない: ${text}`);
	return p.exprs[0].f({ x });
};
/** 伝達関数の、s の値 */
const tfAt = (text: string, s: number) => {
	const { num, den } = parseTransferFunction(splitControlSource(body(text), ['t', 'kp'])!.expr);
	const at = (p: readonly number[]) => p.reduceRight((sum, k) => sum * s + k, 0);
	return at(num) / at(den);
};
const calcOf = (text: string) => {
	const l = runCalc(body(text)).lines.at(-1)!;
	return `${l.value} ${l.unit}`;
};

describe('式の中の負の値（a = -2）', () => {
	test.each([
		// [式, x = 3 のときの値（手計算）]
		['{a}^2*x', 12],
		['-{a}^2', -4],
		['2-{a}^2', -2],
		['x^2-{a}^2*x', -3],
		['3*{a}^3', -24],
		['{a} ^2*x', 12],
		['x^{a}', 1 / 9],
		['x^-{a}', 9],
		['2^{a}^2', 16],
		['x-{a}', 5],
		['x+{a}', 1],
		['x/{a}', -1.5],
		['-{a}*x', 6],
		['{a}x', -6],
		['{a}x^2', -18],
		['{a}(x+1)', -8],
		['{a} (x+1)', -8],
		['x*{a}*x', -18],
		['sin({a}x)', Math.sin(-6)],
		['max({a},{b})', 3],
		['{ a }^2', 4],
	])('$[plot %s]', (src, want) => {
		expect(plotAt(`$[plot ${src} x=0,6]`, 3)).toBeCloseTo(want, 12);
		// 数でない語の前後が入れ替わっても同じ
		expect(plotAt(`$[plot x=0,6 ${src}]`, 3)).toBeCloseTo(want, 12);
	});

	test('隣とつながるものと、掛け算の相手が決まらないものは断る', () => {
		for (const s of ['x{a}', 'x {a}', '(x+1){a}', 'sin{a}', 'sin {a}', '2 {a}', '{a}{b}', '{a} {b}', '{a}e3', '{a}e-3*x', '{a}2', 'x{b}', '{b}e3', ')x=0,1 {b}']) expect(code(`$[plot ${s}]`), s).toBe('figureJoined');
		for (const s of ['1/{a}x', 'x^{a}x', 'x^-{a}(x+1)', '1 / {a} x']) expect(code(`$[plot ${s}]`), s).toBe('figureSign');
		// 正なら、そのまま入れる（e は定数）
		expect(plotAt('$[plot {b}e-x]', 3)).toBeCloseTo(3 * Math.E - 3, 12);
		expect(figure('$[plot {b}x^2-{b} x=-{b},{b}]').source).toBe('$[plot 3x^2-3 x=-3,3]');
	});

	test('伝達関数・行列・微分方程式・不確かさ・信号', () => {
		expect(tfAt('$[step {a}^2/(s-{a}) t=5]', 1)).toBeCloseTo(4 / 3, 12);
		// 省いた掛け算は / より強く結ぶ: 1/({a}s) と {a}s(s+1)
		expect(tfAt('$[bode 1/{a}s]', 4)).toBeCloseTo(-1 / 8, 12);
		expect(tfAt('$[bode 1/(s^2+1)+{a}s(s+1)]', 1)).toBeCloseTo(0.5 - 4, 12);
		expect(tfAt('$[pid (s+1)^{a} kp={b}]', 1)).toBeCloseTo(0.25, 12);
		for (const s of ['s{a}', '(s+1){a}', '{a}e3/(s+1)']) expect(code(`$[step ${s}]`), s).toBe('figureJoined');

		expect(parseMatrix(body('$[matrix {a}^2,1-{a}\n{a},{a}(1+1) op=solve b={a}^2,{a}]'))).toMatchObject({ a: [[4, 3], [-2, -4]], b: [4, -2] });
		expect(parseOde(body('$[ode x\'={a}^2*x; v\'=-{a}t x0={a} t={a},{b}]'))).toMatchObject({ y0: [-2, 0], t0: -2, t1: 3 });
		const ode = parseOde(body('$[ode x\'={a}^2*x\nv\'=-{a}t]'));
		expect(ode.rhs.map(f => f({ x: 3, v: 0, t: 5 }))).toEqual([12, 10]);
		const u = parseUncertainty(body('$[uncertainty R={a}^2*V V={a}±0.1 k={b}]'))!;
		expect(u).toMatchObject({ inputs: [{ name: 'V', value: -2, u: 0.1 }], k: 3 });
		expect(compileExpr(parseExpr(u.expr, ['V']))({ V: 5 })).toBe(20);
		expect(compileExpr(parseExpr(parseFft(body('$[fft {a}^2*sin(t) fs=100 n=64]'))!.expr!, ['t']))({ t: 1 })).toBeCloseTo(4 * Math.sin(1), 12);
	});

	test('$[calc] は、後ろの単位ごと負の値として読めるものだけ', () => {
		expect(calcOf('$[calc {a} mm to=m]')).toBe('-0.002 m');
		expect(calcOf('$[calc x1 = {a}mm*{b}; x1]')).toBe('-6 mm');
		expect(calcOf('$[calc 5 m-{a} m]')).toBe('7 m');
		expect(calcOf('$[calc {a}^2*3 m]')).toBe('12 m');
		// 単位のべきは、負でも 3 m^2 と同じに単位だけに掛かる
		expect(calcOf('$[calc 1/(3 s^{a})]')).toBe(calcOf('$[calc 1/(3 s^-2)]'));
		expect(calcOf('$[calc {a} m^2]')).toBe('-2 m²');
		// -(2 m)^2 になるものと、単位のべきにならないもの
		for (const s of ['{a} m ^2', 'n1 = 2; {a} m^n1', '{a} m^{b}', '{b}^{a}^2']) expect(code(`$[calc ${s}]`), s).toBe('figureSign');
		for (const s of ['3 m^{z}', '3 m^{d}', 'x1{b}', '{b}e3', '2 {b}']) expect(code(`$[calc ${s}]`), s).toBe('figureJoined');
	});
});

describe('数を書く所', () => {
	test('負の値はそのまま入れ、前に符号があれば断る', () => {
		expect(parseMohr(body('$[mohr sx={a} sy={b} txy={c}]'))).toMatchObject({ sx: -2, sy: 3, txy: -0.5 });
		for (const s of ['$[mohr sx=-{a} sy=0 txy=1]', '$[mohr sx=+{a} sy=0 txy=1]', '$[mohr sx=−{a} sy=0 txy=1]', '$[plot x^2 x=-{a},9]', '$[xbar 1 -{a} 2]', '$[laminate (0/±{a})s]', '$[place A=0,1;-2,-{a}]', '$[uncertainty R=V V=5±{a}]', '$[countdown 2027-{a}-01T00:00:00+09:00]', '$[crackgrowth C=1e-{a}]']) expect(code(s), s).toBe('figureSign');
	});

	test('空白を除いて読むものは、空白の向こうの数ともつながる', () => {
		expect(parseRbd(body('$[rbd series(0.9, {p})]', 'p = 0.5'))).not.toBeNull();
		expect(code('$[rbd series(0.9 {p})]', 'p = 0.5')).toBe('figureJoined');
		expect(code('$[gcode G21 G90\nG1 X1 {b} F100]')).toBe('figureJoined');
		expect('code' in readGcodeMfm(body('$[gcode G21 G90\nG0 X{a} Y{b}\nG1 X{b} F100]'))).toBe(false);
		// ほかは、空白で分かれた別の数
		expect(figure('$[xbar 1 {b} 2]').source).toBe('$[xbar 1 3 2]');
	});

	test('目録の見本の数をどれか 1 つ差し込んでも、書いた数と同じ文か、かっこの付いた文か、断る', () => {
		let same = 0;
		for (const e of MFM_CATALOG) {
			const start = e.example.indexOf(exampleBody(e)!);
			for (const m of e.example.slice(start).matchAll(/(?<![\d.])(?:\d+\.?\d*|\.\d+)(?![\d.]|[eE][+-]?\d)/g)) {
				const v = Number(m[0]);
				const [pre, post] = [e.example.slice(0, start + m.index), e.example.slice(start + m.index + m[0].length)];
				for (const s of v === 0 ? [v] : [v, -v]) {
					const r = figure(`${pre}{v}${post}`, `v = ${s}`);
					if (r.source == null) {
						expect(['figureSign', 'figureJoined'], e.example).toContain(r.error?.code);
						continue;
					}
					expect([`${pre}${s}${post}`, `${pre}(${s})${post}`], e.example).toContain(r.source);
					same++;
				}
			}
		}
		expect(same).toBeGreaterThan(900);
	});
});

test('乱数の式: 差し込んだ図の値は、値を変数にして計算したものと同じか、断る', () => {
	let seed = 20261227;
	const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
	const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
	const name = { a: 'pA', b: 'pB', c: 'pC', d: 'pD', z: 'pZ' } as Record<string, string>;
	const env = Object.fromEntries([...Object.entries(VALUES).map(([k, v]) => [name[k], v]), ['x', 1.3]]);
	/** 穴の書き方と、同じ所に変数を書いた式（{a}x は (pA*x)。/ と ^ の後ろでは作らない） */
	let omitted = false;
	const atom = (d: number, bound: boolean): [string, string] => {
		omitted = false;
		const h = pick(['a', 'a', 'b', 'c', 'c', 'd', 'z']);
		const r = rnd();
		if (r < 0.5) return [`{${h}}`, name[h]];
		if (r < 0.6 && !bound) {
			const [f, g] = pick([['x', 'x'], ['(x+1)', '(x+1)'], ['x^2', 'x^2'], [' x', 'x']] as const);
			omitted = true;
			return [`{${h}}${f}`, `(${name[h]}*${g})`];
		}
		if (r < 0.75 || d === 0) return pick([['x', 'x'], ['2', '2'], ['0.5', '0.5']]);
		const [f, g] = expr(d - 1);
		const fn = pick(['', '', 'sin', 'abs']);
		return [`${fn}(${f})`, `${fn}(${g})`];
	};
	const expr = (d: number): [string, string] => {
		let [f, g] = atom(d, false);
		if (rnd() < 0.25) [f, g] = [`-${f}`, `-${g}`];
		for (let i = Math.floor(rnd() * 3); i > 0; i--) {
			// {a}x^2 のべきは x だけに掛かり、変数で書いた (pA*x)^2 とは違う
			const op = omitted ? '*' : pick(['+', '-', '*', '/', '^', ' - ', ' * ', '*-', '^-', '--']);
			const [p, q] = atom(d, /[/^]/.test(op));
			f += op + p;
			g += op + q;
		}
		return [f, g];
	};
	const near = (a: number, b: number) => Object.is(a, b) || a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) || (!Number.isFinite(a) && !Number.isFinite(b));
	let ok = 0;
	for (let i = 0; i < 4000; i++) {
		const [f, g] = expr(2);
		const { source } = figure(`$[plot ${f}]`);
		if (source == null || g.length > 280) continue;
		const p = parsePlot(body(`$[plot ${f}]`));
		// 読めなければ、図の代わりに誤りが出る（-3x など、書いても読めないもの）
		if (p == null) continue;
		const want = compileExpr(parseExpr(g, Object.keys(env)))(env);
		if (!near(p.exprs[0].f({ x: 1.3 }), want)) throw new Error(`${f} → ${source}: ${p.exprs[0].f({ x: 1.3 })}、正しくは ${want}`);
		ok++;
	}
	expect(ok).toBeGreaterThan(3000);
});
