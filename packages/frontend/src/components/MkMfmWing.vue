<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[wing AR=8 taper=0.5 aoa=5]: 揚力線理論で、翼の平面形から揚力の分布と誘導抗力を出す（Mech-Misskey で追加。mech.7） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="wing" :pendingHeight="input != null ? 330 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<MkMfmPlot v-bind="view.planAxes" :series="[{ points: view.plan }]" xLabel="y/(b/2)" yLabel="x/c̄" :ariaLabel="i18n.ts._mech._wing.planform"/>
		<MkMfmPlot v-bind="view.loadAxes" :series="[{ points: view.r.load }, { points: view.r.elliptic, muted: true }]" xLabel="y/(b/2)" yLabel="c·cl/(c̄·CL)" :ariaLabel="i18n.ts._mech._wing.load"/>
		<MkMfmKnob v-model="taper" :label="i18n.ts._mech._wing.taper" :min="0.05" :max="1" :step="0.01"/>
		<span :class="$style.info">
			<span><b>CL = {{ fmt(view.r.CL) }}</b>{{ i18n.ts._mech._punct.sep }}CDi = {{ fmt(view.r.CDi) }}</span>
			<span>{{ i18n.ts._mech._wing.efficiency }}: <b>e = {{ fmt(view.r.e) }}</b>{{ i18n.ts._mech._punct.sep }}a = {{ fmt(view.r.a) }} /rad</span>
			<span>AR = {{ fmt(input.AR) }}{{ i18n.ts._mech._punct.sep }}α − α₀ = {{ fmt(input.aoa - input.alpha0) }}°{{ i18n.ts._mech._punct.sep }}a₀ = {{ fmt(input.a0) }} /rad</span>
			<span :class="$style.note">{{ i18n.ts._mech._wing.note }}</span>
		</span>
	</template>
	<span v-else-if="input != null && view.reason !== ''" :class="$style.ng">{{ view.reason }}</span>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { parseWing, solveWing } from '@/utility/aerospace.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（AR= taper= aoa= a0= alpha0= n=） */
	source: string;
}>();

const seen = ref(false);
const input = parseWing(props.source);
const taper = ref(input?.taper ?? 0.5);

const view = computed(() => {
	const none = { title: '', reason: '', r: null, plan: [], planAxes: null, loadAxes: null };
	if (input == null) return { ...none, error: i18n.ts._mech._wing.invalid };
	const r = solveWing({ ...input, taper: taper.value });
	if (r == null || !Number.isFinite(r.e)) {
		return taper.value === input.taper ? { ...none, error: i18n.ts._mech._wing.invalid } : { ...none, error: null, reason: i18n.ts._mech._play.knobOut };
	}
	// 平面形は前縁と後縁を、翼弦の 1/4 の線をまっすぐにして描く（後退角なし）
	const plan: [number, number][] = [
		...r.chord.map(([y, c]): [number, number] => [y, c * 0.25]),
		...[...r.chord].reverse().map(([y, c]): [number, number] => [y, -c * 0.75]),
	];
	plan.push(plan[0]);
	return {
		error: null,
		title: i18n.tsx._mech._wing.title({ ar: fmt(input.AR), taper: fmt(taper.value) }),
		reason: '',
		r,
		plan,
		planAxes: axesOf([plan]),
		loadAxes: axesOf([r.load, r.elliptic], { zero: true }),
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
	font-size: 85%;
	color: var(--MI_THEME-error);
}
</style>
