<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[pipe D=50 L=10 V=2 e=0.045]: 円管の摩擦損失を、ムーディ線図の上の点と一緒に出す（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="pipe" :pendingHeight="params != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && view.r != null">
		<MkMfmPlot
			:xRange="X_RANGE"
			:yRange="Y_RANGE"
			:xTicks="X_TICKS"
			:yTicks="Y_TICKS"
			:series="view.series"
			:markers="view.marker"
			:bands="TRANSITION_BAND"
			xLabel="Re"
			yLabel="f"
			:ariaLabel="i18n.ts._mech._pipe.curve"
		/>
		<MkMfmKnob v-model="speed" label="V" :name="i18n.ts._mech._pipe.velocity" :min="speedMin" :max="speedMax" unit="m/s"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._pipe.loss }}: <b>Δp = {{ fmt(view.r.dp / 1000) }} kPa</b>{{ i18n.ts._mech._punct.open }}hf = {{ fmt(view.r.hf) }} m{{ i18n.ts._mech._punct.close }}</span>
			<span>Re = {{ fmt(view.r.re) }}{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._pipe[view.r.regime] }}{{ i18n.ts._mech._punct.close }}{{ i18n.ts._mech._punct.sep }}f = {{ fmt(view.r.f) }}{{ i18n.ts._mech._punct.sep }}e/D = {{ fmt(params.e / params.D) }}</span>
			<span>Q = {{ fmt(view.r.Q * 1000) }} L/s{{ params.zeta > 0 ? `${i18n.ts._mech._punct.sep}Σζ = ${fmt(params.zeta)}` : '' }}</span>
			<span v-if="view.r.regime === 'transition'" :class="$style.note">{{ i18n.ts._mech._pipe.transitionNote }}</span>
			<span v-if="pipeOutOfRange(view.r.re, params.e / params.D)" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._pipe.outOfRange }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._pipe.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { frictionFactor, parsePipe, pipeOutOfRange, solvePipe } from '@/utility/fluid.js';
import { decadeTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（D= L= e= V= か Q= nu= rho= zeta=） */
	source: string;
}>();

// ムーディ線図の軸（どちらも 10 の何乗か）
const X_RANGE: [number, number] = [3, 8];
const Y_RANGE: [number, number] = [Math.log10(0.008), Math.log10(0.1)];
const X_TICKS = decadeTicks(3, 8);
const Y_TICKS = [0.01, 0.02, 0.03, 0.05, 0.1].map(v => ({ v: Math.log10(v), label: String(v) }));
/** 背景に描く相対粗さ */
const ROUGHNESS = [0, 1e-5, 1e-4, 1e-3, 5e-3, 0.01, 0.05];
// 層流（64/Re、Re < 2300）と乱流（Colebrook、Re > 4000）のあいだの遷移域。どちらの式も当てはまらないので線を引かず、帯で示す
const TRANSITION_BAND = [{ from: Math.log10(2300), to: Math.log10(4000), label: i18n.ts._mech._pipe.transition }];

const seen = ref(false);
const params = parsePipe(props.source);
const speed = ref(params?.V ?? 2);
const speedMin = (params?.V ?? 2) / 20;
const speedMax = (params?.V ?? 2) * 5;

function turbulentCurve(rel: number): [number, number][] {
	return linspace(Math.log10(4000), 8, 40).map(lr => [lr, Math.log10(frictionFactor(10 ** lr, rel))]);
}

// 背景の線は 1 度だけ作る（見えてから）
let background: { points: [number, number][]; muted: boolean }[] | null = null;

function backgroundSeries() {
	if (background == null) {
		const laminar = linspace(3, Math.log10(2300), 10).map(lr => [lr, Math.log10(64 / 10 ** lr)] as [number, number]);
		background = [{ points: laminar, muted: false }, ...ROUGHNESS.map(rel => ({ points: turbulentCurve(rel), muted: true }))];
	}
	return background;
}

const view = computed(() => {
	const bad = { error: i18n.ts._mech._pipe.invalid, title: '', r: null, series: [], marker: [] };
	if (params == null) return bad;
	try {
		const r = solvePipe({ ...params, V: speed.value });
		if (!Number.isFinite(r.f) || !Number.isFinite(r.dp) || !(r.f > 0)) return bad;
		const rel = params.e / params.D;
		return {
			error: null,
			title: i18n.tsx._mech._pipe.title({ d: fmt(params.D), l: fmt(params.L) }),
			r,
			series: [...backgroundSeries(), { points: turbulentCurve(rel), muted: false }],
			marker: [[Math.log10(r.re), Math.log10(r.f)]] as [number, number][],
		};
	} catch {
		return bad;
	}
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

.warn {
	font-family: initial;
	color: var(--MI_THEME-warn);
}
</style>
