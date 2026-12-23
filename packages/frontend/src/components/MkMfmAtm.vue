<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[atm 10000]: 国際標準大気の気温・気圧・密度・音速（Mech-Misskey で追加。mech.7） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="atm" :pendingHeight="input != null ? 260 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.s != null">
		<MkMfmPlot v-bind="AXES" :series="[{ points: PROFILE }]" :markers="[[view.s.T, view.s.z / 1000]]" :hlines="[view.s.z / 1000]" xLabel="T K" yLabel="z km" :ariaLabel="i18n.ts._mech._atm.profile"/>
		<MkMfmKnob v-model="altitude" label="z" :name="i18n.ts._mech._atm.altitude" :min="0" :max="ATM_MAX_ALTITUDE / 1000" :step="0.1" unit="km"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._atm.temperature }}: <b>T = {{ fmt(view.s.T) }} K</b>{{ i18n.ts._mech._punct.open }}{{ fmt(view.s.T - 273.15) }} °C{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._atm.pressure }}: <b>p = {{ fmt(view.s.p / 1000) }} kPa</b>{{ i18n.ts._mech._punct.open }}p/p₀ = {{ fmt(view.s.p / 101325) }}{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._atm.density }}: ρ = {{ fmt(view.s.rho) }} kg/m³{{ i18n.ts._mech._punct.open }}ρ/ρ₀ = {{ fmt(view.s.rho / RHO0) }}{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._atm.sound }}: a = {{ fmt(view.s.a) }} m/s</span>
			<span>{{ i18n.ts._mech._atm.layer }}: {{ LAYER_NAMES[view.s.layer] }}{{ i18n.ts._mech._punct.open }}H = {{ fmt(view.s.H / 1000) }} km{{ i18n.ts._mech._punct.close }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._atm.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { ATM_MAX_ALTITUDE, atmProfile, atmosphere, parseAtm } from '@/utility/aerospace.js';
import type { AtmState } from '@/utility/aerospace.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（幾何高度 m、`10km`、`h=10000`） */
	source: string;
}>();

const PROFILE = atmProfile();
const AXES = axesOf([PROFILE]);
const RHO0 = atmosphere(0)!.rho;
const LAYER_NAMES = [
	i18n.ts._mech._atm.troposphere,
	i18n.ts._mech._atm.tropopause,
	i18n.ts._mech._atm.stratosphere,
	i18n.ts._mech._atm.stratosphere,
	i18n.ts._mech._atm.stratopause,
	i18n.ts._mech._atm.mesosphere,
	i18n.ts._mech._atm.mesosphere,
];

const seen = ref(false);
const input = parseAtm(props.source);
// つまみは km（書いた値を丸めないよう、そのまま入れる）
const altitude = ref((input?.z ?? 0) / 1000);

const view = computed((): { error: string | null; title: string; s: AtmState | null } => {
	if (input == null) return { error: i18n.ts._mech._atm.invalid, title: '', s: null };
	const s = atmosphere(altitude.value * 1000);
	if (s == null) return { error: i18n.ts._mech._atm.invalid, title: '', s: null };
	return { error: null, title: i18n.tsx._mech._atm.title({ z: fmt(s.z / 1000) }), s };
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
