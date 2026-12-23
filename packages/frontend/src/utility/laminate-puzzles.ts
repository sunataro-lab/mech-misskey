/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 積層の設計パズル（/mech-laminate?puzzle=…。Mech-Misskey で追加）の課題と判定。
// 0・+45・−45・90 の層を積んで、与えた荷重（N [N/mm]・M [N·mm/mm]）で最初の層が壊れない（Tsai-Wu の倍率 ≥ 1）積層を組む。
// 計算は古典積層理論（composite.ts）。温度差（硬化の残留応力）は入れない。層の数が目安（総当たりの最小）以下なら ★

import { LAMINA_PRESETS, abd, layupLabel, loadFactor, respond } from '@/utility/composite.js';
import type { LaminaKey, Laminate, V3 } from '@/utility/composite.js';

/** 積める層の向き [°] */
export const LAMINATE_PLY_ANGLES = [0, 45, -45, 90] as const;
export type PlyAngle = typeof LAMINATE_PLY_ANGLES[number];

/** 入力の上限（対称を求める問題は、半分の層の数。全体ではその 2 倍） */
export const LAMINATE_PUZZLE_INPUT = { maxPlies: 16, maxHalf: 8 } as const;

/** 破壊基準は Tsai-Wu、F12* は −1/2（composite.ts の既定と同じ） */
export const LAMINATE_PUZZLE_F12 = -0.5;

export type LaminatePuzzle = {
	/** 翻訳の _mech._laminatePuzzle の題と説明の鍵 */
	key: string;
	mat: LaminaKey;
	/** 面内の力 [Nx, Ny, Nxy] [N/mm] と、モーメント [Mx, My, Mxy] [N·mm/mm] */
	N: V3;
	M: V3;
	/** 対称の積層を求めるか（求めるときは、半分を外側から中央へ積み、残りは鏡に写す） */
	symmetric: boolean;
	/** つり合い（+45 と −45 が同じ数）を求めるか */
	balanced: boolean;
	/** 目安の層の数（全体の数。総当たりの最小。試験で確かめる） */
	par: number;
};

export const LAMINATE_PUZZLES: LaminatePuzzle[] = [
	{ key: 'pull', mat: 'cfrp', N: [400, 0, 0], M: [0, 0, 0], symmetric: false, balanced: false, par: 3 },
	{ key: 'cross', mat: 'cfrp', N: [300, 60, 0], M: [0, 0, 0], symmetric: false, balanced: false, par: 5 },
	{ key: 'shear', mat: 'cfrp', N: [0, 0, 100], M: [0, 0, 0], symmetric: true, balanced: true, par: 4 },
	{ key: 'push', mat: 'cfrp', N: [-200, 0, 0], M: [0, 0, 0], symmetric: true, balanced: false, par: 4 },
	{ key: 'vessel', mat: 'cfrp', N: [100, 200, 0], M: [0, 0, 0], symmetric: true, balanced: false, par: 4 },
	{ key: 'torque', mat: 'cfrp', N: [200, 0, 80], M: [0, 0, 0], symmetric: true, balanced: true, par: 6 },
	{ key: 'kevlar', mat: 'afrp', N: [200, 0, 0], M: [25, 0, 0], symmetric: true, balanced: false, par: 4 },
	{ key: 'bend', mat: 'cfrp', N: [0, 0, 0], M: [60, 0, 0], symmetric: true, balanced: false, par: 6 },
	{ key: 'glass', mat: 'gfrp', N: [100, 100, 50], M: [0, 0, 0], symmetric: true, balanced: true, par: 10 },
	{ key: 'wing', mat: 'cfrp', N: [300, 100, 100], M: [40, 0, 0], symmetric: true, balanced: true, par: 8 },
];

export function puzzleIndexOf(key: string | undefined): number {
	if (key == null) return 0;
	const i = LAMINATE_PUZZLES.findIndex(p => p.key === key);
	return i >= 0 ? i : 0;
}

/** 入力の並び（対称なら外側から中央までの半分）から、下から上への全体の並びを作る */
export function fullStack(p: LaminatePuzzle, plies: readonly number[]): number[] {
	return p.symmetric ? [...plies, ...[...plies].reverse()] : [...plies];
}

/** 入力の層の数の上限（対称なら半分の数） */
export function inputLimit(p: LaminatePuzzle): number {
	return p.symmetric ? LAMINATE_PUZZLE_INPUT.maxHalf : LAMINATE_PUZZLE_INPUT.maxPlies;
}

export type LaminateFailure = 'empty' | 'input' | 'unbalanced' | 'weak';

export type LaminateVerdict = {
	/** 下から上への全体の並び */
	angles: number[];
	/** 全体の層の数 */
	plies: number;
	/** 荷重の倍率（最初の層が壊れるまで）。計算できなければ null */
	factor: number | null;
	/** 層ごとの倍率（上面と下面の小さい方。下から） */
	plyFactors: number[];
	/** 最初に壊れる層（下から 0 始まり） */
	weakest: number | null;
	failure: LaminateFailure | null;
	solved: boolean;
	label: string;
};

/** 積層を判定する。荷重はそのまま（温度差は 0）で、倍率が 1 以上なら壊れない */
export function judgeLaminate(p: LaminatePuzzle, plies: readonly number[]): LaminateVerdict {
	const angles = fullStack(p, plies);
	const base: LaminateVerdict = { angles, plies: angles.length, factor: null, plyFactors: [], weakest: null, failure: null, solved: false, label: angles.length > 0 ? layupLabel(angles) : '' };
	if (plies.length === 0) return { ...base, failure: 'empty' };
	if (plies.length > inputLimit(p) || plies.some(a => !(LAMINATE_PLY_ANGLES as readonly number[]).includes(a))) return { ...base, failure: 'input' };
	const lam: Laminate = { angles, lamina: LAMINA_PRESETS[p.mat] };
	const r = abd(lam);
	if (r == null) return { ...base, failure: 'input' };
	const res = respond(lam, r, { N: p.N, M: p.M, dT: 0 });
	const plyFactors = angles.map(() => Infinity);
	const zero: V3 = [0, 0, 0];
	for (const f of res.faces) {
		const k = loadFactor(zero, f.sig12, lam.lamina, 'tsaiwu', LAMINATE_PUZZLE_F12);
		if (k < plyFactors[f.ply]) plyFactors[f.ply] = k;
	}
	let weakest = 0;
	for (let i = 1; i < plyFactors.length; i++) if (plyFactors[i] < plyFactors[weakest]) weakest = i;
	const factor = plyFactors[weakest];
	const plus = angles.filter(a => a === 45).length;
	const minus = angles.filter(a => a === -45).length;
	const unbalanced = p.balanced && plus !== minus;
	const strong = factor >= 1;
	return {
		...base,
		factor,
		plyFactors,
		weakest,
		failure: unbalanced ? 'unbalanced' : strong ? null : 'weak',
		solved: !unbalanced && strong,
	};
}

/**
 * 倍率の表示（小数 2 桁）。1 未満は切り捨てて、不合格の 0.996 が合格の 1.00 と同じに見えないようにする
 */
export function formatLoadFactor(f: number): string {
	if (!Number.isFinite(f)) return '∞';
	if (f >= 100) return '≥ 100';
	// 0.29 × 100 = 28.999999999999996 のような丸めの誤差では切り捨てない
	return (f < 1 ? Math.min(99, Math.floor(f * 100 + 1e-9)) / 100 : f).toFixed(2);
}

export function puzzleStar(p: LaminatePuzzle, v: LaminateVerdict): boolean {
	return v.solved && v.plies <= p.par;
}

/**
 * 入力の層の数が n のすべての並びのうち、条件（つり合い）を満たすものの最大の倍率と、その並び。
 * 総当たり（4^n 通り）なので、試験と問題作りだけで使う
 */
export function bestOfSize(p: LaminatePuzzle, n: number): { factor: number; plies: number[] } | null {
	let best: { factor: number; plies: number[] } | null = null;
	const idx = Array(n).fill(0);
	const total = LAMINATE_PLY_ANGLES.length ** n;
	for (let c = 0; c < total; c++) {
		let x = c;
		for (let i = 0; i < n; i++) { idx[i] = x % 4; x = Math.floor(x / 4); }
		const plies = idx.map(i => LAMINATE_PLY_ANGLES[i]);
		const v = judgeLaminate(p, plies);
		if (v.factor == null || v.failure === 'unbalanced') continue;
		if (best == null || v.factor > best.factor) best = { factor: v.factor, plies };
	}
	return best;
}
