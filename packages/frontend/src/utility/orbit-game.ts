/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 軌道に乗せるゲーム（/mech-orbit。Mech-Misskey で追加）の計算の芯。画面には触れない純粋な関数だけを置く。
// 2 次元で、星の重力（中心の 1 点）・推力・空気の抗力（指数の大気）を RK4 で積む。星は自転しない。
// 星は遊びやすいよう半径 600 km の小さな星にした（2026-12-13 のユーザーの決定）。名前や数値は独自のもの。

import { G0 } from '@/utility/aerospace.js';

/** 星（m・s の単位） */
export const PLANET = {
	/** 半径 [m] */
	R: 600e3,
	/** 重力定数 μ [m³/s²]（地表の重力はおよそ 8.9 m/s²） */
	mu: 3.2e12,
	/** 地表の空気の密度 [kg/m³] とスケールハイト [m] */
	rho0: 1.2,
	scaleHeight: 5000,
	/** 大気の上端 [m]（ここより上は抗力なし） */
	atmTop: 50e3,
} as const;

export type Stage = {
	/** 空の質量 [kg]・推進剤 [kg]・推力 [N]・比推力 [s] */
	dry: number;
	prop: number;
	thrust: number;
	isp: number;
};

/** ロケット（下の段から順に） */
export const ROCKET = {
	stages: [
		{ dry: 1000, prop: 4000, thrust: 120e3, isp: 280 },
		{ dry: 400, prop: 700, thrust: 25e3, isp: 330 },
	] as readonly Stage[],
	/** 先の荷物 [kg] */
	payload: 400,
	/** 抗力係数 × 正面の面積 [m²] */
	cdA: 0.8,
} as const;

/** 遊びの決まり */
export const GAME = {
	/** ねらいの円軌道の高さ [m] と、星 2 つのための幅 [m] */
	target: 80e3,
	band: 10e3,
	/** 星 3 つのための、残す Δv [m/s]（試験で、案内どおりの飛び方で届くことを確かめる） */
	reserveDv: 900,
	/** 1 回の飛行の長さの上限（ゲームの中の時間）[s] */
	maxTime: 3600,
	/** 1 回のステップの上限 [s] と、1 コマで積む回数の上限 */
	maxDt: 0.1,
	maxSubsteps: 8,
	/** 向きを変える速さ [rad/s] */
	turnRate: 20 * Math.PI / 180,
	/** 着地とみなす速さ [m/s]（これより速く地面に当たると墜落） */
	softLanding: 5,
} as const;

export type FlightStatus = 'pad' | 'flying' | 'crashed' | 'escaped' | 'timeout';

export type GameState = {
	t: number;
	x: number;
	y: number;
	vx: number;
	vy: number;
	/** 傾き（その場の真上から、東（右）へ向けて正）[rad] */
	tilt: number;
	/** 今の段の番号と、各段の残りの推進剤 [kg] */
	stage: number;
	prop: number[];
	status: FlightStatus;
	/** 一番高く上がった高さ [m] */
	maxAlt: number;
};

export type GameInput = {
	/** 0〜1 */
	throttle: number;
	/** -1（左へ）・0・1（右へ） */
	turn: number;
};

export function initialState(): GameState {
	return {
		t: 0,
		x: 0,
		y: PLANET.R,
		vx: 0,
		vy: 0,
		tilt: 0,
		stage: 0,
		prop: ROCKET.stages.map(s => s.prop),
		status: 'pad',
		maxAlt: 0,
	};
}

export function altitude(s: { x: number; y: number }): number {
	return Math.hypot(s.x, s.y) - PLANET.R;
}

export function density(h: number): number {
	if (h >= PLANET.atmTop) return 0;
	return PLANET.rho0 * Math.exp(-Math.max(0, h) / PLANET.scaleHeight);
}

/** 今の質量 [kg]（切り離した段は入れない） */
export function mass(s: GameState): number {
	let m = ROCKET.payload;
	for (let i = s.stage; i < ROCKET.stages.length; i++) m += ROCKET.stages[i].dry + s.prop[i];
	return m;
}

/** 推力の向き（単位ベクトル） */
export function thrustDir(s: { x: number; y: number; tilt: number }): [number, number] {
	const r = Math.hypot(s.x, s.y);
	const ux = s.x / r;
	const uy = s.y / r;
	// 東 = 時計回りの接線
	const ex = uy;
	const ey = -ux;
	return [Math.cos(s.tilt) * ux + Math.sin(s.tilt) * ex, Math.cos(s.tilt) * uy + Math.sin(s.tilt) * ey];
}

/** 推力 [N]（推進剤が残っていれば） */
function thrustNow(s: GameState, throttle: number): number {
	const st = ROCKET.stages[s.stage];
	if (st == null || s.prop[s.stage] <= 0) return 0;
	return st.thrust * Math.min(1, Math.max(0, throttle));
}

type Vec4 = [number, number, number, number];

function deriv(p: Vec4, m: number, thrust: number, dir: [number, number]): Vec4 {
	const [x, y, vx, vy] = p;
	const r2 = x * x + y * y;
	const r = Math.sqrt(r2);
	const g = -PLANET.mu / (r2 * r);
	const rho = density(r - PLANET.R);
	const v = Math.hypot(vx, vy);
	const dragK = rho > 0 ? 0.5 * rho * v * ROCKET.cdA / m : 0;
	return [
		vx,
		vy,
		g * x + thrust / m * dir[0] - dragK * vx,
		g * y + thrust / m * dir[1] - dragK * vy,
	];
}

/** ステップ dt だけ進める（RK4。ステップの間は質量と推力の向きを一定とみなす）。新しい状態を返す */
export function step(s0: GameState, input: GameInput, dt: number): GameState {
	if (s0.status === 'crashed' || s0.status === 'escaped' || s0.status === 'timeout') return s0;
	const s: GameState = { ...s0, prop: [...s0.prop] };
	s.tilt = Math.max(-Math.PI, Math.min(Math.PI, s.tilt + Math.sign(input.turn) * GAME.turnRate * dt));
	const thrust = thrustNow(s, input.throttle);
	const m = mass(s);
	const dir = thrustDir(s);

	if (s.status === 'pad') {
		// 台の上: 推力が重さを超えるまで動かない
		const weight = m * PLANET.mu / PLANET.R ** 2;
		const r = Math.hypot(s.x, s.y);
		const upward = (dir[0] * s.x + dir[1] * s.y) / r;
		if (thrust * Math.max(0, upward) <= weight) {
			burn(s, thrust, dt);
			s.t += dt;
			return s;
		}
		s.status = 'flying';
	}

	const p: Vec4 = [s.x, s.y, s.vx, s.vy];
	const k1 = deriv(p, m, thrust, dir);
	const k2 = deriv(add(p, k1, dt / 2), m, thrust, dir);
	const k3 = deriv(add(p, k2, dt / 2), m, thrust, dir);
	const k4 = deriv(add(p, k3, dt), m, thrust, dir);
	for (let i = 0; i < 4; i++) p[i] += dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
	[s.x, s.y, s.vx, s.vy] = p;
	burn(s, thrust, dt);
	s.t += dt;

	const h = altitude(s);
	s.maxAlt = Math.max(s.maxAlt, h);
	if (h <= 0) {
		const r = Math.hypot(s.x, s.y);
		const v = Math.hypot(s.vx, s.vy);
		if (v > GAME.softLanding || s.maxAlt > 100) {
			s.status = 'crashed';
		} else {
			// ゆっくり触れたなら台に戻す
			s.status = 'pad';
			s.vx = 0;
			s.vy = 0;
		}
		s.x *= PLANET.R / r;
		s.y *= PLANET.R / r;
	} else if (h > PLANET.atmTop && energy(s) >= 0) {
		s.status = 'escaped';
	} else if (s.t >= GAME.maxTime) {
		s.status = 'timeout';
	}
	return s;
}

function add(p: Vec4, k: Vec4, h: number): Vec4 {
	return [p[0] + k[0] * h, p[1] + k[1] * h, p[2] + k[2] * h, p[3] + k[3] * h];
}

function burn(s: GameState, thrust: number, dt: number) {
	if (thrust <= 0) return;
	const st = ROCKET.stages[s.stage];
	s.prop[s.stage] = Math.max(0, s.prop[s.stage] - thrust / (st.isp * G0) * dt);
}

/**
 * 1 コマぶん進める。ゲームの中の時間 gameDt を、ステップ maxDt 以下・回数 maxSubsteps 以下に分ける
 * （回数の上限で足りない分は、ステップを maxDt より大きくせず、捨てる＝ゆっくりになる）
 */
export function advance(s: GameState, input: GameInput, gameDt: number): GameState {
	const n = Math.min(GAME.maxSubsteps, Math.max(1, Math.ceil(gameDt / GAME.maxDt)));
	const dt = Math.min(GAME.maxDt, gameDt / n);
	let cur = s;
	for (let i = 0; i < n; i++) cur = step(cur, input, dt);
	return cur;
}

/** 段を切り離す（最後の段なら何もしない） */
export function separate(s: GameState): GameState {
	if (s.stage >= ROCKET.stages.length - 1) return s;
	return { ...s, stage: s.stage + 1, prop: [...s.prop] };
}

export function energy(s: { x: number; y: number; vx: number; vy: number }): number {
	return (s.vx ** 2 + s.vy ** 2) / 2 - PLANET.mu / Math.hypot(s.x, s.y);
}

export type Elements =
	| { bound: true; a: number; e: number; rp: number; ra: number; omega: number; period: number }
	| { bound: false };

/** 軌道の要素（rp・ra は中心からの距離 [m]、omega は近点の向き [rad]） */
export function elements(s: { x: number; y: number; vx: number; vy: number }): Elements {
	const mu = PLANET.mu;
	const r = Math.hypot(s.x, s.y);
	const v2 = s.vx ** 2 + s.vy ** 2;
	const eps = v2 / 2 - mu / r;
	if (!(eps < 0)) return { bound: false };
	const a = -mu / (2 * eps);
	const rv = s.x * s.vx + s.y * s.vy;
	const ex = ((v2 - mu / r) * s.x - rv * s.vx) / mu;
	const ey = ((v2 - mu / r) * s.y - rv * s.vy) / mu;
	const e = Math.min(0.999999, Math.hypot(ex, ey));
	return { bound: true, a, e, rp: a * (1 - e), ra: a * (1 + e), omega: Math.atan2(ey, ex), period: 2 * Math.PI * Math.sqrt(a ** 3 / mu) };
}

/** 楕円の軌道の点 [m]（描く用。n 点） */
export function orbitPath(el: Elements, n = 180): [number, number][] {
	if (!el.bound) return [];
	const pts: [number, number][] = [];
	const p = el.a * (1 - el.e ** 2);
	for (let i = 0; i <= n; i++) {
		const nu = i / n * 2 * Math.PI;
		const r = p / (1 + el.e * Math.cos(nu));
		pts.push([r * Math.cos(nu + el.omega), r * Math.sin(nu + el.omega)]);
	}
	return pts;
}

/** 残りの推進剤で出せる Δv [m/s]（今の段から上の段まで、順に使ったとして） */
export function remainingDv(s: GameState): number {
	let dv = 0;
	for (let i = s.stage; i < ROCKET.stages.length; i++) {
		let m0 = ROCKET.payload;
		for (let j = i; j < ROCKET.stages.length; j++) m0 += ROCKET.stages[j].dry + s.prop[j];
		const mf = m0 - s.prop[i];
		dv += ROCKET.stages[i].isp * G0 * Math.log(m0 / mf);
	}
	return dv;
}

export type Score = {
	/** 0〜3 */
	stars: number;
	inOrbit: boolean;
	/** 近点と遠点の高さ [m]（軌道に乗っていなければ null） */
	peri: number | null;
	apo: number | null;
	dvLeft: number;
};

/** 今の状態の採点。★1: 大気より上の軌道。★2: 近点も遠点もねらいの高さ ±band。★3: さらに Δv を reserveDv 以上残す */
export function score(s: GameState): Score {
	const dvLeft = remainingDv(s);
	const el = elements(s);
	if (s.status === 'crashed' || s.status === 'escaped' || !el.bound) return { stars: 0, inOrbit: false, peri: null, apo: null, dvLeft };
	const peri = el.rp - PLANET.R;
	const apo = el.ra - PLANET.R;
	const inOrbit = peri > PLANET.atmTop;
	if (!inOrbit) return { stars: 0, inOrbit, peri, apo, dvLeft };
	const inBand = Math.abs(peri - GAME.target) <= GAME.band && Math.abs(apo - GAME.target) <= GAME.band;
	return { stars: inBand ? (dvLeft >= GAME.reserveDv ? 3 : 2) : 1, inOrbit, peri, apo, dvLeft };
}

/** 速さの成分（上向き・東向き）[m/s] */
export function localVelocity(s: GameState): { up: number; east: number } {
	const r = Math.hypot(s.x, s.y);
	const ux = s.x / r;
	const uy = s.y / r;
	return { up: s.vx * ux + s.vy * uy, east: s.vx * uy - s.vy * ux };
}
