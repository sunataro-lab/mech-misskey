/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[matrix 4,1;1,3 op=eig]: 小さい行列（6×6 まで）の行列式・逆行列・階数・連立方程式・固有値・LU 分解・トレース
// （Mech-Misskey で追加。mech.12）。
// 行は ;、列は , で区切る。成分は式で書ける（sqrt(2)、1/3、pi など）。
// 固有値は、対称な行列なら Jacobi 法（mech-linear.ts の symmetricEigen）で固有ベクトルまで、
// 対称でない行列は平衡化 → Hessenberg 化 → Francis の二重シフト QR 法で固有値だけ（複素数になりうる）を出す。
// 階数と条件数は、片側 Jacobi 法の特異値から出す（しきい値は max(m, n)·ε·σmax）。

import { compileExpr, ExprError, parseExpr, restoreAsterisks, splitKeyValues } from '@/utility/mech-expr.js';
import { symmetricEigen } from '@/utility/mech-linear.js';

/** 行と列の数の上限 */
export const MATRIX_MAX_SIZE = 6;
/** 原文の長さの上限（文字） */
export const MATRIX_MAX_LENGTH = 600;
/** 成分 1 つの式の長さの上限（文字） */
export const MATRIX_CELL_MAX_LENGTH = 40;
/** 条件数がこれを超えたら、悪条件の注記を出す */
export const ILL_CONDITIONED = 1e10;
/** 固有値の反復の上限（1 つの固有値あたり）。30 回では、重根のある 4 次以上の行列で足りないことがある */
const HQR_MAX_ITERATIONS = 60;

export const MATRIX_OPS = ['det', 'inv', 'rank', 'solve', 'eig', 'lu', 'tr'] as const;
export type MatrixOp = typeof MATRIX_OPS[number] | 'summary';

export type MatrixErrorCode =
	| 'syntax' // 読めない
	| 'tooLong' // 長すぎる
	| 'tooLarge' // 6×6 を超える
	| 'ragged' // 行ごとに列の数が違う
	| 'cell' // 成分の式が読めない・有限の数にならない（detail に成分の原文）
	| 'unknownOp' // op= が知らない名前（detail に名前）
	| 'notSquare' // 正方行列でないと出せない
	| 'bSize' // b= の数が行の数と違う
	| 'noB' // op=solve なのに b= が無い
	| 'singular' // 特異なので逆行列・解が無い
	| 'noConverge'; // 固有値の反復が収まらなかった

export class MatrixError extends Error {
	constructor(public code: MatrixErrorCode, public detail = '') {
		super(`matrix: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

export type MatrixParams = { a: number[][]; op: MatrixOp; b: number[] | null };

/** かっこの外の sep で分ける（max(1,2) の , で切らないため） */
function splitTop(src: string, sep: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < src.length; i++) {
		const ch = src[i];
		if (ch === '(') depth++;
		else if (ch === ')') depth--;
		else if (ch === sep && depth === 0) {
			out.push(src.slice(start, i));
			start = i + 1;
		}
	}
	out.push(src.slice(start));
	return out.map(s => s.trim());
}

function cellValue(src: string): number {
	let v: number;
	try {
		v = compileExpr(parseExpr(src.replace(/−/g, '-'), []))({});
	} catch (err) {
		if (err instanceof ExprError) throw new MatrixError('cell', src);
		throw err;
	}
	if (!Number.isFinite(v)) throw new MatrixError('cell', src);
	return v;
}

/** 成分の原文の長さだけを確かめる（式の計算は evaluateMatrix で、見えてから） */
function checkCell(src: string): string {
	if (src === '' || src.length > MATRIX_CELL_MAX_LENGTH) throw new MatrixError('cell', src.slice(0, MATRIX_CELL_MAX_LENGTH));
	return src;
}

/**
 * 改行を行の区切り（;）にする。ただし次のときは区切りにしない（前の行の続きとして読む）:
 * かっこの中、改行の前が , ; か演算子（+ - − * / ÷ ^ ( × ·）、改行の後が , ;。
 * 空の行（空白だけの行）は区切りが続くだけなので、;; と同じく無視する
 * （文字列を写し直さず、前後の空白でない文字を添字で探すので、長さに比例する手間で済む）
 */
function newlinesToRows(src: string): string {
	const text = src.replace(/\r\n?/g, '\n');
	let out = '';
	let depth = 0;
	let before = '';
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === '(') depth++;
		else if (ch === ')') depth--;
		if (ch !== '\n') {
			out += ch;
			if (!/\s/.test(ch)) before = ch;
			continue;
		}
		let j = i + 1;
		while (j < text.length && /\s/.test(text[j])) j++;
		const after = j < text.length ? text[j] : '';
		const join = depth !== 0 || /^[,;+\-−*/÷^(×·]$/.test(before) || after === ',' || after === ';';
		// key=value の語と行がくっつかないよう、区切りの前後に空白を入れる
		out += join ? ' ' : ' ; ';
		if (!join) before = ';';
	}
	return out;
}

/** 行列の形（成分は原文のまま。計算は evaluateMatrix） */
export type MatrixShape = { cells: string[][]; op: MatrixOp; b: string[] | null };

/**
 * `$[matrix …]` の中身の形を読む（行と列の数・op=・b=）。成分の式はまだ計算しない。読めないときは MatrixError。
 * 行は ; か改行で区切る。列は ,
 */
export function readMatrix(src: string): MatrixShape {
	const text = restoreAsterisks(src).trim();
	if (text === '') throw new MatrixError('syntax');
	if (text.length > MATRIX_MAX_LENGTH) throw new MatrixError('tooLong');
	const { kv, rest, dup } = splitKeyValues(newlinesToRows(text));
	if (dup.length > 0) throw new MatrixError('syntax');
	for (const key of kv.keys()) {
		if (key !== 'op' && key !== 'b') throw new MatrixError('syntax');
	}
	const body = rest.join(' ');
	if (body === '') throw new MatrixError('syntax');
	const rowsSrc = splitTop(body, ';').filter(r => r !== '');
	if (rowsSrc.length === 0) throw new MatrixError('syntax');
	if (rowsSrc.length > MATRIX_MAX_SIZE) throw new MatrixError('tooLarge');
	const cellsSrc = rowsSrc.map(r => splitTop(r, ','));
	const cols = cellsSrc[0].length;
	if (cellsSrc.some(r => r.length > MATRIX_MAX_SIZE)) throw new MatrixError('tooLarge');
	if (cellsSrc.some(r => r.length !== cols)) throw new MatrixError('ragged');
	const cells = cellsSrc.map(r => r.map(checkCell));

	let b: string[] | null = null;
	const bSrc = kv.get('b');
	if (bSrc != null) {
		const parts = splitTop(bSrc, ',');
		if (parts.length > MATRIX_MAX_SIZE) throw new MatrixError('bSize');
		b = parts.map(checkCell);
	}
	const opSrc = kv.get('op');
	let op: MatrixOp;
	if (opSrc == null) op = b != null ? 'solve' : 'summary';
	else if ((MATRIX_OPS as readonly string[]).includes(opSrc)) op = opSrc as MatrixOp;
	else throw new MatrixError('unknownOp', opSrc);
	if (op === 'solve' && b == null) throw new MatrixError('noB');
	if (b != null && op !== 'solve') throw new MatrixError('syntax');
	return { cells, op, b };
}

/** 成分の式を計算する（見えてから呼ぶ）。有限の数にならない成分は MatrixError('cell') */
export function evaluateMatrix(shape: MatrixShape): MatrixParams {
	return { a: shape.cells.map(r => r.map(cellValue)), op: shape.op, b: shape.b?.map(cellValue) ?? null };
}

/** `$[matrix …]` の中身を読んで、成分も計算する。読めないときは MatrixError */
export function parseMatrix(src: string): MatrixParams {
	return evaluateMatrix(readMatrix(src));
}

// ---- 計算の芯 ----

/** 特異値（大きい順）。片側 Jacobi 法（Hestenes）。m < n なら転置して求める */
export function singularValues(a: number[][]): number[] {
	const m = a.length;
	const n = a[0].length;
	// 列を u に持つ（行の数 ≥ 列の数にそろえる）
	const t = m >= n ? a : a[0].map((_, j) => a.map(r => r[j]));
	const rows = t.length;
	const cols = t[0].length;
	// 2 乗の和があふれないよう、一番大きな成分で割ってから回し、最後に掛け戻す
	let scale = 0;
	for (const r of t) for (const x of r) scale = Math.max(scale, Math.abs(x));
	if (scale === 0) return Array.from({ length: cols }, () => 0);
	const u: number[][] = Array.from({ length: cols }, (_, j) => t.map(r => r[j] / scale));
	for (let sweep = 0; sweep < 60; sweep++) {
		let rotated = false;
		for (let p = 0; p < cols - 1; p++) {
			for (let q = p + 1; q < cols; q++) {
				let alpha = 0;
				let beta = 0;
				let gamma = 0;
				for (let k = 0; k < rows; k++) {
					alpha += u[p][k] * u[p][k];
					beta += u[q][k] * u[q][k];
					gamma += u[p][k] * u[q][k];
				}
				if (gamma === 0 || Math.abs(gamma) <= Number.EPSILON * Math.sqrt(alpha * beta)) continue;
				rotated = true;
				const zeta = (beta - alpha) / (2 * gamma);
				const tt = Math.sign(zeta || 1) / (Math.abs(zeta) + Math.sqrt(1 + zeta * zeta));
				const c = 1 / Math.sqrt(1 + tt * tt);
				const s = c * tt;
				for (let k = 0; k < rows; k++) {
					const up = u[p][k];
					const uq = u[q][k];
					u[p][k] = c * up - s * uq;
					u[q][k] = s * up + c * uq;
				}
			}
		}
		if (!rotated) break;
	}
	return u.map(col => Math.hypot(...col) * scale).sort((x, y) => y - x);
}

/** 階数を数えるしきい値（max(m, n)·ε·σmax） */
export function rankTolerance(sv: number[], m: number, n: number): number {
	return Math.max(m, n) * Number.EPSILON * (sv[0] ?? 0);
}

export type LU = { perm: number[]; l: number[][]; u: number[][]; sign: number };

/** 部分ピボット選択つきの LU 分解（PA = LU）。ピボットが 0 の列は消去を飛ばす（特異でも分解は出す） */
export function luDecompose(a: number[][]): LU {
	const n = a.length;
	const u = a.map(r => [...r]);
	const l: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
	const perm = Array.from({ length: n }, (_, i) => i);
	let sign = 1;
	for (let k = 0; k < n; k++) {
		let p = k;
		for (let i = k + 1; i < n; i++) if (Math.abs(u[i][k]) > Math.abs(u[p][k])) p = i;
		if (p !== k) {
			[u[p], u[k]] = [u[k], u[p]];
			[perm[p], perm[k]] = [perm[k], perm[p]];
			for (let j = 0; j < k; j++) [l[p][j], l[k][j]] = [l[k][j], l[p][j]];
			sign = -sign;
		}
		if (u[k][k] === 0) continue;
		for (let i = k + 1; i < n; i++) {
			const f = u[i][k] / u[k][k];
			l[i][k] = f;
			u[i][k] = 0;
			if (f === 0) continue;
			for (let j = k + 1; j < n; j++) u[i][j] -= f * u[k][j];
		}
	}
	return { perm, l, u, sign };
}

/** 仮数と 10 の指数で持つ数（m × 10^e、1 ≤ |m| < 10）。数の範囲に収まらない行列式を出すため */
export type Scaled = { m: number; e: number };

/** 積を仮数と 10 の指数で求める。因数は 0 でない有限の数 */
function scaledProduct(factors: number[]): Scaled {
	let m = 1;
	let e = 0;
	for (const v of factors) {
		const [vm, ve] = v.toExponential().split('e').map(Number);
		m *= vm;
		e += ve;
		if (Math.abs(m) >= 10) {
			m /= 10;
			e++;
		}
	}
	return { m, e };
}

/**
 * 行列式（特異でない行列用）。value は数の範囲を超えると ±∞、下回ると 0 になり、そのときだけ scaled に仮数と指数を入れる。
 * ふつうの大きさなら対角の成分をそのまま掛ける
 */
function determinant(a: number[][], lu: LU): { value: number; scaled: Scaled | null } {
	const n = a.length;
	let det = lu.sign;
	let safe = true;
	for (let i = 0; i < n; i++) {
		det *= lu.u[i][i];
		if (!(Math.abs(det) > 1e-290 && Math.abs(det) < 1e290)) safe = false;
	}
	if (safe) return { value: det, scaled: null };
	// 消去の途中でもあふれないよう、いちばん大きい成分が 1 ほどになる 2 のべきで割ってから分解し、n 回掛け戻す
	const scale = 2 ** Math.floor(Math.log2(maxAbs(a)));
	const s = luDecompose(a.map(row => row.map(v => v / scale)));
	const diag = s.u.map((row, i) => row[i]);
	if (diag.some(v => v === 0)) return { value: 0, scaled: null };
	const p = scaledProduct([s.sign, ...diag, ...diag.map(() => scale)]);
	const value = Number(`${p.m}e${p.e}`);
	return { value, scaled: Number.isFinite(value) && value !== 0 ? null : p };
}

function luSolve(lu: LU, b: number[]): number[] {
	const n = b.length;
	const y = lu.perm.map(i => b[i]);
	for (let i = 0; i < n; i++) {
		for (let j = 0; j < i; j++) y[i] -= lu.l[i][j] * y[j];
	}
	for (let i = n - 1; i >= 0; i--) {
		for (let j = i + 1; j < n; j++) y[i] -= lu.u[i][j] * y[j];
		y[i] /= lu.u[i][i];
	}
	return y;
}

export type Complex = { re: number; im: number };

/** 平衡化（行と列のノルムをそろえて、固有値の丸めの誤差を小さくする）。固有値は変わらない */
function balance(a: number[][]): void {
	const n = a.length;
	const RADIX = 2;
	const SQRDX = RADIX * RADIX;
	for (let iter = 0; iter < 100; iter++) {
		let done = true;
		for (let i = 0; i < n; i++) {
			let c = 0;
			let r = 0;
			for (let j = 0; j < n; j++) {
				if (j === i) continue;
				c += Math.abs(a[j][i]);
				r += Math.abs(a[i][j]);
			}
			if (c === 0 || r === 0) continue;
			let g = r / RADIX;
			let f = 1;
			const s = c + r;
			while (c < g) { f *= RADIX; c *= SQRDX; }
			g = r * RADIX;
			while (c > g) { f /= RADIX; c /= SQRDX; }
			if ((c + r) / f < 0.95 * s) {
				done = false;
				const gi = 1 / f;
				for (let j = 0; j < n; j++) a[i][j] *= gi;
				for (let j = 0; j < n; j++) a[j][i] *= f;
			}
		}
		if (done) break;
	}
}

/** 上 Hessenberg 形にする（ピボット選択つきの消去。相似変換なので固有値は変わらない） */
function hessenberg(a: number[][]): void {
	const n = a.length;
	for (let m = 1; m < n - 1; m++) {
		let x = 0;
		let i = m;
		for (let j = m; j < n; j++) {
			if (Math.abs(a[j][m - 1]) > Math.abs(x)) {
				x = a[j][m - 1];
				i = j;
			}
		}
		if (i !== m) {
			for (let j = m - 1; j < n; j++) [a[i][j], a[m][j]] = [a[m][j], a[i][j]];
			for (let j = 0; j < n; j++) [a[j][i], a[j][m]] = [a[j][m], a[j][i]];
		}
		if (x !== 0) {
			for (let i2 = m + 1; i2 < n; i2++) {
				let y = a[i2][m - 1];
				if (y === 0) continue;
				y /= x;
				a[i2][m - 1] = 0;
				for (let j = m; j < n; j++) a[i2][j] -= y * a[m][j];
				for (let j = 0; j < n; j++) a[j][m] += y * a[j][i2];
			}
		}
	}
	for (let i = 2; i < n; i++) {
		for (let j = 0; j < i - 1; j++) a[i][j] = 0;
	}
}

/**
 * 上 Hessenberg 行列の固有値。Francis の二重シフト QR 法（Press ほか Numerical Recipes の hqr と同じ流れ）。
 * 10 回ごとに例外のシフトを入れ、1 つの固有値あたり HQR_MAX_ITERATIONS 回で収まらなければ MatrixError('noConverge')
 */
function hqr(h: number[][]): Complex[] {
	const n = h.length;
	// 1 始まりの添字で書く（原典と照らし合わせやすいように）
	const a = (i: number, j: number) => h[i - 1][j - 1];
	const set = (i: number, j: number, v: number) => { h[i - 1][j - 1] = v; };
	const wr = new Array<number>(n + 1).fill(0);
	const wi = new Array<number>(n + 1).fill(0);
	const SIGN = (x: number, y: number) => (y >= 0 ? Math.abs(x) : -Math.abs(x));

	let anorm = 0;
	for (let i = 1; i <= n; i++) {
		for (let j = Math.max(i - 1, 1); j <= n; j++) anorm += Math.abs(a(i, j));
	}
	let nn = n;
	let t = 0;
	let p = 0, q = 0, r = 0, s = 0, w = 0, x = 0, y = 0, z = 0;
	while (nn >= 1) {
		let its = 0;
		let l: number;
		do {
			for (l = nn; l >= 2; l--) {
				s = Math.abs(a(l - 1, l - 1)) + Math.abs(a(l, l));
				if (s === 0) s = anorm;
				if (Math.abs(a(l, l - 1)) + s === s) {
					set(l, l - 1, 0);
					break;
				}
			}
			x = a(nn, nn);
			if (l === nn) {
				wr[nn] = x + t;
				wi[nn] = 0;
				nn--;
			} else {
				y = a(nn - 1, nn - 1);
				w = a(nn, nn - 1) * a(nn - 1, nn);
				if (l === nn - 1) {
					p = 0.5 * (y - x);
					q = p * p + w;
					z = Math.sqrt(Math.abs(q));
					x += t;
					if (q >= 0) {
						z = p + SIGN(z, p);
						wr[nn - 1] = wr[nn] = x + z;
						if (z !== 0) wr[nn] = x - w / z;
						wi[nn - 1] = wi[nn] = 0;
					} else {
						wr[nn - 1] = wr[nn] = x + p;
						wi[nn] = z;
						wi[nn - 1] = -z;
					}
					nn -= 2;
				} else {
					if (its === HQR_MAX_ITERATIONS) throw new MatrixError('noConverge');
					if (its > 0 && its % 10 === 0) {
						// 例外のシフト
						t += x;
						for (let i = 1; i <= nn; i++) set(i, i, a(i, i) - x);
						s = Math.abs(a(nn, nn - 1)) + Math.abs(a(nn - 1, nn - 2));
						y = x = 0.75 * s;
						w = -0.4375 * s * s;
					}
					its++;
					let m: number;
					for (m = nn - 2; m >= l; m--) {
						z = a(m, m);
						r = x - z;
						s = y - z;
						p = (r * s - w) / a(m + 1, m) + a(m, m + 1);
						q = a(m + 1, m + 1) - z - r - s;
						r = a(m + 2, m + 1);
						s = Math.abs(p) + Math.abs(q) + Math.abs(r);
						p /= s;
						q /= s;
						r /= s;
						if (m === l) break;
						const u = Math.abs(a(m, m - 1)) * (Math.abs(q) + Math.abs(r));
						const v = Math.abs(p) * (Math.abs(a(m - 1, m - 1)) + Math.abs(z) + Math.abs(a(m + 1, m + 1)));
						if (u + v === v) break;
					}
					for (let i = m + 2; i <= nn; i++) {
						set(i, i - 2, 0);
						if (i !== m + 2) set(i, i - 3, 0);
					}
					for (let k = m; k <= nn - 1; k++) {
						if (k !== m) {
							p = a(k, k - 1);
							q = a(k + 1, k - 1);
							r = 0;
							if (k !== nn - 1) r = a(k + 2, k - 1);
							x = Math.abs(p) + Math.abs(q) + Math.abs(r);
							if (x !== 0) {
								p /= x;
								q /= x;
								r /= x;
							}
						}
						s = SIGN(Math.sqrt(p * p + q * q + r * r), p);
						if (s !== 0) {
							if (k === m) {
								if (l !== m) set(k, k - 1, -a(k, k - 1));
							} else {
								set(k, k - 1, -s * x);
							}
							p += s;
							x = p / s;
							y = q / s;
							z = r / s;
							q /= p;
							r /= p;
							for (let j = k; j <= nn; j++) {
								p = a(k, j) + q * a(k + 1, j);
								if (k !== nn - 1) {
									p += r * a(k + 2, j);
									set(k + 2, j, a(k + 2, j) - p * z);
								}
								set(k + 1, j, a(k + 1, j) - p * y);
								set(k, j, a(k, j) - p * x);
							}
							const mmin = nn < k + 3 ? nn : k + 3;
							for (let i = l; i <= mmin; i++) {
								p = x * a(i, k) + y * a(i, k + 1);
								if (k !== nn - 1) {
									p += z * a(i, k + 2);
									set(i, k + 2, a(i, k + 2) - p * r);
								}
								set(i, k + 1, a(i, k + 1) - p * q);
								set(i, k, a(i, k) - p);
							}
						}
					}
				}
			}
		} while (l < nn - 1);
	}
	const out: Complex[] = [];
	for (let i = 1; i <= n; i++) out.push({ re: wr[i], im: wi[i] });
	return out;
}

/** 対称と見なすか（成分の差が、いちばん大きい成分の 1e-12 倍以下） */
export function isSymmetric(a: number[][]): boolean {
	const n = a.length;
	let max = 0;
	for (const row of a) for (const v of row) max = Math.max(max, Math.abs(v));
	for (let i = 0; i < n; i++) {
		for (let j = i + 1; j < n; j++) {
			if (Math.abs(a[i][j] - a[j][i]) > 1e-12 * max) return false;
		}
	}
	return true;
}

/** 固有値（小さい順。実部が同じなら虚部の大きい順）。対称なら固有ベクトルも（大きさ 1、いちばん大きい成分を正に） */
export function eigen(a: number[][]): { values: Complex[]; vectors: number[][] | null; symmetric: boolean } {
	// 途中の積があふれたり 0 に落ちたりしないよう、いちばん大きい成分が 1 ほどになる 2 のべきで割ってから解く
	const big = maxAbs(a);
	const scale = big > 0 ? 2 ** Math.floor(Math.log2(big)) : 1;
	const r = eigenScaled(scale === 1 ? a : a.map(row => row.map(v => v / scale)));
	return scale === 1 ? r : { ...r, values: r.values.map(v => ({ re: v.re * scale, im: v.im * scale })) };
}

function eigenScaled(a: number[][]): { values: Complex[]; vectors: number[][] | null; symmetric: boolean } {
	const n = a.length;
	if (isSymmetric(a)) {
		// 誤差で少しずれた分は平均してから解く
		const s = a.map((row, i) => row.map((v, j) => (v + a[j][i]) / 2));
		const { values, vectors } = symmetricEigen(s);
		const vecs = vectors.map((vec) => {
			const norm = Math.hypot(...vec);
			let big = 0;
			for (let i = 1; i < n; i++) if (Math.abs(vec[i]) > Math.abs(vec[big]) * (1 + 1e-9)) big = i;
			const sg = vec[big] < 0 ? -1 : 1;
			return vec.map(v => sg * v / norm);
		});
		return { values: values.map(re => ({ re, im: 0 })), vectors: vecs, symmetric: true };
	}
	if (n === 1) return { values: [{ re: a[0][0], im: 0 }], vectors: null, symmetric: false };
	const h = a.map(r => [...r]);
	balance(h);
	hessenberg(h);
	const values = hqr(h).sort((u, v) => (u.re - v.re) || (v.im - u.im));
	return { values, vectors: null, symmetric: false };
}

export type MatrixResult = {
	op: MatrixOp;
	a: number[][];
	rows: number;
	cols: number;
	square: boolean;
	rank: number;
	/** 条件数（2 ノルム）。特異なら Infinity */
	cond: number;
	det: number | null;
	/** 行列式が数の範囲に収まらず、det が ±∞ か 0 になったときの値。ふつうは null */
	detScaled: Scaled | null;
	trace: number | null;
	inv: number[][] | null;
	x: number[] | null;
	b: number[] | null;
	eig: { values: Complex[]; vectors: number[][] | null; symmetric: boolean } | null;
	lu: LU | null;
	singular: boolean;
	illConditioned: boolean;
};

export function runMatrix(p: MatrixParams): MatrixResult {
	const { a, op, b } = p;
	const rows = a.length;
	const cols = a[0].length;
	const square = rows === cols;
	const needSquare = op === 'det' || op === 'inv' || op === 'solve' || op === 'eig' || op === 'lu' || op === 'tr';
	if (needSquare && !square) throw new MatrixError('notSquare');
	if (b != null && b.length !== rows) throw new MatrixError('bSize');

	const sv = singularValues(a);
	const tol = rankTolerance(sv, rows, cols);
	const rank = sv.filter(v => v > tol).length;
	const full = Math.min(rows, cols);
	const cond = rank < full || sv[full - 1] === 0 ? Infinity : sv[0] / sv[full - 1];
	const singular = square && rank < rows;
	const illConditioned = !singular && cond > ILL_CONDITIONED;

	const res: MatrixResult = {
		op, a, rows, cols, square, rank, cond,
		det: null, detScaled: null, trace: null, inv: null, x: null, b, eig: null, lu: null,
		singular, illConditioned,
	};
	if (square) {
		const lu = luDecompose(a);
		// 特異と判定したら、丸めの残りではなく 0 と出す
		const det = singular ? { value: 0, scaled: null } : determinant(a, lu);
		res.det = det.value;
		res.detScaled = det.scaled;
		let tr = 0;
		for (let i = 0; i < rows; i++) tr += a[i][i];
		res.trace = tr;
		if (op === 'lu') res.lu = lu;
		if (op === 'inv' || op === 'solve') {
			if (singular) throw new MatrixError('singular');
			if (op === 'inv') {
				const cols2 = Array.from({ length: rows }, (_, j) => luSolve(lu, Array.from({ length: rows }, (_, i) => (i === j ? 1 : 0))));
				res.inv = Array.from({ length: rows }, (_, i) => cols2.map(c => c[i]));
			} else if (b != null) {
				res.x = luSolve(lu, b);
			}
		}
		if (op === 'eig') res.eig = eigen(a);
	}
	return res;
}

// ---- 表示（TeX は計算した数だけから組み立て、原文は渡さない） ----

/** 数を TeX の形に（有効数字 4 桁。指数は ×10^） */
export function texNumber(v: number, digits = 4): string {
	if (!Number.isFinite(v)) return v > 0 ? '\\infty' : v < 0 ? '-\\infty' : '\\text{—}';
	if (v === 0) return '0';
	const abs = Math.abs(v);
	if (abs >= 1e6 || abs < 1e-4) {
		const [mant, ex] = v.toExponential(digits - 1).split('e');
		return `${Number(mant).toString()}\\times10^{${Number(ex)}}`;
	}
	return Number(v.toPrecision(digits)).toString();
}

/** 行列式を TeX の形に。数の範囲に収まらない値も ×10^ で書く */
export function texDet(r: Pick<MatrixResult, 'det' | 'detScaled'>, digits = 4): string {
	if (r.detScaled == null) return texNumber(r.det ?? Number.NaN, digits);
	// 丸めで 10 になったら、指数に繰り上げる
	const [mant, carry] = r.detScaled.m.toExponential(digits - 1).split('e').map(Number);
	return `${mant}\\times10^{${r.detScaled.e + carry}}`;
}

/** 丸めの残り（ほかの成分の 1e-12 倍より小さい値）を 0 にする */
function chop(values: number[], scale: number): number[] {
	const eps = 1e-12 * scale;
	return values.map(v => (Math.abs(v) <= eps ? 0 : v));
}

function maxAbs(m: number[][]): number {
	let s = 0;
	for (const row of m) for (const v of row) s = Math.max(s, Math.abs(v));
	return s;
}

export function texMatrix(m: number[][]): string {
	const s = maxAbs(m);
	return `\\begin{bmatrix}${m.map(r => chop(r, s).map(v => texNumber(v)).join('&')).join('\\\\')}\\end{bmatrix}`;
}

export function texVector(v: number[]): string {
	const s = Math.max(0, ...v.map(Math.abs));
	return `\\begin{bmatrix}${chop(v, s).map(x => texNumber(x)).join('\\\\')}\\end{bmatrix}`;
}

export function texComplex(c: Complex, scale: number): string {
	const eps = 1e-12 * scale;
	const re = Math.abs(c.re) <= eps ? 0 : c.re;
	const im = Math.abs(c.im) <= eps ? 0 : c.im;
	if (im === 0) return texNumber(re);
	const imText = `${texNumber(Math.abs(im))}\\,i`;
	if (re === 0) return im < 0 ? `-${imText}` : imText;
	return `${texNumber(re)}${im < 0 ? '-' : '+'}${imText}`;
}
