/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// カム線図 $[cam]（Mech-Misskey で追加。mech.11）。
// 直動のローラーの従節（偏心 e）を、板カムで動かす。上がり・上の休み・下がり・下の休みの 4 つに分け、
// 上がりと下がりは同じ曲線（等速・単弦・サイクロイド・5 次多項式）。変位 s、速度 ds/dθ、加速度 d²s/dθ²、
// カムの形（ピッチ曲線からローラーの半径だけ内側）、圧力角と切り下げを出す

import { finiteNumber } from '@/utility/mech-expr.js';
import { readNumbers, splitArgs } from '@/utility/mech-args.js';

export const CAM_CURVES = ['uniform', 'harmonic', 'cycloid', 'poly5'] as const;
export type CamCurve = typeof CAM_CURVES[number];

export type CamInput = {
	curve: CamCurve;
	/** 揚程 [mm] */
	h: number;
	/** 上がり・上の休み・下がりの角 [°]。下の休みは 360 からの残り */
	rise: number;
	top: number;
	fall: number;
	/** 基礎円の半径 [mm]（カムの面の一番小さい円） */
	rb: number;
	/** ローラーの半径 [mm]（0 ならとがり先の従節） */
	rr: number;
	/** 偏心 [mm] */
	e: number;
	/** カムの回転数 [rpm]。入れたら速度・加速度を時間の単位でも出す */
	rpm: number | null;
};

export const CAM_RANGES = {
	h: { def: 20, min: 0, max: 1000, open: true },
	rise: { def: 120, min: 0, max: 360, open: true },
	top: { def: 60, min: 0, max: 360 },
	fall: { def: 120, min: 0, max: 360, open: true },
	rb: { def: 40, min: 0, max: 10000, open: true },
	rr: { def: 10, min: 0, max: 10000 },
	e: { def: 0, min: -10000, max: 10000 },
} as const;

/** 1 回転の点の数（線図と形） */
export const CAM_SAMPLES = 720;

/** `$[cam cycloid h=20 rise=120 top=60 fall=120 rb=40 rr=10 e=0 rpm=300]` の中身。読めなければ null */
export function parseCam(src: string): CamInput | null {
	const args = splitArgs(src);
	if (args == null || args.dup.length > 0) return null;
	if (args.rest.length > 1) return null;
	const curveWord = args.rest[0] ?? 'cycloid';
	if (!(CAM_CURVES as readonly string[]).includes(curveWord)) return null;
	const nums = readNumbers(args.kv, CAM_RANGES, ['rpm']);
	if (nums == null) return null;
	let rpm: number | null = null;
	if (args.kv.has('rpm')) {
		rpm = finiteNumber(args.kv.get('rpm'));
		if (rpm == null || rpm <= 0 || rpm > 100000) return null;
	}
	// 角の和は 360° まで（残りが下の休み）
	if (nums.rise + nums.top + nums.fall > 360 + 1e-9) return null;
	// 偏心はピッチ円（rb + rr）より内側
	if (Math.abs(nums.e) >= nums.rb + nums.rr) return null;
	return { curve: curveWord as CamCurve, ...nums, rpm };
}

/** 正規化した曲線（u = 0〜1）の変位・1 階・2 階の微分（揚程 1、区間の長さ 1） */
export function unitCurve(curve: CamCurve, u: number): { s: number; v: number; a: number } {
	switch (curve) {
		case 'uniform':
			// 両端で速度が跳ぶので、加速度は無限大（ここでは区間の中の 0 だけを返す）
			return { s: u, v: 1, a: 0 };
		case 'harmonic':
			return { s: (1 - Math.cos(Math.PI * u)) / 2, v: Math.PI / 2 * Math.sin(Math.PI * u), a: Math.PI ** 2 / 2 * Math.cos(Math.PI * u) };
		case 'cycloid':
			return { s: u - Math.sin(2 * Math.PI * u) / (2 * Math.PI), v: 1 - Math.cos(2 * Math.PI * u), a: 2 * Math.PI * Math.sin(2 * Math.PI * u) };
		case 'poly5':
			return { s: 10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5, v: 30 * u ** 2 - 60 * u ** 3 + 30 * u ** 4, a: 60 * u - 180 * u ** 2 + 120 * u ** 3 };
	}
}

/** カムの角 θ [rad]（0〜2π）での s [mm]・ds/dθ [mm/rad]・d²s/dθ² [mm/rad²] */
export function camMotion(c: CamInput, theta: number): { s: number; v: number; a: number } {
	const deg = ((theta * 180 / Math.PI) % 360 + 360) % 360;
	const rise = c.rise;
	const top = rise + c.top;
	const fall = top + c.fall;
	if (deg < rise) {
		const b = rise * Math.PI / 180;
		const f = unitCurve(c.curve, deg / rise);
		return { s: c.h * f.s, v: c.h * f.v / b, a: c.h * f.a / b ** 2 };
	}
	if (deg < top) return { s: c.h, v: 0, a: 0 };
	if (deg < fall) {
		const b = c.fall * Math.PI / 180;
		const f = unitCurve(c.curve, (deg - top) / c.fall);
		return { s: c.h * (1 - f.s), v: -c.h * f.v / b, a: -c.h * f.a / b ** 2 };
	}
	return { s: 0, v: 0, a: 0 };
}

export type CamPoint = {
	/** カムの角 [°] */
	deg: number;
	s: number;
	v: number;
	a: number;
	/** 圧力角 [°]（従節の動く向きと、接点の法線のなす角） */
	phi: number;
	/** ピッチ曲線（ローラーの中心の通り道）の曲率半径 [mm]。正なら凸 */
	rho: number;
	/** カムに固定した座標でのピッチ曲線とカムの面の点 [mm] */
	pitch: [number, number];
	surface: [number, number];
};

export type CamResult = {
	points: CamPoint[];
	/** カムの輪郭 [mm]（カムに固定した座標）。ローラーに削られて残らない所を除いた、交差しない形 */
	outline: [number, number][];
	/** 最大の圧力角の大きさ [°] と、その角 */
	phiMax: number;
	phiMaxAt: number;
	vMax: number;
	aMax: number;
	/** 凸の所のピッチ曲線の曲率半径の最小 [mm]（凸の所が無ければ null。等速の曲線の凸の角は 0） */
	rhoMin: number | null;
	/** 切り下げ（凸の所でピッチ曲線の曲率半径がローラーの半径以下） */
	undercut: boolean;
	/** 等速の曲線（両端で加速度が無限大） */
	infiniteAccel: boolean;
	/** カムの面の形 [mm] の外接の大きさ（描く範囲） */
	extent: number;
};

/** 角の丸みに置く点の間隔 [rad] */
const CORNER_STEP = Math.PI / 60;

type CamCorner = {
	/** 角のあるカムの角 [°] */
	deg: number;
	/** ピッチ曲線の角の点（カムに固定した座標） */
	pitch: [number, number];
	/** 角の点を中心にした、ローラーの丸みの点（手前の面から先の面まで） */
	arc: [number, number][];
	/** 凸の角（ローラーに必ず削られる） */
	convex: boolean;
};

/** ピッチ曲線の角（速度が跳ぶ所。等速の曲線の区間の両端） */
function camCorners(c: CamInput, d: number): CamCorner[] {
	const corners: CamCorner[] = [];
	if (c.curve !== 'uniform') return corners;
	const up = c.h / (c.rise * Math.PI / 180);
	const down = -c.h / (c.fall * Math.PI / 180);
	const top = c.rise + c.top;
	const end = top + c.fall;
	const full = end >= 360 - 1e-9;
	// [角、s、手前の速度、先の速度]。休みが無い所は、上がりと下がりが直につながる
	const jumps: [number, number, number, number][] = [
		[0, 0, full ? down : 0, up],
		...(c.top > 0 ? [[c.rise, c.h, up, 0], [top, c.h, 0, down]] as [number, number, number, number][] : [[c.rise, c.h, up, down]] as [number, number, number, number][]),
		...(full ? [] : [[end, 0, down, 0]] as [number, number, number, number][]),
	];
	for (const [deg, s, before, after] of jumps) {
		const t = deg * Math.PI / 180;
		const y = d + s;
		const pitch: [number, number] = [c.e * Math.cos(t) + y * Math.sin(t), -c.e * Math.sin(t) + y * Math.cos(t)];
		// カムの内側へ向く法線は、回した形で (v − e, −y)。カムの座標へは R(−θ) で回すので、向きの角は t だけ減る
		const from = Math.atan2(-y, before - c.e) - t;
		const to = Math.atan2(-y, after - c.e) - t;
		const n = Math.max(1, Math.ceil(Math.abs(to - from) / CORNER_STEP));
		const arc: [number, number][] = [];
		for (let i = 0; i <= n; i++) {
			const q = from + (to - from) * i / n;
			arc.push([pitch[0] + c.rr * Math.cos(q), pitch[1] + c.rr * Math.sin(q)]);
		}
		corners.push({ deg, pitch, arc, convex: after < before });
	}
	return corners;
}

/** 線分 a→b と c→d の交点（交わらなければ null） */
function segmentCross(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): [number, number] | null {
	const rx = b[0] - a[0];
	const ry = b[1] - a[1];
	const sx = d[0] - c[0];
	const sy = d[1] - c[1];
	const den = rx * sy - ry * sx;
	if (den === 0) return null;
	const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
	const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
	if (!(t >= 0 && t <= 1 && u >= 0 && u <= 1)) return null;
	return [a[0] + t * rx, a[1] + t * ry];
}

/**
 * カムの輪郭。ピッチ曲線からローラーの半径だけ内側の点のうち、ほかの角度のローラーの内側に入る点は、
 * 実際のカムでは削られて残らないので除く。除いた所の両側は、面どうしの交点でつなぐ
 */
function camOutline(points: CamPoint[], corners: CamCorner[], rr: number): [number, number][] {
	const face: [number, number][] = [];
	const centers = points.map(p => p.pitch);
	let k = 0;
	for (const p of points) {
		while (k < corners.length && corners[k].deg <= p.deg) face.push(...corners[k++].arc);
		face.push(p.surface);
	}
	while (k < corners.length) face.push(...corners[k++].arc);
	if (rr <= 0) return face;
	centers.push(...corners.map(q => q.pitch));

	const limit = (rr * (1 - 1e-6)) ** 2;
	const n = face.length;
	const kept: number[] = [];
	for (let i = 0; i < n; i++) {
		const [x, y] = face[i];
		if (centers.every(q => (q[0] - x) ** 2 + (q[1] - y) ** 2 >= limit)) kept.push(i);
	}
	if (kept.length === n || kept.length < 3) return face;

	const outline: [number, number][] = [];
	for (let j = 0; j < kept.length; j++) {
		const i = kept[j];
		const next = kept[(j + 1) % kept.length];
		outline.push(face[i]);
		if ((i + 1) % n === next) continue;
		const cross = segmentCross(face[i], face[(i + 1) % n], face[(next - 1 + n) % n], face[next]);
		if (cross != null) outline.push(cross);
	}
	return outline;
}

/**
 * 1 回転を CAM_SAMPLES 点で解く。カムは反時計回りに回り、従節は y の向きに動く（偏心 e は x の向き）。
 * カムに固定した座標でのピッチ曲線は P(θ) = R(−θ)·(e, d + s)、d = √((rb + rr)² − e²)。
 * 微分を回した形は P′ = (d + s, s′ − e) なので、圧力角は tan φ = (s′ − e) / (d + s)
 */
export function solveCam(c: CamInput): CamResult {
	const rp = c.rb + c.rr;
	const d = Math.sqrt(rp * rp - c.e * c.e);
	const points: CamPoint[] = [];
	let phiMax = 0;
	let phiMaxAt = 0;
	let vMax = 0;
	let aMax = 0;
	let rhoMin: number | null = null;
	let extent = 0;
	for (let i = 0; i < CAM_SAMPLES; i++) {
		const theta = 2 * Math.PI * i / CAM_SAMPLES;
		const m = camMotion(c, theta);
		const y = d + m.s;
		const phi = Math.atan2(m.v - c.e, y) * 180 / Math.PI;
		// P′ と P″ を R(θ) で回したもの（大きさと外積は回しても変わらない）
		const p1x = y;
		const p1y = m.v - c.e;
		const p2x = 2 * m.v - c.e;
		const p2y = m.a - y;
		const speed = Math.hypot(p1x, p1y);
		const cross = p1x * p2y - p1y * p2x;
		const rho = cross === 0 ? Infinity : -(speed ** 3) / cross;
		// カムの座標へ回す: R(−θ)
		const ct = Math.cos(theta);
		const st = Math.sin(theta);
		const pitch: [number, number] = [c.e * ct + y * st, -c.e * st + y * ct];
		// 接線（カムの座標）は R(−θ)·P′。進む向きは時計回りなので、右の法線がカムの内側
		const tx = p1x * ct + p1y * st;
		const ty = -p1x * st + p1y * ct;
		const nx = ty / speed;
		const ny = -tx / speed;
		const surface: [number, number] = [pitch[0] + c.rr * nx, pitch[1] + c.rr * ny];
		points.push({ deg: 360 * i / CAM_SAMPLES, s: m.s, v: m.v, a: m.a, phi, rho, pitch, surface });
		if (Math.abs(phi) > phiMax) { phiMax = Math.abs(phi); phiMaxAt = 360 * i / CAM_SAMPLES; }
		vMax = Math.max(vMax, Math.abs(m.v));
		aMax = Math.max(aMax, Math.abs(m.a));
		if (rho > 0 && Number.isFinite(rho)) rhoMin = rhoMin == null ? rho : Math.min(rhoMin, rho);
		extent = Math.max(extent, Math.hypot(...pitch) + c.rr);
	}
	const corners = camCorners(c, d);
	if (corners.some(q => q.convex)) rhoMin = 0;
	return {
		points,
		outline: camOutline(points, corners, c.rr),
		phiMax,
		phiMaxAt,
		vMax,
		aMax,
		rhoMin,
		undercut: c.rr > 0 && rhoMin != null && rhoMin <= c.rr,
		infiniteAccel: c.curve === 'uniform',
		extent,
	};
}

/** 回転数 [rpm] から角速度 [rad/s] */
export function rpmToOmega(rpm: number): number {
	return rpm * 2 * Math.PI / 60;
}
