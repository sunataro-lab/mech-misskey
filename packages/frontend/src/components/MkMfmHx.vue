<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[hx Th=150 Tc=20 Ch=2000 Cc=4000 UA=1500 flow=counter]: 熱交換器の温度分布を ε-NTU 法で出す（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="hx" :pendingHeight="params != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && view.r != null && view.axes != null">
		<MkMfmPlot
			v-bind="view.axes"
			:series="[{ points: view.r.profile.map(([z, th]) => [z, th]) }, { points: view.r.profile.map(([z, , tc]) => [z, tc]), muted: true }]"
			:xLabel="i18n.ts._mech._hx.position"
			yLabel="T °C"
			:ariaLabel="i18n.ts._mech._hx.curve"
		/>
		<MkMfmKnob v-model="ua" label="UA" :min="uaMin" :max="uaMax" unit="W/K"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._hx.heat }}: <b>Q = {{ fmt(view.r.q / 1000) }} kW</b>（ε = {{ fmt(view.r.eps) }}）</span>
			<span>NTU = {{ fmt(view.r.ntu) }}、Cr = Cmin/Cmax = {{ fmt(view.r.cr) }}</span>
			<span>{{ i18n.ts._mech._hx.hot }}: {{ fmt(params.Th) }} → {{ fmt(view.r.ThOut) }} °C、{{ i18n.ts._mech._hx.cold }}: {{ fmt(params.Tc) }} → {{ fmt(view.r.TcOut) }} °C</span>
			<span :class="$style.note">{{ i18n.ts._mech._hx.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { parseHx, solveHx } from '@/utility/heat-transfer.js';
import type { HxResult } from '@/utility/heat-transfer.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（Th= Tc= Ch= Cc= UA= flow=counter|parallel） */
	source: string;
}>();

const seen = ref(false);
const params = parseHx(props.source);
const ua = ref(params?.UA ?? 1500);
const uaMin = (params?.UA ?? 1500) / 10;
const uaMax = (params?.UA ?? 1500) * 5;

const view = computed((): { error: string | null; title: string; r: HxResult | null; axes: PlotAxes | null } => {
	const bad = { error: i18n.ts._mech._hx.invalid, title: '', r: null, axes: null };
	if (params == null) return bad;
	let r: HxResult;
	try {
		r = solveHx(params, ua.value);
	} catch {
		return bad;
	}
	if (!Number.isFinite(r.q) || r.profile.some(([, a, b]) => !Number.isFinite(a) || !Number.isFinite(b))) return bad;
	return {
		error: null,
		title: params.flow === 'counter' ? i18n.ts._mech._hx.counter : i18n.ts._mech._hx.parallel,
		r,
		// 縦軸は 2 つの入口の温度で決める（つまみを動かしても変えない）
		axes: axesOf([[[0, params.Th], [1, params.Tc]]], { xRange: [0, 1] }),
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
