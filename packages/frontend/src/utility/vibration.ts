/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.6 の機械力学・振動の MFM（Mech-Misskey で追加）。
// $[vib …] 1 自由度の振動、$[vib2 …] 2 自由度の固有モードと動吸振器、$[critspeed …] 回転軸の危険速度、$[balance …] 回転体のつり合い

import { symmetricEigen } from '@/utility/mech-linear.js';
import { readNumbers, readTuples, splitArgs } from '@/utility/mech-args.js';

export const GRAVITY = 9.80665;

// ---- $[vib] ----

export type Vib1 = {
	m: number;
	c: number;
	k: number;
	/** 加振力の振幅 [N] と角振動数 [rad/s] */
	F: number;
	w: number;
	/** 初めの変位 [m] */
	x0: number;
};

/** ωn [rad/s] の範囲と、加振の角振動数の上限（ωn の倍数）。1 つの図のステップの総数の上限 */
export const VIB_WN_MIN = 1e-3;
export const VIB_WN_MAX = 1e6;
export const VIB_MAX_RATIO = 100;
export const VIB_MAX_STEPS = 200_000;
/** 減衰比の上限（c= から出すものも）。ステップは固有周期で決めるので、これを超えると 4 次のルンゲ・クッタが安定しない */
export const VIB_ZETA_MAX = 10;

/** `m=1 c=0.4 k=100 F=1 w=8 x0=0`（c の代わりに減衰比 zeta=。どちらも書かなければ減衰比 0.02） */
export function parseVib(src: string): Vib1 | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	if (a.kv.has('c') && a.kv.has('zeta')) return null;
	const v = readNumbers(a.kv, {
		m: { def: 1, min: 0, max: 1e6, open: true },
		// c の既定はここでは使わない（下で減衰比 0.02 から出す）
		c: { def: 0, min: 0, max: 1e9 },
		zeta: { def: 0, min: 0, max: VIB_ZETA_MAX },
		k: { def: 100, min: 0, max: 1e12, open: true },
		F: { def: 1, min: -1e9, max: 1e9 },
		w: { def: 0, min: 0, max: 1e6 },
		x0: { def: 0, min: -1e3, max: 1e3 },
	});
	if (v == null) return null;
	const wn = Math.sqrt(v.k / v.m);
	// 時間の応答のステップは固有周期と加振の周期で決まるので、ωn と ω/ωn の範囲を絞って計算の量を抑える
	if (!(wn >= VIB_WN_MIN && wn <= VIB_WN_MAX)) return null;
	// どちらも書かなければ減衰比 0.02（m=1 k=100 なら c=0.4。k や m を変えても減衰比が飛ばないように）
	const c = a.kv.has('zeta') ? 2 * v.zeta * Math.sqrt(v.k * v.m) : a.kv.has('c') ? v.c : 2 * 0.02 * Math.sqrt(v.k * v.m);
	// zeta= は上で 10 までに絞ってある。c= から出す減衰比だけをここで確かめる（zeta=10 を c に直して戻すと丸めで 10 を超えることがあるため）
	if (a.kv.has('c') && !(c / (2 * Math.sqrt(v.k * v.m)) <= VIB_ZETA_MAX)) return null;
	const w = a.kv.has('w') ? v.w : 0.8 * wn;
	if (w > VIB_MAX_RATIO * wn) return null;
	if (v.F === 0 && v.x0 === 0) return null;
	return { m: v.m, c, k: v.k, F: v.F, w, x0: v.x0 };
}

export function vibProps(p: Vib1): { wn: number; zeta: number; wd: number; X: number; phase: number; r: number; logDec: number } {
	const wn = Math.sqrt(p.k / p.m);
	const zeta = p.c / (2 * Math.sqrt(p.k * p.m));
	const wd = zeta < 1 ? wn * Math.sqrt(1 - zeta * zeta) : 0;
	const r = p.w / wn;
	const X = Math.abs(p.F) / p.k / Math.hypot(1 - r * r, 2 * zeta * r);
	const phase = Math.atan2(2 * zeta * r, 1 - r * r);
	const logDec = zeta < 1 ? 2 * Math.PI * zeta / Math.sqrt(1 - zeta * zeta) : Infinity;
	return { wn, zeta, wd, X, phase, r, logDec };
}

/** 振幅の倍率 X/(F/k)（定常） */
export function magnification(r: number, zeta: number): number {
	return 1 / Math.hypot(1 - r * r, 2 * zeta * r);
}

/** 時間の応答（4 次のルンゲ・クッタ）。points 個の [t, x]。ステップの総数は VIB_MAX_STEPS まで（超えるときはステップを粗くする） */
export function vibResponse(p: Vib1, duration: number, points = 400): [number, number][] {
	const wn = Math.sqrt(p.k / p.m);
	const periodMin = 2 * Math.PI / Math.max(wn, p.w);
	const want = Math.ceil(duration / points / (periodMin / 60));
	const sub = Number.isFinite(want) ? Math.min(Math.max(1, want), Math.floor(VIB_MAX_STEPS / points)) : 1;
	const dt = duration / points / sub;
	const acc = (t: number, x: number, v: number) => (p.F * Math.sin(p.w * t) - p.c * v - p.k * x) / p.m;
	let x = p.x0;
	let v = 0;
	let t = 0;
	const out: [number, number][] = [[0, x]];
	for (let i = 0; i < points; i++) {
		for (let s = 0; s < sub; s++) {
			const k1x = v; const k1v = acc(t, x, v);
			const k2x = v + k1v * dt / 2; const k2v = acc(t + dt / 2, x + k1x * dt / 2, v + k1v * dt / 2);
			const k3x = v + k2v * dt / 2; const k3v = acc(t + dt / 2, x + k2x * dt / 2, v + k2v * dt / 2);
			const k4x = v + k3v * dt; const k4v = acc(t + dt, x + k3x * dt, v + k3v * dt);
			x += (k1x + 2 * k2x + 2 * k3x + k4x) * dt / 6;
			v += (k1v + 2 * k2v + 2 * k3v + k4v) * dt / 6;
			t += dt;
		}
		out.push([t, x]);
	}
	return out;
}

/** 見せる時間の長さ: 固有周期の 8 倍か、加振の周期の 8 倍の長いほう（長すぎるものは 60 周期で切る） */
export function vibDuration(p: Vib1): number {
	const wn = Math.sqrt(p.k / p.m);
	const tn = 2 * Math.PI / wn;
	const tf = p.F !== 0 && p.w > 0 ? 2 * Math.PI / p.w : 0;
	return Math.min(Math.max(8 * tn, 8 * tf), 60 * tn);
}

// ---- $[vib2] ----

export type Vib2 = { m1: number; k1: number; c1: number; m2: number; k2: number; c2: number };

/** `m1=1 k1=100 m2=0.1 k2=10 c2=0`（地面 − k1 − m1 − k2 − m2 のつながり。力は m1 にかける） */
export function parseVib2(src: string): Vib2 | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	return readNumbers(a.kv, {
		m1: { def: 1, min: 0, max: 1e6, open: true },
		k1: { def: 100, min: 0, max: 1e12, open: true },
		c1: { def: 0, min: 0, max: 1e9 },
		m2: { def: 0.1, min: 0, max: 1e6, open: true },
		k2: { def: 10, min: 0, max: 1e12, open: true },
		c2: { def: 0, min: 0, max: 1e9 },
	});
}

/** 固有角振動数（小さい順）と、モードの形（最大の振れを 1 にした [x1, x2]） */
export function vib2Modes(p: Vib2): { w: number; shape: [number, number] }[] {
	const s1 = 1 / Math.sqrt(p.m1);
	const s2 = 1 / Math.sqrt(p.m2);
	// M^−1/2 K M^−1/2
	const a = [
		[(p.k1 + p.k2) * s1 * s1, -p.k2 * s1 * s2],
		[-p.k2 * s1 * s2, p.k2 * s2 * s2],
	];
	const { values, vectors } = symmetricEigen(a);
	return values.map((lam, i) => {
		const x1 = vectors[i][0] * s1;
		const x2 = vectors[i][1] * s2;
		const mx = Math.max(Math.abs(x1), Math.abs(x2)) * (x1 !== 0 ? Math.sign(x1) : 1);
		return { w: Math.sqrt(Math.max(lam, 0)), shape: [x1 / mx, x2 / mx] as [number, number] };
	});
}

/** 力 F を m1 にかけたときの m1 の定常の振幅 |X1| × k1 / F */
export function vib2Response(p: Vib2, w: number): number {
	// [k11 − w²m1 + iwc11, k12 + iwc12; k21 + iwc21, k22 − w²m2 + iwc22] X = [F, 0]
	const ar = p.k1 + p.k2 - w * w * p.m1; const ai = w * (p.c1 + p.c2);
	const br = -p.k2; const bi = -w * p.c2;
	const dr = p.k2 - w * w * p.m2; const di = w * p.c2;
	// 行列式 det = a·d − b²
	const detR = ar * dr - ai * di - (br * br - bi * bi);
	const detI = ar * di + ai * dr - 2 * br * bi;
	// X1 = d·F / det
	const num = Math.hypot(dr, di);
	const den = Math.hypot(detR, detI);
	return den === 0 ? Infinity : p.k1 * num / den;
}

/** 動吸振器がないとき（m1・k1・c1 だけ）の |X1| × k1 / F */
export function vib1Response(p: Vib2, w: number): number {
	return p.k1 / Math.hypot(p.k1 - w * w * p.m1, w * p.c1);
}

/** デン・ハルトッグの最適な調整（質量比 μ = m2/m1）: 振動数の比 ω2/ω1 と減衰比 */
export function denHartog(p: Vib2): { mu: number; fOpt: number; zetaOpt: number; k2Opt: number; c2Opt: number } {
	const mu = p.m2 / p.m1;
	const fOpt = 1 / (1 + mu);
	// ζ2 は吸振器そのものの臨界減衰 2√(k2·m2) を基準にした減衰比。最適値 √(3μ/(8(1+μ)))（Brock の平均）。
	// 主系の ω1 を基準にすると c2/(2·m2·ω1) = √(3μ/(8(1+μ)³)) で、同じ c2 になる
	const zetaOpt = Math.sqrt(3 * mu / (8 * (1 + mu)));
	const w1 = Math.sqrt(p.k1 / p.m1);
	const w2 = fOpt * w1;
	return { mu, fOpt, zetaOpt, k2Opt: p.m2 * w2 * w2, c2Opt: 2 * zetaOpt * p.m2 * w2 };
}

// ---- $[critspeed] ----

export type CritShaft = {
	/** 軸の長さ [mm]（両端は単純支持）、直径 [mm] */
	L: number;
	d: number;
	/** ヤング率 [MPa]、密度 [kg/m³] */
	E: number;
	rho: number;
	/** 円板の位置 [mm] と質量 [kg] */
	disks: { x: number; m: number }[];
	/** 軸の自重も入れるか */
	self: boolean;
};

export const CRIT_MAX_DISKS = 8;
/** 軸の自重を分ける数 */
const SHAFT_SEGMENTS = 20;

/** `L=1000 d=30 disk=300,5;700,10 E=200000 rho=7850 self=1`（E の既定は鋼の 200 GPa） */
export function parseCritspeed(src: string): CritShaft | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	const v = readNumbers(a.kv, {
		L: { def: 1000, min: 0, max: 1e5, open: true },
		d: { def: 30, min: 0, max: 1e4, open: true },
		E: { def: 200000, min: 0, max: 1e7, open: true },
		rho: { def: 7850, min: 0, max: 1e5, open: true },
		self: { def: 1, min: 0, max: 1 },
	}, ['disk']);
	if (v == null || (v.self !== 0 && v.self !== 1)) return null;
	const raw = a.kv.get('disk');
	const disks: CritShaft['disks'] = [];
	if (raw != null) {
		const t = readTuples(raw, 2, CRIT_MAX_DISKS);
		if (t == null) return null;
		for (const [x, m] of t) {
			if (!(x > 0 && x < v.L && m > 0 && m <= 1e6)) return null;
			disks.push({ x, m });
		}
	}
	if (disks.length === 0 && v.self === 0) return null;
	return { L: v.L, d: v.d, E: v.E, rho: v.rho, disks, self: v.self === 1 };
}

/** 単純支持のはりの影響係数: 位置 a [m] の単位荷重による位置 x [m] のたわみ [m/N] */
function influence(x: number, a: number, L: number, EI: number): number {
	const [p, q] = x <= a ? [x, a] : [a, x];
	const b = L - q;
	return b * p * (L * L - b * b - p * p) / (6 * EI * L);
}

export type CritResult = {
	/** 危険速度 [rpm]: レイリー法・ダンケルレイの式・集中質量の固有値 */
	rayleigh: number;
	dunkerley: number;
	exact: number;
	/** 軸だけ（自重の連続体）の 1 次の危険速度 [rpm] */
	shaftOnly: number;
	/** 重力による静たわみの形 [x mm, y mm]（41 点）と最大 */
	deflection: [number, number][];
	maxDefl: number;
};

const toRpm = (w: number) => w * 60 / (2 * Math.PI);

export function solveCritspeed(s: CritShaft): CritResult {
	const L = s.L / 1000;
	const d = s.d / 1000;
	const EI = s.E * 1e6 * Math.PI * d ** 4 / 64;
	const mass = [...s.disks.map(k => ({ x: k.x / 1000, m: k.m }))];
	const mu = s.rho * Math.PI * d * d / 4;
	if (s.self) {
		for (let i = 0; i < SHAFT_SEGMENTS; i++) mass.push({ x: (i + 0.5) * L / SHAFT_SEGMENTS, m: mu * L / SHAFT_SEGMENTS });
	}
	const n = mass.length;
	const A = mass.map(p => mass.map(q => influence(p.x, q.x, L, EI)));
	const y = mass.map((_, i) => mass.reduce((acc, q, j) => acc + A[i][j] * q.m * GRAVITY, 0));
	let num = 0; let den = 0;
	for (let i = 0; i < n; i++) { num += mass[i].m * y[i]; den += mass[i].m * y[i] * y[i]; }
	const rayleigh = Math.sqrt(GRAVITY * num / den);
	const shaftOnly = (Math.PI / L) ** 2 * Math.sqrt(EI / mu);
	let inv = s.self ? 1 / shaftOnly ** 2 : 0;
	for (const k of s.disks) inv += k.m * influence(k.x / 1000, k.x / 1000, L, EI);
	const dunkerley = 1 / Math.sqrt(inv);
	// 集中質量の固有値: ω² = 1/λmax(M^½ A M^½)
	const sq = mass.map(p => Math.sqrt(p.m));
	const B = A.map((row, i) => row.map((v, j) => sq[i] * v * sq[j]));
	const lam = Math.max(...symmetricEigen(B).values);
	const exact = 1 / Math.sqrt(lam);
	const deflection: [number, number][] = [];
	let maxDefl = 0;
	for (let i = 0; i <= 40; i++) {
		const x = L * i / 40;
		const yy = mass.reduce((acc, q) => acc + influence(x, q.x, L, EI) * q.m * GRAVITY, 0) * 1000;
		deflection.push([x * 1000, yy]);
		maxDefl = Math.max(maxDefl, yy);
	}
	return { rayleigh: toRpm(rayleigh), dunkerley: toRpm(dunkerley), exact: toRpm(exact), shaftOnly: toRpm(shaftOnly), deflection, maxDefl };
}

// ---- $[balance] ----

export type Balance = {
	/** 修正面 A・B の軸の位置 [mm] */
	zA: number;
	zB: number;
	/** 不つり合いのおもり: 質量 [kg]、半径 [mm]、角度 [°]、軸の位置 [mm] */
	masses: { m: number; r: number; th: number; z: number }[];
	/** 修正おもりをつける半径 [mm] */
	rc: number;
	/** 回転数 [rpm]（0 なら遠心力を出さない） */
	n: number;
};

export const BALANCE_MAX_MASSES = 8;

/** `planes=0,300 mass=0.2,100,0,50;0.1,80,120,250 rc=100 n=3000` */
export function parseBalance(src: string): Balance | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	const v = readNumbers(a.kv, {
		rc: { def: 100, min: 0, max: 1e5, open: true },
		n: { def: 0, min: 0, max: 1e6 },
	}, ['planes', 'mass']);
	if (v == null) return null;
	const planes = readTuples(a.kv.get('planes') ?? '0,300', 2, 1);
	if (planes == null) return null;
	const [zA, zB] = planes[0];
	if (!(Math.abs(zA) <= 1e5 && Math.abs(zB) <= 1e5) || zA === zB) return null;
	const t = readTuples(a.kv.get('mass'), 4, BALANCE_MAX_MASSES);
	if (t == null) return null;
	const masses: Balance['masses'] = [];
	for (const [m, r, th, z] of t) {
		if (!(m > 0 && m <= 1e4 && r >= 0 && r <= 1e5 && Math.abs(th) <= 360 && Math.abs(z) <= 1e5)) return null;
		masses.push({ m, r, th, z });
	}
	return { zA, zB, masses, rc: v.rc, n: v.n };
}

export type BalanceResult = {
	/** 静不つり合い [kg·mm] と向き [°] */
	U: number;
	Uangle: number;
	/** 1 面で直すとき（静つり合い）の修正おもり [kg] と角度 [°] */
	single: { m: number; angle: number };
	/** 2 面で直すとき（動つり合い） */
	planeA: { m: number; angle: number };
	planeB: { m: number; angle: number };
	/** 偶不つり合い（面 A のまわりのモーメント） [kg·mm²] */
	couple: number;
	/** 回したときの遠心力 [N]（静不つり合いの分） */
	force: number;
};

const deg = (rad: number) => ((rad * 180 / Math.PI) % 360 + 360) % 360;

export function solveBalance(b: Balance): BalanceResult {
	let ux = 0; let uy = 0; let mx = 0; let my = 0;
	for (const p of b.masses) {
		const c = p.m * p.r * Math.cos(p.th * Math.PI / 180);
		const s = p.m * p.r * Math.sin(p.th * Math.PI / 180);
		ux += c; uy += s;
		mx += c * (p.z - b.zA); my += s * (p.z - b.zA);
	}
	// 修正: 面 B は A のまわりのモーメントを消し、面 A は残りの力を消す
	const bx = -mx / (b.zB - b.zA);
	const by = -my / (b.zB - b.zA);
	const ax = -ux - bx;
	const ay = -uy - by;
	const U = Math.hypot(ux, uy);
	const w = b.n * 2 * Math.PI / 60;
	return {
		U,
		Uangle: deg(Math.atan2(uy, ux)),
		single: { m: U / b.rc, angle: deg(Math.atan2(-uy, -ux)) },
		planeA: { m: Math.hypot(ax, ay) / b.rc, angle: deg(Math.atan2(ay, ax)) },
		planeB: { m: Math.hypot(bx, by) / b.rc, angle: deg(Math.atan2(by, bx)) },
		couple: Math.hypot(mx, my),
		// U [kg·mm] → kg·m で 1e-3
		force: U * 1e-3 * w * w,
	};
}
