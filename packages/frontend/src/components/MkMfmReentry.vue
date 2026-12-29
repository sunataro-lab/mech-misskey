<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[reentry v=7 gamma=30 beta=500]: 再突入の減速と加熱。Allen–Eggers の解析解と、点質量の数値解を重ねる（Mech-Misskey で追加。mech.13） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="reentry" :pendingHeight="input != null ? 250 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.axes != null && view.r != null">
		<span :class="$style.modes" role="group" :aria-label="i18n.ts._mech._viewSwitch">
			<button v-for="m in MODES" :key="m" class="_button" :class="[$style.modeButton, mode === m ? $style.active : null]" type="button" :aria-pressed="mode === m" @keydown.enter.stop @click="mode = m">{{ modeLabel(m) }}</button>
		</span>
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="view.markers" :xLabel="view.xLabel" yLabel="h km" :ariaLabel="i18n.ts._mech._reentry.plot"/>
		<MkMfmLegend :class="$style.legend" :items="legend"/>
		<span :class="$style.info">
			<span>{{ maxDecelText(view.r) }}</span>
			<span>{{ i18n.tsx._mech._reentry.maxHeat({ q: fmt(view.r.maxHeat.q / 1e6), h: fmt(view.r.maxHeat.h / 1000) }) }}</span>
			<template v-if="analytic != null">
				<span v-if="!analytic.above.decel">{{ i18n.tsx._mech._reentry.analyticDecel({ g: fmt(analytic.ae.maxDecel / G0), h: fmt(analytic.ae.yMaxDecel / 1000), v: fmt(analytic.ae.vMaxDecel / 1000) }) }}</span>
				<span v-else>{{ i18n.ts._mech._reentry.analyticDecelAbove }}</span>
				<span v-if="!analytic.above.heat">{{ i18n.tsx._mech._reentry.analyticHeat({ q: fmt(analytic.ae.maxHeat / 1e6), h: fmt(analytic.ae.yMaxHeat / 1000) }) }}</span>
				<span v-else>{{ i18n.ts._mech._reentry.analyticHeatAbove }}</span>
			</template>
		</span>
		<span :class="view.warn ? $style.warn : $style.end"><i v-if="view.warn" class="ti ti-alert-triangle"></i> {{ view.end }}</span>
		<span v-if="!hasAnalytic" :class="$style.note">{{ i18n.ts._mech._reentry.liftNote }}</span>
		<span v-else :class="$style.note">{{ i18n.ts._mech._reentry.noteAnalytic }}</span>
		<span :class="$style.note">{{ i18n.tsx._mech._reentry.noteNumeric({ H: fmt(REENTRY_EXT_SCALE / 1000, 2) }) }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._reentry.noteHeat }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { G0 } from '@/utility/aerospace.js';
import {
	REENTRY_ANALYTIC_SAMPLES,
	REENTRY_EXT_SCALE,
	REENTRY_MAX_LENGTH,
	REENTRY_MAX_STEPS,
	REENTRY_RANGES,
	REENTRY_TIME_LIMIT_MS,
	ReentryError,
	allenEggers,
	analyticPeakAbove,
	parseReentry,
	solveReentry,
} from '@/utility/reentry.js';
import type { AllenEggers, ReentryInput, ReentryResult } from '@/utility/reentry.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（v=・gamma=・beta= か m=・cd=・A=・rn=・h0=・ld=・H=） */
	source: string;
}>();

const MODES = ['velocity', 'decel', 'heat'] as const;
type Mode = typeof MODES[number];

const seen = ref(false);
const mode = ref<Mode>('velocity');

// 読むのは 1 回だけ（解くのは見えてから）
let input: ReentryInput | null = null;
let parseError: string | null = null;
try {
	input = parseReentry(props.source);
} catch (err) {
	parseError = errorText(err);
}

function errorText(err: unknown): string {
	const t = i18n.ts._mech._reentry;
	const tsx = i18n.tsx._mech._reentry;
	if (!(err instanceof ReentryError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: REENTRY_MAX_LENGTH });
		case 'syntax': return t.invalid;
		case 'option': return tsx.option({ name: err.detail });
		case 'range': {
			if (!Object.hasOwn(REENTRY_RANGES, err.detail)) return t.invalid;
			const r: { min: number; max: number; open?: boolean } = REENTRY_RANGES[err.detail as keyof typeof REENTRY_RANGES];
			return r.open === true
				? tsx.rangeOpen({ name: err.detail, min: fmt(r.min), max: fmt(r.max) })
				: tsx.range({ name: err.detail, min: fmt(r.min), max: fmt(r.max) });
		}
		case 'mass': return t.mass;
		case 'betaRange': return tsx.betaRange({ beta: fmt(Number(err.detail)), min: fmt(REENTRY_RANGES.beta.min), max: fmt(REENTRY_RANGES.beta.max) });
		default: return t.invalid;
	}
}

function modeLabel(m: Mode): string {
	const t = i18n.ts._mech._reentry;
	// 揚力があるとき、数値解の a は抗力と揚力を合わせた空力の加速度なので、名前を変える
	const decel = input != null && input.ld > 0 ? t.decelAero : t.decel;
	return m === 'velocity' ? t.velocity : m === 'decel' ? decel : t.heat;
}

function maxDecelText(r: ReentryResult): string {
	const args = { g: fmt(r.maxDecel.a / G0), h: fmt(r.maxDecel.h / 1000) };
	return input != null && input.ld > 0 ? i18n.tsx._mech._reentry.maxAero(args) : i18n.tsx._mech._reentry.maxDecel(args);
}

// 揚力が無いときだけ解析解を重ねる
const hasAnalytic = input != null && input.ld === 0;

const legend = hasAnalytic
	? [{ label: i18n.ts._mech._reentry.numeric, style: 0 }, { label: i18n.ts._mech._reentry.analytic, style: 1 }]
	: [{ label: i18n.ts._mech._reentry.numeric, style: 0 }];

// 解析解と、その点（高度 0〜h0 を等間隔に）。数値解と同じく見えてから 1 回だけ計算する
const analytic = computed<{ ae: AllenEggers; above: { decel: boolean; heat: boolean }; points: { h: number; v: number; a: number; q: number }[] } | null>(() => {
	if (input == null || !hasAnalytic || !seen.value) return null;
	const ae = allenEggers(input.v, input.gamma, input.beta, input.H, input.rn);
	const points: { h: number; v: number; a: number; q: number }[] = [];
	for (let i = 0; i <= REENTRY_ANALYTIC_SAMPLES; i++) {
		const h = input.h0 * i / REENTRY_ANALYTIC_SAMPLES;
		points.push({ h, ...ae.at(h) });
	}
	// 最大点が入口の高度より上なら、値は文に出さない（線は描く）
	return { ae, above: analyticPeakAbove(ae, input.h0), points };
});

// 解くのは見えてから 1 回だけ（表示の切り替えでは解き直さない）
const solved = computed<ReentryResult | null>(() => {
	if (input == null || !seen.value) return null;
	return solveReentry(input);
});

function endText(r: ReentryResult): { text: string; warn: boolean } {
	const tsx = i18n.tsx._mech._reentry;
	const e = r.end;
	const h = fmt(e.h / 1000);
	switch (r.stop) {
		case 'ground': return { text: tsx.endGround({ t: fmt(e.t), v: fmt(e.v), s: fmt(e.s / 1000) }), warn: false };
		case 'stopped': return { text: tsx.endStopped({ t: fmt(e.t), h }), warn: false };
		case 'skip': return { text: tsx.endSkip({ t: fmt(e.t), v: fmt(e.v / 1000) }), warn: false };
		case 'steps': return { text: tsx.endSteps({ max: REENTRY_MAX_STEPS, h }), warn: true };
		case 'time': return { text: tsx.endTime({ ms: REENTRY_TIME_LIMIT_MS, h }), warn: true };
		case 'diverged': return { text: tsx.endDiverged({ h }), warn: true };
	}
}

const view = computed(() => {
	const none = {
		title: '',
		axes: null as PlotAxes | null,
		series: [] as { points: [number, number][]; style: number }[],
		markers: [] as [number, number][],
		xLabel: '',
		end: '',
		warn: false,
		r: null as ReentryResult | null,
	};
	if (input == null) return { ...none, error: parseError ?? i18n.ts._mech._reentry.invalid };
	const r = solved.value;
	if (r == null) return { ...none, error: null };
	const title = input.ld > 0
		? i18n.tsx._mech._reentry.titleLift({ v: fmt(input.v / 1000), gamma: fmt(input.gammaDeg), beta: fmt(input.beta), ld: fmt(input.ld) })
		: i18n.tsx._mech._reentry.title({ v: fmt(input.v / 1000), gamma: fmt(input.gammaDeg), beta: fmt(input.beta) });
	// 横軸の値（速度 km/s・減速度 g・加熱率 MW/m²）
	const xOf = (p: { v: number; a: number; q: number }): number =>
		mode.value === 'velocity' ? p.v / 1000 : mode.value === 'decel' ? p.a / G0 : p.q / 1e6;
	const series: { points: [number, number][]; style: number }[] = [
		{ points: r.points.map(p => [xOf(p), p.h / 1000] as [number, number]), style: 0 },
	];
	const an = analytic.value;
	if (an != null) series.push({ points: an.points.map(p => [xOf(p), p.h / 1000] as [number, number]), style: 1 });
	let xMax = 0;
	for (const s of series) for (const [x] of s.points) if (Number.isFinite(x)) xMax = Math.max(xMax, x);
	const xRange = niceRange(0, xMax > 0 ? xMax : 1);
	xRange[0] = 0;
	const yRange: [number, number] = [0, input.h0 / 1000];
	const axes: PlotAxes = { xRange, yRange, xTicks: niceTicks(xRange[0], xRange[1], 5), yTicks: niceTicks(yRange[0], yRange[1], 4) };
	const markers: [number, number][] = mode.value === 'decel'
		? [[r.maxDecel.a / G0, r.maxDecel.h / 1000]]
		: mode.value === 'heat' ? [[r.maxHeat.q / 1e6, r.maxHeat.h / 1000]] : [];
	// 減速度の軸は、揚力があるときは空力の加速度の名前にする（単位は g）
	const xLabel = mode.value === 'velocity' ? 'V km/s' : mode.value === 'decel' ? 'a g' : 'q MW/m²';
	const end = endText(r);
	return { error: null, title, axes, series, markers, xLabel, end: end.text, warn: end.warn, r };
});
</script>

<style module lang="scss">
.modes {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-bottom: 4px;
}

.modeButton {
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

.legend {
	font-size: 75%;
	margin: 2px 0;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.end {
	font-size: 80%;
}

.warn {
	font-size: 80%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 80%;
	opacity: 0.7;
}
</style>
