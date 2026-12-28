/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 点を引っ張って決める翼型（/mech-glider の「自分の翼」。Mech-Misskey で追加）
// 形は CST（class / shape function transformation）の 3 次: y(x) = √x (1 − x) Σ Aᵢ Bᵢ(x)（Bᵢ は 3 次のバーンスタイン多項式、i = 0〜3）。
// 片面の 4 点の高さから、係数 A₀〜A₃ が 1 つに決まる。√x (1 − x) が、丸い前縁と閉じた後縁を受け持つ。
// 考え方は Kulfan の方法（NACA 翼型のクラス関数 N1 = 0.5、N2 = 1.0）。
// 座標は panel.ts と同じで、翼弦の長さを 1 とし、前縁が (0, 0)、後縁が (1, 0)。

import type { Point } from '@/utility/naca4.js';
import { DEFAULT_PANELS, selfIntersects } from '@/utility/panel.js';

/** 引っ張る点の x（上面と下面で同じ。いちばん前の点が前縁の丸みを決める） */
export const HANDLE_X = [0.05, 0.3, 0.6, 0.85] as const;
/** 点の高さの範囲と刻み（翼弦に対する比） */
export const UPPER_RANGE = { min: -0.05, max: 0.25, step: 0.001 } as const;
export const LOWER_RANGE = { min: -0.25, max: 0.1, step: 0.001 } as const;
/** 飛ばせる最大の厚みの範囲（翼弦に対する比） */
export const THICKNESS_RANGE = { min: 0.04, max: 0.3 } as const;
/** 前縁の係数の下限。片面の前縁の丸みの半径は A₀² / 2（翼弦に対する比）なので、0.02 で翼弦の 0.02% */
const MIN_NOSE = 0.02;
/** 後縁の角の開き（A₃ の差 = 上下の面の傾きの差）の下限 */
const MIN_TAIL = 0.01;

export type FourPoints = readonly [number, number, number, number];

/** NACA 2412 の上面と下面の高さを、4 つの x で読んで 0.1% に丸めた値 */
export const DEFAULT_UPPER: FourPoints = [0.041, 0.079, 0.063, 0.029];
export const DEFAULT_LOWER: FourPoints = [-0.03, -0.041, -0.028, -0.011];

export type WingSection = {
	/** CST の係数（上面・下面） */
	upper: FourPoints;
	lower: FourPoints;
};

/** 飛ばせない形の理由。cross: 上下が交わる、nose: 前縁が裏返るかとがりすぎる、thin / thick: 厚みが範囲の外、tail: 後縁の近くで上下が入れ替わる */
export type SectionProblem = 'cross' | 'nose' | 'thin' | 'thick' | 'tail';

export type SectionMeasure = {
	/** 最大の厚みと、その位置 */
	thickness: number;
	thicknessAt: number;
	/** キャンバー線の、翼弦からのいちばん大きなずれ（下に反っていれば負） */
	camber: number;
	camberAt: number;
	/** 断面積（翼弦² に対する比） */
	area: number;
	/** 断面の輪郭の長さ（翼弦に対する比） */
	perimeter: number;
};

function classFunction(x: number): number {
	return Math.sqrt(x) * (1 - x);
}

function bernstein(x: number): [number, number, number, number] {
	const u = 1 - x;
	return [u * u * u, 3 * x * u * u, 3 * x * x * u, x * x * x];
}

/** 4 つの点（x は HANDLE_X）の高さから、係数を連立 1 次方程式で出す */
export function cstCoefficients(heights: FourPoints): FourPoints {
	const m = HANDLE_X.map((x, i) => [...bernstein(x), heights[i] / classFunction(x)]);
	for (let col = 0; col < 4; col++) {
		// 行列は x が 4 つとも違えば正則。バーンスタイン多項式の行列なので、並べ替えなしで消去できる（主小行列式が正）
		for (let row = 0; row < 4; row++) {
			if (row === col) continue;
			const k = m[row][col] / m[col][col];
			for (let c = col; c < 5; c++) m[row][c] -= k * m[col][c];
		}
	}
	return [m[0][4] / m[0][0], m[1][4] / m[1][1], m[2][4] / m[2][2], m[3][4] / m[3][3]];
}

/** 係数から、位置 x の高さ */
export function cstHeight(a: FourPoints, x: number): number {
	const b = bernstein(x);
	return classFunction(x) * (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
}

export function sectionFromPoints(upper: FourPoints, lower: FourPoints): WingSection {
	return { upper: cstCoefficients(upper), lower: cstCoefficients(lower) };
}

/** 輪郭の点。panel.ts の panelNodes と同じ並び（後縁 → 下面 → 前縁 → 上面 → 後縁）で、x は余弦の間隔 */
export function sectionNodes(s: WingSection, panels = DEFAULT_PANELS): Point[] {
	const half = Math.round(panels / 2);
	const nodes: Point[] = [];
	const at = (i: number) => (1 - Math.cos(Math.PI * i / half)) / 2;
	for (let i = half; i > 0; i--) nodes.push([at(i), i === half ? 0 : cstHeight(s.lower, at(i))]);
	nodes.push([0, 0]);
	for (let i = 1; i <= half; i++) nodes.push([at(i), i === half ? 0 : cstHeight(s.upper, at(i))]);
	return nodes;
}

/** 測る点の数（余弦の間隔。前縁と後縁の近くを細かく） */
const SAMPLES = 200;

/** いちばん大きい所を、前後の点と合わせた放物線の頂点で読む */
function peak(xs: number[], ys: number[], k: number): { x: number; y: number } {
	if (k <= 0 || k >= ys.length - 1) return { x: xs[k], y: ys[k] };
	const [x0, x1, x2] = [xs[k - 1], xs[k], xs[k + 1]];
	const d0 = (ys[k] - ys[k - 1]) / (x1 - x0);
	const d1 = (ys[k + 1] - ys[k]) / (x2 - x1);
	const c = (d1 - d0) / (x2 - x0);
	if (c === 0) return { x: x1, y: ys[k] };
	// 頂点は、y = y0 + d0 (x − x0) + c (x − x0)(x − x1) の傾きが 0 の所
	const x = (x0 + x1) / 2 - d0 / (2 * c);
	return { x, y: ys[k - 1] + d0 * (x - x0) + c * (x - x0) * (x - x1) };
}

export function measureSection(s: WingSection): SectionMeasure {
	const xs: number[] = [];
	const t: number[] = [];
	const c: number[] = [];
	let area = 0;
	let perimeter = 0;
	let prev: [number, number, number] | null = null;
	let kt = 0;
	let kc = 0;
	for (let i = 0; i <= SAMPLES; i++) {
		const x = (1 - Math.cos(Math.PI * i / SAMPLES)) / 2;
		const yu = cstHeight(s.upper, x);
		const yl = cstHeight(s.lower, x);
		xs.push(x);
		t.push(yu - yl);
		c.push((yu + yl) / 2);
		if (t[i] > t[kt]) kt = i;
		if (Math.abs(c[i]) > Math.abs(c[kc])) kc = i;
		if (prev != null) {
			area += (yu - yl + prev[1] - prev[2]) / 2 * (x - prev[0]);
			perimeter += Math.hypot(x - prev[0], yu - prev[1]) + Math.hypot(x - prev[0], yl - prev[2]);
		}
		prev = [x, yu, yl];
	}
	const pt = peak(xs, t, kt);
	const pc = peak(xs, c, kc);
	return { thickness: pt.y, thicknessAt: pt.x, camber: pc.y, camberAt: pc.x, area, perimeter };
}

/** 飛ばせない形なら、その理由。飛ばせるなら null */
export function sectionProblem(s: WingSection, m: SectionMeasure = measureSection(s)): SectionProblem | null {
	if (s.upper[0] < MIN_NOSE || s.lower[0] > -MIN_NOSE) return 'nose';
	if (s.upper[3] - s.lower[3] < MIN_TAIL) return 'tail';
	for (let i = 1; i < SAMPLES; i++) {
		const x = (1 - Math.cos(Math.PI * i / SAMPLES)) / 2;
		if (cstHeight(s.upper, x) <= cstHeight(s.lower, x)) return x > HANDLE_X[3] ? 'tail' : 'cross';
	}
	if (!(m.thickness >= THICKNESS_RANGE.min)) return 'thin';
	if (m.thickness > THICKNESS_RANGE.max) return 'thick';
	if (selfIntersects(sectionNodes(s))) return 'cross';
	return null;
}
