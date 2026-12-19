/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 6 軸ロボットアーム $[arm6]（Mech-Misskey で追加。mech.12）。
// 球面の手首（4・5・6 軸が 1 点で交わる）を持つ 6R のアーム。寸法は d1・a2・a3・d4・d6 の 5 つで、
// 実在の製品の寸法ではない。DH の標準形（θi, di, ai, αi）:
//
//   i | θ  | d  | a  | α
//   1 | θ1 | d1 | 0  | +90°
//   2 | θ2 | 0  | a2 | 0
//   3 | θ3 | 0  | a3 | +90°
//   4 | θ4 | d4 | 0  | −90°
//   5 | θ5 | 0  | 0  | +90°
//   6 | θ6 | d6 | 0  | 0
//
// 逆運動学は Pieper の分け方: 手首の中心 pc = p − d6·(手先の z 軸) が θ1〜θ3 だけで決まるので、
// 肩（前・後）と肘（上・下）の 4 通りを解き、残りの R36 = R03ᵀ R から θ4〜θ6 を手首の反転の 2 通りで出す（最大 8 つ）。
// 関節の制限は入れない。目標の姿勢は ZYX のオイラー角（R = Rz(yaw) Ry(pitch) Rx(roll)）

import { readNumbers, splitArgs } from '@/utility/mech-args.js';
import { wrapAngle } from '@/utility/arm2.js';

export type Vec3 = [number, number, number];
export type Mat3 = [Vec3, Vec3, Vec3];

export type Arm6Dims = { d1: number; a2: number; a3: number; d4: number; d6: number };
export type Arm6Input = Arm6Dims & { x: number; y: number; z: number; yaw: number; pitch: number; roll: number };
/** 関節の角 [rad] */
export type Arm6Pose = [number, number, number, number, number, number];

export const ARM6_RANGES = {
	d1: { def: 0.4, min: 0, max: 100 },
	a2: { def: 0.45, min: 0, max: 100, open: true },
	a3: { def: 0.05, min: 0, max: 100 },
	d4: { def: 0.45, min: 0, max: 100 },
	d6: { def: 0.1, min: 0, max: 100 },
	x: { def: 0.5, min: -500, max: 500 },
	y: { def: 0.2, min: -500, max: 500 },
	z: { def: 0.6, min: -500, max: 500 },
	yaw: { def: 0, min: -360, max: 360 },
	pitch: { def: 90, min: -90, max: 90 },
	roll: { def: 0, min: -360, max: 360 },
} as const;

/** 届く範囲の境界・特異姿勢とみなす幅（腕の長さに対する割合、角は sin の値） */
const EDGE_TOL = 1e-9;
/** 特異姿勢に近いと知らせる sin の値 */
export const NEAR_SINGULAR = 0.02;

/** 前の腕（肘から手首の中心まで）の長さ */
export function forearm(d: Arm6Dims): number {
	return Math.hypot(d.a3, d.d4);
}

/** `$[arm6 x=0.5 y=0.2 z=0.6 pitch=90]` の中身。読めなければ null */
export function parseArm6(src: string): Arm6Input | null {
	const args = splitArgs(src);
	if (args == null || args.dup.length > 0 || args.rest.length > 0) return null;
	const n = readNumbers(args.kv, ARM6_RANGES);
	if (n == null) return null;
	const L3 = forearm(n);
	if (!(L3 > 0)) return null;
	// 腕の長さの比が極端だと図にならない
	const lens = [n.a2, L3];
	if (Math.max(...lens) / Math.min(...lens) > 1000) return null;
	return n;
}

function rotZ(t: number): Mat3 {
	const c = Math.cos(t);
	const s = Math.sin(t);
	return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}

function rotY(t: number): Mat3 {
	const c = Math.cos(t);
	const s = Math.sin(t);
	return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
}

function rotX(t: number): Mat3 {
	const c = Math.cos(t);
	const s = Math.sin(t);
	return [[1, 0, 0], [0, c, -s], [0, s, c]];
}

export function matMul(a: Mat3, b: Mat3): Mat3 {
	const r = [[0, 0, 0], [0, 0, 0], [0, 0, 0]] as Mat3;
	for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
	return r;
}

function transpose(a: Mat3): Mat3 {
	return [[a[0][0], a[1][0], a[2][0]], [a[0][1], a[1][1], a[2][1]], [a[0][2], a[1][2], a[2][2]]];
}

function apply(a: Mat3, v: Vec3): Vec3 {
	return [
		a[0][0] * v[0] + a[0][1] * v[1] + a[0][2] * v[2],
		a[1][0] * v[0] + a[1][1] * v[1] + a[1][2] * v[2],
		a[2][0] * v[0] + a[2][1] * v[1] + a[2][2] * v[2],
	];
}

/** ZYX のオイラー角 [°] から回転行列 */
export function eulerZYX(yawDeg: number, pitchDeg: number, rollDeg: number): Mat3 {
	const k = Math.PI / 180;
	return matMul(matMul(rotZ(yawDeg * k), rotY(pitchDeg * k)), rotX(rollDeg * k));
}

/** DH の 1 つの段: 回転と平行移動（標準形: Rz(θ) Tz(d) Tx(a) Rx(α)） */
function dhStep(theta: number, d: number, a: number, alpha: number): { R: Mat3; p: Vec3 } {
	const R = matMul(rotZ(theta), rotX(alpha));
	return { R, p: [a * Math.cos(theta), a * Math.sin(theta), d] };
}

function dhTable(d: Arm6Dims, q: Arm6Pose): [number, number, number, number][] {
	const h = Math.PI / 2;
	return [
		[q[0], d.d1, 0, h],
		[q[1], 0, d.a2, 0],
		[q[2], 0, d.a3, h],
		[q[3], d.d4, 0, -h],
		[q[4], 0, 0, h],
		[q[5], d.d6, 0, 0],
	];
}

/** 順運動学: 各座標系の原点（根元・肩・肘・手首の中心 ×3・手先）と手先の姿勢 */
export function forwardArm6(d: Arm6Dims, q: Arm6Pose): { points: Vec3[]; R: Mat3; p: Vec3; frames: Mat3[] } {
	let R: Mat3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
	let p: Vec3 = [0, 0, 0];
	const points: Vec3[] = [[0, 0, 0]];
	const frames: Mat3[] = [R];
	for (const [t, dd, a, al] of dhTable(d, q)) {
		const s = dhStep(t, dd, a, al);
		const dp = apply(R, s.p);
		p = [p[0] + dp[0], p[1] + dp[1], p[2] + dp[2]];
		R = matMul(R, s.R);
		points.push(p);
		frames.push(R);
	}
	return { points, R, p, frames };
}

/** 肩・肘の 3 軸だけの回転 R03 */
function r03(d: Arm6Dims, q1: number, q2: number, q3: number): Mat3 {
	const t = dhTable(d, [q1, q2, q3, 0, 0, 0]).slice(0, 3);
	let R: Mat3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
	for (const [th, , , al] of t) R = matMul(R, matMul(rotZ(th), rotX(al)));
	return R;
}

/** 4・5 軸の回転 A4(θ4) A5(θ5)（θ6 を出すのに使う） */
function r35(q4: number, q5: number): Mat3 {
	const h = Math.PI / 2;
	return matMul(matMul(rotZ(q4), rotX(-h)), matMul(rotZ(q5), rotX(h)));
}

export type Arm6Branch = { shoulder: 0 | 1; elbow: 0 | 1; wrist: 0 | 1 };

export type Arm6Solution = {
	branch: Arm6Branch;
	pose: Arm6Pose;
};

export type Arm6Result =
	| {
		kind: 'ok';
		/** 8 つまで（肩・肘・手首の組。届く範囲の境界では重なる） */
		solutions: Arm6Solution[];
		/** 肩の特異（手首の中心が 1 軸の上）・肘の特異（伸びきり・畳みきり）・手首の特異（θ5 = 0） */
		shoulderSingular: boolean;
		elbowSingular: boolean;
	}
	| { kind: 'out'; tooFar: boolean };

/** 手首の中心の目標 */
export function wristCenter(d: Arm6Dims, p: Vec3, R: Mat3): Vec3 {
	return [p[0] - d.d6 * R[0][2], p[1] - d.d6 * R[1][2], p[2] - d.d6 * R[2][2]];
}

/** 逆運動学（Pieper）。届かないときは out */
export function inverseArm6(d: Arm6Dims, p: Vec3, R: Mat3): Arm6Result {
	const pc = wristCenter(d, p, R);
	const L3 = forearm(d);
	const phi = Math.atan2(-d.d4, d.a3);
	const reach = d.a2 + L3;
	const tol = EDGE_TOL * reach;
	const rho = Math.hypot(pc[0], pc[1]);
	const h = pc[2] - d.d1;
	const dist = Math.hypot(rho, h);
	if (dist > reach + tol) return { kind: 'out', tooFar: true };
	if (dist < Math.abs(d.a2 - L3) - tol) return { kind: 'out', tooFar: false };
	const shoulderSingular = rho <= tol;
	const c = Math.min(1, Math.max(-1, (dist * dist - d.a2 * d.a2 - L3 * L3) / (2 * d.a2 * L3)));
	const elbowSingular = Math.abs(dist - reach) <= tol || Math.abs(dist - Math.abs(d.a2 - L3)) <= tol;
	const gamma = Math.acos(c);
	const base = shoulderSingular ? 0 : Math.atan2(pc[1], pc[0]);
	const solutions: Arm6Solution[] = [];
	for (const shoulder of [0, 1] as const) {
		const q1 = wrapAngle(base + shoulder * Math.PI);
		const r = shoulder === 0 ? rho : -rho;
		for (const elbow of [0, 1] as const) {
			const g = elbow === 0 ? gamma : -gamma;
			const q3 = wrapAngle(g - phi);
			const q2 = wrapAngle(Math.atan2(h, r) - Math.atan2(L3 * Math.sin(g), d.a2 + L3 * Math.cos(g)));
			const M = matMul(transpose(r03(d, q1, q2, q3)), R);
			// 3 列目は (c4 s5, s4 s5, c5)
			const s5 = Math.hypot(M[0][2], M[1][2]);
			for (const wrist of [0, 1] as const) {
				let q4: number;
				let q5: number;
				if (s5 <= EDGE_TOL) {
					// 手首の特異: θ4 と θ6 の和（差）しか決まらないので θ4 を 0 に
					q4 = wrist === 0 ? 0 : Math.PI;
					q5 = M[2][2] >= 0 ? 0 : Math.PI;
					if (wrist === 1) q5 = -q5;
				} else {
					const sg = wrist === 0 ? 1 : -1;
					q4 = Math.atan2(sg * M[1][2], sg * M[0][2]);
					q5 = Math.atan2(sg * s5, M[2][2]);
				}
				const N = matMul(transpose(r35(q4, q5)), M);
				const q6 = Math.atan2(N[1][0], N[0][0]);
				solutions.push({ branch: { shoulder, elbow, wrist }, pose: [q1, q2, q3, wrapAngle(q4), wrapAngle(q5), wrapAngle(q6)] });
			}
		}
	}
	return { kind: 'ok', solutions, shoulderSingular, elbowSingular };
}

/** 特異姿勢の近さ（0 に近いほど特異）。肩: 手首の中心と 1 軸の距離 ÷ 腕の長さ、肘: sin(θ3 + φ)、手首: sin θ5 */
export function singularity(d: Arm6Dims, q: Arm6Pose): { shoulder: number; elbow: number; wrist: number } {
	const f = forwardArm6(d, q);
	const pc = f.points[4];
	const phi = Math.atan2(-d.d4, d.a3);
	return {
		shoulder: Math.hypot(pc[0], pc[1]) / (d.a2 + forearm(d)),
		elbow: Math.sin(q[2] + phi),
		wrist: Math.sin(q[4]),
	};
}

/**
 * 角 [°] を −180〜180 に畳む（yaw・roll のスライダーの範囲に合わせる）。
 * 範囲の中の値（±180 も）はそのまま。回転行列は 360° ごとに同じなので、目標の向きは変わらない
 */
export function foldDeg(deg: number): number {
	if (deg >= -180 && deg <= 180) return deg;
	return ((deg + 180) % 360 + 360) % 360 - 180;
}

/** 選んだ枝（肩・肘・手首の組）の解の番号。届かないときや、その枝の解が無いときは null */
export function solutionIndexOf(res: Arm6Result | null, branch: Arm6Branch): number | null {
	if (res == null || res.kind !== 'ok') return null;
	const i = res.solutions.findIndex(s => s.branch.shoulder === branch.shoulder && s.branch.elbow === branch.elbow && s.branch.wrist === branch.wrist);
	return i < 0 ? null : i;
}

/** 2 つの姿勢のあいだを関節の空間で補間する（近い回り方で）。手先は直線を通らない */
export function lerpPose6(from: Arm6Pose, to: Arm6Pose, k: number): Arm6Pose {
	return from.map((a, i) => a + wrapAngle(to[i] - a) * k) as Arm6Pose;
}

/** 回転行列の差の大きさ（フロベニウスのノルム） */
export function rotationError(a: Mat3, b: Mat3): number {
	let s = 0;
	for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += (a[i][j] - b[i][j]) ** 2;
	return Math.sqrt(s);
}
