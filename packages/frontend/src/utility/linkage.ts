/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 4 節リンク機構の位置の計算（Mech-Misskey で追加。MFM の $[linkage …]）
// 座標: 原動節の支点 O2 が (0, 0)、従動節の支点 O4 が (ground, 0)。y は上が正。
// 原動節の角度 θ は x 軸から反時計回り。

import type { LinkageParams } from '@@/js/mfm-extra.js';

export type Point = [number, number];

/**
 * 機構の種類（グラスホフの条件で分ける）
 * - crankRocker: 原動節が 1 回転し、従動節が揺れる
 * - rockerCrank: 原動節は揺れ、従動節が 1 回転する
 * - doubleCrank: 両方とも 1 回転する（最短の節が固定節）
 * - doubleRocker: グラスホフの両てこ（最短の節が中間節。中間節だけが 1 回転する）
 * - changePoint: 最短 + 最長 = 残りの和。途中で一直線に並ぶ（どちらに進むかが決まらない姿勢がある）
 * - tripleRocker: グラスホフでない。どの節も 1 回転しない
 * - unassemblable: どの角度でも組み立てられない（一直線に伸びきった 1 つの姿勢でしか組めず、動かないものも含む）
 */
export type LinkageKind = 'crankRocker' | 'rockerCrank' | 'doubleCrank' | 'doubleRocker' | 'changePoint' | 'tripleRocker' | 'unassemblable';

/** 原動節の動ける範囲。full なら 1 回転、そうでなければ [min, max] を往復する（ラジアン） */
export type CrankRange = { full: true } | { full: false; min: number; max: number };

export type LinkagePose = {
	o2: Point;
	o4: Point;
	a: Point;
	b: Point;
	/** 中間節の上の点（指定があるときだけ） */
	p: Point | null;
};

const EPS = 1e-9;

export function classifyLinkage(params: LinkageParams): LinkageKind {
	if (crankRange(params) == null) return 'unassemblable';
	const { ground, crank, coupler, rocker } = params;
	const lengths = [ground, crank, coupler, rocker];
	const s = Math.min(...lengths);
	const l = Math.max(...lengths);
	const pq = lengths.reduce((sum, x) => sum + x, 0) - s - l;
	const diff = s + l - pq;
	const tol = EPS * l;
	if (Math.abs(diff) <= tol) return 'changePoint';
	if (diff > 0) return 'tripleRocker';
	// グラスホフ: どの節が最短かで決まる（同じ長さが並ぶときは固定節 → 原動節 → 従動節 → 中間節の順に見る）
	if (ground === s) return 'doubleCrank';
	if (crank === s) return 'crankRocker';
	if (rocker === s) return 'rockerCrank';
	return 'doubleRocker';
}

/**
 * 原動節の角度の動ける範囲。組み立てられなければ null。
 * A と O4 の距離 r は |coupler − rocker| ≤ r ≤ coupler + rocker でなければならない。
 * r² = crank² + ground² − 2·crank·ground·cosθ なので、cosθ の範囲に直して解く。
 */
export function crankRange(params: LinkageParams): CrankRange | null {
	const { ground, crank, coupler, rocker } = params;
	const k = 2 * crank * ground;
	const base = crank ** 2 + ground ** 2;
	// cosθ の下限（r が最大のとき）と上限（r が最小のとき）
	const cosMin = (base - (coupler + rocker) ** 2) / k;
	const cosMax = (base - (coupler - rocker) ** 2) / k;
	if (cosMin > 1 + EPS || cosMax < -1 - EPS) return null;
	// 変化点の機構（平行四辺形など）では、ちょうど ±1 になるはずの値が丸めで少しずれる
	const reachesMinusOne = cosMin <= -1 + EPS;
	const reachesOne = cosMax >= 1 - EPS;
	if (reachesMinusOne && reachesOne) return { full: true };
	const lo = reachesOne ? 0 : Math.acos(Math.min(1, cosMax));
	const hi = reachesMinusOne ? Math.PI : Math.acos(Math.max(-1, cosMin));
	if (lo >= hi - EPS) {
		// 1 つの姿勢でしか組み立てられない（一直線に伸びきって動かない）。組み立て不能と同じに扱う
		return null;
	}
	if (reachesOne) {
		// θ = 0 を含む範囲 [−hi, hi]
		return { full: false, min: -hi, max: hi };
	}
	if (reachesMinusOne) {
		// θ = π を含む範囲 [lo, 2π − lo]
		return { full: false, min: lo, max: 2 * Math.PI - lo };
	}
	// 上半分と下半分の 2 つに分かれる。上半分 [lo, hi] を使う（組み立て直さないと、もう片方には移れない）
	return { full: false, min: lo, max: hi };
}

/**
 * 原動節の角度 θ と、組み立ての向き branch（+1 / −1）での姿勢。組み立てられなければ null。
 * B は「A を中心に半径 coupler」と「O4 を中心に半径 rocker」の 2 つの円の交点。
 */
export function solveLinkage(params: LinkageParams, theta: number, branch: 1 | -1): LinkagePose | null {
	const { ground, crank, coupler, rocker } = params;
	const o2: Point = [0, 0];
	const o4: Point = [ground, 0];
	const a: Point = [crank * Math.cos(theta), crank * Math.sin(theta)];
	const dx = o4[0] - a[0];
	const dy = o4[1] - a[1];
	const r = Math.hypot(dx, dy);
	let x: number;
	let h: number;
	let ex: number;
	let ey: number;
	if (r === 0) {
		// A が O4 にちょうど重なる（原動節と固定節が同じ長さのときの θ = 0。往復の範囲の真ん中で、動かす前の姿勢にもなる）。
		// 組み立てられるのは中間節と従動節が同じ長さのときだけで、B は O4 のまわりのどこでもよい。
		// θ を少し増やした側の極限で決める（O4 − A の向きが −dA/dθ の向き (sinθ, −cosθ) になる）
		if (Math.abs(coupler - rocker) > EPS * Math.max(coupler, rocker)) return null;
		x = 0;
		h = coupler;
		ex = Math.sin(theta);
		ey = -Math.cos(theta);
	} else {
		x = (r ** 2 + coupler ** 2 - rocker ** 2) / (2 * r);
		const h2 = coupler ** 2 - x ** 2;
		// 範囲の端では丸めの誤差で少し負になるので、少しだけなら 0 と見る
		if (h2 < -EPS * coupler ** 2 * 1e3) return null;
		h = Math.sqrt(Math.max(0, h2));
		ex = dx / r;
		ey = dy / r;
	}
	const b: Point = [a[0] + x * ex - branch * h * ey, a[1] + x * ey + branch * h * ex];

	let p: Point | null = null;
	if (params.point != null) {
		const ux = (b[0] - a[0]) / coupler;
		const uy = (b[1] - a[1]) / coupler;
		p = [a[0] + params.point.along * ux - params.point.offset * uy, a[1] + params.point.along * uy + params.point.offset * ux];
	}
	return { o2, o4, a, b, p };
}

/** すぐ隣の角を試す幅 [rad]（近い順。いちばん広くても 0.1° ほど） */
const NEARBY_STEPS = [1e-6, 1e-5, 1e-4, 1e-3, 2e-3];

/**
 * 角度 θ の姿勢。ちょうど θ では組み立てられなければ、すぐ隣の角の姿勢を返す。
 * 動ける範囲の端や、A と O4 が重なりかける変化点のそばでは、丸めの誤差で θ の 1 点だけ解けないことがある
 */
export function solveNearby(params: LinkageParams, theta: number, branch: 1 | -1): LinkagePose | null {
	const pose = solveLinkage(params, theta, branch);
	if (pose != null) return pose;
	for (const d of NEARBY_STEPS) {
		const near = solveLinkage(params, theta + d, branch) ?? solveLinkage(params, theta - d, branch);
		if (near != null) return near;
	}
	return null;
}

/**
 * 動かすときの状態。1 回転なら θ を増やし続け、往復なら端で向きを変え、組み立ての向きを入れ替える
 * （端では中間節と従動節が一直線に並び、B が 1 点になるので、向きを入れ替えても形は飛ばない）。
 */
export type LinkageMotion = {
	theta: number;
	direction: 1 | -1;
	branch: 1 | -1;
};

export function initialMotion(range: CrankRange): LinkageMotion {
	if (range.full) return { theta: Math.PI / 3, direction: 1, branch: 1 };
	return { theta: (range.min + range.max) / 2, direction: 1, branch: 1 };
}

/** θ を delta（ラジアン。正の値）だけ進める */
export function advanceMotion(range: CrankRange, motion: LinkageMotion, delta: number): LinkageMotion {
	if (range.full) {
		return { ...motion, theta: (motion.theta + delta) % (2 * Math.PI) };
	}
	let { theta, direction, branch } = motion;
	let remaining = delta;
	// 1 回の delta で端を 2 回以上またぐことは無いが、念のため回数を絞る
	for (let i = 0; i < 4 && remaining > 0; i++) {
		const end = direction === 1 ? range.max : range.min;
		const toEnd = Math.abs(end - theta);
		if (remaining < toEnd) {
			theta += direction * remaining;
			remaining = 0;
		} else {
			theta = end;
			remaining -= toEnd;
			direction = direction === 1 ? -1 : 1;
			branch = branch === 1 ? -1 : 1;
		}
	}
	return { theta, direction, branch };
}

/** 一巡りの姿勢を samples 個に分けて並べる（軌跡と、描く範囲の決定に使う） */
export function sampleCycle(params: LinkageParams, range: CrankRange, samples = 240): LinkagePose[] {
	const poses: LinkagePose[] = [];
	if (range.full) {
		for (let i = 0; i <= samples; i++) {
			const pose = solveLinkage(params, (2 * Math.PI * i) / samples, 1);
			if (pose != null) poses.push(pose);
		}
		return poses;
	}
	const half = Math.max(2, Math.floor(samples / 2));
	for (const [from, to, branch] of [[range.min, range.max, 1], [range.max, range.min, -1]] as const) {
		for (let i = 0; i <= half; i++) {
			const pose = solveLinkage(params, from + ((to - from) * i) / half, branch);
			if (pose != null) poses.push(pose);
		}
	}
	return poses;
}

/** 姿勢の列を囲む箱（[minX, minY, maxX, maxY]） */
export function boundsOf(poses: LinkagePose[]): [number, number, number, number] {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const pose of poses) {
		for (const pt of [pose.o2, pose.o4, pose.a, pose.b, pose.p]) {
			if (pt == null) continue;
			minX = Math.min(minX, pt[0]);
			minY = Math.min(minY, pt[1]);
			maxX = Math.max(maxX, pt[0]);
			maxY = Math.max(maxY, pt[1]);
		}
	}
	return [minX, minY, maxX, maxY];
}
