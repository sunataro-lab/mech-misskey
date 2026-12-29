/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 伝達関数の計算（Mech-Misskey で追加。MFM の $[bode …] / $[step …] / $[pid …] の共通の芯）
// 多項式は係数を次数の低い順に並べた配列（[1, 2, 3] は 1 + 2s + 3s²）。
// 式は eval せずに自前で読む。使えるのは数・s・+ − * / ^・括弧と、2s や (s+1)(s+2) のような掛け算の省略だけ。

export type Poly = number[];
export type TransferFunction = { num: Poly; den: Poly };
export type Complex = [number, number];

/** 分母・分子の次数の上限（これより大きい式は描かない） */
export const MAX_DEGREE = 10;
/** 式の長さの上限 */
export const MAX_SOURCE_LENGTH = 300;
/** 時間の応答のステップの数の上限（計算の重さの上限） */
const MAX_STEPS = 100000;
/** 途中の計算での次数の上限（展開の途中で大きくなりすぎないように） */
const MAX_WORK_DEGREE = 2 * MAX_DEGREE;
const MAX_ABS = 1e12;

export type ControlErrorCode = 'syntax' | 'degree' | 'improper' | 'zeroDenominator' | 'tooHeavy';

export class ControlError extends Error {
	constructor(public code: ControlErrorCode) {
		super(code);
	}
}

//#region 多項式

export function trimPoly(p: Poly): Poly {
	let end = p.length;
	while (end > 1 && p[end - 1] === 0) end--;
	return p.slice(0, Math.max(end, 1));
}

export function degree(p: Poly): number {
	const t = trimPoly(p);
	return t.length === 1 && t[0] === 0 ? -Infinity : t.length - 1;
}

function isZeroPoly(p: Poly): boolean {
	return p.every(c => c === 0);
}

export function addPoly(a: Poly, b: Poly): Poly {
	const out = new Array<number>(Math.max(a.length, b.length)).fill(0);
	a.forEach((c, i) => { out[i] += c; });
	b.forEach((c, i) => { out[i] += c; });
	return trimPoly(out);
}

/** 引き算で消えたはずの係数に残る丸めの誤差とみなす幅（足す前の大きさに対する割合） */
const CANCEL_TOL = 32 * Number.EPSILON;

/** 足し算。0.1·0.2 − 0.02 のように、打ち消し合って丸めの誤差だけが残った係数は 0 にする（原点の極が左右にずれないように） */
function addPolyClean(a: Poly, b: Poly): Poly {
	return trimPoly(Array.from({ length: Math.max(a.length, b.length) }, (_, i) => {
		const x = a[i] ?? 0;
		const y = b[i] ?? 0;
		return Math.abs(x + y) <= CANCEL_TOL * Math.max(Math.abs(x), Math.abs(y)) ? 0 : x + y;
	}));
}

export function scalePoly(a: Poly, k: number): Poly {
	return trimPoly(a.map(c => c * k));
}

export function mulPoly(a: Poly, b: Poly): Poly {
	if (a.length + b.length - 2 > MAX_WORK_DEGREE) throw new ControlError('degree');
	const out = new Array<number>(a.length + b.length - 1).fill(0);
	for (let i = 0; i < a.length; i++) {
		for (let j = 0; j < b.length; j++) {
			out[i + j] += a[i] * b[j];
		}
	}
	return trimPoly(out);
}

/** 複素数 z での値（ホーナー法） */
export function evalPolyComplex(p: Poly, [zr, zi]: Complex): Complex {
	let re = 0;
	let im = 0;
	for (let i = p.length - 1; i >= 0; i--) {
		const nr = re * zr - im * zi + p[i];
		const ni = re * zi + im * zr;
		re = nr;
		im = ni;
	}
	return [re, im];
}

/**
 * 多項式の根（デュラン・ケルナー法）。次数 0 なら空。
 * 次数の上限が 10 なので、反復の回数は決め打ちで足りる。
 */
export function polyRoots(p: Poly): Complex[] {
	const t = trimPoly(p);
	const n = t.length - 1;
	if (n < 1) return [];
	// 原点の根は先に外す（s(s+1) の 0 を正確に 0 にするため）
	let zeros = 0;
	while (zeros < n && t[zeros] === 0) zeros++;
	const q = t.slice(zeros);
	const m = q.length - 1;
	const roots: Complex[] = Array.from({ length: zeros }, () => [0, 0] as Complex);
	if (m < 1) return roots;
	const lead = q[m];
	if (m === 1) {
		roots.push([-q[0] / lead, 0]);
		return roots;
	}
	// 根の大きさの上限（藤原の評価 2·max|a_{m−k}|^{1/k}）で割って、根を単位円の中に入れる
	// （桁の違う根があると係数が 1e20 を超え、そのままでは積があふれる）。2 のべきで割るので丸めは入らない
	const radius = 2 ** Math.ceil(Math.log2(2 * Math.max(...q.slice(0, m).map((c, i) => Math.abs(c / lead) ** (1 / (m - i))))));
	const monic = q.map((c, i) => c / lead / radius ** (m - i));
	let z: Complex[] = Array.from({ length: m }, (_, k) => {
		const angle = (2 * Math.PI * k) / m + 0.4;
		return [Math.cos(angle), Math.sin(angle)];
	});
	// 動きは根の大きさとの比で見る（いちばん大きい根で決めると、桁の違う小さい根が粗いまま止まる）。
	// 重根では誤差の幅の中をさまようので、いちばん動きの小さかった回の値を使い、良くならなければ打ち切る
	let best = z;
	let bestDelta = Infinity;
	let bestIter = 0;
	for (let iter = 0; iter < 2000; iter++) {
		let maxDelta = 0;
		const next = z.map((zi, i) => {
			let [qr, qi] = evalPolyComplex(monic, zi);
			for (let j = 0; j < m; j++) {
				if (j === i) continue;
				const ar = zi[0] - z[j][0];
				const ai = zi[1] - z[j][1];
				const den = ar * ar + ai * ai || 1e-300;
				const nr = (qr * ar + qi * ai) / den;
				qi = (qi * ar - qr * ai) / den;
				qr = nr;
			}
			maxDelta = Math.max(maxDelta, Math.hypot(qr, qi) / (Math.hypot(zi[0], zi[1]) || 1e-300));
			return [zi[0] - qr, zi[1] - qi] as Complex;
		});
		z = next;
		if (maxDelta < bestDelta) {
			best = z;
			bestDelta = maxDelta;
			bestIter = iter;
		}
		if (maxDelta < 1e-15 || (bestDelta < 1e-2 && iter - bestIter > 100)) break;
	}
	z = best.map(([re, im]) => [re * radius, im * radius]);
	// 虚部がごく小さいものは実数の根にそろえる。幅は根の大きさとの比で決める（小さい根の実部・虚部まで 0 にしないように）
	for (const r of z) {
		const scale = Math.hypot(r[0], r[1]);
		if (Math.abs(r[1]) < 1e-7 * scale) r[1] = 0;
		if (Math.abs(r[0]) < 1e-12 * scale) r[0] = 0;
	}
	return roots.concat(z);
}

//#endregion

//#region 根の群

export type RootSide = 'left' | 'axis' | 'right';

/** 重根と共役の組をまとめた根。im は 0 以上で、共役の組なら count は両方を合わせた数 */
export type RootGroup = { re: number; im: number; count: number; side: RootSide };

export type Stability = 'stable' | 'marginal' | 'unstable';

/** 係数の丸めの誤差の幅（ε の何倍まで、同じ多項式とみなすか） */
const COEF_TOL = 300 * Number.EPSILON;
/**
 * 根を虚軸・実軸の上に寄せるときの幅。ほんとうに軸の上にある根では、掛け算で展開した係数の誤差は ε ほどなので、狭く取る
 * （広いと、弱い減衰の共振が近くに並ぶ系まで虚軸の上になる）
 */
const AXIS_TOL = 16 * Number.EPSILON;

/** tol は re・im の誤差の幅（共役の組を探すときに使う） */
type RootCluster = { re: number; im: number; count: number; tol: number };

/** 二項係数の表（途中の計算の次数の上限まで） */
const BINOMIAL: number[][] = [];
for (let i = 0; i <= MAX_WORK_DEGREE; i++) {
	BINOMIAL.push(Array.from({ length: i + 1 }, (_, k) => k === 0 || k === i ? 1 : BINOMIAL[i - 1][k - 1] + BINOMIAL[i - 1][k]));
}

/** p を c のまわりで展開したときの (s − c)^k の係数と、その計算に出てくる項の大きさの和（size は係数の大きさ） */
function taylorAt(p: Poly, size: Poly, c: Complex, k: number): { value: Complex; scale: number } {
	const r = Math.hypot(c[0], c[1]);
	let re = 0;
	let im = 0;
	let scale = 0;
	for (let i = p.length - 1; i >= k; i--) {
		const nr = re * c[0] - im * c[1] + BINOMIAL[i][k] * p[i];
		im = re * c[1] + im * c[0];
		re = nr;
		scale = scale * r + BINOMIAL[i][k] * size[i];
	}
	return { value: [re, im], scale };
}

/**
 * m 重根 c が、係数の丸めの誤差で動く幅。(m − 1) 階微分の根としての動きを、c での展開の m 次から先の係数のどれか 1 つだけで見積もり、いちばん小さいものを取る
 * （近い根が集まると m 次の係数が 0 に近づき、1 次の見積もり（誤差 ÷ 傾き）だけでは実際の動きよりずっと大きくなる）
 */
function centerTolerance(p: Poly, size: Poly, c: Complex, m: number): number {
	const error = COEF_TOL * taylorAt(p, size, c, m - 1).scale;
	let tol = Infinity;
	for (let k = m; k < p.length; k++) {
		const t = Math.hypot(...taylorAt(p, size, c, k).value);
		if (t > 0) tol = Math.min(tol, (error / (BINOMIAL[k][m - 1] * t)) ** (1 / (k - m + 1)));
	}
	return Number.isFinite(tol) ? tol : 0;
}

/** p は c に m 重根を持つとみなせるか。c での展開の 0〜m−1 次の係数が、どれも項の大きさの和の tol 倍に入るかを見る */
function isRootAt(p: Poly, size: Poly, c: Complex, m: number, tol: number): boolean {
	for (let k = 0; k < m; k++) {
		const { value, scale } = taylorAt(p, size, c, k);
		if (!(Math.hypot(...value) <= tol * scale)) return false;
	}
	return true;
}

/**
 * start のそばに p の m 重根があれば、その位置を返す。
 * (m − 1) 階微分の根までニュートン法で動かし、そこでの展開の 0〜m−1 次の係数がどれも丸めの誤差の幅に入るかを見る
 */
function multipleRootNear(p: Poly, size: Poly, start: Complex, m: number, reach: number): Complex | null {
	let c = start;
	for (let iter = 0; iter < 8; iter++) {
		const [fr, fi] = taylorAt(p, size, c, m - 1).value;
		const [gr, gi] = taylorAt(p, size, c, m).value;
		const d = m * (gr * gr + gi * gi);
		if (!(d > 0)) return null;
		const step: Complex = [(fr * gr + fi * gi) / d, (fi * gr - fr * gi) / d];
		c = [c[0] - step[0], c[1] - step[1]];
		if (Math.hypot(...step) < 1e-15 * Math.hypot(...c)) break;
	}
	if (!(Math.hypot(c[0] - start[0], c[1] - start[1]) <= reach)) return null;
	return isRootAt(p, size, c, m, COEF_TOL) ? c : null;
}

/**
 * 多項式 p の根を、重根と共役の組にまとめる（実部の大きい順）。
 * 重根は数値の計算で少しずれた根に割れるので、近い根の集まりごとに、p が本当にそこで重根を持つかを係数から確かめる。
 * 虚軸・実軸の上かどうかは、係数の丸めの誤差で動く幅のうちに軸があり、軸の上へ動かした点も p の根と言えるかで決める
 * （幅を見ないと、(s + 1)(s² + 2s + 10) のように実部が同じ別の根がある所へ寄せてしまう）。
 * size は係数の大きさ。2 つの多項式の和で、打ち消し合いのある p なら、足す前の大きさの和を渡す
 */
export function groupPolyRoots(p: Poly, roots: Complex[] = polyRoots(p), size: Poly = p.map(Math.abs)): RootGroup[] {
	const clusters: RootCluster[] = [];
	// 原点の根は、係数の低い次数が 0 なので正確に分かる
	const zeros = roots.length > 0 ? Math.max(0, p.findIndex(c => c !== 0)) : 0;
	if (zeros > 0) clusters.push({ re: 0, im: 0, count: zeros, tol: 0 });
	const q = p.slice(zeros);
	const qSize = size.slice(zeros);
	let rest = [...roots].sort((a, b) => Math.hypot(...a) - Math.hypot(...b)).slice(zeros);

	// p は実係数なので、正しく求まった根なら共役の相手がある。相手の無い根は、丸めの誤差で散ったもの
	const scattered = (r: Complex) => !roots.some(o => Math.hypot(o[0] - r[0], o[1] + r[1]) <= 1e-9 * Math.hypot(...r));
	for (let m = rest.length; m > 1; m--) {
		for (let i = 0; i < rest.length && rest.length >= m;) {
			const [x, y] = rest[i];
			const near = [...rest].sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y));
			const members = near.slice(0, m);
			const mean: Complex = [members.reduce((s, r) => s + r[0], 0) / m, members.reduce((s, r) => s + r[1], 0) / m];
			const dist = Math.hypot(...mean);
			const radius = Math.max(...members.map(r => Math.hypot(r[0] - mean[0], r[1] - mean[1])));
			// m 重根は丸めの誤差 ε で ε^(1/m) ほどの幅に割れる
			const width = Number.EPSILON ** (1 / m) * dist;
			let found: RootCluster | null = null;
			const reach = Math.max(1e-5 * dist, 30 * width);
			if (radius <= reach) {
				const onReal = Math.abs(mean[1]) <= radius;
				const c = (onReal ? multipleRootNear(q, qSize, [mean[0], 0], m, reach) : null) ?? multipleRootNear(q, qSize, mean, m, reach);
				if (c != null) {
					found = { re: c[0], im: c[1], count: m, tol: centerTolerance(q, qSize, c, m) };
				} else if (radius <= Math.max(1e-6 * dist, 5 * width) && members.some(scattered)) {
					// 重根ではないが、近すぎて倍精度では 1 つずつに分けられないもの
					found = { re: mean[0], im: onReal ? 0 : mean[1], count: m, tol: radius / 2 };
				}
			}
			if (found != null) {
				clusters.push(found);
				rest = near.slice(m);
				i = 0;
			} else {
				i++;
			}
		}
	}
	for (const r of rest) clusters.push({ re: r[0], im: r[1], count: 1, tol: centerTolerance(q, qSize, r, 1) });
	for (const c of clusters) {
		if (c.re !== 0 && Math.abs(c.re) <= c.tol && isRootAt(q, qSize, [0, c.im], c.count, AXIS_TOL)) c.re = 0;
		if (c.im !== 0 && Math.abs(c.im) <= c.tol && isRootAt(q, qSize, [c.re, 0], c.count, AXIS_TOL)) c.im = 0;
	}

	// 共役の負の側の群は、いちばん近い正の側の群に足す。写しの無いものは捨てずに残す
	const list = clusters.filter(c => c.im >= 0);
	for (const c of clusters.filter(k => k.im < 0)) {
		const dist = (k: RootCluster) => Math.hypot(k.re - c.re, k.im + c.im);
		const pair = list.filter(k => k.im > 0 && dist(k) <= 1e-6 * Math.hypot(c.re, c.im) + 2 * (k.tol + c.tol)).sort((a, b) => dist(a) - dist(b)).at(0);
		if (pair == null) list.push({ ...c, im: -c.im });
		else pair.count += c.count;
	}
	return list
		.map(({ re, im, count }): RootGroup => ({ re, im, count, side: re === 0 ? 'axis' : re < 0 ? 'left' : 'right' }))
		.sort((a, b) => b.re - a.re || a.im - b.im);
}

/** 群を、重複度の数だけ並べた根に戻す */
export function expandRootGroups(groups: { re: number; im: number; count: number }[]): Complex[] {
	return groups.flatMap(({ re, im, count }) => Array.from({ length: count }, (_, i): Complex => [re, i % 2 === 0 ? im : -im]));
}

/** 虚軸の上の重根か。実数の根の群は count が重複度、複素の組の群は count / 2 が重複度 */
export function isRepeatedAxis(g: RootGroup): boolean {
	return g.side === 'axis' && g.count > (g.im === 0 ? 1 : 2);
}

/** 極の位置で決まる安定性。虚軸の上の極は、単根なら安定限界、重根なら応答が t や t·sin のように伸びるので不安定 */
export function stabilityOf(poles: RootGroup[]): Stability {
	if (poles.some(g => g.side === 'right' || isRepeatedAxis(g))) return 'unstable';
	return poles.some(g => g.side === 'axis') ? 'marginal' : 'stable';
}

/** 単位フィードバックの閉ループの極（分母 + 分子 の根） */
export function closedLoopPoles(tf: TransferFunction): RootGroup[] {
	const p = addPolyClean(tf.den, tf.num);
	return groupPolyRoots(p, polyRoots(p), p.map((_, i) => Math.abs(tf.den[i] ?? 0) + Math.abs(tf.num[i] ?? 0)));
}

//#endregion

//#region 有理式と構文解析

type Rational = { num: Poly; den: Poly };

function ratAdd(a: Rational, b: Rational, sign: 1 | -1): Rational {
	const bn = sign === 1 ? b.num : scalePoly(b.num, -1);
	if (a.den.length === 1 && b.den.length === 1) {
		// 分母が定数どうしなら掛け合わせない（次数を増やさない）
		return { num: addPolyClean(scalePoly(a.num, b.den[0]), scalePoly(bn, a.den[0])), den: [a.den[0] * b.den[0]] };
	}
	if (a.den.length === b.den.length && a.den.every((c, i) => c === b.den[i])) {
		return { num: addPolyClean(a.num, bn), den: a.den };
	}
	return { num: addPolyClean(mulPoly(a.num, b.den), mulPoly(bn, a.den)), den: mulPoly(a.den, b.den) };
}

function ratMul(a: Rational, b: Rational): Rational {
	return { num: mulPoly(a.num, b.num), den: mulPoly(a.den, b.den) };
}

function ratDiv(a: Rational, b: Rational): Rational {
	if (isZeroPoly(b.num)) throw new ControlError('zeroDenominator');
	return { num: mulPoly(a.num, b.den), den: mulPoly(a.den, b.num) };
}

function ratPow(a: Rational, n: number): Rational {
	const base = n < 0 ? ratDiv({ num: [1], den: [1] }, a) : a;
	let result: Rational = { num: [1], den: [1] };
	for (let i = 0; i < Math.abs(n); i++) result = ratMul(result, base);
	return result;
}

type Token = { kind: 'num'; value: number } | { kind: 's' } | { kind: 'op'; op: '+' | '-' | '*' | '/' | '^' | '(' | ')' };

const NUMBER = /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]{1,3})?/i;

function tokenize(src: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;
	while (i < src.length) {
		const ch = src[i];
		if (/\s/.test(ch)) {
			i++;
			continue;
		}
		if (ch === 's' || ch === 'S') {
			tokens.push({ kind: 's' });
			i++;
			continue;
		}
		if ('+-*/^()'.includes(ch)) {
			tokens.push({ kind: 'op', op: ch as '+' });
			i++;
			continue;
		}
		// 掛け算の記号の書き換え（· と × と −）
		if (ch === '·' || ch === '×') {
			tokens.push({ kind: 'op', op: '*' });
			i++;
			continue;
		}
		if (ch === '−') {
			tokens.push({ kind: 'op', op: '-' });
			i++;
			continue;
		}
		const m = NUMBER.exec(src.slice(i));
		if (m == null) throw new ControlError('syntax');
		const value = Number(m[0]);
		if (!Number.isFinite(value) || value > MAX_ABS) throw new ControlError('syntax');
		tokens.push({ kind: 'num', value });
		i += m[0].length;
	}
	return tokens;
}

/** `(s+1)/(s^2+2s+10)` のような式を伝達関数にする。読めなければ ControlError */
export function parseTransferFunction(src: string): TransferFunction {
	if (src.length === 0 || src.length > MAX_SOURCE_LENGTH) throw new ControlError('syntax');
	const tokens = tokenize(src);
	let pos = 0;
	let depth = 0;

	const peek = () => tokens.at(pos);
	const isOp = (t: Token | undefined, op: string) => t?.kind === 'op' && t.op === op;

	function expr(): Rational {
		let left = term();
		for (;;) {
			const t = peek();
			if (isOp(t, '+') || isOp(t, '-')) {
				pos++;
				left = ratAdd(left, term(), isOp(t, '+') ? 1 : -1);
			} else {
				return left;
			}
		}
	}

	function term(): Rational {
		let left = factor();
		for (;;) {
			const t = peek();
			if (isOp(t, '*')) {
				pos++;
				left = ratMul(left, factor());
			} else if (isOp(t, '/')) {
				pos++;
				left = ratDiv(left, factor());
			} else {
				return left;
			}
		}
	}

	// 掛け算の省略（2s、s(s+1)、(s+1)(s+2)）は * と / より強く結ぶ。1/s(s+1) は 1/(s(s+1)) と読む。
	// 省略できるのは s か括弧の前だけ（2 3 のような数の並びは受けない）
	function factor(): Rational {
		let left = unary();
		for (;;) {
			const t = peek();
			if (t?.kind === 's' || isOp(t, '(')) {
				left = ratMul(left, power());
			} else {
				return left;
			}
		}
	}

	function unary(): Rational {
		const t = peek();
		if (isOp(t, '-')) {
			pos++;
			const v = unary();
			return { num: scalePoly(v.num, -1), den: v.den };
		}
		if (isOp(t, '+')) {
			pos++;
			return unary();
		}
		return power();
	}

	function power(): Rational {
		const base = primary();
		if (!isOp(peek(), '^')) return base;
		pos++;
		// 指数は整数だけ（符号と括弧は付けてよい）
		let sign = 1;
		let paren = false;
		if (isOp(peek(), '(')) {
			paren = true;
			pos++;
		}
		if (isOp(peek(), '-')) {
			sign = -1;
			pos++;
		}
		const t = peek();
		if (t?.kind !== 'num' || !Number.isInteger(t.value) || t.value > MAX_WORK_DEGREE) throw new ControlError('syntax');
		pos++;
		if (paren) {
			if (!isOp(peek(), ')')) throw new ControlError('syntax');
			pos++;
		}
		return ratPow(base, sign * t.value);
	}

	function primary(): Rational {
		const t = peek();
		if (t == null) throw new ControlError('syntax');
		if (t.kind === 'num') {
			pos++;
			return { num: [t.value], den: [1] };
		}
		if (t.kind === 's') {
			pos++;
			return { num: [0, 1], den: [1] };
		}
		if (t.op === '(') {
			pos++;
			if (++depth > 32) throw new ControlError('syntax');
			const v = expr();
			depth--;
			if (!isOp(peek(), ')')) throw new ControlError('syntax');
			pos++;
			return v;
		}
		throw new ControlError('syntax');
	}

	const result = expr();
	if (pos !== tokens.length) throw new ControlError('syntax');
	return normalizeTf(result);
}

/** 分母と分子に共通の s^k を外し、分母の最高次の係数を 1 にそろえる。次数の上限もここで見る */
export function normalizeTf({ num, den }: Rational): TransferFunction {
	let n = trimPoly(num);
	let d = trimPoly(den);
	if (isZeroPoly(d)) throw new ControlError('zeroDenominator');
	if (!isZeroPoly(n)) {
		while (n.length > 1 && d.length > 1 && n[0] === 0 && d[0] === 0) {
			n = n.slice(1);
			d = d.slice(1);
		}
	}
	const lead = d[d.length - 1];
	n = n.map(c => c / lead);
	d = d.map(c => c / lead);
	if (d.length - 1 > MAX_DEGREE || n.length - 1 > MAX_DEGREE) throw new ControlError('degree');
	if (![...n, ...d].every(Number.isFinite)) throw new ControlError('syntax');
	return { num: n, den: d };
}

//#endregion

//#region MFM の中身

/**
 * 関数の中身を、式と `name=値` のつまみに分ける。
 * 例: `1/(s(s+1)) kp=2 ki=0.5` → expr `1/(s(s+1))`、options { kp: 2, ki: 0.5 }。
 * 知らない名前・数でない値・同じ名前が 2 回は null。
 */
export function splitControlSource(text: string, allowed: readonly string[]): { expr: string; options: Record<string, number> } | null {
	const exprParts: string[] = [];
	const options: Record<string, number> = {};
	for (const token of text.trim().split(/\s+/)) {
		const m = /^([a-z]+)=(.*)$/i.exec(token);
		if (m == null) {
			exprParts.push(token);
			continue;
		}
		const key = m[1].toLowerCase();
		if (!allowed.includes(key) || key in options) return null;
		if (!/^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]{1,3})?$/i.test(m[2])) return null;
		const value = Number(m[2]);
		if (!Number.isFinite(value) || Math.abs(value) > MAX_ABS) return null;
		options[key] = value;
	}
	const expr = exprParts.join(' ');
	if (expr === '') return null;
	return { expr, options };
}

//#endregion

//#region 周波数の応答

export type BodePoint = { w: number; gainDb: number; phaseDeg: number };

export type BodeResult = {
	points: BodePoint[];
	/** ゲイン交差（0 dB）の角周波数と位相余裕（度）。交差しなければ null */
	phaseMargin: { w: number; deg: number } | null;
	/** 位相交差（−180°）の角周波数とゲイン余裕（dB）。交差しなければ null */
	gainMargin: { w: number; db: number } | null;
	/** ゲインの山（両側より高い所）のうちいちばん高いもの。山が無ければ null。虚軸の上の極なら db は ∞ */
	peak: { w: number; db: number } | null;
};

/** 根の大きさから、見る周波数の範囲（10 の何乗から何乗まで）を決める */
export function autoFrequencyRange(tf: TransferFunction): [number, number] {
	const mags = [...polyRoots(tf.num), ...polyRoots(tf.den)].map(([r, i]) => Math.hypot(r, i)).filter(m => m > 1e-9);
	if (mags.length === 0) return [-2, 2];
	// 根が 10 のべきちょうどのとき、丸めの誤差で 1 桁ずれないようにする
	let lo = Math.floor(Math.log10(Math.min(...mags)) + 1e-6) - 1;
	let hi = Math.ceil(Math.log10(Math.max(...mags)) - 1e-6) + 1;
	if (hi - lo < 3) {
		lo -= 1;
		hi += 1;
	}
	if (hi - lo > 8) lo = hi - 8;
	return [lo, hi];
}

/** 虚軸の上の極・零点（減衰 0）の近くで、いちばん近づける幅（ω に対する割合） */
const AXIS_GAP = 1e-4;

/** 虚軸の上の共役の根か（ω に対する実部の割合が、計算の誤差の幅の中） */
function isUndamped([re, im]: Complex): boolean {
	return im > 0 && Math.abs(re) <= 1e-7 * im;
}

/**
 * 周波数の標本。対数で等間隔の samples 個に、減衰の小さい共役の極・零点の近くの点を足す（小さい順）。
 * 共振の山と谷の幅は根の実部の大きさ σ ほどで、ζ が 0.01 を切ると等間隔の点のあいだに落ちる。
 * |G| は (ω − ωd)/σ の関数に近いので、ω = ωd + σ·tan(φ/2) を φ の等間隔で置く（ナイキスト線図の円もなめらかになる）
 */
export function frequencySamples(tf: TransferFunction, [lo, hi]: [number, number], samples: number, roots: Complex[] = [...polyRoots(tf.num), ...polyRoots(tf.den)]): number[] {
	const axis = roots.filter(isUndamped).map(([, im]) => im);
	// 虚軸の上の根の真上（|G| が 0 か ∞、位相が決まらない）に当たる点は使わない
	const ws = Array.from({ length: samples }, (_, i) => 10 ** (lo + (hi - lo) * i / (samples - 1)))
		.filter(w => axis.every(im => Math.abs(w - im) > 0.5 * AXIS_GAP * im));
	const step = Math.LN10 * (hi - lo) / (samples - 1);
	const extra: number[] = [];
	for (const root of roots) {
		const [re, im] = root;
		if (im <= 0) continue;
		const undamped = isUndamped(root);
		const sigma = undamped ? AXIS_GAP * im : Math.abs(re);
		const at = (n: number) => sigma * Math.tan(n * Math.PI / 48);
		// 等間隔の点のほうが細かければ足さない
		if (at(1) >= step * im) continue;
		// 2 次の系の |G| が最大になる ω は √(ωd² − σ²)。虚軸の上の根では |G| が 0 か ∞ なので、真上には置かない
		if (!undamped) extra.push(im, Math.sqrt(im * im - re * re));
		const offsets = Array.from({ length: 23 }, (_, i) => at(i + 1)).filter(d => !undamped || d >= sigma);
		for (let d = 2 * at(23); d < step * im; d *= 2) offsets.push(d);
		for (const d of offsets) extra.push(im - d, im + d);
	}
	const min = ws[0];
	const max = ws[ws.length - 1];
	return [...ws, ...extra.filter(w => w > min && w < max)].sort((a, b) => a - b);
}

/** ゲインの山のうちいちばん高いもの。計算の誤差で波打つだけの所（両側との差が 0.01 dB まで）は除く */
function gainPeak(points: BodePoint[], poles: Complex[]): BodeResult['peak'] {
	let peak: BodeResult['peak'] = null;
	for (let i = 1; i + 1 < points.length; i++) {
		const db = points[i].gainDb;
		if (!(db > points[i - 1].gainDb && db >= points[i + 1].gainDb) || (peak != null && db <= peak.db)) continue;
		// 自分より高い点に当たるまでの、両側のいちばん低い所
		const floor = (dir: 1 | -1) => {
			let low = db;
			for (let j = i + dir; j >= 0 && j < points.length && points[j].gainDb <= db; j += dir) low = Math.min(low, points[j].gainDb);
			return low;
		};
		if (db - Math.max(floor(1), floor(-1)) > 0.01) peak = { w: points[i].w, db };
	}
	if (peak == null) return null;
	const w = peak.w;
	const axis = poles.find(p => isUndamped(p) && Math.abs(w - p[1]) <= 2 * AXIS_GAP * p[1]);
	return axis == null ? peak : { w: axis[1], db: Infinity };
}

/** 180° の整数倍に、丸めの誤差の幅で近い位相をその値にそろえる（ずっと −180° の系で、誤差の行き来を交差と数えないように） */
function snapHalfTurn(deg: number): number {
	const near = Math.round(deg / 180) * 180;
	return Math.abs(deg - near) < 1e-9 ? near : deg;
}

/** 余裕を探すとき、0 dB・−180° の線の上とみなす幅。ω → 0 や ω → ∞ で線に近づくだけの系を、丸めの誤差で交差と数えないように */
const LINE_TOL = 1e-9;

/** 余裕を探す角周波数の範囲の限り（10 の何乗か） */
const MARGIN_DECADES = 30;

/**
 * 余裕を探すための周波数の標本（小さい順）。描く範囲によらず、0 dB と −180° の交差を全部挟むように取る。
 * 根の 1 桁外までは細かく、その外はゲインも位相も漸近線に沿うので、漸近線が 0 dB を切る所の先まで粗く取る
 */
function marginSamples(tf: TransferFunction, roots: RootGroup[]): number[] {
	const mags = roots.map(r => Math.log10(Math.hypot(r.re, r.im))).filter(Number.isFinite);
	const lo = mags.length > 0 ? Math.min(...mags) - 1 : -1;
	const hi = mags.length > 0 ? Math.max(...mags) + 1 : 1;
	// 低い側の漸近線は |num_i/den_j| ω^(i−j)（i・j は 0 でないいちばん低い次数）、高い側は最高次の項の比
	const i0 = tf.num.findIndex(c => c !== 0);
	const j0 = tf.den.findIndex(c => c !== 0);
	const i1 = tf.num.length - 1;
	const j1 = tf.den.length - 1;
	if (i0 < 0) return [];
	const zeroDb = (i: number, j: number) => i === j ? [] : [Math.log10(Math.abs(tf.num[i] / tf.den[j])) / (j - i)];
	const from = Math.max(-MARGIN_DECADES, Math.min(lo - 4, ...zeroDb(i0, j0).map(v => v - 1)));
	const to = Math.min(MARGIN_DECADES, Math.max(hi + 4, ...zeroDb(i1, j1).map(v => v + 1)));
	const points = roots.map(({ re, im }): Complex => [re, im]);
	const ws = frequencySamples(tf, [lo, hi], Math.ceil((hi - lo) * 100) + 1, points);
	for (let d = from; d < lo; d += 0.05) ws.push(10 ** d);
	for (let d = to; d > hi; d -= 0.05) ws.push(10 ** d);
	// 虚軸の上の根のすぐ両側（弱い共振は、根から 0.01% も離れない所で 0 dB を切る）
	for (const [, im] of points.filter(isUndamped)) {
		for (const gap of [1e-13, 1e-11, 1e-9, 1e-7, 1e-5]) ws.push(im * (1 - gap), im * (1 + gap));
	}
	return ws.sort((a, b) => a - b);
}

/**
 * 位相を足し合わせる零点と極。虚軸の上で打ち消し合う組は除く（G/(1 + G) では分子と分母に同じ s² + ω² が残り、
 * 丸めの誤差でずれた 2 つの根のすき間で位相が 180° 跳ぶので、そこを交差と数えないように）。
 * 共役の組が片寄ってまとまったとき（虚部が正の群の数が奇数）は、まとめる前の根を使う
 */
function phaseRoots(tf: TransferFunction, zeroGroups: RootGroup[], poleGroups: RootGroup[]): [Complex[], Complex[]] {
	const zeros = zeroGroups.map(g => ({ ...g }));
	const poles = poleGroups.map(g => ({ ...g }));
	for (const z of zeros) {
		for (const p of poles) {
			if (z.side !== 'axis' || p.side !== 'axis' || z.im === 0 || p.im === 0 || Math.abs(z.im - p.im) > 1e-9 * p.im) continue;
			const n = Math.min(z.count, p.count);
			z.count -= n;
			p.count -= n;
		}
	}
	const uneven = (groups: RootGroup[]) => groups.some(g => g.im > 0 && g.count % 2 === 1);
	return [
		uneven(zeroGroups) ? polyRoots(tf.num) : expandRootGroups(zeros),
		uneven(poleGroups) ? polyRoots(tf.den) : expandRootGroups(poles),
	];
}

/**
 * ボード線図。位相は根ごとの角度の和で出す（鋭い共振でも、隣の点との比べ方で 360° 飛ばない）。
 * 係数が負なら −180° から数える。余裕は描く範囲の外の交差も探し、2 つ以上あるときは 0 dB・0° にいちばん近いもの。
 */
export function bode(tf: TransferFunction, decades: [number, number], samples = 400): BodeResult {
	// 割れた重根のまま足すと、±a の重根で打ち消し合うはずの角度が残るので、群にまとめた根を使う
	const zeroGroups = groupPolyRoots(tf.num);
	const poleGroups = groupPolyRoots(tf.den);
	const [zeros, poles] = phaseRoots(tf, zeroGroups, poleGroups);
	const k = tf.num[tf.num.length - 1] / tf.den[tf.den.length - 1];
	const base = k < 0 ? -180 : 0;
	// 根 r から見た jω の向き（度）。右半面の根は、jω が真横を過ぎる所で 360° 跳ぶ
	const angle = (w: number, [re, im]: Complex) => Math.atan2(w - im, 0 - re) * 180 / Math.PI;
	// 跳ばない数え方（360° の整数倍だけ違う）。余裕を探すときは、跳びのそばの交差を見落とさないようにこちらを使う
	const smoothAngle = (w: number, r: Complex) => r[0] > 0 ? 180 - Math.atan((w - r[1]) / r[0]) * 180 / Math.PI : angle(w, r);
	const pointAt = (w: number, angleOf: typeof angle): BodePoint => {
		const [nr, ni] = evalPolyComplex(tf.num, [0, w]);
		const [dr, di] = evalPolyComplex(tf.den, [0, w]);
		let phase = base;
		for (const r of zeros) phase += angleOf(w, r);
		for (const r of poles) phase -= angleOf(w, r);
		return { w, gainDb: 20 * Math.log10(Math.hypot(nr, ni) / Math.hypot(dr, di)), phaseDeg: snapHalfTurn(phase) };
	};
	const points = frequencySamples(tf, decades, samples).map(w => pointAt(w, angle));
	const at = (w: number) => pointAt(w, smoothAngle);
	// 線をまたぐ所を、式そのものの二分法で詰める（ゲインの傾きが急な共振の近くでは、直線の補間だと余裕が 1 割ほどずれる）
	const crossing = (a: BodePoint, b: BodePoint, value: (p: BodePoint) => number): BodePoint => {
		const above = value(a) >= 0;
		let [lo, hi] = [a.w, b.w];
		for (let i = 0; i < 50; i++) {
			const mid = Math.sqrt(lo * hi);
			if (value(at(mid)) >= 0 === above) lo = mid; else hi = mid;
		}
		return at(Math.sqrt(lo * hi));
	};
	const search = marginSamples(tf, [...zeroGroups, ...poleGroups]).map(at);

	// ゲイン交差。0 dB の上の点は飛ばして、上から下・下から上へ抜けた所だけを見る
	let phaseMargin: BodeResult['phaseMargin'] = null;
	const offZeroDb = search.filter(p => Math.abs(p.gainDb) > LINE_TOL);
	for (let i = 0; i + 1 < offZeroDb.length; i++) {
		const a = offZeroDb[i];
		const b = offZeroDb[i + 1];
		if ((a.gainDb > 0) === (b.gainDb > 0)) continue;
		const { w, phaseDeg } = crossing(a, b, p => p.gainDb);
		// 余裕は −180° からの差を (−180, 180] にそろえたもの
		const deg = 180 - ((-phaseDeg % 360) + 360) % 360;
		if (phaseMargin == null || Math.abs(deg) < Math.abs(phaseMargin.deg)) phaseMargin = { w, deg };
	}

	let gainMargin: BodeResult['gainMargin'] = null;
	// ω = 0 で G が負の実数なら、そこも位相が −180° の点（K/(s² − a) のように、位相がずっと −180° の系はここだけ）
	const dc = tf.den[0] !== 0 ? tf.num[0] / tf.den[0] : 0;
	if (dc < 0 && Number.isFinite(dc)) gainMargin = { w: 0, db: -20 * Math.log10(-dc) };
	const openLoopRhp = poleGroups.some(g => g.side === 'right');
	// 位相交差。−180° + 360°k の線の上の点は飛ばして、またいだ所だけを見る
	const turns = (p: BodePoint) => (p.phaseDeg + 180) / 360;
	const offHalfTurn = search.filter(p => !Number.isInteger(turns(p)));
	for (let i = 0; i + 1 < offHalfTurn.length; i++) {
		const a = offHalfTurn[i];
		const b = offHalfTurn[i + 1];
		const ka = Math.floor(turns(a));
		const kb = Math.floor(turns(b));
		if (ka === kb) continue;
		const line = -180 + 360 * Math.max(ka, kb);
		const { w, gainDb } = crossing(a, b, p => p.phaseDeg - line);
		// 虚軸の上の極では位相が跳び、ゲインは ∞ になる（どんなに小さいゲインでも不安定）。虚軸の上の零点は 0 なので余裕に数えない
		const jump = Math.abs(at(w * (1 + 1e-9)).phaseDeg - at(w * (1 - 1e-9)).phaseDeg) > 90;
		const atPole = jump && poles.some(p => isUndamped(p) && Math.abs(w - p[1]) <= 2 * AXIS_GAP * p[1]);
		if (jump && !atPole) continue;
		// 閉ループがちょうど安定限界の系は、位相を線にそろえる幅の分だけ 0 dB からずれる
		const db = atPole ? -Infinity : Math.abs(gainDb) < 1e-8 ? 0 : -gainDb;
		if (Number.isNaN(db)) continue;
		// 開ループの極が右半面に無ければ、−∞ はどんなに小さいゲインでも不安定ということなので、ほかの交差より先に出す
		if (atPole && !openLoopRhp) {
			gainMargin = { w, db };
			break;
		}
		if (gainMargin == null || Math.abs(db) < Math.abs(gainMargin.db)) gainMargin = { w, db };
	}
	return { points, phaseMargin, gainMargin, peak: gainPeak(points, poles) };
}

//#endregion

//#region 時間の応答

export type StepResult = {
	/** [時刻, 出力] */
	points: [number, number][];
	/** 極の実部がすべて負 */
	stable: boolean;
	/** 極の位置で決まる安定性（虚軸の上の単根だけなら安定限界） */
	stability: Stability;
	/** 安定なときの最終値（T(0)） */
	finalValue: number | null;
	/** 10% → 90% の時間 */
	riseTime: number | null;
	/** 行き過ぎ量（最終値に対する %）。行き過ぎなければ 0 */
	overshoot: number | null;
	/** ±2% に収まる時間 */
	settlingTime: number | null;
	/** 発散して途中で打ち切った */
	diverged: boolean;
};

export function isStable(den: Poly): boolean {
	return stabilityOf(groupPolyRoots(den)) === 'stable';
}

/** 極から、ステップの応答を見る時間の長さを決める */
export function autoTimeSpan(tf: TransferFunction): number {
	const poles = polyRoots(tf.den);
	if (poles.length === 0) return 1;
	const stable = isStable(tf.den) && poles.every(([re]) => re < 0);
	const fastest = Math.max(...poles.map(([re, im]) => Math.hypot(re, im)), 1e-3);
	if (stable) {
		const slowest = Math.min(...poles.map(([re]) => -re));
		// 遅い極と速い極が離れていると、6/遅い極 の時間を速い極に合わせた刻みで解くと計算の上限を超える。
		// 上限に収まる長さまで縮める（整定しきらなければ「見ている時間の中では整定しない」と出る）
		return Math.min(clampSpan(6 / slowest), maxAutoSpan(fastest));
	}
	return Math.min(clampSpan(10 / fastest), maxAutoSpan(fastest));
}

/** stepResponse の刻み（0.5/|λ|max）で MAX_STEPS に収まる長さ */
function maxAutoSpan(fastest: number): number {
	return 0.99 * MAX_STEPS * 0.5 / Math.max(fastest, 1e-9);
}

function clampSpan(t: number): number {
	return Math.min(1e4, Math.max(1e-3, t));
}

/**
 * 単位ステップの応答。可制御正準形の状態空間に直して、4 次のルンゲ・クッタで解く。
 * 分子の次数が分母より大きいもの（プロパーでない）は ControlError('improper')。
 */
export function stepResponse(tf: TransferFunction, tEnd: number, maxPoints = 600): StepResult {
	const n = tf.den.length - 1;
	if (tf.num.length - 1 > n) throw new ControlError('improper');
	const a = tf.den.slice(0, n); // 分母は最高次が 1 にそろえてある
	let num = tf.num.slice();
	// 分子と分母の次数が同じなら、直達の項 D を外に出す
	let feed = 0;
	if (num.length - 1 === n) {
		feed = num[n];
		num = num.map((c, i) => c - feed * tf.den[i]).slice(0, n);
	}
	const c = Array.from({ length: n }, (_, i) => num[i] ?? 0);

	const poles = polyRoots(tf.den);
	const stability = stabilityOf(groupPolyRoots(tf.den, poles));
	const stable = stability === 'stable';
	const fastest = Math.max(...poles.map(([re, im]) => Math.hypot(re, im)), 1e-9);
	// RK4 が安定に回るステップ（|λ|·dt が小さい）と、点の数の両方を満たす
	const dt = Math.min(tEnd / 2000, 0.5 / fastest);
	const steps = Math.ceil(tEnd / dt);
	if (steps > MAX_STEPS) throw new ControlError('tooHeavy');

	const output = (x: number[]) => {
		let y = feed;
		for (let i = 0; i < n; i++) y += c[i] * x[i];
		return y;
	};
	// x' = A x + B u（A は可制御正準形、u = 1）
	const deriv = (x: number[], out: number[]) => {
		for (let i = 0; i < n - 1; i++) out[i] = x[i + 1];
		if (n > 0) {
			let s = 1;
			for (let i = 0; i < n; i++) s -= a[i] * x[i];
			out[n - 1] = s;
		}
	};

	const x = new Array<number>(n).fill(0);
	const k1 = new Array<number>(n).fill(0);
	const k2 = new Array<number>(n).fill(0);
	const k3 = new Array<number>(n).fill(0);
	const k4 = new Array<number>(n).fill(0);
	const tmp = new Array<number>(n).fill(0);
	const every = Math.max(1, Math.floor(steps / maxPoints));
	const points: [number, number][] = [[0, output(x)]];
	// 最終値（安定なら T(0)）。指標は間引く前の全ての刻みで数える（間引いた点では行き過ぎの山を外す）
	const fv = stable && Math.abs(tf.den[0]) > 0 ? tf.num[0] / tf.den[0] : null;
	const metric = fv != null && Math.abs(fv) > 1e-12;
	// 発散の判定は大きさの目安との比で（ゲインの大きい系を発散と見ない）
	const yRef = Math.max(1, Math.abs(feed), Math.abs(tf.den[0]) > 0 ? Math.abs(tf.num[0] / tf.den[0]) : 0);
	let diverged = false;
	let prevT = 0;
	let prevR = metric ? output(x) / fv! : 0;
	let peak = prevR;
	let prevR2 = prevR;
	let t10: number | null = metric && prevR >= 0.1 ? 0 : null;
	let t90: number | null = metric && prevR >= 0.9 ? 0 : null;
	// ±2% の外にいた最後の刻みの次の時刻（最後の刻みで外なら null）
	let lastOut: number | null = metric && Math.abs(prevR - 1) > 0.02 ? 0 : -1;
	let lastOutIsEnd = false;
	for (let s = 1; s <= steps; s++) {
		deriv(x, k1);
		for (let i = 0; i < n; i++) tmp[i] = x[i] + 0.5 * dt * k1[i];
		deriv(tmp, k2);
		for (let i = 0; i < n; i++) tmp[i] = x[i] + 0.5 * dt * k2[i];
		deriv(tmp, k3);
		for (let i = 0; i < n; i++) tmp[i] = x[i] + dt * k3[i];
		deriv(tmp, k4);
		for (let i = 0; i < n; i++) x[i] += (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
		const t = s * dt;
		const y = output(x);
		if (!Number.isFinite(y) || Math.abs(y) > 1e6 * yRef) {
			diverged = true;
			break;
		}
		if (metric) {
			const r = y / fv!;
			if (r > peak) peak = r;
			// 山の頂は刻みのあいだにあるので、3 点を通る放物線の頂で見る（1 刻みは最大で 0.5 rad ある）
			if (s > 1 && prevR > prevR2 && prevR >= r) peak = Math.max(peak, prevR - (r - prevR2) ** 2 / (8 * (r - 2 * prevR + prevR2)));
			if (t10 == null && prevR < 0.1 && r >= 0.1) t10 = prevT + (0.1 - prevR) / (r - prevR) * dt;
			if (t90 == null && prevR < 0.9 && r >= 0.9) t90 = prevT + (0.9 - prevR) / (r - prevR) * dt;
			if (Math.abs(r - 1) > 0.02) {
				lastOut = t;
				lastOutIsEnd = s === steps;
			}
			prevR2 = prevR;
			prevR = r;
			prevT = t;
		}
		if (s % every === 0 || s === steps) points.push([t, y]);
	}

	let finalValue: number | null = null;
	let riseTime: number | null = null;
	let overshoot: number | null = null;
	let settlingTime: number | null = null;
	if (stable && Math.abs(tf.den[0]) > 0) {
		finalValue = fv;
		if (metric) {
			riseTime = t10 != null && t90 != null ? t90 - t10 : null;
			overshoot = Math.max(0, (peak - 1) * 100);
			// 最後まで ±2% に入らなければ、見ている時間の中では整定していない。外にいた最後の刻みの次の刻みの時刻
			settlingTime = diverged || lastOutIsEnd ? null : lastOut! < 0 ? 0 : Math.min(lastOut! + dt, steps * dt);
		}
	}
	return { points, stable, stability, finalValue, riseTime, overshoot, settlingTime, diverged };
}

/**
 * PID の制御器 C(s) = Kp + Ki/s + Kd·s と植物 G(s) の、単位フィードバックの閉ループ T = CG / (1 + CG)。
 */
export function closedLoopPid(plant: TransferFunction, kp: number, ki: number, kd: number): TransferFunction {
	// Ki が 0 なら 1/s を掛けない（極と零点を原点に余計に作らない）
	const nc: Poly = ki === 0 ? trimPoly([kp, kd]) : trimPoly([ki, kp, kd]);
	const dc: Poly = ki === 0 ? [1] : [0, 1];
	const openNum = mulPoly(nc, plant.num);
	const openDen = mulPoly(dc, plant.den);
	return normalizeTf({ num: openNum, den: addPolyClean(openDen, openNum) });
}

//#endregion

//#region 表示

/** 式の表示（`s^2 + 2s + 10`）。係数は有効数字 4 桁。v は変数の名前（z 変換の式なら 'z'） */
export function formatPoly(p: Poly, v = 's'): string {
	const terms: string[] = [];
	for (let i = p.length - 1; i >= 0; i--) {
		const c = p[i];
		if (c === 0) continue;
		const abs = Math.abs(c);
		const coef = i > 0 && Math.abs(abs - 1) < 1e-12 ? '' : formatNumber(abs);
		const term = i === 0 ? '' : i === 1 ? v : `${v}^${i}`;
		const body = coef + term || '1';
		terms.push(terms.length === 0 ? (c < 0 ? `-${body}` : body) : `${c < 0 ? '-' : '+'} ${body}`);
	}
	return terms.length === 0 ? '0' : terms.join(' ');
}

export function formatNumber(v: number): string {
	if (v === 0) return '0';
	const abs = Math.abs(v);
	if (abs >= 1e5 || abs < 1e-3) return v.toExponential(2);
	return Number(v.toPrecision(4)).toString();
}

//#endregion
