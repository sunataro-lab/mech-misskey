/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の格子法の CFD（格子ボルツマン法 D2Q9・MRT）の MFM の読み取りと、格子の決め方・形の作り方・進め方（Mech-Misskey で追加。2026.12.0-mech.6）。
// $[cfd cavity re=100]: ふたが動く正方形の箱（キャビティ流れ）。中心線の速さを Ghia ら（1982）の表と比べる
// $[cfd cylinder re=100]: 上下を滑り壁で挟んだ流路の中の円柱（閉塞率 12.5 %、Bouzidi の補間した bounce-back）。抗力・揚力係数の時間の線とストローハル数
// $[cfd naca 0012 aoa=5 re=500]: 同じ流路の中の NACA 4 桁の翼（Bouzidi の補間した bounce-back）。揚力・抗力係数の時間の線と平均
// 格子の点の数と計算の量（点 × 段）は、格子を作る前に数える（上限を超えたら読めない扱いにして理由を出す）

import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';
import { createLbm, DIR_X, DIR_Y } from '@/utility/cfd-lbm.js';
import type { LbmSolver } from '@/utility/cfd-lbm.js';

/** 格子の点の数の上限（256 × 128） */
export const CFD_MAX_POINTS = 32_768;
/** 計算の量（格子の点 × 段）の上限。30 MLUPS ほどで 21 秒（既定の 3 つの題材が収まる大きさ）。実機で測って決め直す前提の仮の値 */
export const CFD_MAX_WORK = 6.4e8;
/** 1 回の計算の時間の上限 [ms] */
export const CFD_MAX_MS = 30_000;
/** MFM の原文の長さの上限（?mfm= も同じ） */
export const CFD_MAX_SOURCE = 200;
/** 格子の単位での代表の速さ（Ma ≈ 0.17）。粘性が大きすぎるとき（τ > 2）だけ下げる */
export const CFD_U = 0.1;
/** 格子の単位の動粘度の上限（τ = 3ν + 0.5 ≤ 2） */
const NU_MAX = 0.5;
/** 格子の単位の動粘度の下限（τ ≥ 0.509）。これより小さいと格子が粗すぎて壊れやすいので解かない */
export const CFD_NU_MIN = 0.003;
/** 力の係数の記録の間隔（t* = 1 あたりの点の数） */
const HIST_PER_TSTAR = 20;

export const CFD_KINDS = ['cavity', 'cylinder', 'naca'] as const;
export type CfdKind = typeof CFD_KINDS[number];

type Range = readonly [number, number];

/** 題材ごとの引数の範囲（両端を含む）と既定。res は代表長さ（キャビティの一辺・円柱の直径・翼弦）の格子の数 */
export const CFD_RANGES: Record<CfdKind, { re: Range; res: Range; resDefault: number; t: Range; tDefault: number }> = {
	cavity: { re: [10, 1000], res: [32, 180], resDefault: 128, t: [1, 500], tDefault: 30 },
	cylinder: { re: [10, 200], res: [8, 16], resDefault: 16, t: [1, 1000], tDefault: 120 },
	naca: { re: [50, 2000], res: [32, 64], resDefault: 64, t: [1, 500], tDefault: 30 },
};
/** 迎角の範囲 [deg]（翼だけ） */
export const CFD_AOA_RANGE: Range = [-20, 20];
/** 翼の厚さ [翼弦の %] の範囲 */
export const CFD_THICKNESS_RANGE: Range = [6, 30];

export type CfdInput = {
	kind: CfdKind;
	/** レイノルズ数（代表の速さ・代表長さ・動粘度から） */
	re: number;
	/** 代表長さの格子の数 */
	res: number;
	/** 終わりの無次元の時刻 t* = tU/L */
	tEnd: number;
	/** 翼の NACA 4 桁（翼のときだけ。ほかは '' ） */
	code: string;
	/** 迎角 [deg]（翼のときだけ。ほかは 0） */
	aoa: number;
	/** t= を書いたか（書かなければ既定から出し、計算の量の上限に収まるよう縮める） */
	tGiven: boolean;
};

/** NACA 4 桁の翼の形の数（最大キャンバー m・その位置 p・厚さ t。どれも翼弦に対する比） */
export type NacaShape = { m: number; p: number; t: number };

export function nacaShape(code: string): NacaShape | null {
	if (!/^\d{4}$/.test(code)) return null;
	const m = Number(code[0]) / 100;
	const p = Number(code[1]) / 10;
	const t = Number(code.slice(2)) / 100;
	if (t * 100 < CFD_THICKNESS_RANGE[0] || t * 100 > CFD_THICKNESS_RANGE[1]) return null;
	// キャンバーがあるなら位置は 0.1〜0.9、無いなら位置も 0（0012 の形）
	if (m > 0 && p === 0) return null;
	if (m === 0 && p !== 0) return null;
	return { m, p, t };
}

function inRange(v: number, r: Range): boolean {
	return v >= r[0] && v <= r[1];
}

/** $[cfd …] の中身を読む。読めない・範囲の外なら null */
export function parseCfd(src: string): CfdInput | null {
	if (src.length > CFD_MAX_SOURCE) return null;
	const { kv, rest, dup } = splitKeyValues(src);
	if (dup.length > 0) return null;
	const kind = rest[0] as CfdKind | undefined;
	if (kind == null || !(CFD_KINDS as readonly string[]).includes(kind)) return null;
	const allowed = kind === 'naca' ? ['re', 'res', 't', 'aoa'] : ['re', 'res', 't'];
	for (const key of kv.keys()) {
		if (!allowed.includes(key)) return null;
	}
	let code = '';
	if (kind === 'naca') {
		if (rest.length !== 2) return null;
		code = rest[1];
		if (nacaShape(code) == null) return null;
	} else if (rest.length !== 1) return null;
	const ranges = CFD_RANGES[kind];
	const num = (key: string, def: number, r: Range): number | null => {
		const raw = kv.get(key);
		if (raw == null) return def;
		const v = finiteNumber(raw);
		return v != null && inRange(v, r) ? v : null;
	};
	const re = num('re', 100, ranges.re);
	const res = num('res', ranges.resDefault, ranges.res);
	const tEnd = num('t', ranges.tDefault, ranges.t);
	const aoa = kind === 'naca' ? num('aoa', 0, CFD_AOA_RANGE) : 0;
	if (re == null || res == null || tEnd == null || aoa == null) return null;
	if (!Number.isInteger(res)) return null;
	return { kind, re, res, tEnd, code, aoa, tGiven: kv.has('t') };
}

/** 入力を $[cfd …] の中身の原文に戻す（既定と同じ引数は書かない） */
export function cfdSource(input: CfdInput): string {
	const r = CFD_RANGES[input.kind];
	const parts: string[] = [input.kind];
	if (input.kind === 'naca') parts.push(input.code);
	parts.push(`re=${input.re}`);
	if (input.kind === 'naca' && input.aoa !== 0) parts.push(`aoa=${input.aoa}`);
	if (input.res !== r.resDefault) parts.push(`res=${input.res}`);
	if (input.tGiven) parts.push(`t=${input.tEnd}`);
	return parts.join(' ');
}

export type CfdPlan = {
	/** 格子の大きさ（x は流れの向き、y は上向き） */
	nx: number;
	ny: number;
	/** 代表長さ [格子] */
	L: number;
	/** 代表の速さ [格子/段] */
	U: number;
	/** 動粘度 [格子²/段] と緩和時間 τ = 3ν + 0.5 */
	nu: number;
	tau: number;
	/** 終わりの t*（t= を書かなければ、既定を計算の量の上限に収まるよう縮めた値） */
	tEnd: number;
	/** 段の数 */
	steps: number;
	/** t* = 1 あたりの段の数 = L/U */
	stepsPerT: number;
};

/** tooMany: 格子の点が多すぎる、tooLong: 計算の量が多すぎる、coarse: 格子が Re に対して粗すぎる */
export type CfdPlanResult = { ok: true; plan: CfdPlan } | { ok: false; code: 'tooMany' | 'tooLong' | 'coarse' };

export function gridOf(kind: CfdKind, res: number): { nx: number; ny: number } {
	switch (kind) {
		case 'cavity': return { nx: res, ny: res };
		// 円柱: 長さ 16D・高さ 8D（閉塞率 12.5 %）、中心は入口から 4D
		case 'cylinder': return { nx: 16 * res, ny: 8 * res };
		// 翼: 長さ 4c・高さ 2c、前縁は入口から 1c
		case 'naca': return { nx: 4 * res, ny: 2 * res };
	}
}

export function planCfd(input: CfdInput): CfdPlanResult {
	const { nx, ny } = gridOf(input.kind, input.res);
	if (nx * ny > CFD_MAX_POINTS) return { ok: false, code: 'tooMany' };
	const L = input.res;
	let U = CFD_U;
	let nu = U * L / input.re;
	if (nu > NU_MAX) {
		nu = NU_MAX;
		U = nu * input.re / L;
	}
	if (nu < CFD_NU_MIN) return { ok: false, code: 'coarse' };
	const stepsPerT = L / U;
	const maxSteps = Math.floor(CFD_MAX_WORK / (nx * ny));
	let tEnd = input.tEnd;
	let steps = Math.ceil(tEnd * stepsPerT);
	if (steps > maxSteps) {
		if (input.tGiven) return { ok: false, code: 'tooLong' };
		steps = maxSteps;
		tEnd = steps / stepsPerT;
	}
	return { ok: true, plan: { nx, ny, L, U, nu, tau: 3 * nu + 0.5, tEnd, steps, stepsPerT } };
}

// ---- 形 ----

/** 翼の面（縦に厚さを足す近い形。翼弦の単位、前縁が 0・後縁が 1）。後縁を閉じる係数 −0.1036 を使う */
export function nacaThickness(t: number, x: number): number {
	const s = Math.max(0, Math.min(1, x));
	return 5 * t * (0.2969 * Math.sqrt(s) - 0.1260 * s - 0.3516 * s * s + 0.2843 * s ** 3 - 0.1036 * s ** 4);
}

export function nacaCamber(shape: NacaShape, x: number): number {
	const { m, p } = shape;
	if (m === 0) return 0;
	if (x < p) return m / (p * p) * (2 * p * x - x * x);
	return m / ((1 - p) * (1 - p)) * (1 - 2 * p + 2 * p * x - x * x);
}

type Body = {
	/** 点 (x, y)（格子の単位）が固体の中なら true */
	inside: (x: number, y: number) => boolean;
	/** 描くための輪郭（格子の単位、閉じた多角形 x0, y0, x1, y1, …） */
	outline: number[];
	/** 曲がった壁を補間するか（円柱と翼） */
	interpolate: boolean;
};

function bodyOf(input: CfdInput, plan: CfdPlan): Body | null {
	if (input.kind === 'cylinder') {
		const D = plan.L;
		const R = D / 2;
		// 渦が出始めるよう、中心を流路の真ん中から D/16 だけ上にずらす
		const cx = 4 * D;
		const cy = (plan.ny - 1) / 2 + D / 16;
		const outline: number[] = [];
		for (let k = 0; k < 64; k++) {
			const a = 2 * Math.PI * k / 64;
			outline.push(cx + R * Math.cos(a), cy + R * Math.sin(a));
		}
		// 階段の壁では Schäfer–Turek 2D-2 の形で C_L の最大が基準より 1 割ほど大きく出たので、翼と同じく補間する
		return { inside: (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= R * R, outline, interpolate: true };
	}
	if (input.kind === 'naca') {
		const shape = nacaShape(input.code);
		if (shape == null) return null;
		const c = plan.L;
		// 回す中心（4 分の 1 翼弦）は前縁から 1.25c・流路の真ん中
		const px = 1.25 * c;
		const py = (plan.ny - 1) / 2;
		const a = input.aoa * Math.PI / 180;
		const cos = Math.cos(a);
		const sin = Math.sin(a);
		// 格子 → 翼の座標（迎角が正なら後縁が下がる）
		const toFoil = (x: number, y: number): [number, number] => {
			const dx = (x - px) / c;
			const dy = (y - py) / c;
			return [cos * dx - sin * dy + 0.25, sin * dx + cos * dy];
		};
		const toGrid = (xa: number, ya: number): [number, number] => {
			const u = xa - 0.25;
			return [px + c * (cos * u + sin * ya), py + c * (-sin * u + cos * ya)];
		};
		const inside = (x: number, y: number): boolean => {
			const [xa, ya] = toFoil(x, y);
			if (xa < 0 || xa > 1) return false;
			return Math.abs(ya - nacaCamber(shape, xa)) <= nacaThickness(shape.t, xa);
		};
		const outline: number[] = [];
		const N = 60;
		// 上の面を後縁から前縁へ、下の面を前縁から後縁へ（x は余弦の間隔）
		for (let k = N; k >= 0; k--) {
			const xa = (1 - Math.cos(Math.PI * k / N)) / 2;
			outline.push(...toGrid(xa, nacaCamber(shape, xa) + nacaThickness(shape.t, xa)));
		}
		for (let k = 1; k < N; k++) {
			const xa = (1 - Math.cos(Math.PI * k / N)) / 2;
			outline.push(...toGrid(xa, nacaCamber(shape, xa) - nacaThickness(shape.t, xa)));
		}
		return { inside, outline, interpolate: true };
	}
	return null;
}

/** 流体の格子から固体の格子へ向かう線の、壁までの距離の比 q（二分法）。添字 dir * n + 格子、0 は壁に当たらない線 */
export function wallFractions(nx: number, ny: number, solid: Uint8Array, inside: (x: number, y: number) => boolean): Float32Array {
	const n = nx * ny;
	const q = new Float32Array(9 * n);
	for (let y = 0; y < ny; y++) {
		for (let x = 0; x < nx; x++) {
			const idx = y * nx + x;
			if (solid[idx] === 1) continue;
			for (let i = 1; i < 9; i++) {
				const tx = x + DIR_X[i];
				const ty = y + DIR_Y[i];
				if (tx < 0 || tx >= nx || ty < 0 || ty >= ny || solid[ty * nx + tx] !== 1) continue;
				let lo = 0;
				let hi = 1;
				for (let k = 0; k < 24; k++) {
					const mid = (lo + hi) / 2;
					if (inside(x + DIR_X[i] * mid, y + DIR_Y[i] * mid)) hi = mid;
					else lo = mid;
				}
				q[i * n + idx] = Math.max(1e-3, Math.min(1, (lo + hi) / 2));
			}
		}
	}
	return q;
}

export type CfdGeometry = {
	/** 固体の格子（1 が固体）。添字は y * nx + x */
	solid: Uint8Array;
	/** 描くための輪郭（無ければ null） */
	outline: number[] | null;
	/** 補間した bounce-back の壁までの距離の比 q（添字 dir * n + 格子。0 は補間しない） */
	q: Float32Array | null;
};

/** withWalls が false なら、壁の補間の割合（Bouzidi の q）を作らない（初めの形を描くだけのとき） */
export function buildGeometry(input: CfdInput, plan: CfdPlan, withWalls = true): CfdGeometry {
	const { nx, ny } = plan;
	const n = nx * ny;
	const solid = new Uint8Array(n);
	if (input.kind === 'cavity') return { solid, outline: null, q: null };
	const body = bodyOf(input, plan);
	if (body == null) return { solid, outline: null, q: null };
	for (let y = 0; y < ny; y++) {
		for (let x = 0; x < nx; x++) {
			if (body.inside(x, y)) solid[y * nx + x] = 1;
		}
	}
	const q = body.interpolate && withWalls ? wallFractions(nx, ny, solid, body.inside) : null;
	return { solid, outline: body.outline, q };
}

// ---- 進め方 ----

export type CfdInfo = {
	/** sketch は描いた絵（cfd-sketch.ts）。流路の題材と同じに扱う */
	kind: CfdKind | 'sketch';
	re: number;
	code: string;
	aoa: number;
	nx: number;
	ny: number;
	/** 代表長さ [格子]・代表の速さ [格子/段]・動粘度・緩和時間 */
	L: number;
	U: number;
	nu: number;
	tau: number;
	/** 終わりの t* と段の数 */
	tEnd: number;
	steps: number;
	solid: Uint8Array;
	outline: number[] | null;
	/** 描いた絵の線と形（格子の座標。fill なら中も塗りつぶす）。ほかの題材には無い */
	shapes?: { radius: number; points: [number, number][]; fill: boolean }[];
};

export type CfdSnapshot = {
	step: number;
	/** 無次元の時刻 t* = tU/L */
	t: number;
	/** 速さを代表の速さで割った値（添字 y * nx + x、固体は 0） */
	ux: Float32Array;
	uy: Float32Array;
	/** 前の様子から足した力の係数の記録（キャビティは空） */
	hist: { t: number[]; cd: number[]; cl: number[] };
	/** 密度の 1 からのずれの最大 */
	rhoDev: number;
};

export type CfdAdvance = 'running' | 'end' | 'diverged';

export type CfdRun = {
	info: CfdInfo;
	advance: (budgetMs: number, now: () => number) => CfdAdvance;
	snapshot: () => CfdSnapshot;
};

/** 発散とみなす速さ [格子/段] と密度のずれ。密度は、流し始めの音の波（流路で 0.2 ほど）が収まる t* = 2 から見る */
const DIVERGE_U = 0.3;
const DIVERGE_RHO = 0.1;
const RHO_CHECK_FROM = 2;

export function infoOf(input: CfdInput, plan: CfdPlan, geo: CfdGeometry): CfdInfo {
	return {
		kind: input.kind, re: input.re, code: input.code, aoa: input.aoa,
		nx: plan.nx, ny: plan.ny, L: plan.L, U: plan.U, nu: plan.nu, tau: plan.tau,
		tEnd: plan.tEnd, steps: plan.steps,
		solid: geo.solid, outline: geo.outline,
	};
}

/** 流す前の様子（キャビティは止まった流体、流路は一様な流れ）。計算はしない */
export function initialSnapshot(info: CfdInfo): CfdSnapshot {
	const n = info.nx * info.ny;
	const ux = new Float32Array(n);
	const uy = new Float32Array(n);
	if (info.kind !== 'cavity') {
		for (let k = 0; k < n; k++) ux[k] = info.solid[k] === 1 ? 0 : 1;
	}
	return { step: 0, t: 0, ux, uy, hist: { t: [], cd: [], cl: [] }, rhoDev: 0 };
}

/** 画面に初めの形だけを描くための情報（格子を作るが流体は解かない）。読めなければ null */
export function prepareCfd(input: CfdInput): { info: CfdInfo; snapshot: CfdSnapshot } | null {
	const p = planCfd(input);
	if (!p.ok) return null;
	const info = infoOf(input, p.plan, buildGeometry(input, p.plan, false));
	return { info, snapshot: initialSnapshot(info) };
}

export function createCfdRun(input: CfdInput): CfdRun | null {
	const p = planCfd(input);
	if (!p.ok) return null;
	const plan = p.plan;
	const geo = buildGeometry(input, plan);
	return createFlowRun(plan, infoOf(input, plan, geo), geo.q);
}

/** 決めた格子と形で流す。題材の形を作るところから先は、描いた絵の風洞（cfd-sketch.ts）も同じ */
export function createFlowRun(plan: CfdPlan, info: CfdInfo, q: Float32Array | null): CfdRun {
	const solver: LbmSolver = createLbm({
		nx: plan.nx,
		ny: plan.ny,
		nu: plan.nu,
		U: plan.U,
		mode: info.kind === 'cavity' ? 'cavity' : 'channel',
		solid: info.solid,
		q,
	});
	const histEvery = Math.max(1, Math.round(plan.stepsPerT / HIST_PER_TSTAR));
	const force = 0.5 * plan.U * plan.U * plan.L;
	let pending = { t: [] as number[], cd: [] as number[], cl: [] as number[] };
	let rhoDev = 0;
	let diverged = false;

	function advance(budgetMs: number, now: () => number): CfdAdvance {
		if (diverged) return 'diverged';
		const t0 = now();
		while (solver.step < plan.steps) {
			// 時刻を見るのは 10 段ごと（1 段は 1 ms 前後）
			for (let k = 0; k < 10 && solver.step < plan.steps; k++) {
				const s = solver.advance();
				rhoDev = s.rhoDev;
				const late = solver.step >= RHO_CHECK_FROM * plan.stepsPerT;
				if (!(s.uMax < DIVERGE_U) || !Number.isFinite(s.rhoDev) || (late && !(s.rhoDev < DIVERGE_RHO))) {
					diverged = true;
					return 'diverged';
				}
				if (info.kind !== 'cavity' && solver.step % histEvery === 0) {
					pending.t.push(solver.step / plan.stepsPerT);
					pending.cd.push(s.fx / force);
					pending.cl.push(s.fy / force);
				}
			}
			if (now() - t0 >= budgetMs) break;
		}
		return solver.step >= plan.steps ? 'end' : 'running';
	}

	function snapshot(): CfdSnapshot {
		const { ux, uy } = solver.velocity(1 / plan.U);
		const hist = pending;
		pending = { t: [], cd: [], cl: [] };
		return { step: solver.step, t: solver.step / plan.stepsPerT, ux, uy, hist, rhoDev };
	}

	return { info, advance, snapshot };
}
