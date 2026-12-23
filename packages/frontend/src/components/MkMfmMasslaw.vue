<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[masslaw m=20 f=500] / $[masslaw t=12 rho=2700 E=70 nu=0.33]: 遮音の質量則の透過損失（垂直入射と音場入射）と、コインシデンスの周波数（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="masslaw" :pendingHeight="input != null ? 220 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._masslaw.title : ''">
	<template v-if="input != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="[{ points: view.normal, muted: true }, { points: view.field }]" :bands="view.bands" :markers="view.markers" xLabel="f Hz" yLabel="TL dB" :ariaLabel="i18n.ts._mech._masslaw.plot"/>
		<span :class="$style.info">
			<span v-if="view.point != null"><b>f = {{ fmt(input.f!) }} Hz: {{ i18n.ts._mech._masslaw.field }} {{ fmt(view.point.field, 3) }} dB{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._masslaw.normal }} {{ fmt(view.point.normal, 3) }} dB{{ i18n.ts._mech._punct.close }}</b></span>
			<span>m = {{ fmt(input.m) }} kg/m²<template v-if="input.t != null">{{ i18n.ts._mech._punct.open }}t = {{ fmt(input.t) }} mm{{ i18n.ts._mech._punct.close }}</template></span>
			<span v-if="view.fc != null">{{ i18n.ts._mech._masslaw.coincidence }} fc = {{ fmt(view.fc) }} Hz</span>
			<span v-if="view.fc != null" :class="$style.note">{{ i18n.ts._mech._masslaw.dipNote }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._masslaw.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { coincidence, freqTicks, parseMasslaw, tlField, tlNormal } from '@/utility/acoustics.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（m= か t= rho=、E= nu= f=） */
	source: string;
}>();

/** 横の軸: 20 Hz〜20 kHz（10 の何乗か） */
const X_RANGE: [number, number] = [Math.log10(20), Math.log10(20000)];

const seen = ref(false);
const input = parseMasslaw(props.source);

const view = computed(() => {
	const none = { axes: null, normal: [] as [number, number][], field: [] as [number, number][], bands: [] as { from: number; to: number; label?: string }[], markers: [] as [number, number][], point: null, fc: null };
	if (input == null) return { ...none, error: i18n.ts._mech._masslaw.invalid };
	if (!seen.value) return { ...none, error: null };
	const xs = linspace(X_RANGE[0], X_RANGE[1], 90);
	const normal = xs.map(x => [x, tlNormal(input.m, 10 ** x)] as [number, number]);
	const field = xs.map(x => [x, tlField(input.m, 10 ** x)] as [number, number]);
	const ys = [...normal, ...field].map(p => p[1]);
	const yRange = niceRange(Math.min(...ys), Math.max(...ys));
	const fc = coincidence(input);
	const bands: { from: number; to: number; label?: string }[] = [];
	if (fc != null) {
		// コインシデンスの前後 1/2 オクターブに帯を敷く（落ち込みは計算しない）
		const from = Math.max(Math.log10(fc) - 0.15, X_RANGE[0]);
		const to = Math.min(Math.log10(fc) + 0.15, X_RANGE[1]);
		if (to > from) bands.push({ from, to, label: 'fc' });
	}
	const point = input.f == null ? null : { normal: tlNormal(input.m, input.f), field: tlField(input.m, input.f) };
	return {
		error: null,
		axes: { xRange: X_RANGE, yRange, xTicks: freqTicks(X_RANGE[0], X_RANGE[1]), yTicks: niceTicks(yRange[0], yRange[1], 4) },
		normal,
		field,
		bands,
		markers: point == null ? [] : [[Math.log10(input.f!), point.field]] as [number, number][],
		point,
		fc,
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
