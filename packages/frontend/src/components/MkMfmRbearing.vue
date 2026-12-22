<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[rbearing ball C=30 Fr=3 Fa=1 X=0.56 Y=1.6 e=0.27 n=1500]: 転がり軸受の動等価荷重と基本定格寿命（Mech-Misskey で追加。mech.11） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="rbearing" :pendingHeight="input != null ? 220 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._rbearing.title : ''">
	<template v-if="input != null && view.r != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="view.markers" xLabel="P" :yLabel="input.n != null ? 'L10h [h]' : 'L10 [10⁶]'" :ariaLabel="i18n.ts._mech._rbearing.plot"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._rbearing.P }} P = <template v-if="view.r.usedXY">X·Fr + Y·Fa</template><template v-else>Fr</template> = {{ fmt(view.r.P) }}</span>
			<span><b>{{ i18n.ts._mech._rbearing.L10 }} L10 = {{ fmt(view.r.L10) }} {{ i18n.ts._mech._rbearing.rev }}</b></span>
			<span v-if="view.r.L10h != null"><b>L10h = {{ fmt(view.r.L10h) }} {{ i18n.ts._mech._rbearing.hours }}</b>{{ i18n.ts._mech._punct.open }}n = {{ fmt(input.n!) }} min⁻¹{{ i18n.ts._mech._punct.close }}</span>
			<span v-if="view.r.P > 0.5 * input.C" :class="$style.warn">{{ i18n.ts._mech._rbearing.heavy }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._rbearing.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { decadeTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { parseRbearing, solveRbearing } from '@/utility/machine-elements.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（ball|roller と C= Fr= Fa= X= Y= e= n=） */
	source: string;
}>();

const seen = ref(false);
const input = parseRbearing(props.source);

const view = computed(() => {
	const none = { r: null, axes: null, series: [] as { points: [number, number][] }[], markers: [] as [number, number][] };
	if (input == null) return { ...none, error: i18n.ts._mech._rbearing.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveRbearing(input);
	if (r == null) return { ...none, error: i18n.ts._mech._rbearing.invalid };
	// 両方とも対数の軸（値は 10 の何乗か）。横は C/100〜C と、いまの P の前後
	const lp = Math.log10(r.P);
	const lc = Math.log10(input.C);
	const x0 = Math.min(lc - 2, lp - 0.3);
	const x1 = Math.max(lc, lp + 0.3);
	// 寿命 = (C/P)^p × 時間への換算
	const scale = input.n == null ? 1 : 1e6 / (60 * input.n);
	const ly = (lx: number) => r.p * (lc - lx) + Math.log10(scale);
	const points = linspace(x0, x1, 40).map(lx => [lx, ly(lx)] as [number, number]);
	const ya = ly(x1);
	const yb = ly(x0);
	const pad = (yb - ya) * 0.06;
	return {
		error: null,
		r,
		axes: { xRange: [x0, x1] as [number, number], yRange: [ya - pad, yb + pad] as [number, number], xTicks: decadeTicks(x0, x1), yTicks: decadeTicks(ya - pad, yb + pad) },
		series: [{ points }],
		markers: [[lp, ly(lp)]] as [number, number][],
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

.warn {
	font-family: initial;
	color: var(--MI_THEME-warn);
}

.note {
	font-family: initial;
	opacity: 0.7;
}
</style>
