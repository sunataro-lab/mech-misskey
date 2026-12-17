/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工房の衝突の題材（バードストライクとデブリの衝突。Mech-Misskey で追加。mech.9）で共通の部品。
// 計算は軸対称（sph-axi.ts）。描くための様子（コマ）は、粒子の (r, z)、種類、色の値（速さ・相当応力・圧力を、それぞれ基準の値で割って 0〜VAL_MAX を 0〜255 に詰めたもの）。
// mech.2: 速さと応力を 1 つの絵に混ぜず、どれで塗るかを選べるようにした（2026-12-16 のユーザーの要望）

import { stepAxi, vonMises } from '@/utility/sph-axi.js';
import type { AxiSystem } from '@/utility/sph-axi.js';

/** 粒子の種類（色の付け方が変わる） */
export const KIND_HIT = 0;
export const KIND_TARGET = 1;
export const KIND_CLAMP = 2;
export const KIND_FAILED = 3;

/** 色の値の上限（これより大きい値は同じ色） */
export const VAL_MAX = 1.5;
/** 動画のために記録するコマの数の上限（決まったシミュレーション時刻ごとに 1 つ） */
export const FRAME_MAX = 240;

/** 描く範囲 [m]。横は −r1〜r1（軸の向こうは映して描く）、縦は z0〜z1 */
export type ImpactView = { r1: number; z0: number; z1: number };

/** 色の値の基準（速さ [m/s]・相当応力 [Pa]・圧力 [Pa]）。色の帯の数値は 0〜VAL_MAX × これ */
export type ImpactColorRef = { v: number; seq: number; p: number };

export type ImpactFrame = {
	t: number;
	/** 粒子の (r, z) [m] */
	pos: Float32Array;
	kind: Uint8Array;
	/** 速さ ÷ ref.v（0〜255 が 0〜VAL_MAX） */
	spd: Uint8Array;
	/** 相当応力 ÷ ref.seq */
	seq: Uint8Array;
	/** 圧力（引張は 0）÷ ref.p */
	prs: Uint8Array;
	ref: ImpactColorRef;
	/** 相（0 固体、1 溶融、2 気化し始め、3 気化。数えない題材は 0） */
	phase: Uint8Array;
};

export function quantize(v: number): number {
	if (!(v > 0)) return 0;
	return Math.min(255, Math.round(v / VAL_MAX * 255));
}

export function frameOf(sys: AxiSystem, kindOf: (i: number) => number, ref: ImpactColorRef): ImpactFrame {
	let n = 0;
	for (let i = 0; i < sys.n; i++) n += sys.active[i];
	const pos = new Float32Array(n * 2);
	const kind = new Uint8Array(n);
	const spd = new Uint8Array(n);
	const seq = new Uint8Array(n);
	const prs = new Uint8Array(n);
	const phase = new Uint8Array(n);
	let k = 0;
	for (let i = 0; i < sys.n; i++) {
		if (sys.active[i] === 0) continue;
		pos[k * 2] = sys.x[i];
		pos[k * 2 + 1] = sys.y[i];
		kind[k] = kindOf(i);
		spd[k] = quantize(Math.hypot(sys.vx[i], sys.vy[i]) / ref.v);
		seq[k] = quantize(vonMises(sys.sxx[i], sys.syy[i], sys.stt[i], sys.sxy[i]) / ref.seq);
		prs[k] = quantize(sys.p[i] / ref.p);
		phase[k] = sys.phase[i];
		k++;
	}
	return { t: sys.t, pos, kind, spd, seq, prs, ref, phase };
}

export type Advance = (budgetMs: number, now: () => number) => 'running' | 'end' | 'diverged';

/**
 * ステップを進める関数を作る。tEnd に着いたら end。ステップごとに record を呼び、
 * tEnd / FRAME_MAX ごとにコマを frames に足す（取り出すのは takeFrames）
 */
export function makeAdvance(sys: AxiSystem, tEnd: number, record: () => void, frame: () => ImpactFrame): { advance: Advance; takeFrames: () => ImpactFrame[] } {
	const every = tEnd / FRAME_MAX;
	let next = 0;
	let frames: ImpactFrame[] = [];
	let count = 0;
	const capture = () => {
		if (count >= FRAME_MAX + 1 || sys.t + 1e-15 < next) return;
		frames.push(frame());
		count++;
		next += every;
	};
	const advance: Advance = (budgetMs, now) => {
		const start = now();
		capture();
		for (;;) {
			for (let k = 0; k < 8; k++) {
				if (sys.t >= tEnd) return 'end';
				if (stepAxi(sys) === 'diverged') return 'diverged';
				record();
				capture();
			}
			if (now() - start >= budgetMs) return 'running';
		}
	};
	const takeFrames = () => {
		const f = frames;
		frames = [];
		return f;
	};
	return { advance, takeFrames };
}

/** 質量で重みを付けた割合（板の降伏など） */
export function massFraction(sys: AxiSystem, pick: (i: number) => boolean, hit: (i: number) => boolean): number {
	let all = 0; let yes = 0;
	for (let i = 0; i < sys.n; i++) {
		if (!pick(i)) continue;
		all += sys.mass[i];
		if (hit(i)) yes += sys.mass[i];
	}
	return all > 0 ? yes / all : 0;
}

export function plainObject(v: unknown, keys: readonly string[]): Record<string, unknown> | null {
	if (typeof v !== 'object' || v == null || Array.isArray(v)) return null;
	const o = v as Record<string, unknown>;
	const own = Object.keys(o);
	if (own.length !== keys.length) return null;
	for (const k of own) if (!keys.includes(k)) return null;
	return o;
}

type Range = readonly [number, number];

/** 範囲の表どおりの数か（両端を含む）。表に無い項目（選ぶもの）は見ない */
export function outOfRange<K extends string>(a: { [P in NoInfer<K>]: unknown }, ranges: Record<K, Range>): boolean {
	for (const key of Object.keys(ranges) as K[]) {
		const v = a[key];
		const [lo, hi] = ranges[key];
		if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return true;
	}
	return false;
}
