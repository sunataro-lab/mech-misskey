<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[fin L=50 d=5 h=25 k=200]: フィン（ピン・板）の温度分布と放熱量・効率（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="fin" :pendingHeight="params != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && view.r != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="[{ points: view.curve }]" :hlines="[params.Tinf]" xLabel="x mm" yLabel="T °C" :ariaLabel="i18n.ts._mech._fin.curve"/>
		<MkMfmKnob v-model="length" label="L" :min="lengthMin" :max="lengthMax" unit="mm"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._fin.heat }}: <b>q = {{ fmt(view.r.q) }} W</b>{{ params.d == null ? ` ${i18n.ts._mech._fin.perWidth}` : '' }}</span>
			<span>{{ i18n.ts._mech._fin.efficiency }}: η = {{ fmt(view.r.eta * 100) }} %、{{ i18n.ts._mech._fin.effectiveness }}: ε = {{ fmt(view.r.eff) }}</span>
			<span>m = {{ fmt(view.r.m) }} 1/m、mL = {{ fmt(view.r.mL) }}、T(L) = {{ fmt(view.r.temp(length)) }} °C</span>
			<span :class="$style.note">{{ params.tip === 'ins' ? i18n.ts._mech._fin.tipIns : i18n.ts._mech._fin.tipConv }}</span>
			<span v-if="view.r.mL > 3" :class="$style.note">{{ i18n.ts._mech._fin.tooLong }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { parseFin, solveFin } from '@/utility/heat-transfer.js';
import type { FinResult } from '@/utility/heat-transfer.js';
import { linspace } from '@/utility/mech-args.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（L= d= か t= h= k= Tb= Tinf= tip=） */
	source: string;
}>();

const seen = ref(false);
const params = parseFin(props.source);
const length = ref(params?.L ?? 50);
const lengthMin = (params?.L ?? 50) / 5;
const lengthMax = (params?.L ?? 50) * 3;

const view = computed((): { error: string | null; title: string; r: FinResult | null; axes: PlotAxes | null; curve: [number, number][] } => {
	const bad = { error: i18n.ts._mech._fin.invalid, title: '', r: null, axes: null, curve: [] };
	if (params == null) return bad;
	let r: FinResult;
	try {
		r = solveFin(params, length.value);
	} catch {
		return bad;
	}
	if (!Number.isFinite(r.q) || !Number.isFinite(r.m)) return bad;
	const curve = linspace(0, length.value, 60).map(x => [x, r.temp(x)] as [number, number]);
	const shape = params.d != null ? i18n.tsx._mech._fin.pin({ d: fmt(params.d) }) : i18n.tsx._mech._fin.plate({ t: fmt(params.t ?? 0) });
	return {
		error: null,
		title: i18n.tsx._mech._fin.title({ shape, length: fmt(length.value) }),
		r,
		// 縦軸は周りの温度から根元の温度まで（つまみを動かしても変えない）
		axes: axesOf([curve, [[0, params.Tb], [0, params.Tinf]]], { xRange: [0, length.value] }),
		curve,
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
