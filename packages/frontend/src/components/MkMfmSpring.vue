<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[spring d=4 D=32 Na=8 G=78.5 F=100]: 圧縮コイルばねのばね定数、ワールの係数で直したねじり応力、たわみ（Mech-Misskey で追加。mech.11） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="spring" :pendingHeight="input != null ? 220 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._spring.title : ''">
	<template v-if="input != null && view.r != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="view.markers" :bands="view.bands" xLabel="c" yLabel="κ" :ariaLabel="i18n.ts._mech._spring.plot"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._spring.index }} c = D/d = {{ fmt(view.r.c) }}</span>
			<span><b>{{ i18n.ts._mech._spring.rate }} k = {{ fmt(view.r.k) }} N/mm</b></span>
			<span>{{ i18n.ts._mech._spring.wahl }} κ = {{ fmt(view.r.kappa) }}</span>
			<template v-if="view.r.tau != null && view.r.tau0 != null && view.r.delta != null">
				<span>{{ i18n.ts._mech._spring.tau0 }} τ0 = {{ fmt(view.r.tau0) }} MPa</span>
				<span><b>{{ i18n.ts._mech._spring.tau }} τ = κτ0 = {{ fmt(view.r.tau) }} MPa</b></span>
				<span><b>{{ i18n.ts._mech._spring.deflection }} δ = F/k = {{ fmt(view.r.delta) }} mm</b>{{ i18n.ts._mech._punct.open }}F = {{ fmt(input.F!) }} N{{ i18n.ts._mech._punct.close }}</span>
			</template>
			<span v-if="view.r.indexOutside" :class="$style.warn">{{ i18n.ts._mech._spring.indexOutside }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._spring.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { parseSpring, solveSpring, SPRING_INDEX_RANGE, wahlFactor } from '@/utility/machine-elements.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（d= D= Na= G= F=） */
	source: string;
}>();

const seen = ref(false);
const input = parseSpring(props.source);

const view = computed(() => {
	const none = { r: null, axes: null, series: [] as { points: [number, number][] }[], markers: [] as [number, number][], bands: [] as { from: number; to: number; label?: string }[] };
	if (input == null) return { ...none, error: i18n.ts._mech._spring.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveSpring(input);
	// 横は目安の範囲 3〜22 と、いまの c（c が 1 に近いと κ が大きくなるので、左の端は c の少し左まで）
	const [lo, hi] = SPRING_INDEX_RANGE;
	const x0 = Math.max(1.2, Math.min(lo - 1, r.c * 0.9));
	const x1 = Math.max(hi, r.c * 1.1);
	const points = linspace(x0, x1, 120).map(c => [c, wahlFactor(c)] as [number, number]);
	const yRange = niceRange(1, Math.max(wahlFactor(x0), r.kappa));
	return {
		error: null,
		r,
		axes: { xRange: [x0, x1] as [number, number], yRange, xTicks: niceTicks(x0, x1, 5), yTicks: niceTicks(yRange[0], yRange[1], 4) },
		series: [{ points }],
		markers: [[r.c, r.kappa]] as [number, number][],
		bands: [{ from: lo, to: hi, label: `${lo}–${hi}` }],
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
