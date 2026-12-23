<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[stribeck mub=0.12 mumin=0.005 hersey=1e-6]: ストライベック曲線（定性）と潤滑の状態の帯、今の点（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="stribeck" :pendingHeight="input != null ? 220 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._stribeck.title : ''">
	<template v-if="input != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="[{ points: view.curve }]" :bands="view.bands" :markers="view.marker" xLabel="ηN/P" yLabel="μ" :ariaLabel="i18n.ts._mech._stribeck.plot"/>
		<span :class="$style.info">
			<span v-if="view.point != null"><b>ηN/P = {{ fmt(view.point.H) }}: μ = {{ fmt(view.point.mu, 3) }}{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._stribeck[view.point.regime] }}{{ i18n.ts._mech._punct.close }}</b></span>
			<span v-else>{{ i18n.ts._mech._stribeck.noPoint }}</span>
			<span>{{ i18n.tsx._mech._stribeck.params({ mub: fmt(input.mub), mumin: fmt(input.mumin), hmin: fmt(input.hmin) }) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._stribeck.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { parseStribeck, STRIBECK_BOUNDARY_DECADES, stribeckMu, stribeckRange, stribeckRegime } from '@/utility/tribology.js';
import { decadeTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（mub= mumin= hmin= hersey= か eta= n= P=） */
	source: string;
}>();

const seen = ref(false);
const input = parseStribeck(props.source);

const view = computed(() => {
	const none = { axes: null, curve: [], bands: [], marker: [], point: null };
	if (input == null) return { ...none, error: i18n.ts._mech._stribeck.invalid };
	if (!seen.value) return { ...none, error: null };
	const [lo, hi] = stribeckRange(input);
	const curve = linspace(lo, hi, 120).map(x => [x, Math.log10(stribeckMu(input, 10 ** x))] as [number, number]);
	const ys = curve.map(p => p[1]);
	const yRange: [number, number] = [Math.floor(Math.min(...ys)), Math.ceil(Math.max(...ys))];
	const c = Math.log10(input.hmin);
	const bands = [
		{ from: lo, to: c - STRIBECK_BOUNDARY_DECADES, label: i18n.ts._mech._stribeck.boundary },
		{ from: c, to: hi, label: i18n.ts._mech._stribeck.hydrodynamic },
	];
	const point = input.hersey == null ? null : { H: input.hersey, mu: stribeckMu(input, input.hersey), regime: stribeckRegime(input, input.hersey) };
	return {
		error: null,
		axes: { xRange: [lo, hi] as [number, number], yRange, xTicks: decadeTicks(lo, hi), yTicks: decadeTicks(yRange[0], yRange[1]) },
		curve,
		bands,
		marker: point == null ? [] : [[Math.log10(point.H), Math.log10(point.mu)]] as [number, number][],
		point,
	};
});
</script>

<style module lang="scss">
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
