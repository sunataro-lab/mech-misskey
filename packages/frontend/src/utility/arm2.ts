/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 リンクのロボットアーム $[arm2]（Mech-Misskey で追加。mech.11）。
// 平面の 2 自由度（回転・回転）。根元は原点、関節の角 θ1（x 軸から）・θ2（1 本目に対する 2 本目）。
// 順運動学: x = L1 cos θ1 + L2 cos(θ1 + θ2)、y = L1 sin θ1 + L2 sin(θ1 + θ2)。
// 逆運動学: cos θ2 = (x² + y² − L1² − L2²) / (2 L1 L2)、θ1 = atan2(y, x) − atan2(L2 sin θ2, L1 + L2 cos θ2)

import { readNumbers, splitArgs } from '@/utility/mech-args.js';

export type Arm2Input = { L1: number; L2: number; x: number; y: number };

export const ARM2_RANGES = {
	L1: { def: 1, min: 0, max: 1e4, open: true },
	L2: { def: 0.8, min: 0, max: 1e4, open: true },
	x: { def: 1.2, min: -2e4, max: 2e4 },
	y: { def: 0.6, min: -2e4, max: 2e4 },
} as const;

/** 届く範囲の境界とみなす幅（L1 + L2 に対する割合） */
const EDGE_TOL = 1e-9;

/** `$[arm2 L1=1 L2=0.8 x=1.2 y=0.6]` の中身。読めなければ null */
export function parseArm2(src: string): Arm2Input | null {
	const args = splitArgs(src);
	if (args == null || args.dup.length > 0 || args.rest.length > 0) return null;
	const nums = readNumbers(args.kv, ARM2_RANGES);
	if (nums == null) return null;
	// L1 と L2 の比が極端だと図にならない
	if (Math.max(nums.L1, nums.L2) / Math.min(nums.L1, nums.L2) > 1000) return null;
	return nums;
}

export type Arm2Pose = { t1: number; t2: number };

/** 順運動学: 肘と手先の位置 */
export function forwardArm2(L1: number, L2: number, p: Arm2Pose): { elbow: [number, number]; tip: [number, number] } {
	const elbow: [number, number] = [L1 * Math.cos(p.t1), L1 * Math.sin(p.t1)];
	return { elbow, tip: [elbow[0] + L2 * Math.cos(p.t1 + p.t2), elbow[1] + L2 * Math.sin(p.t1 + p.t2)] };
}

export type Arm2Solution =
	/** 解が 2 つ（θ2 > 0 と θ2 < 0）。境界のそばでは 2 つが重なる */
	| { kind: 'two'; a: Arm2Pose; b: Arm2Pose }
	/** 届く範囲の外の円の上か内の円の上（解が 1 つ） */
	| { kind: 'edge'; a: Arm2Pose }
	/** 原点（L1 = L2）。θ1 はどれでもよい */
	| { kind: 'origin'; a: Arm2Pose }
	/** 届かない。一番近い姿勢（伸ばしきる・畳みきる）を返す */
	| { kind: 'out'; a: Arm2Pose; tooFar: boolean };

export function inverseArm2(L1: number, L2: number, x: number, y: number): Arm2Solution {
	const r = Math.hypot(x, y);
	const outer = L1 + L2;
	const inner = Math.abs(L1 - L2);
	const tol = EDGE_TOL * outer;
	const dir = r === 0 ? 0 : Math.atan2(y, x);
	if (r > outer + tol) return { kind: 'out', a: { t1: dir, t2: 0 }, tooFar: true };
	if (r < inner - tol) {
		// 畳みきる。長い方の向きを手先の向きに合わせる
		return { kind: 'out', a: L1 >= L2 ? { t1: dir, t2: Math.PI } : { t1: dir + Math.PI, t2: Math.PI }, tooFar: false };
	}
	if (r <= tol) return { kind: 'origin', a: { t1: 0, t2: Math.PI } };
	// 円の上なら、伸ばしきるか畳みきる姿勢。acos は ±1 のそばで丸めの誤差の平方根だけずれるので、角を決めて返す
	if (Math.abs(r - outer) <= tol) return { kind: 'edge', a: { t1: dir, t2: 0 } };
	if (Math.abs(r - inner) <= tol) return { kind: 'edge', a: { t1: L1 >= L2 ? dir : dir - Math.PI, t2: Math.PI } };
	// 丸めで ±1 を少し越えることがあるので切り詰める
	const c2 = Math.min(1, Math.max(-1, (r * r - L1 * L1 - L2 * L2) / (2 * L1 * L2)));
	const t2 = Math.acos(c2);
	const pose = (s: number): Arm2Pose => {
		const q2 = s * t2;
		return { t1: dir - Math.atan2(L2 * Math.sin(q2), L1 + L2 * Math.cos(q2)), t2: q2 };
	};
	return { kind: 'two', a: pose(1), b: pose(-1) };
}

/** ヤコビアンの行列式 L1 L2 sin θ2（0 に近いほど特異姿勢に近い） */
export function arm2Det(L1: number, L2: number, p: Arm2Pose): number {
	// θ2 = ±180° の sin は計算の誤差で 0 にならないので、0 にそろえる
	const s = Math.sin(p.t2);
	return Math.abs(s) < 1e-12 ? 0 : L1 * L2 * s;
}

/** 角を −π〜π に */
export function wrapAngle(a: number): number {
	const t = ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
	return t - Math.PI;
}

/** 2 つの姿勢のあいだを関節の角で補間する（近い回り方で） */
export function lerpPose(from: Arm2Pose, to: Arm2Pose, k: number): Arm2Pose {
	const d1 = wrapAngle(to.t1 - from.t1);
	const d2 = wrapAngle(to.t2 - from.t2);
	return { t1: from.t1 + d1 * k, t2: from.t2 + d2 * k };
}
