/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// SPH の MFM の読み取りと、粒子の並べ方・解析解・進め方（Mech-Misskey で追加。mech.9）。
// $[orifice h=100 d=10 W=60]: 水槽の底の細いすき間（2 次元）からの流出。水位の下がり方と噴流の速さを、トリチェリの式と比べる
// $[poiseuille H=1 nu=1 dpdx=-10]: 2 枚の板のあいだの流れ（周期の向きに体積力で駆動）。速さの分布の育ち方を、級数の解と比べる
// $[hele ratio=10]: Hele-Shaw のセルの粘性フィンガリング（厚さ方向に平均した式。抵抗 −12νv/b² を足す）。定性の様子だけ
// 粒子の数・ステップの数・計算の量は、粒子を並べる前に数える（上限を超えたら読めない扱いにして原文を出す）

import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';
import { activeFluid, createSystem, densityOf, stableDt, stepSystem, TAIT_GAMMA } from '@/utility/sph-core.js';
import type { SphParams, SphSystem } from '@/utility/sph-core.js';

/** 粒子の数（流体 + 壁）の上限 */
export const SPH_MAX_PARTICLES = 2000;
/** 計算の量（粒子の数 × ステップの数）の上限。1 回の計算が 30 秒ほどに収まる大きさ */
export const SPH_MAX_WORK = 3e7;
/** 1 回の計算の時間の上限 [ms]（Worker でも画面の側でも） */
export const SPH_MAX_MS = 30_000;
/** 核関数の幅 h と粒子の間隔の比 */
const H_RATIO = 1.5;
/** 壁の粒子の層の数（台 2h = 3 間隔を覆う） */
const WALL_LAYERS = 3;

type Range = readonly [number, number];

/** 引数の範囲（両端を含む）。表の外は読めない扱い */
export const ORIFICE_RANGES = {
	/** 初めの水深 [mm] */
	h: [5, 5000],
	/** すき間の幅 [mm] */
	d: [0.5, 1000],
	/** 水槽の幅 [mm] */
	W: [1, 50000],
	/** 重力の加速度 [m/s²] */
	g: [0.1, 100],
	/** 解析の線に使う流量係数 */
	Cd: [0.1, 1],
	/** 動粘度 [mm²/s]（水は約 1） */
	nu: [0, 1e4],
} as const satisfies Record<string, Range>;

export const POISEUILLE_RANGES = {
	/** 板の間隔 [mm] */
	H: [0.01, 1000],
	/** 動粘度 [mm²/s] */
	nu: [0.01, 1e6],
	/** 圧力の勾配 [Pa/m]（負なら +x の向きに流れる。0 は不可） */
	dpdx: [-1e7, 1e7],
	/** 密度 [kg/m³] */
	rho: [1, 20000],
} as const satisfies Record<string, Range>;

export const HELE_RANGES = {
	/** 粘性の比 M = もとの液の粘性 ÷ 押し込む液の粘性（1 より大きいと押し込む液のほうがさらさら） */
	ratio: [0.05, 20],
} as const satisfies Record<string, Range>;

export type OrificeInput = { h: number; d: number; W: number; g: number; Cd: number; nu: number };
export type PoiseuilleInput = { H: number; nu: number; dpdx: number; rho: number };
export type HeleInput = { ratio: number };

function readArgs<K extends string>(src: string, ranges: Record<K, Range>, required: readonly K[], defaults: Partial<Record<K, number>>): Record<K, number> | null {
	const { kv, rest, dup } = splitKeyValues(src);
	if (rest.length > 0 || dup.length > 0) return null;
	const out = {} as Record<K, number>;
	for (const key of kv.keys()) {
		if (!(key in ranges)) return null;
	}
	for (const key of Object.keys(ranges) as K[]) {
		const raw = kv.get(key);
		let v: number | null;
		if (raw == null) {
			if (required.includes(key)) return null;
			v = defaults[key] ?? null;
			if (v == null) return null;
		} else {
			v = finiteNumber(raw);
			if (v == null) return null;
		}
		const [lo, hi] = ranges[key];
		if (v < lo || v > hi) return null;
		out[key] = v;
	}
	return out;
}

export function parseOrifice(src: string): OrificeInput | null {
	const a = readArgs<keyof typeof ORIFICE_RANGES>(src, ORIFICE_RANGES, ['h', 'd', 'W'], { g: 9.81, Cd: 0.61, nu: 1 });
	if (a == null) return null;
	// すき間は水槽の幅の半分まで（両側に壁の底が残る）
	if (a.W < 2 * a.d) return null;
	return a;
}

export function parsePoiseuille(src: string): PoiseuilleInput | null {
	const a = readArgs<keyof typeof POISEUILLE_RANGES>(src, POISEUILLE_RANGES, ['H', 'nu', 'dpdx'], { rho: 1000 });
	if (a == null) return null;
	if (a.dpdx === 0) return null;
	return a;
}

export function parseHele(src: string): HeleInput | null {
	return readArgs<keyof typeof HELE_RANGES>(src, HELE_RANGES, ['ratio'], {});
}

// ---- 解析解 ----

/**
 * 静止から体積力 F で動き出す平行平板のあいだの流れ（壁は y = 0 と y = L）。
 * u = F/(2ν)·y(L−y) − Σ_{n 奇数} 4FL²/(νπ³n³)·sin(nπy/L)·exp(−n²π²νt/L²)
 */
export function poiseuilleU(y: number, t: number, F: number, nu: number, L: number): number {
	let u = F / (2 * nu) * y * (L - y);
	if (t === Infinity) return u;
	for (let n = 1; n < 400; n += 2) {
		const decay = Math.exp(-n * n * Math.PI * Math.PI * nu * t / (L * L));
		const term = 4 * F * L * L / (nu * Math.PI ** 3 * n ** 3) * Math.sin(n * Math.PI * y / L) * decay;
		u -= term;
		if (Math.abs(term) < 1e-12 * Math.abs(F * L * L / nu) && n > 3) break;
	}
	return u;
}

/** 底の 2 次元のすき間からの流出の水位: √h = √h0 − Cd·d·√(2g)·t/(2W)。空になったら 0 */
export function orificeLevel(t: number, h0: number, d: number, W: number, Cd: number, g: number): number {
	const s = Math.sqrt(h0) - Cd * d * Math.sqrt(2 * g) * t / (2 * W);
	return s > 0 ? s * s : 0;
}

/** 水位が h1 まで下がる時間 */
export function orificeTime(h0: number, h1: number, d: number, W: number, Cd: number, g: number): number {
	return 2 * W * (Math.sqrt(h0) - Math.sqrt(h1)) / (Cd * d * Math.sqrt(2 * g));
}

/** 水位が h0 から h まで t で下がったときの流量係数（上の式を Cd について解いたもの） */
export function orificeCd(t: number, h0: number, h: number, d: number, W: number, g: number): number {
	if (!(t > 0) || !(h < h0)) return NaN;
	return 2 * W * (Math.sqrt(h0) - Math.sqrt(Math.max(0, h))) / (d * Math.sqrt(2 * g) * t);
}

/**
 * Hele-Shaw のセルで、表面張力のない境界のゆらぎ（波数 k）の育つ速さ σ = U·k·(M − 1)/(M + 1)（Saffman–Taylor 1958）。
 * 正なら育つ（指が伸びる）、負なら消える
 */
export function heleGrowthRate(U: number, k: number, M: number): number {
	return U * k * (M - 1) / (M + 1);
}

/** トリチェリの速さ √(2gh) */
export function torricelli(h: number, g: number): number {
	return Math.sqrt(2 * g * Math.max(0, h));
}

// ---- 数える（粒子を並べる前） ----

export type SphPlan = {
	dx: number;
	nFluid: number;
	nWall: number;
	dt: number;
	steps: number;
	/** 計算を止める時刻 [s] */
	tEnd: number;
	c0: number;
};

export type PlanResult = { ok: true; plan: SphPlan } | { ok: false; code: 'tooMany' | 'tooLong' };

function checkPlan(plan: SphPlan): PlanResult {
	const n = plan.nFluid + plan.nWall;
	if (n > SPH_MAX_PARTICLES) return { ok: false, code: 'tooMany' };
	if (!Number.isFinite(plan.steps) || n * plan.steps > SPH_MAX_WORK) return { ok: false, code: 'tooLong' };
	return { ok: true, plan };
}

/** ポアズイユ流れの層の数（板のあいだに並べる粒子の列） */
export const POISEUILLE_ROWS = 24;
/** 周期の向きの列の数 */
const POISEUILLE_COLS = 10;

/** 板の中央の最大の速さ [m/s]（定常） */
export function poiseuilleUmax(input: PoiseuilleInput): number {
	const F = -input.dpdx / input.rho;
	const L = input.H / 1000;
	return F * L * L / (8 * (input.nu / 1e6));
}

export function planPoiseuille(input: PoiseuilleInput): PlanResult {
	const L = input.H / 1000;
	const nu = input.nu / 1e6;
	const dx = L / POISEUILLE_ROWS;
	const h = H_RATIO * dx;
	const umax = Math.abs(poiseuilleUmax(input));
	const re = umax * L / nu;
	// 音速は最大の速さの 10 倍以上。遅い流れでは粘性と体積力の釣り合いからも決める（Morris ほか 1997 の目安 δ = 0.01）
	const c0 = umax * Math.max(10, 30 / Math.sqrt(re));
	const F = Math.abs(input.dpdx / input.rho);
	const dt = stableDt(h, c0, nu, F);
	// 速さの分布が定常の 98% ほどまで育つ時間（exp(−π²·0.4) ≈ 0.02）
	const tEnd = 0.4 * L * L / nu;
	const steps = Math.ceil(tEnd / dt);
	return checkPlan({ dx, nFluid: POISEUILLE_ROWS * POISEUILLE_COLS, nWall: 2 * WALL_LAYERS * POISEUILLE_COLS, dt, steps, tEnd, c0 });
}

type OrificeGrid = { dx: number; cols: number; rows: number; slot: number; wallRows: number };

function orificeGrid(input: OrificeInput, perSlot: number): OrificeGrid {
	const d = input.d / 1000;
	const dx = d / perSlot;
	// 中央を粒子のあいだに置くため、列の数は偶数
	let cols = Math.round(input.W / 1000 / dx);
	if (cols % 2 === 1) cols++;
	const rows = Math.max(2, Math.round(input.h / 1000 / dx));
	// 側壁は初めの水面より少し上まで
	const wallRows = rows + Math.ceil(rows * 0.2) + WALL_LAYERS;
	return { dx, cols, rows, slot: perSlot, wallRows };
}

function orificeWallCount(g: OrificeGrid): number {
	const side = 2 * WALL_LAYERS * g.wallRows;
	const bottom = WALL_LAYERS * (g.cols + 2 * WALL_LAYERS - g.slot);
	return side + bottom;
}

/** すき間の幅に並べる粒子の数（これより粗いと、流れの量が分解能で大きく変わる） */
export const ORIFICE_PER_SLOT = 4;

function chooseOrificeGrid(input: OrificeInput): OrificeGrid {
	return orificeGrid(input, ORIFICE_PER_SLOT);
}

export function planOrifice(input: OrificeInput): PlanResult {
	const g = chooseOrificeGrid(input);
	const h0 = g.rows * g.dx;
	const W = g.cols * g.dx;
	const d = g.slot * g.dx;
	const grav = input.g;
	const h = H_RATIO * g.dx;
	const nu = input.nu / 1e6;
	const c0 = 10 * torricelli(h0, grav);
	const dt = stableDt(h, c0, nu, grav);
	// 半分の水位までの時間に余裕を持たせる（書いた流量係数によらず、0.6 で数えた時間の 1.3 倍）。半分に着いたらそこで止める
	const tEnd = 1.3 * orificeTime(h0, h0 / 2, d, W, 0.6, grav);
	const steps = Math.ceil(tEnd / dt);
	return checkPlan({ dx: g.dx, nFluid: g.cols * g.rows, nWall: orificeWallCount(g), dt, steps, tEnd, c0 });
}

// 粘性フィンガリングは無次元（周期の長さ 1、初めの平均の速さ 1）。比だけが効くので、大きさの引数は持たない
/** 周期の向き（流れの向き）の列と、板のあいだの行 */
const HELE_COLS = 44;
const HELE_ROWS = 26;
/** 初めの境界の位置（周期の長さに対する割合） */
const HELE_FRONT = 0.3;
/** 押し込む液の先がここまで来たら止める（継ぎ目で液の種類を付け替えるので、そこに届く前に） */
export const HELE_TIP_STOP = 0.9;
/** さらさらの側の抵抗の係数 λ [1/(無次元の時間)]。速さが落ち着く時間 1/λ = 0.1 が、流れの時間（0.5）より短い大きさ */
const HELE_LAMBDA_LOW = 10;
/** 計算を止める無次元の時刻 */
const HELE_T_END = 0.5;

type HeleSetup = { dx: number; lamInj: number; lamDisp: number; G: number; c0: number; dt: number };

function heleSetup(input: HeleInput): HeleSetup {
	const dx = 1 / HELE_COLS;
	const m = Math.max(input.ratio, 1 / input.ratio);
	const lamHigh = HELE_LAMBDA_LOW * m;
	const lamInj = input.ratio >= 1 ? HELE_LAMBDA_LOW : lamHigh;
	const lamDisp = input.ratio >= 1 ? lamHigh : HELE_LAMBDA_LOW;
	// 直列に並んだ 2 つの液を平均の速さ 1 で流す体積力（Darcy の式 v = G/λ を長さで重み付け）
	const G = lamInj * HELE_FRONT + lamDisp * (1 - HELE_FRONT);
	// 音速: 抵抗による圧力の差で密度が 3% ほどしか変わらない大きさ（Δρ/ρ ≈ λUL/c0²）、かつ速さの上限の見込みの 10 倍
	const c0 = Math.max(6 * Math.sqrt(lamHigh), 10 * Math.min(G / HELE_LAMBDA_LOW, 5));
	const dt = stableDt(H_RATIO * dx, c0, 0, 0);
	return { dx, lamInj, lamDisp, G, c0, dt };
}

export function planHele(input: HeleInput): PlanResult {
	const s = heleSetup(input);
	const steps = Math.ceil(HELE_T_END / s.dt);
	return checkPlan({ dx: s.dx, nFluid: HELE_COLS * HELE_ROWS, nWall: 2 * WALL_LAYERS * HELE_COLS, dt: s.dt, steps, tEnd: HELE_T_END, c0: s.c0 });
}

// ---- 並べて進める ----

export type SphRequest = { kind: 'orifice'; input: OrificeInput } | { kind: 'poiseuille'; input: PoiseuilleInput } | { kind: 'hele'; input: HeleInput };

/** 描くための動かないもの（壁の粒子の位置、描く範囲） [m] */
export type SphInfo = {
	kind: SphRequest['kind'];
	walls: Float32Array;
	view: { x0: number; x1: number; y0: number; y1: number };
	dx: number;
	tEnd: number;
	/** 初めの水深 [m]（orifice。粒子に合わせて丸めたもの） */
	h0: number;
	/** すき間と水槽の幅 [m]（orifice。粒子に合わせて丸めたもの） */
	d: number;
	W: number;
	/** 列の中心の高さ [m]（poiseuille） */
	rowsY: number[];
};

/** 途中の様子。pos は残っている流体の粒子の (x, y) の並び、spd はその速さ */
export type SphSnapshot = {
	t: number;
	pos: Float32Array;
	spd: Float32Array;
	/** orifice: [水位 m, 噴流の速さ m/s]、poiseuille: 列ごとの x の速さの平均 [m/s]、hele: [押し込む液の先, もとの液の後ろ, 平均の速さ]（無次元） */
	data: number[];
	/** hele: 粒子ごとの液の種類（1 = 押し込む液、0 = もとの液）。pos と同じ並び */
	phase?: Uint8Array;
};

export type SphAdvance = 'running' | 'end' | 'diverged';

export type SphRun = {
	info: SphInfo;
	sys: SphSystem;
	/** budgetMs のあいだ進める（now は ms を返す時計） */
	advance: (budgetMs: number, now: () => number) => SphAdvance;
	snapshot: () => SphSnapshot;
};

function wallsArray(xs: number[], ys: number[]): Float32Array {
	const a = new Float32Array(xs.length * 2);
	for (let i = 0; i < xs.length; i++) {
		a[i * 2] = xs[i];
		a[i * 2 + 1] = ys[i];
	}
	return a;
}

function snapshotOf(sys: SphSystem, data: number[], phaseOf?: Uint8Array): SphSnapshot {
	const n = activeFluid(sys);
	const pos = new Float32Array(n * 2);
	const spd = new Float32Array(n);
	const phase = phaseOf != null ? new Uint8Array(n) : undefined;
	let k = 0;
	for (let i = 0; i < sys.nFluid; i++) {
		if (sys.active[i] === 0) continue;
		pos[k * 2] = sys.x[i];
		pos[k * 2 + 1] = sys.y[i];
		spd[k] = Math.hypot(sys.vx[i], sys.vy[i]);
		if (phase != null && phaseOf != null) phase[k] = phaseOf[i];
		k++;
	}
	return phase != null ? { t: sys.t, pos, spd, data, phase } : { t: sys.t, pos, spd, data };
}

function makeAdvance(sys: SphSystem, tEnd: number, finished: () => boolean): (budgetMs: number, now: () => number) => SphAdvance {
	return (budgetMs, now) => {
		const start = now();
		for (;;) {
			for (let k = 0; k < 4; k++) {
				if (sys.t >= tEnd || finished()) return 'end';
				if (stepSystem(sys) === 'diverged') return 'diverged';
			}
			if (now() - start >= budgetMs) return 'running';
		}
	};
}

export function createPoiseuille(input: PoiseuilleInput): SphRun | null {
	const r = planPoiseuille(input);
	if (!r.ok) return null;
	const { dx, dt, tEnd, c0 } = r.plan;
	const L = input.H / 1000;
	const lx = POISEUILLE_COLS * dx;
	const F = -input.dpdx / input.rho;
	const params: SphParams = {
		dx, h: H_RATIO * dx, rho0: input.rho, c0, nu: input.nu / 1e6, alpha: 0,
		gx: F, gy: 0,
		periodicX: [0, lx],
		bounds: { x0: -lx, x1: 2 * lx, y0: -L, y1: 2 * L },
		sinkY: null,
		dt,
	};
	const fx: number[] = []; const fy: number[] = [];
	for (let j = 0; j < POISEUILLE_ROWS; j++) {
		for (let i = 0; i < POISEUILLE_COLS; i++) {
			fx.push((i + 0.5) * dx);
			fy.push((j + 0.5) * dx);
		}
	}
	const wx: number[] = []; const wy: number[] = [];
	for (let k = 0; k < WALL_LAYERS; k++) {
		for (let i = 0; i < POISEUILLE_COLS; i++) {
			wx.push((i + 0.5) * dx); wy.push(-(k + 0.5) * dx);
			wx.push((i + 0.5) * dx); wy.push(L + (k + 0.5) * dx);
		}
	}
	const sys = createSystem(params, { x: fx, y: fy }, { x: wx, y: wy });
	const rowsY = Array.from({ length: POISEUILLE_ROWS }, (_, j) => (j + 0.5) * dx);
	const info: SphInfo = {
		kind: 'poiseuille',
		walls: wallsArray(wx, wy),
		view: { x0: 0, x1: lx, y0: -WALL_LAYERS * dx, y1: L + WALL_LAYERS * dx },
		dx, tEnd, h0: 0, d: 0, W: 0, rowsY,
	};
	const profile = () => {
		const sum = new Array<number>(POISEUILLE_ROWS).fill(0);
		const cnt = new Array<number>(POISEUILLE_ROWS).fill(0);
		for (let i = 0; i < sys.nFluid; i++) {
			const row = Math.min(POISEUILLE_ROWS - 1, Math.max(0, Math.floor(sys.y[i] / dx)));
			sum[row] += sys.vx[i];
			cnt[row]++;
		}
		return sum.map((s, k) => cnt[k] > 0 ? s / cnt[k] : NaN);
	};
	return {
		info,
		sys,
		advance: makeAdvance(sys, tEnd, () => false),
		snapshot: () => snapshotOf(sys, profile()),
	};
}

export function createOrifice(input: OrificeInput): SphRun | null {
	const r = planOrifice(input);
	if (!r.ok) return null;
	const { dx, dt, tEnd, c0 } = r.plan;
	const g = chooseOrificeGrid(input);
	const W = g.cols * dx;
	const h0 = g.rows * dx;
	const d = g.slot * dx;
	const grav = input.g;
	const B = 1000 * c0 * c0 / TAIT_GAMMA;
	const top = g.wallRows * dx;
	const sinkY = -4 * d - 2 * dx;
	const margin = 4 * H_RATIO * dx;
	const params: SphParams = {
		dx, h: H_RATIO * dx, rho0: 1000, c0, nu: input.nu / 1e6,
		// 自由表面の流れは物の粘性だけでは揺れが残るので、小さめの人工粘性を足す
		alpha: 0.02,
		gx: 0, gy: -grav,
		periodicX: null,
		bounds: { x0: -W / 2 - WALL_LAYERS * dx - margin, x1: W / 2 + WALL_LAYERS * dx + margin, y0: sinkY - margin, y1: top + margin },
		sinkY,
		dt,
	};
	const fx: number[] = []; const fy: number[] = []; const fr: number[] = [];
	for (let j = 0; j < g.rows; j++) {
		const y = (j + 0.5) * dx;
		// 静水圧の分布で始める（初めの揺れを小さく）
		const rho = densityOf(1000 * grav * (h0 - y), 1000, B);
		for (let i = 0; i < g.cols; i++) {
			fx.push(-W / 2 + (i + 0.5) * dx);
			fy.push(y);
			fr.push(rho);
		}
	}
	const wx: number[] = []; const wy: number[] = [];
	for (let k = 0; k < WALL_LAYERS; k++) {
		for (let j = 0; j < g.wallRows; j++) {
			const y = (j + 0.5) * dx;
			wx.push(-W / 2 - (k + 0.5) * dx); wy.push(y);
			wx.push(W / 2 + (k + 0.5) * dx); wy.push(y);
		}
		const half = g.cols / 2 + WALL_LAYERS;
		for (let i = -half; i < half; i++) {
			const x = (i + 0.5) * dx;
			// すき間の中には底を置かない
			if (Math.abs(x) < d / 2) continue;
			wx.push(x); wy.push(-(k + 0.5) * dx);
		}
	}
	const sys = createSystem(params, { x: fx, y: fy, rho: fr }, { x: wx, y: wy });
	const info: SphInfo = {
		kind: 'orifice',
		walls: wallsArray(wx, wy),
		view: { x0: -W / 2 - WALL_LAYERS * dx, x1: W / 2 + WALL_LAYERS * dx, y0: sinkY, y1: top },
		dx, tEnd, h0, d, W, rowsY: [],
	};
	/** 水槽に残った粒子の体積から出した水位 */
	const level = () => {
		let c = 0;
		for (let i = 0; i < sys.nFluid; i++) if (sys.active[i] === 1 && sys.y[i] > 0) c++;
		return c * dx * dx / W;
	};
	/** すき間の中から出口まで（底の上の面からの深さ d/4〜d。底の厚さは 3d/4）の粒子の下向きの速さの平均 */
	const jet = () => {
		let s = 0; let c = 0;
		for (let i = 0; i < sys.nFluid; i++) {
			if (sys.active[i] === 0) continue;
			if (sys.y[i] <= -d / 4 && sys.y[i] > -d && Math.abs(sys.x[i]) < d / 2) {
				s += -sys.vy[i];
				c++;
			}
		}
		return c > 0 ? s / c : NaN;
	};
	return {
		info,
		sys,
		advance: makeAdvance(sys, tEnd, () => level() <= h0 / 2),
		snapshot: () => snapshotOf(sys, [level(), jet()]),
	};
}

/** 決まった種から作る乱数（同じ入力ならいつも同じ並び。試験と、ノートを見た人ごとの絵をそろえる） */
function seededRandom(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		// xorshift32
		s ^= s << 13; s >>>= 0;
		s ^= s >>> 17;
		s ^= s << 5; s >>>= 0;
		return s / 4294967296;
	};
}

export function createHele(input: HeleInput): SphRun | null {
	const r = planHele(input);
	if (!r.ok) return null;
	const { dx, lamInj, lamDisp, G, c0, dt } = heleSetup(input);
	const lx = HELE_COLS * dx;
	const ly = HELE_ROWS * dx;
	const params: SphParams = {
		dx, h: H_RATIO * dx, rho0: 1, c0,
		// 板の面の向きの粘性は入れない（壁が滑らない扱いになり、壁ぎわだけ境界が遅れる）。抵抗がほとんどを決める
		nu: 0, alpha: 0,
		gx: G, gy: 0,
		periodicX: [0, lx],
		bounds: { x0: -lx, x1: 2 * lx, y0: -ly, y1: 2 * ly },
		sinkY: null,
		dt,
		// 抵抗による負の圧力で粒子が寄り集まらないように
		pBack: 0.05 * c0 * c0,
	};
	// 初めの境界に小さなゆらぎ（6 つの波を足したもの）を入れる。ゆらぎがないと、育つものも粒子の並びの誤差だけになる
	const rand = seededRandom(20261214);
	const modes = Array.from({ length: 6 }, (_, k) => ({ k: k + 1, a: 0.012 * (rand() - 0.5), ph: 2 * Math.PI * rand() }));
	const front = (y: number) => HELE_FRONT + modes.reduce((s, m) => s + m.a * Math.cos(2 * Math.PI * m.k * y / ly + m.ph), 0);
	const fx: number[] = []; const fy: number[] = [];
	const phase = new Uint8Array(HELE_COLS * HELE_ROWS);
	for (let j = 0; j < HELE_ROWS; j++) {
		for (let i = 0; i < HELE_COLS; i++) {
			const x = (i + 0.5) * dx;
			const y = (j + 0.5) * dx;
			phase[fx.length] = x < front(y) ? 1 : 0;
			fx.push(x);
			fy.push(y);
		}
	}
	const wx: number[] = []; const wy: number[] = [];
	for (let k = 0; k < WALL_LAYERS; k++) {
		for (let i = 0; i < HELE_COLS; i++) {
			wx.push((i + 0.5) * dx); wy.push(-(k + 0.5) * dx);
			wx.push((i + 0.5) * dx); wy.push(ly + (k + 0.5) * dx);
		}
	}
	const sys = createSystem(params, { x: fx, y: fy }, { x: wx, y: wy });
	const drag = new Float64Array(sys.n);
	for (let i = 0; i < sys.nFluid; i++) drag[i] = phase[i] === 1 ? lamInj : lamDisp;
	sys.drag = drag;
	const info: SphInfo = {
		kind: 'hele',
		walls: wallsArray(wx, wy),
		view: { x0: 0, x1: lx, y0: -WALL_LAYERS * dx, y1: ly + WALL_LAYERS * dx },
		dx, tEnd: HELE_T_END, h0: 0, d: 0, W: 0, rowsY: [],
	};
	const prevX = new Float64Array(sys.nFluid);
	const measure = (): number[] => {
		let tip = 0; let tail = lx; let u = 0;
		for (let i = 0; i < sys.nFluid; i++) {
			if (phase[i] === 1) tip = Math.max(tip, sys.x[i]); else tail = Math.min(tail, sys.x[i]);
			u += sys.vx[i];
		}
		return [tip, tail, u / sys.nFluid];
	};
	const advance = (budgetMs: number, now: () => number): SphAdvance => {
		const start = now();
		for (;;) {
			for (let k = 0; k < 4; k++) {
				if (sys.t >= HELE_T_END || measure()[0] >= HELE_TIP_STOP * lx) return 'end';
				for (let i = 0; i < sys.nFluid; i++) prevX[i] = sys.x[i];
				if (stepSystem(sys) === 'diverged') return 'diverged';
				// 周期の継ぎ目（右の端）を越えた粒子は、押し込む液として左から入り直す
				for (let i = 0; i < sys.nFluid; i++) {
					if (phase[i] === 0 && sys.x[i] < prevX[i] - lx / 2) {
						phase[i] = 1;
						drag[i] = lamInj;
					}
				}
			}
			if (now() - start >= budgetMs) return 'running';
		}
	};
	return {
		info,
		sys,
		advance,
		snapshot: () => snapshotOf(sys, measure(), phase),
	};
}

export function createRun(req: SphRequest): SphRun | null {
	switch (req.kind) {
		case 'orifice': return createOrifice(req.input);
		case 'poiseuille': return createPoiseuille(req.input);
		case 'hele': return createHele(req.input);
	}
}
