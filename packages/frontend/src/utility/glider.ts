/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// グライダーの滑空のゲーム（/mech-glider）の計算（Mech-Misskey で追加）
// 2 次元の質点の運動で、迎角は投げてから一定（尾翼で釣り合っているとみなす）。
// 揚力係数は渦パネル法（utility/panel.ts）、抗力と失速は簡易のモデル。翼の 3 次元の効果は誘導抗力だけを足す。
// 単位は m・s。x は丘の端から前へ、y は地面から上へ。

import type { AirfoilSolution } from '@/utility/panel.js';
import { simpleAero } from '@/utility/panel.js';

export const GLIDER = {
	/** 重力加速度 [m/s²] */
	g: 9.81,
	/** 質量 ÷（空気の密度 × 翼の面積）[m]。翼面荷重が約 30 N/m² の、手で投げる大きさのグライダー */
	massPerRhoArea: 2.5,
	/** 翼のアスペクト比と、翼幅の効率（誘導抗力 CL² / (π e AR)） */
	aspectRatio: 8,
	oswald: 0.85,
	/** 胴体・尾翼などの抗力（翼の面積あたりの係数） */
	cdBody: 0.015,
	/** 投げる丘の高さ [m]（丘の上の端から投げる） */
	hillHeight: 20,
	/** 迎角 [°] と投げる速さ [m/s] の範囲 */
	minAoa: -2,
	maxAoa: 18,
	minSpeed: 4,
	maxSpeed: 25,
	/** 計算する時間の上限 [s] とステップ [s] */
	maxTime: 300,
	dt: 0.01,
} as const;

export type GliderSample = { t: number; x: number; y: number; vx: number; vy: number };

export type GlideResult = {
	/** 一定の時間おきの位置と速さ（描くため） */
	samples: GliderSample[];
	/** 着地した点の x [m]（丘に戻って落ちたら 0） */
	distance: number;
	/** 着地までの時間 [s] */
	time: number;
	/** 時間の上限まで飛び続けた */
	timedOut: boolean;
	/** グライダー全体の揚力係数と抗力係数 */
	cl: number;
	cd: number;
	/** 失速の先か（簡易のモデル） */
	stalled: boolean;
	/** 揚抗比（定常の滑空なら、高さ 1 m あたりに進む距離） */
	glideRatio: number;
	/** 定常の滑空の速さ [m/s]（揚力係数が正のときだけ） */
	trimSpeed: number | null;
	/** いちばん高かった所 [m] */
	maxHeight: number;
};

/** 地面の高さ（丘は x < 0、その先は高さ 0 の平地） */
export function groundHeight(x: number): number {
	return x < 0 ? GLIDER.hillHeight : 0;
}

/** 迎角 aoa [°] でのグライダー全体の係数 */
export function gliderCoefficients(sol: AirfoilSolution, aoaDeg: number): { cl: number; cd: number; stalled: boolean } {
	const aero = simpleAero(sol, aoaDeg * Math.PI / 180);
	const induced = aero.cl * aero.cl / (Math.PI * GLIDER.oswald * GLIDER.aspectRatio);
	return { cl: aero.cl, cd: aero.cd + induced + GLIDER.cdBody, stalled: aero.stalled };
}

type State = [number, number, number, number];

/** 加速度。揚力は速さの向きの左（反時計回りに 90°）、抗力は速さの向きと逆 */
function derivative([, , vx, vy]: State, cl: number, cd: number): State {
	const v = Math.hypot(vx, vy);
	const q = v * v / (2 * GLIDER.massPerRhoArea);
	if (v < 1e-9) return [vx, vy, 0, -GLIDER.g];
	const tx = vx / v;
	const ty = vy / v;
	const ax = q * (cl * -ty - cd * tx);
	const ay = q * (cl * tx - cd * ty) - GLIDER.g;
	return [vx, vy, ax, ay];
}

function add(s: State, k: State, h: number): State {
	return [s[0] + k[0] * h, s[1] + k[1] * h, s[2] + k[2] * h, s[3] + k[3] * h];
}

/**
 * 丘の端から水平に投げて、着地するまでを 4 次のルンゲ・クッタ法で解く。
 * sampleEvery [s] ごとの位置を返す（最後に着地の点を足す）。
 */
export function simulateGlide(sol: AirfoilSolution, aoaDeg: number, speed: number, sampleEvery = 0.05): GlideResult {
	const { cl, cd, stalled } = gliderCoefficients(sol, aoaDeg);
	const dt = GLIDER.dt;
	let s: State = [0, GLIDER.hillHeight, speed, 0];
	let t = 0;
	let maxHeight = s[1];
	const samples: GliderSample[] = [{ t, x: s[0], y: s[1], vx: s[2], vy: s[3] }];
	let nextSample = sampleEvery;
	let landed = false;
	while (t < GLIDER.maxTime) {
		const k1 = derivative(s, cl, cd);
		const k2 = derivative(add(s, k1, dt / 2), cl, cd);
		const k3 = derivative(add(s, k2, dt / 2), cl, cd);
		const k4 = derivative(add(s, k3, dt), cl, cd);
		const next: State = [
			s[0] + dt / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
			s[1] + dt / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]),
			s[2] + dt / 6 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]),
			s[3] + dt / 6 * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]),
		];
		const ground = groundHeight(next[0]);
		if (next[1] <= ground) {
			// 地面を横切った所を、高さについて線形に補間する
			const before = s[1] - groundHeight(s[0]);
			const after = next[1] - ground;
			const f = before - after > 0 ? before / (before - after) : 1;
			s = add(s, [next[0] - s[0], next[1] - s[1], next[2] - s[2], next[3] - s[3]], f);
			s[1] = groundHeight(s[0]);
			t += dt * f;
			landed = true;
			break;
		}
		s = next;
		t += dt;
		if (s[1] > maxHeight) maxHeight = s[1];
		if (t >= nextSample) {
			samples.push({ t, x: s[0], y: s[1], vx: s[2], vy: s[3] });
			nextSample += sampleEvery;
		}
	}
	samples.push({ t, x: s[0], y: s[1], vx: s[2], vy: s[3] });
	const glideRatio = cd > 0 ? cl / cd : 0;
	const trimSpeed = cl > 0 ? Math.sqrt(2 * GLIDER.massPerRhoArea * GLIDER.g / Math.sqrt(cl * cl + cd * cd)) : null;
	return {
		samples,
		distance: Math.max(0, s[0]),
		time: t,
		timedOut: !landed,
		cl, cd, stalled, glideRatio, trimSpeed, maxHeight,
	};
}

/** 時刻 t の位置と速さ（samples を線形に補間する） */
export function sampleAt(samples: GliderSample[], t: number): GliderSample {
	if (t <= samples[0].t) return samples[0];
	const lastSample = samples[samples.length - 1];
	if (t >= lastSample.t) return lastSample;
	let lo = 0;
	let hi = samples.length - 1;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		if (samples[mid].t <= t) lo = mid;
		else hi = mid;
	}
	const a = samples[lo];
	const b = samples[hi];
	const f = (t - a.t) / (b.t - a.t || 1);
	return {
		t,
		x: a.x + (b.x - a.x) * f,
		y: a.y + (b.y - a.y) * f,
		vx: a.vx + (b.vx - a.vx) * f,
		vy: a.vy + (b.vy - a.vy) * f,
	};
}
