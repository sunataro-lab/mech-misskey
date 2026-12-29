/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 信頼性工学の芯（Mech-Misskey で追加。mech.10）: ワイブル分布、系の信頼度（ブロック図）、MTBF と稼働率。
// 単位: 時間は書いた値のまま（h でも回数でもよい。MTBF・MTTR・t は同じ単位でそろえる）
//
// 式の出典と前提:
// - ワイブル分布 F(t) = 1 − exp(−(t/η)^β)。平均寿命 MTTF = η Γ(1 + 1/β)、B10 寿命 = η (−ln 0.9)^(1/β)
// - 推定: メジアンランクは Bernard の近似 (i − 0.3)/(N + 0.4)。打ち切りがあるときは Johnson の調整した順位
//   （増分 = (N + 1 − 前の順位)/(1 + 残りの数)）。x = ln t、y = ln(−ln(1 − F)) として x を y に回帰し（RRX）、
//   β = 1/傾き、η = exp(切片)。同じ時刻の故障と打ち切りは故障を先に並べる
// - Γ: Lanczos の近似（g = 7、係数 9 個）
// - 系の信頼度: 直列は積、並列は 1 − Π(1 − R)。k-out-of-n は同じ部品 n 個のうち k 個以上が働く確率（二項分布）。
//   待機冗長は同じ部品 n 個・切り替えは確実・待機中は壊れないとして e^(−λt) Σ_{i<n} (λt)^i / i!
// - 稼働率 A = MTBF/(MTBF + MTTR)。故障までの時間は指数分布（故障率一定）として R(t) = exp(−t/MTBF)。
//   同じものを並べた系の稼働率は、修理が独立して並行に進む前提で、直列 A^n・並列 1 − (1 − A)^n

import { finiteNumber, fmt } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

type Range = readonly [number, number];

/** 引数を表の範囲で読む（両端を含む）。知らない名前・範囲の外は null */
function readRanged<K extends string>(kv: Map<string, string>, ranges: Record<K, Range>, words: readonly string[] = []): Partial<Record<K, number>> | null {
	const out: Partial<Record<K, number>> = {};
	for (const [key, raw] of kv) {
		if (words.includes(key)) continue;
		if (!Object.hasOwn(ranges, key)) return null;
		const v = finiteNumber(raw);
		if (v == null) return null;
		const [lo, hi] = ranges[key as K];
		if (v < lo || v > hi) return null;
		out[key as K] = v;
	}
	return out;
}

// ---- Γ 関数 ----

const LANCZOS_G = 7;
const LANCZOS = [
	0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
	12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Γ(z)（z > 0。0.5 未満は相反公式） */
export function gamma(z: number): number {
	if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
	const w = z - 1;
	let x = LANCZOS[0];
	for (let i = 1; i < LANCZOS.length; i++) x += LANCZOS[i] / (w + i);
	const t = w + LANCZOS_G + 0.5;
	return Math.sqrt(2 * Math.PI) * t ** (w + 0.5) * Math.exp(-t) * x;
}

// ---- ワイブル分布 ----

export const WEIBULL_RANGES = {
	/** 形状パラメータ */
	beta: [0.1, 20],
	/** 尺度パラメータ */
	eta: [1e-6, 1e12],
	/** 信頼度を見る時間 */
	t: [0, 1e12],
} as const satisfies Record<string, Range>;

/** 寿命のデータの数の上限 */
export const WEIBULL_MAX_DATA = 40;
/** 1 つの寿命の値の範囲 */
const WEIBULL_DATA_RANGE: Range = [1e-6, 1e12];

export type WeibullDatum = { t: number; failed: boolean };

export type WeibullInput =
	| { mode: 'data'; data: WeibullDatum[]; t: number | null }
	| { mode: 'dist'; beta: number; eta: number; t: number | null };

export function parseWeibull(src: string): WeibullInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0) return null;
	const v = readRanged(p.kv, WEIBULL_RANGES);
	if (v == null) return null;
	const t = v.t ?? null;
	if (p.rest.length === 0) {
		if (v.beta == null || v.eta == null) return null;
		return { mode: 'dist', beta: v.beta, eta: v.eta, t };
	}
	// データと beta・eta は一緒に書けない
	if (v.beta != null || v.eta != null) return null;
	// 数える前に読まない（空白で区切っても、カンマで区切ってもよい）
	const parts = p.rest.join(',').split(',').filter(s => s !== '');
	if (parts.length === 0 || parts.length > WEIBULL_MAX_DATA) return null;
	const data: WeibullDatum[] = [];
	for (const s of parts) {
		const censored = s.endsWith('+');
		const x = finiteNumber(censored ? s.slice(0, -1) : s);
		if (x == null || x < WEIBULL_DATA_RANGE[0] || x > WEIBULL_DATA_RANGE[1]) return null;
		data.push({ t: x, failed: !censored });
	}
	if (data.filter(d => d.failed).length < 2) return null;
	return { mode: 'data', data, t };
}

export type WeibullPoint = { t: number; F: number; x: number; y: number };

export type WeibullFit = {
	beta: number;
	eta: number;
	/** 回帰の相関係数（ln t と ln(−ln(1 − F)) の） */
	r: number;
	/** 回帰の切片と傾き（x = a + b y） */
	a: number;
	b: number;
	points: WeibullPoint[];
	failures: number;
	suspensions: number;
};

/** 寿命のデータから β・η を推定する（メジアンランクと RRX）。推定できなければ null */
export function fitWeibull(data: readonly WeibullDatum[]): WeibullFit | null {
	const sorted = [...data].sort((p, q) => p.t - q.t || Number(q.failed) - Number(p.failed));
	const N = sorted.length;
	const points: WeibullPoint[] = [];
	let prev = 0;
	sorted.forEach((d, j) => {
		if (!d.failed) return;
		const rev = N - j; // この時点で残っている数（自分を含む）
		prev += (N + 1 - prev) / (1 + rev);
		const F = (prev - 0.3) / (N + 0.4);
		points.push({ t: d.t, F, x: Math.log(d.t), y: Math.log(-Math.log(1 - F)) });
	});
	if (points.length < 2) return null;
	const n = points.length;
	const mx = points.reduce((s, q) => s + q.x, 0) / n;
	const my = points.reduce((s, q) => s + q.y, 0) / n;
	let sxy = 0;
	let syy = 0;
	let sxx = 0;
	for (const q of points) {
		sxy += (q.x - mx) * (q.y - my);
		syy += (q.y - my) ** 2;
		sxx += (q.x - mx) ** 2;
	}
	if (!(syy > 0) || !(sxx > 0)) return null;
	const b = sxy / syy;
	if (!(b > 0)) return null;
	const a = mx - b * my;
	const beta = 1 / b;
	const eta = Math.exp(a);
	if (beta < WEIBULL_RANGES.beta[0] || beta > WEIBULL_RANGES.beta[1] || !Number.isFinite(eta) || eta <= 0) return null;
	return { beta, eta, r: sxy / Math.sqrt(sxx * syy), a, b, points, failures: n, suspensions: N - n };
}

/** 信頼度 R(t) */
export function weibullR(beta: number, eta: number, t: number): number {
	return Math.exp(-((t / eta) ** beta));
}

/** 故障する確率 F(t) = 1 − R(t)。R が 1 にごく近くても桁が落ちない */
export function weibullQ(beta: number, eta: number, t: number): number {
	return -Math.expm1(-((t / eta) ** beta));
}

/** 故障率 h(t) */
export function weibullHazard(beta: number, eta: number, t: number): number {
	return (beta / eta) * (t / eta) ** (beta - 1);
}

/** 平均寿命 MTTF = η Γ(1 + 1/β) */
export function weibullMttf(beta: number, eta: number): number {
	return eta * gamma(1 + 1 / beta);
}

/** 累積の故障の割合が p になる寿命（B10 なら p = 0.1） */
export function weibullLife(beta: number, eta: number, p: number): number {
	return eta * (-Math.log(1 - p)) ** (1 / beta);
}

/** 故障率の形（バスタブの考え方）: β < 1 は初期故障、ほぼ 1 は偶発故障、β > 1 は摩耗故障 */
export function weibullRegime(beta: number): 'early' | 'random' | 'wearout' {
	if (beta < 0.95) return 'early';
	if (beta <= 1.05) return 'random';
	return 'wearout';
}

/** ワイブル確率紙の縦軸 y = ln(−ln(1 − F)) */
export function weibullY(F: number): number {
	return Math.log(-Math.log(1 - F));
}

// ---- 系の信頼度（ブロック図） ----

export type RbdNode =
	| { kind: 'block'; R: number }
	| { kind: 'kofn'; k: number; n: number; R: number }
	| { kind: 'standby'; n: number; lt: number }
	| { kind: 'series'; children: RbdNode[] }
	| { kind: 'parallel'; children: RbdNode[] };

/** ブロックの数の上限（kofn・standby は n 個に数える） */
export const RBD_MAX_BLOCKS = 24;
/** series・parallel の入れ子の段の上限 */
export const RBD_MAX_DEPTH = 4;
/** kofn・standby の n の上限 */
const RBD_MAX_N = 24;
/** 待機冗長の λt の上限 */
const RBD_MAX_LT = 100;

/** 原文を木にする。読めない・数え過ぎは null（数は解く前に数える） */
export function parseRbd(src: string): { root: RbdNode; blocks: number; depth: number } | null {
	const p = splitArgs(src);
	if (p == null || p.kv.size > 0 || p.rest.length === 0) return null;
	const s = p.rest.join('');
	let i = 0;
	let blocks = 0;
	let maxDepth = 0;
	const fail = Symbol('fail');

	const number = (): number => {
		const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
		if (m == null) throw fail;
		i += m[0].length;
		const v = finiteNumber(m[0]);
		if (v == null) throw fail;
		return v;
	};
	const expect = (c: string) => {
		if (s[i] !== c) throw fail;
		i++;
	};
	const count = (k: number) => {
		blocks += k;
		if (blocks > RBD_MAX_BLOCKS) throw fail;
	};
	const node = (depth: number): RbdNode => {
		const m = /^(series|parallel|kofn|standby)\(/.exec(s.slice(i));
		if (m == null) {
			const R = number();
			if (R < 0 || R > 1) throw fail;
			count(1);
			return { kind: 'block', R };
		}
		i += m[0].length;
		const name = m[1];
		if (name === 'kofn') {
			const k = number();
			expect(',');
			const n = number();
			expect(',');
			const R = number();
			expect(')');
			if (!Number.isInteger(n) || n < 1 || n > RBD_MAX_N || !Number.isInteger(k) || k < 1 || k > n || R < 0 || R > 1) throw fail;
			count(n);
			return { kind: 'kofn', k, n, R };
		}
		if (name === 'standby') {
			const n = number();
			expect(',');
			const lt = number();
			expect(')');
			if (!Number.isInteger(n) || n < 1 || n > RBD_MAX_N || lt < 0 || lt > RBD_MAX_LT) throw fail;
			count(n);
			return { kind: 'standby', n, lt };
		}
		if (depth + 1 > RBD_MAX_DEPTH) throw fail;
		maxDepth = Math.max(maxDepth, depth + 1);
		const children: RbdNode[] = [node(depth + 1)];
		while (s[i] === ',') {
			i++;
			children.push(node(depth + 1));
		}
		expect(')');
		return { kind: name as 'series' | 'parallel', children };
	};

	try {
		const root = node(0);
		if (i !== s.length) return null;
		return { root, blocks, depth: maxDepth };
	} catch (e) {
		if (e === fail) return null;
		throw e;
	}
}

function binom(n: number, k: number): number {
	let c = 1;
	for (let i = 1; i <= k; i++) c = c * (n - k + i) / i;
	return c;
}

/** k-out-of-n（同じ部品）の信頼度 */
export function kofnR(k: number, n: number, R: number): number {
	let s = 0;
	for (let i = k; i <= n; i++) s += binom(n, i) * R ** i * (1 - R) ** (n - i);
	return Math.min(1, s);
}

/** 待機冗長（同じ部品 n 個・切り替えは確実）の信頼度 */
export function standbyR(n: number, lt: number): number {
	let term = 1;
	let s = 0;
	for (let i = 0; i < n; i++) {
		if (i > 0) term *= lt / i;
		s += term;
	}
	return Math.min(1, Math.exp(-lt) * s);
}

/** 木の信頼度 */
export function rbdR(node: RbdNode): number {
	switch (node.kind) {
		case 'block': return node.R;
		case 'kofn': return kofnR(node.k, node.n, node.R);
		case 'standby': return standbyR(node.n, node.lt);
		case 'series': return node.children.reduce((s, c) => s * rbdR(c), 1);
		case 'parallel': return 1 - node.children.reduce((s, c) => s * (1 - rbdR(c)), 1);
	}
}

/**
 * 木の故障する確率 1 − R。R が 1 にごく近いと 1 − rbdR では桁が落ちるので、故障する側から足し合わせる
 */
export function rbdQ(node: RbdNode): number {
	switch (node.kind) {
		case 'block': return 1 - node.R;
		case 'kofn': {
			let s = 0;
			for (let i = 0; i < node.k; i++) s += binom(node.n, i) * node.R ** i * (1 - node.R) ** (node.n - i);
			return Math.min(1, s);
		}
		case 'standby': {
			// 故障が n 回以上起こる確率（ポアソン分布の裾）。項は i = λt まで増えてから減る
			let term = Math.exp(-node.lt);
			let s = 0;
			for (let i = 0; i < node.n + RBD_MAX_LT * 5; i++) {
				if (i > 0) term *= node.lt / i;
				if (i >= node.n) s += term;
			}
			return Math.min(1, s);
		}
		case 'series': return -Math.expm1(node.children.reduce((s, c) => s + Math.log1p(-rbdQ(c)), 0));
		case 'parallel': return node.children.reduce((s, c) => s * rbdQ(c), 1);
	}
}

/**
 * 信頼度の表示。丸めて 1 になるときは 6 桁まで増やし、それでも 1 になるなら 1 − Q の形で書く
 * （壊れうる系を R = 1 と出さない）
 */
export function formatReliability(R: number, Q: number, digits: number, qDigits = 3): string {
	if (Q <= 0) return fmt(R, digits);
	for (let d = digits; d <= Math.max(6, digits); d++) {
		if (Number(R.toPrecision(d)) < 1) return fmt(R, d);
	}
	return `1 − ${fmt(Q, qDigits)}`;
}

export type RbdBox = { x: number; y: number; w: number; h: number; node: Exclude<RbdNode, { kind: 'series' | 'parallel' }>; R: number };
export type RbdLayout = { w: number; h: number; boxes: RbdBox[]; lines: [number, number, number, number][] };

/** ブロックの幅・高さ（図の単位）。k-out-of-n と待機冗長は、箱に書く文字（個数と値）が長いぶん広くする */
export const RBD_BOX = { w: 2.4, kofnW: 3.1, standbyW: 4.3, h: 1, rail: 0.5, stub: 0.25, inset: 0.15 } as const;

/** ブロック図の配置。左の端子 (x, y + h/2) から右の端子 (x + w, y + h/2) へつながる */
export function layoutRbd(root: RbdNode): RbdLayout {
	const boxes: RbdBox[] = [];
	const lines: [number, number, number, number][] = [];
	const size = (n: RbdNode): { w: number; h: number } => {
		if (n.kind === 'series') {
			const ss = n.children.map(size);
			return { w: ss.reduce((s, c) => s + c.w, 0), h: Math.max(...ss.map(c => c.h)) };
		}
		if (n.kind === 'parallel') {
			const ss = n.children.map(size);
			return { w: Math.max(...ss.map(c => c.w)) + 2 * RBD_BOX.rail, h: ss.reduce((s, c) => s + c.h, 0) };
		}
		const w = n.kind === 'kofn' ? RBD_BOX.kofnW : n.kind === 'standby' ? RBD_BOX.standbyW : RBD_BOX.w;
		return { w, h: RBD_BOX.h };
	};
	const place = (n: RbdNode, x: number, y: number): void => {
		const { w, h } = size(n);
		const cy = y + h / 2;
		if (n.kind === 'series') {
			let cx = x;
			for (const c of n.children) {
				const cs = size(c);
				place(c, cx, cy - cs.h / 2);
				cx += cs.w;
			}
			return;
		}
		if (n.kind === 'parallel') {
			const left = x + RBD_BOX.rail / 2;
			const right = x + w - RBD_BOX.rail / 2;
			lines.push([x, cy, left, cy], [right, cy, x + w, cy]);
			let cyTop = y;
			const ys: number[] = [];
			for (const c of n.children) {
				const cs = size(c);
				const ccy = cyTop + cs.h / 2;
				ys.push(ccy);
				place(c, x + RBD_BOX.rail, cyTop);
				lines.push([left, ccy, x + RBD_BOX.rail, ccy], [x + RBD_BOX.rail + cs.w, ccy, right, ccy]);
				cyTop += cs.h;
			}
			lines.push([left, ys[0], left, ys[ys.length - 1]], [right, ys[0], right, ys[ys.length - 1]]);
			return;
		}
		lines.push([x, cy, x + RBD_BOX.stub, cy], [x + w - RBD_BOX.stub, cy, x + w, cy]);
		boxes.push({ x: x + RBD_BOX.stub, y: y + RBD_BOX.inset, w: w - 2 * RBD_BOX.stub, h: h - 2 * RBD_BOX.inset, node: n, R: rbdR(n) });
	};
	const s = size(root);
	place(root, 0, 0);
	return { w: s.w, h: s.h, boxes, lines };
}

// ---- MTBF と稼働率 ----

export const MTBF_RANGES = {
	/** 平均故障間隔 */
	MTBF: [1e-3, 1e12],
	/** 平均修復時間 */
	MTTR: [0, 1e12],
	/** 信頼度を見る時間 */
	t: [0, 1e13],
	/** 並べる数 */
	n: [1, 24],
} as const satisfies Record<string, Range>;

export type MtbfArrange = 'series' | 'parallel';

export type MtbfInput = { MTBF: number; MTTR: number; t: number | null; n: number; arrange: MtbfArrange };

export function parseMtbf(src: string): MtbfInput | null {
	const p = splitArgs(src);
	if (p == null || p.dup.length > 0 || p.rest.length > 1) return null;
	const arrange = p.rest[0] ?? 'series';
	if (arrange !== 'series' && arrange !== 'parallel') return null;
	const v = readRanged(p.kv, MTBF_RANGES);
	if (v == null || v.MTBF == null || v.MTTR == null) return null;
	const n = v.n ?? 1;
	if (!Number.isInteger(n)) return null;
	return { MTBF: v.MTBF, MTTR: v.MTTR, t: v.t ?? null, n, arrange };
}

export type MtbfResult = {
	/** 1 つの稼働率と、止まっている時間の割合 U = 1 − A */
	A: number;
	U: number;
	/** 故障率 [1/時間の単位] */
	lambda: number;
	/** 系の稼働率と、止まっている時間の割合 */
	As: number;
	Us: number;
	/** 系が止まっている時間の割合 × 8760（時間の単位が h のときの 1 年あたりの停止時間） */
	downPerYear: number;
	/** t での 1 つと系の信頼度 */
	R: number | null;
	Rs: number | null;
	/** t までに 1 つと系が故障する確率 1 − R */
	Q: number | null;
	Qs: number | null;
};

/** 1 − (1 − x)^n。x が小さくても桁が落ちない */
function anyOf(x: number, n: number): number {
	return n === 1 ? x : -Math.expm1(n * Math.log1p(-x));
}

/** 同じものを n 個並べた系の値（直列は積、並列は 1 − Π(1 − x)） */
export function arrangeValue(x: number, n: number, arrange: MtbfArrange): number {
	return arrange === 'series' ? x ** n : anyOf(x, n);
}

/** 1 つが働かない割合 q から、同じものを n 個並べた系が働かない割合（1 − arrangeValue(1 − q)） */
export function arrangeFailure(q: number, n: number, arrange: MtbfArrange): number {
	return arrange === 'series' ? anyOf(q, n) : q ** n;
}

/**
 * 稼働率の表示 [%]。99.9…% の桁が見えるように桁を足し、それでも 100 % に丸まるなら 1 − U の形で書く
 * （止まることのある系を 100 % と出さない）
 */
export function formatAvailability(A: number, U: number): string {
	if (U <= 0) return '100%';
	if (A < 0.999) return `${fmt(A * 100, 4)}%`;
	const percent = (100 - U * 100).toFixed(Math.min(8, 1 - Math.floor(Math.log10(U * 100))));
	return Number(percent) < 100 ? `${percent}%` : `1 − ${fmt(U, 3)}`;
}

export function solveMtbf(m: MtbfInput): MtbfResult {
	const A = m.MTBF / (m.MTBF + m.MTTR);
	// 1 に近い値は 1 から引くと桁が落ちるので、働かない側は別に出す
	const U = m.MTTR / (m.MTBF + m.MTTR);
	const Us = arrangeFailure(U, m.n, m.arrange);
	const R = m.t == null ? null : Math.exp(-m.t / m.MTBF);
	const Q = m.t == null ? null : -Math.expm1(-m.t / m.MTBF);
	return {
		A,
		U,
		lambda: 1 / m.MTBF,
		As: arrangeValue(A, m.n, m.arrange),
		Us,
		downPerYear: Us * 8760,
		R,
		Rs: R == null ? null : arrangeValue(R, m.n, m.arrange),
		Q,
		Qs: Q == null ? null : arrangeFailure(Q, m.n, m.arrange),
	};
}

// ---- 図の範囲 ----

/** ワイブル確率紙の縦軸の目盛りに使う累積の故障の割合 */
export const WEIBULL_PAPER_F = [0.01, 0.05, 0.1, 0.3, 0.5, 0.632, 0.9, 0.99] as const;

/**
 * ワイブル確率紙の範囲と直線。横は log10 t、縦は ln(−ln(1 − F))（1%〜99%）。
 * 直線は x = a + b y を、図の範囲で切って 2 点にする
 */
export function weibullPaper(fit: WeibullFit): { xRange: [number, number]; yRange: [number, number]; line: [number, number][] } {
	const yRange: [number, number] = [weibullY(0.01), weibullY(0.99)];
	const logs = fit.points.map(q => Math.log10(q.t));
	const lo = Math.floor(Math.min(...logs));
	let hi = Math.ceil(Math.max(...logs));
	if (hi - lo < 1) hi = lo + 1;
	const xRange: [number, number] = [lo, hi];
	// 縦の範囲の両端での横の値（log10 t）
	const toX = (y: number) => (fit.a + fit.b * y) / Math.LN10;
	const toY = (x: number) => (x * Math.LN10 - fit.a) / fit.b;
	const y0 = Math.max(yRange[0], toY(xRange[0]));
	const y1 = Math.min(yRange[1], toY(xRange[1]));
	const line: [number, number][] = y1 > y0 ? [[toX(y0), y0], [toX(y1), y1]] : [];
	return { xRange, yRange, line };
}

/** 分布の図の横の範囲（log10 t）。F が 0.1% から 99.9% まで、η の前後で広げすぎない */
export function weibullDistRange(beta: number, eta: number): [number, number] {
	const le = Math.log10(eta);
	const lo = Math.max(Math.log10(weibullLife(beta, eta, 0.001)), le - 4);
	const hi = Math.min(Math.log10(weibullLife(beta, eta, 0.999)), le + 3);
	const a = Math.floor(lo);
	const b = Math.ceil(hi);
	return [a, Math.max(b, a + 1)];
}
