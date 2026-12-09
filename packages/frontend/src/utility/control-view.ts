/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 制御の図（$[bode] / $[step] / $[pid]）の部品で共通に使うもの（Mech-Misskey で追加）

import { onUnmounted, ref } from 'vue';
import type { StepResult, TransferFunction } from '@/utility/control.js';
import type { Tick } from '@/utility/control-plot.js';
import { ControlError, formatNumber, formatPoly } from '@/utility/control.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

export function controlErrorMessage(err: unknown): string {
	if (err instanceof ControlError) {
		switch (err.code) {
			case 'degree': return i18n.ts._mech._control.degree;
			case 'improper': return i18n.ts._mech._control.improper;
			case 'zeroDenominator': return i18n.ts._mech._control.zeroDenominator;
			case 'tooHeavy': return i18n.ts._mech._control.tooHeavy;
			default: return i18n.ts._mech._control.invalid;
		}
	}
	return i18n.ts._mech._control.invalid;
}

/** `(s + 1) / (s^2 + 2s + 10)` の形の表示 */
export function formatTf(tf: TransferFunction): string {
	const num = formatPoly(tf.num);
	const den = formatPoly(tf.den);
	if (den === '1') return num;
	const wrap = (s: string, poly: number[]) => poly.filter(c => c !== 0).length > 1 ? `(${s})` : s;
	return `${wrap(num, tf.num)} / ${wrap(den, tf.den)}`;
}

export function formatWithUnit(v: number | null, unit: string): string {
	return v == null ? i18n.ts._mech._control.none : `${formatNumber(v)}${unit}`;
}

export type StepPlot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][] }[];
	hlines: number[];
};

/** ステップ応答のグラフの軸。最終値の線と 0 を必ず入れる。発散したものは ±(最終値の 3 倍か 3) で切る */
export function stepPlot(result: StepResult, tEnd: number): StepPlot {
	const ys = result.points.map(([, y]) => y);
	const ref = result.finalValue ?? 1;
	let lo = Math.min(0, ref, ...ys);
	let hi = Math.max(0, ref, ...ys);
	const cap = Math.max(3, Math.abs(ref) * 3);
	lo = Math.max(lo, -cap);
	hi = Math.min(hi, cap);
	const yRange = niceRange(lo, hi);
	return {
		xRange: [0, tEnd],
		yRange,
		xTicks: niceTicks(0, tEnd, 5),
		yTicks: niceTicks(yRange[0], yRange[1], 4),
		series: [{ points: result.points }],
		hlines: result.finalValue != null ? [result.finalValue] : [],
	};
}

/** アニメーションを減らす設定か（UI・MFM のどちらかを切っているか、OS で動きを減らしている） */
export function reduceMotion(): boolean {
	return !prefer.s.animation || !prefer.s.animatedMfm || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 線を描き進める。play() で 0 から 1 まで duration ミリ秒かけて進む。
 * progress が null のときは全部描く（最初と、動きを減らす設定のとき）。
 */
export function useDrawProgress(duration = 1500) {
	const progress = ref<number | null>(null);
	let raf: number | null = null;

	function stop() {
		if (raf != null) window.cancelAnimationFrame(raf);
		raf = null;
	}

	function play() {
		stop();
		if (reduceMotion()) {
			progress.value = null;
			return;
		}
		const start = performance.now();
		const tick = (now: number) => {
			const p = Math.min(1, (now - start) / duration);
			progress.value = p >= 1 ? null : p;
			raf = p >= 1 ? null : window.requestAnimationFrame(tick);
		};
		progress.value = 0;
		raf = window.requestAnimationFrame(tick);
	}

	onUnmounted(stop);
	return { progress, play };
}
