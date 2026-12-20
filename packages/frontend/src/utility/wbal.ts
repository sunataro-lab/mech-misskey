/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[wbal empty=2100@78.3 pilot=340@85 fuel=450@75 env=78,0;78,3400;86,3400;86,0 burn=150 units=us]:
// 航空機の重量と重心（Mech-Misskey で追加。mech.13）。
//
// 書き方:
//   名前=重さ@腕   項目（12 個まで）。名前は ASCII の英字で始まる英数字と _（16 文字まで）。腕は基準線（datum）からの距離で、前が負でもよい
//                  _ を 2 つ続けた名前（seat__1 など）は通さない。__ が原文の中で対になると、mfm-js がその間を太字として読み、
//                  関数の中身が崩れるため（a__b__c は太字になる。seat__1 だけなら対にならず崩れないが、2 つ並べると崩れる）
//   units=si|us    単位（小文字だけ）。si（既定）は kg・m（モーメントは kg·m）、us は lb・in（モーメントは lb·in）
//   env=x,W;x,W;…  重心の包絡線（重心の位置 x と重さ W の組を 3〜16 点。最後の点から最初の点へ閉じる）
//   burn=重さ      燃料を使った量。名前が fuel の項目から引く（fuel の腕は一定とする）
//
// 計算:
//   総重量 W = ΣW_i、総モーメント M = ΣW_i x_i、重心 x_cg = M / W
//   燃料を b 使った後: W' = W − b、M' = M − b x_f、x_cg' = M' / W'
//   燃料を使う途中の重心は x_cg(W) = x_f + (M − W x_f) / W（重さ W の双曲線）なので、図では直線でなくこの曲線を描く
//
// 包絡線の中か外か:
//   包絡線を、その外接する長方形が 1 辺 1 の正方形になるように直してから判定する（x と W の桁の違いをならす）。
//   辺の上（正方形に直した距離で 1e-9 以内）は「中」とする。それ以外は交差数（偶奇）で判定する。
//   自分と交わる包絡線・面積が 0 の包絡線・同じ点が続く包絡線は読めないとする
//
// 単位の換算は定義値: 1 lb = 0.45359237 kg（1959 年の国際ヤード・ポンド協定）、1 in = 0.0254 m（同）

import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';

/** 1 lb [kg] */
export const LB_KG = 0.45359237;
/** 1 in [m] */
export const IN_M = 0.0254;

/** 原文の長さの上限（文字）。項目 12 個と包絡線 16 点が入るように、ほかの MFM の 400 より長くしてある */
export const WBAL_MAX_LENGTH = 600;
/** 項目の数の上限 */
export const WBAL_MAX_ITEMS = 12;
/** 項目の名前の長さの上限（文字） */
export const WBAL_MAX_NAME = 16;
/** 包絡線の点の数（下限と上限） */
export const WBAL_ENV_MIN = 3;
export const WBAL_ENV_MAX = 16;
/** 燃料を使う途中の曲線の点の数（図と、途中で外に出るかの判定に使う） */
export const WBAL_PATH_SAMPLES = 64;
/** 包絡線の辺の上とみなす幅（外接する長方形を 1 辺 1 に直した距離） */
export const WBAL_EDGE_EPS = 1e-9;

/** 値の範囲（書いた単位のまま。kg と lb、m と in で同じ数を使う） */
export const WBAL_RANGES = {
	/** 項目の重さ・包絡線の重さ */
	weight: { min: 0, max: 2e6 },
	/** 腕・包絡線の重心の位置 */
	arm: { min: -1e4, max: 1e4 },
} as const;

/** item= でも env= でもない引数の名前 */
const OPTION_KEYS = ['units', 'env', 'burn'] as const;
/** 項目の名前の形（ASCII の英字で始まる英数字と _。_ の連続は別に断る） */
const NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
/** 燃料の項目の名前 */
export const WBAL_FUEL = 'fuel';

export type WbalUnits = 'si' | 'us';

export type WbalErrorCode =
	| 'tooLong' // 長すぎる
	| 'syntax' // 名前=値 の形でない語がある・同じ名前が 2 つ
	| 'option' // 知らない名前・名前の形が違う・数として読めない（detail に名前）
	| 'name' // 項目の名前が長すぎる（detail に名前）
	| 'weightRange' // 重さが範囲の外（detail に名前）
	| 'armRange' // 腕が範囲の外（detail に名前）
	| 'items' // 項目が 0 個か、多すぎる
	| 'envelope' // env= が読めない・点の数が範囲の外・値が範囲の外
	| 'envShape' // 包絡線が自分と交わる・面積が 0・同じ点が続く
	| 'noFuel' // burn= を書いたのに fuel の項目が無い
	| 'burnRange' // burn= が 0 以下か、fuel の重さより大きい
	| 'zero'; // 総重量（燃料を使った後を含む）が 0

/** エラーの文に入れる名前の長さの上限（文字）。長い名前は切って「…」を付ける（原文の上限 600 文字がそのまま文に入らないように） */
export const WBAL_ERROR_NAME_MAX = WBAL_MAX_NAME;

/** 名前を WBAL_ERROR_NAME_MAX 文字で切る（サロゲートペアを割らないように文字単位で数える） */
export function clipName(name: string): string {
	const chars = [...name];
	return chars.length > WBAL_ERROR_NAME_MAX ? `${chars.slice(0, WBAL_ERROR_NAME_MAX).join('')}…` : name;
}

export class WbalError extends Error {
	/** detail は名前（利用者が書いたもの）なので、WBAL_ERROR_NAME_MAX 文字で切って持つ */
	public detail: string;
	constructor(public code: WbalErrorCode, detail = '') {
		const clipped = clipName(detail);
		super(`wbal: ${code}${clipped !== '' ? ` ${clipped}` : ''}`);
		this.detail = clipped;
	}
}

export type WbalItem = {
	name: string;
	/** 重さ（kg か lb） */
	weight: number;
	/** 腕（m か in） */
	arm: number;
};

/** 重心の包絡線の点（x は重心の位置、w は重さ） */
export type WbalPoint = { x: number; w: number };

export type WbalInput = {
	units: WbalUnits;
	items: WbalItem[];
	/** 包絡線（書かなければ null） */
	env: WbalPoint[] | null;
	/** 燃料を使った量（書かなければ null） */
	burn: number | null;
};

// ---- 読み取り ----

/** `$[wbal …]` の中身を読む。読めなければ WbalError */
export function parseWbal(src: string): WbalInput {
	if (src.length > WBAL_MAX_LENGTH) throw new WbalError('tooLong');
	const a = splitKeyValues(src);
	// 名前=値 の形だが名前が決まりに合わない語（燃料=110@2.4 など）は、その名前を挙げて断る
	for (const word of a.rest) {
		const eq = word.indexOf('=');
		if (eq > 0) throw new WbalError('option', word.slice(0, eq));
	}
	if (a.rest.length > 0 || a.dup.length > 0) throw new WbalError('syntax');

	let units: WbalUnits = 'si';
	let env: WbalPoint[] | null = null;
	let burnRaw: string | null = null;
	const items: WbalItem[] = [];
	for (const [key, raw] of a.kv) {
		// splitKeyValues は _ の連続も通すので、ここで断る
		if (!NAME_RE.test(key) || key.includes('__')) throw new WbalError('option', key);
		if ((OPTION_KEYS as readonly string[]).includes(key)) {
			if (key === 'units') {
				// takeoff・attitude と同じく小文字だけ
				if (raw !== 'si' && raw !== 'us') throw new WbalError('option', key);
				units = raw;
			} else if (key === 'env') {
				env = parseEnvelope(raw);
			} else {
				burnRaw = raw;
			}
			continue;
		}
		// 名前=重さ@腕 でないものは知らない引数
		const at = raw.indexOf('@');
		if (at < 0) throw new WbalError('option', key);
		if (key.length > WBAL_MAX_NAME) throw new WbalError('name', key);
		const weight = finiteNumber(raw.slice(0, at));
		const arm = finiteNumber(raw.slice(at + 1));
		if (weight == null || arm == null) throw new WbalError('option', key);
		if (weight < WBAL_RANGES.weight.min || weight > WBAL_RANGES.weight.max) throw new WbalError('weightRange', key);
		if (arm < WBAL_RANGES.arm.min || arm > WBAL_RANGES.arm.max) throw new WbalError('armRange', key);
		items.push({ name: key, weight, arm });
	}
	if (items.length === 0 || items.length > WBAL_MAX_ITEMS) throw new WbalError('items');

	const total = items.reduce((s, it) => s + it.weight, 0);
	if (!(total > 0)) throw new WbalError('zero');

	let burn: number | null = null;
	if (burnRaw != null) {
		const b = finiteNumber(burnRaw);
		if (b == null) throw new WbalError('option', 'burn');
		const fuel = items.find(it => it.name === WBAL_FUEL);
		if (fuel == null) throw new WbalError('noFuel');
		if (!(b > 0) || b > fuel.weight) throw new WbalError('burnRange');
		// 燃料のほかが全部 0 で、燃料を使い切ると重さが残らない
		if (!(total - b > 0)) throw new WbalError('zero');
		burn = b;
	}
	return { units, items, env, burn };
}

/** env= の値（x,W;x,W;…）を読む。形も確かめる */
export function parseEnvelope(raw: string): WbalPoint[] {
	const parts = raw.split(';').filter(s => s !== '');
	if (parts.length < WBAL_ENV_MIN || parts.length > WBAL_ENV_MAX) throw new WbalError('envelope');
	const pts: WbalPoint[] = [];
	for (const p of parts) {
		const xy = p.split(',');
		if (xy.length !== 2) throw new WbalError('envelope');
		const x = finiteNumber(xy[0]);
		const w = finiteNumber(xy[1]);
		if (x == null || w == null) throw new WbalError('envelope');
		if (x < WBAL_RANGES.arm.min || x > WBAL_RANGES.arm.max || w < WBAL_RANGES.weight.min || w > WBAL_RANGES.weight.max) throw new WbalError('envelope');
		pts.push({ x, w });
	}
	if (!envelopeIsSimple(pts)) throw new WbalError('envShape');
	return pts;
}

// ---- 幾何（包絡線） ----

type V2 = [number, number];

/** 外接する長方形を 1 辺 1 の正方形に直す関数（幅か高さが 0 なら null） */
function normalizer(env: WbalPoint[]): ((p: WbalPoint) => V2) | null {
	let x0 = Infinity; let x1 = -Infinity; let w0 = Infinity; let w1 = -Infinity;
	for (const p of env) {
		x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
		w0 = Math.min(w0, p.w); w1 = Math.max(w1, p.w);
	}
	const dx = x1 - x0;
	const dw = w1 - w0;
	if (!(dx > 0) || !(dw > 0)) return null;
	return p => [(p.x - x0) / dx, (p.w - w0) / dw];
}

function cross(o: V2, a: V2, b: V2): number {
	return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** 点 p から線分 ab までの距離 */
function distToSegment(p: V2, a: V2, b: V2): number {
	const vx = b[0] - a[0]; const vy = b[1] - a[1];
	const len2 = vx * vx + vy * vy;
	const t = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / len2)) : 0;
	return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
}

/** 線分 ab と cd が交わるか（端が触れるものも含む） */
function segmentsTouch(a: V2, b: V2, c: V2, d: V2): boolean {
	const eps = WBAL_EDGE_EPS;
	const d1 = cross(c, d, a); const d2 = cross(c, d, b);
	const d3 = cross(a, b, c); const d4 = cross(a, b, d);
	if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
	// 触れる・重なる
	return distToSegment(a, c, d) <= eps || distToSegment(b, c, d) <= eps || distToSegment(c, a, b) <= eps || distToSegment(d, a, b) <= eps;
}

/** 包絡線の面積（正方形に直したあと。符号なし） */
function normalizedArea(q: V2[]): number {
	let s = 0;
	for (let i = 0; i < q.length; i++) {
		const a = q[i]; const b = q[(i + 1) % q.length];
		s += a[0] * b[1] - b[0] * a[1];
	}
	return Math.abs(s) / 2;
}

/** 包絡線が単純な多角形か（自分と交わらない・面積が 0 でない・同じ点が続かない） */
export function envelopeIsSimple(env: WbalPoint[]): boolean {
	const norm = normalizer(env);
	if (norm == null) return false;
	const q = env.map(norm);
	const n = q.length;
	for (let i = 0; i < n; i++) {
		const a = q[i]; const b = q[(i + 1) % n];
		if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= WBAL_EDGE_EPS) return false;
	}
	if (!(normalizedArea(q) > WBAL_EDGE_EPS)) return false;
	// 隣り合わない辺どうしが触れたら交わる（隣り合う辺は端を共有するので除く）
	for (let i = 0; i < n; i++) {
		for (let j = i + 2; j < n; j++) {
			if (i === 0 && j === n - 1) continue;
			if (segmentsTouch(q[i], q[(i + 1) % n], q[j], q[(j + 1) % n])) return false;
		}
	}
	// 隣り合う辺が折り返して重なる（a→b→a の向き）
	for (let i = 0; i < n; i++) {
		const a = q[i]; const b = q[(i + 1) % n]; const c = q[(i + 2) % n];
		if (Math.abs(cross(a, b, c)) <= WBAL_EDGE_EPS && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0) return false;
	}
	return true;
}

/** 点が包絡線の中か（辺の上は中）。env は envelopeIsSimple を通ったもの */
export function insideEnvelope(env: WbalPoint[], p: WbalPoint): boolean {
	if (!Number.isFinite(p.x) || !Number.isFinite(p.w)) return false;
	const norm = normalizer(env);
	if (norm == null) return false;
	const q = env.map(norm);
	const r = norm(p);
	const n = q.length;
	for (let i = 0; i < n; i++) {
		if (distToSegment(r, q[i], q[(i + 1) % n]) <= WBAL_EDGE_EPS) return true;
	}
	// 交差数（右へ伸ばした半直線と辺の交わり）
	let inside = false;
	for (let i = 0, j = n - 1; i < n; j = i++) {
		const [xi, yi] = q[i]; const [xj, yj] = q[j];
		if ((yi > r[1]) !== (yj > r[1])) {
			const xc = xj + (r[1] - yj) * (xi - xj) / (yi - yj);
			if (r[0] < xc) inside = !inside;
		}
	}
	return inside;
}

// ---- 計算 ----

export type WbalRow = WbalItem & { moment: number };

export type WbalState = {
	/** 総重量・総モーメント・重心 */
	weight: number;
	moment: number;
	cg: number;
	/** 包絡線の中か（包絡線が無ければ null） */
	inside: boolean | null;
};

export type WbalResult = {
	rows: WbalRow[];
	/** 離陸時（全部の項目） */
	takeoff: WbalState;
	/** 燃料を使った後（burn= が無ければ null） */
	burned: WbalState | null;
	/** 燃料を使う途中の重心の曲線（離陸時から使った後まで。burn= が無ければ空） */
	path: WbalPoint[];
	/** 途中の点のどれかが包絡線の外か（包絡線か burn= が無ければ null） */
	pathOut: boolean | null;
};

function stateOf(weight: number, moment: number, env: WbalPoint[] | null): WbalState {
	const cg = moment / weight;
	return { weight, moment, cg, inside: env == null ? null : insideEnvelope(env, { x: cg, w: weight }) };
}

/** 重量と重心を求める（input は parseWbal を通ったもの） */
export function computeWbal(input: WbalInput): WbalResult {
	const rows = input.items.map(it => ({ ...it, moment: it.weight * it.arm }));
	const W = rows.reduce((s, r) => s + r.weight, 0);
	const M = rows.reduce((s, r) => s + r.moment, 0);
	const takeoff = stateOf(W, M, input.env);
	let burned: WbalState | null = null;
	const path: WbalPoint[] = [];
	let pathOut: boolean | null = null;
	const fuel = rows.find(r => r.name === WBAL_FUEL);
	if (input.burn != null && fuel != null) {
		const b = input.burn;
		burned = stateOf(W - b, M - b * fuel.arm, input.env);
		// 途中の重心: 燃料を s 使ったとき (M − s x_f)/(W − s)
		for (let i = 0; i <= WBAL_PATH_SAMPLES; i++) {
			const s = b * i / WBAL_PATH_SAMPLES;
			const w = W - s;
			path.push({ x: (M - s * fuel.arm) / w, w });
		}
		if (input.env != null) {
			const env = input.env;
			pathOut = path.some(p => !insideEnvelope(env, p));
		}
	}
	return { rows, takeoff, burned, path, pathOut };
}

// ---- 単位 ----

/** 重さを換算する（si→us は kg→lb） */
export function convertWeight(v: number, from: WbalUnits, to: WbalUnits): number {
	if (from === to) return v;
	return from === 'si' ? v / LB_KG : v * LB_KG;
}

/** 長さを換算する（si→us は m→in） */
export function convertLength(v: number, from: WbalUnits, to: WbalUnits): number {
	if (from === to) return v;
	return from === 'si' ? v / IN_M : v * IN_M;
}

/** モーメントを換算する（si→us は kg·m→lb·in） */
export function convertMoment(v: number, from: WbalUnits, to: WbalUnits): number {
	if (from === to) return v;
	const k = LB_KG * IN_M;
	return from === 'si' ? v / k : v * k;
}

/** 読んだ入力を別の単位に直す（試験と、もう一方の単位の値を出すのに使う） */
export function convertInput(input: WbalInput, to: WbalUnits): WbalInput {
	const from = input.units;
	return {
		units: to,
		items: input.items.map(it => ({ name: it.name, weight: convertWeight(it.weight, from, to), arm: convertLength(it.arm, from, to) })),
		env: input.env == null ? null : input.env.map(p => ({ x: convertLength(p.x, from, to), w: convertWeight(p.w, from, to) })),
		burn: input.burn == null ? null : convertWeight(input.burn, from, to),
	};
}

/** 単位の記号（重さ・長さ・モーメント）。記号なので訳さない */
export function wbalUnitSymbols(units: WbalUnits): { weight: string; length: string; moment: string } {
	return units === 'us'
		? { weight: 'lb', length: 'in', moment: 'lb·in' }
		: { weight: 'kg', length: 'm', moment: 'kg·m' };
}
