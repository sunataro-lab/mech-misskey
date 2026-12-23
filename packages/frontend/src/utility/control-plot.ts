/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 制御の図（$[bode] / $[step] / $[pid]）の軸と目盛り（Mech-Misskey で追加）

export type Tick = { v: number; label: string };

/** 線形の軸の、きりのよい目盛り（1・2・5 の 10 のべき倍） */
export function niceTicks(min: number, max: number, count = 5): Tick[] {
	if (!(max > min)) return [{ v: min, label: formatTick(min) }];
	const rough = (max - min) / count;
	const pow = 10 ** Math.floor(Math.log10(rough));
	const step = [1, 2, 5, 10].map(m => m * pow).find(s => s >= rough) ?? 10 * pow;
	const ticks: Tick[] = [];
	for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) {
		// 0 の近くの −0.0000001 などを 0 にそろえる
		const clean = Math.abs(v) < step * 1e-9 ? 0 : v;
		ticks.push({ v: clean, label: formatTick(clean) });
		if (ticks.length > 20) break;
	}
	return ticks;
}

/** 刻みの決まった目盛り（ゲインの 20 dB、位相の 45° など）。max 個を超えるなら、刻みを 2 倍ずつ粗くする */
export function stepTicks(min: number, max: number, step: number, count = 7): Tick[] {
	let d = step;
	while (Math.floor(max / d + 1e-9) - Math.ceil(min / d - 1e-9) + 1 > count) d *= 2;
	const ticks: Tick[] = [];
	for (let k = Math.ceil(min / d - 1e-9); k * d <= max + d * 1e-9; k++) ticks.push({ v: k * d + 0, label: String(k * d + 0) });
	return ticks;
}

/** 範囲をきりのよい値に広げる（目盛りの刻みの倍数に丸める） */
export function niceRange(min: number, max: number, step?: number): [number, number] {
	if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
	if (max - min < 1e-12) {
		const pad = Math.max(Math.abs(max) * 0.1, 1e-3);
		return [min - pad, max + pad];
	}
	if (step != null) return [Math.floor(min / step) * step, Math.ceil(max / step) * step];
	const pad = (max - min) * 0.08;
	return [min - pad, max + pad];
}

/** 対数の軸（値は 10 の何乗か）の目盛り。1 桁ごと */
export function decadeTicks(lo: number, hi: number): Tick[] {
	const ticks: Tick[] = [];
	const every = hi - lo > 6 ? 2 : 1;
	for (let e = Math.ceil(lo); e <= Math.floor(hi); e += every) {
		ticks.push({ v: e, label: Math.abs(e) <= 3 ? Number((10 ** e).toPrecision(1)).toString() : `1e${e}` });
	}
	return ticks;
}

export function formatTick(v: number): string {
	if (v === 0) return '0';
	const abs = Math.abs(v);
	if (abs >= 1e4 || abs < 1e-3) return v.toExponential(0);
	return Number(v.toPrecision(3)).toString();
}

/** グラフの系列の線の形（MkMfmPlot の viewBox の単位。0 実線・1 破線・2 点線・3 一点鎖線）。mech.11 で足した */
export const SERIES_DASH: readonly (string | undefined)[] = [undefined, '4 2', '1 1.6', '5 1.5 1 1.5'];
