/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[quartercar ms=350 mu=40 ks=20 cs=1.5 kt=200 bump=10 gd=16 v=20]: 1/4 車モデル（Mech-Misskey で追加。2026.12.0-mech.8）
//
// 運動方程式（M. F. Soong et al., PLOS ONE, 2017 と同じ 2 自由度。タイヤの減衰は入れない。変位は静的なつり合いの位置から上向き）:
//   ms z̈s = −ks(zs − zu) − cs(żs − żu)
//   mu z̈u =  ks(zs − zu) + cs(żs − żu) − kt(zu − zr)
// 路面の変位 zr からの伝達関数。M = ms + mu として
//   D(s) = ms mu s⁴ + M cs s³ + (M ks + ms kt) s² + kt cs s + kt ks
//   車体の加速度       s²Zs/Zr       = kt s²(cs s + ks)/D
//   ストローク         (Zs − Zu)/Zr  = −kt ms s²/D
//   接地荷重の変動     kt(Zr − Zu)/Zr = kt s²(ms mu s² + M cs s + M ks)/D
// 不変点（2 つの式を足すと、ばねとダンパの力が消えて ms z̈s + mu z̈u = kt(zr − zu) になることから）:
//   ω² = kt/mu で |s²Zs/Zr| = kt/ms、ω² = kt/M で |(Zs − Zu)/Zr| = M/ms。ks と cs によらない
//
// 粗い路面の実効値: 路面の変位のパワースペクトル密度を Gd(n) = Gd(n0)(n/n0)⁻²（n0 = 0.1 m⁻¹）とみなすと、速さ v で走るときの
// 路面の速度は、片側パワースペクトル密度 G = 4π² Gd(n0) n0² v [(m/s)²/Hz] の白色雑音になる
// （W. Wang and X. Hua, "Modeling the Road Roughness for Automotive Dynamics Simulation", MASTA 2019）。
// 4 次の伝達関数の 2 乗の積分の公式から整理して、σ² = (G/4) × 下の値。
//   加速度      M ks²/(ms² cs) + kt cs/ms²
//   ストローク  M/cs
//   接地荷重    (mu(kt − M ks/ms)² + M² ks²/ms)/cs + M² kt cs/ms²
// 接地荷重は、展開した形だと引き算が入って桁落ちしうるので、平方の和にまとめた（展開すると元の形に戻る）

import type { Complex } from '@/utility/control.js';
import type { Mat } from '@/utility/lti.js';
import { splitArgs } from '@/utility/mech-args.js';
import { finiteNumber } from '@/utility/mech-expr.js';
import { scaledRoots, zoh } from '@/utility/lti.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const QUARTERCAR_MAX_LENGTH = 400;

/** 標準重力 [m/s²] */
const G0 = 9.80665;
/** 路面の粗さの基準の空間周波数 [m⁻¹] */
const N0 = 0.1;

/** 引数の範囲（単位は書き方のもの）。小さな模型の車から大きな建設機械までを含む幅にした */
export const QUARTERCAR_RANGES = {
	/** ばね上の質量 [kg] */
	ms: { min: 0.05, max: 5e4, unit: 'kg' },
	/** ばね下の質量 [kg] */
	mu: { min: 0.005, max: 2e4, unit: 'kg' },
	/** サスペンションのばね定数 [kN/m] */
	ks: { min: 0.001, max: 5e4, unit: 'kN/m' },
	/** サスペンションの減衰係数 [kN·s/m]。0 だと揺れが収まらず、実効値も無限大になるので許さない */
	cs: { min: 1e-4, max: 5e3, unit: 'kN·s/m' },
	/** タイヤのばね定数 [kN/m] */
	kt: { min: 0.01, max: 1e5, unit: 'kN/m' },
	/** 段差の高さ [mm] */
	bump: { min: 0.01, max: 1000, unit: 'mm' },
	/** 路面の粗さ（空間周波数 0.1 m⁻¹ での変位のパワースペクトル密度）[10⁻⁶ m³] */
	gd: { min: 0.001, max: 1e6, unit: '10⁻⁶ m³' },
	/** 速さ [m/s] */
	v: { min: 0.1, max: 150, unit: 'm/s' },
} as const satisfies Record<string, { min: number; max: number; unit: string }>;

export type QuartercarKey = keyof typeof QUARTERCAR_RANGES;

const KNOWN = Object.keys(QUARTERCAR_RANGES) as QuartercarKey[];
/** 書かないと断るもの */
const REQUIRED = ['ms', 'mu', 'ks', 'cs', 'kt'] as const;
/** bump= を書かないときの段差の高さ [mm] */
export const DEFAULT_BUMP = 10;

/** 読んだ値（SI。段差は m、粗さは m³） */
export type QuartercarInput = {
	ms: number;
	mu: number;
	ks: number;
	cs: number;
	kt: number;
	bump: number;
	/** 粗い路面（書いていなければ null） */
	road: { gd: number; v: number } | null;
};

/**
 * 読めないときの理由。tooLong は長すぎる、syntax は 名前=値 の形でない語か同じ名前が 2 つ、option は知らない名前か数として読めない、
 * missing は要る名前が無い、range は範囲の外、pair は gd と v の片方だけ
 */
export type QuartercarErrorCode = 'tooLong' | 'syntax' | 'option' | 'missing' | 'range' | 'pair';

export type QuartercarParse = { kind: 'ok'; input: QuartercarInput } | { kind: 'error'; code: QuartercarErrorCode; key?: string };

/** `$[quartercar …]` の中身を読む。例外は投げない */
export function parseQuartercar(src: string): QuartercarParse {
	if (typeof src !== 'string' || src.length > QUARTERCAR_MAX_LENGTH) return { kind: 'error', code: 'tooLong' };
	const a = splitArgs(src);
	if (a == null) return { kind: 'error', code: 'tooLong' };
	if (a.rest.length > 0 || a.dup.length > 0) return { kind: 'error', code: 'syntax' };
	for (const key of a.kv.keys()) {
		if (!(KNOWN as string[]).includes(key)) return { kind: 'error', code: 'option', key };
	}
	const val: Partial<Record<QuartercarKey, number>> = {};
	for (const key of KNOWN) {
		const raw = a.kv.get(key);
		if (raw == null) {
			if ((REQUIRED as readonly string[]).includes(key)) return { kind: 'error', code: 'missing', key };
			continue;
		}
		const v = finiteNumber(raw);
		if (v == null) return { kind: 'error', code: 'option', key };
		const s = QUARTERCAR_RANGES[key];
		if (v > s.max || v < s.min) return { kind: 'error', code: 'range', key };
		val[key] = v;
	}
	const { ms, mu, ks, cs, kt, bump, gd, v } = val as Record<typeof REQUIRED[number], number> & Partial<Record<QuartercarKey, number>>;
	if ((gd == null) !== (v == null)) return { kind: 'error', code: 'pair' };
	return {
		kind: 'ok',
		input: {
			ms, mu,
			ks: ks * 1000,
			cs: cs * 1000,
			kt: kt * 1000,
			bump: (bump ?? DEFAULT_BUMP) / 1000,
			road: gd != null && v != null ? { gd: gd * 1e-6, v } : null,
		},
	};
}

//#region 周波数応答

/** 静的な接地荷重 [N] */
export function staticLoad(input: QuartercarInput): number {
	return (input.ms + input.mu) * G0;
}

/** 減衰を除いた 2 つの固有角振動数 [rad/s]（小さい順）。小さい方は根の積から求めて桁落ちを避ける */
export function naturalFrequencies(input: QuartercarInput): [number, number] {
	const { ms, mu, ks, kt } = input;
	// ms mu w⁴ − b w² + ks kt = 0。判別式 b² − 4 ms mu ks kt は平方の和なので負にならない
	const b = (ms + mu) * ks + ms * kt;
	const root = Math.hypot(mu * ks + ms * ks - ms * kt, 2 * ms * Math.sqrt(ks * kt));
	const q = (b + root) / 2;
	return [Math.sqrt(ks * kt / q), Math.sqrt(q / (ms * mu))];
}

/** 路面の変位 1 に対する大きさ */
export type QuartercarGain = {
	/** 車体の加速度 [(m/s²)/m] */
	accel: number;
	/** サスペンションのストローク [m/m] */
	stroke: number;
	/** 接地荷重の変動 [N/m] */
	load: number;
};

/** 角振動数 w [rad/s] の周波数応答の大きさ */
export function quartercarGain(input: QuartercarInput, w: number): QuartercarGain {
	const { ms, mu, ks, cs, kt } = input;
	const m = ms + mu;
	const w2 = w * w;
	const den = Math.hypot(ms * mu * w2 * w2 - (m * ks + ms * kt) * w2 + kt * ks, w * cs * (kt - m * w2));
	const k = kt * w2 / den;
	return {
		accel: k * Math.hypot(ks, cs * w),
		stroke: k * ms,
		load: k * Math.hypot(m * ks - ms * mu * w2, m * cs * w),
	};
}

/** ばねとダンパを変えても動かない点。加速度は √(kt/mu)、ストロークは √(kt/(ms+mu)) [rad/s] */
export function invariantPoints(input: QuartercarInput): { accel: { w: number; gain: number }; stroke: { w: number; gain: number } } {
	const { ms, mu, kt } = input;
	return {
		accel: { w: Math.sqrt(kt / mu), gain: kt / ms },
		stroke: { w: Math.sqrt(kt / (ms + mu)), gain: (ms + mu) / ms },
	};
}

/** 伝達関数の分母の根。減衰があるので、どれも実部は負になる */
export function quartercarPoles(input: QuartercarInput): Complex[] {
	const { ms, mu, ks, cs, kt } = input;
	const m = ms + mu;
	return scaledRoots([kt * ks, kt * cs, m * ks + ms * kt, m * cs, ms * mu]);
}

/** 周波数応答の図の、等間隔（対数）の点の数 */
const SWEEP_POINTS = 300;

/** 周波数応答の図の角振動数の並び（対数で等間隔。減衰が小さいときに山を飛ばさないように、極のまわりを足す） */
export function sweepFrequencies(input: QuartercarInput): number[] {
	const [w1, w2] = naturalFrequencies(input);
	const inv = invariantPoints(input);
	const lo = Math.min(w1, inv.stroke.w) / 10;
	const hi = Math.max(w2, inv.accel.w) * 10;
	const out: number[] = [];
	for (let k = 0; k <= SWEEP_POINTS; k++) out.push(lo * (hi / lo) ** (k / SWEEP_POINTS));
	for (const [re, im] of quartercarPoles(input)) {
		if (!(im > 0)) continue;
		for (const d of [0, 0.5, 1, 2, 4, 8, 16, 32]) out.push(im + d * re, im - d * re);
	}
	return out.filter(w => w >= lo && w <= hi).sort((a, b) => a - b);
}

//#endregion

//#region 粗い路面の実効値

export type QuartercarRms = {
	/** 車体の加速度 [m/s²] */
	accel: number;
	/** ストローク [m] */
	stroke: number;
	/** 接地荷重の変動 [N] */
	load: number;
	/** 接地荷重の実効値の 3 倍が静的な荷重を超える（タイヤが離れるので線形の計算が合わない） */
	lift: boolean;
};

/** 路面の速度の片側パワースペクトル密度 g [(m/s)²/Hz] のときの実効値 */
export function rmsOf(input: QuartercarInput, g: number): Omit<QuartercarRms, 'lift'> {
	const { ms, mu, ks, cs, kt } = input;
	const m = ms + mu;
	const a = ks / ms;
	return {
		accel: Math.sqrt(g / 4 * (m * a * a / cs + kt * cs / ms / ms)),
		stroke: Math.sqrt(g / 4 * m / cs),
		load: Math.sqrt(g / 4 * ((mu * (kt - m * a) ** 2 + m * m * ks * a) / cs + m * m * kt * cs / ms / ms)),
	};
}

/** 路面の速度の片側パワースペクトル密度 4π² Gd(n0) n0² v [(m/s)²/Hz] */
export function roadVelocityPsd(road: { gd: number; v: number }): number {
	return 4 * Math.PI * Math.PI * road.gd * N0 * N0 * road.v;
}

//#endregion

//#region 段差

/** 進める段の数の上限（速い車輪の揺れがいつまでも残る車で、計算が長くならないように） */
export const QUARTERCAR_MAX_STEPS = 20000;
/** それぞれの応答を、時定数の何倍まで見るか */
const SPAN_TAU = 5;
/** 揺れは何周期まで見るか（減衰が小さいとき） */
const MAX_PERIODS = 8;
/** 速い応答と遅い応答の比の上限。行列の指数関数の丸めの誤差がこの比で増える（1e9 で段差の最後の高さの誤差は 1e-5 より小さい。試験で確かめた） */
export const QUARTERCAR_MAX_STIFFNESS = 1e9;
/** 図の横を分ける数。それぞれの中の最小と最大だけを残すので、点の数はこの 2 倍まで */
const BUCKETS = 300;

/** 高さ 1 m の段差に対する動き（線形なので、書いた高さは掛けるだけでよい） */
export type QuartercarStep = {
	/** [時間 s, 車体の変位 m] */
	body: [number, number][];
	/** [時間 s, 車輪の変位 m] */
	wheel: [number, number][];
	tEnd: number;
	/** 車体の変位の最大 [m] */
	bodyMax: number;
	/** ストロークの大きさの最大 [m] */
	strokeMax: number;
	/** 接地荷重の減りの最大 [N]（減らなければ 0） */
	unload: number;
	/** 見ている時間の終わりで、車体が段差の高さの ±2% に入っている */
	settled: boolean;
};

/** 段差の動きを出さない理由: stiff は速い応答と遅い応答の差が大きすぎる、failed は計算が止まった */
export type QuartercarStepNone = 'stiff' | 'failed';

/** 図に描く点を減らす。横を等分し、それぞれの中の最小と最大を時間の順に残す（山を消さないため） */
function thin(t: number[], y: number[], tEnd: number): [number, number][] {
	const out: [number, number][] = [];
	let i = 0;
	while (i < t.length) {
		const b = Math.floor(t[i] / tEnd * BUCKETS);
		let lo = i;
		let hi = i;
		for (; i < t.length && Math.floor(t[i] / tEnd * BUCKETS) === b; i++) {
			if (y[i] < y[lo]) lo = i;
			if (y[i] > y[hi]) hi = i;
		}
		const first = Math.min(lo, hi);
		const last = Math.max(lo, hi);
		out.push([t[first], y[first]]);
		if (last !== first) out.push([t[last], y[last]]);
	}
	return out;
}

/**
 * 止まった状態で、路面の高さが急に 1 m 変わったときの動き。刻みごとに行列の指数関数で厳密に進める。
 * 刻みは小さく始め、まだ残っている揺れの 1 周期に 60 点ほど取れるところまで 2 倍ずつ広げる
 */
export function stepResponse(input: QuartercarInput): QuartercarStep | QuartercarStepNone {
	const { ms, mu, ks, cs, kt } = input;
	// 減衰がごく小さいと、根の実部が丸めで 0 になることがある
	const modes = quartercarPoles(input).map(([re, im]) => ({ sigma: Math.max(0, -re), wd: Math.abs(im), abs: Math.hypot(re, im) }));
	if (modes.length !== 4 || !modes.every(p => Number.isFinite(p.abs) && (p.sigma > 0 || p.wd > 0))) return 'failed';
	const fast = Math.max(...modes.map(p => p.abs));
	const span = Math.max(...modes.map(p => Math.min(SPAN_TAU / p.sigma, p.wd > 0 ? MAX_PERIODS * 2 * Math.PI / p.wd : Infinity)));
	if (fast * span > QUARTERCAR_MAX_STIFFNESS) return 'stiff';

	// 状態 [zs, żs, zu, żu]。路面の高さ 1 を一定の入力にする
	const a: Mat = [
		[0, 1, 0, 0],
		[-ks / ms, -cs / ms, ks / ms, cs / ms],
		[0, 0, 0, 1],
		[ks / mu, cs / mu, -(ks + kt) / mu, -cs / mu],
	];
	const b = [0, 0, 0, kt / mu];
	let dt = 0.05 / fast;
	let z = zoh(a, b, dt);
	if (z == null) return 'failed';
	const ts = [0];
	const zs = [0];
	const zu = [0];
	let x = [0, 0, 0, 0];
	let t = 0;
	let bodyMax = 0;
	let strokeMax = 0;
	let wheelMax = 0;
	for (let n = 0; n < QUARTERCAR_MAX_STEPS && t < span; n++) {
		// 1e-6 より小さくなった揺れは追わない
		const wd = Math.max(0, ...modes.filter(p => p.sigma * t < 14).map(p => p.wd));
		const want = Math.min(span / 400, 0.04 * t, wd > 0 ? 0.1 / wd : Infinity);
		if (2 * dt <= want) {
			dt *= 2;
			z = zoh(a, b, dt);
			if (z == null) return 'failed';
		}
		const { phi, gamma } = z;
		const p = x;
		x = phi.map((row, i) => row[0] * p[0] + row[1] * p[1] + row[2] * p[2] + row[3] * p[3] + gamma[i]);
		if (!x.every(Number.isFinite)) return 'failed';
		t += dt;
		ts.push(t);
		zs.push(x[0]);
		zu.push(x[2]);
		bodyMax = Math.max(bodyMax, x[0]);
		strokeMax = Math.max(strokeMax, Math.abs(x[0] - x[2]));
		wheelMax = Math.max(wheelMax, x[2]);
	}
	return {
		body: thin(ts, zs, t),
		wheel: thin(ts, zu, t),
		tEnd: t,
		bodyMax,
		strokeMax,
		// 揺り返さずに 1 に近づくだけのときの丸めの残りは 0 とみなす
		unload: wheelMax > 1 + 1e-6 ? kt * (wheelMax - 1) : 0,
		settled: Math.abs(x[0] - 1) <= 0.02,
	};
}

//#endregion

//#region まとめて解く

export type QuartercarResult = {
	/** 静的な接地荷重 [N] */
	weight: number;
	/** 減衰を除いた固有振動数 [Hz]（小さい順） */
	freqs: [number, number];
	/** 周波数応答。f は [Hz] */
	sweep: { f: number; gain: QuartercarGain }[];
	invariants: { accel: { f: number; gain: number }; stroke: { f: number; gain: number } };
	rms: QuartercarRms | null;
	step: QuartercarStep | null;
	stepNone: QuartercarStepNone | null;
	/** タイヤが離れ始める段差の高さ [m]（荷重が減らなければ null） */
	liftBump: number | null;
	/** 書いた段差でタイヤが離れる */
	bumpLift: boolean;
};

export function solveQuartercar(input: QuartercarInput): QuartercarResult | null {
	const weight = staticLoad(input);
	const [w1, w2] = naturalFrequencies(input);
	const hz = (w: number) => w / (2 * Math.PI);
	// 質量の比が極端だと、共振の点で分母が丸めで 0 になることがある。その点だけを除く
	const sweep = sweepFrequencies(input).map(w => ({ f: hz(w), gain: quartercarGain(input, w) })).filter(p => Object.values(p.gain).every(Number.isFinite));
	if (![w1, w2].every(Number.isFinite) || sweep.length < 2) return null;
	const inv = invariantPoints(input);
	let rms: QuartercarRms | null = null;
	if (input.road != null) {
		const r = rmsOf(input, roadVelocityPsd(input.road));
		rms = { ...r, lift: 3 * r.load > weight };
	}
	const s = stepResponse(input);
	const step = typeof s === 'string' ? null : s;
	const liftBump = step != null && step.unload > 0 ? weight / step.unload : null;
	return {
		weight,
		freqs: [hz(w1), hz(w2)],
		sweep,
		invariants: {
			accel: { f: hz(inv.accel.w), gain: inv.accel.gain },
			stroke: { f: hz(inv.stroke.w), gain: inv.stroke.gain },
		},
		rms,
		step,
		stepNone: typeof s === 'string' ? s : null,
		liftBump,
		bumpLift: liftBump != null && input.bump > liftBump,
	};
}

//#endregion
