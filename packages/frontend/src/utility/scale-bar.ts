/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 絵に描く長さの物差しと、色の帯の目盛り（Mech-Misskey で追加。mech.2。粒子法の工房と CAE で使う。2026-12-16 のユーザーの要望）

/**
 * 物差しの長さを、1・2・5 × 10ⁿ の切りのよい値から選ぶ。maxM [m] 以下で一番長いもの。
 * 表示は mm（1 mm 未満は µm、1 m 以上は m）
 */
export function niceLength(maxM: number): { m: number; label: string } | null {
	if (!(maxM > 0) || !Number.isFinite(maxM)) return null;
	const e = Math.floor(Math.log10(maxM));
	let best = 0;
	for (const k of [e - 1, e]) {
		for (const f of [1, 2, 5]) {
			const v = f * 10 ** k;
			if (v <= maxM * (1 + 1e-9) && v > best) best = v;
		}
	}
	if (!(best > 0)) return null;
	return { m: best, label: lengthLabel(best) };
}

function trim(v: number): string {
	return Number(v.toPrecision(3)).toString();
}

export function lengthLabel(m: number): string {
	if (m >= 1) return `${trim(m)} m`;
	if (m >= 1e-3) return `${trim(m * 1e3)} mm`;
	return `${trim(m * 1e6)} µm`;
}

/** 色の帯の目盛り（0 から max までを、切りのよい刻みで 3〜6 本） */
export function niceTicks(max: number): number[] {
	if (!(max > 0) || !Number.isFinite(max)) return [0];
	const raw = max / 4;
	const e = Math.floor(Math.log10(raw));
	const base = 10 ** e;
	const step = [1, 2, 2.5, 5, 10].map(f => f * base).find(s => max / s <= 5) ?? 10 * base;
	const ticks: number[] = [];
	for (let k = 0; k * step <= max * (1 + 1e-9); k++) ticks.push(Number((k * step).toPrecision(12)));
	return ticks;
}

/** lo〜hi の範囲の、切りのよい目盛り（3〜6 本。範囲の端は含めない） */
export function rangeTicks(lo: number, hi: number): number[] {
	if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) return [];
	const raw = (hi - lo) / 4;
	const base = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 2.5, 5, 10].map(f => f * base).find(s => (hi - lo) / s <= 5) ?? 10 * base;
	const ticks: number[] = [];
	for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9 * step; v += step) ticks.push(Number(v.toPrecision(12)));
	return ticks;
}

/** 値に合った単位の倍率と名前（応力・圧力 [Pa] は kPa・MPa・GPa、速さはそのまま m/s） */
export function pressureUnit(maxPa: number): { div: number; unit: string } {
	if (maxPa >= 1e9) return { div: 1e9, unit: 'GPa' };
	if (maxPa >= 1e6) return { div: 1e6, unit: 'MPa' };
	if (maxPa >= 1e3) return { div: 1e3, unit: 'kPa' };
	return { div: 1, unit: 'Pa' };
}
