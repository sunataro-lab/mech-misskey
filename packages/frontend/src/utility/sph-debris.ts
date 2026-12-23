/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// スペースデブリの超高速衝突（ホイップルシールド。Mech-Misskey で追加。mech.9）。工房（/mech-sph）で使う。
// 軸対称（r–z）で解く。アルミの球が薄いバンパー（円板）に垂直に当たり、砕けた破片の雲が間隔 S の後ろの壁（円板）に当たる。
// バンパーと壁はアルミ 6061-T6。球の材料（アルミ 6061-T6・アルミ 2024・鋼 4340・ポリカーボネート・アルミナ）と、状態方程式・強さ・破壊は選べる（model）。
// 状態方程式: Mie–Grüneisen だけ／膨らんで熱い所に Tillotson の膨張の式（hybrid）／Tillotson だけ／ばらばらの粒子に理想気体（gas）。
// 強さ: 弾完全塑性（epp）か Johnson–Cook（jc。溶融で強さを外す）か Steinberg–Guinan（steinberg。値のある材料だけ。無いものは Johnson–Cook）。
// 破壊: 圧力の下限（spall）か、それに Johnson–Cook の損傷を足す（jc）。
// ポリカーボネートは状態方程式を Mie–Grüneisen（Grüneisen の係数 0）に、アルミナは強さと状態方程式を JH-2 に決めてあり、選んだものによらない。
// 相（溶融・気化し始め・気化）は内部エネルギーの目安で数える（潜熱・相の境の圧力は入れない）。比べるのは破片の雲の形・相の割合・後ろの壁の傷み方（定性）。
// 値は sph-al6061.ts・sph-steel.ts・sph-sphere.ts
// 条件はファイル（*.mechsph.json、version 1、case debris）にしてノートに添付できる

import { createAxiSystem, hugoniotUp, jh2Solid, mieSolid, tillotsonSolid } from '@/utility/sph-axi.js';
import type { AxiMaterial, AxiParams, AxiSystem } from '@/utility/sph-axi.js';
import { AL6061, AL6061_JC, AL6061_JC_FAIL, AL6061_SG, AL_PHASE_E, AL_TILLOTSON } from '@/utility/sph-al6061.js';
import { STEEL4340 } from '@/utility/sph-steel.js';
import { A2024, ALUMINA, POLYCARBONATE } from '@/utility/sph-sphere.js';
import type { SphereSolid } from '@/utility/sph-sphere.js';
import { KIND_CLAMP, KIND_FAILED, KIND_HIT, KIND_TARGET, frameOf, makeAdvance, massFraction, outOfRange, plainObject } from '@/utility/sph-impact-common.js';
import type { Advance, ImpactFrame, ImpactView } from '@/utility/sph-impact-common.js';

/** 粒子の数の上限 */
export const DEBRIS_MAX_PARTICLES = 6000;
/** 計算の量（粒子の数 × ステップの数）の上限 */
export const DEBRIS_MAX_WORK = 8e7;
/** 1 回の計算の時間の上限 [ms] */
export const DEBRIS_MAX_MS = 180_000;
/** バンパーと壁の厚さの向きの粒子の数の下限 */
export const DEBRIS_MIN_BUMPER_ROWS = 2;
export const DEBRIS_MIN_WALL_ROWS = 3;
const CLAMP_COLS = 3;
const H_RATIO = 1.5;

export { AL6061 };

type Range = readonly [number, number];

/** 入力の範囲（両端を含む）。単位は mm・m/s */
export const DEBRIS_RANGES = {
	/** 球の直径 [mm] */
	d: [1, 20],
	/** 当たる速さ [m/s] */
	v: [1000, 15000],
	/** バンパーの厚さ [mm]。0 はバンパー無し（球が壁に直接当たる。mech.2、2026-12-16 のユーザーの要望） */
	tb: [0, 10],
	/** バンパーと壁の間隔 [mm] */
	S: [5, 200],
	/** 壁の厚さ [mm] */
	tw: [0.5, 20],
	/** 球の直径に並べる粒子の数 */
	res: [6, 24],
} as const satisfies Record<string, Range>;

/** 選べるもの。状態方程式・強さ・破壊 */
export const DEBRIS_MODEL_OPTIONS = {
	eos: ['mie', 'hybrid', 'tillotson', 'gas'],
	strength: ['epp', 'jc', 'steinberg'],
	failure: ['spall', 'jc'],
	/** 球の材料（mech.2。バンパーと壁はアルミのまま。ファイルでは projectile.material に書く） */
	proj: ['al6061', 'a2024', 'steel4340', 'pc', 'alumina'],
} as const;

export type DebrisModel = { -readonly [K in keyof typeof DEBRIS_MODEL_OPTIONS]: (typeof DEBRIS_MODEL_OPTIONS)[K][number] };
export type DebrisNumbers = { -readonly [K in keyof typeof DEBRIS_RANGES]: number };
export type DebrisInput = DebrisNumbers & DebrisModel;

/** model の無いファイル（B4 までの版）が使っていた形 */
export const DEBRIS_LEGACY_MODEL: DebrisModel = { eos: 'mie', strength: 'epp', failure: 'spall', proj: 'al6061' };

/** 既定の値（球 5 mm・6.5 km/s、バンパー 1.5 mm、間隔 50 mm、壁 3 mm） */
export const DEBRIS_DEFAULTS: DebrisInput = { d: 5, v: 6500, tb: 1.5, S: 50, tw: 3, res: 16, eos: 'hybrid', strength: 'epp', failure: 'spall', proj: 'al6061' };

/** 球の材料の値（アルミ 6061-T6 はバンパー・壁と同じ） */
const AL_SPHERE: SphereSolid = {
	rho0: AL6061.rho0, c0: AL6061.c0, s: AL6061.s, gamma0: AL6061.gamma0, a: AL6061.a, G: AL6061.G, Y: AL6061.Y, pFrac: AL6061.pFrac,
	jc: AL6061_JC, jcFail: AL6061_JC_FAIL, tillotson: AL_TILLOTSON, phaseE: AL_PHASE_E, sg: AL6061_SG, jh2: null,
};
const SPHERES: Record<DebrisModel['proj'], SphereSolid> = { al6061: AL_SPHERE, a2024: A2024, steel4340: STEEL4340, pc: POLYCARBONATE, alumina: ALUMINA };
export function sphereSolid(proj: DebrisModel['proj']): SphereSolid {
	return SPHERES[proj];
}

/** 球の材料が、選んだ状態方程式・強さ・破壊のどれを使わないか（画面の注に使う） */
export function sphereIgnores(model: DebrisModel): { eos: boolean; strength: boolean; failure: boolean } {
	const mt = sphereSolid(model.proj);
	if (mt.jh2 != null) return { eos: true, strength: true, failure: true };
	return {
		eos: mt.tillotson == null,
		strength: model.strength === 'steinberg' && mt.sg == null,
		failure: model.failure === 'jc' && mt.jcFail == null,
	};
}

/** 相を数えない材料に渡す目安 */
const NO_PHASE = [Infinity, Infinity, Infinity] as const;

/** 選べるものの値として知っているものか */
export function debrisModelOk(a: Record<string, unknown>): boolean {
	for (const key of Object.keys(DEBRIS_MODEL_OPTIONS) as (keyof DebrisModel)[]) {
		const list: readonly string[] = DEBRIS_MODEL_OPTIONS[key];
		const v = a[key];
		if (typeof v !== 'string' || !list.includes(v)) return false;
	}
	return true;
}

export type DebrisProblem = 'range' | 'thin' | 'tooMany' | 'tooLong';

export function debrisInputProblem(a: DebrisInput): 'range' | 'thin' | null {
	if (outOfRange(a, DEBRIS_RANGES)) return 'range';
	if (!debrisModelOk(a)) return 'range';
	if (!Number.isInteger(a.res)) return 'range';
	const dx = a.d / a.res;
	if ((hasBumper(a) && Math.round(a.tb / dx) < DEBRIS_MIN_BUMPER_ROWS) || Math.round(a.tw / dx) < DEBRIS_MIN_WALL_ROWS) return 'thin';
	return null;
}

/** バンパーがあるか（厚さ 0 は無し） */
export function hasBumper(a: { tb: number }): boolean {
	return a.tb > 0;
}

/** 計算に使う間隔 [mm]。バンパー無しでは、球の下に直接壁を置くので 0 */
function gapOf(a: DebrisInput): number {
	return hasBumper(a) ? a.S : 0;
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
	return { rb: 3 * a.d, rw: 3 * a.d + 0.6 * gapOf(a) };
}

function materials(model: DebrisModel): AxiMaterial[] {
	const solid = (mt: SphereSolid, body: number, fixed = false): AxiMaterial => {
		const where = { body, fixed, canLeave: true };
		// アルミナ: 強さ・損傷・状態方程式は JH-2 に決めてある
		if (mt.jh2 != null) return jh2Solid({ rho0: mt.rho0, G: mt.G, K1: mt.jh2.K1, K2: mt.jh2.K2, K3: mt.jh2.K3, jh2: mt.jh2.params, ...where });
		// Steinberg–Guinan の値が無い材料（鋼・ポリカーボネート）は Johnson–Cook のまま
		const sg = model.strength === 'steinberg' ? mt.sg : null;
		const t = mt.tillotson;
		const opts = {
			sg,
			jc: sg == null && model.strength !== 'epp' ? mt.jc : null,
			jcFail: model.failure === 'jc' ? mt.jcFail : null,
			// Mie–Grüneisen は気化を扱わないので、相は「融けた」で止める（絵と数の欄を合わせる）。相を数えない材料は、どの目安にも届かない値を渡す
			phaseE: mt.phaseE == null ? NO_PHASE : model.eos === 'mie' || t == null ? [mt.phaseE[0], Infinity, Infinity] as const : mt.phaseE,
		};
		const base = { G: mt.G, Y: mt.Y, pFrac: mt.pFrac, ...where, ...opts };
		const mie = { ...base, rho0: mt.rho0, c0: mt.c0, s: mt.s, gamma0: mt.gamma0, a: mt.a, high: mt.high };
		// Tillotson の値が無い材料（ポリカーボネート）は、選んだものによらず Mie–Grüneisen だけ
		if (t == null) return mieSolid(mie);
		if (model.eos === 'tillotson') return tillotsonSolid({ ...base, rho0: mt.rho0, t, cRef: mt.c0 });
		if (model.eos === 'hybrid') return mieSolid({ ...mie, vapour: { kind: 'tillotson', t } });
		// 理想気体の γ − 1 は Tillotson の a にそろえる（sph-al6061.ts の AL_IDEAL_GAS と同じ決め方）
		if (model.eos === 'gas') return mieSolid({ ...mie, vapour: { kind: 'ideal', gamma: 1 + t.a, Es: t.Es } });
		return mieSolid(mie);
	};
	return [solid(sphereSolid(model.proj), 0), solid(AL_SPHERE, 1), solid(AL_SPHERE, 1, true), solid(AL_SPHERE, 2), solid(AL_SPHERE, 2, true)];
}

/**
 * 粒子の速さ up のときの衝撃の速さ Us。ふつうは線形の Hugoniot（Us = c0 + s·up）。
 * JH-2 の材料（アルミナ）は状態方程式が p = K1μ + K2μ² + K3μ³ なので、Rayleigh の線 p = ρ0·Us·up と
 * 質量の保存 μ = up/(Us − up) から、P(μ)·μ = ρ0·up²·(1 + μ) を満たす μ を二分法で解き、Us = up(1 + μ)/μ とする
 * （K2・K3 が 0 なら Us = (up + √(up² + 4K1/ρ0))/2 に一致する）。
 * 2 つの枝を持つ材料（ポリカーボネート）は、変わり目の圧力 pt の平らな区間を挟んでつなぐ（状態方程式の AxiMieHigh と同じ曲線）
 */
export function shockSpeed(m: SphereSolid, up: number): number {
	const h = m.high;
	if (h != null) {
		// 2 つの枝（ポリカーボネート）: 低い枝で pt に届く速さ uA、高い枝で届く速さ uB のあいだは、圧力 pt の平らな区間で Us = pt/(ρ0·up)
		const uA = hugoniotUp(m.rho0, m.c0, m.s, h.pt);
		const uB = hugoniotUp(m.rho0, h.c0, h.s, h.pt);
		if (up <= uA) return m.c0 + m.s * up;
		if (up < uB) return h.pt / (m.rho0 * up);
		return h.c0 + h.s * up;
	}
	const j = m.jh2;
	if (j == null) return m.c0 + m.s * up;
	if (up <= 0) return Math.sqrt(j.K1 / m.rho0);
	const f = (mu: number) => (j.K1 * mu + j.K2 * mu * mu + j.K3 * mu * mu * mu) * mu - m.rho0 * up * up * (1 + mu);
	let lo = 0;
	let hi = 1;
	while (f(hi) < 0 && hi < 1e6) hi *= 2;
	for (let k = 0; k < 200; k++) {
		const mid = 0.5 * (lo + hi);
		if (f(mid) < 0) lo = mid;
		else hi = mid;
	}
	const mu = 0.5 * (lo + hi);
	return up * (1 + mu) / mu;
}

/**
 * 球が当てられる側（バンパー、無ければ壁。どちらもアルミ）に当たった瞬間の圧力 [Pa]。
 * 2 つの Hugoniot の圧力と粒子の速さを合わせる（インピーダンスの整合）。同じ材料なら up = v/2
 */
export function impactPressure(p: SphereSolid, t: SphereSolid, v: number): number {
	if (p.jh2 != null || t.jh2 != null || p.high != null || t.high != null) {
		// 線形でない Hugoniot があるときは、当てられる側の粒子の速さ u を二分法で解く: ρt·Us_t(u)·u = ρp·Us_p(v − u)·(v − u)
		let lo = 0;
		let hi = v;
		for (let k = 0; k < 200; k++) {
			const u = 0.5 * (lo + hi);
			if (t.rho0 * shockSpeed(t, u) * u < p.rho0 * shockSpeed(p, v - u) * (v - u)) lo = u;
			else hi = u;
		}
		const u = 0.5 * (lo + hi);
		return t.rho0 * shockSpeed(t, u) * u;
	}
	// 当てられる側の粒子の速さ u: ρt(ct + st·u)u = ρp(cp + sp(v − u))(v − u)
	const A = t.rho0 * t.s - p.rho0 * p.s;
	const B = t.rho0 * t.c0 + p.rho0 * p.c0 + 2 * p.rho0 * p.s * v;
	const C = -p.rho0 * (p.c0 * v + p.s * v * v);
	// 正の根 (−B + √D)/(2A) を、A が 0 に近くても桁落ちしない形 −2C/(B + √D) で求める（A = 0 なら −C/B に一致）
	const u = -2 * C / (B + Math.sqrt(B * B - 4 * A * C));
	return t.rho0 * (t.c0 + t.s * u) * u;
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
	const bRows = hasBumper(a) ? Math.round(a.tb / dx) : 0;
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
	const mats = materials(a);
	const h = H_RATIO * dx / 1000;
	const v = a.v;
	// 衝撃波の速さ（c0 + s·v）ほどまで考えて刻む
	const pm = sphereSolid(a.proj);
	const dt = 0.2 * h / (Math.max(mats[0].cWave, mats[1].cWave) + (1 + Math.max(AL6061.s, pm.s)) * v);
	// 破片の雲が間隔を渡って壁に当たり、壁が押されるまで。バンパー無しは、球が壁を抜ける（か止まる）まで
	const tEnd = hasBumper(a) ? 2 * (a.S + a.tb + a.d) / 1000 / v : 3 * (a.d + a.tw) / 1000 / v;
	const steps = Math.ceil(tEnd / dt);
	if (!Number.isFinite(steps) || n * steps > DEBRIS_MAX_WORK) return { ok: false, code: 'tooLong' };
	const mass = pm.rho0 * Math.PI * a.d ** 3 / 6 * 1e-9;
	return {
		ok: true,
		plan: { dx, nProj, nBumper, nWall, nClamp, bRows, bCols, wRows, wCols, dt, steps, tEnd, mass, energy: 0.5 * mass * v * v, pImpact: impactPressure(pm, AL_SPHERE, v) },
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
 * 途中の様子。色の値は、球とバンパー（の破片）は速さ ÷ v、壁は相当応力 ÷ 降伏応力（Johnson–Cook は A）。破断・溶融した粒子は別の色。
 * defl は壁の真ん中の下の面のたわみ [m]、wallYield・wallFailed は壁の体積のうち降伏・破断した割合、
 * through は壁の下の面より下に抜けた球とバンパーの破片の質量 [kg]（抜けたかの目安。箱の外へ出たものも含む）。
 * left は計算の範囲（箱）の外へ出た質量 [kg]（球・バンパー・壁の別。出た粒子は計算から外れる）。
 * melt・vapourOnset・vapour は、球の質量（外に出たものも含む）のうち、溶融・気化し始め・気化まで進んだ割合（バンパーは当たらない外側が大部分なので数えない）
 */
export type DebrisSnapshot = ImpactFrame & {
	case: 'debris';
	defl: number;
	wallYield: number;
	wallFailed: number;
	through: number;
	left: { proj: number; bumper: number; wall: number };
	melt: number;
	vapourOnset: number;
	vapour: number;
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
	const S = gapOf(a) / 1000;
	plate(0, plan.bRows, plan.bCols, M_BUMPER, M_BCLAMP);
	const wallTop = -tb - S;
	const wallBottom = wallTop - tw;
	const centerIdx = plate(wallTop, plan.wRows, plan.wCols, M_WALL, M_WCLAMP);
	const rw = (plan.wCols + CLAMP_COLS) * dx;
	const d = a.d / 1000;
	const params: AxiParams = {
		dx, h: H_RATIO * dx, dt: plan.dt,
		materials: materials(a),
		alpha: 1, beta: 1,
		artEps: 0.3, artN: 4,
		// 外に出た粒子は消す（破片が飛んでいく）
		bounds: { r1: rw + 6 * dx, z0: wallBottom - (hasBumper(a) ? 0.5 * S : 2 * d) - 4 * dx, z1: 3 * d + 8 * dx },
		vLimit: 3 * a.v + 2 * Math.max(AL6061.c0, sphereSolid(a.proj).c0),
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
		view: { r1: rw, z0: wallBottom - (hasBumper(a) ? Math.max(tw, 0.25 * S) : Math.max(tw, d)), z1: 2 * d + 2 * dx },
	};
	const deflection = () => sys.active[centerIdx] === 1 ? z0Center - sys.y[centerIdx] : 0;
	const wallForce = () => -sys.contactFz[BODY_WALL];
	const history: DebrisHistory = { t: [], defl: [], force: [], maxDefl: 0, maxForce: 0 };
	const isProj = (i: number) => sys.mat[i] === M_PROJ;
	const phaseFraction = (k: number) => massFraction(sys, isProj, i => sys.phase[i] >= k);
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
		if (sys.dmg[i] !== 0) return KIND_FAILED;
		return m === M_WALL ? KIND_TARGET : KIND_HIT;
	};
	// 壁の色の基準: 弾完全塑性は Y、Johnson–Cook は A、Steinberg–Guinan は Y0（ひずみ 0・常温・圧力 0 の降伏応力）
	const yieldRef = a.strength === 'jc' ? AL6061_JC.A : a.strength === 'steinberg' ? AL6061_SG.Y0 : AL6061.Y;
	// 色の基準: 速さは当たる速さ、相当応力は壁の降伏応力、圧力は球が当たった瞬間の圧力（plan.pImpact）
	const frame = () => frameOf(sys, kindOf, { v: a.v, seq: yieldRef, p: plan.pImpact });
	const { advance, takeFrames } = makeAdvance(sys, plan.tEnd, record, frame);
	const through = () => {
		let m = 0;
		// 箱の外へ出た粒子は止まる（active 0）が、出た所の位置は残る。抜けて箱から出た破片も数える
		for (let i = 0; i < sys.n; i++) {
			if ((sys.mat[i] === M_PROJ || sys.mat[i] === M_BUMPER) && sys.y[i] < wallBottom - dx) m += sys.mass[i];
		}
		return m;
	};
	const left = () => {
		const m = { proj: 0, bumper: 0, wall: 0 };
		for (let i = 0; i < sys.n; i++) {
			if (sys.active[i] === 1) continue;
			// 押さえは動かないので外には出ない
			m[sys.mat[i] === M_PROJ ? 'proj' : sys.mat[i] === M_BUMPER ? 'bumper' : 'wall'] += sys.mass[i];
		}
		return m;
	};
	const snapshot = (): DebrisSnapshot => ({
		...frame(),
		case: 'debris',
		defl: deflection(),
		wallYield: massFraction(sys, isWall, i => sys.ep[i] > 0 || sys.dmg[i] !== 0),
		wallFailed: massFraction(sys, isWall, i => sys.dmg[i] !== 0),
		through: through(),
		left: left(),
		melt: phaseFraction(1),
		vapourOnset: phaseFraction(2),
		vapour: phaseFraction(3),
		history: { ...history, t: history.t.slice(), defl: history.defl.slice(), force: history.force.slice() },
	});
	return { info, sys, history, advance, snapshot, takeFrames };
}

// ---- 条件のファイル（version 1、case debris）----

export type DebrisFile = {
	type: 'mech-sph';
	version: 1;
	case: 'debris';
	projectile: { d: number; v: number; material?: DebrisModel['proj'] };
	bumper: { t: number };
	wall: { S: number; t: number };
	res: number;
	model: Omit<DebrisModel, 'proj'>;
};

export function debrisToFile(a: DebrisInput): DebrisFile {
	return {
		type: 'mech-sph',
		version: 1,
		case: 'debris',
		// 球の材料はアルミなら書かない（mech.2 より前の版でも読めるように）
		projectile: a.proj === 'al6061' ? { d: a.d, v: a.v } : { d: a.d, v: a.v, material: a.proj },
		bumper: { t: a.tb },
		wall: { S: a.S, t: a.tw },
		res: a.res,
		model: { eos: a.eos, strength: a.strength, failure: a.failure },
	};
}

/** model の無いファイル（B4 までの版）は、そのときの形（Mie–Grüneisen・弾完全塑性・圧力の下限）で読む */
export function validateDebrisFile(v: unknown): DebrisInput | null {
	const keys = ['type', 'version', 'case', 'projectile', 'bumper', 'wall', 'res'];
	const o = plainObject(v, keys) ?? plainObject(v, [...keys, 'model']);
	if (o == null || o.type !== 'mech-sph' || o.version !== 1 || o.case !== 'debris') return null;
	const p = plainObject(o.projectile, ['d', 'v']) ?? plainObject(o.projectile, ['d', 'v', 'material']);
	const b = plainObject(o.bumper, ['t']);
	const w = plainObject(o.wall, ['S', 't']);
	if (p == null || b == null || w == null) return null;
	const nums = { d: p.d, v: p.v, tb: b.t, S: w.S, tw: w.t, res: o.res };
	for (const val of Object.values(nums)) if (typeof val !== 'number') return null;
	let model: Record<string, unknown> = DEBRIS_LEGACY_MODEL;
	if ('model' in o) {
		const m = plainObject(o.model, ['eos', 'strength', 'failure']);
		if (m == null) return null;
		model = m;
	}
	const proj = 'material' in p ? p.material : 'al6061';
	const input = { ...nums, eos: model.eos, strength: model.strength, failure: model.failure, proj } as DebrisInput;
	if (!debrisModelOk(input)) return null;
	return planDebris(input).ok ? input : null;
}
