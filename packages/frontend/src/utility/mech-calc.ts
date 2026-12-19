/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[calc …]: 単位つきの電卓（Mech-Misskey で追加。mech.12）。
// 値は「数と次元」の組で持ち、足し算は次元がそろうときだけ、掛け算・割り算は次元を足し引きする。
// eval / new Function は使わず、自分で読んで計算する。単位の表は unit.ts（parseUnitCalc）を使う。
//
// 取り決め（2026-12-19 の決定）:
// - 単位は数のすぐ後ろだけで読む（`12 kN`、`9.81 m/s^2`）。単位は空白を挟まずにつなげて書く（`J/kg·K`）
// - 角度は次元から外す（rad = 1、° = π/180、rev = 2π）。Hz は 1/s とする（ω から f へは 2π で割る）
// - 温度は温度差として扱う（20 °C は 20 K の差）
// - 単位・関数・定数と同じ名前には代入できない（`m=2 kg` は書けず、`mass=2 kg` と書く）
// - 定数は π（pi）・e・g0 だけ

import { formatUnitValue, parseUnit, parseUnitCalc, prettyUnit, siUnitText, UnitError } from '@/utility/unit.js';
import type { Dim } from '@/utility/unit.js';

/** 原文の長さの上限（文字） */
export const CALC_MAX_LENGTH = 1300;
/** 行の数の上限 */
export const CALC_MAX_LINES = 16;
/** 1 行の長さの上限（文字） */
const LINE_MAX_LENGTH = 300;
/** 1 行の木の節の数の上限 */
const MAX_NODES = 300;
/** かっこ（関数の呼び出しを含む）の入れ子の上限 */
const MAX_NEST = 40;
/** 読むときの再帰の深さの上限（かっこ 1 段で 5 つほど深くなる） */
const MAX_DEPTH = 400;
/** 値の大きさの上限（これを超えたら範囲の外として止める） */
const ABS_MAX = 1e300;
/** 次元の指数の大きさの上限（`(1 m)^1e300` のような次元を表示まで通さない） */
const DIM_MAX = 60;

export type CalcErrorCode =
	| 'syntax' // 読めない
	| 'tooLong' // 長すぎる・行が多すぎる・式が深すぎる
	| 'unknownName' // 知らない名前（detail に名前）
	| 'unknownUnit' // 知らない単位（detail に単位）
	| 'reserved' // 単位・関数・定数と同じ名前への代入（detail に名前）
	| 'dimAdd' // 次元の違うものの足し引き・比べ（detail に 2 つの次元）
	| 'dimFunc' // 関数が無次元の値を受けるのに、次元がある（detail に関数の名前）
	| 'dimPow' // べき乗の指数に次元がある・結果の次元が整数にならない
	| 'dimTo' // to= の単位と次元が違う（detail に 2 つの次元）
	| 'range'; // 結果が有限の値にならない・大きすぎる

export class CalcError extends Error {
	constructor(public code: CalcErrorCode, public detail = '', public line = 0) {
		super(`calc: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

/** 単位つきの値（v は SI の値。角度は無次元） */
export type Quantity = { v: number; dim: Dim; force: boolean };

const ZERO_DIM: Dim = [0, 0, 0, 0, 0, 0];

const CONSTANTS: Record<string, Quantity> = {
	pi: { v: Math.PI, dim: ZERO_DIM, force: false },
	'π': { v: Math.PI, dim: ZERO_DIM, force: false },
	e: { v: Math.E, dim: ZERO_DIM, force: false },
	g0: { v: 9.80665, dim: [1, 0, -2, 0, 0, 0], force: false },
};

type FnKind = 'dimless' | 'sqrt' | 'cbrt' | 'same' | 'abs';

/** 関数。dimless は無次元の値だけを受けて無次元を返す。same は引数の次元がそろうものを受けてその次元を返す */
const FUNCTIONS: Record<string, { n: number | [number, number]; kind: FnKind; f: (...x: number[]) => number }> = {
	sin: { n: 1, kind: 'dimless', f: Math.sin },
	cos: { n: 1, kind: 'dimless', f: Math.cos },
	tan: { n: 1, kind: 'dimless', f: Math.tan },
	asin: { n: 1, kind: 'dimless', f: Math.asin },
	acos: { n: 1, kind: 'dimless', f: Math.acos },
	atan: { n: 1, kind: 'dimless', f: Math.atan },
	sinh: { n: 1, kind: 'dimless', f: Math.sinh },
	cosh: { n: 1, kind: 'dimless', f: Math.cosh },
	tanh: { n: 1, kind: 'dimless', f: Math.tanh },
	exp: { n: 1, kind: 'dimless', f: Math.exp },
	ln: { n: 1, kind: 'dimless', f: Math.log },
	log10: { n: 1, kind: 'dimless', f: Math.log10 },
	sqrt: { n: 1, kind: 'sqrt', f: Math.sqrt },
	cbrt: { n: 1, kind: 'cbrt', f: Math.cbrt },
	abs: { n: 1, kind: 'abs', f: Math.abs },
	min: { n: [2, 8], kind: 'same', f: Math.min },
	max: { n: [2, 8], kind: 'same', f: Math.max },
	hypot: { n: [2, 8], kind: 'same', f: Math.hypot },
	atan2: { n: 2, kind: 'same', f: Math.atan2 },
};

/** 名前に使える文字（英字・ギリシャ文字・数字・_。先頭は数字以外） */
const NAME_RE = /^[A-Za-zα-ωΑ-Ω_][A-Za-z0-9α-ωΑ-Ω_]*/;
/** 数（1e3 や .5 も） */
const NUMBER_RE = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
/** 単位を書ける文字（数のあとに空白を挟まずに続く分） */
const UNIT_CHARS = /[A-Za-zµμ°℃℉·⋅•.×*/^()\-0-9⁰¹²³⁴⁵⁶⁷⁸⁹⁻]/;
const UNIT_START = /[A-Za-zµμ°℃℉]/;

type Tok =
	| { t: 'num'; v: Quantity; unitText: string | null }
	| { t: 'id'; v: string }
	| { t: 'op'; v: string };

/** 使った単位の印（注記に使う） */
export type CalcFlags = { angle: boolean; hz: boolean; tempOffset: boolean };

function sameDim(a: Dim, b: Dim): boolean {
	return a.every((d, i) => Math.abs(d - b[i]) < 1e-9);
}

function dimless(q: Quantity): boolean {
	return sameDim(q.dim, ZERO_DIM);
}

/** 次元の表示（m·s⁻¹ など。無次元は 1） */
export function dimText(dim: Dim): string {
	return siUnitText(dim);
}

/**
 * 数のあとの単位を読む。空白を挟まずにつながった文字のうち、単位として読める一番長い頭を取る
 * （読めた頭のすぐ後ろが英字・数字なら取らない。`kg*g0` は kg までで、g0 を単位の g にしない）
 */
function readUnit(src: string, start: number, flags: CalcFlags): { q: { scale: number; dim: Dim; force: boolean }; text: string; end: number } | null {
	if (!UNIT_START.test(src[start] ?? '')) return null;
	// 定数・関数の名前（2pi、2 g0）は単位として読まない
	const name = NAME_RE.exec(src.slice(start))?.[0] ?? '';
	// （min は分の単位でもあるので、関数はすぐ後ろが ( のときだけ）
	if (Object.hasOwn(CONSTANTS, name)) return null;
	if (Object.hasOwn(FUNCTIONS, name) && src[start + name.length] === '(') return null;
	let end = start;
	while (end < src.length && UNIT_CHARS.test(src[end])) end++;
	let lastUnknown: string | null = null;
	for (let e = end; e > start; e--) {
		const next = src[e] ?? '';
		if (/[A-Za-z0-9α-ωΑ-Ω_µμ°]/.test(next)) continue;
		const text = src.slice(start, e);
		// 末尾の演算子・開きかっこで終わるものは取らない
		if (/[·⋅•.×*/^(\-]$/.test(text)) continue;
		// 掛け算・割り算の記号のあとに数が来るものは単位でなく式（`3 m*1.5` は 3 m と 1.5 の積）
		if (/[·⋅•×*/][0-9.]/.test(text)) continue;
		// かっこの数がそろわないもの（`2 m)` の閉じかっこは式のもの）
		let depth = 0;
		let ok = true;
		for (const c of text) {
			if (c === '(') depth++;
			else if (c === ')' && --depth < 0) { ok = false; break; }
		}
		if (!ok || depth !== 0) continue;
		try {
			const info = parseUnitCalc(text);
			if (info.angle) flags.angle = true;
			if (info.hz) flags.hz = true;
			if (info.tempOffset) flags.tempOffset = true;
			return { q: { scale: info.unit.scale, dim: info.unit.dim, force: info.unit.hasForce }, text, end: e };
		} catch (err) {
			// 一番長く読める頭の倍率が範囲の外なら、短く読み直さずに止める（短く読むと式の意味が変わる）
			if (err instanceof UnitError && err.code === 'range') throw new CalcError('range');
			if (err instanceof UnitError && err.code === 'unknownUnit' && lastUnknown == null) lastUnknown = err.detail;
		}
	}
	// 頭のどこも単位として読めない。英字だけの名前が続くなら、知らない単位として知らせる
	const word = /^[A-Za-zµμ°℃℉]+/.exec(src.slice(start))?.[0] ?? '';
	if (word !== '') throw new CalcError('unknownUnit', lastUnknown ?? word);
	return null;
}

function tokenize(src: string, flags: CalcFlags): Tok[] {
	const out: Tok[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		if (/\s/.test(c)) { i++; continue; }
		const num = NUMBER_RE.exec(src.slice(i));
		if (num != null) {
			const v = Number(num[0]);
			if (!Number.isFinite(v)) throw new CalcError('range');
			i += num[0].length;
			// 数のすぐあと（空白は 1 つまで）の単位
			let j = i;
			if (src[j] === ' ') j++;
			const u = readUnit(src, j, flags);
			if (u != null) {
				// 換算のあとの値も範囲を確かめる（`1e300 Gm^2` は数も単位も読めるが、SI では 1e318）
				out.push({ t: 'num', v: checkRange({ v: v * u.q.scale, dim: u.q.dim, force: u.q.force }), unitText: u.text });
				i = u.end;
			} else {
				out.push({ t: 'num', v: { v, dim: ZERO_DIM, force: false }, unitText: null });
			}
			continue;
		}
		const id = NAME_RE.exec(src.slice(i)) ?? /^π/.exec(src.slice(i));
		if (id != null) {
			out.push({ t: 'id', v: id[0] });
			i += id[0].length;
			continue;
		}
		if (src.startsWith('**', i)) {
			out.push({ t: 'op', v: '^' });
			i += 2;
			continue;
		}
		const op = ({ '−': '-', '×': '*', '·': '*', '⋅': '*', '÷': '/' } as Record<string, string>)[c] ?? c;
		if ('+-*/^(),'.includes(op)) {
			out.push({ t: 'op', v: op });
			i++;
			continue;
		}
		throw new CalcError('syntax');
	}
	return out;
}

function checkRange(q: Quantity): Quantity {
	if (!Number.isFinite(q.v) || Math.abs(q.v) > ABS_MAX) throw new CalcError('range');
	if (q.dim.some(d => !Number.isFinite(d) || Math.abs(d) > DIM_MAX)) throw new CalcError('range');
	return q;
}

function addDims(a: Dim, b: Dim, sign: 1 | -1): Dim {
	return a.map((d, i) => d + sign * b[i]) as Dim;
}

function requireSame(a: Quantity, b: Quantity): void {
	if (!sameDim(a.dim, b.dim)) throw new CalcError('dimAdd', `${dimText(a.dim)} / ${dimText(b.dim)}`);
}

/** 1 行の式を読んで計算する。env は前の行までの代入 */
function evaluate(src: string, env: ReadonlyMap<string, Quantity>, flags: CalcFlags): Quantity {
	if (src.length > LINE_MAX_LENGTH) throw new CalcError('tooLong');
	const toks = tokenize(src, flags);
	let pos = 0;
	let nodes = 0;
	const peek = () => toks[pos] as Tok | undefined;
	const isOp = (v: string) => { const t = peek(); return t != null && t.t === 'op' && t.v === v; };
	let nest = 0;
	const count = () => { if (++nodes > MAX_NODES) throw new CalcError('tooLong'); };
	const enter = () => { if (++nest > MAX_NEST) throw new CalcError('tooLong'); };

	function expr(depth: number): Quantity {
		if (depth > MAX_DEPTH) throw new CalcError('tooLong');
		let a = term(depth + 1);
		while (isOp('+') || isOp('-')) {
			const op = (toks[pos++] as { v: string }).v;
			const b = term(depth + 1);
			count();
			requireSame(a, b);
			a = checkRange({ v: op === '+' ? a.v + b.v : a.v - b.v, dim: a.dim, force: a.force || b.force });
		}
		return a;
	}

	function term(depth: number): Quantity {
		let a = unary(depth + 1);
		for (;;) {
			if (isOp('*') || isOp('/')) {
				const op = (toks[pos++] as { v: string }).v;
				const b = unary(depth + 1);
				count();
				a = checkRange(op === '*'
					? { v: a.v * b.v, dim: addDims(a.dim, b.dim, 1), force: a.force || b.force }
					: { v: a.v / b.v, dim: addDims(a.dim, b.dim, -1), force: a.force || b.force });
				continue;
			}
			// 数のすぐあとの π は掛け算（2π）
			const t = peek();
			if (t != null && t.t === 'id' && (t.v === 'π' || t.v === 'pi') && pos > 0 && toks[pos - 1].t === 'num') {
				pos++;
				count();
				a = checkRange({ v: a.v * Math.PI, dim: a.dim, force: a.force });
				continue;
			}
			return a;
		}
	}

	function unary(depth: number): Quantity {
		if (depth > MAX_DEPTH) throw new CalcError('tooLong');
		if (isOp('-')) { pos++; const a = unary(depth + 1); count(); return { ...a, v: -a.v }; }
		if (isOp('+')) { pos++; return unary(depth + 1); }
		return power(depth + 1);
	}

	function power(depth: number): Quantity {
		const base = primary(depth + 1);
		if (!isOp('^')) return base;
		pos++;
		// 右結合で、指数には符号を付けられる（2^-1）
		const ex = unary(depth + 1);
		count();
		if (!dimless(ex)) throw new CalcError('dimPow');
		const dim = base.dim.map(d => d * ex.v) as Dim;
		if (!dimless(base) && dim.some(d => Math.abs(d - Math.round(d)) > 1e-9)) throw new CalcError('dimPow');
		return checkRange({ v: base.v ** ex.v, dim: dim.map(d => Math.round(d)) as Dim, force: base.force });
	}

	function primary(depth: number): Quantity {
		if (depth > MAX_DEPTH) throw new CalcError('tooLong');
		const t = toks[pos++] as Tok | undefined;
		if (t == null) throw new CalcError('syntax');
		count();
		if (t.t === 'num') return t.v;
		if (t.t === 'op' && t.v === '(') {
			enter();
			const inner = expr(depth + 1);
			if (!isOp(')')) throw new CalcError('syntax');
			pos++;
			nest--;
			return inner;
		}
		if (t.t !== 'id') throw new CalcError('syntax');
		if (isOp('(')) {
			const name = t.v;
			if (!Object.hasOwn(FUNCTIONS, name)) throw new CalcError('unknownName', name);
			const fn = FUNCTIONS[name];
			pos++;
			enter();
			const args: Quantity[] = [];
			if (!isOp(')')) {
				for (;;) {
					args.push(expr(depth + 1));
					if (isOp(',')) { pos++; continue; }
					break;
				}
			}
			if (!isOp(')')) throw new CalcError('syntax');
			pos++;
			nest--;
			const [lo, hi] = typeof fn.n === 'number' ? [fn.n, fn.n] : fn.n;
			if (args.length < lo || args.length > hi) throw new CalcError('syntax');
			return checkRange(callFn(name, fn.kind, fn.f, args));
		}
		if (env.has(t.v)) return env.get(t.v)!;
		if (Object.hasOwn(CONSTANTS, t.v)) return CONSTANTS[t.v];
		throw new CalcError('unknownName', t.v);
	}

	const root = expr(0);
	if (pos !== toks.length) throw new CalcError('syntax');
	return root;
}

function callFn(name: string, kind: FnKind, f: (...x: number[]) => number, args: Quantity[]): Quantity {
	switch (kind) {
		case 'dimless':
			if (!args.every(dimless)) throw new CalcError('dimFunc', name);
			return { v: f(...args.map(a => a.v)), dim: ZERO_DIM, force: false };
		case 'sqrt':
		case 'cbrt': {
			const k = kind === 'sqrt' ? 2 : 3;
			const a = args[0];
			if (a.dim.some(d => Math.abs(d / k - Math.round(d / k)) > 1e-9)) throw new CalcError('dimFunc', name);
			return { v: f(a.v), dim: a.dim.map(d => Math.round(d / k)) as Dim, force: a.force };
		}
		case 'abs':
			return { v: f(args[0].v), dim: args[0].dim, force: args[0].force };
		case 'same': {
			for (const b of args.slice(1)) requireSame(args[0], b);
			// atan2 は角度（無次元）を返す
			const dim = name === 'atan2' ? ZERO_DIM : args[0].dim;
			return { v: f(...args.map(a => a.v)), dim, force: name === 'atan2' ? false : args.some(a => a.force) };
		}
	}
}

/** 代入できない名前か（単位・関数・定数と同じ名前） */
function reservedName(name: string): boolean {
	if (Object.hasOwn(FUNCTIONS, name) || Object.hasOwn(CONSTANTS, name)) return true;
	if (name === 'to') return true;
	try {
		parseUnit(name);
		return true;
	} catch {
		return false;
	}
}

export type CalcLine = {
	/** 代入なら名前 */
	name: string | null;
	/** 式の原文（表示用） */
	expr: string;
	/** 値の表示と単位の表示 */
	value: string;
	unit: string;
};

export type CalcResult = {
	lines: CalcLine[];
	flags: CalcFlags;
	/** to= に Hz を使い、角度・回転の単位も使った（2π の取り違えに気づけるよう注記を出す） */
	hzAngle: boolean;
};

// 結果の単位を選ぶ候補（calc では角度を次元から外すので、$[unit] の表とは別に持つ）。上から順に、値がほどよい大きさのものを選ぶ
const CALC_CANDIDATES: { dim: Dim; torque?: boolean; units: string[] }[] = [
	{ dim: [1, 0, 0, 0, 0, 0], units: ['m', 'mm', 'km', 'µm'] },
	{ dim: [0, 1, 0, 0, 0, 0], units: ['kg', 'g', 't'] },
	{ dim: [0, 0, 1, 0, 0, 0], units: ['s', 'ms', 'min', 'h'] },
	{ dim: [1, 1, -2, 0, 0, 0], units: ['N', 'kN', 'MN', 'mN'] },
	{ dim: [-1, 1, -2, 0, 0, 0], units: ['MPa', 'kPa', 'Pa', 'GPa'] },
	{ dim: [2, 1, -2, 0, 0, 0], torque: true, units: ['N·m', 'kN·m', 'N·mm'] },
	{ dim: [2, 1, -2, 0, 0, 0], units: ['J', 'kJ', 'MJ', 'GJ', 'mJ'] },
	{ dim: [2, 1, -3, 0, 0, 0], units: ['W', 'kW', 'MW', 'mW'] },
	{ dim: [1, 0, -1, 0, 0, 0], units: ['m/s', 'km/s', 'mm/s'] },
	{ dim: [1, 0, -2, 0, 0, 0], units: ['m/s²'] },
	{ dim: [0, 0, -1, 0, 0, 0], units: ['1/s'] },
	{ dim: [2, 0, 0, 0, 0, 0], units: ['m²', 'mm²', 'cm²'] },
	{ dim: [3, 0, 0, 0, 0, 0], units: ['m³', 'L', 'mm³'] },
	{ dim: [4, 0, 0, 0, 0, 0], units: ['m⁴', 'mm⁴'] },
	{ dim: [-3, 1, 0, 0, 0, 0], units: ['kg/m³'] },
	{ dim: [3, 0, -1, 0, 0, 0], units: ['m³/s', 'L/min'] },
	{ dim: [0, 1, -2, 0, 0, 0], units: ['N/m', 'N/mm', 'kN/mm'] },
	{ dim: [2, 1, 0, 0, 0, 0], units: ['kg·m²'] },
	{ dim: [-1, 1, -1, 0, 0, 0], units: ['Pa·s', 'mPa·s'] },
	{ dim: [0, 0, 0, 1, 0, 0], units: ['A', 'mA'] },
	{ dim: [2, 1, -3, -1, 0, 0], units: ['V', 'mV', 'kV'] },
	{ dim: [0, 0, 1, 1, 0, 0], units: ['mAh', 'Ah'] },
	{ dim: [0, 0, 0, 0, 1, 0], units: ['K'] },
	{ dim: [2, 1, -2, 0, -1, 0], units: ['J/K', 'kJ/K'] },
	{ dim: [2, 0, -2, 0, -1, 0], units: ['J/(kg·K)', 'kJ/(kg·K)'] },
	{ dim: [1, 1, -3, 0, -1, 0], units: ['W/(m·K)'] },
	{ dim: [0, 1, -3, 0, -1, 0], units: ['W/(m²·K)'] },
];

/** 値を見やすい単位で出す（to= が無いとき）。候補が無い次元は SI の基本の単位の組み合わせ */
function autoUnit(q: Quantity): { value: string; unit: string } {
	if (dimless(q)) return { value: formatUnitValue(q.v), unit: '' };
	const group = CALC_CANDIDATES.find(c => sameDim(c.dim, q.dim) && (c.torque == null || c.torque === q.force))
		?? CALC_CANDIDATES.find(c => sameDim(c.dim, q.dim));
	if (group == null) return { value: formatUnitValue(q.v), unit: siUnitText(q.dim) };
	for (const u of group.units) {
		const scale = parseUnitCalc(u).unit.scale;
		const v = q.v / scale;
		if (v === 0 || (Math.abs(v) >= 1e-2 && Math.abs(v) < 1e5)) return { value: formatUnitValue(v), unit: u };
	}
	const first = group.units[0];
	return { value: formatUnitValue(q.v / parseUnitCalc(first).unit.scale), unit: first };
}

/** 1 行を、式・to= に分ける */
function splitTo(line: string): { body: string; to: string | null } {
	const m = /^(.*?)(?:\s+to=(\S+)|\s*→\s*(\S+))\s*$/.exec(line);
	if (m == null) return { body: line, to: null };
	return { body: m[1], to: m[2] ?? m[3] };
}

/**
 * `$[calc F=12 kN; len=2.5 m; F*len to=kN·m]` の中身を計算する。読めない・次元が合わないときは CalcError（line に何行目か）。
 * 行は `;` か改行で区切る。`名前=式` は代入（次の行から使える）、それ以外は式の値を出す
 */
export function runCalc(src: string): CalcResult {
	const text = src.replace(/<i>([A-Za-z0-9 ]+)<\/i>/g, '*$1*').trim();
	if (text === '') throw new CalcError('syntax');
	if (text.length > CALC_MAX_LENGTH) throw new CalcError('tooLong');
	const raw = text.split(/[;\n]/).map(s => s.trim()).filter(s => s !== '');
	if (raw.length === 0) throw new CalcError('syntax');
	if (raw.length > CALC_MAX_LINES) throw new CalcError('tooLong');
	const env = new Map<string, Quantity>();
	const flags: CalcFlags = { angle: false, hz: false, tempOffset: false };
	let toHz = false;
	const lines: CalcLine[] = [];
	raw.forEach((line, idx) => {
		try {
			const { body, to } = splitTo(line);
			// 代入（名前=式。== や <= などは無い）
			const asg = /^([A-Za-zα-ωΑ-Ω_][A-Za-z0-9α-ωΑ-Ω_]*)\s*=(.*)$/.exec(body);
			let name: string | null = null;
			let expr = body;
			if (asg != null) {
				name = asg[1];
				expr = asg[2].trim();
				if (reservedName(name)) throw new CalcError('reserved', name);
			}
			if (expr === '') throw new CalcError('syntax');
			const q = evaluate(expr, env, flags);
			if (name != null) env.set(name, q);
			let shown: { value: string; unit: string };
			if (to != null) {
				let info;
				try {
					info = parseUnitCalc(to);
				} catch (err) {
					if (err instanceof UnitError && err.code === 'unknownUnit') throw new CalcError('unknownUnit', err.detail);
					if (err instanceof UnitError && err.code === 'range') throw new CalcError('range');
					throw new CalcError('syntax');
				}
				if (info.hz) toHz = true;
				if (info.angle) flags.angle = true;
				if (!sameDim(info.unit.dim, q.dim)) throw new CalcError('dimTo', `${dimText(q.dim)} / ${dimText(info.unit.dim)}`);
				const v = q.v / info.unit.scale;
				if (!Number.isFinite(v) || Math.abs(v) > ABS_MAX) throw new CalcError('range');
				shown = { value: formatUnitValue(v), unit: prettyUnit(to) };
			} else {
				shown = autoUnit(q);
			}
			lines.push({ name, expr, ...shown });
		} catch (err) {
			if (err instanceof CalcError) {
				err.line = idx + 1;
				throw err;
			}
			if (err instanceof UnitError) throw new CalcError(err.code === 'unknownUnit' ? 'unknownUnit' : err.code === 'range' ? 'range' : 'syntax', err.detail, idx + 1);
			throw err;
		}
	});
	return { lines, flags, hzAngle: toHz && flags.angle };
}
