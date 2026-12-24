/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 翼素運動量理論（風車の $[windturbine] とプロペラの $[prop] の共通の芯。Mech-Misskey で追加。2026.12.0-mech.8）
//
// 半径の区間ごとに、流れの角度 φ の 1 つだけを未知数にして解く。残差は区間の中で連続なので、
// 符号の変わる区間を括って二分法で解けば、反復が発散しない。
//   風車: A. Ning, "A Simple Solution Method for the Blade Element Momentum Equations with Guaranteed Convergence,"
//         Wind Energy, 17(9), 1327–1345, 2014
//   プロペラと静止推力: A. Ning, "Using Blade Element Momentum Methods with Gradient-Based Design Optimization,"
//         Struct. Multidiscip. Optim., 64, 991–1014, 2021
// 翼端と翼根の損失はプラントルの式、風車の誘導速度が大きい所は Buhl の式（どちらも上の論文に載っている形）。
//
// 長さは半径 R で割った値で扱う。流れは定常・一様で、レイノルズ数・圧縮性・翼の回転による失速の遅れは入れない。

import type { AirfoilSolution } from '@/utility/panel.js';
import { naca4Params } from '@/utility/naca4.js';
import { simpleAero, trySolveAirfoil } from '@/utility/panel.js';

//#region 翼型の表

/** 揚力係数と抗力係数の入れ物（計算のたびに作らないように使い回す） */
export type Coef = { cl: number; cd: number };

/** 迎角 [rad] での係数を out に書く */
export type Polar = (alpha: number, out: Coef) => void;

export type AirfoilTable = {
	polar: Polar;
	/** 揚力と抗力の比がいちばん大きい迎角 [rad] と、そのときの係数 */
	best: { alpha: number; cl: number; cd: number };
};

/** 表の点の数（−180° から 1° おき。360° で元に戻る） */
export const POLAR_POINTS = 360;
/** 取り置く翼型の数の上限 */
export const POLAR_CACHE_MAX = 12;

const cache = new Map<string, AirfoilTable | null>();

function buildTable(sol: AirfoilSolution): AirfoilTable | null {
	const cl = new Float64Array(POLAR_POINTS);
	const cd = new Float64Array(POLAR_POINTS);
	for (let i = 0; i < POLAR_POINTS; i++) {
		const s = simpleAero(sol, (i - POLAR_POINTS / 2) * Math.PI / 180);
		if (!Number.isFinite(s.cl) || !Number.isFinite(s.cd) || !(s.cd > 0)) return null;
		cl[i] = s.cl;
		cd[i] = s.cd;
	}
	const polar: Polar = (alpha, out) => {
		let x = (alpha * 180 / Math.PI + POLAR_POINTS / 2) % POLAR_POINTS;
		if (x < 0) x += POLAR_POINTS;
		const i = Math.min(POLAR_POINTS - 1, Math.floor(x));
		const j = (i + 1) % POLAR_POINTS;
		const t = x - i;
		out.cl = cl[i] + (cl[j] - cl[i]) * t;
		out.cd = cd[i] + (cd[j] - cd[i]) * t;
	};
	const best = { alpha: 0, cl: 0, cd: 1 };
	const c: Coef = { cl: 0, cd: 0 };
	for (let k = -100; k <= 200; k++) {
		const alpha = k * 0.1 * Math.PI / 180;
		polar(alpha, c);
		if (c.cl / c.cd > best.cl / best.cd) {
			best.alpha = alpha;
			best.cl = c.cl;
			best.cd = c.cd;
		}
	}
	return best.cl > 0 ? { polar, best } : null;
}

/** NACA 4 桁の翼型の表。同じ翼型は取り置きを返す。解けない形なら null */
export function airfoilTable(code: string): AirfoilTable | null {
	const hit = cache.get(code);
	if (hit !== undefined) {
		// 使った順に並べ直して、古いものから捨てる
		cache.delete(code);
		cache.set(code, hit);
		return hit;
	}
	const params = naca4Params(code);
	const sol = params == null ? null : trySolveAirfoil(params);
	const table = sol == null ? null : buildTable(sol);
	cache.set(code, table);
	if (cache.size > POLAR_CACHE_MAX) cache.delete(cache.keys().next().value as string);
	return table;
}

/** 取り置いている翼型の数（試験で見る） */
export function airfoilCacheSize(): number {
	return cache.size;
}

//#endregion

//#region 翼

/** 半径の区間の数 */
export const BLADE_SECTIONS = 20;

/** 翼の形。長さは半径で割った値。角度は回転面から測る [rad] */
export type Blade = {
	/** 枚数 */
	count: number;
	hub: number;
	/** 区間の幅 */
	dr: number;
	/** 区間の中点の半径・翼弦・ねじり角 */
	r: number[];
	chord: number[];
	twist: number[];
};

/** 半径の区間の中点ごとに、翼弦とねじり角を決めて翼を作る */
export function makeBlade(count: number, hub: number, shape: (r: number) => { chord: number; twist: number }, sections = BLADE_SECTIONS): Blade {
	const dr = (1 - hub) / sections;
	const r: number[] = [];
	const chord: number[] = [];
	const twist: number[] = [];
	for (let i = 0; i < sections; i++) {
		const x = hub + (i + 0.5) * dr;
		const s = shape(x);
		r.push(x);
		chord.push(s.chord);
		twist.push(s.twist);
	}
	return { count, hub, dr, r, chord, twist };
}

/** 回転面に投影した翼の幅が、隣の翼との間隔以上になる所があるか。pitch は翼全体のピッチ角 [rad]。1 枚なら隣が無いので false */
export function bladesOverlap(blade: Blade, pitch = 0): boolean {
	return blade.count > 1 && blade.r.some((r, i) => blade.count * blade.chord[i] * Math.abs(Math.cos(blade.twist[i] + pitch)) >= 2 * Math.PI * r);
}

/** 区間ごとの結果 */
export type SectionRow = {
	r: number;
	/** 流れの角度 [rad] */
	phi: number;
	/** 迎角 [rad] */
	alpha: number;
	/** 軸方向の誘導係数（風車は減速、プロペラは増速が正。プロペラの静止では定義できないので NaN） */
	a: number;
	cl: number;
};

export type RotorOptions = {
	/** 翼端と翼根の損失を入れるか（初めは入れる） */
	loss?: boolean;
};

const HALF_PI = Math.PI / 2;
const EPS = 1e-6;
/** 損失の係数の下限（翼端のすぐ近くで 0 で割らないため） */
const LOSS_MIN = 1e-6;

/** プラントルの損失の係数 */
function prandtl(count: number, r: number, hub: number, s: number): number {
	const as = Math.max(Math.abs(s), 1e-12);
	let f = Math.acos(Math.min(1, Math.exp(-count / 2 * (1 - r) / (r * as)))) / HALF_PI;
	if (hub > 0) f *= Math.acos(Math.min(1, Math.exp(-count / 2 * (r - hub) / (hub * as)))) / HALF_PI;
	return Math.max(f, LOSS_MIN);
}

/** f(lo) と f(hi) の符号が違う区間を二分する */
function bisect(f: (x: number) => number, lo: number, hi: number, flo: number): number {
	for (let i = 0; i < 50 && hi - lo > 1e-13; i++) {
		const m = (lo + hi) / 2;
		const fm = f(m);
		if (fm === 0) return m;
		if ((fm > 0) === (flo > 0)) lo = m;
		else hi = m;
	}
	return (lo + hi) / 2;
}

//#endregion

//#region 風車

export type TurbinePoint = {
	/** 出力係数・推力係数（受風面積 πR² と風速で割った値） */
	cp: number;
	ct: number;
	rows: SectionRow[];
};

/**
 * 周速比 tsr での風車の係数。解を括れない区間があれば null。
 * 法線の力 cn = cl cos φ + cd sin φ、接線の力 ct = cl sin φ − cd cos φ、
 * κ = σ cn / (4F sin²φ)、κ' = σ ct / (4F sin φ cos φ) として、残差は sin φ / (1 − a) − cos φ (1 − κ') / λr
 */
export function turbinePoint(blade: Blade, polar: Polar, tsr: number, pitch = 0, options: RotorOptions = {}): TurbinePoint | null {
	const loss = options.loss !== false;
	const c: Coef = { cl: 0, cd: 0 };
	const rows: SectionRow[] = [];
	let cp = 0;
	let ct = 0;
	for (let i = 0; i < blade.r.length; i++) {
		const r = blade.r[i];
		const theta = blade.twist[i] + pitch;
		const lr = tsr * r;
		const sigma = blade.count * blade.chord[i] / (2 * Math.PI * r);
		let cn = 0;
		let cth = 0;
		// 1/(1 − a) を κ から直接出す（a を出してから 1 − a を引くと、a が 1 に近い所で桁が落ちて解を括れなくなる）
		let inv = 1;
		const residual = (phi: number): number => {
			const s = Math.sin(phi);
			const co = Math.cos(phi);
			polar(phi - theta, c);
			cn = c.cl * co + c.cd * s;
			cth = c.cl * s - c.cd * co;
			const f = loss ? prandtl(blade.count, r, blade.hub, s) : 1;
			const k = sigma * cn / (4 * f * s * s);
			// Buhl の式の a = (γ1 − √γ2)/γ3 を整理すると 1/(1 − a) = √γ2 + 5/3 − F になり、γ3 = 0 の場合分けも要らない
			if (phi < 0) inv = 1 - k;
			else if (k <= 2 / 3) inv = 1 + k;
			else inv = Math.sqrt(Math.max(0, 2 * f * k - f * (4 / 3 - f))) + 5 / 3 - f;
			// cos φ (1 − κ') は cos φ を先にかけて、φ = 90° で 0 で割らないようにする
			return s * inv - (co - sigma * cth / (4 * f * s)) / lr;
		};
		// 括る順番は Ning のとおり。ふつうは 0〜90° に解があり、無ければ負の側（逆に風を送る範囲）、最後に 90〜180° を見る
		let lo = EPS;
		let hi = HALF_PI;
		let flo = residual(lo);
		const fMid = residual(hi);
		if (flo * fMid > 0) {
			lo = -Math.PI / 4;
			hi = -EPS;
			flo = residual(lo);
			if (!(flo < 0 && residual(hi) > 0)) {
				lo = HALF_PI;
				hi = Math.PI - EPS;
				flo = fMid;
				if (flo * residual(hi) > 0) return null;
			}
		}
		const phi = bisect(residual, lo, hi, flo);
		residual(phi);
		// 相対速度（風速で割った値）。W sin φ = 1 − a
		const w = 1 / (inv * Math.sin(phi));
		const q = 2 * sigma * r * w * w * blade.dr;
		cp += q * cth * lr;
		ct += q * cn;
		rows.push({ r, phi, alpha: phi - theta, a: 1 - 1 / inv, cl: c.cl });
	}
	return Number.isFinite(cp) && Number.isFinite(ct) ? { cp, ct, rows } : null;
}

/** ベッツの限界 */
export const BETZ = 16 / 27;

/**
 * 後流の回転を入れた理想の風車（翼の数が無限で抗力なし）の出力係数。
 * 局所の周速比 x と軸方向の誘導係数 a の関係 x² = (1 − a)(4a − 1)²/(1 − 3a) を u = 1 − 3a で書くと x² = (2 + u)(1 − 4u)²/(27u)。
 * Cp = (8/λ²)∫a'(1 − a)x³dx を u で積分した形（Glauert の理想の回転円板）
 */
export function idealTurbineCp(tsr: number): number {
	if (!(tsr > 0)) return 0;
	const target = tsr * tsr;
	// x² は u について単調に減る
	let lo = 0;
	let hi = 0.25;
	for (let i = 0; i < 60; i++) {
		const m = (lo + hi) / 2;
		if ((2 + m) * (1 - 4 * m) ** 2 / (27 * m) > target) lo = m;
		else hi = m;
	}
	const F = (u: number) => 64 / 5 * u ** 5 + 72 * u ** 4 + 124 * u ** 3 + 38 * u ** 2 - 63 * u - 12 * Math.log(u) - 4 / u;
	return 8 / (729 * target) * (F(0.25) - F((lo + hi) / 2));
}

/**
 * 周速比 tsr での理想の形（後流の回転を入れた最適。揚力係数 cl と迎角 alpha はどの半径でも同じ）。
 * φ = (2/3) atan(1/λr)、翼弦 = 8πr (1 − cos φ) / (B cl)
 */
export function optimalShape(count: number, tsr: number, cl: number, alpha: number): (r: number) => { chord: number; twist: number } {
	return (r) => {
		const phi = 2 / 3 * Math.atan(1 / (tsr * r));
		return { chord: 8 * Math.PI * r * (1 - Math.cos(phi)) / (count * cl), twist: phi - alpha };
	};
}

//#endregion

//#region プロペラ

export type PropPoint = {
	/** 推力係数 T/(ρn²D⁴)・パワー係数 P/(ρn³D⁵) */
	ct: number;
	cp: number;
	rows: SectionRow[];
};

/** 解を探す走査の刻みの数 */
const PROP_SCAN = 60;

/**
 * 前進率 J = V/(nD) でのプロペラの係数。解を括れない区間があれば null。
 * 法線の力 cn = cl cos φ − cd sin φ、接線の力 ct = cl sin φ + cd cos φ として、Ning の残差
 * sin φ (1 − κ) − (Vx/Vy) cos φ (1 + κ') に sin φ をかけた形を使う。J = 0 では κ = 1（静止の式）にそのまま移る
 */
export function propPoint(blade: Blade, polar: Polar, J: number, options: RotorOptions = {}): PropPoint | null {
	const loss = options.loss !== false;
	const c: Coef = { cl: 0, cd: 0 };
	const rows: SectionRow[] = [];
	let sumT = 0;
	let sumQ = 0;
	for (let i = 0; i < blade.r.length; i++) {
		const r = blade.r[i];
		const theta = blade.twist[i];
		const sigma = blade.count * blade.chord[i] / (2 * Math.PI * r);
		// 前進速度 ÷ 周速 = J/(π r)
		const mu = J / (Math.PI * r);
		let cn = 0;
		let ct = 0;
		let f = 1;
		const residual = (phi: number): number => {
			const s = Math.sin(phi);
			const co = Math.cos(phi);
			polar(theta - phi, c);
			cn = c.cl * co - c.cd * s;
			ct = c.cl * s + c.cd * co;
			// 根元の損失は入れない
			f = loss ? prandtl(blade.count, r, 0, s) : 1;
			return s * s - sigma * cn / (4 * f) - mu * (s * co + sigma * ct / (4 * f));
		};
		let prev = EPS;
		let fPrev = residual(prev);
		let phi: number | null = null;
		for (let k = 1; k <= PROP_SCAN; k++) {
			const x = EPS + (HALF_PI - 2 * EPS) * k / PROP_SCAN;
			const fx = residual(x);
			if (fPrev < 0 && fx >= 0) {
				phi = bisect(residual, prev, x, fPrev);
				break;
			}
			prev = x;
			fPrev = fx;
		}
		if (phi == null) return null;
		residual(phi);
		const s = Math.sin(phi);
		// 相対速度（翼端の周速で割った値）。回転方向の誘導は静止でもある。W cos φ (1 + κ') = Vy
		const w = r / (Math.cos(phi) + sigma * ct / (4 * f * s));
		const q = blade.count * blade.chord[i] * 0.5 * w * w * blade.dr;
		sumT += q * cn;
		sumQ += q * ct * r;
		rows.push({ r, phi, alpha: theta - phi, a: J > 0 ? w * s / (mu * r) - 1 : NaN, cl: c.cl });
	}
	// 翼端の周速 πnD と半径 D/2 で割った値から、n と D の係数に直す
	const ct = Math.PI ** 2 / 4 * sumT;
	const cp = Math.PI ** 3 / 4 * sumQ;
	return Number.isFinite(ct) && Number.isFinite(cp) ? { ct, cp, rows } : null;
}

/** 運動量理論の効率の上限 2/(1 + √(1 + 8 Ct/(πJ²)))（推力係数と前進率で決まる） */
export function propIdealEfficiency(ct: number, J: number): number {
	if (!(J > 0) || !(ct >= 0)) return 0;
	return 2 / (1 + Math.sqrt(1 + 8 * ct / (Math.PI * J * J)));
}

//#endregion

/** f を [lo, hi] で最大にする x（黄金分割。山が 1 つの範囲で使う） */
export function goldenMax(f: (x: number) => number, lo: number, hi: number, steps = 14): number {
	const g = (Math.sqrt(5) - 1) / 2;
	let a = lo;
	let b = hi;
	let x1 = b - g * (b - a);
	let x2 = a + g * (b - a);
	let f1 = f(x1);
	let f2 = f(x2);
	for (let i = 0; i < steps; i++) {
		if (f1 > f2) {
			b = x2;
			x2 = x1;
			f2 = f1;
			x1 = b - g * (b - a);
			f1 = f(x1);
		} else {
			a = x1;
			x1 = x2;
			f1 = f2;
			x2 = a + g * (b - a);
			f2 = f(x2);
		}
	}
	return f1 > f2 ? x1 : x2;
}
