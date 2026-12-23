<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[sandwich L=1000 b=100 tf=1 tc=20 Ef=70000 Gc=50 P=1000]: サンドイッチパネルを、はりとして曲げとせん断のたわみ・面材と心材の応力を出す（Mech-Misskey で追加。mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="sandwich" :pendingHeight="input != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<MkMfmPlot v-bind="view.axes" :series="[{ points: view.total }, { points: view.bend, muted: true }]" :markers="[[tc, view.r.w]]" xLabel="tc mm" yLabel="w mm" :ariaLabel="i18n.ts._mech._sandwich.plot"/>
		<MkMfmKnob v-model="tc" :label="i18n.ts._mech._sandwich.tc" :min="view.tcMin" :max="view.tcMax" :step="view.tcStep" unit="mm"/>
		<span :class="$style.info">
			<span><b>w = {{ fmt(view.r.w) }} mm</b>{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._sandwich.bend }} {{ fmt(view.r.wBend) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._sandwich.shear }} {{ fmt(view.r.wShear) }}{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._sandwich.face }}: <b>σf = {{ fmt(view.r.sigmaF) }} MPa</b>{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._sandwich.core }}: τc = {{ fmt(view.r.tauC) }} MPa</span>
			<span>D = {{ fmt(view.r.D) }} N·mm²{{ i18n.ts._mech._punct.sep }}S = {{ fmt(view.r.Sshear) }} N{{ i18n.ts._mech._punct.sep }}M = {{ fmt(view.r.M) }} N·mm</span>
			<span>{{ i18n.ts._mech._sandwich.mass }}: {{ fmt(view.r.massRatio) }}{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._sandwich.solid }} {{ fmt(view.r.hSolid) }} mm{{ i18n.ts._mech._punct.close }}</span>
			<span v-for="w in unitWarnings" :key="w" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ w === 'ef' ? i18n.ts._mech._sandwich.lowEf : i18n.ts._mech._sandwich.lowGc }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._sandwich.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { parseSandwich, sandwichUnitWarnings, solveSandwich } from '@/utility/composite.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（L= b= tf= tc= Ef= Gc= rhof= rhoc= P= support=） */
	source: string;
}>();

const seen = ref(false);
// 原文が変わったら読み直し、つまみも書いた値に戻す（ノートの編集やプレビュー）
const input = computed(() => parseSandwich(props.source));
const tc = ref(input.value?.tc ?? 20);
watch(input, (v) => { tc.value = v?.tc ?? 20; });
const unitWarnings = computed(() => input.value != null ? sandwichUnitWarnings(input.value) : []);

const view = computed(() => {
	const none = { title: '', r: null, total: [], bend: [], axes: null, tcMin: 0, tcMax: 1, tcStep: 1 };
	const p = input.value;
	if (p == null) return { ...none, error: i18n.ts._mech._sandwich.invalid };
	// つまみと図は、書いた心材の厚さの 1/4〜4 倍
	const tcMin = p.tc / 4;
	const tcMax = p.tc * 4;
	const tcStep = Number((p.tc / 40).toPrecision(2));
	const total: [number, number][] = [];
	const bend: [number, number][] = [];
	for (let i = 0; i <= 60; i++) {
		const t = tcMin + (tcMax - tcMin) * i / 60;
		const s = solveSandwich({ ...p, tc: t });
		total.push([t, s.w]);
		bend.push([t, s.wBend]);
	}
	const r = solveSandwich({ ...p, tc: tc.value });
	return {
		error: null,
		title: i18n.tsx._mech._sandwich.title({ support: p.support === 'simple' ? i18n.ts._mech._sandwich.simple : i18n.ts._mech._sandwich.cantilever }),
		r,
		total,
		bend,
		axes: axesOf([total, bend], { zero: true }),
		tcMin,
		tcMax,
		tcStep,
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
	color: var(--MI_THEME-warn);
}

.note {
	font-family: initial;
	opacity: 0.7;
}
</style>
