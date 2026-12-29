/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[pendulum kp=40 ki=0 kd=8] の倒立振子（台車の上の一様な棒）の運動と、角度の PID（Mech-Misskey で追加）。
// 運動方程式は線形化しない（倒れていく大きな角度もそのまま解く）。台車の位置は制御しないので、立っていても台車は流れていく。

export type PendulumPlant = {
	/** 台車の質量 [kg] */
	cartMass: number;
	/** 棒の質量 [kg] */
	poleMass: number;
	/** 棒の長さの半分（支点から重心まで）[m] */
	halfLength: number;
	/** 重力加速度 [m/s²] */
	g: number;
};

export const DEFAULT_PLANT: PendulumPlant = { cartMass: 1, poleMass: 0.1, halfLength: 0.5, g: 9.81 };

export type PendulumGains = { kp: number; ki: number; kd: number };

export type PendulumState = {
	/** 台車の位置 [m]・速さ [m/s] */
	x: number;
	v: number;
	/** 棒の角度 [rad]（真上が 0、右に倒れる向きが正）・角速度 [rad/s] */
	theta: number;
	omega: number;
	/** 角度の積分 [rad·s]（PID の I） */
	integral: number;
	/** 経った時間 [s] */
	t: number;
};

/** 倒れたとみなす角度（棒が水平になったところで止める） */
export const FALLEN_ANGLE = Math.PI / 2;

export function initialState(angleDeg: number): PendulumState {
	return { x: 0, v: 0, theta: angleDeg * Math.PI / 180, omega: 0, integral: 0, t: 0 };
}

/** 台車を押す力 [N]。PID の出力を ±fmax で切る（モーターの限界） */
export function controlForce(s: PendulumState, gains: PendulumGains, fmax: number): number {
	const f = gains.kp * s.theta + gains.ki * s.integral + gains.kd * s.omega;
	return Math.max(-fmax, Math.min(fmax, f));
}

type Deriv = { dx: number; dv: number; dtheta: number; domega: number; dintegral: number };

/** 台車と一様な棒の運動方程式（摩擦なし）。F は台車を右に押す力 */
function derivative(s: PendulumState, force: number, p: PendulumPlant): Deriv {
	const total = p.cartMass + p.poleMass;
	const sin = Math.sin(s.theta);
	const cos = Math.cos(s.theta);
	const temp = (force + p.poleMass * p.halfLength * s.omega ** 2 * sin) / total;
	const alpha = (p.g * sin - cos * temp) / (p.halfLength * (4 / 3 - p.poleMass * cos ** 2 / total));
	const accel = temp - p.poleMass * p.halfLength * alpha * cos / total;
	return { dx: s.v, dv: accel, dtheta: s.omega, domega: alpha, dintegral: s.theta };
}

function add(s: PendulumState, d: Deriv, h: number): PendulumState {
	return {
		x: s.x + d.dx * h,
		v: s.v + d.dv * h,
		theta: s.theta + d.dtheta * h,
		omega: s.omega + d.domega * h,
		integral: s.integral + d.dintegral * h,
		t: s.t + h,
	};
}

/** 真上に立てたときの、力 1 N あたりの角加速度の大きさ [rad/s²/N] */
function forceGain(p: PendulumPlant): number {
	const total = p.cartMass + p.poleMass;
	return 1 / (p.halfLength * (4 / 3 * total - p.poleMass));
}

/**
 * dt [s] だけ進める。角速度は Kd の項で 1/(Kd·forceGain) 秒ほどで静まる。刻みがこの 2 倍を大きく超えると
 * 計算の振れが広がる（実際の PID には無い振動）ので、この半分までに分ける。返す force は、最後の刻みの初めの力
 */
export function stepPendulum(s: PendulumState, gains: PendulumGains, fmax: number, dt: number, p: PendulumPlant = DEFAULT_PLANT): { state: PendulumState; force: number } {
	const n = Math.max(1, Math.ceil(2 * gains.kd * forceGain(p) * dt));
	let r = integratePendulum(s, gains, fmax, dt / n, p);
	for (let i = 1; i < n; i++) r = integratePendulum(r.state, gains, fmax, dt / n, p);
	return r;
}

/**
 * dt [s] 進める（4 次のルンゲ・クッタ）。力は各段の状態から計算する。
 * 刻みのあいだ一定にすると、力が半刻みほど遅れて効くのと同じになり、Kd が小さいと実際には無い発散が出る
 */
function integratePendulum(s: PendulumState, gains: PendulumGains, fmax: number, dt: number, p: PendulumPlant): { state: PendulumState; force: number } {
	const slope = (at: PendulumState) => derivative(at, controlForce(at, gains, fmax), p);
	const k1 = slope(s);
	const k2 = slope(add(s, k1, dt / 2));
	const k3 = slope(add(s, k2, dt / 2));
	const k4 = slope(add(s, k3, dt));
	const sum = (key: keyof Deriv) => (k1[key] + 2 * k2[key] + 2 * k3[key] + k4[key]) / 6;
	return {
		state: {
			x: s.x + sum('dx') * dt,
			v: s.v + sum('dv') * dt,
			theta: s.theta + sum('dtheta') * dt,
			omega: s.omega + sum('domega') * dt,
			integral: s.integral + sum('dintegral') * dt,
			t: s.t + dt,
		},
		force: controlForce(s, gains, fmax),
	};
}

/** 立てるのに要る Kp の下限（線形化した式で、Kp > (M + m)g でないと棒は倒れる） */
export function minimumKp(p: PendulumPlant = DEFAULT_PLANT): number {
	return (p.cartMass + p.poleMass) * p.g;
}

export type PendulumParams = PendulumGains & {
	/** 初めの傾き [°] */
	angle: number;
	/** 力の上限 [N] */
	fmax: number;
};

const KEYS = ['kp', 'ki', 'kd', 'angle', 'fmax'] as const;
/** 引数の範囲（Kp・Ki・Kd のスライダーの上限にも使う） */
export const PENDULUM_LIMITS: Record<typeof KEYS[number], [number, number]> = {
	kp: [0, 1000],
	ki: [0, 1000],
	kd: [0, 1000],
	angle: [-45, 45],
	fmax: [0.1, 1000],
};

/**
 * `$[pendulum …]` の中身。読めなければ null。
 * `kp=40 ki=0 kd=8 angle=6 fmax=20`。どれも省略でき、省略すると kp=40・ki=0・kd=8・angle=6（°）・fmax=20（N）。
 */
export function parsePendulum(text: string): PendulumParams | null {
	const params: PendulumParams = { kp: 40, ki: 0, kd: 8, angle: 6, fmax: 20 };
	const seen = new Set<string>();
	for (const token of text.trim().split(/\s+/).filter(t => t !== '')) {
		const m = /^([a-z]+)=(-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+))$/i.exec(token);
		if (m == null) return null;
		const key = m[1].toLowerCase() as typeof KEYS[number];
		if (!KEYS.includes(key) || seen.has(key)) return null;
		seen.add(key);
		const v = Number(m[2]);
		const [lo, hi] = PENDULUM_LIMITS[key];
		if (!(v >= lo && v <= hi)) return null;
		params[key] = v;
	}
	return params;
}
