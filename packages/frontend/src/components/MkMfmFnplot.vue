<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[plot sin(x);x^2/10 x=-5,5 y=-2,2 log=x]: x の式を 4 つまで重ねたグラフ（Mech-Misskey で追加。mech.11） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="plot" :pendingHeight="input != null ? 200 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._plot.title : ''">
	<template v-if="input != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="view.series" xLabel="x" yLabel="y" :ariaLabel="i18n.ts._mech._plot.plot"/>
		<MkMfmLegend :class="$style.legend" :items="legend"/>
		<span v-if="view.empty" :class="$style.warn">{{ i18n.ts._mech._plot.empty }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._plot.legend }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { decadeTicks, niceTicks } from '@/utility/control-plot.js';
import { parsePlot, samplePlot } from '@/utility/fn-plot.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（; で区切った x の式と x= y= log=） */
	source: string;
}>();

const seen = ref(false);
const input = parsePlot(props.source);

const legend = (input?.exprs ?? []).map((e, i) => ({ label: `y = ${e.src}`, style: i }));

const view = computed(() => {
	const none = { axes: null, series: [] as { points: [number, number][]; style: number }[], empty: false };
	if (input == null) return { ...none, error: i18n.ts._mech._plot.invalid };
	// 見えるまで計算しない
	if (!seen.value) return { ...none, error: null };
	const v = samplePlot(input);
	const ticks = (r: [number, number], log: boolean) => log ? decadeTicks(r[0], r[1]) : niceTicks(r[0], r[1], 5);
	return {
		error: null,
		axes: { xRange: v.xRange, yRange: v.yRange, xTicks: ticks(v.xRange, input.logx), yTicks: ticks(v.yRange, input.logy) },
		series: v.series.map((points, i) => ({ points, style: i })),
		empty: v.empty,
	};
});
</script>

<style module lang="scss">
.legend {
	font-size: 75%;
	font-family: monospace;
	margin: 2px 0;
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
