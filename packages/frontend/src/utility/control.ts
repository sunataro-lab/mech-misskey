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
	const monic = q.map(c => c / lead);
	if (m === 1) {
		roots.push([-monic[0], 0]);
		return roots;
	}
	// 根の大きさの上限（コーシーの評価）で初期値の円の半径を決める
	const radius = 1 + Math.max(...monic.slice(0, m).map(Math.abs));
	let z: Complex[] = Array.from({ length: m }, (_, k) => {
		const angle = (2 * Math.PI * k) / m + 0.4;
		return [radius * Math.cos(angle), radius * Math.sin(angle)];
	});
	for (let iter = 0; iter < 2000; iter++) {
		let maxDelta = 0;
		const next = z.map((zi, i) => {
			const [vr, vi] = evalPolyComplex(monic, zi);
			let dr = 1;
			let di = 0;
			for (let j = 0; j < m; j++) {
				if (j === i) continue;
				const ar = zi[0] - z[j][0];
				const ai = zi[1] - z[j][1];
				const nr = dr * ar - di * ai;
				di = dr * ai + di * ar;
				dr = nr;
			}
			const den = dr * dr + di * di || 1e-300;
			const qr = (vr * dr + vi * di) / den;
			const qi = (vi * dr - vr * di) / den;
			maxDelta = Math.max(maxDelta, Math.hypot(qr, qi));
			return [zi[0] - qr, zi[1] - qi] as Complex;
		});
		z = next;
		if (maxDelta < 1e-14 * radius) break;
	}
	// 虚部がごく小さいものは実数の根にそろえる
	for (const r of z) {
		const scale = Math.max(1, Math.hypot(r[0], r[1]));
		if (Math.abs(r[1]) < 1e-7 * scale) r[1] = 0;
		if (Math.abs(r[0]) < 1e-12 * scale) r[0] = 0;
	}
	return roots.concat(z);
}

//#endregion

//#region 有理式と構文解析

type Rational = { num: Poly; den: Poly };

function ratAdd(a: Rational, b: Rational, sign: 1 | -1): Rational {
	const bn = sign === 1 ? b.num : scalePoly(b.num, -1);
	if (a.den.length === 1 && b.den.length === 1) {
		// 分母が定数どうしなら掛け合わせない（次数を増やさない）
		return { num: addPoly(scalePoly(a.num, b.den[0]), scalePoly(bn, a.den[0])), den: [a.den[0] * b.den[0]] };
	}
	if (a.den.length === b.den.length && a.den.every((c, i) => c === b.den[i])) {
		return { num: addPoly(a.num, bn), den: a.den };
	}
	return { num: addPoly(mulPoly(a.num, b.den), mulPoly(bn, a.den)), den: mulPoly(a.den, b.den) };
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
};

/** 根の大きさから、見る周波数の範囲（10 の何乗から何乗まで）を決める */
export function autoFrequencyRange(tf: TransferFunction): [number, number] {
	const mags = [...polyRoots(tf.num), ...polyRoots(tf.den)].map(([r, i]) => Math.hypot(r, i)).filter(m => m > 1e-9);
	if (mags.length === 0) return [-2, 2];
	let lo = Math.floor(Math.log10(Math.min(...mags))) - 1;
	let hi = Math.ceil(Math.log10(Math.max(...mags))) + 1;
	if (hi - lo < 3) {
		lo -= 1;
		hi += 1;
	}
	if (hi - lo > 8) lo = hi - 8;
	return [lo, hi];
}

/**
 * ボード線図。位相は根ごとの角度の和で出す（鋭い共振でも、隣の点との比べ方で 360° 飛ばない）。
 * 係数が負なら −180° から数える。
 */
export function bode(tf: TransferFunction, decades: [number, number], samples = 400): BodeResult {
	const zeros = polyRoots(tf.num);
	const poles = polyRoots(tf.den);
	const k = tf.num[tf.num.length - 1] / tf.den[tf.den.length - 1];
	const base = k < 0 ? -180 : 0;
	const points: BodePoint[] = [];
	for (let i = 0; i < samples; i++) {
		const w = 10 ** (decades[0] + ((decades[1] - decades[0]) * i) / (samples - 1));
		const [nr, ni] = evalPolyComplex(tf.num, [0, w]);
		const [dr, di] = evalPolyComplex(tf.den, [0, w]);
		const mag = Math.hypot(nr, ni) / Math.hypot(dr, di);
		let phase = base;
		for (const [zr, zi] of zeros) phase += Math.atan2(w - zi, -zr) * 180 / Math.PI;
		for (const [pr, pi] of poles) phase -= Math.atan2(w - pi, -pr) * 180 / Math.PI;
		points.push({ w, gainDb: 20 * Math.log10(mag), phaseDeg: phase });
	}

	let phaseMargin: BodeResult['phaseMargin'] = null;
	let gainMargin: BodeResult['gainMargin'] = null;
	for (let i = 0; i + 1 < points.length; i++) {
		const a = points[i];
		const b = points[i + 1];
		if (phaseMargin == null && Number.isFinite(a.gainDb) && Number.isFinite(b.gainDb) && (a.gainDb >= 0) !== (b.gainDb >= 0)) {
			const t = a.gainDb / (a.gainDb - b.gainDb);
			const w = 10 ** (Math.log10(a.w) + t * (Math.log10(b.w) - Math.log10(a.w)));
			const phase = a.phaseDeg + t * (b.phaseDeg - a.phaseDeg);
			// 余裕は −180° からの差を (−180, 180] にそろえたもの
			let deg = phase + 180;
			deg = ((deg + 180) % 360 + 360) % 360 - 180;
			phaseMargin = { w, deg };
		}
		if (gainMargin == null) {
			// −180° + 360°k の線をまたいだところ
			const ka = Math.floor((a.phaseDeg + 180) / 360);
			const kb = Math.floor((b.phaseDeg + 180) / 360);
			if (ka !== kb) {
				const line = -180 + 360 * Math.max(ka, kb);
				const t = (line - a.phaseDeg) / (b.phaseDeg - a.phaseDeg);
				const w = 10 ** (Math.log10(a.w) + t * (Math.log10(b.w) - Math.log10(a.w)));
				const db = a.gainDb + t * (b.gainDb - a.gainDb);
				if (Number.isFinite(db)) gainMargin = { w, db: -db };
			}
		}
	}
	return { points, phaseMargin, gainMargin };
}

//#endregion

//#region 時間の応答

export type StepResult = {
	/** [時刻, 出力] */
	points: [number, number][];
	/** 極の実部がすべて負 */
	stable: boolean;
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
	return polyRoots(den).every(([re, im]) => re < -1e-9 * Math.max(1, Math.hypot(re, im)));
}

/** 極から、ステップの応答を見る時間の長さを決める */
export function autoTimeSpan(tf: TransferFunction): number {
	const poles = polyRoots(tf.den);
	if (poles.length === 0) return 1;
	const stable = poles.every(([re]) => re < 0);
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
	const stable = poles.every(([re, im]) => re < -1e-9 * Math.max(1, Math.hypot(re, im)));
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
			if (t10 == null && prevR < 0.1 && r >= 0.1) t10 = prevT + (0.1 - prevR) / (r - prevR) * dt;
			if (t90 == null && prevR < 0.9 && r >= 0.9) t90 = prevT + (0.9 - prevR) / (r - prevR) * dt;
			if (Math.abs(r - 1) > 0.02) {
				lastOut = t;
				lastOutIsEnd = s === steps;
			}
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
	return { points, stable, finalValue, riseTime, overshoot, settlingTime, diverged };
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
	return normalizeTf({ num: openNum, den: addPoly(openDen, openNum) });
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
