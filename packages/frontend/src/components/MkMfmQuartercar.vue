<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[quartercar ms=350 mu=40 ks=20 cs=1.5 kt=200 bump=10 gd=16 v=20]: 1/4 車モデルの周波数応答、段差を越えたときの動き、粗い路面の実効値（Mech-Misskey で追加。2026.12.0-mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="quartercar" :pendingHeight="parsed.kind === 'ok' ? 645 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.result != null && sweepPlot != null">
		<span :class="$style.tabs" role="group" :aria-label="i18n.ts._mech._viewSwitch">
			<button v-for="q in QUANTITIES" :key="q" class="_button" :class="[$style.tab, quantity === q ? $style.active : null]" type="button" :aria-pressed="quantity === q" @keydown.enter.stop @click="quantity = q">{{ quantityName(q) }}</button>
		</span>
		<MkMfmPlot v-bind="sweepPlot" xLabel="f Hz" :yLabel="UNITS[quantity]" :ariaLabel="i18n.tsx._mech._quartercar.figSweep({ name: quantityName(quantity) })"/>
		<span :class="$style.note">{{ i18n.ts._mech._quartercar.legendSweep }}</span>
		<span v-if="quantity !== 'load'" :class="$style.note">{{ i18n.ts._mech._quartercar.invariant }}</span>
		<span :class="$style.info">
			<span>{{ i18n.tsx._mech._quartercar.freqs({ f1: fmt(view.result.freqs[0]), f2: fmt(view.result.freqs[1]) }) }}</span>
			<span>{{ i18n.tsx._mech._quartercar.static({ w: fmt(view.result.weight) }) }}</span>
		</span>
		<template v-if="view.result.step != null && view.stepPlot != null">
			<span :class="$style.label">{{ i18n.tsx._mech._quartercar.figStep({ h: view.bump }) }}</span>
			<MkMfmPlot v-bind="view.stepPlot" xLabel="t s" :yLabel="i18n.ts._mech._quartercar.stepAxis" :ariaLabel="i18n.tsx._mech._quartercar.figStep({ h: view.bump })"/>
			<MkMfmLegend :class="$style.legend" :items="stepLegend"/>
			<span v-if="!view.result.step.settled" :class="$style.note">{{ i18n.ts._mech._control.notSettled }}</span>
			<span :class="$style.info">
				<span v-for="(line, i) in view.stepLines" :key="i">{{ line }}</span>
			</span>
			<span v-if="view.result.bumpLift" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._quartercar.stepLift({ h: view.bump }) }}</span>
		</template>
		<span v-else :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ view.result.stepNone === 'stiff' ? i18n.ts._mech._quartercar.stiff : i18n.ts._mech._quartercar.failed }}</span>
		<template v-if="view.result.rms != null">
			<span :class="$style.label">{{ view.rmsTitle }}</span>
			<span :class="$style.info">{{ view.rmsText }}</span>
			<span v-if="view.result.rms.lift" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._quartercar.rmsLift }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._quartercar.noteRoad }}</span>
		</template>
		<span :class="$style.note">{{ i18n.ts._mech._quartercar.noteModel }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { QUARTERCAR_MAX_LENGTH, QUARTERCAR_RANGES, parseQuartercar, solveQuartercar } from '@/utility/quartercar.js';
import type { QuartercarGain, QuartercarInput, QuartercarKey, QuartercarParse, QuartercarResult, QuartercarStep } from '@/utility/quartercar.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { decadeTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（ms=・mu=・ks=・cs=・kt=・bump=・gd=・v=） */
	source: string;
}>();

type Quantity = keyof QuartercarGain;
type Plot = PlotAxes & { series: { points: [number, number][]; muted?: boolean; style?: number }[]; markers?: [number, number][] };

const QUANTITIES: readonly Quantity[] = ['accel', 'stroke', 'load'];
/** 路面の変位 1 mm あたりの単位（翻訳しない） */
const UNITS: Record<Quantity, string> = { accel: '(m/s²)/mm', stroke: 'mm/mm', load: 'N/mm' };
/** 路面の変位 1 m あたりの値を 1 mm あたりに直す倍率（ストロークは比なのでそのまま） */
const PER_MM: Record<Quantity, number> = { accel: 1e-3, stroke: 1, load: 1e-3 };
/** 周波数応答の縦軸に描く桁の数 */
const DECADES = 4;

const seen = ref(false);
const quantity = ref<Quantity>('accel');

// 読むのは軽いので先に（場所取りの高さを決めるため）。解くのは見えてから
const parsed = computed(() => parseQuartercar(props.source));

function errorText(p: Extract<QuartercarParse, { kind: 'error' }>): string {
	const key = p.key ?? '';
	switch (p.code) {
		case 'tooLong': return i18n.tsx._mech._quartercar.tooLong({ max: QUARTERCAR_MAX_LENGTH });
		case 'option': return i18n.tsx._mech._quartercar.option({ key });
		case 'missing': return i18n.tsx._mech._quartercar.missing({ key });
		case 'range': {
			if (!Object.hasOwn(QUARTERCAR_RANGES, key)) return i18n.ts._mech._quartercar.invalid;
			const s = QUARTERCAR_RANGES[key as QuartercarKey];
			return i18n.tsx._mech._quartercar.range({ key, min: String(s.min), max: String(s.max), unit: s.unit });
		}
		case 'pair': return i18n.ts._mech._quartercar.pair;
		default: return i18n.ts._mech._quartercar.invalid;
	}
}

function quantityName(q: Quantity): string {
	switch (q) {
		case 'accel': return i18n.ts._mech._quartercar.accel;
		case 'stroke': return i18n.ts._mech._quartercar.stroke;
		case 'load': return i18n.ts._mech._quartercar.load;
	}
}

function titleOf(input: QuartercarInput): string {
	return `ms = ${fmt(input.ms, 6)} kg, mu = ${fmt(input.mu, 6)} kg, ks = ${fmt(input.ks / 1000, 6)} kN/m, cs = ${fmt(input.cs / 1000, 6)} kN·s/m, kt = ${fmt(input.kt / 1000, 6)} kN/m`;
}

function stepPlotOf(step: QuartercarStep, bump: number): Plot {
	const mm = (points: [number, number][]) => points.map(([t, z]): [number, number] => [t, z * bump * 1000]);
	const body = mm(step.body);
	const wheel = mm(step.wheel);
	const axes = axesOf([body, wheel], { zero: true, xRange: [0, step.tEnd] });
	return {
		...axes,
		// 右の端の目盛りは、軸の名前と重なるので出さない
		xTicks: axes.xTicks.filter(t => t.v < 0.9 * step.tEnd),
		series: [
			{ points: [[0, bump * 1000], [step.tEnd, bump * 1000]], muted: true },
			{ points: wheel, style: 1 },
			{ points: body, style: 0 },
		],
	};
}

function stepLinesOf(r: QuartercarResult, step: QuartercarStep, bump: number): string[] {
	const lines = [i18n.tsx._mech._quartercar.stepMax({ b: fmt(step.bodyMax * bump * 1000), s: fmt(step.strokeMax * bump * 1000) })];
	// 離れるときの荷重は線形の計算では負になり意味が無いので、警告だけを出す
	if (r.liftBump == null) lines.push(i18n.ts._mech._quartercar.stepNoUnload);
	else {
		if (!r.bumpLift) {
			const n = r.weight - step.unload * bump;
			lines.push(i18n.tsx._mech._quartercar.stepLoad({ n: fmt(n), p: fmt(n / r.weight * 100, 3) }));
		}
		lines.push(i18n.tsx._mech._quartercar.liftBump({ h: fmt(r.liftBump * 1000, 3) }));
	}
	return lines;
}

const view = computed<{ error: string | null; title: string; bump: string; result: QuartercarResult | null; stepPlot: Plot | null; stepLines: string[]; rmsTitle: string; rmsText: string }>(() => {
	const none = { title: '', bump: '', result: null, stepPlot: null, stepLines: [], rmsTitle: '', rmsText: '' };
	const p = parsed.value;
	if (p.kind === 'error') return { ...none, error: errorText(p) };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const { input } = p;
	const r = solveQuartercar(input);
	if (r == null) return { ...none, error: i18n.ts._mech._quartercar.invalid };
	return {
		error: null,
		title: titleOf(input),
		bump: fmt(input.bump * 1000, 6),
		result: r,
		stepPlot: r.step != null ? stepPlotOf(r.step, input.bump) : null,
		stepLines: r.step != null ? stepLinesOf(r, r.step, input.bump) : [],
		rmsTitle: input.road != null ? i18n.tsx._mech._quartercar.rms({ gd: fmt(input.road.gd * 1e6, 6), v: fmt(input.road.v, 6), kmh: fmt(input.road.v * 3.6) }) : '',
		rmsText: r.rms != null ? i18n.tsx._mech._quartercar.rmsValues({ a: fmt(r.rms.accel), s: fmt(r.rms.stroke * 1000), n: fmt(r.rms.load), p: fmt(r.rms.load / r.weight * 100, 3) }) : '',
	};
});

/** 選んだ量の周波数応答（両対数）。値は 10 の何乗か */
const sweepPlot = computed<Plot | null>(() => {
	const r = view.value.result;
	if (r == null) return null;
	const q = quantity.value;
	const log = (v: number) => Math.log10(v * PER_MM[q]);
	const points = r.sweep.map((p): [number, number] => [Math.log10(p.f), log(p.gain[q])]);
	const ys = points.map(p => p[1]).filter(Number.isFinite);
	const hi = Math.max(...ys) + 0.15;
	const lo = Math.max(Math.min(...ys), hi - DECADES);
	const xRange: [number, number] = [points[0][0], points[points.length - 1][0]];
	return {
		xRange,
		yRange: [lo, hi],
		// 右の端の目盛りは、軸の名前と重なるので出さない
		xTicks: decadeTicks(xRange[0], xRange[1] - 0.1 * (xRange[1] - xRange[0])),
		yTicks: decadeTicks(lo, hi),
		series: [{ points }],
		markers: q === 'load' ? [] : [[Math.log10(r.invariants[q].f), log(r.invariants[q].gain)]],
	};
});

const stepLegend = [
	{ label: i18n.ts._mech._quartercar.body, style: 0 },
	{ label: i18n.ts._mech._quartercar.wheel, style: 1 },
	{ label: i18n.ts._mech._quartercar.road, muted: true },
];
</script>

<style module lang="scss">
.tabs {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
}

.tab {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.active {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
}

.label {
	font-size: 85%;
	overflow-wrap: anywhere;
}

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

.warn {
	font-size: 85%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
