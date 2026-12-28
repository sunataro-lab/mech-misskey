/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 翼型の渦パネル法（Mech-Misskey で追加。MFM の $[windtunnel …] と /mech-glider のゲームの共通の芯）
// NACA 4 桁の番号からも、輪郭の点（solveNodes）からも解ける。
// 強さが線形に変わる渦のパネル（Kuethe & Chow の形）で、非粘性・非圧縮の 2 次元の流れを解く。
// 座標は翼弦の長さを 1 とし、前縁が (0, 0)、後縁が (1, 0)。速さは一様流の速さ V∞ で割った値。
// 非粘性なので、抗力は出ず、失速もしない。抗力と失速は下の「簡易のモデル」で別に足す（画面ではそう書いて区別する）。

import type { Naca4Params, Point } from '@/utility/naca4.js';
import { naca4Shape } from '@/utility/naca4.js';

/** パネルの数の既定値（上面・下面で半分ずつ。前縁と後縁の近くを細かく） */
export const DEFAULT_PANELS = 80;
/** パネルの数の上限（連立方程式の大きさの上限） */
export const MAX_PANELS = 200;

/** 輪郭の点から解いた結果 */
export type PanelSolution = {
	/** パネルの端の点（N + 1 個）。後縁 → 下面 → 前縁 → 上面 → 後縁の順（時計回り）で、最初と最後は同じ点 */
	nodes: Point[];
	/** パネルの中点（N 個。ここで流れが面を通り抜けない条件を課す） */
	mid: Point[];
	/** パネルの向き（端の点 j → j+1 の角度） */
	theta: number[];
	/** パネルの長さ */
	len: number[];
	/** 渦の強さ γ / (2π V∞)（端の点ごと、N + 1 個）の、迎角 0（cos の側）と 90°（sin の側）の分。迎角 α では cos α · c + sin α · s */
	gammaCos: number[];
	gammaSin: number[];
	/** 面に沿った速さ（パネルの中点ごと）の cos α と sin α の側 */
	vtCos: number[];
	vtSin: number[];
	/** 揚力 0 の迎角 [rad]（パネル法の値） */
	alphaZeroLift: number;
};

/** NACA 4 桁の翼型を解いた結果 */
export type AirfoilSolution = PanelSolution & { params: Naca4Params };

/** 失速と抗力の目安に使う厚みとキャンバー（どちらも翼弦に対する比） */
export type AirfoilThickness = Pick<Naca4Params, 't' | 'm'>;

export type SurfaceResult = {
	/** 圧力係数（パネルの中点ごと） */
	cp: number[];
	/** 揚力係数（圧力を面で積んだ値） */
	cl: number;
	/** 揚力係数（循環からクッタ・ジューコフスキーの定理で出した値。cl と近いはず） */
	clCirculation: number;
	/** 前縁から 1/4 翼弦の点のまわりのモーメント係数（頭上げが正） */
	cm: number;
	/** 上面・下面の Cp の分布（前縁 → 後縁。x は翼弦の位置） */
	upper: Point[];
	lower: Point[];
};

//#region パネルの影響係数

type Influence = { cn1: number; cn2: number; ct1: number; ct2: number };

/**
 * パネル j（始点 (xj, yj)、向き thetaJ、長さ sj）の渦が、点 (xi, yi) に作る速さの係数。
 * 速さを向き thetaI の接線（cos, sin）と法線（−sin, cos）に分けたもので、
 * 渦の強さがパネルの始点で γj、終点で γj+1 のとき、法線の速さ = cn1 · γj + cn2 · γj+1（接線も同じ）。
 */
function influence(xi: number, yi: number, thetaI: number, xj: number, yj: number, thetaJ: number, sj: number): Influence {
	const dx = xi - xj;
	const dy = yi - yj;
	const cosJ = Math.cos(thetaJ);
	const sinJ = Math.sin(thetaJ);
	const a = -dx * cosJ - dy * sinJ;
	const b = dx * dx + dy * dy;
	const c = Math.sin(thetaI - thetaJ);
	const d = Math.cos(thetaI - thetaJ);
	const ee = dx * sinJ - dy * cosJ;
	const f = Math.log(1 + sj * (sj + 2 * a) / b);
	const g = Math.atan2(ee * sj, b + a * sj);
	const p = dx * Math.sin(thetaI - 2 * thetaJ) + dy * Math.cos(thetaI - 2 * thetaJ);
	const q = dx * Math.cos(thetaI - 2 * thetaJ) - dy * Math.sin(thetaI - 2 * thetaJ);
	const cn2 = d + 0.5 * q * f / sj - (a * c + d * ee) * g / sj;
	const cn1 = 0.5 * d * f + c * g - cn2;
	const ct2 = c + 0.5 * p * f / sj + (a * d - c * ee) * g / sj;
	const ct1 = 0.5 * c * f - d * g - ct2;
	return { cn1, cn2, ct1, ct2 };
}

//#endregion

//#region 連立方程式

/** 部分ピボットつきのガウスの消去法。右辺を複数まとめて解く（a と rhs は書き換える） */
function solveLinear(a: number[][], rhs: number[][]): number[][] {
	const n = a.length;
	for (let col = 0; col < n; col++) {
		let pivot = col;
		for (let r = col + 1; r < n; r++) {
			if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
		}
		if (Math.abs(a[pivot][col]) < 1e-14) throw new Error('singular');
		[a[col], a[pivot]] = [a[pivot], a[col]];
		for (const b of rhs) [b[col], b[pivot]] = [b[pivot], b[col]];
		for (let r = col + 1; r < n; r++) {
			const k = a[r][col] / a[col][col];
			if (k === 0) continue;
			for (let c = col; c < n; c++) a[r][c] -= k * a[col][c];
			for (const b of rhs) b[r] -= k * b[col];
		}
	}
	return rhs.map(b => {
		const x = new Array<number>(n).fill(0);
		for (let r = n - 1; r >= 0; r--) {
			let s = b[r];
			for (let c = r + 1; c < n; c++) s -= a[r][c] * x[c];
			x[r] = s / a[r][r];
		}
		return x;
	});
}

//#endregion

/** パネルの端の点。後縁 → 下面 → 前縁 → 上面 → 後縁（時計回り） */
export function panelNodes(params: Naca4Params, panels = DEFAULT_PANELS): Point[] {
	const half = Math.round(Math.min(Math.max(panels, 8), MAX_PANELS) / 2);
	const shape = naca4Shape(params, half + 1);
	const nodes: Point[] = [...shape.lower].reverse().concat(shape.upper.slice(1));
	// 後縁は上下とも厚み 0（係数 −0.1036 で閉じる）なので、最初と最後をちょうど同じ点にそろえる
	nodes[nodes.length - 1] = [nodes[0][0], nodes[0][1]];
	return nodes;
}

/** NACA 4 桁の翼型を解く */
export function solveAirfoil(params: Naca4Params, panels = DEFAULT_PANELS): AirfoilSolution {
	return { params, ...solveNodes(panelNodes(params, panels)) };
}

/**
 * 輪郭の点（panelNodes と同じ並び。後縁 → 下面 → 前縁 → 上面 → 後縁）から解く。
 * 迎角によらない部分（迎角 0 と 90° の 2 つの解）を出しておき、迎角ごとの値は足し合わせで出す
 * （渦の強さも速さも迎角の cos と sin について線形なので）。
 */
export function solveNodes(nodes: Point[]): PanelSolution {
	const n = nodes.length - 1;
	const mid: Point[] = [];
	const theta: number[] = [];
	const len: number[] = [];
	for (let j = 0; j < n; j++) {
		const [x1, y1] = nodes[j];
		const [x2, y2] = nodes[j + 1];
		mid.push([(x1 + x2) / 2, (y1 + y2) / 2]);
		theta.push(Math.atan2(y2 - y1, x2 - x1));
		len.push(Math.hypot(x2 - x1, y2 - y1));
	}

	// an: 法線の速さの係数（面を通り抜けない条件）、at: 接線の速さの係数（面の上の速さ）。どちらも N 行 × (N + 1) 列
	const an: number[][] = [];
	const at: number[][] = [];
	for (let i = 0; i < n; i++) {
		const rowN = new Array<number>(n + 1).fill(0);
		const rowT = new Array<number>(n + 1).fill(0);
		for (let j = 0; j < n; j++) {
			let k: Influence;
			if (i === j) {
				// 自分のパネルの中点での値（極限）
				k = { cn1: -1, cn2: 1, ct1: Math.PI / 2, ct2: Math.PI / 2 };
			} else {
				k = influence(mid[i][0], mid[i][1], theta[i], nodes[j][0], nodes[j][1], theta[j], len[j]);
			}
			rowN[j] += k.cn1;
			rowN[j + 1] += k.cn2;
			rowT[j] += k.ct1;
			rowT[j + 1] += k.ct2;
		}
		an.push(rowN);
		at.push(rowT);
	}

	// 右辺: 一様流 (cos α, sin α) の法線の成分を打ち消す。sin(θi − α) = sin θi · cos α − cos θi · sin α
	const a = an.map(row => [...row]);
	const rhsCos = theta.map(t => Math.sin(t));
	const rhsSin = theta.map(t => -Math.cos(t));
	// クッタの条件: 後縁で上下の渦の強さが打ち消し合う（γ1 + γN+1 = 0）
	const kutta = new Array<number>(n + 1).fill(0);
	kutta[0] = 1;
	kutta[n] = 1;
	a.push(kutta);
	rhsCos.push(0);
	rhsSin.push(0);
	const [gammaCos, gammaSin] = solveLinear(a, [rhsCos, rhsSin]);

	const vtCos = at.map((row, i) => Math.cos(theta[i]) + row.reduce((s, v, j) => s + v * gammaCos[j], 0));
	const vtSin = at.map((row, i) => Math.sin(theta[i]) + row.reduce((s, v, j) => s + v * gammaSin[j], 0));

	// 揚力 0 の迎角: 循環が 0 になる α（循環は cos α · Γc + sin α · Γs）
	const gc = circulation(gammaCos, len);
	const gs = circulation(gammaSin, len);
	const alphaZeroLift = Math.atan2(-gc, gs);

	return { nodes, mid, theta, len, gammaCos, gammaSin, vtCos, vtSin, alphaZeroLift };
}

/**
 * 輪郭（閉じた折れ線。最初と最後は同じ点）が自分と交わるか。隣り合わないパネルどうしが交わるものを探す。
 * 厚くキャンバーが前寄りの番号（9199 など）は、上面と下面が前縁の近くで入れ替わる（mech.5 の D）
 */
export function selfIntersects(nodes: Point[]): boolean {
	const n = nodes.length - 1;
	const orient = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
	for (let i = 0; i < n; i++) {
		const a = nodes[i]; const b = nodes[i + 1];
		for (let j = i + 2; j < n; j++) {
			if (i === 0 && j === n - 1) continue; // 後縁で隣り合う
			const c = nodes[j]; const d = nodes[j + 1];
			const d1 = orient(a, b, c); const d2 = orient(a, b, d);
			const d3 = orient(c, d, a); const d4 = orient(c, d, b);
			if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
		}
	}
	return false;
}

/**
 * 解けるものだけ解く。輪郭が自分と交わる・連立方程式が解けない・値が有限でないときは null（mech.5 の D。
 * 風洞とグライダーが、意味のない Cl や、ありえない記録を出さないように）
 */
export function trySolveAirfoil(params: Naca4Params, panels = DEFAULT_PANELS): AirfoilSolution | null {
	const sol = trySolveNodes(panelNodes(params, panels));
	return sol == null ? null : { params, ...sol };
}

/** 輪郭の点から、解けるものだけ解く */
export function trySolveNodes(nodes: Point[]): PanelSolution | null {
	if (selfIntersects(nodes)) return null;
	let sol: PanelSolution;
	try {
		sol = solveNodes(nodes);
	} catch {
		return null;
	}
	const finite = (xs: number[]) => xs.every(Number.isFinite);
	if (!finite(sol.gammaCos) || !finite(sol.gammaSin) || !finite(sol.vtCos) || !finite(sol.vtSin) || !Number.isFinite(sol.alphaZeroLift)) return null;
	return sol;
}

/** 循環 Γ / (2π V∞ c)（渦の強さをパネルに沿って積む） */
function circulation(gamma: number[], len: number[]): number {
	let s = 0;
	for (let j = 0; j < len.length; j++) s += (gamma[j] + gamma[j + 1]) / 2 * len[j];
	return s;
}

/** 迎角 alpha [rad] での面の上の圧力と、揚力・モーメントの係数 */
export function surfaceAt(sol: PanelSolution, alpha: number): SurfaceResult {
	const ca = Math.cos(alpha);
	const sa = Math.sin(alpha);
	const n = sol.mid.length;
	const cp: number[] = [];
	// 力（動圧と翼弦で割った値）。外向きの法線は時計回りの並びでは (−sin θ, cos θ)
	let fx = 0;
	let fy = 0;
	let m = 0;
	for (let i = 0; i < n; i++) {
		const vt = ca * sol.vtCos[i] + sa * sol.vtSin[i];
		const c = 1 - vt * vt;
		cp.push(c);
		const px = c * Math.sin(sol.theta[i]) * sol.len[i];
		const py = -c * Math.cos(sol.theta[i]) * sol.len[i];
		fx += px;
		fy += py;
		// 1/4 翼弦の点のまわり。反時計回りが数学の正で、頭上げ（前縁が上がる向き）は時計回りなので符号を反す
		m -= (sol.mid[i][0] - 0.25) * py - sol.mid[i][1] * px;
	}
	const cl = fy * ca - fx * sa;
	// 時計回りに並べた渦の強さが正のとき、循環は時計回り（揚力が上向き）
	const gamma = sol.gammaCos.map((g, j) => ca * g + sa * sol.gammaSin[j]);
	const clCirculation = 4 * Math.PI * circulation(gamma, sol.len);

	// 前縁（x が最小の端の点）で下面と上面に分ける
	let le = 0;
	for (let j = 1; j < sol.nodes.length; j++) if (sol.nodes[j][0] < sol.nodes[le][0]) le = j;
	const lower: Point[] = [];
	const upper: Point[] = [];
	for (let i = 0; i < n; i++) {
		if (i < le) lower.push([sol.mid[i][0], cp[i]]);
		else upper.push([sol.mid[i][0], cp[i]]);
	}
	lower.reverse();
	return { cp, cl, clCirculation, cm: m, upper, lower };
}

//#region 翼のまわりの流れ

/** 点が翼の中にあるか（端の点を結んだ多角形で判定する） */
export function insideAirfoil(sol: PanelSolution, x: number, y: number): boolean {
	let inside = false;
	const pts = sol.nodes;
	for (let i = 0, j = pts.length - 2; i < pts.length - 1; j = i++) {
		const [xi, yi] = pts[i];
		const [xj, yj] = pts[j];
		if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

/** パネルの向きの三角関数（流れの場を出すたびに 80 パネル × 6 回の三角関数を呼ばないよう、解ごとに 1 回だけ出す） */
type PanelTrig = { cos: Float64Array; sin: Float64Array; cos2: Float64Array; sin2: Float64Array };
const panelTrigCache = new WeakMap<PanelSolution, PanelTrig>();

function panelTrig(sol: PanelSolution): PanelTrig {
	let t = panelTrigCache.get(sol);
	if (t != null) return t;
	const n = sol.theta.length;
	t = { cos: new Float64Array(n), sin: new Float64Array(n), cos2: new Float64Array(n), sin2: new Float64Array(n) };
	for (let j = 0; j < n; j++) {
		t.cos[j] = Math.cos(sol.theta[j]);
		t.sin[j] = Math.sin(sol.theta[j]);
		t.cos2[j] = Math.cos(2 * sol.theta[j]);
		t.sin2[j] = Math.sin(2 * sol.theta[j]);
	}
	panelTrigCache.set(sol, t);
	return t;
}

/** 翼の外の点 (x, y) での速さの、cos α と sin α の側（u と v）。翼の座標で */
export function velocityBasis(sol: PanelSolution, x: number, y: number): { uc: number; vc: number; us: number; vs: number } {
	// 接線の向きを 0（x 軸）にすると、接線の成分が u、法線 (−sin 0, cos 0) = (0, 1) の成分が v になる。
	// influence(x, y, 0, …) と同じ式で、θI = 0 を入れて三角関数を前もって出した値に置き換えたもの
	let uc = 1;
	let vc = 0;
	let us = 0;
	let vs = 1;
	const n = sol.mid.length;
	const tr = panelTrig(sol);
	for (let j = 0; j < n; j++) {
		const sj = sol.len[j];
		const dx = x - sol.nodes[j][0];
		const dy = y - sol.nodes[j][1];
		const cosJ = tr.cos[j];
		const sinJ = tr.sin[j];
		const a = -dx * cosJ - dy * sinJ;
		const b = dx * dx + dy * dy;
		const c = -sinJ; // sin(0 − θJ)
		const d = cosJ; // cos(0 − θJ)
		const ee = dx * sinJ - dy * cosJ;
		const f = Math.log(1 + sj * (sj + 2 * a) / b);
		const g = Math.atan2(ee * sj, b + a * sj);
		const p = -dx * tr.sin2[j] + dy * tr.cos2[j]; // dx·sin(−2θJ) + dy·cos(−2θJ)
		const q = dx * tr.cos2[j] + dy * tr.sin2[j]; // dx·cos(−2θJ) − dy·sin(−2θJ)
		const cn2 = d + 0.5 * q * f / sj - (a * c + d * ee) * g / sj;
		const cn1 = 0.5 * d * f + c * g - cn2;
		const ct2 = c + 0.5 * p * f / sj + (a * d - c * ee) * g / sj;
		const ct1 = 0.5 * c * f - d * g - ct2;
		if (!Number.isFinite(cn1 + cn2 + ct1 + ct2)) continue;
		uc += ct1 * sol.gammaCos[j] + ct2 * sol.gammaCos[j + 1];
		vc += cn1 * sol.gammaCos[j] + cn2 * sol.gammaCos[j + 1];
		us += ct1 * sol.gammaSin[j] + ct2 * sol.gammaSin[j + 1];
		vs += cn1 * sol.gammaSin[j] + cn2 * sol.gammaSin[j + 1];
	}
	return { uc, vc, us, vs };
}

/** 迎角 alpha [rad] での、点 (x, y) の速さ（翼の座標で） */
export function velocityAt(sol: PanelSolution, alpha: number, x: number, y: number): Point {
	const b = velocityBasis(sol, x, y);
	const ca = Math.cos(alpha);
	const sa = Math.sin(alpha);
	return [ca * b.uc + sa * b.us, ca * b.vc + sa * b.vs];
}

/** 格子の上に出しておいた速さ（粒子を動かすたびに全部のパネルを足さないように） */
export type FlowField = {
	x0: number;
	y0: number;
	step: number;
	nx: number;
	ny: number;
	uc: Float32Array;
	vc: Float32Array;
	us: Float32Array;
	vs: Float32Array;
	/** 1 なら翼の中（その格子の点は使わない） */
	inside: Uint8Array;
};

/** 作りかけの格子。fillFlowField で行ごとに埋める */
export type FlowFieldBuilder = { sol: PanelSolution; field: FlowField; row: number };

export function startFlowField(sol: PanelSolution, x0: number, x1: number, y0: number, y1: number, step: number): FlowFieldBuilder {
	const nx = Math.floor((x1 - x0) / step) + 1;
	const ny = Math.floor((y1 - y0) / step) + 1;
	const size = nx * ny;
	return {
		sol,
		row: 0,
		field: {
			x0, y0, step, nx, ny,
			uc: new Float32Array(size),
			vc: new Float32Array(size),
			us: new Float32Array(size),
			vs: new Float32Array(size),
			inside: new Uint8Array(size),
		},
	};
}

/** 格子を行ごとに埋める。maxMs を過ぎたら止める（主スレッドを長く止めない）。全部埋まったら true */
export function fillFlowField(bd: FlowFieldBuilder, maxMs = Infinity, now: () => number = () => performance.now()): boolean {
	const { sol, field } = bd;
	const t0 = maxMs === Infinity ? 0 : now();
	while (bd.row < field.ny) {
		const iy = bd.row++;
		for (let ix = 0; ix < field.nx; ix++) {
			const k = iy * field.nx + ix;
			const x = field.x0 + ix * field.step;
			const y = field.y0 + iy * field.step;
			if (insideAirfoil(sol, x, y)) {
				field.inside[k] = 1;
				continue;
			}
			const b = velocityBasis(sol, x, y);
			field.uc[k] = b.uc;
			field.vc[k] = b.vc;
			field.us[k] = b.us;
			field.vs[k] = b.vs;
		}
		if (maxMs !== Infinity && now() - t0 > maxMs) break;
	}
	return bd.row >= field.ny;
}

/** 範囲 [x0, x1] × [y0, y1] を間隔 step の格子にして、速さを出しておく（翼の座標で） */
export function flowField(sol: PanelSolution, x0: number, x1: number, y0: number, y1: number, step: number): FlowField {
	const bd = startFlowField(sol, x0, x1, y0, y1, step);
	fillFlowField(bd);
	return bd.field;
}

/** 格子から速さを補間して読む。範囲の外か、まわりの格子の点に翼の中のものがあれば null */
export function sampleField(field: FlowField, ca: number, sa: number, x: number, y: number): Point | null {
	const fx = (x - field.x0) / field.step;
	const fy = (y - field.y0) / field.step;
	const ix = Math.floor(fx);
	const iy = Math.floor(fy);
	if (ix < 0 || iy < 0 || ix >= field.nx - 1 || iy >= field.ny - 1) return null;
	const tx = fx - ix;
	const ty = fy - iy;
	const k00 = iy * field.nx + ix;
	const k10 = k00 + 1;
	const k01 = k00 + field.nx;
	const k11 = k01 + 1;
	if (field.inside[k00] || field.inside[k10] || field.inside[k01] || field.inside[k11]) return null;
	const w00 = (1 - tx) * (1 - ty);
	const w10 = tx * (1 - ty);
	const w01 = (1 - tx) * ty;
	const w11 = tx * ty;
	const lerp = (arr: Float32Array) => arr[k00] * w00 + arr[k10] * w10 + arr[k01] * w01 + arr[k11] * w11;
	return [ca * lerp(field.uc) + sa * lerp(field.us), ca * lerp(field.vc) + sa * lerp(field.vs)];
}

//#endregion

//#region 簡易のモデル（失速と抗力。パネル法では出ないので、目安の式で足す）

const DEG = Math.PI / 180;

export type SimpleAero = {
	/** 揚力係数（失速の手前はパネル法の値、先は簡易のモデル） */
	cl: number;
	/** 抗力係数（簡易のモデル。2 次元の翼型だけの分） */
	cd: number;
	/** 失速の先（簡易のモデルの範囲）か */
	stalled: boolean;
};

/**
 * 失速する迎角 [rad]（揚力 0 の迎角から測った値）。目安の式で、厚いほど・キャンバーが大きいほど遅く失速する。
 * NACA 0012 で約 14°、2412 で約 16°（どちらも揚力 0 の迎角から）。8°〜18° に収める。
 */
export function stallAngle(shape: AirfoilThickness): number {
	const deg = 6 + 70 * shape.t + 100 * shape.m;
	return Math.min(18, Math.max(8, deg)) * DEG;
}

/** はく離していないときの、翼型だけの抗力係数（目安の式。Cd0 + k · Cl²） */
export function attachedDrag(shape: AirfoilThickness, cl: number): number {
	const cd0 = 0.004 + 0.02 * shape.t;
	const kDrag = 0.008;
	return cd0 + kDrag * cl * cl;
}

/**
 * 迎角 alpha [rad] での揚力係数と抗力係数（簡易のモデル）。
 * 失速の手前: 揚力はパネル法（cl の傾きと揚力 0 の迎角）、抗力は Cd0 + k · Cl²。
 * 失速の先: 揚力は最大の値から指数で落ちて平板の 2 sin α cos α に近づき、抗力は平板の 2 sin² α に近づく。
 */
export function simpleAero(sol: AirfoilSolution, alpha: number): SimpleAero {
	return simpleAeroOf(sol, sol.params, alpha);
}

/** 厚みとキャンバーを別に渡す形の simpleAero（NACA でない輪郭のため） */
export function simpleAeroOf(sol: PanelSolution, shape: AirfoilThickness, alpha: number): SimpleAero {
	const a0 = sol.alphaZeroLift;
	const as = stallAngle(shape);
	const ae = alpha - a0;
	const panelCl = (a: number) => surfaceAt(sol, a).cl;
	if (Math.abs(ae) <= as) {
		const cl = panelCl(alpha);
		return { cl, cd: attachedDrag(shape, cl), stalled: false };
	}
	const sign = Math.sign(ae);
	const clMax = panelCl(a0 + sign * as);
	const over = Math.abs(ae) - as;
	const decay = Math.exp(-over / (3 * DEG));
	const flatCl = 2 * Math.sin(alpha) * Math.cos(alpha);
	// 落ちたあとは最大の値の 6 割を下限にしつつ、深い迎角では平板の値に移る
	const blend = Math.min(1, over / (25 * DEG));
	const stalledCl = clMax * (0.6 + 0.4 * decay);
	const cl = (1 - blend) * stalledCl + blend * flatCl;
	const attachedCd = attachedDrag(shape, clMax);
	const flatCd = 2 * Math.sin(alpha) ** 2;
	const cd = Math.max(attachedCd + 0.15 * (1 - decay), flatCd);
	return { cl, cd, stalled: true };
}

//#endregion
