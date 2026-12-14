/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// バードストライクの題材（Mech-Misskey で追加。mech.9）。工房（/mech-sph）で使う。
// 鳥は両端が半円の円柱（2 次元なので奥行きの向きに無限に長い板状の塊）で、液体として扱う。すき間（ゼラチンの泡）は入れない。
// 当てられる側は両端を押さえた平らな板（弾完全塑性）。鳥は板に垂直に当たる。
// 比べるもの: 当たった瞬間の圧力（この状態方程式のユゴニオの圧力 P_H = ρ0·Us·v）と、続く定常のよどみの圧力 P_s = ½ρ0v²（Wilbeck 1978）。
// 条件はファイル（*.mechsph.json、version 1）にしてノートに添付できる。読むときは大きさ・形・範囲を確かめ、知らない項目があれば読まない

import { createSolidSystem, liquidMaterial, MAT_BIRD, MAT_CLAMP, MAT_PLATE, solidMaterial, stepSolid, vonMises } from '@/utility/sph-solid.js';
import type { SolidParams, SolidSystem } from '@/utility/sph-solid.js';

/** 粒子の数の上限（工房だけなので MFM より大きい） */
export const BIRD_MAX_PARTICLES = 4000;
/** 計算の量（粒子の数 × 刻みの数）の上限 */
export const BIRD_MAX_WORK = 8e7;
/** 1 回の計算の時間の上限 [ms] */
export const BIRD_MAX_MS = 180_000;
/** 板の厚さの向きに並べる粒子の数の下限（これより少ないと曲げを表せない） */
export const BIRD_MIN_PLATE_ROWS = 3;
/** 押さえ（板の両端の先に足す、動かない粒子）の列の数 */
const CLAMP_COLS = 3;
const H_RATIO = 1.5;

type Range = readonly [number, number];

/** 入力の範囲（両端を含む）。単位は mm・m/s・kg/m³・MPa */
export const BIRD_RANGES = {
	/** 鳥の直径 [mm] */
	D: [20, 500],
	/** 鳥の長さ [mm]（直径以上、直径の 4 倍まで） */
	L: [20, 2000],
	/** 当たる速さ [m/s] */
	v: [10, 400],
	/** 鳥の密度 [kg/m³] */
	rhoB: [500, 2000],
	/** 鳥の音速 [m/s] */
	cB: [300, 3000],
	/** 板の厚さ [mm] */
	t: [1, 200],
	/** 押さえのあいだの板の長さ [mm] */
	span: [20, 5000],
	/** 板のヤング率 [MPa] */
	E: [1000, 500_000],
	/** 板のポアソン比 */
	nu: [0, 0.45],
	/** 板の密度 [kg/m³] */
	rhoP: [500, 20_000],
	/** 板の降伏応力 [MPa] */
	sy: [1, 5000],
	/** 鳥の直径に並べる粒子の数 */
	res: [8, 40],
} as const satisfies Record<string, Range>;

export type BirdInput = { -readonly [K in keyof typeof BIRD_RANGES]: number };

/**
 * 既定の値。鳥は Wilbeck（1978）の試験で使われた、すき間 10%・密度 950 kg/m³ のゼラチンの密度だけを借りる（すき間は入れない）。
 * 音速 1480 m/s は水の音速の目安。板はアルミ 6061-T6 の表の値（E 68.9 GPa、ν 0.33、2700 kg/m³、降伏 276 MPa）
 */
export const BIRD_DEFAULTS: BirdInput = {
	D: 100, L: 200, v: 100, rhoB: 950, cB: 1480,
	t: 15, span: 400, E: 68_900, nu: 0.33, rhoP: 2700, sy: 276,
	res: 20,
};

export type BirdProblem = 'range' | 'shape' | 'thin' | 'span' | 'tooMany' | 'tooLong';

/** 範囲の外・形の矛盾があれば、その理由（数える前の確かめ） */
export function birdInputProblem(a: BirdInput): 'range' | 'shape' | 'thin' | 'span' | null {
	for (const key of Object.keys(BIRD_RANGES) as (keyof BirdInput)[]) {
		const v = a[key];
		const [lo, hi] = BIRD_RANGES[key];
		if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return 'range';
	}
	if (!Number.isInteger(a.res)) return 'range';
	if (a.L < a.D || a.L > 4 * a.D) return 'shape';
	if (a.sy >= a.E) return 'range';
	const dx = a.D / a.res;
	if (Math.round(a.t / dx) < BIRD_MIN_PLATE_ROWS) return 'thin';
	// 板は鳥より広く（押さえが鳥の幅の外にある）
	if (a.span < 1.2 * a.D) return 'span';
	return null;
}

export type BirdPlan = {
	dx: number;
	nBird: number;
	nPlate: number;
	nClamp: number;
	rows: number;
	cols: number;
	dt: number;
	steps: number;
	tEnd: number;
	/** この状態方程式のユゴニオの圧力と衝撃波の速さ、よどみの圧力 [Pa]・[m/s] */
	pH: number;
	us: number;
	pS: number;
};

/** 鳥の形（両端が半円の円柱。中心は原点、長い向きが y）の中にあるか [mm] */
function inCapsule(x: number, y: number, D: number, L: number): boolean {
	const R = D / 2;
	const half = L / 2 - R;
	const yy = Math.max(0, Math.abs(y) - half);
	return x * x + yy * yy <= R * R;
}

/** 鳥の粒子の位置 [mm]（中心が原点）。格子の点のうち形の中にあるもの */
function birdPoints(D: number, L: number, dx: number): { x: number[]; y: number[] } {
	const xs: number[] = []; const ys: number[] = [];
	const nx = Math.ceil(D / dx) + 1;
	const ny = Math.ceil(L / dx) + 1;
	for (let j = -ny; j <= ny; j++) {
		for (let i = -nx; i <= nx; i++) {
			// 直径の向きは粒子が中心を挟むよう半分ずらす
			const x = (i + 0.5) * dx;
			const y = (j + 0.5) * dx;
			if (inCapsule(x, y, D, L)) { xs.push(x); ys.push(y); }
		}
	}
	return { x: xs, y: ys };
}

/** 線形の状態方程式 p = c²(ρ − ρ0) の衝撃波: Us(Us − v) = c² から Us、P_H = ρ0·Us·v */
export function hugoniot(rho0: number, c: number, v: number): { us: number; pH: number } {
	const us = v / 2 + Math.sqrt(c * c + v * v / 4);
	return { us, pH: rho0 * us * v };
}

/** よどみの圧力 ½ρ0v²（Wilbeck 1978。非圧縮の定常の流れ） */
export function stagnation(rho0: number, v: number): number {
	return 0.5 * rho0 * v * v;
}

function materialsOf(a: BirdInput) {
	const plate = solidMaterial(a.E * 1e6, a.nu, a.rhoP, a.sy * 1e6);
	return [liquidMaterial(a.rhoB, a.cB), plate, plate];
}

export function planBird(a: BirdInput): { ok: true; plan: BirdPlan } | { ok: false; code: BirdProblem } {
	const bad = birdInputProblem(a);
	if (bad != null) return { ok: false, code: bad };
	const dx = a.D / a.res;
	const rows = Math.round(a.t / dx);
	let cols = Math.round(a.span / dx);
	if (cols % 2 === 1) cols++;
	// 鳥の粒子は並べずに面積から見積もる（大きすぎる入力で配列を作らない）
	const area = (a.L - a.D) * a.D + Math.PI * a.D * a.D / 4;
	const nBirdEst = Math.ceil(area / (dx * dx) * 1.05) + 4 * a.res;
	if (nBirdEst + rows * (cols + 2 * CLAMP_COLS) > BIRD_MAX_PARTICLES * 1.1) return { ok: false, code: 'tooMany' };
	const nBird = birdPoints(a.D, a.L, dx).x.length;
	const nPlate = rows * cols;
	const nClamp = rows * 2 * CLAMP_COLS;
	if (nBird + nPlate + nClamp > BIRD_MAX_PARTICLES) return { ok: false, code: 'tooMany' };
	const mats = materialsOf(a);
	const h = H_RATIO * dx / 1000;
	const cmax = Math.max(mats[0].cWave, mats[1].cWave) + a.v;
	const dt = 0.2 * h / cmax;
	// 鳥が潰れきるまで（長さ ÷ 速さ）に少し足す
	const tEnd = 1.25 * a.L / 1000 / a.v;
	const steps = Math.ceil(tEnd / dt);
	if (!Number.isFinite(steps) || (nBird + nPlate + nClamp) * steps > BIRD_MAX_WORK) return { ok: false, code: 'tooLong' };
	const { us, pH } = hugoniot(a.rhoB, a.cB, a.v);
	return { ok: true, plan: { dx, nBird, nPlate, nClamp, rows, cols, dt, steps, tEnd, pH, us, pS: stagnation(a.rhoB, a.v) } };
}

/** 描くための動かないもの [m] */
export type BirdInfo = {
	plan: BirdPlan;
	view: { x0: number; x1: number; y0: number; y1: number };
	/** 板の上面の高さ（0）と、真ん中の下面の粒子の初めの高さ [m] */
	plateBottom: number;
};

/** 時間の記録の点の数 */
export const BIRD_HISTORY = 240;

/** 時間の記録（刻みをまとめた区間ごとの平均）。圧力は Pa、時間は s、たわみは m */
export type BirdHistory = {
	t: number[];
	pc: number[];
	pAvg: number[];
	defl: number[];
	/** 区間の平均の真ん中の圧力の最大と、そのときの時間 */
	peakPc: number;
	peakT: number;
	/** たわみの最大 */
	maxDefl: number;
};

/** 途中の様子。pos は残っている粒子の (x, y)、mat は材料、val は色の値（鳥は p/P_H、板は相当応力 ÷ 降伏応力） */
export type BirdSnapshot = {
	t: number;
	pos: Float32Array;
	mat: Uint8Array;
	val: Float32Array;
	/** 真ん中の圧力（鳥の側、板の上の幅 D/2 の平均）[Pa]、板が受けた力を鳥の幅で割った平均の圧力 [Pa]、真ん中のたわみ [m]、降伏した板の粒子の割合 */
	pc: number;
	pAvg: number;
	defl: number;
	yielded: number;
	/** ここまでの時間の記録（写し） */
	history: BirdHistory;
};

export type BirdRun = {
	info: BirdInfo;
	sys: SolidSystem;
	history: BirdHistory;
	advance: (budgetMs: number, now: () => number) => 'running' | 'end' | 'diverged';
	snapshot: () => BirdSnapshot;
};

export function createBird(a: BirdInput): BirdRun | null {
	const r = planBird(a);
	if (!r.ok) return null;
	const plan = r.plan;
	const dxm = plan.dx;
	const dx = dxm / 1000;
	const D = a.D / 1000;
	const L = a.L / 1000;
	const span = plan.cols * dx;
	const tPl = plan.rows * dx;
	const xs: number[] = []; const ys: number[] = []; const mat: number[] = []; const vy: number[] = [];
	// 鳥: 下の端が板の上面の半間隔だけ上に来るよう置く
	const bird = birdPoints(a.D, a.L, dxm);
	let minY = Infinity;
	for (const y of bird.y) minY = Math.min(minY, y);
	const lift = (0.5 * dxm + dxm) - minY;
	for (let k = 0; k < bird.x.length; k++) {
		xs.push(bird.x[k] / 1000);
		ys.push((bird.y[k] + lift) / 1000);
		mat.push(MAT_BIRD);
		vy.push(-a.v);
	}
	// 板と押さえ
	let centerIdx = -1;
	const half = plan.cols / 2;
	for (let j = 0; j < plan.rows; j++) {
		const y = -(j + 0.5) * dx;
		for (let i = -half - CLAMP_COLS; i < half + CLAMP_COLS; i++) {
			const x = (i + 0.5) * dx;
			const clamp = i < -half || i >= half;
			if (!clamp && i === 0 && j === plan.rows - 1) centerIdx = xs.length;
			xs.push(x); ys.push(y); mat.push(clamp ? MAT_CLAMP : MAT_PLATE); vy.push(0);
		}
	}
	// 箱は大きすぎないように（近傍のセルの数がこれで決まる）。鳥は横に飛び散って出たら消える
	const reach = span / 2 + (CLAMP_COLS + 4) * dx + 2 * L;
	const params: SolidParams = {
		dx, h: H_RATIO * dx, dt: plan.dt,
		materials: materialsOf(a),
		alpha: 1, beta: 1,
		artEps: 0.3, artN: 4,
		bounds: { x0: -reach, x1: reach, y0: -tPl - span / 2 - 4 * dx, y1: L + D + 8 * dx },
	};
	const sys = createSolidSystem(params, { x: xs, y: ys, mat, vy });
	const y0Center = centerIdx >= 0 ? ys[centerIdx] : -tPl;
	const info: BirdInfo = {
		plan,
		view: { x0: -span / 2 - CLAMP_COLS * dx, x1: span / 2 + CLAMP_COLS * dx, y0: -tPl - Math.max(tPl, 0.25 * span), y1: L + 2 * dx },
		plateBottom: y0Center,
	};
	const Y = a.sy * 1e6;
	/** 真ん中の圧力（板の上 2 間隔まで、幅 D/2 の鳥の粒子の平均） */
	const centerPressure = (): number => {
		let sum = 0; let cnt = 0;
		for (let i = 0; i < sys.n; i++) {
			if (sys.active[i] === 0 || sys.mat[i] !== MAT_BIRD) continue;
			if (Math.abs(sys.x[i]) < D / 4 && sys.y[i] < 2 * dx) { sum += sys.p[i]; cnt++; }
		}
		return cnt > 0 ? sum / cnt : 0;
	};
	const deflection = () => centerIdx >= 0 ? y0Center - sys.y[centerIdx] : 0;
	const history: BirdHistory = { t: [], pc: [], pAvg: [], defl: [], peakPc: 0, peakT: 0, maxDefl: 0 };
	const every = Math.max(1, Math.ceil(plan.steps / BIRD_HISTORY));
	let accPc = 0; let accF = 0; let accN = 0;
	const record = () => {
		accPc += centerPressure();
		accF += -sys.contactFy / D;
		accN++;
		const d = deflection();
		if (d > history.maxDefl) history.maxDefl = d;
		if (accN < every) return;
		const pc = accPc / accN;
		history.t.push(sys.t);
		history.pc.push(pc);
		history.pAvg.push(accF / accN);
		history.defl.push(d);
		if (pc > history.peakPc) { history.peakPc = pc; history.peakT = sys.t; }
		accPc = 0; accF = 0; accN = 0;
	};
	const snapshot = (): BirdSnapshot => {
		let n = 0;
		for (let i = 0; i < sys.n; i++) n += sys.active[i];
		const pos = new Float32Array(n * 2);
		const m = new Uint8Array(n);
		const val = new Float32Array(n);
		let k = 0; let plastic = 0; let plates = 0;
		for (let i = 0; i < sys.n; i++) {
			if (sys.active[i] === 0) continue;
			pos[k * 2] = sys.x[i];
			pos[k * 2 + 1] = sys.y[i];
			m[k] = sys.mat[i];
			if (sys.mat[i] === MAT_BIRD) {
				val[k] = sys.p[i] / plan.pH;
			} else {
				val[k] = vonMises(sys.sxx[i], sys.syy[i], sys.szz[i], sys.sxy[i]) / Y;
				if (sys.mat[i] === MAT_PLATE) {
					plates++;
					if (sys.ep[i] > 0) plastic++;
				}
			}
			k++;
		}
		return {
			t: sys.t, pos, mat: m, val,
			pc: centerPressure(),
			// 板は −y の向きに押されるので、力の符号を変える
			pAvg: -sys.contactFy / D,
			defl: deflection(),
			yielded: plates > 0 ? plastic / plates : 0,
			history: { ...history, t: history.t.slice(), pc: history.pc.slice(), pAvg: history.pAvg.slice(), defl: history.defl.slice() },
		};
	};
	const advance = (budgetMs: number, now: () => number): 'running' | 'end' | 'diverged' => {
		const start = now();
		for (;;) {
			for (let k = 0; k < 8; k++) {
				if (sys.t >= plan.tEnd) return 'end';
				if (stepSolid(sys) === 'diverged') return 'diverged';
				record();
			}
			if (now() - start >= budgetMs) return 'running';
		}
	};
	return { info, sys, history, advance, snapshot };
}

// ---- 条件のファイル（名前と大きさの上限は sph-file.ts）----

export { SPH_FILE_BYTES, SPH_FILE_SUFFIX, SPH_HANDOFF_KEY, isSphFile } from '@/utility/sph-file.js';

export type SphFile = {
	type: 'mech-sph';
	version: 1;
	case: 'bird';
	bird: { D: number; L: number; v: number; rho: number; c: number };
	plate: { t: number; span: number; E: number; nu: number; rho: number; sy: number };
	res: number;
};

export function birdToFile(a: BirdInput): SphFile {
	return {
		type: 'mech-sph',
		version: 1,
		case: 'bird',
		bird: { D: a.D, L: a.L, v: a.v, rho: a.rhoB, c: a.cB },
		plate: { t: a.t, span: a.span, E: a.E, nu: a.nu, rho: a.rhoP, sy: a.sy },
		res: a.res,
	};
}

function plainObject(v: unknown, keys: readonly string[]): Record<string, unknown> | null {
	if (typeof v !== 'object' || v == null || Array.isArray(v)) return null;
	const o = v as Record<string, unknown>;
	const own = Object.keys(o);
	if (own.length !== keys.length) return null;
	for (const k of own) if (!keys.includes(k)) return null;
	return o;
}

/** 読み込んだ JSON を確かめて入力にする。知らない項目・足りない項目・範囲の外・数えて上限を超えるものは null */
export function validateSphFile(v: unknown): BirdInput | null {
	const o = plainObject(v, ['type', 'version', 'case', 'bird', 'plate', 'res']);
	if (o == null || o.type !== 'mech-sph' || o.version !== 1 || o.case !== 'bird') return null;
	const b = plainObject(o.bird, ['D', 'L', 'v', 'rho', 'c']);
	const p = plainObject(o.plate, ['t', 'span', 'E', 'nu', 'rho', 'sy']);
	if (b == null || p == null) return null;
	const a = { D: b.D, L: b.L, v: b.v, rhoB: b.rho, cB: b.c, t: p.t, span: p.span, E: p.E, nu: p.nu, rhoP: p.rho, sy: p.sy, res: o.res };
	for (const val of Object.values(a)) if (typeof val !== 'number') return null;
	const input = a as BirdInput;
	return planBird(input).ok ? input : null;
}
