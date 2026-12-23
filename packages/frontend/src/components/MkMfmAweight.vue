<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[aweight 63:70 125:72 250:75 …]: A 特性（と C 特性）の補正の曲線と、帯ごとの値から dB(A)・dB(Z)・dB(C)（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="aweight" :pendingHeight="input != null ? 420 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._aweight.title : ''">
	<template v-if="input != null && view.r != null && view.levelAxes != null">
		<MkMfmPlot :xRange="X_RANGE" :yRange="W_RANGE" :xTicks="view.xTicks" :yTicks="W_TICKS" :series="view.weights" :markers="view.weightMarkers" xLabel="f Hz" yLabel="dB" :ariaLabel="i18n.ts._mech._aweight[input.c ? 'plotWeightC' : 'plotWeight']"/>
		<MkMfmPlot v-bind="view.levelAxes" :series="[{ points: view.z, muted: true }, { points: view.a }]" :markers="view.a" xLabel="f Hz" yLabel="dB" :ariaLabel="i18n.ts._mech._aweight.plotLevels"/>
		<span :class="$style.info">
			<span><b>{{ fmt(view.r.LA, 3) }} dB(A){{ i18n.ts._mech._punct.sep }}{{ fmt(view.r.LZ, 3) }} dB(Z)<template v-if="input.c">{{ i18n.ts._mech._punct.sep }}{{ fmt(view.r.LC, 3) }} dB(C)</template></b></span>
			<span>{{ i18n.tsx._mech._aweight.bands({ n: input.bands.length, kind: input.octave ? i18n.ts._mech._aweight.octave : i18n.ts._mech._aweight.third }) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._aweight.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { aWeight, cWeight, freqTicks, parseAweight, solveAweight } from '@/utility/acoustics.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（帯の名前:dB を並べる。c で C 特性も） */
	source: string;
}>();

/** 横の軸: 20 Hz〜20 kHz（10 の何乗か） */
const X_RANGE: [number, number] = [Math.log10(20), Math.log10(20000)];
const W_RANGE: [number, number] = [-60, 10];
const W_TICKS = [-60, -40, -20, 0].map(v => ({ v, label: String(v) }));

const seen = ref(false);
const input = parseAweight(props.source);

const view = computed(() => {
	const none = { r: null, levelAxes: null, xTicks: [], weights: [], weightMarkers: [] as [number, number][], z: [] as [number, number][], a: [] as [number, number][] };
	if (input == null) return { ...none, error: i18n.ts._mech._aweight.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveAweight(input);
	const xs = linspace(X_RANGE[0], X_RANGE[1], 120);
	const clip = (v: number) => Math.max(v, W_RANGE[0]);
	const weights: { points: [number, number][]; muted?: boolean }[] = [];
	if (input.c) weights.push({ points: xs.map(x => [x, clip(cWeight(10 ** x))] as [number, number]), muted: true });
	weights.push({ points: xs.map(x => [x, clip(aWeight(10 ** x))] as [number, number]) });
	const z = r.bands.map(b => [Math.log10(b.f), b.L] as [number, number]);
	const a = r.bands.map(b => [Math.log10(b.f), b.LA] as [number, number]);
	const ys = [...z, ...a].map(p => p[1]);
	const yRange = niceRange(Math.min(...ys), Math.max(...ys));
	const xTicks = freqTicks(X_RANGE[0], X_RANGE[1]);
	return {
		error: null,
		r,
		xTicks,
		weights,
		weightMarkers: r.bands.map(b => [Math.log10(b.f), clip(b.A)] as [number, number]),
		levelAxes: { xRange: X_RANGE, yRange, xTicks, yTicks: niceTicks(yRange[0], yRange[1], 4) },
		z,
		a,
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
