/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケット（/mech-rocket。Mech-Misskey で追加）の打ち上げの運動。単位は m・kg・s・N・rad。x は傾けた向きの水平の距離、y は地面からの高さ。
//
// - 縦と横の 2 次元の質点の運動を、4 次のルンゲ・クッタ法で解く。風なし、1 段だけ
// - ランチャーを離れるまでは、決めた角度のレールの上だけを動く（摩擦は無視）
// - 離れたあとは、機体がいつも進む向きを向いているとする（迎角 0。姿勢の運動は解かない）
// - 重さは、出した力積に比例して推進薬の分だけ減る
// - 空気の密度は標準大気（aerospace.ts）。打ち上げる所は海面の高さとする
// - パラシュートは、燃え尽きてから延時のあとに一瞬で開くとする。頂点より前に開くと、そこから抵抗が増えて、届く高さも低くなる
// - 圧力中心が重心より前の機体は、まっすぐ飛ばない。高さは出さず、絵のために、離れたあとの推力を 0、抗力を横倒しの値にして落とす

import type { RocketBuild, ThrustKnot } from '@/utility/model-rocket.js';
import { G0, atmosphere } from '@/utility/aerospace.js';
import { ROCKET_MATERIAL, rocketStability } from '@/utility/model-rocket.js';

export const ROCKET_FLIGHT = {
	/** ランチャーのレールの長さ [m] */
	rail: 1,
	/** 刻み [s]。パラシュートで降りる間は粗くする */
	dt: 0.005,
	chuteDt: 0.02,
	maxTime: 400,
	/** 軌跡を残す間隔 [s]（飛んでいる間と、パラシュートで降りる間） */
	sample: 0.04,
	chuteSample: 0.25,
	/** ランチャーを離れる速さの、注意を出す目安 [m/s]（出典は確かめていない） */
	slowRail: 12,
} as const;

/** 計算に要る値だけ。試験では、エンジンや重さを置き換えて使う */
export type FlightInput = Pick<RocketBuild, 'refArea' | 'cd' | 'delay' | 'tilt' | 'margin' | 'tumbleArea'> & {
	launch: { mass: number };
	burnout: { mass: number };
	engine: Pick<RocketBuild['engine'], 'curve'>;
};

export type RocketSample = {
	t: number; x: number; y: number; vx: number; vy: number;
	/** パラシュートが開いている */
	chute: boolean;
};
export type FlightPoint = { t: number; x: number; y: number; speed: number };

export type RocketFlight = {
	/** noLiftoff: ランチャーを離れられなかった。tumble: 安定せず、まっすぐ飛ばなかった（高さに意味はない） */
	status: 'ok' | 'noLiftoff' | 'tumble';
	samples: RocketSample[];
	/** いちばん高い所 */
	apogee: FlightPoint;
	/** ランチャーを離れた所・燃え尽きた所・パラシュートが開いた所（地面に着いたあとなら null） */
	railExit: FlightPoint | null;
	burnout: FlightPoint | null;
	ejection: FlightPoint | null;
	/** 頂点より前にパラシュートが開き、開かなければあと 1 m 以上上がれた（抗力は無しとした目安） */
	early: boolean;
	landing: FlightPoint;
	/** パラシュートが開く前に地面に着いた */
	crashed: boolean;
	maxSpeed: number;
	maxMach: number;
};

/** 推力 [N] */
export function thrustAt(curve: readonly ThrustKnot[], t: number): number {
	if (curve.length === 0 || t < curve[0][0] || t > curve[curve.length - 1][0]) return 0;
	for (let i = 1; i < curve.length; i++) {
		const [t1, f1] = curve[i];
		if (t > t1) continue;
		const [t0, f0] = curve[i - 1];
		return t1 > t0 ? f0 + (f1 - f0) * (t - t0) / (t1 - t0) : f1;
	}
	return 0;
}

/** その時刻までに出した力積 [N·s] */
export function impulseAt(curve: readonly ThrustKnot[], t: number): number {
	let sum = 0;
	for (let i = 1; i < curve.length; i++) {
		const [t0, f0] = curve[i - 1];
		const [t1, f1] = curve[i];
		if (t >= t1) {
			sum += (f0 + f1) / 2 * (t1 - t0);
		} else {
			if (t > t0) sum += (f0 + thrustAt(curve, t)) / 2 * (t - t0);
			break;
		}
	}
	return sum;
}

const standardDensity = (y: number): number => atmosphere(Math.max(0, y))?.rho ?? 0;
const SEA_SOUND = atmosphere(0)?.a ?? 340;

type State = [x: number, y: number, vx: number, vy: number];

export type FlightOptions = {
	dt?: number;
	/** 空気の密度 [kg/m³]（試験で、一定の値や 0 にする） */
	density?: (y: number) => number;
	rail?: number;
};

/** 打ち上げてから着地までを解く。値が有限でなければ null */
export function flyRocket(b: FlightInput, options: FlightOptions = {}): RocketFlight | null {
	const { curve } = b.engine;
	const wet = b.launch.mass;
	const dry = b.burnout.mass;
	if (![wet, dry, b.refArea, b.cd, b.delay, b.tilt, b.margin, b.tumbleArea].every(Number.isFinite) || !(dry > 0) || wet < dry || curve.length < 2) return null;
	const dt = options.dt ?? ROCKET_FLIGHT.dt;
	const rail = options.rail ?? ROCKET_FLIGHT.rail;
	const density = options.density ?? standardDensity;
	const total = impulseAt(curve, Infinity);
	const burnEnd = curve[curve.length - 1][0];
	const ejectAt = burnEnd + Math.max(0, b.delay);
	const ux = Math.sin(b.tilt);
	const uy = Math.cos(b.tilt);
	const unstable = rocketStability(b.margin) === 'unstable';
	const chuteArea = ROCKET_MATERIAL.chuteCd * Math.PI * ROCKET_MATERIAL.chuteDiameter ** 2 / 4;

	let onRail = true;
	let chute = false;

	// 刻みの途中で推力の直線が折れると誤差が出るので、折れ点と開傘の時刻で刻みを区切る。区間の中の推力は、その区間の直線で引く
	const mass = (t: number) => dry + (wet - dry) * (total > 0 ? 1 - Math.min(1, impulseAt(curve, t) / total) : 1);

	function derivative(t: number, s: State, thrust: number): State {
		const [x, y, vx, vy] = s;
		const m = mass(t);
		const v = Math.hypot(vx, vy);
		const f = onRail || !unstable ? thrust : 0;
		const area = (!onRail && unstable ? b.tumbleArea : b.cd * b.refArea) + (chute ? chuteArea : 0);
		const q = density(y) * area * v / (2 * m);
		if (onRail) {
			const along = (f / m) - q * v - G0 * uy;
			// 推力が重さに足りないうちは、ランチャーの根元に止まったまま
			if (along < 0 && v === 0 && Math.hypot(x, y) < 1e-9) return [0, 0, 0, 0];
			return [vx, vy, along * ux, along * uy];
		}
		// 止まっているときの向きは、ランチャーの向き
		const dx = v > 1e-9 ? vx / v : ux;
		const dy = v > 1e-9 ? vy / v : uy;
		return [vx, vy, f / m * dx - q * vx, f / m * dy - q * vy - G0];
	}

	const add = (s: State, k: State, h: number): State => [s[0] + k[0] * h, s[1] + k[1] * h, s[2] + k[2] * h, s[3] + k[3] * h];

	function step(t: number, s: State, h: number, from: number, to: number): State {
		// 区間の端ちょうどでも、区間の内側の直線の値を使う
		const thrust = (at: number) => {
			if (from >= burnEnd) return 0;
			const inner = Math.min(to - (to - from) * 1e-9, Math.max(from + (to - from) * 1e-9, at));
			return thrustAt(curve, inner);
		};
		const k1 = derivative(t, s, thrust(t));
		const k2 = derivative(t + h / 2, add(s, k1, h / 2), thrust(t + h / 2));
		const k3 = derivative(t + h / 2, add(s, k2, h / 2), thrust(t + h / 2));
		const k4 = derivative(t + h, add(s, k3, h), thrust(t + h));
		return [0, 1, 2, 3].map(i => s[i] + h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])) as State;
	}

	/** 刻みの中で値が 0 を横切る所まで進める（二分法） */
	function locate(t: number, s: State, h: number, from: number, to: number, value: (s: State) => number): { h: number; s: State } {
		const positive = value(s) > 0;
		let lo = 0;
		let hi = h;
		for (let i = 0; i < 40; i++) {
			const mid = (lo + hi) / 2;
			if ((value(step(t, s, mid, from, to)) > 0) === positive) lo = mid;
			else hi = mid;
		}
		return { h: hi, s: step(t, s, hi, from, to) };
	}

	const breaks = [...new Set([...curve.map(k => k[0]), ejectAt])].sort((p, q) => p - q);
	// 推力が重さに追いつく時刻でも区切る（最初の直線の上にあるときだけ）
	const [t0, f0] = curve[0];
	const [t1, f1] = curve[1];
	const weight = wet * G0 * uy;
	if (f0 < weight && f1 > weight) breaks.push(t0 + (t1 - t0) * (weight - f0) / (f1 - f0));
	breaks.sort((p, q) => p - q);

	const samples: RocketSample[] = [];
	let t = 0;
	let s: State = [0, 0, 0, 0];
	let lastSample = -Infinity;
	let apogee: FlightPoint | null = null;
	let railExit: FlightPoint | null = null;
	let burnout: FlightPoint | null = null;
	let ejection: FlightPoint | null = null;
	/** 開傘したときの上向きの速さ [m/s] */
	let ejectVy = 0;
	let maxSpeed = 0;
	let crashed = false;
	let liftoff = true;

	const point = (): FlightPoint => ({ t, x: s[0], y: s[1], speed: Math.hypot(s[2], s[3]) });
	const push = () => {
		lastSample = t;
		samples.push({ t, x: s[0], y: Math.max(0, s[1]), vx: s[2], vy: s[3], chute });
	};
	push();

	for (let guard = 0; guard < 2e5 && t < ROCKET_FLIGHT.maxTime; guard++) {
		const from = breaks.reduce((m, v) => v <= t + 1e-12 && v > m ? v : m, 0);
		const to = breaks.find(v => v > t + 1e-12) ?? Infinity;
		const base = chute && ejection != null && t > ejection.t + 1 ? Math.max(dt, ROCKET_FLIGHT.chuteDt) : dt;
		let h = Math.min(base, to - t);
		let next = step(t, s, h, from, to);
		if (!next.every(Number.isFinite)) return null;

		if (onRail) {
			const along = (q: State) => q[0] * ux + q[1] * uy;
			if (along(next) >= rail) {
				const hit = locate(t, s, h, from, to, q => along(q) - rail);
				t += hit.h;
				s = hit.s;
				onRail = false;
				railExit = point();
				maxSpeed = Math.max(maxSpeed, railExit.speed);
				push();
				continue;
			}
			// 根元まで戻った、または燃え尽きても動いていない
			if ((t > 0 && along(next) < 0) || (t >= burnEnd - 1e-12 && Math.hypot(next[2], next[3]) === 0)) {
				liftoff = false;
				break;
			}
			if (apogee == null && along(s) > 0 && next[3] < 0) apogee = point();
		} else {
			if (apogee == null && s[3] > 0 && next[3] <= 0) {
				const hit = locate(t, s, h, from, to, q => q[3]);
				next = hit.s;
				h = hit.h;
				t += h;
				s = next;
				apogee = point();
				push();
				continue;
			}
			if (next[1] <= 0) {
				const hit = locate(t, s, h, from, to, q => q[1]);
				t += hit.h;
				s = hit.s;
				maxSpeed = Math.max(maxSpeed, Math.hypot(s[2], s[3]));
				crashed = !chute;
				push();
				break;
			}
		}

		t += h;
		// 足し算の誤差で区切りを取りこぼさないように
		if (Math.abs(t - to) < 1e-9) t = to;
		s = next;
		maxSpeed = Math.max(maxSpeed, Math.hypot(s[2], s[3]));
		if (burnout == null && t >= burnEnd) burnout = point();
		if (!chute && !onRail && t >= ejectAt) {
			chute = true;
			ejection = point();
			ejectVy = s[3];
			push();
		} else if (t - lastSample >= (chute && t > (ejection?.t ?? 0) + 1 ? ROCKET_FLIGHT.chuteSample : ROCKET_FLIGHT.sample) - 1e-9) {
			push();
		}
	}

	if (!liftoff) {
		s = [0, 0, 0, 0];
		push();
	}
	const landing = point();
	apogee ??= landing;
	return {
		status: !liftoff ? 'noLiftoff' : unstable ? 'tumble' : 'ok',
		samples, apogee, railExit, burnout, ejection,
		// 開かなければあと何 m 上がったか（抗力は無しとした目安）。1 m 未満なら、頂点で開いたとみる
		early: ejection != null && ejection.t < apogee.t && ejectVy > 0 && ejectVy ** 2 / (2 * G0) >= 1,
		landing, crashed, maxSpeed,
		maxMach: maxSpeed / SEA_SOUND,
	};
}

/** その時刻の位置と速さ（残した点の間は直線） */
export function rocketSampleAt(samples: readonly RocketSample[], t: number): RocketSample {
	if (t <= samples[0].t) return samples[0];
	const last = samples[samples.length - 1];
	if (t >= last.t) return last;
	let lo = 0;
	let hi = samples.length - 1;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		if (samples[mid].t <= t) lo = mid;
		else hi = mid;
	}
	const a = samples[lo];
	const b = samples[hi];
	const k = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
	const mix = (p: number, q: number) => p + (q - p) * k;
	return { t, x: mix(a.x, b.x), y: mix(a.y, b.y), vx: mix(a.vx, b.vx), vy: mix(a.vy, b.vy), chute: a.chute };
}
