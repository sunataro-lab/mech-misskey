<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[nozzle area=4 gamma=1.4]: ラバルノズルの中のマッハ数・圧力・温度と垂直衝撃波（Mech-Misskey で追加。mech.7） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="nozzle" :pendingHeight="input != null ? 360 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<MkMfmPlot v-bind="view.shapeAxes" :series="[{ points: view.r.shape }, { points: view.r.shape.map(([x, a]) => [x, -a]) }]" :markers="view.r.shock != null ? [[view.r.shock.x, 0]] : []" xLabel="x" yLabel="A/A*" :ariaLabel="i18n.ts._mech._nozzle.shape"/>
		<MkMfmPlot v-bind="view.flowAxes" :series="[{ points: view.r.M }, { points: view.r.p, muted: true }]" xLabel="x" yLabel="M, p/p₀" :ariaLabel="i18n.ts._mech._nozzle.flow"/>
		<MkMfmKnob v-model="area" label="Ae/A*" :name="i18n.ts._mech._nozzle.areaRatio" :min="areaMin" :max="areaMax" :step="0.01"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._nozzle.exit }}: <b>M = {{ fmt(view.r.Me) }}</b>{{ i18n.ts._mech._punct.sep }}p/p₀ = {{ fmt(view.r.pe) }}{{ i18n.ts._mech._punct.sep }}T/T₀ = {{ fmt(view.r.Te) }}</span>
			<span v-if="view.r.shock != null">{{ i18n.ts._mech._nozzle.shock }}: M₁ = {{ fmt(view.r.shock.M1) }} → M₂ = {{ fmt(view.r.shock.M2) }}{{ i18n.ts._mech._punct.sep }}p₀₂/p₀₁ = {{ fmt(view.r.shock.p02p01) }}</span>
			<span>γ = {{ fmt(input.gamma) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._nozzle.note }}</span>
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
import { parseNozzle, solveNozzle } from '@/utility/aerospace.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（area= gamma= shock=、sub） */
	source: string;
}>();

const seen = ref(false);
const input = parseNozzle(props.source);
// 出口の面積比のつまみ（衝撃波があるときは、衝撃波の場所より広い範囲だけ）
// 書いた面積比がつまみの下限より小さくても、範囲の外にしない
const areaMin = input != null && input.shock > 1 ? input.shock : Math.min(1.05, input?.area ?? 1.05);
const areaMax = Math.max(10, input?.area ?? 4);
const area = ref(input?.area ?? 4);

const view = computed(() => {
	const none = { title: '', reason: '', r: null, shapeAxes: null, flowAxes: null };
	if (input == null) return { ...none, error: i18n.ts._mech._nozzle.invalid };
	if (!(area.value > 1) || (input.shock > 1 && area.value < input.shock)) return { ...none, error: null, reason: i18n.ts._mech._play.knobOut };
	const r = solveNozzle({ ...input, area: area.value });
	if (!Number.isFinite(r.Me)) return { ...none, error: input.area === area.value ? i18n.ts._mech._nozzle.invalid : null, reason: i18n.ts._mech._play.knobOut };
	const kind = input.subsonic ? 'sub' : r.shock != null ? 'shock' : 'super';
	return {
		error: null,
		title: i18n.tsx._mech._nozzle.title({ area: fmt(area.value), kind: i18n.ts._mech._nozzle[kind] }),
		reason: '',
		r,
		shapeAxes: axesOf([r.shape, r.shape.map(([x, a]): [number, number] => [x, -a])]),
		flowAxes: axesOf([r.M, r.p], { zero: true }),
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
