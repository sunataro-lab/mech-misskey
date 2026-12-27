<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工学ノートブックのグラフのセル。点の計算は、画面の近くにあるときだけ行う（Mech-Misskey で追加。2026.12.0-mech.9） -->
<template>
<div ref="rootEl" :class="$style.root">
	<template v-if="result.error == null && result.draw != null">
		<template v-if="drawing != null">
			<MkMfmPlot :class="$style.plot" :xRange="drawing.xRange" :yRange="drawing.yRange" :xTicks="drawing.xTicks" :yTicks="drawing.yTicks" :series="series" :yLabel="drawing.yLabel" :ariaLabel="i18n.tsx._mech._notebook.plotLabel({ x: drawing.xLabel })"/>
			<!-- 横軸の名前は、目盛りの数字と重ならないように図の外に出す -->
			<div :class="$style.xLabel">{{ drawing.xLabel }}</div>
			<MkMfmLegend :class="$style.legend" :items="legend"/>
			<div v-if="drawing.empty" :class="$style.warn">{{ i18n.ts._mech._plot.empty }}</div>
			<div v-if="result.tempOffset" :class="$style.about">{{ i18n.ts._mech._notebook.tempOffset }}</div>
		</template>
		<div v-else :class="$style.pending"></div>
	</template>
	<div v-if="result.error != null" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ notebookErrorText(result.error, 'plot') }}</div>
	<template v-for="(l, i) in result.lines" :key="i">
		<div v-if="l.error != null" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ l.label }}: {{ notebookErrorText(l.error, 'plot') }}</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import type { NotebookCellResult, NotebookDrawing } from '@/utility/notebook-eval.js';
import { notebookErrorText } from '@/utility/notebook-message.js';
import { useNearby } from '@/utility/notebook-view.js';
import { startInTurn } from '@/utility/mech-seen.js';
import { useMechStill } from '@/utility/mech-still.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	result: Extract<NotebookCellResult, { kind: 'plot' }>;
}>();

const rootEl = useTemplateRef('rootEl');
const near = useNearby(rootEl);
const drawing = shallowRef<NotebookDrawing | null>(null);
const series = computed(() => (drawing.value?.series ?? []).map((points, i) => ({ points, style: i })));
const legend = computed(() => props.result.lines.map((l, i) => ({ label: l.label, style: i })).filter((_, i) => props.result.lines[i].error == null));

const release = useMechStill()?.hold();
let drawn: (() => NotebookDrawing) | null = null;
let waiting = false;
let unmounted = false;

// 描き直すまでは前のグラフを残す。並んだグラフは、1 つずつ別のタスクで計算する
watch([near, () => props.result.draw], ([isNear, draw]) => {
	if (draw == null) {
		if (isNear) nextTick(() => release?.());
		return;
	}
	if (!isNear || waiting || draw === drawn) return;
	waiting = true;
	startInTurn(() => {
		waiting = false;
		if (unmounted) return;
		drawn = props.result.draw;
		drawing.value = drawn?.() ?? null;
		nextTick(() => release?.());
	});
}, { immediate: true });

onBeforeUnmount(() => {
	unmounted = true;
	release?.();
});
</script>

<style lang="scss" module>
.root {
	max-width: 520px;
}

/* 右端の目盛りの数字が、桁が多くても切れないように */
.plot {
	overflow: visible;
}

.pending {
	aspect-ratio: 300 / 150;
}

.xLabel {
	text-align: center;
	font-size: 85%;
	opacity: 0.75;
}

.legend {
	margin-top: 4px;
	font-size: 85%;
}

.about {
	margin-top: 4px;
	font-size: 85%;
	opacity: 0.75;
}

.warn {
	font-size: 85%;
	color: var(--MI_THEME-warn);
}

.error {
	font-size: 90%;
	color: var(--MI_THEME-error);
	overflow-wrap: anywhere;
}
</style>
