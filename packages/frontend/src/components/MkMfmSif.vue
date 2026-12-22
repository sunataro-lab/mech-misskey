<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[sif center a=10 W=100 sigma=100 KIc=30]: き裂の応力拡大係数 K と、破壊靭性との比・限界のき裂の長さ（Mech-Misskey で追加。mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="sif" :pendingHeight="input != null ? 260 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.k != null">
		<MkMfmPlot v-bind="view.axes" :series="[{ points: view.curve }]" :hlines="input.KIc > 0 ? [input.KIc] : []" :markers="[[a, view.k.K]]" xLabel="a mm" yLabel="K MPa√m" :ariaLabel="i18n.ts._mech._sif.plot"/>
		<MkMfmKnob v-model="a" :label="i18n.ts._mech._sif.a" :min="view.aMin" :max="view.aMax" :step="view.aStep" unit="mm"/>
		<span :class="$style.info">
			<span><b>K = {{ fmt(view.k.K) }} MPa√m</b>{{ i18n.ts._mech._punct.open }}Y = {{ fmt(view.k.Y) }}{{ i18n.ts._mech._punct.close }}</span>
			<span v-if="view.k.Kdeep != null">{{ i18n.ts._mech._sif.deep }} {{ fmt(view.k.Kdeep) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._sif.surf }} {{ fmt(view.k.Ksurf ?? NaN) }} MPa√m</span>
			<template v-if="input.KIc > 0">
				<span :class="view.k.K >= input.KIc ? $style.ng : undefined">{{ i18n.ts._mech._sif.ratio }}: {{ fmt(view.k.K / input.KIc) }}</span>
				<span v-if="view.ac != null">{{ i18n.ts._mech._sif.critical }}: <b>{{ fmt(view.ac) }} mm</b></span>
				<span v-else>{{ i18n.ts._mech._sif.noCritical }}</span>
			</template>
			<span :class="$style.note">{{ i18n.ts._mech._sif.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { criticalA, knobRange, parseSif, sifAt, sifMaxA } from '@/utility/fracture.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（形 a= W= t= c= sigma= KIc=） */
	source: string;
}>();

const seen = ref(false);
const input = parseSif(props.source);
const a = ref(input?.a ?? 10);

// 線と限界の長さは原文から 1 回だけ（つまみで変わらない）
const fixed = computed(() => {
	if (input == null || !seen.value) return null;
	const aMax = sifMaxA(input);
	const aMin = knobRange(input.a, aMax).min;
	const curve: [number, number][] = [];
	for (let i = 0; i <= 100; i++) {
		const x = aMin + (aMax - aMin) * i / 100;
		const k = sifAt(input, x);
		if (k != null) curve.push([x, k.K]);
	}
	const ac = input.KIc > 0 ? criticalA(input, input.KIc, aMax) : null;
	const series = input.KIc > 0 ? [curve, [[aMin, input.KIc], [aMax, input.KIc]] as [number, number][]] : [curve];
	return { aMax, aMin, curve, ac, axes: axesOf(series, { zero: true }) };
});

const view = computed(() => {
	const none = { title: '', k: null, curve: [], axes: null, ac: null, aMin: 0, aMax: 1, aStep: 1 };
	if (input == null) return { ...none, error: i18n.ts._mech._sif.invalid };
	const f = fixed.value;
	if (f == null) return { ...none, error: null };
	const k = sifAt(input, Math.min(a.value, f.aMax));
	return {
		error: null,
		title: i18n.tsx._mech._sif.title({ shape: i18n.ts._mech._sif[input.shape] }),
		k,
		curve: f.curve,
		axes: f.axes,
		ac: f.ac,
		aMin: f.aMin,
		aMax: f.aMax,
		aStep: Number((f.aMax / 200).toPrecision(2)),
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
