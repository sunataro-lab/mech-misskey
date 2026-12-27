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
//
// 式は、読む段（compileCalc）と計算する段（evalCalc）に分けてある。工学ノートブック（notebook-eval.ts）は、
// 同じ式を変数の値だけ替えて何度も計算するので、読んだ結果を使い回す（2026.12.0-mech.9）

import { formatUnitValue, parseUnit, parseUnitCalc, prettyUnit, siUnitText, UnitError } from '@/utility/unit.js';
import type { CalcUnitInfo, Dim } from '@/utility/unit.js';

/** 原文の長さの上限（文字） */
export const CALC_MAX_LENGTH = 1300;
/** 行の数の上限 */
export const CALC_MAX_LINES = 16;
/** 1 行の長さの上限（文字） */
export const CALC_LINE_MAX_LENGTH = 300;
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
	| 'tooLong' // 長すぎる・行が多すぎる・式が深すぎる（数の後ろの単位が上限より長いときは、detail に上限）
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
export const CALC_NUMBER_RE = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
/** 単位を書ける文字（数のあとに空白を挟まずに続く分） */
const UNIT_CHARS = /[A-Za-zµμ°℃℉·⋅•.×*/^()\-0-9⁰¹²³⁴⁵⁶⁷⁸⁹⁻]/;
const UNIT_START = /[A-Za-zµμ°℃℉]/;
/** 単位のすぐ後ろにあれば、そこでは切れない文字 */
const UNIT_JOINED = /[A-Za-z0-9α-ωΑ-Ω_µμ°]/;
/** 単位の式の中の、単位の名前（kN・m など） */
const UNIT_NAMES = /[A-Za-zµμ°℃℉]+/g;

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

/** 単位の式の中で、その名前が最初に出る位置（無ければ −1） */
function unitNameIndex(text: string, name: string): number {
	for (const m of text.matchAll(UNIT_NAMES)) {
		if (m[0] === name) return m.index;
	}
	return -1;
}

/** 単位の式の、次の 1 つ分（べき、または * や / でつないだ単位かかっこ） */
const UNIT_NEXT = /^(?:[·⋅•.×*/](?:[A-Za-zµμ°℃℉]+|\([^()]*\)))?(?:\^(?:[-⁻]?\d+(?:\.\d+)?|\([-\d./]+\))|[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+)?/;

/** 長さの上限で切って読んだ単位が、まだ後ろに続いているか（切ったままだと、残りのべきや単位が数の式として読まれる） */
function unitGoesOn(src: string, start: number, end: number): boolean {
	const next = UNIT_NEXT.exec(src.slice(end))![0];
	if (next === '' || UNIT_JOINED.test(src[end + next.length] ?? '')) return false;
	try {
		parseUnitCalc(src.slice(start, end + next.length));
		return true;
	} catch (err) {
		return err instanceof UnitError && err.code === 'range';
	}
}

/**
 * 数のあとの単位を読む。空白を挟まずにつながった文字のうち、単位として読める一番長い頭を取る
 * （読めた頭のすぐ後ろが英字・数字なら取らない。`kg*g0` は kg までで、g0 を単位の g にしない）
 */
function readUnit(src: string, start: number, flags: CalcFlags, unitMax: number): { q: { scale: number; dim: Dim; force: boolean }; text: string; end: number } | null {
	if (!UNIT_START.test(src[start] ?? '')) return null;
	// 定数・関数の名前（2pi、2 g0）は単位として読まない
	const name = NAME_RE.exec(src.slice(start))?.[0] ?? '';
	// （min は分の単位でもあるので、関数はすぐ後ろが ( のときだけ）
	if (Object.hasOwn(CONSTANTS, name)) return null;
	if (Object.hasOwn(FUNCTIONS, name) && src[start + name.length] === '(') return null;
	let end = start;
	const limit = Math.min(src.length, start + unitMax);
	while (end < limit && UNIT_CHARS.test(src[end])) end++;
	const cut = end < src.length && UNIT_CHARS.test(src[end]);
	let lastUnknown: string | null = null;
	for (let e = end; e > start; e--) {
		const next = src[e] ?? '';
		if (UNIT_JOINED.test(next)) continue;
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
			if (cut && unitGoesOn(src, start, e)) throw new CalcError('tooLong', String(unitMax));
			if (info.angle) flags.angle = true;
			if (info.hz) flags.hz = true;
			if (info.tempOffset) flags.tempOffset = true;
			return { q: { scale: info.unit.scale, dim: info.unit.dim, force: info.unit.hasForce }, text, end: e };
		} catch (err) {
			if (err instanceof CalcError) throw err;
			// 一番長く読める頭の倍率が範囲の外なら、短く読み直さずに止める（短く読むと式の意味が変わる）
			if (err instanceof UnitError && err.code === 'range') throw new CalcError('range');
			if (err instanceof UnitError && err.code === 'unknownUnit') {
				if (lastUnknown == null) lastUnknown = err.detail;
				// 知らない名前を丸ごと含む頭は、どこで切っても読めないので飛ばす（長くつないだ名前で何度も読み直さないように）
				const at = unitNameIndex(text, err.detail);
				if (at >= 0) e = start + at + err.detail.length;
			}
		}
	}
	// 頭のどこも単位として読めない。英字だけの名前が続くなら、知らない単位として知らせる
	const word = /^[A-Za-zµμ°℃℉]+/.exec(src.slice(start))?.[0] ?? '';
	if (word !== '') throw new CalcError('unknownUnit', lastUnknown ?? word);
	return null;
}

function tokenize(src: string, flags: CalcFlags, unitMax: number): Tok[] {
	const out: Tok[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		if (/\s/.test(c)) { i++; continue; }
		const num = CALC_NUMBER_RE.exec(src.slice(i));
		if (num != null) {
			const v = Number(num[0]);
			if (!Number.isFinite(v)) throw new CalcError('range');
			i += num[0].length;
			// 数のすぐあと（空白は 1 つまで）の単位
			let j = i;
			if (src[j] === ' ') j++;
			const u = readUnit(src, j, flags, unitMax);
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

function checkDim(q: Quantity): Quantity {
	if (q.dim.some(d => !Number.isFinite(d) || Math.abs(d) > DIM_MAX)) throw new CalcError('range');
	return q;
}

function addDims(a: Dim, b: Dim, sign: 1 | -1): Dim {
	return a.map((d, i) => d + sign * b[i]) as Dim;
}

function requireSame(a: Quantity, b: Quantity): void {
	if (!sameDim(a.dim, b.dim)) throw new CalcError('dimAdd', `${dimText(a.dim)} / ${dimText(b.dim)}`);
}

/** 計算の手順の 1 つ。式の木を帰りがけ順（子が先、親が後）に並べたもの */
type CalcOp =
	| { k: 'num'; q: Quantity }
	| { k: 'var'; name: string }
	| { k: 'neg' | 'add' | 'sub' | 'mul' | 'div' | 'pi' | 'pow' }
	| { k: 'fn'; name: string; n: number }
	/** ここまで計算できたあとで出す読み取りの誤り（途中の次元の誤りなどを先に知らせるため、読む段では投げない） */
	| { k: 'err'; code: CalcErrorCode; detail: string };

/** 読み終えた式。変数の値は evalCalc に渡す */
export type CalcProgram = {
	ops: readonly CalcOp[];
	/** 使った単位の印 */
	flags: Readonly<CalcFlags>;
	/** 数の後ろの単位として読んだ名前（kN・m など。書いた順、くり返しを含む）。compound は * や / でつないだ中の 2 つ目以降か */
	unitNames: readonly { name: string; compound: boolean }[];
	/** 数 1 つだけの式なら、書いた単位（無ければ ''）。ほかは null */
	literalUnit: string | null;
};

/** 変数の値の表（Map をそのまま渡せる） */
export type CalcEnv = { get(name: string): Quantity | undefined };

/**
 * 1 行の式を読む。変数の名前が決まっているかは、計算する段で確かめる。
 * unitMax は、数の後ろの単位として読む長さの上限（文字）。長い単位は、頭を短くしながら読み直すので時間がかかる。超えたら tooLong
 */
export function compileCalc(src: string, unitMax = Number.POSITIVE_INFINITY): CalcProgram {
	if (src.length > CALC_LINE_MAX_LENGTH) throw new CalcError('tooLong');
	const flags: CalcFlags = { angle: false, hz: false, tempOffset: false };
	const toks = tokenize(src, flags, unitMax);
	const ops: CalcOp[] = [];
	let pos = 0;
	let nodes = 0;
	const peek = () => toks[pos] as Tok | undefined;
	const isOp = (v: string) => { const t = peek(); return t != null && t.t === 'op' && t.v === v; };
	let nest = 0;
	const count = () => { if (++nodes > MAX_NODES) throw new CalcError('tooLong'); };
	const enter = () => { if (++nest > MAX_NEST) throw new CalcError('tooLong'); };

	function expr(depth: number): void {
		if (depth > MAX_DEPTH) throw new CalcError('tooLong');
		term(depth + 1);
		while (isOp('+') || isOp('-')) {
			const op = (toks[pos++] as { v: string }).v;
			term(depth + 1);
			count();
			ops.push({ k: op === '+' ? 'add' : 'sub' });
		}
	}

	function term(depth: number): void {
		unary(depth + 1);
		for (;;) {
			if (isOp('*') || isOp('/')) {
				const op = (toks[pos++] as { v: string }).v;
				unary(depth + 1);
				count();
				ops.push({ k: op === '*' ? 'mul' : 'div' });
				continue;
			}
			// 数のすぐあとの π は掛け算（2π）
			const t = peek();
			if (t != null && t.t === 'id' && (t.v === 'π' || t.v === 'pi') && pos > 0 && toks[pos - 1].t === 'num') {
				pos++;
				count();
				ops.push({ k: 'pi' });
				continue;
			}
			return;
		}
	}

	function unary(depth: number): void {
		if (depth > MAX_DEPTH) throw new CalcError('tooLong');
		if (isOp('-')) { pos++; unary(depth + 1); count(); ops.push({ k: 'neg' }); return; }
		if (isOp('+')) { pos++; unary(depth + 1); return; }
		power(depth + 1);
	}

	function power(depth: number): void {
		primary(depth + 1);
		if (!isOp('^')) return;
		pos++;
		// 右結合で、指数には符号を付けられる（2^-1）
		unary(depth + 1);
		count();
		ops.push({ k: 'pow' });
	}

	function primary(depth: number): void {
		if (depth > MAX_DEPTH) throw new CalcError('tooLong');
		const t = toks[pos++] as Tok | undefined;
		if (t == null) throw new CalcError('syntax');
		count();
		if (t.t === 'num') { ops.push({ k: 'num', q: t.v }); return; }
		if (t.t === 'op' && t.v === '(') {
			enter();
			expr(depth + 1);
			if (!isOp(')')) throw new CalcError('syntax');
			pos++;
			nest--;
			return;
		}
		if (t.t !== 'id') throw new CalcError('syntax');
		if (isOp('(')) {
			const name = t.v;
			if (!Object.hasOwn(FUNCTIONS, name)) throw new CalcError('unknownName', name);
			const fn = FUNCTIONS[name];
			pos++;
			enter();
			let n = 0;
			if (!isOp(')')) {
				for (;;) {
					expr(depth + 1);
					n++;
					if (isOp(',')) { pos++; continue; }
					break;
				}
			}
			if (!isOp(')')) throw new CalcError('syntax');
			pos++;
			nest--;
			const [lo, hi] = typeof fn.n === 'number' ? [fn.n, fn.n] : fn.n;
			if (n < lo || n > hi) throw new CalcError('syntax');
			ops.push({ k: 'fn', name, n });
			return;
		}
		ops.push({ k: 'var', name: t.v });
	}

	try {
		expr(0);
		if (pos !== toks.length) throw new CalcError('syntax');
	} catch (err) {
		if (!(err instanceof CalcError)) throw err;
		ops.push({ k: 'err', code: err.code, detail: err.detail });
	}

	const unitNames: { name: string; compound: boolean }[] = [];
	for (const t of toks) {
		if (t.t !== 'num' || t.unitText == null) continue;
		let first = true;
		for (const [name] of t.unitText.matchAll(UNIT_NAMES)) {
			unitNames.push({ name, compound: !first });
			first = false;
		}
	}
	// 数 1 つ（符号つきも）だけの式か
	const single = ops[0].k === 'num' && (ops.length === 1 || (ops.length === 2 && ops[1].k === 'neg'));
	const num = single ? toks.find(t => t.t === 'num') : undefined;
	return { ops, flags, unitNames, literalUnit: num != null ? num.unitText ?? '' : null };
}

/**
 * 読み終えた式を計算する。env に無い名前は定数とみなし、定数でもなければ unknownName。
 * dimsOnly なら大きさは確かめず、次元だけを見る（グラフの変数の値を NaN にして渡す）
 */
function run(ops: readonly CalcOp[], env: CalcEnv, dimsOnly: boolean): Quantity {
	const check = dimsOnly ? checkDim : checkRange;
	const st: Quantity[] = [];
	for (const op of ops) {
		switch (op.k) {
			case 'num': st.push(op.q); break;
			case 'var': {
				const q = env.get(op.name) ?? (Object.hasOwn(CONSTANTS, op.name) ? CONSTANTS[op.name] : null);
				if (q == null) throw new CalcError('unknownName', op.name);
				st.push(q);
				break;
			}
			case 'neg': { const a = st.pop()!; st.push({ ...a, v: -a.v }); break; }
			case 'pi': { const a = st.pop()!; st.push(check({ v: a.v * Math.PI, dim: a.dim, force: a.force })); break; }
			case 'add':
			case 'sub': {
				const b = st.pop()!;
				const a = st.pop()!;
				requireSame(a, b);
				st.push(check({ v: op.k === 'add' ? a.v + b.v : a.v - b.v, dim: a.dim, force: a.force || b.force }));
				break;
			}
			case 'mul': {
				const b = st.pop()!;
				const a = st.pop()!;
				st.push(check({ v: a.v * b.v, dim: addDims(a.dim, b.dim, 1), force: a.force || b.force }));
				break;
			}
			case 'div': {
				const b = st.pop()!;
				const a = st.pop()!;
				st.push(check({ v: a.v / b.v, dim: addDims(a.dim, b.dim, -1), force: a.force || b.force }));
				break;
			}
			case 'pow': {
				const ex = st.pop()!;
				const base = st.pop()!;
				if (!dimless(ex)) throw new CalcError('dimPow');
				if (dimsOnly) {
					// 指数がグラフの変数で変わると、結果の次元が点ごとに変わる
					if (dimless(base)) { st.push({ v: base.v ** ex.v, dim: ZERO_DIM, force: base.force }); break; }
					if (!Number.isFinite(ex.v)) throw new CalcError('dimPow');
				}
				const dim = base.dim.map(d => d * ex.v) as Dim;
				if (!dimless(base) && dim.some(d => Math.abs(d - Math.round(d)) > 1e-9)) throw new CalcError('dimPow');
				st.push(check({ v: base.v ** ex.v, dim: dim.map(d => Math.round(d)) as Dim, force: base.force }));
				break;
			}
			case 'fn': {
				const args = st.splice(st.length - op.n, op.n);
				const fn = FUNCTIONS[op.name];
				st.push(check(callFn(op.name, fn.kind, fn.f, args)));
				break;
			}
			case 'err': throw new CalcError(op.code, op.detail);
		}
	}
	return st[0];
}

/** 読み終えた式を計算する。env は変数の値（前の行までの代入） */
export function evalCalc(p: CalcProgram, env: CalcEnv): Quantity {
	return run(p.ops, env, false);
}

/** 変数 1 つ（x）を動かすグラフのための、次元の確かめ。x の値は使わず、結果の次元だけを返す */
export function calcDimsOver(p: CalcProgram, env: CalcEnv, x: string, xDim: Dim, xForce = false): { dim: Dim; force: boolean } {
	const xq: Quantity = { v: Number.NaN, dim: xDim, force: xForce };
	const q = run(p.ops, { get: name => name === x ? xq : env.get(name) }, true);
	return { dim: q.dim, force: q.force };
}

/**
 * 変数 1 つ（x）の関数にする。次元は先に calcDimsOver で確かめておき、ここでは SI の数だけを計算する。
 * 計算できない点（0 での割り算、大きすぎる値など）は NaN
 */
export function calcFunctionOf(p: CalcProgram, env: CalcEnv, x: string): (x: number) => number {
	// x によらない所は、先に数にしておく
	type Node = number | ((x: number) => number);
	const ok = (v: number) => Math.abs(v) <= ABS_MAX ? v : Number.NaN;
	const st: Node[] = [];
	const one = (f: (a: number) => number) => {
		const a = st.pop()!;
		st.push(typeof a === 'number' ? ok(f(a)) : t => ok(f(a(t))));
	};
	const two = (f: (a: number, b: number) => number) => {
		const b = st.pop()!;
		const a = st.pop()!;
		if (typeof a === 'number') st.push(typeof b === 'number' ? ok(f(a, b)) : t => ok(f(a, b(t))));
		else st.push(typeof b === 'number' ? t => ok(f(a(t), b)) : t => ok(f(a(t), b(t))));
	};
	for (const op of p.ops) {
		switch (op.k) {
			case 'num': st.push(op.q.v); break;
			case 'var': {
				if (op.name === x) { st.push(t => t); break; }
				const q = env.get(op.name) ?? (Object.hasOwn(CONSTANTS, op.name) ? CONSTANTS[op.name] : null);
				if (q == null) throw new CalcError('unknownName', op.name);
				st.push(q.v);
				break;
			}
			case 'neg': one(a => -a); break;
			case 'pi': one(a => a * Math.PI); break;
			case 'add': two((a, b) => a + b); break;
			case 'sub': two((a, b) => a - b); break;
			case 'mul': two((a, b) => a * b); break;
			case 'div': two((a, b) => a / b); break;
			// NaN の 0 乗は 1 になるので、計算できない点はここで止める
			case 'pow': two((a, b) => Number.isNaN(a) ? a : a ** b); break;
			case 'fn': {
				const f = FUNCTIONS[op.name].f;
				if (op.n === 1) { one(f); break; }
				if (op.n === 2) { two(f); break; }
				const args = st.splice(st.length - op.n, op.n);
				if (args.every(a => typeof a === 'number')) st.push(ok(f(...args)));
				else st.push(t => ok(f(...args.map(a => typeof a === 'number' ? a : a(t)))));
				break;
			}
			case 'err': throw new CalcError(op.code, op.detail);
		}
	}
	const root = st[0];
	return typeof root === 'number' ? () => root : root;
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

/** 関数・定数の名前か（工学ノートブックでも変数の名前に使えないもの。to は `to=` と紛れるため） */
export function isCalcKeyword(name: string): boolean {
	return Object.hasOwn(FUNCTIONS, name) || Object.hasOwn(CONSTANTS, name) || name === 'to';
}

/** 代入できない名前か（単位・関数・定数と同じ名前） */
function reservedName(name: string): boolean {
	if (isCalcKeyword(name)) return true;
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

/** 値が見やすくなる単位（to= が無いとき）と、SI からの倍率。候補が無い次元は SI の基本の単位の組み合わせ */
export function pickCalcUnit(q: Quantity): { scale: number; unit: string } {
	if (dimless(q)) return { scale: 1, unit: '' };
	const group = CALC_CANDIDATES.find(c => sameDim(c.dim, q.dim) && (c.torque == null || c.torque === q.force))
		?? CALC_CANDIDATES.find(c => sameDim(c.dim, q.dim));
	if (group == null) return { scale: 1, unit: siUnitText(q.dim) };
	for (const u of group.units) {
		const scale = parseUnitCalc(u).unit.scale;
		const v = q.v / scale;
		if (v === 0 || (Math.abs(v) >= 1e-2 && Math.abs(v) < 1e5)) return { scale, unit: u };
	}
	const first = group.units[0];
	return { scale: parseUnitCalc(first).unit.scale, unit: first };
}

/** 1 行を、式・to= に分ける */
function splitTo(line: string): { body: string; to: string | null } {
	const m = /^(.*?)(?:\s+to=(\S+)|\s*→\s*(\S+))\s*$/.exec(line);
	if (m == null) return { body: line, to: null };
	return { body: m[1], to: m[2] ?? m[3] };
}

/** 1 行を、代入する名前（無ければ null）・式・結果の単位に分ける */
export function splitCalcLine(line: string): { name: string | null; expr: string; to: string | null } {
	const { body, to } = splitTo(line);
	// 代入（名前=式。== や <= などは無い）
	const asg = /^([A-Za-zα-ωΑ-Ω_][A-Za-z0-9α-ωΑ-Ω_]*)\s*=(.*)$/.exec(body);
	return asg != null ? { name: asg[1], expr: asg[2].trim(), to } : { name: null, expr: body, to };
}

/** 結果の単位の式を読む。読めなければ CalcError */
export function readCalcUnit(src: string): CalcUnitInfo {
	try {
		return parseUnitCalc(src);
	} catch (err) {
		if (err instanceof UnitError && err.code === 'unknownUnit') throw new CalcError('unknownUnit', err.detail);
		if (err instanceof UnitError && err.code === 'range') throw new CalcError('range');
		throw new CalcError('syntax');
	}
}

/** 値を、読んだ単位の数にする。次元が合わなければ dimTo */
export function calcValueIn(q: Quantity, info: CalcUnitInfo): number {
	if (!sameDim(info.unit.dim, q.dim)) throw new CalcError('dimTo', `${dimText(q.dim)} / ${dimText(info.unit.dim)}`);
	const v = q.v / info.unit.scale;
	if (!Number.isFinite(v) || Math.abs(v) > ABS_MAX) throw new CalcError('range');
	return v;
}

/** 値の表示（結果の単位が決まっていないとき） */
export function showCalcValue(q: Quantity): { value: string; unit: string } {
	const { scale, unit } = pickCalcUnit(q);
	return { value: formatUnitValue(q.v / scale), unit };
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
			const { name, expr, to } = splitCalcLine(line);
			if (name != null && reservedName(name)) throw new CalcError('reserved', name);
			if (expr === '') throw new CalcError('syntax');
			const p = compileCalc(expr);
			if (p.flags.angle) flags.angle = true;
			if (p.flags.hz) flags.hz = true;
			if (p.flags.tempOffset) flags.tempOffset = true;
			const q = evalCalc(p, env);
			if (name != null) env.set(name, q);
			let shown: { value: string; unit: string };
			if (to != null) {
				const info = readCalcUnit(to);
				if (info.hz) toHz = true;
				if (info.angle) flags.angle = true;
				shown = { value: formatUnitValue(calcValueIn(q, info)), unit: prettyUnit(to) };
			} else {
				shown = showCalcValue(q);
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
