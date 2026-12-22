<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[mixrule Vf=0.6 fiber=cf matrix=ep]: 繊維と樹脂から、一方向材の弾性率を複合則と Halpin-Tsai の式で出す（Mech-Misskey で追加。mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="mixrule" :pendingHeight="input != null ? 260 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<MkMfmPlot v-bind="view.axes" :series="[{ points: view.e2 }, { points: view.reuss, muted: true }]" :markers="[[vf, view.r.E2 / 1000]]" xLabel="Vf" yLabel="E2 GPa" :ariaLabel="i18n.ts._mech._mixrule.e2"/>
		<MkMfmKnob v-model="vf" :label="i18n.ts._mech._mixrule.vf" :min="0" :max="0.8" :step="0.01"/>
		<span :class="$style.info">
			<span><b>E1 = {{ fmt(view.r.E1 / 1000) }} GPa</b>{{ i18n.ts._mech._punct.sep }}<b>E2 = {{ fmt(view.r.E2 / 1000) }} GPa</b></span>
			<span>G12 = {{ fmt(view.r.G12 / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}ν12 = {{ fmt(view.r.nu12) }}</span>
			<span>{{ i18n.ts._mech._mixrule.fiber }}: Ef1 = {{ fmt(input.fiber.E1 / 1000) }}{{ i18n.ts._mech._punct.sep }}Ef2 = {{ fmt(input.fiber.E2 / 1000) }}{{ i18n.ts._mech._punct.sep }}Gf12 = {{ fmt(input.fiber.G12 / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}νf12 = {{ fmt(input.fiber.nu12) }}</span>
			<span>{{ i18n.ts._mech._mixrule.matrix }}: Em = {{ fmt(input.matrix.E / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}νm = {{ fmt(input.matrix.nu) }}{{ i18n.ts._mech._punct.sep }}ξ2 = {{ fmt(input.xi2) }}{{ i18n.ts._mech._punct.sep }}ξ12 = {{ fmt(input.xi12) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._mixrule.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { halpinTsai, mixture, parseMixrule } from '@/utility/composite.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（Vf= fiber= matrix= Ef1= Ef2= Gf12= nuf12= Em= num= xi2= xi12=） */
	source: string;
}>();

const seen = ref(false);
const input = parseMixrule(props.source);
const vf = ref(input?.Vf ?? 0.6);

const view = computed(() => {
	const none = { title: '', r: null, e2: [], reuss: [], axes: null };
	if (input == null) return { ...none, error: i18n.ts._mech._mixrule.invalid };
	const r = mixture({ ...input, Vf: vf.value });
	const e2: [number, number][] = [];
	const reuss: [number, number][] = [];
	for (let i = 0; i <= 40; i++) {
		const v = i * 0.02;
		e2.push([v, halpinTsai(input.fiber.E2, input.matrix.E, input.xi2, v) / 1000]);
		reuss.push([v, halpinTsai(input.fiber.E2, input.matrix.E, 0, v) / 1000]);
	}
	return {
		error: null,
		title: i18n.tsx._mech._mixrule.title({ fiber: input.fiber.name, matrix: input.matrix.name, vf: fmt(vf.value) }),
		r,
		e2,
		reuss,
		axes: axesOf([e2, reuss], { zero: true }),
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
