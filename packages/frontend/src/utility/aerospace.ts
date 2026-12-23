/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.7 の航空宇宙の MFM の計算（Mech-Misskey で追加）。
// $[atm …] 標準大気、$[orbit …] 軌道とホーマン遷移、$[rocket …] ロケット方程式と多段化、
// $[nozzle …] ノズルの準 1 次元の流れと垂直衝撃波、$[aircraft …] 飛行機の性能、$[wing …] 翼の平面形（揚力線理論）

import { finiteNumber } from '@/utility/mech-expr.js';
import { readNumbers, splitArgs } from '@/utility/mech-args.js';

/** 標準の重力加速度 [m/s²] */
export const G0 = 9.80665;

// ---- $[atm] 国際標準大気（U.S. Standard Atmosphere 1976 の 86 km まで） ----

/** 空気の気体定数 R* ÷ M0 [J/(kg·K)]（R* = 8.31432、M0 = 28.9644 g/mol） */
export const AIR_R = 8314.32 / 28.9644;
/** ジオポテンシャル高度に直すときの地球の半径 [m] */
export const EARTH_R0 = 6356766;
/** 扱う上限の幾何高度 [m] */
export const ATM_MAX_ALTITUDE = 86000;
const GMR = G0 / AIR_R; // [K/m]

/** 層の下の端（ジオポテンシャル高度 [m]）・その高さの温度 [K]・温度減率 [K/m] */
const ATM_LAYERS: readonly { H: number; T: number; L: number }[] = [
	{ H: 0, T: 288.15, L: -0.0065 },
	{ H: 11000, T: 216.65, L: 0 },
	{ H: 20000, T: 216.65, L: 0.001 },
	{ H: 32000, T: 228.65, L: 0.0028 },
	{ H: 47000, T: 270.65, L: 0 },
	{ H: 51000, T: 270.65, L: -0.0028 },
	{ H: 71000, T: 214.65, L: -0.002 },
];

function layerPressure(layer: { H: number; T: number; L: number }, pb: number, H: number): { T: number; p: number } {
	const dh = H - layer.H;
	const T = layer.T + layer.L * dh;
	const p = layer.L === 0 ? pb * Math.exp(-GMR * dh / layer.T) : pb * (layer.T / T) ** (GMR / layer.L);
	return { T, p };
}

// 各層の下の端の気圧（海面の 101325 Pa から順に積む）
const ATM_BASE_P: number[] = (() => {
	const out = [101325];
	for (let i = 1; i < ATM_LAYERS.length; i++) {
		out.push(layerPressure(ATM_LAYERS[i - 1], out[i - 1], ATM_LAYERS[i].H).p);
	}
	return out;
})();

/** 幾何高度 [m] → ジオポテンシャル高度 [m] */
export function geopotential(z: number): number {
	return EARTH_R0 * z / (EARTH_R0 + z);
}

export type AtmState = {
	/** 幾何高度 [m] とジオポテンシャル高度 [m] */
	z: number;
	H: number;
	/** 温度 [K]（分子量の温度。80 km より上では運動の温度とわずかに違う） */
	T: number;
	/** 気圧 [Pa]・密度 [kg/m³]・音速 [m/s] */
	p: number;
	rho: number;
	a: number;
	/** 層の番号（0 = 対流圏） */
	layer: number;
};

/** ジオポテンシャル高度 [m] で引く（試験と図で使う） */
export function atmosphereAtGeopotential(H: number): AtmState | null {
	if (!(H >= 0) || H > geopotential(ATM_MAX_ALTITUDE) + 1e-6) return null;
	let i = ATM_LAYERS.length - 1;
	while (i > 0 && H < ATM_LAYERS[i].H) i--;
	const { T, p } = layerPressure(ATM_LAYERS[i], ATM_BASE_P[i], H);
	const z = EARTH_R0 * H / (EARTH_R0 - H);
	return { z, H, T, p, rho: p / (AIR_R * T), a: Math.sqrt(1.4 * AIR_R * T), layer: i };
}

/** 幾何高度 [m] で引く。範囲（0〜86 km）の外は null */
export function atmosphere(z: number): AtmState | null {
	if (!(z >= 0) || z > ATM_MAX_ALTITUDE) return null;
	const s = atmosphereAtGeopotential(geopotential(z));
	return s == null ? null : { ...s, z };
}

/** `10000`（m）、`10km`、`h=10000`。読めなければ null */
export function parseAtm(src: string): { z: number } | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0) return null;
	let raw: string | undefined;
	if (a.rest.length === 1 && a.kv.size === 0) raw = a.rest[0];
	else if (a.rest.length === 0 && a.kv.size === 1 && a.kv.has('h')) raw = a.kv.get('h');
	else if (a.rest.length === 0 && a.kv.size === 0) raw = '0';
	if (raw == null) return null;
	const km = /^(.+?)km$/i.exec(raw);
	const v = finiteNumber(km != null ? km[1] : raw.replace(/m$/i, ''));
	if (v == null) return null;
	const z = km != null ? v * 1000 : v;
	if (z < 0 || z > ATM_MAX_ALTITUDE) return null;
	return { z };
}

/** 温度の高さの分布（図。x = 温度 [K]、y = 幾何高度 [km]） */
export function atmProfile(steps = 86): [number, number][] {
	const out: [number, number][] = [];
	for (let i = 0; i <= steps; i++) {
		const s = atmosphere(ATM_MAX_ALTITUDE * i / steps);
		if (s != null) out.push([s.T, s.z / 1000]);
	}
	return out;
}

// ---- $[orbit] 円軌道・楕円軌道・ホーマン遷移 ----

export const BODIES = {
	/** 重力定数 μ [km³/s²]、半径 [km] */
	earth: { mu: 398600.4418, R: 6378.137 },
	moon: { mu: 4902.800, R: 1737.4 },
	mars: { mu: 42828.37, R: 3389.5 },
} as const;
export type BodyName = keyof typeof BODIES;

export type OrbitInput =
	| { kind: 'hohmann'; body: BodyName; r1: number; r2: number }
	| { kind: 'ellipse'; body: BodyName; rp: number; ra: number };

/** 軌道の半径の上限 [km]（月の軌道の 5 倍ほど） */
export const ORBIT_MAX_R = 2e6;

/**
 * `r1=6678 r2=42164`（中心からの半径 km）か `h1=300 h2=35786`（表面からの高さ km）でホーマン遷移、
 * `rp=7000 ra=20000`（`hp=` `ha=`）で 1 つの楕円軌道。`body=earth|moon|mars`（既定は earth）
 */
export function parseOrbit(src: string): OrbitInput | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0 || a.rest.length > 0) return null;
	const bodyRaw = a.kv.get('body') ?? 'earth';
	if (!Object.hasOwn(BODIES, bodyRaw)) return null;
	const body = bodyRaw as BodyName;
	const R = BODIES[body].R;
	const keys = [...a.kv.keys()].filter(k => k !== 'body');
	const pick = (rKey: string, hKey: string): number | null | undefined => {
		const r = a.kv.get(rKey);
		const h = a.kv.get(hKey);
		if (r != null && h != null) return null;
		if (r == null && h == null) return undefined;
		const v = finiteNumber(r ?? h);
		if (v == null) return null;
		const radius = r != null ? v : R + v;
		// 星の中に入る軌道と、遠すぎる軌道は描かない
		if (!(radius > R) || radius > ORBIT_MAX_R) return null;
		return radius;
	};
	const known = ['r1', 'r2', 'h1', 'h2', 'rp', 'ra', 'hp', 'ha'];
	if (keys.some(k => !known.includes(k))) return null;
	const r1 = pick('r1', 'h1');
	const r2 = pick('r2', 'h2');
	const rp = pick('rp', 'hp');
	const ra = pick('ra', 'ha');
	if (r1 === null || r2 === null || rp === null || ra === null) return null;
	if (r1 !== undefined || r2 !== undefined) {
		if (rp !== undefined || ra !== undefined) return null;
		return { kind: 'hohmann', body, r1: r1 ?? R + 300, r2: r2 ?? R + 35786 };
	}
	if (rp === undefined && ra === undefined) return { kind: 'hohmann', body, r1: R + 300, r2: R + 35786 };
	const p = rp ?? ra!;
	const q = ra ?? rp!;
	return { kind: 'ellipse', body, rp: Math.min(p, q), ra: Math.max(p, q) };
}

export type Hohmann = {
	/** 円軌道の速さ [km/s] */
	v1: number;
	v2: number;
	/** 加速（Δv）[km/s]。外へ移るときは 2 回とも加速、内へ移るときは 2 回とも減速（値は大きさ） */
	dv1: number;
	dv2: number;
	/** 遷移にかかる時間 [s]（楕円の半周） */
	tof: number;
	/** 遷移の楕円の長半径 [km]・離心率 */
	a: number;
	e: number;
};

export function hohmann(mu: number, r1: number, r2: number): Hohmann {
	const a = (r1 + r2) / 2;
	const v1 = Math.sqrt(mu / r1);
	const v2 = Math.sqrt(mu / r2);
	const vp = Math.sqrt(mu * (2 / r1 - 1 / a));
	const va = Math.sqrt(mu * (2 / r2 - 1 / a));
	return { v1, v2, dv1: Math.abs(vp - v1), dv2: Math.abs(v2 - va), tof: Math.PI * Math.sqrt(a ** 3 / mu), a, e: Math.abs(r2 - r1) / (r1 + r2) };
}

export type Ellipse = { a: number; e: number; period: number; vp: number; va: number };

export function ellipse(mu: number, rp: number, ra: number): Ellipse {
	const a = (rp + ra) / 2;
	return {
		a,
		e: (ra - rp) / (ra + rp),
		period: 2 * Math.PI * Math.sqrt(a ** 3 / mu),
		vp: Math.sqrt(mu * (2 / rp - 1 / a)),
		va: Math.sqrt(mu * (2 / ra - 1 / a)),
	};
}

// ---- $[rocket] ツィオルコフスキーの式と多段化 ----

export const ROCKET_MAX_STAGES = 5;

export type RocketInput =
	| { kind: 'stages'; isp: number[]; mr: number[] }
	| { kind: 'split'; isp: number[]; eps: number[]; pay: number };

function readList(raw: string | undefined, min: number, max: number, open = false): number[] | null {
	if (raw == null) return null;
	const parts = raw.split(',');
	if (parts.length < 1 || parts.length > ROCKET_MAX_STAGES) return null;
	const out: number[] = [];
	for (const p of parts) {
		const v = finiteNumber(p);
		if (v == null || v > max || v < min || (open && v === min)) return null;
		out.push(v);
	}
	return out;
}

/**
 * 段ごとに `isp=300,350 mr=4,3`（比推力 s・質量比 m0/mf）、
 * または `isp=300,350 eps=0.1 pay=0.02`（構造係数・全体に対する搭載物の割合。各段の搭載物の比を等しく分ける）。
 * isp・eps は 1 つだけ書くと全段に同じ値を使う
 */
export function parseRocket(src: string): RocketInput | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0 || a.rest.length > 0) return null;
	for (const k of a.kv.keys()) if (!['isp', 'mr', 'eps', 'pay'].includes(k)) return null;
	const isp = readList(a.kv.get('isp') ?? '300', 1, 10000);
	if (isp == null) return null;
	const mrRaw = a.kv.get('mr');
	if (mrRaw != null) {
		if (a.kv.has('eps') || a.kv.has('pay')) return null;
		const mr = readList(mrRaw, 1, 100, true);
		if (mr == null) return null;
		const n = Math.max(isp.length, mr.length);
		if ((isp.length !== 1 && isp.length !== n) || (mr.length !== n)) return null;
		return { kind: 'stages', isp: n > isp.length ? Array(n).fill(isp[0]) : isp, mr };
	}
	const eps = readList(a.kv.get('eps') ?? '0.1', 0, 0.9, true);
	const payRaw = finiteNumber(a.kv.get('pay') ?? '0.02');
	if (eps == null || payRaw == null || !(payRaw > 0) || payRaw >= 1) return null;
	const n = Math.max(isp.length, eps.length);
	if ((isp.length !== 1 && isp.length !== n) || (eps.length !== 1 && eps.length !== n)) return null;
	return { kind: 'split', isp: Array.from({ length: n }, (_, i) => isp[isp.length === 1 ? 0 : i]), eps: Array.from({ length: n }, (_, i) => eps[eps.length === 1 ? 0 : i]), pay: payRaw };
}

/** 1 段の Δv [m/s] */
export function tsiolkovsky(isp: number, massRatio: number): number {
	return isp * G0 * Math.log(massRatio);
}

/**
 * 各段の搭載物の比（次の段から上の質量 ÷ その段の初めの質量）を等しく pay^(1/n) にしたときの質量比。
 * 構造係数 ε = 構造 / (構造 + 推進剤) なので、質量比 = 1 / (ε + (1 − ε)·π)
 */
export function splitMassRatios(eps: number[], pay: number): number[] {
	const pi = pay ** (1 / eps.length);
	return eps.map(e => 1 / (e + (1 - e) * pi));
}

export function rocketDeltaV(r: RocketInput): { stages: number[]; total: number; mr: number[] } {
	const mr = r.kind === 'stages' ? r.mr : splitMassRatios(r.eps, r.pay);
	const stages = mr.map((m, i) => tsiolkovsky(r.isp[i], m));
	return { stages, total: stages.reduce((s, v) => s + v, 0), mr };
}

/** 同じ比推力・構造係数の段を 1〜nMax 段に分けたときの Δv の合計 [m/s]（多段化の効き目の図） */
export function stagingCurve(isp: number, eps: number, pay: number, nMax = ROCKET_MAX_STAGES): [number, number][] {
	const out: [number, number][] = [];
	for (let n = 1; n <= nMax; n++) {
		const { total } = rocketDeltaV({ kind: 'split', isp: Array(n).fill(isp), eps: Array(n).fill(eps), pay });
		out.push([n, total]);
	}
	return out;
}

// ---- $[nozzle] ラバルノズルの準 1 次元の流れと垂直衝撃波 ----

/** 面積比 A/A* */
export function areaRatio(M: number, g: number): number {
	return (1 / M) * ((2 / (g + 1)) * (1 + (g - 1) / 2 * M * M)) ** ((g + 1) / (2 * (g - 1)));
}

/** 面積比 A/A*（1 以上）からマッハ数を二分法で（亜音速か超音速の解） */
export function machFromArea(ratio: number, g: number, supersonic: boolean): number {
	if (ratio <= 1) return 1;
	let lo = supersonic ? 1 : 1e-6;
	let hi = supersonic ? 1 : 1;
	if (supersonic) {
		while (areaRatio(hi, g) < ratio && hi < 1e3) hi *= 2;
	}
	for (let i = 0; i < 100; i++) {
		const mid = (lo + hi) / 2;
		const f = areaRatio(mid, g) - ratio;
		// 亜音速の枝では M が大きいほど A/A* は小さく、超音速の枝では大きい
		if ((f > 0) === supersonic) hi = mid; else lo = mid;
	}
	return (lo + hi) / 2;
}

export const pressureRatio = (M: number, g: number): number => (1 + (g - 1) / 2 * M * M) ** (-g / (g - 1));
export const temperatureRatio = (M: number, g: number): number => 1 / (1 + (g - 1) / 2 * M * M);

/** 垂直衝撃波の前の M1（>1）から、後ろの M2・静圧の比 p2/p1・全圧の比 p02/p01 */
export function normalShock(M1: number, g: number): { M2: number; p2p1: number; p02p01: number } {
	const M2 = Math.sqrt((1 + (g - 1) / 2 * M1 * M1) / (g * M1 * M1 - (g - 1) / 2));
	const p2p1 = 1 + 2 * g / (g + 1) * (M1 * M1 - 1);
	const p02p01 = (((g + 1) * M1 * M1) / ((g - 1) * M1 * M1 + 2)) ** (g / (g - 1)) * ((g + 1) / (2 * g * M1 * M1 - (g - 1))) ** (1 / (g - 1));
	return { M2, p2p1, p02p01 };
}

export type NozzleInput = { area: number; gamma: number; shock: number; subsonic: boolean };

/** `area=4 gamma=1.4`、`shock=2`（その面積比の所に垂直衝撃波）、`sub`（のどで音速に届かず全部亜音速） */
export function parseNozzle(src: string): NozzleInput | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0 || a.rest.length > 1) return null;
	const subsonic = a.rest[0] === 'sub';
	if (a.rest.length === 1 && !subsonic) return null;
	const v = readNumbers(a.kv, {
		area: { def: 4, min: 1, max: 100, open: true },
		gamma: { def: 1.4, min: 1, max: 1.67, open: true },
		shock: { def: 0, min: 0, max: 100 },
	});
	if (v == null) return null;
	if (v.shock !== 0 && (subsonic || v.shock <= 1 || v.shock > v.area)) return null;
	return { area: v.area, gamma: v.gamma, shock: v.shock, subsonic };
}

/** 図のノズルの形（x は 0〜1、のどは x = 0.3、入口の面積比は 2.5） */
export const NOZZLE_THROAT_X = 0.3;
export function nozzleShape(x: number, area: number): number {
	if (x <= NOZZLE_THROAT_X) {
		const t = x / NOZZLE_THROAT_X;
		return 1 + 1.5 * (1 + Math.cos(Math.PI * t)) / 2;
	}
	return 1 + (area - 1) * (x - NOZZLE_THROAT_X) / (1 - NOZZLE_THROAT_X);
}

export type NozzleResult = {
	/** 出口のマッハ数・静圧 / 入口の全圧・静温 / 全温 */
	Me: number;
	pe: number;
	Te: number;
	shock: { M1: number; M2: number; p02p01: number; x: number } | null;
	/** x に沿った M・p/p0・T/T0 */
	M: [number, number][];
	p: [number, number][];
	T: [number, number][];
	/** 形（x, A/At） */
	shape: [number, number][];
};

export function solveNozzle(n: NozzleInput, steps = 120): NozzleResult {
	const g = n.gamma;
	// 亜音速だけの流れは、出口がちょうど音速の手前（のどの面積比で M = 0.6 ほど）になるよう、のどの M を決める
	const subThroatRatio = areaRatio(0.6, g);
	const shockX = n.shock > 1 ? NOZZLE_THROAT_X + (n.shock - 1) / (n.area - 1) * (1 - NOZZLE_THROAT_X) : null;
	let shockInfo: NozzleResult['shock'] = null;
	let p0Ratio = 1;
	let aStarRatio = 1;
	if (shockX != null) {
		const M1 = machFromArea(n.shock, g, true);
		const s = normalShock(M1, g);
		shockInfo = { M1, M2: s.M2, p02p01: s.p02p01, x: shockX };
		p0Ratio = s.p02p01;
		// 衝撃波の後ろでは全圧が下がるぶん、のどに当たる面積 A* が広がる
		aStarRatio = 1 / s.p02p01;
	}
	const M: [number, number][] = [];
	const p: [number, number][] = [];
	const T: [number, number][] = [];
	const shape: [number, number][] = [];
	for (let i = 0; i <= steps; i++) {
		const x = i / steps;
		const A = nozzleShape(x, n.area);
		let m: number;
		let p0 = 1;
		if (n.subsonic) {
			m = machFromArea(A * subThroatRatio, g, false);
		} else if (x <= NOZZLE_THROAT_X) {
			m = machFromArea(A, g, false);
		} else if (shockX != null && x > shockX) {
			m = machFromArea(A / aStarRatio, g, false);
			p0 = p0Ratio;
		} else {
			m = machFromArea(A, g, true);
		}
		M.push([x, m]);
		p.push([x, p0 * pressureRatio(m, g)]);
		T.push([x, temperatureRatio(m, g)]);
		shape.push([x, A]);
	}
	const last = M[M.length - 1][1];
	return { Me: last, pe: p[p.length - 1][1], Te: T[T.length - 1][1], shock: shockInfo, M, p, T, shape };
}

// ---- $[aircraft] 飛行機の性能（放物線の揚抗曲線） ----

export type AircraftInput = { W: number; S: number; CD0: number; AR: number; e: number; rho: number; ct: number; fuel: number };

/** `W=50000 S=30 CD0=0.025 AR=8 e=0.8`（N・m²）、`rho=`（kg/m³）か `h=`（m、標準大気）、`ct=0.6`（1/h）`fuel=0.3`（燃料の重さの割合） */
export function parseAircraft(src: string): AircraftInput | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0 || a.rest.length > 0) return null;
	if (a.kv.has('rho') && a.kv.has('h')) return null;
	const v = readNumbers(a.kv, {
		// 下限は、桁の小さい値で速さや航続距離が何十桁にもならないように（重さ 1 g ほどの室内の模型までは描ける）
		W: { def: 50000, min: 0.01, max: 1e8 },
		S: { def: 30, min: 0.01, max: 2000 },
		CD0: { def: 0.025, min: 0.001, max: 1 },
		AR: { def: 8, min: 0.5, max: 40 },
		e: { def: 0.8, min: 0.3, max: 1 },
		rho: { def: 1.225, min: 0.01, max: 2 },
		h: { def: 0, min: 0, max: 20000 },
		ct: { def: 0.6, min: 0.05, max: 5 },
		fuel: { def: 0.3, min: 0, max: 0.8, open: true },
	});
	if (v == null) return null;
	let rho = v.rho;
	if (a.kv.has('h')) {
		const s = atmosphere(v.h);
		if (s == null) return null;
		rho = s.rho;
	}
	return { W: v.W, S: v.S, CD0: v.CD0, AR: v.AR, e: v.e, rho, ct: v.ct, fuel: v.fuel };
}

export type AircraftResult = {
	/** 誘導抗力の係数 k = 1/(π e AR) */
	k: number;
	LDmax: number;
	/** 抗力が最小の速さ [m/s] と、そのときの推力（= 抗力）[N] */
	Vmd: number;
	Tmin: number;
	/** 必要パワーが最小の速さ [m/s] */
	Vmp: number;
	/** ジェットの航続距離が最大の速さ [m/s]・そのときの L/D・ブレゲーの式の航続距離 [km] */
	Vcruise: number;
	LDcruise: number;
	range: number;
	/** 揚抗曲線（CD, CL）と必要推力の曲線（V, N）：全体・形の抗力・誘導抗力 */
	polar: [number, number][];
	thrust: { total: [number, number][]; parasite: [number, number][]; induced: [number, number][] };
};

export function solveAircraft(p: AircraftInput): AircraftResult {
	const k = 1 / (Math.PI * p.e * p.AR);
	const LDmax = 1 / (2 * Math.sqrt(k * p.CD0));
	const CLmd = Math.sqrt(p.CD0 / k);
	const Vmd = Math.sqrt(2 * p.W / (p.rho * p.S * CLmd));
	const Tmin = p.W / LDmax;
	const Vmp = Vmd / 3 ** 0.25;
	// ジェット（推力あたりの燃料消費率が一定）の航続距離は √CL / CD が最大のとき: CL = √(CD0 / 3k)
	const CLc = Math.sqrt(p.CD0 / (3 * k));
	const LDcruise = CLc / (p.CD0 + k * CLc * CLc);
	const Vcruise = Math.sqrt(2 * p.W / (p.rho * p.S * CLc));
	// ブレゲーの式（速さと揚力係数を一定に保つ巡航上昇の形）: R = (V / ct)·(L/D)·ln(W0 / W1)
	const range = Vcruise / (p.ct / 3600) * LDcruise * Math.log(1 / (1 - p.fuel)) / 1000;
	const polar: [number, number][] = [];
	for (let i = 0; i <= 40; i++) {
		const CL = -0.4 + 2.0 * i / 40;
		polar.push([p.CD0 + k * CL * CL, CL]);
	}
	const total: [number, number][] = [];
	const parasite: [number, number][] = [];
	const induced: [number, number][] = [];
	const v0 = Vmd * 0.45;
	const v1 = Vmd * 2.5;
	for (let i = 0; i <= 60; i++) {
		const V = v0 + (v1 - v0) * i / 60;
		const q = 0.5 * p.rho * V * V * p.S;
		const Dp = q * p.CD0;
		const Di = k * p.W * p.W / q;
		total.push([V, Dp + Di]);
		parasite.push([V, Dp]);
		induced.push([V, Di]);
	}
	return { k, LDmax, Vmd, Tmin, Vmp, Vcruise, LDcruise, range, polar, thrust: { total, parasite, induced } };
}

// ---- $[wing] 翼の平面形（プラントルの揚力線理論、フーリエ級数） ----

export type WingInput = { AR: number; taper: number; aoa: number; a0: number; alpha0: number; terms: number };

export const WING_MIN_TERMS = 4;
export const WING_MAX_TERMS = 24;

/** `AR=8 taper=0.5 aoa=5`（迎角 °）、`a0=6.28`（2 次元の揚力傾斜 /rad）`alpha0=-2`（零揚力角 °）`n=12`（項の数） */
export function parseWing(src: string): WingInput | null {
	const a = splitArgs(src);
	if (a == null || a.dup.length > 0 || a.rest.length > 0) return null;
	const v = readNumbers(a.kv, {
		AR: { def: 8, min: 1, max: 40 },
		taper: { def: 0.5, min: 0.05, max: 1 },
		aoa: { def: 5, min: -15, max: 15 },
		a0: { def: 2 * Math.PI, min: 1, max: 8 },
		alpha0: { def: 0, min: -10, max: 10 },
		n: { def: 12, min: WING_MIN_TERMS, max: WING_MAX_TERMS },
	});
	if (v == null || !Number.isInteger(v.n)) return null;
	return { AR: v.AR, taper: v.taper, aoa: v.aoa, a0: v.a0, alpha0: v.alpha0, terms: v.n };
}

/** 連立 1 次方程式（ガウスの消去法、部分ピボット）。解けなければ null */
function solveLinear(A: number[][], b: number[]): number[] | null {
	const n = b.length;
	const m = A.map((row, i) => [...row, b[i]]);
	for (let c = 0; c < n; c++) {
		let piv = c;
		for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
		if (Math.abs(m[piv][c]) < 1e-14) return null;
		[m[c], m[piv]] = [m[piv], m[c]];
		for (let r = c + 1; r < n; r++) {
			const f = m[r][c] / m[c][c];
			for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
		}
	}
	const x = Array(n).fill(0);
	for (let r = n - 1; r >= 0; r--) {
		let s = m[r][n];
		for (let k = r + 1; k < n; k++) s -= m[r][k] * x[k];
		x[r] = s / m[r][r];
	}
	return x;
}

export type WingResult = {
	CL: number;
	/** 翼の効率（スパン効率）e = 1/(1+δ) と、誘導抗力の係数 */
	e: number;
	CDi: number;
	/** 3 次元の揚力傾斜 [/rad] */
	a: number;
	/** 半分のスパンに沿った揚力の分布（y/(b/2), c·cl / (c̄·CL)）と、同じ CL の楕円の分布 */
	load: [number, number][];
	elliptic: [number, number][];
	/** 翼の平面形（y/(b/2), c/c̄）の半分 */
	chord: [number, number][];
};

export function solveWing(w: WingInput): WingResult | null {
	const N = w.terms;
	const alpha = (w.aoa - w.alpha0) * Math.PI / 180;
	// c_r / b = 2 / (AR (1 + λ))、c(θ) = c_r (1 − (1 − λ)|cos θ|)
	const crOverB = 2 / (w.AR * (1 + w.taper));
	const A: number[][] = [];
	const rhs: number[] = [];
	for (let i = 1; i <= N; i++) {
		const th = i * Math.PI / (2 * N);
		const c = crOverB * (1 - (1 - w.taper) * Math.abs(Math.cos(th)));
		const mu = c * w.a0 / 4;
		const row: number[] = [];
		for (let j = 0; j < N; j++) {
			const n = 2 * j + 1;
			row.push(Math.sin(n * th) * (mu * n + Math.sin(th)));
		}
		A.push(row);
		// 右辺は α − α₀ = 1 rad として解く（Aₙ は α − α₀ に比例するので、e・δ・揚力傾斜・分布の形はこの解から出す。
		// α = α₀ のときも e と揚力傾斜は出せる）
		rhs.push(mu * Math.sin(th));
	}
	const unit = solveLinear(A, rhs);
	if (unit == null || !unit.every(Number.isFinite) || !(Math.abs(unit[0]) > 1e-12)) return null;
	const A1 = unit[0];
	// 3 次元の揚力傾斜 a = π AR Â₁、CL = a (α − α₀)
	const a = Math.PI * w.AR * A1;
	const CL = a * alpha;
	let delta = 0;
	for (let j = 1; j < N; j++) {
		const n = 2 * j + 1;
		delta += n * (unit[j] / A1) ** 2;
	}
	const e = 1 / (1 + delta);
	const CDi = CL * CL / (Math.PI * e * w.AR);
	const load: [number, number][] = [];
	const elliptic: [number, number][] = [];
	const chord: [number, number][] = [];
	const cMean = 1 / w.AR; // c̄ / b
	const steps = 40;
	for (let i = 0; i <= steps; i++) {
		const th = Math.PI / 2 * (1 - i / steps);
		const y = Math.cos(th);
		let s = 0;
		for (let j = 0; j < N; j++) s += unit[j] * Math.sin((2 * j + 1) * th);
		// 循環 Γ = 2 b V Σ A_n sin nθ、c·cl = 2Γ/V なので c·cl / b = 4 Σ A_n sin nθ。
		// 分布の形は α − α₀ に依らないので、単位の解のまま c̄·(π AR Â₁) で割る
		const ccl = 4 * s;
		load.push([y, ccl / (cMean * a)]);
		elliptic.push([y, 4 / Math.PI * Math.sqrt(Math.max(0, 1 - y * y))]);
		chord.push([y, crOverB * (1 - (1 - w.taper) * y) / cMean]);
	}
	return { CL, e, CDi, a, load, elliptic, chord };
}
