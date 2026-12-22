/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[cutting D=10 z=4 vc=120 fz=0.05 ap=5 ae=2 L=200]: フライス加工の切削条件（Mech-Misskey で追加。mech.14）。
//
// 式は Sandvik Coromant "Formulas and definitions for milling (metric)" の形:
//   切削速度 vc = π D n / 1000 [m/min]（D は工具の直径 mm、n は主軸の回転数 min⁻¹）
//   回転数   n  = 1000 vc / (π D) [min⁻¹]
//   送り速度 vf = fz · z · n [mm/min]（fz は 1 刃あたりの送り mm、z は刃数）
//   材料除去率 Q = ap · ae · vf / 1000 [cm³/min]（ap は切込み mm、ae は切削幅 mm）
// 原典の D は切込み ap の位置での切削の直径（Dcap）。ここでは工具の直径をそのまま使う（ボールエンドミルなどでは違う）。
// 原典の z は有効な刃数（zc）。
// 加工時間 t = L / vf [min]（L は送りの方向の長さ mm）。この式の出典は確かめていない（速さ = 距離 / 時間 からの自明な形）。
// 工具の進入・逃げの長さや加減速は入れていない。
// 平均の切りくずの厚さ hm は、Sandvik の式を原典で確かめられなかったので入れていない。
// 材料ごとの推奨の切削速度も、原典で確かめられないので入れていない。

import { finiteNumber } from '@/utility/mech-expr.js';
import { splitArgs } from '@/utility/mech-args.js';

/** 原文の長さの上限（文字）。mech-args.ts の ARGS_MAX_LENGTH と同じ */
export const CUTTING_MAX_LENGTH = 400;

/**
 * 引数の範囲（両端を含む）。下限は、計算の値が 0・∞ にならない（桁があふれない）ように 0 より少し上に置いた。
 * 上限は、大きな正面フライス・高速の主軸・高送りの工具までを含む物理的に妥当な幅
 */
export const CUTTING_RANGES = {
	/** 工具の直径 [mm] */
	D: { min: 0.01, max: 1000 },
	/** 刃数（整数） */
	z: { min: 1, max: 200 },
	/** 切削速度 [m/min] */
	vc: { min: 0.1, max: 5000 },
	/** 主軸の回転数 [min⁻¹] */
	n: { min: 1, max: 500000 },
	/** 1 刃あたりの送り [mm] */
	fz: { min: 0.0001, max: 10 },
	/** 切込み [mm] */
	ap: { min: 0.001, max: 1000 },
	/** 切削幅 [mm]（さらに D 以下） */
	ae: { min: 0.001, max: 1000 },
	/** 送りの方向の長さ [mm] */
	L: { min: 0.001, max: 1000000 },
} as const satisfies Record<string, { min: number; max: number }>;

export type CuttingKey = keyof typeof CUTTING_RANGES;

/** 書かなければならない引数（ほかに vc か n のどちらか一方） */
export const CUTTING_REQUIRED = ['D', 'z', 'fz'] as const satisfies readonly CuttingKey[];

export type CuttingErrorCode =
	| 'tooLong' // 長すぎる
	| 'syntax' // 名前=値 の形でない語がある・同じ名前が 2 つ
	| 'option' // 知らない名前・数として読めない（detail に名前）
	| 'missing' // 書かなければならない引数が無い（detail に名前）
	| 'speed' // vc も n も無い
	| 'both' // vc と n の両方がある
	| 'integer' // z が整数でない
	| 'range' // 範囲の外（detail に名前）
	| 'aeOverD'; // ae が D より大きい

export class CuttingError extends Error {
	constructor(public code: CuttingErrorCode, public detail = '') {
		super(`cutting: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

/** 読んだ引数（書かなかったものは null） */
export type CuttingInput = {
	D: number;
	z: number;
	fz: number;
	vc: number | null;
	n: number | null;
	ap: number | null;
	ae: number | null;
	L: number | null;
};

const KNOWN = Object.keys(CUTTING_RANGES) as CuttingKey[];

function inRange(key: CuttingKey, v: number): boolean {
	const r = CUTTING_RANGES[key];
	return v >= r.min && v <= r.max;
}

/** `$[cutting …]` の中身を読む。読めなければ CuttingError */
export function parseCutting(src: string): CuttingInput {
	if (src.length > CUTTING_MAX_LENGTH) throw new CuttingError('tooLong');
	const a = splitArgs(src);
	if (a == null) throw new CuttingError('tooLong');
	if (a.rest.length > 0 || a.dup.length > 0) throw new CuttingError('syntax');
	for (const key of a.kv.keys()) {
		if (!(KNOWN as string[]).includes(key)) throw new CuttingError('option', key);
	}
	const val: Partial<Record<CuttingKey, number>> = {};
	for (const key of KNOWN) {
		const raw = a.kv.get(key);
		if (raw == null) continue;
		const v = finiteNumber(raw);
		if (v == null) throw new CuttingError('option', key);
		val[key] = v;
	}
	for (const key of CUTTING_REQUIRED) {
		if (val[key] == null) throw new CuttingError('missing', key);
	}
	if (val.vc != null && val.n != null) throw new CuttingError('both');
	if (val.vc == null && val.n == null) throw new CuttingError('speed');
	if (val.z != null && !Number.isInteger(val.z)) throw new CuttingError('integer', 'z');
	for (const key of KNOWN) {
		const v = val[key];
		if (v != null && !inRange(key, v)) throw new CuttingError('range', key);
	}
	const D = val.D as number;
	if (val.ae != null && val.ae > D) throw new CuttingError('aeOverD');
	return {
		D,
		z: val.z as number,
		fz: val.fz as number,
		vc: val.vc ?? null,
		n: val.n ?? null,
		ap: val.ap ?? null,
		ae: val.ae ?? null,
		L: val.L ?? null,
	};
}

// ---- 式 ----

/** 切削速度 vc [m/min] = π D n / 1000 */
export function cuttingSpeed(D: number, n: number): number {
	return Math.PI * D * n / 1000;
}

/** 回転数 n [min⁻¹] = 1000 vc / (π D) */
export function spindleSpeed(D: number, vc: number): number {
	return 1000 * vc / (Math.PI * D);
}

/** 送り速度 vf [mm/min] = fz · z · n */
export function tableFeed(fz: number, z: number, n: number): number {
	return fz * z * n;
}

/** 材料除去率 Q [cm³/min] = ap · ae · vf / 1000 */
export function removalRate(ap: number, ae: number, vf: number): number {
	return ap * ae * vf / 1000;
}

/** 加工時間 [min] = L / vf（出典は確かめていない。進入・逃げ・加減速は入れない） */
export function machiningTime(L: number, vf: number): number {
	return L / vf;
}

/** 計算した値の、書ける範囲からの外れ（求めた側の値だけ。入力の範囲は parseCutting で見ている） */
export type CuttingWarn = { key: 'n' | 'vc'; value: number };

export type CuttingResult = {
	/** 回転数 [min⁻¹]（書いたものか求めたもの） */
	n: number;
	/** 切削速度 [m/min]（書いたものか求めたもの） */
	vc: number;
	/** どちらを書いたか */
	given: 'vc' | 'n';
	/** 送り速度 [mm/min] */
	vf: number;
	/** 1 回転あたりの送り fz · z [mm]（vf / n と同じ） */
	fn: number;
	/** 材料除去率 [cm³/min]。ap と ae の両方があるときだけ */
	q: number | null;
	/** 加工時間 [min]。L があるときだけ */
	time: number | null;
	/** ae / D（ae があるときだけ） */
	aeRatio: number | null;
	/** 求めた回転数・切削速度が、書ける範囲の外のとき */
	warn: CuttingWarn | null;
};

/** 切削条件を求める */
export function solveCutting(input: CuttingInput): CuttingResult {
	const { D, z, fz } = input;
	let n: number;
	let vc: number;
	let given: 'vc' | 'n';
	let warn: CuttingWarn | null = null;
	if (input.vc != null) {
		given = 'vc';
		vc = input.vc;
		n = spindleSpeed(D, vc);
		if (!inRange('n', n)) warn = { key: 'n', value: n };
	} else {
		given = 'n';
		n = input.n as number;
		vc = cuttingSpeed(D, n);
		if (!inRange('vc', vc)) warn = { key: 'vc', value: vc };
	}
	const vf = tableFeed(fz, z, n);
	const q = input.ap != null && input.ae != null ? removalRate(input.ap, input.ae, vf) : null;
	const time = input.L != null ? machiningTime(input.L, vf) : null;
	const aeRatio = input.ae != null ? input.ae / D : null;
	return { n, vc, given, vf, fn: fz * z, q, time, aeRatio, warn };
}

// ---- 図（工具を上から見た形） ----

export type CuttingFigure = {
	/** 工具の円の半径（図の単位） */
	r: number;
	/** 削る帯（切削幅 ae）の深さ（図の単位。円の上端から） */
	depth: number;
	/** 円の中で削る帯に入る部分（弓形）の path。ae = D なら円全体 */
	segment: string;
};

/**
 * 工具の円（中心 cx, cy、半径 r）と、円の上端から ae の帯が円に重なる弓形。
 * SVG の座標（y は下向き）。帯は円の上側に置く
 */
export function cuttingFigure(D: number, ae: number, cx: number, cy: number, r: number): CuttingFigure {
	const ratio = Math.min(Math.max(ae / D, 0), 1);
	const depth = 2 * r * ratio;
	const f = (v: number) => Number(v.toFixed(2)).toString();
	if (ratio >= 1) {
		// 全幅（溝削り）: 円全体
		const segment = `M${f(cx - r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 1 ${f(cx + r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 1 ${f(cx - r)} ${f(cy)}Z`;
		return { r, depth, segment };
	}
	const y0 = cy - r + depth;
	const dy = depth - r;
	const w = Math.sqrt(Math.max(r * r - dy * dy, 0));
	const large = depth > r ? 1 : 0;
	// 左の点から右の点へ、上を回る（画面では時計回り = sweep 1）
	const segment = `M${f(cx - w)} ${f(y0)}A${f(r)} ${f(r)} 0 ${large} 1 ${f(cx + w)} ${f(y0)}Z`;
	return { r, depth, segment };
}
