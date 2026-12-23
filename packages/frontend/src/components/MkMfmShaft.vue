<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[shaft M=200 T=300 sa=60 ta=40 k=0]: 曲げとねじりを同時に受ける軸の要る外径（Mech-Misskey で追加。mech.11） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="shaft" :pendingHeight="input != null ? 240 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._shaft.title : ''">
	<template v-if="input != null && view.r != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="view.markers" xLabel="T [N·m]" yLabel="d [mm]" :ariaLabel="i18n.ts._mech._shaft.plot"/>
		<MkMfmLegend :class="$style.legend" :items="legend"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._shaft.Te }} Te = √(M² + T²) = {{ fmt(view.r.Te) }} N·m</span>
			<span>{{ i18n.ts._mech._shaft.Me }} Me = (M + Te)/2 = {{ fmt(view.r.Me) }} N·m</span>
			<span>{{ i18n.ts._mech._shaft.byTau }} d = {{ fmt(view.r.dTau) }} mm</span>
			<span>{{ i18n.ts._mech._shaft.bySigma }} d = {{ fmt(view.r.dSigma) }} mm</span>
			<span><b>{{ i18n.ts._mech._shaft.required }} d = {{ fmt(view.r.d) }} mm<template v-if="input.k > 0">{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._shaft.inner }} {{ fmt(view.r.d * input.k) }} mm</template></b></span>
			<span>{{ i18n.ts._mech._shaft.byMises }} d = {{ fmt(view.r.dMises) }} mm</span>
			<span v-if="input.taDefault" :class="$style.note">{{ i18n.tsx._mech._shaft.taDefault({ ta: fmt(input.ta) }) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._shaft.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { parseShaft, solveShaft } from '@/utility/machine-elements.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（M= T= sa= ta= k=） */
	source: string;
}>();

const seen = ref(false);
const input = parseShaft(props.source);

const legend = [
	{ label: i18n.ts._mech._shaft.byTau, style: 0 },
	{ label: i18n.ts._mech._shaft.bySigma, style: 1 },
	{ label: i18n.ts._mech._shaft.byMises, style: 2, muted: true },
];

const view = computed(() => {
	const none = { r: null, axes: null, series: [] as { points: [number, number][]; style?: number; muted?: boolean }[], markers: [] as [number, number][] };
	if (input == null) return { ...none, error: i18n.ts._mech._shaft.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveShaft(input);
	// 横は T を 0 から、いまの T の 2 倍（T = 0 なら M の 2 倍）まで動かす
	const tMax = 2 * (input.T > 0 ? input.T : input.M);
	const ts = linspace(0, tMax, 60);
	const at = ts.map(T => solveShaft({ ...input, T }));
	const series = [
		{ points: at.map((s, i) => [ts[i], s.dTau] as [number, number]), style: 0 },
		{ points: at.map((s, i) => [ts[i], s.dSigma] as [number, number]), style: 1 },
		{ points: at.map((s, i) => [ts[i], s.dMises] as [number, number]), style: 2, muted: true },
	];
	const ys = series.flatMap(s => s.points.map(p => p[1]));
	const yRange = niceRange(0, Math.max(...ys));
	return {
		error: null,
		r,
		axes: { xRange: [0, tMax] as [number, number], yRange: [0, yRange[1]] as [number, number], xTicks: niceTicks(0, tMax, 4), yTicks: niceTicks(0, yRange[1], 4) },
		series,
		markers: [[input.T, r.d]] as [number, number][],
	};
});
</script>

<style module lang="scss">
.legend {
	font-size: 75%;
	margin: 2px 0 4px;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-family: initial;
	opacity: 0.7;
}
</style>
