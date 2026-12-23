<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[aircraft W=50000 S=30 CD0=0.025 AR=8 e=0.8]: 揚抗曲線・必要推力の曲線・ブレゲーの航続距離（Mech-Misskey で追加。mech.7） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="aircraft" :pendingHeight="input != null ? 400 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<MkMfmPlot v-bind="view.polarAxes" :series="[{ points: view.r.polar }]" :markers="[[input.CD0 * 2, Math.sqrt(input.CD0 / view.r.k)]]" xLabel="CD" yLabel="CL" :ariaLabel="i18n.ts._mech._aircraft.polar"/>
		<MkMfmPlot v-bind="view.thrustAxes" :series="[{ points: view.r.thrust.total }, { points: view.r.thrust.parasite, muted: true }, { points: view.r.thrust.induced, muted: true }]" :markers="[[view.r.Vmd, view.r.Tmin / force.div]]" xLabel="V m/s" :yLabel="`T ${force.unit}`" :ariaLabel="i18n.ts._mech._aircraft.thrust"/>
		<MkMfmKnob v-model="weight" label="W" :name="i18n.ts._mech._aircraft.weight" :min="weightMin" :max="weightMax" unit="N"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._aircraft.ldmax }}: <b>(L/D)max = {{ fmt(view.r.LDmax) }}</b>{{ i18n.ts._mech._punct.open }}V = {{ fmt(view.r.Vmd) }} m/s{{ i18n.ts._mech._punct.sep }}T = {{ fmt(view.r.Tmin / force.div) }} {{ force.unit }}{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._aircraft.minPower }}: V = {{ fmt(view.r.Vmp) }} m/s</span>
			<span>{{ i18n.ts._mech._aircraft.range }}: <b>{{ fmt(view.r.range) }} km</b>{{ i18n.ts._mech._punct.open }}V = {{ fmt(view.r.Vcruise) }} m/s{{ i18n.ts._mech._punct.sep }}L/D = {{ fmt(view.r.LDcruise) }}{{ i18n.ts._mech._punct.close }}</span>
			<span>ρ = {{ fmt(input.rho) }} kg/m³{{ i18n.ts._mech._punct.sep }}k = 1/(πeAR) = {{ fmt(view.r.k) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._aircraft.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { parseAircraft, solveAircraft } from '@/utility/aerospace.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（W= S= CD0= AR= e=、rho= か h=、ct= fuel=） */
	source: string;
}>();

const seen = ref(false);
const input = parseAircraft(props.source);
// 重さのつまみ（書いた値の半分から 2 倍まで）
const weightMin = (input?.W ?? 50000) / 2;
const weightMax = (input?.W ?? 50000) * 2;
const weight = ref(input?.W ?? 50000);
// 力の単位は書いた重さで決める（模型のように軽いものは N のまま）
const force = (input?.W ?? 50000) < 1000 ? { unit: 'N', div: 1 } : { unit: 'kN', div: 1000 };

const view = computed(() => {
	if (input == null) return { error: i18n.ts._mech._aircraft.invalid, title: '', r: null, polarAxes: null, thrustAxes: null };
	const r = solveAircraft({ ...input, W: weight.value });
	const scaled = (pts: [number, number][]) => pts.map(([v, t]): [number, number] => [v, t / force.div]);
	r.thrust = { total: scaled(r.thrust.total), parasite: scaled(r.thrust.parasite), induced: scaled(r.thrust.induced) };
	if (![r.LDmax, r.Vmd, r.range].every(Number.isFinite)) return { error: i18n.ts._mech._aircraft.invalid, title: '', r: null, polarAxes: null, thrustAxes: null };
	return {
		error: null,
		title: i18n.tsx._mech._aircraft.title({ w: `${fmt(weight.value / force.div)} ${force.unit}`, s: fmt(input.S) }),
		r,
		polarAxes: axesOf([r.polar], { zero: true }),
		thrustAxes: axesOf([r.thrust.total, r.thrust.parasite, r.thrust.induced], { zero: true }),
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
