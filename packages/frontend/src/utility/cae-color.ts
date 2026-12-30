/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// CAE の結果のカラーコンターの配色（Mech-Misskey で追加）。2 次元と 3 次元で同じものを使う

/** 小さい値から大きい値へ（青 → 水色 → 緑 → 黄 → 赤） */
const STOPS = [[48, 18, 200], [30, 150, 230], [60, 200, 100], [240, 210, 40], [220, 40, 30]] as const;

/** 0〜1 の値の色（sRGB の 0〜255） */
export function caeRgb(t: number): [number, number, number] {
	const x = Math.max(0, Math.min(1, t)) * (STOPS.length - 1);
	const i = Math.min(STOPS.length - 2, Math.floor(x));
	const f = x - i;
	return STOPS[i].map((v, k) => Math.round(v + (STOPS[i + 1][k] - v) * f)) as [number, number, number];
}

export function caeColor(t: number): string {
	return `rgb(${caeRgb(t).join()})`;
}

/** カラーバーの CSS */
export const CAE_GRADIENT = `linear-gradient(to right, ${STOPS.map(c => `rgb(${c.join(', ')})`).join(', ')})`;
