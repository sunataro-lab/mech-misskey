/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[windtri tas=120 tc=90 wd=30 ws=20]: 風の三角形（Mech-Misskey で追加。mech.13）。
//
// 平面の三角法で、真コース TC に沿って飛ぶための機首方位と対地速度を求める。方位はすべて真方位で、北から時計回りの度。
//   δ = ψw − TC（ψw は風向 = 風が吹いてくる方位）
//   向かい風成分 H = V_w cos δ（正なら向かい風、負なら追い風。コースに対する値）
//   横風成分   X = V_w sin δ（正なら右から、負なら左から。コースに対する値）
//   偏流の修正角 WCA = arcsin(X / V_a)（正なら右へ、つまり機首をコースより時計回りに向ける）
//   機首方位 HDG = TC + WCA（0 以上 360 未満に畳む）
//   対地速度 GS = V_a cos WCA − H
// 導出: 対気速度のベクトル a（大きさ V_a、向き HDG）と風のベクトル w（大きさ V_w、向き ψw + 180°）の和が
//   対地速度のベクトル（向き TC）になるので、コースに直交する成分が 0、コースに沿う成分が GS。
//   直交: V_a sin(HDG − TC) − V_w sin(ψw − TC) = 0 → sin WCA = X / V_a
//   沿う: V_a cos(HDG − TC) − V_w cos(ψw − TC) = GS
// 解なし:
//   |X| ≥ V_a のとき（横風に機首を向けきっても流される。ちょうど等しいときも、機首がコースと直角になるので解なしにする）
//   GS ≤ 0 のとき（向かい風が強すぎてコースを進めない）。arcsin のもう 1 つの解 180° − WCA は
//   GS' = −V_a cos WCA − H ≤ GS なので、こちらも進めない
// 風は一様で一定、磁気偏差・自差は入れない。単位は速さが kt、角度が度（速さの単位は答えの比に効かないので、計算はどの単位でも同じ）

import { finiteNumber } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const WINDTRI_MAX_LENGTH = 400;

/** 引数の範囲（open なら min ちょうどは許さない） */
export const WINDTRI_RANGES = {
	/** 真対気速度 [kt] */
	tas: { def: 120, min: 0, max: 2000, open: true },
	/** 真コース [°] */
	tc: { def: 0, min: 0, max: 360 },
	/** 風向（風が吹いてくる方位）[°] */
	wd: { def: 0, min: 0, max: 360 },
	/** 風速 [kt] */
	ws: { def: 0, min: 0, max: 500 },
} as const satisfies Record<string, { def: number; min: number; max: number; open?: boolean }>;

export type WindtriKey = keyof typeof WINDTRI_RANGES;

export type WindtriErrorCode =
	| 'tooLong' // 長すぎる
	| 'syntax' // 名前=値 の形でない語がある・同じ名前が 2 つ
	| 'option' // 知らない名前・数として読めない（detail に名前）
	| 'range'; // 範囲の外（detail に名前）

export class WindtriError extends Error {
	constructor(public code: WindtriErrorCode, public detail = '') {
		super(`windtri: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

/** 読んだ引数（kt と度のまま） */
export type WindtriInput = Record<WindtriKey, number>;

const KNOWN = Object.keys(WINDTRI_RANGES) as WindtriKey[];

/** `$[windtri …]` の中身を読む。読めなければ WindtriError */
export function parseWindtri(src: string): WindtriInput {
	if (src.length > WINDTRI_MAX_LENGTH) throw new WindtriError('tooLong');
	const a = splitArgs(src);
	if (a == null) throw new WindtriError('tooLong');
	if (a.rest.length > 0 || a.dup.length > 0) throw new WindtriError('syntax');
	for (const key of a.kv.keys()) {
		if (!(KNOWN as string[]).includes(key)) throw new WindtriError('option', key);
	}
	const val = {} as WindtriInput;
	for (const key of KNOWN) {
		const s: { def: number; min: number; max: number; open?: boolean } = WINDTRI_RANGES[key];
		const raw = a.kv.get(key);
		const v = raw == null ? s.def : finiteNumber(raw);
		if (v == null) throw new WindtriError('option', key);
		if (raw != null && (v > s.max || v < s.min || (s.open === true && v === s.min))) throw new WindtriError('range', key);
		val[key] = v;
	}
	return val;
}

/** 角度を 0 以上 360 未満に畳む */
export function wrap360(deg: number): number {
	const r = deg % 360;
	const w = r < 0 ? r + 360 : r;
	// −1e-15 のような値が 360 になるのを防ぐ
	return w >= 360 ? 0 : w;
}

/** 解けたとき */
export type WindtriSolved = {
	kind: 'ok';
	/** 偏流の修正角 [°]（正なら右へ） */
	wca: number;
	/** 機首方位 [°]（0 以上 360 未満） */
	hdg: number;
	/** 対地速度 [kt]（正） */
	gs: number;
	/** 向かい風成分 [kt]（正なら向かい風、負なら追い風） */
	head: number;
	/** 横風成分 [kt]（正なら右から、負なら左から） */
	cross: number;
};

/** 解けないとき（cross: 横風が TAS 以上、gs: 対地速度が 0 以下）。GS は gs のときだけ意味がある */
export type WindtriNone = {
	kind: 'cross' | 'gs';
	head: number;
	cross: number;
	/** gs のときの対地速度 [kt]（0 以下）。cross のときは null */
	gs: number | null;
};

export type WindtriResult = WindtriSolved | WindtriNone;

const DEG = Math.PI / 180;

/** 風の三角形を解く */
export function solveWindtri(input: WindtriInput): WindtriResult {
	const { tas, tc, wd, ws } = input;
	// 度のまま差を取ってから rad に直す（tc と wd が同じなら δ はちょうど 0）
	const delta = (wd - tc) * DEG;
	// + 0 で −0 を 0 にする（風速 0 のとき sin の符号が残らないように）
	const head = ws * Math.cos(delta) + 0;
	const cross = ws * Math.sin(delta) + 0;
	if (!(Math.abs(cross) < tas)) return { kind: 'cross', head, cross, gs: null };
	const wcaRad = Math.asin(cross / tas);
	const gs = tas * Math.cos(wcaRad) - head;
	// 丸めの誤差で 0 がわずかに正になるのを、TAS の 1e-9 倍までは 0 とみなす
	if (!(gs > 1e-9 * tas)) return { kind: 'gs', head, cross, gs: Math.min(gs, 0) };
	const wca = wcaRad / DEG;
	return { kind: 'ok', wca, hdg: wrap360(tc + wca), gs, head, cross };
}

// ---- 表示の小物 ----

/** 小数 d 桁で丸めた文字（−0 は 0 にする。有限でなければ —） */
export function fixed(v: number, d = 1): string {
	if (!Number.isFinite(v)) return '—';
	const s = v.toFixed(d);
	return Number(s) === 0 ? (0).toFixed(d) : s;
}

/**
 * 方位を 3 桁の整数部と小数 1 桁で（例 081.7）。丸めて 0 になる北は、航空の慣例で 360.0 と書く
 */
export function headingText(deg: number): string {
	if (!Number.isFinite(deg)) return '—';
	const r = Math.round(wrap360(deg) * 10) / 10;
	const v = r === 0 || r >= 360 ? 360 : r;
	return v.toFixed(1).padStart(5, '0');
}

// ---- 図の座標 ----

/** 方位 [°] と大きさから、東・北の成分 */
export function vec(bearingDeg: number, mag: number): [number, number] {
	return [mag * Math.sin(bearingDeg * DEG), mag * Math.cos(bearingDeg * DEG)];
}

export type WindtriFigure = {
	/** 風のベクトルの先（出発点から、風下へ）[kt] の東・北 */
	wind: [number, number];
	/** 対地速度のベクトルの先 [kt]。解なしなら null */
	ground: [number, number] | null;
	/** 図に収める半径 [kt]（出発点から一番遠い所） */
	extent: number;
};

/**
 * 図の点。作図は航空の教本の手順（コースの線を引き、出発点から風を描き、その先から TAS の長さでコースの線と交わる所を取る）と同じ並べ方:
 * 出発点 O → 風の先 W（風のベクトル）、W → G（対気速度、機首方位）、O → G（対地速度、コース）。
 * 解なしでは G が無いので、W を中心に半径 TAS の円を描く（コースの線に届かない様子が見える）
 */
export function windtriFigure(input: WindtriInput, r: WindtriResult): WindtriFigure {
	const wind = vec(input.wd + 180, input.ws);
	if (r.kind === 'ok') {
		const ground = vec(input.tc, r.gs);
		// 三角形は O・W・G の凸包の中なので、O から W と G までの遠い方で足りる
		return { wind, ground, extent: Math.max(input.ws, r.gs) };
	}
	return { wind, ground: null, extent: input.ws + input.tas };
}
