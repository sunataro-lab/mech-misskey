<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[windturbine B=3 R=40 tsr=7 naca=4412]: 風車の出力係数・推力係数と周速比の線図、翼に沿った誘導係数と迎角（Mech-Misskey で追加。2026.12.0-mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="windturbine" :pendingHeight="parsed.kind === 'ok' ? 670 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.input != null && view.result != null && performancePlot != null && spanPlot != null">
		<span :class="$style.modes" role="group" :aria-label="i18n.ts._mech._viewSwitch">
			<button class="_button" :class="[$style.modeButton, performance === 'cp' ? $style.active : null]" type="button" :aria-pressed="performance === 'cp'" @keydown.enter.stop @click="performance = 'cp'">{{ i18n.ts._mech._windturbine.cp }}</button>
			<button class="_button" :class="[$style.modeButton, performance === 'ct' ? $style.active : null]" type="button" :aria-pressed="performance === 'ct'" @keydown.enter.stop @click="performance = 'ct'">{{ i18n.ts._mech._windturbine.ct }}</button>
		</span>
		<MkMfmPlot
			v-bind="performancePlot"
			:xLabel="i18n.ts._mech._windturbine.tsrAxis"
			:yLabel="performance === 'cp' ? 'Cp' : 'Ct'"
			:ariaLabel="performance === 'cp' ? i18n.ts._mech._windturbine.figCp : i18n.ts._mech._windturbine.figCt"
		/>
		<MkMfmLegend :class="$style.legend" :items="legend"/>
		<span :class="$style.info">
			<span><b>{{ i18n.tsx._mech._windturbine.atTsr({ tsr: fmt(view.input.tsr) }) }}</b>: Cp = {{ fmt(view.result.cp, 3) }}{{ i18n.ts._mech._punct.sep }}Ct = {{ fmt(view.result.ct, 3) }}</span>
			<span v-if="view.result.cp > 0">{{ i18n.tsx._mech._windturbine.ofIdeal({ ideal: fmt(view.result.ideal, 3), percent: (view.result.cp / view.result.ideal * 100).toFixed(1) }) }}</span>
			<span v-if="view.result.max != null">{{ i18n.tsx._mech._windturbine.max({ cp: fmt(view.result.max.cp, 3), tsr: fmt(view.result.max.tsr, 3) }) }}</span>
			<template v-if="view.result.wind != null && view.input.V != null">
				<span><b>{{ i18n.tsx._mech._windturbine.atWind({ v: fmt(view.input.V) }) }}</b>: {{ i18n.tsx._mech._windturbine.power({ p: watt(view.result.wind.power) }) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.tsx._mech._windturbine.thrust({ t: newton(view.result.wind.thrust) }) }}</span>
				<span>{{ i18n.tsx._mech._windturbine.speed({ n: fmt(view.result.wind.rpm), u: fmt(view.result.wind.tipSpeed) }) }}</span>
			</template>
			<span v-else>{{ i18n.ts._mech._windturbine.addWind }}</span>
		</span>
		<span v-if="view.result.cp <= 0" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._windturbine.noPower }}</span>
		<span v-if="view.result.tooWide" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._windturbine.tooWide }}</span>
		<span v-else-if="view.result.overlap" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._windturbine.overlap }}</span>
		<span v-if="view.result.wind != null && view.result.wind.mach > 0.7" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._windturbine.mach({ m: fmt(view.result.wind.mach, 2) }) }}</span>
		<span :class="$style.modes" role="group" :aria-label="i18n.ts._mech._windturbine.spanSwitch">
			<button class="_button" :class="[$style.modeButton, span === 'a' ? $style.active : null]" type="button" :aria-pressed="span === 'a'" @keydown.enter.stop @click="span = 'a'">{{ i18n.ts._mech._windturbine.induction }}</button>
			<button class="_button" :class="[$style.modeButton, span === 'alpha' ? $style.active : null]" type="button" :aria-pressed="span === 'alpha'" @keydown.enter.stop @click="span = 'alpha'">{{ i18n.ts._mech._windturbine.alpha }}</button>
		</span>
		<MkMfmPlot
			v-bind="spanPlot"
			xLabel="r/R"
			:yLabel="span === 'a' ? 'a' : 'α [°]'"
			:ariaLabel="span === 'a' ? i18n.ts._mech._windturbine.figInduction : i18n.ts._mech._windturbine.figAlpha"
		/>
		<span v-if="span === 'a'" :class="$style.note">{{ i18n.ts._mech._windturbine.inductionNote }}</span>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._windturbine.root }}</b>: {{ shapeText(0) }}</span>
			<span><b>{{ i18n.ts._mech._windturbine.tip }}</b>: {{ shapeText(1) }}</span>
			<span v-if="view.result.design != null">{{ i18n.tsx._mech._windturbine.design({ tsr: fmt(view.input.tsr), alpha: fmt(view.result.design.alpha, 2), cl: fmt(view.result.design.cl, 3), ld: fmt(view.result.design.ld, 2) }) }}</span>
			<span v-else>{{ i18n.ts._mech._windturbine.linear }}</span>
		</span>
		<span :class="$style.note">{{ i18n.ts._mech._windturbine.note }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._windturbine.noteStall }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import type { Tick } from '@/utility/control-plot.js';
import type { WindturbineErrorCode, WindturbineInput, WindturbineRange, WindturbineResult } from '@/utility/windturbine.js';
import { BETZ } from '@/utility/bemt.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { HUB_RATIO, parseWindturbine, solveWindturbine, WINDTURBINE_MAX_LENGTH, WINDTURBINE_RANGES } from '@/utility/windturbine.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（B=・R=・tsr=・naca= など） */
	source: string;
}>();

const seen = ref(false);
const performance = ref<'cp' | 'ct'>('cp');
const span = ref<'a' | 'alpha'>('a');

type Plot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][]; muted?: boolean; style?: number }[];
	hlines?: number[];
	markers?: [number, number][];
};

// 読むのは軽いので先に（場所取りの高さを決めるため）。解くのは見えてから
const parsed = computed(() => parseWindturbine(props.source));

function withUnit(v: number, unit: string): string {
	return unit === '' || unit === '°' ? `${v}${unit}` : `${v} ${unit}`;
}

function errorText(code: WindturbineErrorCode, key = ''): string {
	const t = i18n.tsx._mech._windturbine;
	switch (code) {
		case 'tooLong': return t.tooLong({ max: WINDTURBINE_MAX_LENGTH });
		case 'option': return t.option({ key });
		case 'pair': return t.pair({ key });
		case 'both': return t.both({ key });
		case 'naca': return i18n.ts._mech._windturbine.naca;
		case 'hub': return t.hub({ min: HUB_RATIO.min, max: HUB_RATIO.max });
		case 'chordRatio': return i18n.ts._mech._windturbine.chordRatio;
		case 'sonic': return i18n.ts._mech._windturbine.sonic;
		case 'range': {
			if (!Object.hasOwn(WINDTURBINE_RANGES, key)) return i18n.ts._mech._windturbine.invalid;
			const s: WindturbineRange = WINDTURBINE_RANGES[key as keyof typeof WINDTURBINE_RANGES];
			const args = { key, min: String(s.min), max: withUnit(s.max, s.unit) };
			return s.int === true ? t.rangeInt(args) : s.open === true ? t.rangeOpen(args) : t.range(args);
		}
		default: return i18n.ts._mech._windturbine.invalid;
	}
}

function watt(v: number): string {
	return Math.abs(v) >= 1000 ? `${fmt(v / 1000)} kW` : `${fmt(v)} W`;
}

function newton(v: number): string {
	return Math.abs(v) >= 1000 ? `${fmt(v / 1000)} kN` : `${fmt(v)} N`;
}

function titleOf(i: WindturbineInput): string {
	const items = [`B = ${i.B}`, `R = ${fmt(i.R)} m`, `λ = ${fmt(i.tsr)}`, `NACA ${i.naca}`, `hub = ${fmt(i.hub)} m`];
	if (i.pitch !== 0) items.push(`pitch = ${fmt(i.pitch)}°`);
	if (i.V != null) items.push(`V = ${fmt(i.V)} m/s`);
	return items.join(', ');
}

function shapeText(k: 0 | 1): string {
	const s = view.value.result?.shape;
	if (s == null) return '';
	return i18n.tsx._mech._windturbine.section({ c: fmt(s.chord[k], 3), twist: s.twist[k].toFixed(1) });
}

const view = computed<{ error: string | null; title: string; input: WindturbineInput | null; result: WindturbineResult | null }>(() => {
	const none = { title: '', input: null, result: null };
	const p = parsed.value;
	if (p.kind === 'error') return { ...none, error: errorText(p.code, p.key) };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const result = solveWindturbine(p.input);
	if (result === 'airfoil') return { ...none, error: i18n.tsx._mech._windturbine.airfoil({ code: p.input.naca }) };
	if (result === 'failed') return { ...none, error: i18n.ts._mech._windturbine.failed };
	return { error: null, title: titleOf(p.input), input: p.input, result };
});

const legend = computed(() => {
	const items: { label: string; style: number; muted?: boolean; dots?: boolean }[] = performance.value === 'cp' ? [
		{ label: i18n.ts._mech._windturbine.cp, style: 0 },
		{ label: i18n.ts._mech._windturbine.ideal, style: 0, muted: true },
		{ label: i18n.ts._mech._windturbine.betz, style: 1, muted: true },
	] : [
		{ label: i18n.ts._mech._windturbine.ct, style: 0 },
	];
	// 図の丸印
	if ((performancePlot.value?.markers ?? []).length > 0) items.push({ label: i18n.tsx._mech._windturbine.atTsr({ tsr: fmt(view.value.input?.tsr ?? 0) }), style: 0, dots: true });
	return items;
});

const performancePlot = computed<Plot | null>(() => {
	const { input, result: r } = view.value;
	if (input == null || r == null) return null;
	const xRange: [number, number] = [0, input.tsr * 2];
	// 右の端の目盛りは、軸の名前と重なるので出さない
	const xTicks = niceTicks(0, input.tsr * 2, 7).filter(t => t.v < 0.8 * xRange[1]);
	if (performance.value === 'cp') {
		return {
			xRange,
			yRange: [0, 0.65],
			xTicks,
			yTicks: niceTicks(0, 0.6, 4),
			series: [
				{ points: r.curve.map((p): [number, number] => [p.tsr, p.ideal]), muted: true },
				{ points: r.curve.map((p): [number, number] => [p.tsr, p.cp]) },
			],
			hlines: [BETZ],
			markers: r.cp >= 0 ? [[input.tsr, r.cp]] : [],
		};
	}
	const cts = r.curve.map(p => p.ct);
	const yRange = niceRange(Math.min(0, ...cts), Math.max(1, ...cts));
	if (yRange[0] < 0 && Math.min(...cts) >= 0) yRange[0] = 0;
	return {
		xRange,
		yRange,
		xTicks,
		yTicks: niceTicks(yRange[0], yRange[1], 4),
		series: [{ points: r.curve.map((p): [number, number] => [p.tsr, p.ct]) }],
		markers: [[input.tsr, r.ct]],
	};
});

const spanPlot = computed<Plot | null>(() => {
	const r = view.value.result;
	if (r == null) return null;
	const points = r.rows.map((x): [number, number] => [x.r, span.value === 'a' ? x.a : x.alpha * 180 / Math.PI]);
	const ys = points.map(p => p[1]);
	const yRange = niceRange(Math.min(0, ...ys), Math.max(span.value === 'a' ? 0.5 : 5, ...ys));
	if (Math.min(...ys) >= 0) yRange[0] = 0;
	return {
		xRange: [0, 1],
		yRange,
		xTicks: niceTicks(0, 1, 5).filter(t => t.v < 0.9),
		yTicks: niceTicks(yRange[0], yRange[1], 4),
		series: [{ points }],
		hlines: span.value === 'a' ? [1 / 3] : [0],
	};
});
</script>

<style module lang="scss">
.modes {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin: 2px 0;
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
