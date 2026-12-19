/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 数式（sin(2*pi*50*t) + 0.5 など）を安全に読む構文解析（Mech-Misskey で追加。mech.5）。
// eval / new Function は使わず、木に組んでから計算する。$[fft] の信号と $[uncertainty] の式で使う

/** 式の長さの上限（文字） */
export const EXPR_MAX_LENGTH = 300;
/** 木の節の数の上限 */
const MAX_NODES = 300;
/** かっこ（関数の呼び出しを含む）の入れ子の上限 */
const MAX_NEST = 40;
/** 読むときの再帰の深さの上限（かっこ 1 段で 5 つほど深くなる。符号やべき乗が続いても深くなる） */
const MAX_DEPTH = 400;

export class ExprError extends Error {
	constructor(public code: 'syntax' | 'unknown' | 'tooLong') {
		super(`expression: ${code}`);
	}
}

type Node =
	| { k: 'num'; v: number }
	| { k: 'var'; name: string }
	| { k: 'neg'; a: Node }
	| { k: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Node; b: Node }
	| { k: 'call'; f: string; args: Node[] };

const CONSTANTS: Record<string, number> = { pi: Math.PI, 'π': Math.PI, e: Math.E };

const FUNCTIONS: Record<string, { n: number | [number, number]; f: (...x: number[]) => number }> = {
	sin: { n: 1, f: Math.sin },
	cos: { n: 1, f: Math.cos },
	tan: { n: 1, f: Math.tan },
	asin: { n: 1, f: Math.asin },
	acos: { n: 1, f: Math.acos },
	atan: { n: 1, f: Math.atan },
	atan2: { n: 2, f: Math.atan2 },
	sinh: { n: 1, f: Math.sinh },
	cosh: { n: 1, f: Math.cosh },
	tanh: { n: 1, f: Math.tanh },
	exp: { n: 1, f: Math.exp },
	ln: { n: 1, f: Math.log },
	log: { n: 1, f: Math.log10 },
	log10: { n: 1, f: Math.log10 },
	sqrt: { n: 1, f: Math.sqrt },
	abs: { n: 1, f: Math.abs },
	sign: { n: 1, f: Math.sign },
	floor: { n: 1, f: Math.floor },
	ceil: { n: 1, f: Math.ceil },
	round: { n: 1, f: Math.round },
	min: { n: [2, 8], f: Math.min },
	max: { n: [2, 8], f: Math.max },
	pow: { n: 2, f: Math.pow },
	/** 方形波（sin の符号。0 のところは 0） */
	square: { n: 1, f: (x: number) => Math.sign(Math.sin(x)) },
	/** のこぎり波（周期 2π、−1〜1） */
	saw: { n: 1, f: (x: number) => 2 * (x / (2 * Math.PI) - Math.floor(x / (2 * Math.PI) + 0.5)) },
	/** 三角波（周期 2π、−1〜1） */
	tri: { n: 1, f: (x: number) => (2 / Math.PI) * Math.asin(Math.sin(x)) },
	/** sinc(x) = sin(x)/x */
	sinc: { n: 1, f: (x: number) => x === 0 ? 1 : Math.sin(x) / x },
	/** 単位ステップ（x ≥ 0 で 1） */
	step: { n: 1, f: (x: number) => x >= 0 ? 1 : 0 },
};

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

function tokenize(src: string): Tok[] {
	const out: Tok[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i];
		if (/\s/.test(c)) { i++; continue; }
		const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
		if (num != null) {
			out.push({ t: 'num', v: Number(num[0]) });
			i += num[0].length;
			continue;
		}
		const id = /^(?:[A-Za-z_][A-Za-z0-9_]*|π)/.exec(src.slice(i));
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
		const op = { '−': '-', '×': '*', '·': '*', '÷': '/' }[c] ?? c;
		if ('+-*/^(),'.includes(op)) {
			out.push({ t: 'op', v: op });
			i++;
			continue;
		}
		throw new ExprError('syntax');
	}
	return out;
}

/**
 * 式を読む。vars は使ってよい変数の名前（t など）。
 * 読めないときは ExprError。2pi のような書き方（数のあとに名前）は 2*pi として読む
 */
export function parseExpr(src: string, vars: readonly string[]): Node {
	if (src.length > EXPR_MAX_LENGTH) throw new ExprError('tooLong');
	const toks = tokenize(src);
	let pos = 0;
	let nodes = 0;
	let nest = 0;
	const peek = () => toks[pos] as Tok | undefined;
	const isOp = (v: string) => { const t = peek(); return t != null && t.t === 'op' && t.v === v; };
	const node = <T extends Node>(n: T): T => {
		if (++nodes > MAX_NODES) throw new ExprError('tooLong');
		return n;
	};
	const enter = () => { if (++nest > MAX_NEST) throw new ExprError('tooLong'); };

	function expr(depth: number): Node {
		if (depth > MAX_DEPTH) throw new ExprError('tooLong');
		let a = term(depth + 1);
		while (isOp('+') || isOp('-')) {
			const op = (toks[pos++] as { v: '+' | '-' }).v;
			a = node({ k: 'bin', op, a, b: term(depth + 1) });
		}
		return a;
	}

	function term(depth: number): Node {
		let a = unary(depth + 1);
		for (;;) {
			if (isOp('*') || isOp('/')) {
				const op = (toks[pos++] as { v: '*' | '/' }).v;
				a = node({ k: 'bin', op, a, b: unary(depth + 1) });
				continue;
			}
			// 数のすぐあとの名前・かっこは掛け算（2pi、3(t+1)）
			const t = peek();
			if (a.k === 'num' && t != null && (t.t === 'id' || (t.t === 'op' && t.v === '('))) {
				a = node({ k: 'bin', op: '*', a, b: unary(depth + 1) });
				continue;
			}
			return a;
		}
	}

	function unary(depth: number): Node {
		if (depth > MAX_DEPTH) throw new ExprError('tooLong');
		if (isOp('-')) { pos++; return node({ k: 'neg', a: unary(depth + 1) }); }
		if (isOp('+')) { pos++; return unary(depth + 1); }
		return power(depth + 1);
	}

	function power(depth: number): Node {
		const base = primary(depth + 1);
		if (isOp('^')) {
			pos++;
			// 右結合で、指数には符号を付けられる（2^-1）
			return node({ k: 'bin', op: '^', a: base, b: unary(depth + 1) });
		}
		return base;
	}

	function primary(depth: number): Node {
		if (depth > MAX_DEPTH) throw new ExprError('tooLong');
		const t = toks[pos++] as Tok | undefined;
		if (t == null) throw new ExprError('syntax');
		if (t.t === 'num') return node({ k: 'num', v: t.v });
		if (t.t === 'op' && t.v === '(') {
			enter();
			const inner = expr(depth + 1);
			if (!isOp(')')) throw new ExprError('syntax');
			pos++;
			nest--;
			return inner;
		}
		if (t.t === 'id') {
			if (isOp('(')) {
				const name = t.v.toLowerCase();
				if (!Object.hasOwn(FUNCTIONS, name)) throw new ExprError('unknown');
				const fn = FUNCTIONS[name];
				pos++;
				enter();
				const args: Node[] = [];
				if (!isOp(')')) {
					for (;;) {
						args.push(expr(depth + 1));
						if (isOp(',')) { pos++; continue; }
						break;
					}
				}
				if (!isOp(')')) throw new ExprError('syntax');
				pos++;
				nest--;
				const [lo, hi] = typeof fn.n === 'number' ? [fn.n, fn.n] : fn.n;
				if (args.length < lo || args.length > hi) throw new ExprError('syntax');
				return node({ k: 'call', f: t.v.toLowerCase(), args });
			}
			if (vars.includes(t.v)) return node({ k: 'var', name: t.v });
			if (Object.hasOwn(CONSTANTS, t.v)) return node({ k: 'num', v: CONSTANTS[t.v] });
			throw new ExprError('unknown');
		}
		throw new ExprError('syntax');
	}

	const root = expr(0);
	if (pos !== toks.length) throw new ExprError('syntax');
	return root;
}

export type Compiled = (env: Record<string, number>) => number;

/** 木を、値を入れて計算する関数にする */
export function compileExpr(root: Node): Compiled {
	function build(n: Node): Compiled {
		switch (n.k) {
			case 'num': { const v = n.v; return () => v; }
			case 'var': { const name = n.name; return env => Object.hasOwn(env, name) ? env[name] : NaN; }
			case 'neg': { const a = build(n.a); return env => -a(env); }
			case 'bin': {
				const a = build(n.a);
				const b = build(n.b);
				switch (n.op) {
					case '+': return env => a(env) + b(env);
					case '-': return env => a(env) - b(env);
					case '*': return env => a(env) * b(env);
					case '/': return env => a(env) / b(env);
					case '^': return env => a(env) ** b(env);
				}
				break;
			}
			case 'call': {
				const f = FUNCTIONS[n.f].f;
				const args = n.args.map(build);
				if (args.length === 1) { const a0 = args[0]; return env => f(a0(env)); }
				return env => f(...args.map(g => g(env)));
			}
		}
		throw new ExprError('syntax');
	}

	return build(root);
}

/** 式の中で使われている変数の名前 */
export function exprVariables(root: Node): Set<string> {
	const out = new Set<string>();
	const walk = (n: Node) => {
		if (n.k === 'var') out.add(n.name);
		else if (n.k === 'neg') walk(n.a);
		else if (n.k === 'bin') { walk(n.a); walk(n.b); } else if (n.k === 'call') n.args.forEach(walk);
	};
	walk(root);
	return out;
}

/**
 * MFM の読み方で `)*pi*` の `*pi*` が斜体になり、原文に戻すと `<i>pi</i>` になる。式では掛け算なので `*` に戻す
 * （斜体になるのは英数字と空白だけを挟んだもの）
 */
export function restoreAsterisks(src: string): string {
	return src.replace(/<i>([A-Za-z0-9 ]+)<\/i>/g, '*$1*');
}

/**
 * `key=value` を空白で区切ったものに分ける（値に空白は入らない）。
 * key の無い語は rest に入る。同じ key を何度も書いたら、最後のもの
 */
export function splitKeyValues(src: string): { kv: Map<string, string>; rest: string[]; dup: string[] } {
	const kv = new Map<string, string>();
	const rest: string[] = [];
	// 同じ綴りで 2 度書いたキー（kv には後の値が入る）。はねるかどうかは呼ぶ側が決める
	const dup: string[] = [];
	for (const word of src.trim().split(/\s+/)) {
		if (word === '') continue;
		const m = /^([A-Za-z][A-Za-z0-9_]*)=(.*)$/.exec(word);
		if (m != null) {
			if (kv.has(m[1])) dup.push(m[1]);
			kv.set(m[1], m[2]);
		} else rest.push(word);
	}
	return { kv, rest, dup };
}

/** kv の名前が allowed の中だけなら true（知らない名前を黙って捨てないため） */
export function onlyKeys(kv: Map<string, string>, allowed: readonly string[]): boolean {
	for (const key of kv.keys()) {
		if (!allowed.includes(key)) return false;
	}
	return true;
}

/** 数として読む（有限の値だけ）。読めなければ null */
export function finiteNumber(s: string | undefined): number | null {
	if (s == null || s === '') return null;
	const t = s.replace(/−/g, '-');
	if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) return null;
	const v = Number(t);
	return Number.isFinite(v) ? v : null;
}

/** 有効数字 4 桁ほどで見やすく（とても大きい・小さい値は指数） */
export function fmt(v: number, digits = 4): string {
	if (!Number.isFinite(v)) return '—';
	if (v === 0) return '0';
	const abs = Math.abs(v);
	if (abs >= 1e6 || abs < 1e-4) return v.toExponential(digits - 1).replace('e+', 'e');
	return Number(v.toPrecision(digits)).toString();
}
