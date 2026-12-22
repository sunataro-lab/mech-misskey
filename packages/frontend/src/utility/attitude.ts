/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[attitude J=10 th=90 wn=0.1 zeta=0.7]: 宇宙機の姿勢制御（Mech-Misskey で追加。mech.13）。
//
// 1 軸の姿勢変更（既定。mode=slew）
//   J θ̈ = u、u = sat(−Kp e − Kd θ̇, u_max)、e = θ − θ_t（θ_t は目標角）
//   ωn = √(Kp/J)、ζ = Kd/(2√(Kp J))（逆に Kp = J ωn²、Kd = 2 ζ ωn J）
//   リアクションホイールの角運動量 h_w は、機体に u を与えた反作用で ḣ_w = −u（機体とホイールの角運動量の和
//   J θ̇ + h_w は一定）。初めのホイールの角運動量は 0 とするので h_w = J(θ̇₀ − θ̇)。
//   |h_w| = h_max に達したホイールは、それ以上同じ向きに回せないので、|h_w| を増やす向きのトルクは 0 にする。
//   和が一定なので、これは機体の角速度を (J θ̇₀ ± h_max)/J の間に抑えることと同じ。刻みのあとで角速度をこの範囲に戻す
//   （h_w = J(θ̇₀ − θ̇) から計算するので、角運動量の和はいつも保たれる）
//   e は −180°〜180° に畳まない（th=350 th0=0 なら −10° ではなく 350° 回る）。書いた目標角まで、書いた向きに回す仕様
//   飽和が無いときは、e の 2 次系 ë + 2ζωn ė + ωn² e = 0 の解析解（ステップ応答）と比べられる
//
// 3 軸のトルクのかからない回転（mode=free）
//   主軸の慣性モーメント J1・J2・J3 の剛体のオイラーの方程式
//     J1 ω̇1 = (J2 − J3) ω2 ω3、J2 ω̇2 = (J3 − J1) ω3 ω1、J3 ω̇3 = (J1 − J2) ω1 ω2
//   と、クォータニオンの運動学 q̇ = ½ q ⊗ (0, ω)（q はスカラーが先の Hamilton の積で、機体の座標から慣性の座標への回転）
//   を 4 次の Runge–Kutta 法で解き、クォータニオンは毎ステップ正規化する。
//   保たれる量: 回転のエネルギー ½ ωᵀJω と、慣性の座標での角運動量 R(q) J ω（大きさも向きも）。
//   慣性モーメントが中間の軸の回りの回転は不安定（テニスラケットの定理）。最大・最小の軸の回りは安定
//   慣性モーメントは三角不等式 Ji ≤ Jj + Jk を満たすものだけ受ける（実在の剛体の条件。これがあると
//   |(Jj − Jk)/Ji| ≤ 1 なので、角速度の上限から刻み幅の精度を見積もれる）。描く箱の寸法も
//   直方体の J = m(b² + c²)/12 から a² ∝ J2 + J3 − J1 などで決める
//
// 式は Markley & Crassidis, Fundamentals of Spacecraft Attitude Determination and Control (Springer, 2014,
// DOI 10.1007/978-1-4939-0802-8) が扱う標準の形を、ここでの向きの取り決め（スカラーが先・Hamilton の積）に合わせて書いたもの

import { splitArgs } from '@/utility/mech-args.js';
import { finiteNumber } from '@/utility/mech-expr.js';

/** 原文の長さの上限（文字） */
export const ATTITUDE_MAX_LENGTH = 400;
/** 刻み幅 [s]（これより小さくはしない） */
export const ATTITUDE_DT = 0.01;
/** 終わりの時刻の上限 [s] */
export const ATTITUDE_T_MAX = 600;
/** 刻みの数の上限（600 s を 0.01 s で刻んだ数） */
export const ATTITUDE_MAX_STEPS = 60000;
/** 1 回の計算の時間の上限（ms）。mech-ode.ts の ODE_TIME_LIMIT_MS と同じ */
export const ATTITUDE_TIME_LIMIT_MS = 100;
/** 描く点の数の上限 */
export const ATTITUDE_SAMPLES = 600;
/** 再生に使う向きの点の数の上限（3 軸） */
export const ATTITUDE_FRAMES = 2000;
/**
 * 1 軸の線形の部分の、いちばん速い固有値の大きさの上限 [1/s]。
 * 刻み 0.01 s でこれを超えると RK4 の精度が落ちる（λ·dt ≤ 1）ので、解かずに理由を出す
 */
export const ATTITUDE_LAMBDA_MAX = 100;
/** 整定とみなす帯（誤差の最大値に対する割合） */
export const ATTITUDE_SETTLE_BAND = 0.02;
/** 終わりの時刻を書かなかったとき、整定時間の何倍まで表示するか */
export const ATTITUDE_AUTO_SETTLE_FACTOR = 1.5;
/** 終わりの時刻を書かなかったときの、表示の長さの下限 [s] */
export const ATTITUDE_AUTO_MIN_END = 20;
/**
 * 整定したと言い切るときの余裕（solveSlew の settledForGood）。エネルギーから見積もった振れの大きさを
 * この倍にしても、帯・トルクの上限・ホイールの上限の内にあることを求める（RK4 の誤差の分）
 */
export const ATTITUDE_CERT_MARGIN = 2;

type Spec = { def: number; min: number; max: number; open?: boolean };

/** 1 軸の引数の範囲（単位は書くときのもの） */
export const ATTITUDE_SLEW_RANGES = {
	/** 慣性モーメント [kg·m²] */
	J: { def: 10, min: 0.01, max: 1e5 },
	/** 目標角 [°] */
	th: { def: 90, min: -360, max: 360 },
	/** 初めの角 [°] */
	th0: { def: 0, min: -360, max: 360 },
	/** 初めの角速度 [°/s] */
	w0: { def: 0, min: -90, max: 90 },
	/** 固有角振動数 [rad/s] */
	wn: { def: 0.1, min: 0.001, max: 10 },
	/** 減衰比 */
	zeta: { def: 0.7, min: 0, max: 5 },
	/** 比例ゲイン [N·m/rad]・微分ゲイン [N·m·s/rad]（2 つ組で wn・zeta の代わり） */
	kp: { def: 0, min: 0, max: 1e6, open: true },
	kd: { def: 0, min: 0, max: 1e6 },
	/** トルクの上限 [N·m] */
	umax: { def: 0.2, min: 0, max: 1e3, open: true },
	/** ホイールの角運動量の上限 [N·m·s] */
	hmax: { def: 2, min: 0, max: 1e4, open: true },
	/** 終わりの時刻 [s]（書かなければ ATTITUDE_T_MAX まで解き、整定したら autoDisplayEnd で表示を切る） */
	tend: { def: 0, min: 0, max: ATTITUDE_T_MAX, open: true },
} as const satisfies Record<string, Spec>;

/** 3 軸（mode=free）の引数の範囲 */
export const ATTITUDE_FREE_RANGES = {
	/** 主軸の慣性モーメント [kg·m²] */
	J1: { def: 1, min: 0.01, max: 1e5 },
	J2: { def: 2, min: 0.01, max: 1e5 },
	J3: { def: 3, min: 0.01, max: 1e5 },
	/** 初めの角速度の機体の軸の成分 [°/s] */
	w1: { def: 0.5, min: -90, max: 90 },
	w2: { def: 30, min: -90, max: 90 },
	w3: { def: 0.5, min: -90, max: 90 },
	/** 終わりの時刻 [s] */
	tend: { def: 60, min: 0, max: ATTITUDE_T_MAX, open: true },
} as const satisfies Record<string, Spec>;

export type AttitudeSlewKey = keyof typeof ATTITUDE_SLEW_RANGES;
export type AttitudeFreeKey = keyof typeof ATTITUDE_FREE_RANGES;

export type AttitudeErrorCode =
	| 'tooLong' // 長すぎる
	| 'syntax' // 名前=値 の形でない語がある・同じ名前が 2 つ
	| 'mode' // mode= が slew・free のどちらでもない
	| 'option' // 知らない名前（その mode で使わない名前を含む）・数として読めない（detail に名前）
	| 'range' // 範囲の外（detail に名前。mode=free の名前なら ATTITUDE_FREE_RANGES を見る）
	| 'gains' // kp・kd と wn・zeta を混ぜた、または kp・kd の片方だけ
	| 'stiff' // 速い固有値が ATTITUDE_LAMBDA_MAX を超える（detail に値 [1/s]）
	| 'triangle'; // 慣性モーメントが三角不等式を満たさない

export class AttitudeError extends Error {
	/** mode は、どちらの引数の一覧で読んでいたか（option・range の文言で使う） */
	constructor(public code: AttitudeErrorCode, public detail = '', public mode: 'slew' | 'free' = 'slew') {
		super(`attitude: ${code}${detail !== '' ? ` ${detail}` : ''}`);
	}
}

const DEG = Math.PI / 180;

/** 1 軸の入力（SI・rad に直したもの） */
export type AttitudeSlewInput = {
	mode: 'slew';
	J: number;
	/** 目標角・初めの角 [rad] と、書いた値 [°] */
	th: number;
	thDeg: number;
	th0: number;
	/** 初めの角速度 [rad/s] */
	w0: number;
	Kp: number;
	Kd: number;
	wn: number;
	zeta: number;
	/** ゲインを kp=・kd= で書いたか */
	byGains: boolean;
	umax: number;
	hmax: number;
	/** 解く終わりの時刻 [s] と、書かなかったか（書かなければ ATTITUDE_T_MAX。表示は solveSlew が整定時間から切る） */
	tend: number;
	tendAuto: boolean;
};

/** 3 軸の入力 */
export type AttitudeFreeInput = {
	mode: 'free';
	J: [number, number, number];
	/** 初めの角速度 [rad/s] */
	w: [number, number, number];
	tend: number;
};

export type AttitudeInput = AttitudeSlewInput | AttitudeFreeInput;

function readSpec<K extends string>(kv: Map<string, string>, spec: Record<K, Spec>, mode: 'slew' | 'free'): Record<K, number> {
	const out = {} as Record<K, number>;
	for (const key of Object.keys(spec) as K[]) {
		const s = spec[key];
		const raw = kv.get(key);
		const v = raw == null ? s.def : finiteNumber(raw);
		if (v == null) throw new AttitudeError('option', key, mode);
		if (raw != null && (v > s.max || v < s.min || (s.open === true && v === s.min))) throw new AttitudeError('range', key, mode);
		out[key] = v;
	}
	return out;
}

/** 2 次系 J θ̈ + Kd θ̇ + Kp θ = 0 のいちばん速い固有値の大きさ [1/s] */
export function fastestRate(J: number, Kp: number, Kd: number): number {
	const disc = Kd * Kd - 4 * Kp * J;
	// 減衰が足りない（複素の根）ときは |λ| = ωn
	if (disc <= 0) return Math.sqrt(Kp / J);
	return (Kd + Math.sqrt(disc)) / (2 * J);
}

/**
 * 終わりの時刻を書かなかったときに、表示を切る時刻 [s]。整定時間の 1.5 倍（下限 20 s）。
 * 解くのは ATTITUDE_T_MAX まで（刻みの数と時間の上限の中で）で、整定したらこの時刻で表示を切る
 */
export function autoDisplayEnd(settle: number): number {
	return Math.max(ATTITUDE_AUTO_MIN_END, ATTITUDE_AUTO_SETTLE_FACTOR * settle);
}

/**
 * 終わりの時刻を書かず、ATTITUDE_T_MAX まで解いても整定しなかったときに、表示を切る時刻 [s] の目安。
 * 遅いほうの減衰率 σ（不足・臨界は ζωn、過減衰は ωn(ζ − √(ζ² − 1))）で 8/σ に、
 * トルクだけの移動の時間 2√(|Δθ| J/u_max) とホイールの上限での移動の時間 |Δθ| J/h_max の大きいほうを足し、
 * ATTITUDE_AUTO_MIN_END〜ATTITUDE_T_MAX に収める（σ = 0 なら ATTITUDE_T_MAX）
 */
export function autoEndTime(p: { J: number; wn: number; zeta: number; dth: number; umax: number; hmax: number }): number {
	const sigma = p.zeta < 1 ? p.zeta * p.wn : p.wn * (p.zeta - Math.sqrt(p.zeta * p.zeta - 1));
	if (!(sigma > 0)) return ATTITUDE_T_MAX;
	const d = Math.abs(p.dth);
	const tSat = Math.max(2 * Math.sqrt(d * p.J / p.umax), d * p.J / p.hmax);
	const t = 8 / sigma + tSat;
	return Number.isFinite(t) ? Math.min(ATTITUDE_T_MAX, Math.max(ATTITUDE_AUTO_MIN_END, t)) : ATTITUDE_T_MAX;
}

/**
 * 0〜n の刻みから、描く刻みの番号を選ぶ。最初と最後の刻みを含め、そのあいだを buckets 個の区間に分けて、
 * 区間ごとに value のいちばん小さい刻みと大きい刻みを残す（周期が点の間隔より短い振動も、振れの幅が図に残る）。
 * n が 2·buckets + 1 以下なら全部の刻みを返す。返す番号は小さい順で、多くても 2·buckets + 2 個
 */
export function minMaxPick(n: number, buckets: number, value: (i: number) => number): number[] {
	if (n <= 2 * buckets + 1) return Array.from({ length: n + 1 }, (_, i) => i);
	const out = [0];
	const m = n - 1;
	for (let b = 0; b < buckets; b++) {
		const lo = 1 + Math.floor(b * m / buckets);
		const hi = 1 + Math.floor((b + 1) * m / buckets);
		let iMin = lo; let iMax = lo;
		let vMin = value(lo); let vMax = vMin;
		for (let i = lo + 1; i < hi; i++) {
			const v = value(i);
			if (v < vMin) { vMin = v; iMin = i; }
			if (v > vMax) { vMax = v; iMax = i; }
		}
		if (iMin === iMax) out.push(iMin);
		else if (iMin < iMax) out.push(iMin, iMax);
		else out.push(iMax, iMin);
	}
	out.push(n);
	return out;
}

/**
 * 初めの角運動量 J θ̇₀ [N·m·s]（ホイールの初めの角運動量は 0 なので、機体とホイールの和でもある）。
 * |J θ̇₀| > h_max なら、機体を止める（θ̇ = 0 にする）には h_w = J θ̇₀ が要り、ホイールだけでは止められない
 */
export function slewInitialMomentum(p: Pick<AttitudeSlewInput, 'J' | 'w0'>): number {
	return p.J * p.w0;
}

/** ホイールだけで機体の回転を止められるか（|J θ̇₀| ≤ h_max） */
export function wheelCanStop(p: Pick<AttitudeSlewInput, 'J' | 'w0' | 'hmax'>): boolean {
	return Math.abs(slewInitialMomentum(p)) <= p.hmax;
}

/** `$[attitude …]` の中身を読む。読めなければ AttitudeError */
export function parseAttitude(src: string): AttitudeInput {
	if (src.length > ATTITUDE_MAX_LENGTH) throw new AttitudeError('tooLong');
	const a = splitArgs(src);
	if (a == null) throw new AttitudeError('tooLong');
	if (a.rest.length > 0 || a.dup.length > 0) throw new AttitudeError('syntax');
	const mode = a.kv.get('mode') ?? 'slew';
	if (mode !== 'slew' && mode !== 'free') throw new AttitudeError('mode');

	if (mode === 'free') {
		for (const key of a.kv.keys()) {
			if (key !== 'mode' && !Object.hasOwn(ATTITUDE_FREE_RANGES, key)) throw new AttitudeError('option', key, 'free');
		}
		const v = readSpec(a.kv, ATTITUDE_FREE_RANGES, 'free');
		const J: [number, number, number] = [v.J1, v.J2, v.J3];
		for (let i = 0; i < 3; i++) {
			// 丸めの誤差で平板（等号）がはねられないよう、ほんの少しだけゆるめる
			if (J[i] > (J[(i + 1) % 3] + J[(i + 2) % 3]) * (1 + 1e-12)) throw new AttitudeError('triangle', '', 'free');
		}
		return { mode: 'free', J, w: [v.w1 * DEG, v.w2 * DEG, v.w3 * DEG], tend: v.tend };
	}

	for (const key of a.kv.keys()) {
		if (key !== 'mode' && !Object.hasOwn(ATTITUDE_SLEW_RANGES, key)) throw new AttitudeError('option', key);
	}
	const v = readSpec(a.kv, ATTITUDE_SLEW_RANGES, 'slew');
	const hasKp = a.kv.has('kp');
	const hasKd = a.kv.has('kd');
	const byGains = hasKp || hasKd;
	if (byGains && (!hasKp || !hasKd || a.kv.has('wn') || a.kv.has('zeta'))) throw new AttitudeError('gains');
	const J = v.J;
	let Kp: number; let Kd: number; let wn: number; let zeta: number;
	if (byGains) {
		Kp = v.kp; Kd = v.kd;
		wn = Math.sqrt(Kp / J);
		zeta = Kd / (2 * Math.sqrt(Kp * J));
	} else {
		wn = v.wn; zeta = v.zeta;
		Kp = J * wn * wn;
		Kd = 2 * zeta * wn * J;
	}
	const lam = fastestRate(J, Kp, Kd);
	if (!(lam <= ATTITUDE_LAMBDA_MAX)) throw new AttitudeError('stiff', String(lam));
	const tendAuto = !a.kv.has('tend');
	return {
		mode: 'slew',
		J,
		th: v.th * DEG,
		thDeg: v.th,
		th0: v.th0 * DEG,
		w0: v.w0 * DEG,
		Kp, Kd, wn, zeta, byGains,
		umax: v.umax,
		hmax: v.hmax,
		tend: tendAuto ? ATTITUDE_T_MAX : v.tend,
		tendAuto,
	};
}

// ---- 1 軸: 線形の解析解 ----

/**
 * ë + 2ζωn ė + ωn² e = 0、e(0) = e0、ė(0) = de0 の解。t [s] での e・ė・ë を返す。
 * 減衰比で不足（ζ < 1）・臨界（ζ = 1）・過減衰（ζ > 1）を分ける
 */
export function linearResponse(wn: number, zeta: number, e0: number, de0: number): (t: number) => { e: number; de: number; dde: number } {
	const w2 = wn * wn;
	// de = 0 のときは ζ が無限大でも 0 × ∞ にならないよう、減衰の項を 0 にする
	const finish = (e: number, de: number): { e: number; de: number; dde: number } => ({ e, de, dde: (de === 0 ? 0 : -2 * zeta * wn * de) - w2 * e });
	if (Math.abs(zeta - 1) < 1e-9) {
		// 臨界: e = (e0 + (de0 + ωn e0) t) e^(−ωn t)
		const c = de0 + wn * e0;
		return (t) => {
			const x = Math.exp(-wn * t);
			return finish((e0 + c * t) * x, (c - wn * (e0 + c * t)) * x);
		};
	}
	if (zeta < 1) {
		// 不足: e = e^(−σt)(e0 cos ωd t + (de0 + σ e0)/ωd sin ωd t)
		const s = zeta * wn;
		const wd = wn * Math.sqrt(1 - zeta * zeta);
		const B = (de0 + s * e0) / wd;
		return (t) => {
			const x = Math.exp(-s * t);
			const c = Math.cos(wd * t);
			const sn = Math.sin(wd * t);
			const e = x * (e0 * c + B * sn);
			const de = x * ((B * wd - s * e0) * c - (e0 * wd + s * B) * sn);
			return finish(e, de);
		};
	}
	// 過減衰: 根 r1 = −ωn(ζ − √(ζ²−1))（遅い）、r2 = −ωn(ζ + √(ζ²−1))（速い）。
	// ζ が大きいと ζ² があふれ、r1 は桁落ちするので、√(ζ²−1) = ζ√(1 − 1/ζ²) と r1 r2 = ωn² で求める
	const sum = zeta + zeta * Math.sqrt(1 - 1 / (zeta * zeta));
	const r2 = -wn * sum;
	const r1 = -wn / sum;
	let A = (de0 - r2 * e0) / (r1 - r2);
	// ζ が無限大（kp が 0 にあふれた）ときは速い根が無限大になる。速い成分は消えたものとして遅い成分だけにする
	if (!Number.isFinite(A)) A = e0;
	const B = e0 - A;
	return (t) => {
		const x1 = Math.exp(r1 * t);
		if (B === 0) return finish(A * x1, A * r1 * x1);
		const x2 = Math.exp(r2 * t);
		return finish(A * x1 + B * x2, A * r1 * x1 + B * r2 * x2);
	};
}

// ---- 1 軸: 数値解 ----

/** 止まった理由: 終わりの時刻・刻みの数・時間・数を返さない */
export type AttitudeStop = 'end' | 'steps' | 'time' | 'diverged';

export type SlewPoint = {
	/** 時刻 [s]・角 [rad]・角速度 [rad/s]・トルク [N·m]・ホイールの角運動量 [N·m·s] */
	t: number;
	th: number;
	w: number;
	u: number;
	hw: number;
};

/** 図に描く点 [時刻 s, 値]（SI・rad。区間ごとの最小と最大を残したもの。minMaxPick） */
export type SlewPlot = {
	/** 角 [rad] */
	angle: [number, number][];
	/** 角速度 [rad/s] */
	rate: [number, number][];
	/** トルク [N·m] */
	torque: [number, number][];
	/** ホイールの角運動量 [N·m·s] */
	wheel: [number, number][];
};

export type SlewResult = {
	/** 等しい間隔で選んだ点（ATTITUDE_SAMPLES 点ほど。最初と最後の点を含む）。表示の範囲（下の end まで） */
	points: SlewPoint[];
	/** 図に描く点（表示の範囲を、区間ごとの最小と最大で間引いたもの。それぞれ ATTITUDE_SAMPLES + 1 点まで） */
	plot: SlewPlot;
	/** 表示の終わりの点 */
	end: SlewPoint;
	/** トルクの大きさの最大 [N·m]（実際に出したもの。表示の範囲で） */
	maxTorque: number;
	/** ホイールの角運動量の大きさの最大 [N·m·s]（表示の範囲で） */
	maxWheel: number;
	/** トルクが u_max で頭打ちになった最初の時刻 [s]（無ければ null） */
	torqueSatAt: number | null;
	/** ホイールが h_max に達してトルクを 0 にした最初の時刻 [s]（無ければ null） */
	wheelSatAt: number | null;
	/** 2 % 整定時間 [s]（解いた全体で、最後に帯の外にいた次の刻みの時刻。解いた終わりでも帯の外なら null） */
	settle: number | null;
	/** 解いた刻みの数（表示を切っても、解いた全体の数。解いた長さは steps × ATTITUDE_DT） */
	steps: number;
	stop: AttitudeStop;
};

export type AttitudeOptions = {
	timeLimitMs?: number;
	maxSteps?: number;
	samples?: number;
	now?: () => number;
};

/** 実際に出すトルクと、トルク・ホイールのどちらで頭打ちになったか */
export function slewTorque(input: Pick<AttitudeSlewInput, 'J' | 'th' | 'w0' | 'Kp' | 'Kd' | 'umax' | 'hmax'>, th: number, w: number): { u: number; hw: number; torqueSat: boolean; wheelSat: boolean } {
	const { J, Kp, Kd, umax, hmax } = input;
	const hw = J * (input.w0 - w);
	// 誤差 th − input.th は畳まない（ファイルの冒頭の注）
	const uc = -Kp * (th - input.th) - Kd * w;
	let u = Math.max(-umax, Math.min(umax, uc));
	const torqueSat = Math.abs(uc) > umax;
	let wheelSat = false;
	// ḣ_w = −u。ホイールが上限にいて、さらに同じ向きに回そうとするトルクは出せない
	const lim = hmax * (1 - 1e-12);
	if ((hw >= lim && u < 0) || (hw <= -lim && u > 0)) {
		u = 0;
		wheelSat = true;
	}
	return { u, hw, torqueSat, wheelSat };
}

/** 描く点の区間の数（最初と最後の点を足しても samples + 1 点に収まる数） */
function plotBuckets(samples: number): number {
	return Math.max(1, Math.floor((samples - 1) / 2));
}

/**
 * 1 軸の姿勢変更を RK4 で解く。
 * 終わりの時刻を書いたときは、その時刻まで解いて全部を出す。
 * 書かなかったとき（tendAuto）は ATTITUDE_T_MAX まで解くが、
 * - 整定したと言い切れたら（settledForGood）、整定時間の 1.5 倍（下限 20 s。autoDisplayEnd）まで解いて止め、そこまでを出す
 * - 時間の上限などで途中で止まっても、解いた所で整定していて autoDisplayEnd まで解けていれば、そこで切る（止まった知らせは出さない）
 * - 最後まで解いて整定しなかったら、autoEndTime の目安で表示を切る
 * 表示を切ったときも、points・plot・end・最大値・飽和の時刻は表示の範囲で出す
 */
export function solveSlew(input: AttitudeSlewInput, opts: AttitudeOptions = {}): SlewResult {
	const timeLimit = opts.timeLimitMs ?? ATTITUDE_TIME_LIMIT_MS;
	const maxSteps = opts.maxSteps ?? ATTITUDE_MAX_STEPS;
	const samples = Math.max(2, opts.samples ?? ATTITUDE_SAMPLES);
	const now = opts.now ?? (() => performance.now());
	const { J, hmax } = input;
	const dt = ATTITUDE_DT;
	/** 書いた（または ATTITUDE_T_MAX の）終わりの時刻までの刻みの数と、上限で抑えた数 */
	const nWanted = Math.ceil(input.tend / dt - 1e-9);
	const nTotal = Math.min(maxSteps, nWanted);
	// 機体の角速度の範囲（ホイールの上限 |h_w| ≤ h_max と、角運動量の和が一定から）
	const wLo = input.w0 - hmax / J;
	const wHi = input.w0 + hmax / J;

	// 角加速度（刻みの中で何度も呼ぶので、オブジェクトを作らない。slewTorque と同じ決まり）
	const { Kp, Kd, umax } = input;
	const lim = hmax * (1 - 1e-12);
	const acc = (x: number, v: number): number => {
		const hw = J * (input.w0 - v);
		let u = Math.max(-umax, Math.min(umax, -Kp * (x - input.th) - Kd * v));
		if ((hw >= lim && u < 0) || (hw <= -lim && u > 0)) u = 0;
		return u / J;
	};

	// 角と角速度の時刻の列（表示を切る所は解いてから決めるので、間引かずに持つ）。
	// 整定して早く止まることが多いので、小さく取って足りなくなったら倍にする
	let cap = Math.min(nTotal + 1, 8192);
	let ths = new Float64Array(cap);
	let ws = new Float64Array(cap);
	let th = input.th0;
	let w = input.w0;
	ths[0] = th;
	ws[0] = w;

	// 2 % 整定時間: 帯は誤差の最大の 2 %（初めの角速度があると、誤差の最大は初めの誤差より大きくなりうる）。
	// 帯の外にいた最後の刻み lastOut を、解きながら数える。帯は誤差の最大が増えたときだけ広がり、そのときの刻みは
	// 必ず帯の外なので、それより前の刻みの判定は答えに効かない。よって、全部を解いてから後ろから探すのと同じ値になる
	let maxErr = Math.abs(th - input.th);
	let lastOut = 0;

	// 整定したと言い切れるか（終わりの時刻を書かなかったときだけ見る）。
	// V = ½ Kp e² + ½ J θ̇² は、トルクもホイールも頭打ちでない間は V̇ = −Kd θ̇² ≤ 0 で増えない。
	// V の等高線（楕円）の上の |e|・|Kp e + Kd θ̇|・|θ̇| の最大は √(2V/Kp)・√(2V(Kp + Kd²/J))・√(2V/J) なので、
	// これらを ATTITUDE_CERT_MARGIN 倍しても、帯・u_max・ホイールの上限の内にあれば、この先ずっと頭打ちにならず
	// 誤差は帯の内にとどまる（誤差の最大も増えないので、帯も変わらない）
	const cA = 1 / Math.sqrt(Kp);
	const cB = Math.sqrt(Kp + Kd * Kd / J);
	const cC = Math.sqrt(J);
	const h0 = J * Math.abs(input.w0);
	const settledForGood = (x: number, v: number): boolean => {
		const e = x - input.th;
		const s = ATTITUDE_CERT_MARGIN * Math.sqrt(Kp * e * e + J * v * v);
		return s * cA <= ATTITUDE_SETTLE_BAND * maxErr && s * cB <= umax && h0 + s * cC < lim;
	};
	const settleOf = (): number | null => {
		if (maxErr === 0) return 0;
		// 最後の点でも帯の外なら、整定していない
		return lastOut >= steps ? null : (lastOut + 1) * dt;
	};
	/** 表示の終わり（自動）の刻みの数（ATTITUDE_T_MAX を超えない） */
	const displaySteps = (settle: number): number => Math.min(nWanted, Math.ceil(autoDisplayEnd(settle) / dt - 1e-9));

	let stop: AttitudeStop = 'end';
	let steps = 0;
	// 解く刻みの数（整定したと言い切れたら、表示の終わりまでに縮める。target は上限で抑える前の数）
	let target = nWanted;
	let stopAt = nTotal;
	let certified = false;
	const certify = (): void => {
		if (!input.tendAuto || certified || !settledForGood(th, w)) return;
		const settle = settleOf();
		if (settle == null) return;
		certified = true;
		target = Math.max(steps, displaySteps(settle));
		stopAt = Math.min(nTotal, target);
	};
	certify();
	const start = now();
	while (steps < stopAt) {
		if (steps % 256 === 0 && now() - start > timeLimit) { stop = 'time'; break; }
		// θ̇ = ω、ω̇ = u/J
		const a1 = acc(th, w);
		const w2 = w + dt / 2 * a1;
		const a2 = acc(th + dt / 2 * w, w2);
		const w3 = w + dt / 2 * a2;
		const a3 = acc(th + dt / 2 * w2, w3);
		const w4 = w + dt * a3;
		const a4 = acc(th + dt * w3, w4);
		const thN = th + dt / 6 * (w + 2 * w2 + 2 * w3 + w4);
		let wN = w + dt / 6 * (a1 + 2 * a2 + 2 * a3 + a4);
		if (!Number.isFinite(thN) || !Number.isFinite(wN)) { stop = 'diverged'; break; }
		// 飽和の境で RK4 が少し越えた分を戻す（h_w は角速度から計算するので、角運動量の和は保たれる）
		wN = Math.max(wLo, Math.min(wHi, wN));
		th = thN; w = wN;
		steps++;
		if (steps >= cap) {
			cap = Math.min(nTotal + 1, cap * 2);
			const t2 = new Float64Array(cap); t2.set(ths); ths = t2;
			const w2a = new Float64Array(cap); w2a.set(ws); ws = w2a;
		}
		ths[steps] = th;
		ws[steps] = w;
		const err = Math.abs(th - input.th);
		if (err > maxErr) maxErr = err;
		if (err > ATTITUDE_SETTLE_BAND * maxErr) lastOut = steps;
		certify();
	}
	if (stop === 'end' && steps < target) stop = 'steps';

	const settle = settleOf();

	// 表示する刻みの数（終わりの時刻を書いたときは解いた全部）
	let nShow = steps;
	if (input.tendAuto) {
		if (settle != null && stop !== 'diverged' && steps >= displaySteps(settle)) {
			// 整定して、表示の終わりまで解けている（時間の上限で止まったときも、ここで切って知らせは出さない）
			nShow = Math.min(steps, displaySteps(settle));
			stop = 'end';
		} else if (settle == null && stop === 'end') {
			// 最後まで解いて整定しなかった。600 s を全部描くと振動がつぶれるので、減衰率からの目安で切る
			const tEst = autoEndTime({ J, wn: input.wn, zeta: input.zeta, dth: input.th - input.th0, umax, hmax });
			nShow = Math.min(steps, Math.ceil(tEst / dt - 1e-9));
		}
	}

	const pointOf = (i: number): SlewPoint => {
		const r = slewTorque(input, ths[i], ws[i]);
		return { t: i * dt, th: ths[i], w: ws[i], u: r.u, hw: r.hw };
	};
	// 最大値と飽和の時刻は、表示する範囲で
	let maxTorque = 0;
	let maxWheel = 0;
	let torqueSatAt: number | null = null;
	let wheelSatAt: number | null = null;
	for (let i = 0; i <= nShow; i++) {
		const x = ths[i];
		const v = ws[i];
		const u = acc(x, v) * J;
		const hw = J * (input.w0 - v);
		const uc = -Kp * (x - input.th) - Kd * v;
		maxTorque = Math.max(maxTorque, Math.abs(u));
		maxWheel = Math.max(maxWheel, Math.abs(hw));
		if (torqueSatAt == null && Math.abs(uc) > umax) torqueSatAt = i * dt;
		// トルクを出したいのにホイールの上限で 0 にしたとき
		if (wheelSatAt == null && u === 0 && uc !== 0 && Math.abs(hw) >= lim) wheelSatAt = i * dt;
	}
	const every = Math.max(1, Math.ceil(nShow / (samples - 1)));
	const points: SlewPoint[] = [];
	for (let i = 0; i <= nShow; i += every) points.push(pointOf(i));
	const end = pointOf(nShow);
	if (points[points.length - 1].t !== end.t) points.push(end);

	// 図の点: 区間ごとの最小と最大（ホイールの角運動量は角速度の 1 次式なので、角速度と同じ刻みを使う）
	const nb = plotBuckets(samples);
	const iAngle = minMaxPick(nShow, nb, i => ths[i]);
	const iRate = minMaxPick(nShow, nb, i => ws[i]);
	const iTorque = minMaxPick(nShow, nb, i => acc(ths[i], ws[i]));
	const plot: SlewPlot = {
		angle: iAngle.map(i => [i * dt, ths[i]]),
		rate: iRate.map(i => [i * dt, ws[i]]),
		torque: iTorque.map(i => [i * dt, acc(ths[i], ws[i]) * J]),
		wheel: iRate.map(i => [i * dt, J * (input.w0 - ws[i])]),
	};
	return { points, plot, end, maxTorque, maxWheel, torqueSatAt, wheelSatAt, settle, steps, stop };
}

/**
 * 飽和なしの線形の解（linearResponse）を、solveSlew と同じ刻みの時刻で 0〜tEnd について求め、
 * solveSlew の plot と同じく区間ごとの最小と最大で間引く（比べる線が、数値解と同じように振動を残すよう）。
 * ホイールは上限なしで J(θ̇₀ − θ̇)、トルクは J ë
 */
export function linearPlot(input: Pick<AttitudeSlewInput, 'J' | 'th' | 'th0' | 'w0' | 'wn' | 'zeta'>, tEnd: number, samples = ATTITUDE_SAMPLES): SlewPlot {
	const dt = ATTITUDE_DT;
	const n = Math.max(0, Math.round(tEnd / dt));
	const f = linearResponse(input.wn, input.zeta, input.th0 - input.th, input.w0);
	const e = new Float64Array(n + 1);
	const de = new Float64Array(n + 1);
	const dde = new Float64Array(n + 1);
	for (let i = 0; i <= n; i++) {
		const r = f(i * dt);
		e[i] = r.e; de[i] = r.de; dde[i] = r.dde;
	}
	const nb = plotBuckets(Math.max(2, samples));
	const iAngle = minMaxPick(n, nb, i => e[i]);
	const iRate = minMaxPick(n, nb, i => de[i]);
	const iTorque = minMaxPick(n, nb, i => dde[i]);
	return {
		angle: iAngle.map(i => [i * dt, input.th + e[i]]),
		rate: iRate.map(i => [i * dt, de[i]]),
		torque: iTorque.map(i => [i * dt, input.J * dde[i]]),
		wheel: iRate.map(i => [i * dt, input.J * (input.w0 - de[i])]),
	};
}

// ---- 3 軸: トルクのかからない回転 ----

/** クォータニオン [w, x, y, z]（スカラーが先） */
export type Quat = [number, number, number, number];
export type Vec3 = [number, number, number];

/** Hamilton の積 a ⊗ b */
export function quatMul(a: Quat, b: Quat): Quat {
	return [
		a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
		a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
		a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
		a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
	];
}

/** q で機体の座標のベクトルを慣性の座標へ回す（R(q) v） */
export function quatRotate(q: Quat, v: Vec3): Vec3 {
	const [w, x, y, z] = q;
	// v' = v + 2w (r × v) + 2 r × (r × v)、r = (x, y, z)
	const cx = y * v[2] - z * v[1];
	const cy = z * v[0] - x * v[2];
	const cz = x * v[1] - y * v[0];
	return [
		v[0] + 2 * (w * cx + y * cz - z * cy),
		v[1] + 2 * (w * cy + z * cx - x * cz),
		v[2] + 2 * (w * cz + x * cy - y * cx),
	];
}

/** 回転のエネルギー ½ ωᵀJω [J] */
export function rotEnergy(J: Vec3, w: Vec3): number {
	return 0.5 * (J[0] * w[0] * w[0] + J[1] * w[1] * w[1] + J[2] * w[2] * w[2]);
}

/** 慣性の座標での角運動量 R(q) J ω [N·m·s] */
export function inertialMomentum(J: Vec3, w: Vec3, q: Quat): Vec3 {
	return quatRotate(q, [J[0] * w[0], J[1] * w[1], J[2] * w[2]]);
}

export type FreePoint = { t: number; w: Vec3 };

export type FreeResult = {
	/** 描く点（角速度 [rad/s]） */
	points: FreePoint[];
	/** 再生に使う向き（等しい時間の間隔 frameDt [s] ごと） */
	frames: Quat[];
	frameDt: number;
	/** 終わりの時刻 [s] と、そのときの角速度・向き */
	tEnd: number;
	wEnd: Vec3;
	qEnd: Quat;
	/** エネルギーと角運動量の大きさの、初めに対する相対誤差の最大 */
	energyDrift: number;
	momentumDrift: number;
	steps: number;
	stop: AttitudeStop;
};

/** 3 軸のトルクのかからない回転を RK4 で解く（初めの向きは単位のクォータニオン） */
export function solveFree(input: AttitudeFreeInput, opts: AttitudeOptions = {}): FreeResult {
	const timeLimit = opts.timeLimitMs ?? ATTITUDE_TIME_LIMIT_MS;
	const maxSteps = opts.maxSteps ?? ATTITUDE_MAX_STEPS;
	const samples = Math.max(2, opts.samples ?? ATTITUDE_SAMPLES);
	const now = opts.now ?? (() => performance.now());
	const J = input.J;
	const dt = ATTITUDE_DT;
	const nWanted = Math.ceil(input.tend / dt - 1e-9);
	const nTotal = Math.min(maxSteps, nWanted);
	const every = Math.max(1, Math.ceil(nTotal / (samples - 1)));
	const frameEvery = Math.max(1, Math.ceil(nTotal / (ATTITUDE_FRAMES - 1)));

	// y = [ω1, ω2, ω3, q0, q1, q2, q3]
	const c1 = (J[1] - J[2]) / J[0];
	const c2 = (J[2] - J[0]) / J[1];
	const c3 = (J[0] - J[1]) / J[2];
	const deriv = (y: Float64Array, out: Float64Array): void => {
		const w1 = y[0]; const w2 = y[1]; const w3 = y[2];
		out[0] = c1 * w2 * w3;
		out[1] = c2 * w3 * w1;
		out[2] = c3 * w1 * w2;
		// q̇ = ½ q ⊗ (0, ω)（quatMul を展開したもの）
		const a = y[3]; const b = y[4]; const c = y[5]; const d = y[6];
		out[3] = 0.5 * (-b * w1 - c * w2 - d * w3);
		out[4] = 0.5 * (a * w1 + c * w3 - d * w2);
		out[5] = 0.5 * (a * w2 - b * w3 + d * w1);
		out[6] = 0.5 * (a * w3 + b * w2 - c * w1);
	};

	let y = Float64Array.from([input.w[0], input.w[1], input.w[2], 1, 0, 0, 0]);
	let yn = new Float64Array(7);
	const wOf = (v: Float64Array): Vec3 => [v[0], v[1], v[2]];
	const qOf = (v: Float64Array): Quat => [v[3], v[4], v[5], v[6]];
	const e0 = rotEnergy(J, wOf(y));
	const L0 = Math.hypot(...inertialMomentum(J, wOf(y), qOf(y)));
	const points: FreePoint[] = [{ t: 0, w: wOf(y) }];
	const frames: Quat[] = [qOf(y)];
	let energyDrift = 0;
	let momentumDrift = 0;
	const k1 = new Float64Array(7); const k2 = new Float64Array(7);
	const k3 = new Float64Array(7); const k4 = new Float64Array(7);
	const tmp = new Float64Array(7);
	// 角運動量の大きさは機体の座標でも同じ（回転は長さを変えない）なので、|Jω| で見る。
	// 慣性の座標の向きが保たれるかは試験で inertialMomentum を使って確かめる
	const Lmag = (v: Float64Array): number => Math.hypot(J[0] * v[0], J[1] * v[1], J[2] * v[2]);
	const energy = (v: Float64Array): number => 0.5 * (J[0] * v[0] * v[0] + J[1] * v[1] * v[1] + J[2] * v[2] * v[2]);
	let stop: AttitudeStop = 'end';
	let steps = 0;
	const start = now();
	while (steps < nTotal) {
		if (steps % 256 === 0 && now() - start > timeLimit) { stop = 'time'; break; }
		deriv(y, k1);
		for (let i = 0; i < 7; i++) tmp[i] = y[i] + dt / 2 * k1[i];
		deriv(tmp, k2);
		for (let i = 0; i < 7; i++) tmp[i] = y[i] + dt / 2 * k2[i];
		deriv(tmp, k3);
		for (let i = 0; i < 7; i++) tmp[i] = y[i] + dt * k3[i];
		deriv(tmp, k4);
		let ok = true;
		for (let i = 0; i < 7; i++) {
			yn[i] = y[i] + dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
			if (!Number.isFinite(yn[i])) ok = false;
		}
		// クォータニオンを毎ステップ正規化する
		const n = Math.hypot(yn[3], yn[4], yn[5], yn[6]);
		if (!ok || !(n > 0)) { stop = 'diverged'; break; }
		for (let i = 3; i < 7; i++) yn[i] /= n;
		const old = y; y = yn; yn = old;
		steps++;
		const t = steps * dt;
		if (e0 > 0) energyDrift = Math.max(energyDrift, Math.abs(energy(y) - e0) / e0);
		if (L0 > 0) momentumDrift = Math.max(momentumDrift, Math.abs(Lmag(y) - L0) / L0);
		if (steps % every === 0 || steps === nTotal) points.push({ t, w: wOf(y) });
		if (steps % frameEvery === 0 || steps === nTotal) frames.push(qOf(y));
	}
	if (stop === 'end' && steps < nWanted) stop = 'steps';
	const tEnd = steps * dt;
	if (points[points.length - 1].t !== tEnd) points.push({ t: tEnd, w: wOf(y) });
	return { points, frames, frameDt: frameEvery * dt, tEnd, wEnd: wOf(y), qEnd: qOf(y), energyDrift, momentumDrift, steps, stop };
}

/** 慣性モーメントが中間の軸の番号（0・1・2）。2 つ以上が等しいときは null（どれが中間か決まらない） */
export function intermediateAxis(J: Vec3): number | null {
	const idx = [0, 1, 2].sort((a, b) => J[a] - J[b]);
	if (J[idx[0]] === J[idx[1]] || J[idx[1]] === J[idx[2]]) return null;
	return idx[1];
}

/** 直方体の半分の寸法（J の比から。いちばん長い辺が 1）。平らすぎる辺は細く描けるよう下限を置く */
export function boxHalfSizes(J: Vec3): Vec3 {
	const s = J[0] + J[1] + J[2];
	const a2 = [J[1] + J[2] - J[0], J[0] + J[2] - J[1], J[0] + J[1] - J[2]].map(v => Math.max(v, 0) / s);
	const side = a2.map(v => Math.sqrt(v));
	const m = Math.max(...side);
	return side.map(v => Math.max(v / m, 0.04)) as Vec3;
}

// ---- 3 軸: 箱の図 ----

const VIEW_YAW = 35 * DEG;
const VIEW_PITCH = 25 * DEG;
/** 見る向き（慣性の座標）。d は見る人の側を向く単位ベクトル、r は画面の右、u は画面の上（r × u = d） */
export const ATTITUDE_VIEW: { r: Vec3; u: Vec3; d: Vec3 } = (() => {
	const d: Vec3 = [Math.cos(VIEW_PITCH) * Math.cos(VIEW_YAW), Math.cos(VIEW_PITCH) * Math.sin(VIEW_YAW), Math.sin(VIEW_PITCH)];
	const r: Vec3 = [-Math.sin(VIEW_YAW), Math.cos(VIEW_YAW), 0];
	// u = d × r
	const u: Vec3 = [d[1] * r[2] - d[2] * r[1], d[2] * r[0] - d[0] * r[2], d[0] * r[1] - d[1] * r[0]];
	return { r, u, d };
})();

function dot(a: Vec3, b: Vec3): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** 慣性の座標の点を画面へ（右が x、上が y。単位は慣性の座標と同じ） */
export function projectView(v: Vec3): [number, number] {
	return [dot(v, ATTITUDE_VIEW.r), dot(v, ATTITUDE_VIEW.u)];
}

/**
 * 向き q の箱（半分の寸法 half）の、見える面を画面へ写したもの。
 * 箱は凸なので、外向きの法線が見る人の側を向く面（n·d > 0）だけを描けば重なりの順は要らない。
 * shade は n·d（0〜1。明るさに使う）、axis はその面に垂直な機体の軸の番号
 */
export function boxFaces(q: Quat, half: Vec3): { pts: [number, number][]; shade: number; axis: number }[] {
	const out: { pts: [number, number][]; shade: number; axis: number }[] = [];
	for (let axis = 0; axis < 3; axis++) {
		const i1 = (axis + 1) % 3;
		const i2 = (axis + 2) % 3;
		for (const s of [1, -1]) {
			const nb: Vec3 = [0, 0, 0];
			nb[axis] = s;
			const shade = dot(quatRotate(q, nb), ATTITUDE_VIEW.d);
			if (!(shade > 1e-9)) continue;
			const pts: [number, number][] = [];
			for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
				const p: Vec3 = [0, 0, 0];
				p[axis] = s * half[axis];
				p[i1] = a * half[i1];
				p[i2] = b * half[i2];
				pts.push(projectView(quatRotate(q, p)));
			}
			out.push({ pts, shade, axis });
		}
	}
	return out;
}
