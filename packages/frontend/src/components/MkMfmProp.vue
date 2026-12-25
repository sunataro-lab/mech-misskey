<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[prop D=0.25 pitch=0.11 B=2 n=8000]: プロペラの効率・推力係数・パワー係数と前進率の線図、静止推力（Mech-Misskey で追加。2026.12.0-mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="prop" :pendingHeight="parsed.kind === 'ok' ? 600 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.input != null && view.result != null && view.etaPlot != null && view.coefPlot != null">
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._prop.still }}</b>: {{ i18n.tsx._mech._prop.stillText({ t: newton(view.result.still.thrust), p: watt(view.result.still.power), q: fmt(view.result.still.torque, 3) }) }}</span>
			<span><b>{{ i18n.ts._mech._prop.chordUsed }}</b>: {{ i18n.tsx._mech._prop.chordText({ c: fmt(view.input.chord * 1000, 3), ratio: fmt(view.input.chord / view.input.D, 3) }) }}</span>
			<span>{{ i18n.tsx._mech._prop.tipMach({ m: fmt(view.result.still.mach, 3) }) }}</span>
		</span>
		<span v-if="view.result.best.mach >= 1" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._prop.bestSonic }}</span>
		<span v-else-if="maxMach > 0.7" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._prop.mach }}</span>
		<span v-if="view.result.overlap" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._prop.overlap }}</span>
		<MkMfmPlot
			v-bind="view.etaPlot"
			:xLabel="i18n.ts._mech._prop.jAxis"
			yLabel="η"
			:ariaLabel="i18n.ts._mech._prop.figEta"
		/>
		<MkMfmLegend :class="$style.legend" :items="etaLegend"/>
		<MkMfmPlot
			v-bind="view.coefPlot"
			:xLabel="i18n.ts._mech._prop.jAxis"
			yLabel="CT, CP"
			:ariaLabel="i18n.ts._mech._prop.figCoef"
		/>
		<MkMfmLegend :class="$style.legend" :items="coefLegend"/>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._prop.best }}</b>: {{ i18n.tsx._mech._prop.bestText({ eta: (view.result.best.eta * 100).toFixed(1), j: fmt(view.result.best.J, 3), ideal: (view.result.best.ideal * 100).toFixed(1) }) }}</span>
			<span>{{ i18n.tsx._mech._prop.bestValues({ v: fmt(view.result.best.V, 3), t: newton(view.result.best.thrust), p: watt(view.result.best.power) }) }}</span>
			<span>{{ i18n.tsx._mech._prop.bestMach({ m: fmt(view.result.best.mach, 3) }) }}</span>
			<span>{{ i18n.tsx._mech._prop.stillCoef({ ct: fmt(view.result.still.ct, 3), cp: fmt(view.result.still.cp, 3) }) }}</span>
		</span>
		<span :class="$style.note">{{ i18n.tsx._mech._prop.noteShape({ hub: PROP_HUB }) }}</span>
		<span :class="$style.note">{{ i18n.tsx._mech._prop.note({ rho: fmt(view.result.rho), alt: fmt(view.input.alt, 5) }) }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._prop.noteStall }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import type { Tick } from '@/utility/control-plot.js';
import type { PropErrorCode, PropInput, PropRange, PropResult } from '@/utility/prop-bemt.js';
import { niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { CHORD_RATIO, parseProp, PITCH_RATIO, PROP_HUB, PROP_MAX_LENGTH, PROP_RANGES, solveProp } from '@/utility/prop-bemt.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（D=・pitch=・B=・n= など） */
	source: string;
}>();

const seen = ref(false);

type Plot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][]; muted?: boolean; style?: number }[];
	markers?: [number, number][];
};

// 読むのは軽いので先に（場所取りの高さを決めるため）。解くのは見えてから
const parsed = computed(() => parseProp(props.source));

function errorText(code: PropErrorCode, key = ''): string {
	const t = i18n.tsx._mech._prop;
	switch (code) {
		case 'tooLong': return t.tooLong({ max: PROP_MAX_LENGTH });
		case 'option': return t.option({ key });
		case 'need': return t.need({ key });
		case 'naca': return i18n.ts._mech._prop.naca;
		case 'pitchRatio': return t.pitchRatio({ min: PITCH_RATIO.min, max: PITCH_RATIO.max });
		case 'chordRatio': return t.chordRatio({ max: CHORD_RATIO.max });
		case 'sonic': return i18n.ts._mech._prop.sonic;
		case 'range': {
			if (!Object.hasOwn(PROP_RANGES, key)) return i18n.ts._mech._prop.invalid;
			const s: PropRange = PROP_RANGES[key as keyof typeof PROP_RANGES];
			const args = { key, min: String(s.min), max: s.unit === '' ? String(s.max) : `${s.max} ${s.unit}` };
			return s.int === true ? t.rangeInt(args) : s.open === true ? t.rangeOpen(args) : t.range(args);
		}
		default: return i18n.ts._mech._prop.invalid;
	}
}

function watt(v: number): string {
	return Math.abs(v) >= 1000 ? `${fmt(v / 1000)} kW` : `${fmt(v)} W`;
}

function newton(v: number): string {
	return Math.abs(v) >= 1000 ? `${fmt(v / 1000)} kN` : `${fmt(v)} N`;
}

function titleOf(i: PropInput): string {
	const items = [`D = ${fmt(i.D)} m`, `pitch = ${fmt(i.pitch)} m`, `B = ${i.B}`, `n = ${fmt(i.n, 6)} min⁻¹`, `NACA ${i.naca}`];
	if (i.alt > 0) items.push(`alt = ${fmt(i.alt, 5)} m`);
	return items.join(', ');
}

function plotsOf(r: PropResult): { etaPlot: Plot; coefPlot: Plot } {
	const jMax = r.curve[r.curve.length - 1].J;
	const top = Math.max(...r.curve.map(p => Math.max(p.ct, p.cp))) * 1.1;
	const line = (f: (p: PropResult['curve'][number]) => number) => r.curve.map((p): [number, number] => [p.J, f(p)]);
	// 右の端の目盛りは、軸の名前と重なるので出さない
	const x = { xRange: [0, jMax] as [number, number], xTicks: niceTicks(0, jMax, 7).filter(t => t.v < 0.8 * jMax) };
	return {
		etaPlot: {
			...x,
			yRange: [0, 1.05],
			yTicks: niceTicks(0, 1, 5),
			series: [
				{ points: line(p => p.ideal), muted: true },
				{ points: line(p => p.eta) },
			],
			markers: [[r.best.J, r.best.eta]],
		},
		coefPlot: {
			...x,
			yRange: [0, top],
			yTicks: niceTicks(0, top, 4),
			series: [
				{ points: line(p => p.ct), style: 0 },
				{ points: line(p => p.cp), style: 1 },
			],
		},
	};
}

const view = computed<{ error: string | null; title: string; input: PropInput | null; result: PropResult | null; etaPlot: Plot | null; coefPlot: Plot | null }>(() => {
	const none = { title: '', input: null, result: null, etaPlot: null, coefPlot: null };
	const p = parsed.value;
	if (p.kind === 'error') return { ...none, error: errorText(p.code, p.key) };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const result = solveProp(p.input);
	if (result === 'airfoil') return { ...none, error: i18n.tsx._mech._prop.airfoil({ code: p.input.naca }) };
	if (result === 'failed') return { ...none, error: i18n.ts._mech._prop.failed };
	return { error: null, title: titleOf(p.input), input: p.input, result, ...plotsOf(result) };
});

const maxMach = computed(() => {
	const r = view.value.result;
	return r == null ? 0 : Math.max(r.still.mach, r.best.mach);
});

const etaLegend = computed(() => [
	{ label: i18n.ts._mech._prop.eta, style: 0 },
	{ label: i18n.ts._mech._prop.ideal, style: 0, muted: true },
	// 図の丸印
	{ label: i18n.ts._mech._prop.best, style: 0, dots: true },
]);

const coefLegend = computed(() => [
	{ label: i18n.ts._mech._prop.ct, style: 0 },
	{ label: i18n.ts._mech._prop.cp, style: 1 },
]);
</script>

<style module lang="scss">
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
