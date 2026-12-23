<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[mtbf MTBF=2000 MTTR=8 t=100]: MTBF と MTTR から稼働率、故障率一定としたときの信頼度。n= で同じものを直列・並列に並べた系も（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="mtbf" :pendingHeight="input != null ? 220 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._mtbf.title : ''">
	<template v-if="input != null && view.r != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="view.markers" xLabel="t" yLabel="R(t)" :ariaLabel="i18n.ts._mech._mtbf.plot"/>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._mtbf.availability }} A = {{ fmtPct(view.r.A) }}</b></span>
			<span>λ = 1/MTBF = {{ fmt(view.r.lambda) }}</span>
			<span v-if="input.n > 1"><b>{{ i18n.tsx._mech._mtbf.system({ n: input.n, arrange: i18n.ts._mech._mtbf[input.arrange] }) }} A = {{ fmtPct(view.r.As) }}</b></span>
			<span>{{ i18n.tsx._mech._mtbf.down({ h: fmt(view.r.downPerYear, 3) }) }}</span>
			<span v-if="input.t != null && view.r.R != null"><b>R({{ fmt(input.t) }}) = {{ fmt(view.r.R, 4) }}<template v-if="input.n > 1 && view.r.Rs != null">{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._mtbf.systemShort }} {{ fmt(view.r.Rs, 4) }}</template></b></span>
			<span :class="$style.note">{{ i18n.ts._mech._mtbf.note }}<template v-if="input.n > 1"> {{ i18n.ts._mech._mtbf.noteArrange }}</template></span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { niceTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { arrangeValue, parseMtbf, solveMtbf } from '@/utility/reliability.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（MTBF= MTTR= t= n= と series|parallel） */
	source: string;
}>();

const seen = ref(false);
const input = parseMtbf(props.source);

/** 稼働率を % で（99.9…% の桁が見えるように） */
function fmtPct(a: number): string {
	if (a >= 1) return '100%';
	if (a >= 0.999) return `${(a * 100).toFixed(Math.min(8, 1 - Math.floor(Math.log10((1 - a) * 100))))}%`;
	return `${fmt(a * 100, 4)}%`;
}

const view = computed(() => {
	const none = { r: null, axes: null, series: [] as { points: [number, number][]; muted?: boolean }[], markers: [] as [number, number][] };
	if (input == null) return { ...none, error: i18n.ts._mech._mtbf.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveMtbf(input);
	// 横は 0〜3 MTBF（t がその外なら t の 1.2 倍まで）
	const tMax = Math.max(3 * input.MTBF, (input.t ?? 0) * 1.2);
	const ts = linspace(0, tMax, 100);
	const unit = ts.map(t => [t, Math.exp(-t / input.MTBF)] as [number, number]);
	const series = input.n > 1
		? [{ points: unit, muted: true }, { points: unit.map(([t, R]) => [t, arrangeValue(R, input.n, input.arrange)] as [number, number]) }]
		: [{ points: unit }];
	const markers: [number, number][] = input.t == null || r.R == null ? [] : [[input.t, input.n > 1 ? r.Rs! : r.R]];
	return {
		error: null,
		r,
		axes: { xRange: [0, tMax] as [number, number], yRange: [0, 1] as [number, number], xTicks: niceTicks(0, tMax, 4), yTicks: niceTicks(0, 1, 4) },
		series,
		markers,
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
