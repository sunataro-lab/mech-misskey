<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[csv scatter t,v;0,1;1,3;2,4]: ノートに書いた数の表を線か点のグラフにする（Mech-Misskey で追加。mech.11） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="csv" :pendingHeight="input != null ? 200 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._csv.title : ''">
	<template v-if="input != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="view.series" :xLabel="xLabel" :ariaLabel="i18n.ts._mech._csv.plot"/>
		<MkMfmLegend v-if="legend.length > 1 || input.header != null" :class="$style.legend" :items="legend"/>
		<span :class="$style.note">{{ i18n.tsx._mech._csv.rows({ n: input.x.length }) }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { decadeTicks, niceTicks } from '@/utility/control-plot.js';
import { csvView, parseCsv } from '@/utility/fn-plot.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（先頭の line|scatter|logx|logy と、; か改行で区切った表） */
	source: string;
}>();

const seen = ref(false);
const input = parseCsv(props.source);
const dots = input?.mode === 'scatter';

const xLabel = input?.header?.[0] || undefined;
const legend = (input?.ys ?? []).map((_, i) => ({ label: input?.header?.[i + 1] || `y${i + 1}`, style: i, dots }));

const view = computed(() => {
	const none = { axes: null, series: [] as { points: [number, number][]; style: number; dots: boolean }[] };
	if (input == null) return { ...none, error: i18n.ts._mech._csv.invalid };
	if (!seen.value) return { ...none, error: null };
	const v = csvView(input);
	const ticks = (r: [number, number], log: boolean) => log ? decadeTicks(r[0], r[1]) : niceTicks(r[0], r[1], 5);
	return {
		error: null,
		axes: { xRange: v.xRange, yRange: v.yRange, xTicks: ticks(v.xRange, input.logx), yTicks: ticks(v.yRange, input.logy) },
		series: v.series.map((points, i) => ({ points, style: i, dots })),
	};
});
</script>

<style module lang="scss">
.legend {
	font-size: 75%;
	margin: 2px 0;
}

.note {
	font-size: 80%;
	opacity: 0.7;
}
</style>
