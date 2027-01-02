/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 描いた絵のまわりの流れ（Mech-Misskey で追加）。芯は cfd-lbm.ts（格子ボルツマン法 D2Q9・MRT）、進め方は cfd-cases.ts の題材と同じ。
// 形が粗く、線も太らせているので、抗力や揚力の値は出さない（流れの見え方を楽しむもの）

import { CFD_MAX_WORK, createFlowRun, initialSnapshot, wallFractions } from '@/utility/cfd-cases.js';
import type { CfdInfo, CfdPlan, CfdRun, CfdSnapshot } from '@/utility/cfd-cases.js';
import { SKETCH_GRIDS, SKETCH_HEIGHT, SKETCH_RES, SKETCH_T_END, SKETCH_U, placeSketch } from '@/utility/cfd-sketch-plan.js';
import type { GridStroke, SketchFlowInput } from '@/utility/cfd-sketch-plan.js';
import { insideRing, segmentDistance, validStrokes } from '@/utility/sketch.js';

/** 画面から Worker に来たものも、ここで確かめる */
export function validSketchFlow(v: unknown): SketchFlowInput | null {
	if (typeof v !== 'object' || v == null) return null;
	const { kind, strokes, re, grid } = v as Record<string, unknown>;
	if (kind !== 'sketch' || !validStrokes(strokes)) return null;
	if (!(SKETCH_RES as readonly unknown[]).includes(re) || typeof grid !== 'string' || !Object.hasOwn(SKETCH_GRIDS, grid)) return null;
	return { kind, strokes, re: re as SketchFlowInput['re'], grid: grid as SketchFlowInput['grid'] };
}

export function planSketch(input: SketchFlowInput): CfdPlan {
	const nx = SKETCH_GRIDS[input.grid];
	const ny = nx / 2;
	const L = SKETCH_HEIGHT * ny;
	const U = SKETCH_U;
	const nu = U * L / input.re;
	const stepsPerT = L / U;
	const steps = Math.min(Math.floor(CFD_MAX_WORK / (nx * ny)), Math.ceil(SKETCH_T_END * stepsPerT));
	return { nx, ny, L, U, nu, tau: 3 * nu + 0.5, tEnd: steps / stepsPerT, steps, stepsPerT };
}

/** 点（格子の座標）が絵の中か。線ごとの範囲で先に落として速くする */
export function insideSketch(shapes: readonly GridStroke[]): (x: number, y: number) => boolean {
	const boxes = shapes.map(({ radius, points }) => {
		const xs = points.map(p => p[0]);
		const ys = points.map(p => p[1]);
		return [Math.min(...xs) - radius, Math.min(...ys) - radius, Math.max(...xs) + radius, Math.max(...ys) + radius];
	});
	return (x, y) => shapes.some(({ radius, points, fill }, k) => {
		const b = boxes[k];
		if (x < b[0] || y < b[1] || x > b[2] || y > b[3]) return false;
		if (fill && insideRing(x, y, points)) return true;
		if (points.length === 1) return Math.hypot(x - points[0][0], y - points[0][1]) <= radius;
		for (let i = 1; i < points.length; i++) {
			if (segmentDistance(x, y, points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]) <= radius) return true;
		}
		const last = points[points.length - 1];
		return fill && segmentDistance(x, y, last[0], last[1], points[0][0], points[0][1]) <= radius;
	});
}

function setup(input: SketchFlowInput, withWalls: boolean): { plan: CfdPlan; info: CfdInfo; q: Float32Array | null } | null {
	const plan = planSketch(input);
	const { nx, ny } = plan;
	const shapes = placeSketch(input.strokes, nx, ny);
	if (shapes == null) return null;
	const inside = insideSketch(shapes);
	const solid = new Uint8Array(nx * ny);
	let count = 0;
	for (let y = 0; y < ny; y++) {
		for (let x = 0; x < nx; x++) {
			if (!inside(x, y)) continue;
			solid[y * nx + x] = 1;
			count++;
		}
	}
	if (count === 0) return null;
	return {
		plan,
		q: withWalls ? wallFractions(nx, ny, solid, inside) : null,
		info: {
			kind: 'sketch', re: input.re, code: '', aoa: 0,
			nx, ny, L: plan.L, U: plan.U, nu: plan.nu, tau: plan.tau, tEnd: plan.tEnd, steps: plan.steps,
			solid, outline: null, shapes,
		},
	};
}

/** 初めの様子だけ（流体は解かない）。絵が細かすぎて格子に残らなければ null */
export function prepareSketch(input: SketchFlowInput): { info: CfdInfo; snapshot: CfdSnapshot } | null {
	const s = setup(input, false);
	return s != null ? { info: s.info, snapshot: initialSnapshot(s.info) } : null;
}

export function createSketchRun(input: SketchFlowInput): CfdRun | null {
	const s = setup(input, true);
	return s != null ? createFlowRun(s.plan, s.info, s.q) : null;
}
