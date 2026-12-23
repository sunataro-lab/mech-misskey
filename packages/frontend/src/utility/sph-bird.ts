/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// バードストライクの題材（Mech-Misskey で追加。mech.9）。工房（/mech-sph）で使う。
// 軸対称（r–z）で解く。鳥は両端が半球の円柱（本当の 3 次元の形）で、液体として扱う。すき間（ゼラチンの泡）は入れない。
// 当てられる側は、外の縁を押さえた丸い板（円板）。強さは弾完全塑性か Johnson–Cook（アルミ 6061-T6 の決まった値。降伏応力の入力は使わない）、
// 破壊は無しか Johnson–Cook の損傷を選べる。鳥は板の真ん中に垂直に当たる。
// 比べるもの: 当たった瞬間の圧力（この状態方程式のユゴニオの圧力 P_H = ρ0·Us·v）と、続く定常のよどみの圧力 P_s = ½ρ0v²（Wilbeck 1978）。
// 条件はファイル（*.mechsph.json、version 1、case bird）にしてノートに添付できる。読むときは大きさ・形・範囲を確かめ、知らない項目があれば読まない

import { createAxiSystem, linearLiquid, linearSolid } from '@/utility/sph-axi.js';
import type { AxiMaterial, AxiParams, AxiSystem } from '@/utility/sph-axi.js';
import { AL6061_JC, AL6061_JC_FAIL } from '@/utility/sph-al6061.js';
import { KIND_CLAMP, KIND_FAILED, KIND_HIT, KIND_TARGET, frameOf, makeAdvance, massFraction, outOfRange, plainObject } from '@/utility/sph-impact-common.js';
import type { Advance, ImpactFrame, ImpactView } from '@/utility/sph-impact-common.js';

/** 粒子の数の上限（工房だけなので MFM より大きい） */
export const BIRD_MAX_PARTICLES = 4000;
/** 計算の量（粒子の数 × ステップの数）の上限 */
export const BIRD_MAX_WORK = 8e7;
/** 1 回の計算の時間の上限 [ms] */
export const BIRD_MAX_MS = 180_000;
/** 板の厚さの向きに並べる粒子の数の下限（これより少ないと曲げを表せない） */
export const BIRD_MIN_PLATE_ROWS = 3;
/** 押さえ（板の外の縁の先に足す、動かない粒子のリング）の列の数 */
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
	/** 押さえの内側の板の直径 [mm] */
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

/** 板の選べるもの。強さと破壊 */
export const BIRD_PLATE_OPTIONS = {
	plateStrength: ['epp', 'jc'],
	plateFailure: ['none', 'jc'],
} as const;

export type BirdPlateModel = { -readonly [K in keyof typeof BIRD_PLATE_OPTIONS]: (typeof BIRD_PLATE_OPTIONS)[K][number] };
export type BirdNumbers = { -readonly [K in keyof typeof BIRD_RANGES]: number };
export type BirdInput = BirdNumbers & BirdPlateModel;

/** plate.model の無いファイル（B4 までの版）が使っていた形 */
export const BIRD_LEGACY_PLATE: BirdPlateModel = { plateStrength: 'epp', plateFailure: 'none' };

function birdPlateOk(a: Record<string, unknown>): boolean {
	for (const key of Object.keys(BIRD_PLATE_OPTIONS) as (keyof BirdPlateModel)[]) {
		const list: readonly string[] = BIRD_PLATE_OPTIONS[key];
		const v = a[key];
		if (typeof v !== 'string' || !list.includes(v)) return false;
	}
	return true;
}

/**
 * 既定の値。鳥は Wilbeck（1978）の試験で使われた、すき間 10%・密度 950 kg/m³ のゼラチンの密度だけを借りる（すき間は入れない）。
 * 音速 1480 m/s は水の音速の目安。板はアルミ 6061-T6 の表の値（E 68.9 GPa、ν 0.33、2700 kg/m³、降伏 276 MPa）
 */
export const BIRD_DEFAULTS: BirdInput = {
	D: 100, L: 200, v: 100, rhoB: 950, cB: 1480,
	t: 15, span: 400, E: 68_900, nu: 0.33, rhoP: 2700, sy: 276,
	res: 20,
	plateStrength: 'epp', plateFailure: 'none',
};

export type BirdProblem = 'range' | 'shape' | 'thin' | 'span' | 'tooMany' | 'tooLong';

/** 範囲の外・形の矛盾があれば、その理由（数える前の確かめ） */
export function birdInputProblem(a: BirdInput): 'range' | 'shape' | 'thin' | 'span' | null {
	if (outOfRange(a, BIRD_RANGES)) return 'range';
	if (!birdPlateOk(a)) return 'range';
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
	/** 粒子の間隔 [mm] */
	dx: number;
	nBird: number;
	nPlate: number;
	nClamp: number;
	/** 板の厚さの向きの粒子の数と、押さえの内側の半径の向きの粒子の数 */
	rows: number;
	cols: number;
	dt: number;
	steps: number;
	tEnd: number;
	/** 鳥の質量 [kg]（3 次元の形） */
	mass: number;
	/** この状態方程式のユゴニオの圧力と衝撃波の速さ、よどみの圧力 [Pa]・[m/s] */
	pH: number;
	us: number;
	pS: number;
};

/** 鳥の形（両端が半球の円柱。中心は原点、軸が z）の中にあるか [mm]。flat は両端の平らな円柱（試験だけで使う） */
function inCapsule(r: number, z: number, D: number, L: number, flat = false): boolean {
	const R = D / 2;
	if (flat) return r <= R && Math.abs(z) <= L / 2;
	const half = L / 2 - R;
	const zz = Math.max(0, Math.abs(z) - half);
	return r * r + zz * zz <= R * R;
}

/** 鳥の粒子の位置 [mm]（r ≥ 0 の半面、中心が原点）。格子の点のうち形の中にあるもの */
function birdPoints(D: number, L: number, dx: number, flat = false): { r: number[]; z: number[] } {
	const rs: number[] = []; const zs: number[] = [];
	const nr = Math.ceil(D / 2 / dx) + 1;
	const nz = Math.ceil(L / dx) + 1;
	for (let j = -nz; j <= nz; j++) {
		for (let i = 0; i <= nr; i++) {
			const r = (i + 0.5) * dx;
			const z = (j + 0.5) * dx;
			if (inCapsule(r, z, D, L, flat)) { rs.push(r); zs.push(z); }
		}
	}
	return { r: rs, z: zs };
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

/** 鳥の体積 [mm³]（両端が半球の円柱） */
export function capsuleVolume(D: number, L: number): number {
	return Math.PI * D * D / 4 * (L - D) + Math.PI * D * D * D / 6;
}

const BODY_BIRD = 0;
const BODY_PLATE = 1;
const M_BIRD = 0;
const M_PLATE = 1;
const M_CLAMP = 2;

function materialsOf(a: BirdInput): AxiMaterial[] {
	const opts = {
		jc: a.plateStrength === 'jc' ? AL6061_JC : null,
		jcFail: a.plateFailure === 'jc' ? AL6061_JC_FAIL : null,
	};
	return [
		linearLiquid(a.rhoB, a.cB, BODY_BIRD),
		// 破壊を選んだときは、割れた板の破片が箱の外へ飛んで行ける（選ばなければ板は 1 枚のままなので、外に出たら計算が壊れたとみなす）
		linearSolid(a.E * 1e6, a.nu, a.rhoP, a.sy * 1e6, BODY_PLATE, { ...opts, canLeave: opts.jcFail != null }),
		// 押さえは動かないので強さも破壊も使わない
		linearSolid(a.E * 1e6, a.nu, a.rhoP, a.sy * 1e6, BODY_PLATE, { fixed: true }),
	];
}

export function planBird(a: BirdInput, flatNose = false): { ok: true; plan: BirdPlan } | { ok: false; code: BirdProblem } {
	const bad = birdInputProblem(a);
	if (bad != null) return { ok: false, code: bad };
	const dx = a.D / a.res;
	const rows = Math.round(a.t / dx);
	const cols = Math.round(a.span / 2 / dx);
	// 鳥の粒子は並べずに半面の面積から見積もる（大きすぎる入力で配列を作らない）
	const area = (a.L - a.D) * a.D / 2 + Math.PI * a.D * a.D / 8;
	const nBirdEst = Math.ceil(area / (dx * dx) * 1.05) + 2 * a.res;
	if (nBirdEst + rows * (cols + CLAMP_COLS) > BIRD_MAX_PARTICLES * 1.1) return { ok: false, code: 'tooMany' };
	const nBird = birdPoints(a.D, a.L, dx, flatNose).r.length;
	const nPlate = rows * cols;
	const nClamp = rows * CLAMP_COLS;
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
	const mass = a.rhoB * capsuleVolume(a.D, a.L) * 1e-9;
	return { ok: true, plan: { dx, nBird, nPlate, nClamp, rows, cols, dt, steps, tEnd, mass, pH, us, pS: stagnation(a.rhoB, a.v) } };
}

/** 描くための動かないもの [m] */
export type BirdInfo = {
	case: 'bird';
	plan: BirdPlan;
	view: ImpactView;
	/** 粒子の間隔 [m] */
	dx: number;
};

/** 時間の記録の点の数 */
export const BIRD_HISTORY = 240;

/** 時間の記録（ステップをまとめた区間ごとの平均）。圧力は Pa、時間は s、たわみは m */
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

/**
 * 途中の様子。色の値は、鳥は p/P_H、板は相当応力 ÷ 降伏応力。
 * pc は真ん中の圧力（板の半径 D/4 ほどの内側が鳥から受けた力 ÷ その面積）[Pa]、pAvg は板が受けた力を鳥の断面積 πD²/4 で割った平均の圧力 [Pa]、
 * defl は真ん中のたわみ [m]、yielded は降伏した板の体積の割合
 */
export type BirdSnapshot = ImpactFrame & {
	case: 'bird';
	pc: number;
	pAvg: number;
	defl: number;
	yielded: number;
	/** 破壊した板の体積の割合 */
	failed: number;
	/** ここまでの時間の記録（写し） */
	history: BirdHistory;
};

export type BirdRun = {
	info: BirdInfo;
	sys: AxiSystem;
	history: BirdHistory;
	advance: Advance;
	snapshot: () => BirdSnapshot;
	takeFrames: () => ImpactFrame[];
};

/**
 * 試験のための選び方（画面とファイルには出さない）。P_H は平らな面が当たったときの値なので、
 * 計算そのものを P_H と比べるときは、先の平らな鳥を、いちばん内側の粒子のリングで、ステップごとに測る
 */
export type BirdProbe = {
	flatNose?: boolean;
	centerRing?: boolean;
	everyStep?: boolean;
};

export function createBird(a: BirdInput, probe: BirdProbe = {}): BirdRun | null {
	const r = planBird(a, probe.flatNose === true);
	if (!r.ok) return null;
	const plan = r.plan;
	const dxm = plan.dx;
	const dx = dxm / 1000;
	const D = a.D / 1000;
	const L = a.L / 1000;
	const rPlate = plan.cols * dx;
	const tPl = plan.rows * dx;
	const rs: number[] = []; const zs: number[] = []; const mat: number[] = []; const vz: number[] = [];
	// 鳥: 下の端が板の上面の 1.5 間隔だけ上に来るよう置く
	const bird = birdPoints(a.D, a.L, dxm, probe.flatNose === true);
	let minZ = Infinity;
	for (const z of bird.z) minZ = Math.min(minZ, z);
	const lift = 1.5 * dxm - minZ;
	for (let k = 0; k < bird.r.length; k++) {
		rs.push(bird.r[k] / 1000);
		zs.push((bird.z[k] + lift) / 1000);
		mat.push(M_BIRD);
		vz.push(-a.v);
	}
	// 板と押さえ（外の縁のリング）
	let centerIdx = -1;
	for (let j = 0; j < plan.rows; j++) {
		const z = -(j + 0.5) * dx;
		for (let i = 0; i < plan.cols + CLAMP_COLS; i++) {
			const clamp = i >= plan.cols;
			if (i === 0 && j === plan.rows - 1) centerIdx = rs.length;
			rs.push((i + 0.5) * dx); zs.push(z); mat.push(clamp ? M_CLAMP : M_PLATE); vz.push(0);
		}
	}
	// 箱は大きすぎないように（近傍のセルの数がこれで決まる）。鳥は横に飛び散って出たら消える
	const reach = rPlate + (CLAMP_COLS + 4) * dx + 2 * L;
	const params: AxiParams = {
		dx, h: H_RATIO * dx, dt: plan.dt,
		materials: materialsOf(a),
		alpha: 1, beta: 1,
		artEps: 0.3, artN: 4,
		bounds: { r1: reach, z0: -tPl - rPlate - 4 * dx, z1: L + D + 8 * dx },
		vLimit: 20 * (a.v + a.cB),
		bodies: 2,
	};
	const sys = createAxiSystem(params, { r: rs, z: zs, mat, vz });
	const z0Center = centerIdx >= 0 ? zs[centerIdx] : -tPl;
	const info: BirdInfo = {
		case: 'bird',
		plan,
		dx,
		view: { r1: rPlate + CLAMP_COLS * dx, z0: -tPl - Math.max(tPl, 0.5 * rPlate), z1: L + 2 * dx },
	};
	// 板の色の基準: 弾完全塑性は降伏応力、Johnson–Cook は A（ひずみ 0・常温の降伏応力）
	const Y = a.plateStrength === 'jc' ? AL6061_JC.A : a.sy * 1e6;
	const area = Math.PI * D * D / 4;
	// 真ん中の圧力: 板の上の面の、半径 rc の内側の粒子が鳥から受けた力 ÷ πrc²（rc は D/4 を粒子の列で丸めた半径）。
	// 鳥の先は丸いので、当たった面は真ん中から広がり（幾何では半径 √(D·v·t)）、rc の内側の平均は P_H よりずっと小さく出る
	const kc = probe.centerRing === true ? 1 : Math.max(1, Math.round(D / 4 / dx));
	const rc = kc * dx;
	const centerPressure = (): number => {
		let f = 0;
		for (let i = 0; i < sys.n; i++) {
			// 箱の外へ出た破片は、出たときの力が残っているので数えない
			if (sys.mat[i] !== M_PLATE || sys.active[i] === 0 || sys.x[i] >= rc) continue;
			f -= sys.mass[i] * sys.contactAz[i];
		}
		return f / (Math.PI * rc * rc);
	};
	// 真ん中が割れて箱の外へ出たら、出る前の最後の値のまま（出た位置は箱の深さで決まるだけなので、たわみに数えない）
	let lastDefl = 0;
	const deflection = () => {
		if (centerIdx >= 0 && sys.dmg[centerIdx] === 0) lastDefl = z0Center - sys.y[centerIdx];
		return lastDefl;
	};
	// 板は −z の向きに押されるので、力の符号を変える
	const plateForce = () => -sys.contactFz[BODY_PLATE];
	const history: BirdHistory = { t: [], pc: [], pAvg: [], defl: [], peakPc: 0, peakT: 0, maxDefl: 0 };
	const every = probe.everyStep === true ? 1 : Math.max(1, Math.ceil(plan.steps / BIRD_HISTORY));
	let accPc = 0; let accF = 0; let accN = 0;
	const record = () => {
		accPc += centerPressure();
		accF += plateForce() / area;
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
	const kindOf = (i: number) => sys.mat[i] === M_BIRD ? KIND_HIT : sys.mat[i] === M_CLAMP ? KIND_CLAMP : sys.dmg[i] !== 0 ? KIND_FAILED : KIND_TARGET;
	// 色の基準: 速さは当たる速さ、相当応力は板の降伏応力、圧力は P_H
	const frame = () => frameOf(sys, kindOf, { v: a.v, seq: Y, p: plan.pH });
	const { advance, takeFrames } = makeAdvance(sys, plan.tEnd, record, frame);
	const snapshot = (): BirdSnapshot => ({
		...frame(),
		case: 'bird',
		pc: centerPressure(),
		pAvg: plateForce() / area,
		defl: deflection(),
		yielded: massFraction(sys, i => sys.mat[i] === M_PLATE, i => sys.ep[i] > 0),
		failed: massFraction(sys, i => sys.mat[i] === M_PLATE, i => sys.dmg[i] !== 0),
		history: { ...history, t: history.t.slice(), pc: history.pc.slice(), pAvg: history.pAvg.slice(), defl: history.defl.slice() },
	});
	return { info, sys, history, advance, snapshot, takeFrames };
}

// ---- 条件のファイル（version 1、case bird。名前と大きさの上限は sph-file.ts、読み分けは sph-impact.ts）----

export type BirdFile = {
	type: 'mech-sph';
	version: 1;
	case: 'bird';
	bird: { D: number; L: number; v: number; rho: number; c: number };
	plate: { t: number; span: number; E: number; nu: number; rho: number; sy: number; model: { strength: BirdPlateModel['plateStrength']; failure: BirdPlateModel['plateFailure'] } };
	res: number;
};

export function birdToFile(a: BirdInput): BirdFile {
	return {
		type: 'mech-sph',
		version: 1,
		case: 'bird',
		bird: { D: a.D, L: a.L, v: a.v, rho: a.rhoB, c: a.cB },
		plate: { t: a.t, span: a.span, E: a.E, nu: a.nu, rho: a.rhoP, sy: a.sy, model: { strength: a.plateStrength, failure: a.plateFailure } },
		res: a.res,
	};
}

/** case bird のファイルを確かめて入力にする。知らない項目・足りない項目・範囲の外・数えて上限を超えるものは null */
export function validateBirdFile(v: unknown): BirdInput | null {
	const o = plainObject(v, ['type', 'version', 'case', 'bird', 'plate', 'res']);
	if (o == null || o.type !== 'mech-sph' || o.version !== 1 || o.case !== 'bird') return null;
	const b = plainObject(o.bird, ['D', 'L', 'v', 'rho', 'c']);
	const pKeys = ['t', 'span', 'E', 'nu', 'rho', 'sy'];
	const p = plainObject(o.plate, pKeys) ?? plainObject(o.plate, [...pKeys, 'model']);
	if (b == null || p == null) return null;
	const a = { D: b.D, L: b.L, v: b.v, rhoB: b.rho, cB: b.c, t: p.t, span: p.span, E: p.E, nu: p.nu, rhoP: p.rho, sy: p.sy, res: o.res };
	for (const val of Object.values(a)) if (typeof val !== 'number') return null;
	// plate.model の無いファイル（B4 までの版）は、そのときの形（弾完全塑性・破壊なし）で読む
	let model: Record<string, unknown> = BIRD_LEGACY_PLATE;
	if ('model' in p) {
		const m = plainObject(p.model, ['strength', 'failure']);
		if (m == null) return null;
		model = { plateStrength: m.strength, plateFailure: m.failure };
		if (!birdPlateOk(model)) return null;
	}
	const input = { ...a, plateStrength: model.plateStrength, plateFailure: model.plateFailure } as BirdInput;
	return planBird(input).ok ? input : null;
}
