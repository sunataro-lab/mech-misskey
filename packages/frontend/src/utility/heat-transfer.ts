/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.6 の伝熱の MFM（Mech-Misskey で追加）。
// $[heat …] 1 次元の非定常の熱伝導（陰解法の差分）、$[fin …] フィン、$[hx …] 熱交換器（ε-NTU 法）

import { readNumbers, splitArgs } from '@/utility/mech-args.js';

/**
 * 材料の代表値の目安（室温付近。銘柄・温度で変わる）: 熱伝導率 k [W/(m·K)]、密度 rho [kg/m³]、比熱 c [J/(kg·K)]。
 * 正確な値が要るときは k= rho= c= で書く
 */
export const HEAT_MATERIALS: Record<string, { name: string; k: number; rho: number; c: number }> = {
	steel: { name: 'steel', k: 50, rho: 7850, c: 460 },
	sus: { name: 'SUS304', k: 16, rho: 7930, c: 500 },
	al: { name: 'Al', k: 200, rho: 2700, c: 900 },
	cu: { name: 'Cu', k: 390, rho: 8930, c: 385 },
	concrete: { name: 'concrete', k: 1.4, rho: 2300, c: 880 },
	glass: { name: 'glass', k: 1, rho: 2500, c: 840 },
};

// ---- $[heat] ----

export type HeatEnd = { kind: 'temp'; T: number } | { kind: 'ins' } | { kind: 'conv'; h: number; Tinf: number };

export type Heat1d = {
	/** 長さ [mm] */
	L: number;
	k: number;
	rho: number;
	c: number;
	/** 初めの温度 [°C] */
	T0: number;
	left: HeatEnd;
	right: HeatEnd;
	/** 区切りの数 */
	n: number;
	matName: string | null;
	/** mat= と一緒に書いて、材料の値から変えたもの */
	overrides: ('k' | 'rho' | 'c')[];
};

export const HEAT_MAX_CELLS = 200;

function readEnd(v: string | undefined, def: HeatEnd, h: number, Tinf: number): HeatEnd | null {
	if (v == null) return def;
	if (v === 'ins') return { kind: 'ins' };
	if (v === 'conv') return { kind: 'conv', h, Tinf };
	const m = /^[+-]?(?:\d+\.?\d*|\.\d+)$/.exec(v);
	if (m == null) return null;
	const T = Number(v);
	return Number.isFinite(T) && Math.abs(T) <= 5000 ? { kind: 'temp', T } : null;
}

/** `L=100 left=100 right=conv h=25 Tinf=20 mat=steel T0=20 n=50` */
export function parseHeat(src: string): Heat1d | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	const matKey = a.kv.get('mat');
	if (matKey != null && !Object.hasOwn(HEAT_MATERIALS, matKey)) return null;
	const mat = HEAT_MATERIALS[matKey ?? 'steel'];
	const v = readNumbers(a.kv, {
		L: { def: 100, min: 0, max: 1e5, open: true },
		k: { def: mat.k, min: 0, max: 1e4, open: true },
		rho: { def: mat.rho, min: 0, max: 1e5, open: true },
		c: { def: mat.c, min: 0, max: 1e5, open: true },
		T0: { def: 20, min: -273, max: 5000 },
		h: { def: 25, min: 0, max: 1e6, open: true },
		Tinf: { def: 20, min: -273, max: 5000 },
		n: { def: 50, min: 4, max: HEAT_MAX_CELLS },
	}, ['left', 'right', 'mat']);
	if (v == null || !Number.isInteger(v.n)) return null;
	const left = readEnd(a.kv.get('left'), { kind: 'temp', T: 100 }, v.h, v.Tinf);
	const right = readEnd(a.kv.get('right'), { kind: 'temp', T: v.T0 }, v.h, v.Tinf);
	if (left == null || right == null) return null;
	if (left.kind === 'temp' && left.T < -273) return null;
	if (right.kind === 'temp' && right.T < -273) return null;
	const given = (['k', 'rho', 'c'] as const).filter(x => a.kv.has(x));
	return {
		L: v.L, k: v.k, rho: v.rho, c: v.c, T0: v.T0, left, right, n: v.n,
		matName: matKey != null || given.length === 0 ? mat.name : null,
		overrides: matKey != null ? given : [],
	};
}

/** 温度伝導率 α [m²/s] と、温度が行き渡るまでの目安の時間 L²/α [s] */
export function diffusivity(p: Heat1d): { alpha: number; tau: number } {
	const alpha = p.k / (p.rho * p.c);
	const L = p.L / 1000;
	return { alpha, tau: L * L / alpha };
}

/** 三重対角の連立方程式（トーマス法）。a は下、b は対角、c は上 */
export function solveTridiagonal(a: number[], b: number[], c: number[], d: number[]): number[] {
	const n = b.length;
	const cp = new Array<number>(n);
	const dp = new Array<number>(n);
	cp[0] = c[0] / b[0];
	dp[0] = d[0] / b[0];
	for (let i = 1; i < n; i++) {
		const m = b[i] - a[i] * cp[i - 1];
		cp[i] = c[i] / m;
		dp[i] = (d[i] - a[i] * dp[i - 1]) / m;
	}
	const x = new Array<number>(n);
	x[n - 1] = dp[n - 1];
	for (let i = n - 2; i >= 0; i--) x[i] = dp[i] - cp[i] * x[i + 1];
	return x;
}

/**
 * 1 ステップ dt [s] 進める（後退オイラーの陰解法。ステップが大きくても発散しない）。
 * 節点は両端を含めて n + 1 個、dt が null なら定常の解
 */
export function stepHeat(p: Heat1d, T: number[], dt: number | null): number[] {
	const n = p.n;
	const dx = p.L / 1000 / n;
	const alpha = p.k / (p.rho * p.c);
	const r = dt == null ? 0 : alpha * dt / (dx * dx);
	const a = new Array<number>(n + 1).fill(0);
	const b = new Array<number>(n + 1).fill(0);
	const c = new Array<number>(n + 1).fill(0);
	const d = new Array<number>(n + 1).fill(0);
	// 内部: (1 + 2r)T_i − r(T_{i−1} + T_{i+1}) = T_i^old（定常なら 2T_i − T_{i−1} − T_{i+1} = 0）
	for (let i = 1; i < n; i++) {
		if (dt == null) { a[i] = -1; b[i] = 2; c[i] = -1; d[i] = 0; } else { a[i] = -r; b[i] = 1 + 2 * r; c[i] = -r; d[i] = T[i]; }
	}
	// 端: 半分の検査体積で熱の出入りをつり合わせる
	const end = (i: number, e: HeatEnd) => {
		if (e.kind === 'temp') {
			b[i] = 1; d[i] = e.T;
			if (i === 0) c[0] = 0; else a[n] = 0;
			return;
		}
		// 半分の体積: (dx/2)ρc dT/dt = k(T_nb − T_i)/dx − h(T_i − T∞)
		const bi = e.kind === 'conv' ? e.h * dx / p.k : 0;
		if (dt == null) {
			b[i] = 1 + bi; d[i] = bi * (e.kind === 'conv' ? e.Tinf : 0);
		} else {
			b[i] = 1 + 2 * r + 2 * r * bi; d[i] = T[i] + 2 * r * bi * (e.kind === 'conv' ? e.Tinf : 0);
		}
		const off = dt == null ? -1 : -2 * r;
		if (i === 0) c[0] = off; else a[n] = off;
	};
	end(0, p.left);
	end(n, p.right);
	return solveTridiagonal(a, b, c, d);
}

/** 両端とも断熱だと定常の解が決まらない（初めの温度のまま） */
export function steadyHeat(p: Heat1d): number[] | null {
	if (p.left.kind === 'ins' && p.right.kind === 'ins') return null;
	return stepHeat(p, new Array(p.n + 1).fill(p.T0), null);
}

// ---- $[fin] ----

export type Fin = {
	/** 長さ [mm] */
	L: number;
	/** ピンのフィンの直径 [mm]（板のフィンなら null） */
	d: number | null;
	/** 板のフィンの厚さ [mm]（幅 1 m あたりで計算する） */
	t: number | null;
	h: number;
	k: number;
	Tb: number;
	Tinf: number;
	tip: 'ins' | 'conv';
};

/** `L=50 d=5 h=25 k=200 Tb=100 Tinf=20 tip=ins`（板は d= の代わりに t=） */
export function parseFin(src: string): Fin | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	if (a.kv.has('d') && a.kv.has('t')) return null;
	const v = readNumbers(a.kv, {
		L: { def: 50, min: 0, max: 1e4, open: true },
		d: { def: 5, min: 0, max: 1e3, open: true },
		t: { def: 2, min: 0, max: 1e3, open: true },
		h: { def: 25, min: 0, max: 1e6, open: true },
		k: { def: 200, min: 0, max: 1e4, open: true },
		Tb: { def: 100, min: -273, max: 5000 },
		Tinf: { def: 20, min: -273, max: 5000 },
	}, ['tip']);
	if (v == null) return null;
	const tip = a.kv.get('tip') ?? 'ins';
	if (tip !== 'ins' && tip !== 'conv') return null;
	const plate = a.kv.has('t');
	return { L: v.L, d: plate ? null : v.d, t: plate ? v.t : null, h: v.h, k: v.k, Tb: v.Tb, Tinf: v.Tinf, tip };
}

/** 1 次元のフィンの式を使ってよいビオ数の目安 */
export const FIN_BI_MAX = 0.1;

/** これより mL が大きいと、cosh・sinh を使わずに指数の形で計算する（cosh(mL) と h/(mk) の積があふれないところ） */
const FIN_ML_EXP = 300;

export type FinResult = {
	/** フィンの定数 m [1/m] */
	m: number;
	mL: number;
	/** 放熱量 [W]（板は幅 1 m あたり） */
	q: number;
	/** フィンの効率 */
	eta: number;
	/** フィンの有効度（フィンが無いときの根元の面からの放熱との比） */
	eff: number;
	/** 厚さ方向のビオ数 h·δ/k（δ は板なら厚さの半分、ピンなら半径）。0.1 を超えると、断面の中の温度を一様とする 1 次元の仮定が崩れる */
	bi: number;
	/** 根元から x [mm] での温度 */
	temp: (xmm: number) => number;
};

export function solveFin(f: Fin, L: number = f.L): FinResult {
	const Lm = L / 1000;
	// 断面積 A と周長 P（板は幅 1 m）
	const A = f.d != null ? Math.PI * (f.d / 1000) ** 2 / 4 : (f.t as number) / 1000;
	const P = f.d != null ? Math.PI * f.d / 1000 : 2;
	const m = Math.sqrt(f.h * P / (f.k * A));
	const thb = f.Tb - f.Tinf;
	const mL = m * Lm;
	const M = Math.sqrt(f.h * P * f.k * A) * thb;
	const hmk = f.tip === 'conv' ? f.h / (m * f.k) : 0;
	// q = M·num/den（num/den は tanh(mL) を先端の条件で補ったもの）
	let num: number;
	let den: number;
	let shape: (x: number) => number;
	if (mL <= FIN_ML_EXP) {
		const ch = Math.cosh(mL);
		const sh = Math.sinh(mL);
		num = sh + hmk * ch;
		den = ch + hmk * sh;
		shape = x => (Math.cosh(m * (Lm - x)) + hmk * Math.sinh(m * (Lm - x))) / den;
	} else {
		// mL が大きいと cosh・sinh があふれて ∞/∞ になる。同じ式の分子と分母に 2e^(−mL) を掛けた形にする
		// （2e^(−u)(cosh u + c·sinh u) = (1 + c) + e^(−2u) (1 − c)、2e^(−u)(sinh u + c·cosh u) = (1 + c) − e^(−2u) (1 − c)）
		const e2 = Math.exp(-2 * mL);
		num = (1 + hmk) - e2 * (1 - hmk);
		den = (1 + hmk) + e2 * (1 - hmk);
		shape = x => (Math.exp(-m * x) * (1 + hmk) + Math.exp(-m * (2 * Lm - x)) * (1 - hmk)) / den;
	}
	const q = M * num / den;
	// 効率: 全体がフィンの根元の温度だったときの放熱との比（先端の面も含める）。
	// 効率と有効度は温度差によらない。Tb = Tinf（θb = 0）のときは 0/0 になるので、θb を約した形で出す
	const area = P * Lm + (f.tip === 'conv' ? A : 0);
	const qPerTheta = thb !== 0 ? null : Math.sqrt(f.h * P * f.k * A) * num / den;
	const eta = qPerTheta == null ? q / (f.h * area * thb) : qPerTheta / (f.h * area);
	const eff = qPerTheta == null ? q / (f.h * A * thb) : qPerTheta / (f.h * A);
	const temp = (xmm: number) => f.Tinf + thb * shape(xmm / 1000);
	const bi = f.h * (f.d ?? f.t as number) / 2 / 1000 / f.k;
	return { m, mL, q, eta, eff, bi, temp };
}

// ---- $[hx] ----

export type Hx = {
	Th: number;
	Tc: number;
	/** 熱容量流量 ṁc [W/K] */
	Ch: number;
	Cc: number;
	/** 熱通過率 × 伝熱面積 [W/K] */
	UA: number;
	flow: 'counter' | 'parallel';
};

/** `Th=150 Tc=20 Ch=2000 Cc=4000 UA=1500 flow=counter` */
export function parseHx(src: string): Hx | null {
	const a = splitArgs(src);
	if (a == null || a.rest.length > 0) return null;
	const v = readNumbers(a.kv, {
		Th: { def: 150, min: -273, max: 5000 },
		Tc: { def: 20, min: -273, max: 5000 },
		Ch: { def: 2000, min: 0, max: 1e9, open: true },
		Cc: { def: 4000, min: 0, max: 1e9, open: true },
		UA: { def: 1500, min: 0, max: 1e10, open: true },
	}, ['flow']);
	if (v == null || v.Th <= v.Tc) return null;
	const flow = a.kv.get('flow') ?? 'counter';
	if (flow !== 'counter' && flow !== 'parallel') return null;
	return { ...v, flow };
}

/** 有効度 ε（NTU と熱容量流量の比 Cr = Cmin/Cmax から） */
export function effectiveness(ntu: number, cr: number, flow: 'counter' | 'parallel'): number {
	if (flow === 'parallel') return (1 - Math.exp(-ntu * (1 + cr))) / (1 + cr);
	if (Math.abs(1 - cr) < 1e-9) return ntu / (1 + ntu);
	const e = Math.exp(-ntu * (1 - cr));
	return (1 - e) / (1 - cr * e);
}

export type HxResult = {
	ntu: number;
	cr: number;
	eps: number;
	/** 交換熱量 [W] */
	q: number;
	ThOut: number;
	TcOut: number;
	/** 高温側の入口からの位置 0〜1 での温度 [高温, 低温] */
	profile: [number, number, number][];
};

/** ∫_0^z d·exp(−k s) ds（k ≥ 0 で使い、指数があふれない） */
function integrateExp(d: number, k: number, z: number): number {
	return Math.abs(k) < 1e-12 ? d * z : d * (1 - Math.exp(-k * z)) / k;
}

export function solveHx(x: Hx, UA: number = x.UA): HxResult {
	const cmin = Math.min(x.Ch, x.Cc);
	const cmax = Math.max(x.Ch, x.Cc);
	const ntu = UA / cmin;
	const cr = cmin / cmax;
	const eps = effectiveness(ntu, cr, x.flow);
	const q = eps * cmin * (x.Th - x.Tc);
	const ThOut = x.Th - q / x.Ch;
	const TcOut = x.Tc + q / x.Cc;
	// 温度の分布: 高温側の入口 z = 0 から。並流は低温も z = 0 から入り、向流は z = 1 から入る（z = 0 で出口）。
	// 温度差 ΔT = Th − Tc は dΔT/dz = −UA(1/Ch ± 1/Cc)ΔT（並流は +、向流は −）で指数関数になる
	const profile: [number, number, number][] = [];
	const k = UA * (1 / x.Ch + (x.flow === 'parallel' ? 1 : -1) / x.Cc);
	const N = 40;
	if (k >= 0) {
		// ΔT は z とともに減るか一定。z = 0 の端から ∫ΔT dz を積み、高温側の温度 Th(z) = Th − (UA/Ch)∫ΔT
		const dt0 = x.flow === 'parallel' ? x.Th - x.Tc : x.Th - TcOut;
		for (let i = 0; i <= N; i++) {
			const z = i / N;
			const integ = integrateExp(dt0, k, z);
			const th = x.Th - UA / x.Ch * integ;
			const tc = x.flow === 'parallel' ? x.Tc + UA / x.Cc * integ : TcOut - UA / x.Cc * integ;
			profile.push([z, th, tc]);
		}
	} else {
		// 向流で低温側の熱容量流量が小さいと ΔT は z とともに増える。z = 0 から積むと exp(−kz) があふれて桁が落ちるので、
		// ΔT の大きい z = 1 の端（高温の出口・低温の入口、ΔT1 = ThOut − Tc）から z の小さい向きへ積む
		const dt1 = ThOut - x.Tc;
		for (let i = 0; i <= N; i++) {
			const z = i / N;
			// ∫_z^1 ΔT ds。ΔT(s) = ΔT1·exp(−k(s − 1))
			const integ = integrateExp(dt1, -k, 1 - z);
			profile.push([z, ThOut + UA / x.Ch * integ, x.Tc + UA / x.Cc * integ]);
		}
	}
	return { ntu, cr, eps, q, ThOut, TcOut, profile };
}
