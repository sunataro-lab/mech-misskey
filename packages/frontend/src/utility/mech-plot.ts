/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.5 のグラフ（MkMfmPlot）の軸を、点の並びから決める（Mech-Misskey で追加）

import { niceRange, niceTicks } from '@/utility/control-plot.js';
import type { Tick } from '@/utility/control-plot.js';

export type PlotAxes = { xRange: [number, number]; yRange: [number, number]; xTicks: Tick[]; yTicks: Tick[] };

/** 点の並び（いくつでも）の範囲に合う軸。zero なら y の範囲に 0 を含める */
export function axesOf(series: [number, number][][], opts: { zero?: boolean; xRange?: [number, number] } = {}): PlotAxes {
	let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
	for (const s of series) {
		for (const [x, y] of s) {
			if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
			x0 = Math.min(x0, x); x1 = Math.max(x1, x);
			y0 = Math.min(y0, y); y1 = Math.max(y1, y);
		}
	}
	if (opts.zero) { y0 = Math.min(y0, 0); y1 = Math.max(y1, 0); }
	const xRange: [number, number] = opts.xRange ?? (x1 > x0 ? [x0, x1] : niceRange(x0, x1));
	const yRange = niceRange(y0, y1);
	return { xRange, yRange, xTicks: niceTicks(xRange[0], xRange[1], 5), yTicks: niceTicks(yRange[0], yRange[1], 4) };
}
