/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 描いた絵のまわりの流れの、格子と条件の決め方（Mech-Misskey で追加）。解くのは cfd-sketch.ts
// 絵は、流れの高さの 3 割ほど（とても横に長い絵は、幅が流路の 45 % まで）に合わせて置く。流速は、ほかの題材の半分の 0.05 にする
// （0.1 では、とがった形や細い線が流し始めに壊れた）

import { strokesBox } from '@/utility/sketch.js';
import type { Pt, Stroke } from '@/utility/sketch.js';

/** 選べるレイノルズ数。並びはリンクの形の一部 */
export const SKETCH_RES = [50, 100, 200] as const;
export type SketchRe = typeof SKETCH_RES[number];

/** 格子の細かさ（流れの向きの格子の数。縦は半分） */
export const SKETCH_GRIDS = { normal: 128, fine: 256 } as const;
export type SketchGrid = keyof typeof SKETCH_GRIDS;

export type SketchFlowInput = {
	kind: 'sketch';
	strokes: Stroke[];
	re: SketchRe;
	grid: SketchGrid;
};

/** 格子の単位での流速 */
export const SKETCH_U = 0.05;
/** 代表長さ（絵の高さの上限）の、流れの高さに対する比 */
export const SKETCH_HEIGHT = 0.3125;
/** 絵の幅の上限の、流れの長さに対する比 */
const MAX_WIDTH = 0.45;
/** 線の太さの半分の下限 [格子]。1.5 格子あれば、斜めの線でも格子のすき間から流れが漏れない */
const MIN_RADIUS = 0.75;
/** 終わりの t* = tU/L（計算の量の上限に収まるよう縮む） */
export const SKETCH_T_END = 40;

/** 格子の座標に直した線。fill なら囲んだ中も塗りつぶす（縁にも radius の太さを付け、細い所がすき間から漏れないようにする） */
export type GridStroke = { radius: number; points: Pt[]; fill: boolean };

/** 絵を格子の座標に直す（y は上向き）。絵が無ければ null */
export function placeSketch(strokes: readonly Stroke[], nx: number, ny: number): GridStroke[] | null {
	const box = strokesBox(strokes);
	if (box == null) return null;
	const w = Math.max(box.x1 - box.x0, 1e-6);
	const h = Math.max(box.y1 - box.y0, 1e-6);
	const scale = Math.min(SKETCH_HEIGHT * ny / h, MAX_WIDTH * nx / w);
	// 長い絵は入口に寄せて、うしろの流れを見る所を残す
	const left = nx * (0.22 - 0.1 * Math.min(1, w * scale / (MAX_WIDTH * nx)));
	// 上下対称の絵でも渦が始まるよう、真ん中から少し上にずらす（ほかの題材の円柱と同じ考え方）
	const cy = (ny - 1) / 2 + ny / 64;
	const mid = (box.y0 + box.y1) / 2;
	return strokes.map(({ width, points }) => ({
		fill: width === 0,
		radius: Math.max(MIN_RADIUS, width * scale / 2),
		points: points.map(([x, y]): Pt => [left + (x - box.x0) * scale, cy - (y - mid) * scale]),
	}));
}
