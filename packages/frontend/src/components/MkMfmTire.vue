<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[tire Fz=4000 C=60 mu=0.9 Fx=0,1500,3000]: タイヤの滑り角と横力の線図と、摩擦円（Mech-Misskey で追加。2026.12.0-mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="tire" :pendingHeight="parsed.kind === 'ok' ? 480 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.plots != null">
		<MkMfmPlot v-bind="view.plots.slip" xLabel="α °" :yLabel="`Fy ${view.plots.unit}`" :ariaLabel="i18n.ts._mech._tire.figSlip"/>
		<MkMfmLegend :class="$style.legend" :items="view.plots.legend"/>
		<MkMfmPlot v-bind="view.plots.circle" :xLabel="`Fx ${view.plots.unit}`" :yLabel="`Fy ${view.plots.unit}`" :ariaLabel="i18n.ts._mech._tire.figCircle"/>
		<span :class="$style.info">
			<span v-for="(line, i) in view.lines" :key="i">{{ line }}</span>
		</span>
		<span :class="$style.note">{{ i18n.ts._mech._tire.noteCircle }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._tire.noteModel }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { TIRE_MAX_FX, TIRE_MAX_LENGTH, TIRE_RANGES, frictionArc, parseTire, solveTire } from '@/utility/tire.js';
import type { TireInput, TireKey, TireParse, TireResult } from '@/utility/tire.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（Fz=・C=・mu=・Fx=） */
	source: string;
}>();

const seen = ref(false);

type Series = { points: [number, number][]; muted?: boolean; style?: number };
type Plots = {
	/** 力の単位。大きなタイヤでは kN にする */
	unit: string;
	slip: PlotAxes & { series: Series[] };
	circle: PlotAxes & { series: Series[]; markers: [number, number][] };
	legend: { label: string; style: number; muted: boolean }[];
};

/** MkMfmPlot の図の枠の横と縦の比。摩擦円が円に見えるように、軸の範囲をこの比に合わせる */
const PLOT_ASPECT = 260 / 120;
const DEG = 180 / Math.PI;

// 読むのは軽いので先に（場所取りの高さを決めるため）。解くのは見えてから
const parsed = computed(() => parseTire(props.source));

function errorText(p: Extract<TireParse, { kind: 'error' }>): string {
	const key = p.key ?? '';
	switch (p.code) {
		case 'tooLong': return i18n.tsx._mech._tire.tooLong({ max: TIRE_MAX_LENGTH });
		case 'option': return i18n.tsx._mech._tire.option({ key });
		case 'missing': return i18n.tsx._mech._tire.missing({ key });
		case 'range': {
			if (!Object.hasOwn(TIRE_RANGES, key)) return i18n.ts._mech._tire.invalid;
			const s = TIRE_RANGES[key as TireKey];
			return i18n.tsx._mech._tire.range({ key, min: String(s.min), max: String(s.max), unit: s.unit === '' ? '' : ` ${s.unit}` });
		}
		case 'count': return i18n.tsx._mech._tire.count({ max: TIRE_MAX_FX });
		case 'limit': return i18n.tsx._mech._tire.limit({ limit: fmt(p.value ?? 0) });
		default: return i18n.ts._mech._tire.invalid;
	}
}

/** i 番目の線の形。線の形は 4 つなので、5 本目は薄い実線にする */
function lineStyle(i: number): { style: number; muted: boolean } {
	return i < 4 ? { style: i, muted: false } : { style: 0, muted: true };
}

function plotsOf(r: TireResult): Plots {
	const k = r.limit >= 1e4 ? 1e-3 : 1;
	const top = 1.1 * r.limit * k;
	const side = top * PLOT_ASPECT / 2;
	const yRange: [number, number] = [0, top];
	const yTicks = niceTicks(0, top, 4);
	const deg = r.alphaMax * DEG;
	return {
		unit: k === 1 ? 'N' : 'kN',
		slip: {
			xRange: [0, deg],
			yRange,
			// 右の端の目盛りは、軸の名前と重なるので出さない（下の図も同じ）
			xTicks: niceTicks(0, deg, 5).filter(t => t.v < 0.9 * deg),
			yTicks,
			series: r.curves.map((c, i) => ({ points: c.points.map((p): [number, number] => [p[0] * DEG, p[1] * k]), ...lineStyle(i) })),
		},
		circle: {
			xRange: [-side, side],
			yRange,
			xTicks: niceTicks(-side, side, 5).filter(t => t.v < 0.8 * side),
			yTicks,
			series: [
				{ points: frictionArc(r.limit * k), muted: true },
				...r.curves.map((c, i): Series => ({ points: [[c.fx * k, 0], [c.fx * k, c.fMax * k]], ...lineStyle(i) })),
			],
			markers: r.curves.map((c): [number, number] => [c.fx * k, c.fMax * k]),
		},
		legend: r.curves.map((c, i) => ({ label: `Fx = ${fmt(c.fx, 6)} N`, ...lineStyle(i) })),
	};
}

function linesOf(input: TireInput, r: TireResult): string[] {
	return [
		i18n.tsx._mech._tire.limitValue({ f: fmt(r.limit) }),
		i18n.tsx._mech._tire.power({ c: fmt(input.C, 6), d: fmt(input.C * 1000 / DEG) }),
		...r.curves.map(c => i18n.tsx._mech._tire.line({ fx: fmt(c.fx, 6), fy: fmt(c.fMax), a: fmt(c.slide * DEG, 3) })),
	];
}

const view = computed<{ error: string | null; title: string; plots: Plots | null; lines: string[] }>(() => {
	const none = { title: '', plots: null, lines: [] };
	const p = parsed.value;
	if (p.kind === 'error') return { ...none, error: errorText(p) };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const r = solveTire(p.input);
	return {
		error: null,
		title: `Fz = ${fmt(p.input.Fz, 6)} N, C = ${fmt(p.input.C, 6)} kN/rad, μ = ${fmt(p.input.mu, 6)}`,
		plots: plotsOf(r),
		lines: linesOf(p.input, r),
	};
});
</script>

<style module lang="scss">
.legend {
	font-size: 80%;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.9;
	overflow-wrap: anywhere;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
