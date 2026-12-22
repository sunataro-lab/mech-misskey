<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[goodman Su=400 Se=200 Sy=300 sm=100 sa=80]: 修正グッドマン線図（ガーバー・ゾーダーバーグ・降伏の線も）と安全率、S-N 曲線（Mech-Misskey で追加。mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="goodman" :pendingHeight="input != null ? (input.sn != null ? 400 : 260) : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._goodman.title : ''">
	<template v-if="input != null && view.r != null">
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="[[input.sm, sa]]" xLabel="σm MPa" yLabel="σa MPa" :ariaLabel="i18n.ts._mech._goodman.plot"/>
		<MkMfmKnob v-model="sa" :label="i18n.ts._mech._goodman.sa" :min="view.saMin" :max="view.saMax" :step="view.saStep" unit="MPa"/>
		<span :class="$style.info">
			<span :class="view.r.nFatigue < 1 ? $style.ng : undefined"><b>{{ input.sm < 0 ? i18n.ts._mech._goodman.nFatigueComp : i18n.ts._mech._goodman.nFatigue }}: n = {{ fmt(view.r.nFatigue) }}</b></span>
			<span v-if="view.r.nGerber != null || view.r.nSoderberg != null">
				<template v-if="view.r.nGerber != null">{{ i18n.ts._mech._goodman.nGerber }} {{ fmt(view.r.nGerber) }}</template>
				<template v-if="view.r.nSoderberg != null">{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._goodman.nSoderberg }} {{ fmt(view.r.nSoderberg) }}</template>
			</span>
			<span v-if="view.r.nYield != null" :class="view.r.nYield < 1 ? $style.ng : undefined">{{ i18n.ts._mech._goodman.nYield }}: {{ fmt(view.r.nYield) }}</span>
			<span>Se = {{ fmt(input.Se) }} MPa<template v-if="input.sn != null && !input.seGiven">{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._goodman.seFrom({ n: fmt(input.N) }) }}{{ i18n.ts._mech._punct.close }}</template></span>
		</span>
		<MkMfmPlot v-if="view.sn != null" v-bind="view.sn.axes" :series="[{ points: view.sn.curve }]" :markers="view.sn.marker" xLabel="log N" yLabel="S MPa" :ariaLabel="i18n.ts._mech._goodman.snPlot"/>
		<span :class="[$style.info, $style.note]">{{ i18n.ts._mech._goodman.note }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { knobRange, parseGoodman, snStrength, solveGoodman } from '@/utility/fracture.js';
import { axesOf } from '@/utility/mech-plot.js';
import { decadeTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（Su= Se= Sy= sm= sa= sn= N=） */
	source: string;
}>();

const seen = ref(false);
const input = parseGoodman(props.source);
const sa = ref(input?.sa ?? 80);

// 線は原文から 1 回だけ（つまみは振幅だけ）
const fixed = computed(() => {
	if (input == null || !seen.value) return null;
	const { Su, Se, Sy, sm } = input;
	const xMin = Math.min(0, sm * 1.2, sm < 0 && Sy > 0 ? -Sy : 0);
	const goodman: [number, number][] = [[0, Se], [Su, 0]];
	const gerber: [number, number][] = Array.from({ length: 41 }, (_, i) => {
		const x = Su * i / 40;
		return [x, Se * (1 - (x / Su) ** 2)];
	});
	const series: { points: [number, number][]; muted?: boolean }[] = [{ points: goodman }, { points: gerber, muted: true }];
	if (xMin < 0) series.push({ points: [[xMin, Se], [0, Se]] });
	if (Sy > 0) {
		series.push({ points: [[0, Se], [Sy, 0]], muted: true });
		series.push({ points: [[Math.max(-Sy, xMin), Sy + Math.max(-Sy, xMin)], [0, Sy], [Sy, 0]], muted: true });
	}
	const axes = axesOf([...series.map(s => s.points), [[sm, input.sa * 2]]], { zero: true, xRange: [xMin, Su] });
	let sn: { axes: ReturnType<typeof axesOf>; curve: [number, number][]; marker: [number, number][] } | null = null;
	if (input.sn != null) {
		const hi = Math.max(7, Math.ceil(Math.log10(input.N)) + 1);
		const curve: [number, number][] = Array.from({ length: 61 }, (_, i) => {
			const e = hi * i / 60;
			return [e, snStrength(input.sn!, 10 ** e)];
		});
		const ax = axesOf([curve], { zero: true, xRange: [0, hi] });
		sn = { axes: { ...ax, xTicks: decadeTicks(0, hi) }, curve, marker: [[Math.log10(input.N), snStrength(input.sn, input.N)]] };
	}
	return { series, axes, sn };
});

const view = computed(() => {
	const none = { r: null, series: [], axes: null, sn: null, saMin: 0, saMax: 1, saStep: 1 };
	if (input == null) return { ...none, error: i18n.ts._mech._goodman.invalid };
	const f = fixed.value;
	if (f == null) return { ...none, error: null };
	const saMax = Math.max(input.sa * 2, input.Se);
	return {
		error: null,
		r: solveGoodman({ ...input, sa: sa.value }),
		series: f.series,
		axes: f.axes,
		sn: f.sn,
		saMin: knobRange(input.sa, saMax).min,
		saMax,
		saStep: Number((saMax / 200).toPrecision(2)),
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

.ng {
	color: var(--MI_THEME-error);
}
</style>
