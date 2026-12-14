/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// スペースデブリの超高速衝突（ホイップルシールド。Mech-Misskey で追加。mech.9）。工房（/mech-sph）で使う。
// 軸対称（r–z）で解く。アルミの球が薄いバンパー（円板）に垂直に当たり、砕けた破片の雲が間隔 S の後ろの壁（円板）に当たる。
// 材料は 3 つともアルミ 6061-T6。状態方程式は Mie–Grüneisen、固体は弾完全塑性、破断は圧力の下限（引張りの限界）を下回ったら。
// 溶ける・気化する・材料ごとの破断のひずみは入れていない。比べるのは破片の雲の形と後ろの壁の傷み方（定性）。
// 値は Cardone & Bisagni（2026）の表（ρ0・C・S1・γ0・a・G・破断の圧力）と、降伏応力は ASM の 6061-T6 の表
// 条件はファイル（*.mechsph.json、version 1、case debris）にしてノートに添付できる

import { createAxiSystem, mieSolid, vonMises } from '@/utility/sph-axi.js';
import type { AxiMaterial, AxiParams, AxiSystem } from '@/utility/sph-axi.js';
import { KIND_CLAMP, KIND_FAILED, KIND_HIT, KIND_TARGET, frameOf, makeAdvance, massFraction, outOfRange, plainObject } from '@/utility/sph-impact-common.js';
import type { Advance, ImpactFrame, ImpactView } from '@/utility/sph-impact-common.js';

/** 粒子の数の上限 */
export const DEBRIS_MAX_PARTICLES = 6000;
/** 計算の量（粒子の数 × 刻みの数）の上限 */
export const DEBRIS_MAX_WORK = 8e7;
/** 1 回の計算の時間の上限 [ms] */
export const DEBRIS_MAX_MS = 180_000;
/** バンパーと壁の厚さの向きの粒子の数の下限 */
export const DEBRIS_MIN_BUMPER_ROWS = 2;
export const DEBRIS_MIN_WALL_ROWS = 3;
const CLAMP_COLS = 3;
const H_RATIO = 1.5;

/** アルミ 6061-T6（SI）。Mie–Grüneisen の係数・せん断弾性係数・破断の圧力は Cardone & Bisagni（2026）の表 3・5、降伏応力は ASM の表 */
export const AL6061 = {
	rho0: 2703,
	c0: 5328,
	s: 1.4,
	gamma0: 1.97,
	a: 0.48,
	G: 27.6e9,
	Y: 276e6,
	pFrac: -1200e6,
} as const;

type Range = readonly [number, number];

/** 入力の範囲（両端を含む）。単位は mm・m/s */
export const DEBRIS_RANGES = {
	/** 球の直径 [mm] */
	d: [1, 20],
	/** 当たる速さ [m/s] */
	v: [1000, 8000],
	/** バンパーの厚さ [mm] */
	tb: [0.2, 10],
	/** バンパーと壁の間隔 [mm] */
	S: [5, 200],
	/** 壁の厚さ [mm] */
	tw: [0.5, 20],
	/** 球の直径に並べる粒子の数 */
	res: [6, 24],
} as const satisfies Record<string, Range>;

export type DebrisInput = { -readonly [K in keyof typeof DEBRIS_RANGES]: number };

/** 既定の値（球 5 mm・6.5 km/s、バンパー 1.5 mm、間隔 50 mm、壁 3 mm） */
export const DEBRIS_DEFAULTS: DebrisInput = { d: 5, v: 6500, tb: 1.5, S: 50, tw: 3, res: 16 };

export type DebrisProblem = 'range' | 'thin' | 'tooMany' | 'tooLong';

export function debrisInputProblem(a: DebrisInput): 'range' | 'thin' | null {
	if (outOfRange(a, DEBRIS_RANGES)) return 'range';
	if (!Number.isInteger(a.res)) return 'range';
	const dx = a.d / a.res;
	if (Math.round(a.tb / dx) < DEBRIS_MIN_BUMPER_ROWS || Math.round(a.tw / dx) < DEBRIS_MIN_WALL_ROWS) return 'thin';
	return null;
}

export type DebrisPlan = {
	/** 粒子の間隔 [mm] */
	dx: number;
	nProj: number;
	nBumper: number;
	nWall: number;
	nClamp: number;
	/** バンパーと壁の厚さの向きの粒子の数、押さえの内側の半径の向きの粒子の数 */
	bRows: number;
	bCols: number;
	wRows: number;
	wCols: number;
	dt: number;
	steps: number;
	tEnd: number;
	/** 球の質量 [kg] と運動エネルギー [J] */
	mass: number;
	energy: number;
	/** 同じ材料どうしの平らな衝突の、当たった瞬間の圧力 [Pa]（粒子の速さ v/2、ρ0(c0 + s·v/2)·v/2） */
	pImpact: number;
};

/** バンパーの半径・壁の半径 [mm] */
function radii(a: DebrisInput): { rb: number; rw: number } {
	return { rb: 3 * a.d, rw: 3 * a.d + 0.6 * a.S };
}

function materials(): AxiMaterial[] {
	const al = (body: number, fixed = false) => mieSolid({ ...AL6061, body, fixed, canLeave: true });
	return [al(0), al(1), al(1, true), al(2), al(2, true)];
}
const M_PROJ = 0;
const M_BUMPER = 1;
const M_BCLAMP = 2;
const M_WALL = 3;
const M_WCLAMP = 4;
const BODY_WALL = 2;

function spherePoints(d: number, dx: number): { r: number[]; z: number[] } {
	const R = d / 2;
	const n = Math.ceil(R / dx) + 1;
	const rs: number[] = []; const zs: number[] = [];
	for (let j = -n; j <= n; j++) {
		for (let i = 0; i <= n; i++) {
			const r = (i + 0.5) * dx;
			const z = (j + 0.5) * dx;
			if (r * r + z * z <= R * R) { rs.push(r); zs.push(z); }
		}
	}
	return { r: rs, z: zs };
}

/** 同じ材料どうしの衝突の圧力（粒子の速さ u = v/2 の衝撃波） */
export function symmetricImpactPressure(v: number): number {
	const u = v / 2;
	return AL6061.rho0 * (AL6061.c0 + AL6061.s * u) * u;
}

export function planDebris(a: DebrisInput): { ok: true; plan: DebrisPlan } | { ok: false; code: DebrisProblem } {
	const bad = debrisInputProblem(a);
	if (bad != null) return { ok: false, code: bad };
	const dx = a.d / a.res;
	const { rb, rw } = radii(a);
	const bRows = Math.round(a.tb / dx);
	const wRows = Math.round(a.tw / dx);
	const bCols = Math.round(rb / dx);
	const wCols = Math.round(rw / dx);
	const nPlates = bRows * (bCols + CLAMP_COLS) + wRows * (wCols + CLAMP_COLS);
	// 球は並べる前に半面の面積から見積もる
	const est = Math.ceil(Math.PI * a.d * a.d / 8 / (dx * dx) * 1.1) + a.res;
	if (est + nPlates > DEBRIS_MAX_PARTICLES * 1.1) return { ok: false, code: 'tooMany' };
	const nProj = spherePoints(a.d, dx).r.length;
	const nBumper = bRows * bCols;
	const nWall = wRows * wCols;
	const nClamp = (bRows + wRows) * CLAMP_COLS;
	const n = nProj + nBumper + nWall + nClamp;
	if (n > DEBRIS_MAX_PARTICLES) return { ok: false, code: 'tooMany' };
	const mats = materials();
	const h = H_RATIO * dx / 1000;
	const v = a.v;
	// 衝撃波の速さ（c0 + s·v）ほどまで考えて刻む
	const dt = 0.2 * h / (mats[0].cWave + (1 + AL6061.s) * v);
	// 破片の雲が間隔を渡って壁に当たり、壁が押されるまで
	const tEnd = 2 * (a.S + a.tb + a.d) / 1000 / v;
	const steps = Math.ceil(tEnd / dt);
	if (!Number.isFinite(steps) || n * steps > DEBRIS_MAX_WORK) return { ok: false, code: 'tooLong' };
	const mass = AL6061.rho0 * Math.PI * a.d ** 3 / 6 * 1e-9;
	return {
		ok: true,
		plan: { dx, nProj, nBumper, nWall, nClamp, bRows, bCols, wRows, wCols, dt, steps, tEnd, mass, energy: 0.5 * mass * v * v, pImpact: symmetricImpactPressure(v) },
	};
}

export type DebrisInfo = {
	case: 'debris';
	plan: DebrisPlan;
	view: ImpactView;
	/** 粒子の間隔 [m] */
	dx: number;
	/** 壁の上の面と下の面の高さ [m]（バンパーの上の面が 0） */
	wallTop: number;
	wallBottom: number;
};

export const DEBRIS_HISTORY = 240;

/** 時間の記録。たわみは m、力は N */
export type DebrisHistory = {
	t: number[];
	defl: number[];
	force: number[];
	maxDefl: number;
	maxForce: number;
};

/**
 * 途中の様子。色の値は、球とバンパー（の破片）は速さ ÷ v、壁は相当応力 ÷ 降伏応力。破断した粒子は別の色。
 * defl は壁の真ん中の下の面のたわみ [m]、wallYield・wallFailed は壁の体積のうち降伏・破断した割合、
 * through は壁の下の面より下に抜けた球とバンパーの破片の質量 [kg]（抜けたかの目安）
 */
export type DebrisSnapshot = ImpactFrame & {
	case: 'debris';
	defl: number;
	wallYield: number;
	wallFailed: number;
	through: number;
	history: DebrisHistory;
};

export type DebrisRun = {
	info: DebrisInfo;
	sys: AxiSystem;
	history: DebrisHistory;
	advance: Advance;
	snapshot: () => DebrisSnapshot;
	takeFrames: () => ImpactFrame[];
};

export function createDebris(a: DebrisInput): DebrisRun | null {
	const r = planDebris(a);
	if (!r.ok) return null;
	const plan = r.plan;
	const dxm = plan.dx;
	const dx = dxm / 1000;
	const rs: number[] = []; const zs: number[] = []; const mat: number[] = []; const vz: number[] = [];
	// 球: 下の端がバンパーの上の面の 1.5 間隔だけ上に来るよう置く
	const sp = spherePoints(a.d, dxm);
	let minZ = Infinity;
	for (const z of sp.z) minZ = Math.min(minZ, z);
	const lift = 1.5 * dxm - minZ;
	for (let k = 0; k < sp.r.length; k++) {
		rs.push(sp.r[k] / 1000); zs.push((sp.z[k] + lift) / 1000); mat.push(M_PROJ); vz.push(-a.v);
	}
	const plate = (z0: number, rows: number, cols: number, m: number, clamp: number) => {
		let center = -1;
		for (let j = 0; j < rows; j++) {
			const z = z0 - (j + 0.5) * dx;
			for (let i = 0; i < cols + CLAMP_COLS; i++) {
				if (i === 0 && j === rows - 1) center = rs.length;
				rs.push((i + 0.5) * dx); zs.push(z); mat.push(i >= cols ? clamp : m); vz.push(0);
			}
		}
		return center;
	};
	const tb = plan.bRows * dx;
	const tw = plan.wRows * dx;
	const S = a.S / 1000;
	plate(0, plan.bRows, plan.bCols, M_BUMPER, M_BCLAMP);
	const wallTop = -tb - S;
	const wallBottom = wallTop - tw;
	const centerIdx = plate(wallTop, plan.wRows, plan.wCols, M_WALL, M_WCLAMP);
	const rw = (plan.wCols + CLAMP_COLS) * dx;
	const d = a.d / 1000;
	const params: AxiParams = {
		dx, h: H_RATIO * dx, dt: plan.dt,
		materials: materials(),
		alpha: 1, beta: 1,
		artEps: 0.3, artN: 4,
		// 外に出た粒子は消す（破片が飛んでいく）
		bounds: { r1: rw + 6 * dx, z0: wallBottom - 0.5 * S - 4 * dx, z1: 3 * d + 8 * dx },
		vLimit: 3 * a.v + 2 * AL6061.c0,
		bodies: 3,
	};
	const sys = createAxiSystem(params, { r: rs, z: zs, mat, vz });
	const z0Center = zs[centerIdx];
	const info: DebrisInfo = {
		case: 'debris',
		plan,
		dx,
		wallTop,
		wallBottom,
		view: { r1: rw, z0: wallBottom - Math.max(tw, 0.25 * S), z1: 2 * d + 2 * dx },
	};
	const deflection = () => sys.active[centerIdx] === 1 ? z0Center - sys.y[centerIdx] : 0;
	const wallForce = () => -sys.contactFz[BODY_WALL];
	const history: DebrisHistory = { t: [], defl: [], force: [], maxDefl: 0, maxForce: 0 };
	const every = Math.max(1, Math.ceil(plan.steps / DEBRIS_HISTORY));
	let accF = 0; let accN = 0;
	const record = () => {
		accF += wallForce();
		accN++;
		const dd = deflection();
		if (dd > history.maxDefl) history.maxDefl = dd;
		if (accN < every) return;
		const f = accF / accN;
		history.t.push(sys.t);
		history.defl.push(dd);
		history.force.push(f);
		if (f > history.maxForce) history.maxForce = f;
		accF = 0; accN = 0;
	};
	const isWall = (i: number) => sys.mat[i] === M_WALL;
	const kindOf = (i: number) => {
		const m = sys.mat[i];
		if (m === M_BCLAMP || m === M_WCLAMP) return KIND_CLAMP;
		if (sys.dmg[i] === 1) return KIND_FAILED;
		return m === M_WALL ? KIND_TARGET : KIND_HIT;
	};
	const valOf = (i: number) => sys.mat[i] === M_WALL
		? vonMises(sys.sxx[i], sys.syy[i], sys.stt[i], sys.sxy[i]) / AL6061.Y
		: Math.hypot(sys.vx[i], sys.vy[i]) / a.v;
	const frame = () => frameOf(sys, kindOf, valOf);
	const { advance, takeFrames } = makeAdvance(sys, plan.tEnd, record, frame);
	const through = () => {
		let m = 0;
		for (let i = 0; i < sys.n; i++) {
			if (sys.active[i] === 0) continue;
			if ((sys.mat[i] === M_PROJ || sys.mat[i] === M_BUMPER) && sys.y[i] < wallBottom - dx) m += sys.mass[i];
		}
		return m;
	};
	const snapshot = (): DebrisSnapshot => ({
		...frame(),
		case: 'debris',
		defl: deflection(),
		wallYield: massFraction(sys, isWall, i => sys.ep[i] > 0 || sys.dmg[i] === 1),
		wallFailed: massFraction(sys, isWall, i => sys.dmg[i] === 1),
		through: through(),
		history: { ...history, t: history.t.slice(), defl: history.defl.slice(), force: history.force.slice() },
	});
	return { info, sys, history, advance, snapshot, takeFrames };
}

// ---- 条件のファイル（version 1、case debris）----

export type DebrisFile = {
	type: 'mech-sph';
	version: 1;
	case: 'debris';
	projectile: { d: number; v: number };
	bumper: { t: number };
	wall: { S: number; t: number };
	res: number;
};

export function debrisToFile(a: DebrisInput): DebrisFile {
	return {
		type: 'mech-sph',
		version: 1,
		case: 'debris',
		projectile: { d: a.d, v: a.v },
		bumper: { t: a.tb },
		wall: { S: a.S, t: a.tw },
		res: a.res,
	};
}

export function validateDebrisFile(v: unknown): DebrisInput | null {
	const o = plainObject(v, ['type', 'version', 'case', 'projectile', 'bumper', 'wall', 'res']);
	if (o == null || o.type !== 'mech-sph' || o.version !== 1 || o.case !== 'debris') return null;
	const p = plainObject(o.projectile, ['d', 'v']);
	const b = plainObject(o.bumper, ['t']);
	const w = plainObject(o.wall, ['S', 't']);
	if (p == null || b == null || w == null) return null;
	const a = { d: p.d, v: p.v, tb: b.t, S: w.S, tw: w.t, res: o.res };
	for (const val of Object.values(a)) if (typeof val !== 'number') return null;
	const input = a as DebrisInput;
	return planDebris(input).ok ? input : null;
}
