/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[dpend th1=120 th2=-10 d=0.01]: 二重振り子（質点と重さの無い棒。摩擦なし）（Mech-Misskey で追加。mech.6）。
// 初めの角度が d 度だけ違う 2 つを同時に動かし、少しの違いが大きく広がる（カオス）様子を見せる

import { readNumbers, splitArgs } from '@/utility/mech-args.js';

export type DPend = { th1: number; th2: number; d: number; l1: number; l2: number; m1: number; m2: number; g: number };

/** [θ1, θ2, ω1, ω2]（角度は真下が 0、反時計回りが正） */
export type DPendState = [number, number, number, number];

export function parseDPend(src: string): DPend | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	return readNumbers(a.kv, {
		th1: { def: 120, min: -360, max: 360 },
		th2: { def: -10, min: -360, max: 360 },
		d: { def: 0.01, min: -10, max: 10 },
		l1: { def: 1, min: 0, max: 100, open: true },
		l2: { def: 1, min: 0, max: 100, open: true },
		m1: { def: 1, min: 0, max: 1e4, open: true },
		m2: { def: 1, min: 0, max: 1e4, open: true },
		g: { def: 9.81, min: 0, max: 100, open: true },
	});
}

export function initialDPend(p: DPend, offsetDeg = 0): DPendState {
	return [p.th1 * Math.PI / 180, (p.th2 + offsetDeg) * Math.PI / 180, 0, 0];
}

function deriv(p: DPend, [t1, t2, w1, w2]: DPendState): DPendState {
	const { m1, m2, l1, l2, g } = p;
	const dl = t1 - t2;
	const den = 2 * m1 + m2 - m2 * Math.cos(2 * dl);
	const a1 = (-g * (2 * m1 + m2) * Math.sin(t1) - m2 * g * Math.sin(t1 - 2 * t2)
		- 2 * Math.sin(dl) * m2 * (w2 * w2 * l2 + w1 * w1 * l1 * Math.cos(dl))) / (l1 * den);
	const a2 = (2 * Math.sin(dl) * (w1 * w1 * l1 * (m1 + m2) + g * (m1 + m2) * Math.cos(t1) + w2 * w2 * l2 * m2 * Math.cos(dl))) / (l2 * den);
	return [w1, w2, a1, a2];
}

/**
 * 計算のステップ [s]。真下のまわりの微小振動の固有角振動数の上限 ω = √(g·(1 + m2/m1)·(1/l1 + 1/l2))
 * （M⁻¹K の対角の和から）に対して ω·dt を一定にする（l1 = l2 = 1 m・m1 = m2 で 1/480 s）。
 * 長い腕でも動きが滑らかに見えるように、1/120 s より粗くしない
 */
export function dpendStepSize(p: DPend): number {
	const w = Math.sqrt(p.g * (1 + p.m2 / p.m1) * (1 / p.l1 + 1 / p.l2));
	return Math.min(1 / 120, Math.sqrt(4 * 9.81) / 480 / w);
}

/** 4 次のルンゲ・クッタで dt [s] 進める */
export function stepDPend(p: DPend, s: DPendState, dt: number): DPendState {
	const add = (a: DPendState, b: DPendState, k: number): DPendState => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k, a[3] + b[3] * k];
	const k1 = deriv(p, s);
	const k2 = deriv(p, add(s, k1, dt / 2));
	const k3 = deriv(p, add(s, k2, dt / 2));
	const k4 = deriv(p, add(s, k3, dt));
	return [0, 1, 2, 3].map(i => s[i] + (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) * dt / 6) as DPendState;
}

/** 力学的エネルギー [J]（支点の高さを 0） */
export function energyDPend(p: DPend, [t1, t2, w1, w2]: DPendState): number {
	const { m1, m2, l1, l2, g } = p;
	const v1sq = (l1 * w1) ** 2;
	const v2sq = v1sq + (l2 * w2) ** 2 + 2 * l1 * l2 * w1 * w2 * Math.cos(t1 - t2);
	const y1 = -l1 * Math.cos(t1);
	const y2 = y1 - l2 * Math.cos(t2);
	return 0.5 * m1 * v1sq + 0.5 * m2 * v2sq + m1 * g * y1 + m2 * g * y2;
}

/**
 * エネルギーのずれの割合。初めのエネルギー e0 で割ると、両腕が水平の初めの形（e0 がほぼ 0）で大きな割合になるので、
 * 位置のエネルギーの幅の目安 (m1 + m2)·g·(l1 + l2) で割る（g = 0 のときは |e0| と 1e-12 の大きい方）
 */
export function energyDrift(p: DPend, e: number, e0: number): number {
	const ref = (p.m1 + p.m2) * p.g * (p.l1 + p.l2);
	return (e - e0) / (ref > 0 ? ref : Math.max(Math.abs(e0), 1e-12));
}

/** 2 つ目のおもりの位置 [m] */
export function tipDPend(p: DPend, s: DPendState): { p1: [number, number]; p2: [number, number] } {
	const p1: [number, number] = [p.l1 * Math.sin(s[0]), -p.l1 * Math.cos(s[0])];
	return { p1, p2: [p1[0] + p.l2 * Math.sin(s[1]), p1[1] - p.l2 * Math.cos(s[1])] };
}
