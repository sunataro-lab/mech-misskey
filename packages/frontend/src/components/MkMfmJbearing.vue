<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[jbearing D=50 L=25 c=0.025 W=2000 n=3000 eta=20]: すべり軸受の短軸受の近似（Ocvirk）。偏心率・最小の油膜の厚さ・圧力の分布（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="jbearing" :pendingHeight="input != null ? 420 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._jbearing.title : ''">
	<template v-if="input != null && view.r != null">
		<template v-if="view.around != null && view.across != null">
			<!-- 近似の外でも枠は残す（荷重のスライダーを動かしたときに下のノートが揺れないように） -->
			<MkMfmPlot v-bind="view.around.axes" :series="view.r.outside ? [] : [{ points: view.around.points }]" :markers="view.r.outside ? [] : [[view.r.thetaMax, view.r.pMax]]" xLabel="θ °" yLabel="p MPa" :ariaLabel="i18n.ts._mech._jbearing.plotAround"/>
			<MkMfmPlot v-bind="view.across.axes" :series="view.r.outside ? [] : [{ points: view.across.points }]" xLabel="z mm" yLabel="p MPa" :ariaLabel="i18n.ts._mech._jbearing.plotAcross"/>
		</template>
		<MkMfmKnob v-model="W" :label="i18n.ts._mech._jbearing.W" :min="knob.min" :max="knob.max" :step="knob.step" unit="N"/>
		<span :class="$style.info">
			<template v-if="view.r.outside">
				<span :class="$style.warn"><b>{{ i18n.ts._mech._jbearing.outside }}</b></span>
				<span aria-hidden="true">—</span>
				<span aria-hidden="true">—</span>
			</template>
			<template v-else>
				<span><b>ε = {{ fmt(view.r.eps, 3) }}{{ i18n.ts._mech._punct.sep }}h_min = {{ fmt(view.r.hmin * 1000) }} µm</b></span>
				<span>{{ i18n.ts._mech._jbearing.phi }} {{ fmt(view.r.phi, 3) }}°{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._jbearing.pMax }} {{ fmt(view.r.pMax) }} MPa{{ i18n.ts._mech._punct.open }}θ = {{ fmt(view.r.thetaMax, 3) }}°{{ i18n.ts._mech._punct.close }}</span>
				<span>{{ i18n.ts._mech._jbearing.friction }} μ = {{ fmt(view.r.mu, 3) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._jbearing.power }} {{ fmt(view.r.power) }} W</span>
			</template>
			<span>S = {{ fmt(view.r.S, 3) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._jbearing.pBar }} {{ fmt(view.r.pBar) }} MPa{{ i18n.ts._mech._punct.sep }}η = {{ fmt(input.eta * 1000) }} mPa·s<template v-if="input.vg != null">{{ i18n.ts._mech._punct.open }}ISO VG {{ input.vg }}{{ i18n.ts._mech._punct.close }}</template></span>
			<span v-if="input.vg != null" :class="$style.note">{{ i18n.ts._mech._jbearing.vgNote }}</span>
			<span v-if="view.r.wide" :class="$style.warn">{{ i18n.ts._mech._jbearing.wide }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._jbearing.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { jbearingProfiles, loadKnob, parseJbearing, solveJbearing } from '@/utility/tribology.js';
import { axesOf } from '@/utility/mech-plot.js';
import { niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（D= L= c= W= n= と、eta= か vg=（rho=）） */
	source: string;
}>();

const seen = ref(false);
const input = parseJbearing(props.source);
const W = ref(input?.W ?? 1);
const knob = loadKnob(input?.W ?? 1);

const view = computed(() => {
	const none = { r: null, around: null, across: null };
	if (input == null) return { ...none, error: i18n.ts._mech._jbearing.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveJbearing(input, Math.min(Math.max(W.value, knob.min), knob.max));
	if (r.outside) {
		// 線は描かず、枠と軸だけを残す（軸は 0〜1 MPa の仮の値）
		const aroundBox: [number, number][] = [[0, 0], [360, 1]];
		const acrossBox: [number, number][] = [[-input.L / 2, 0], [input.L / 2, 1]];
		const around = { points: [], axes: { ...axesOf([aroundBox], { zero: true, xRange: [0, 360] }), xTicks: niceTicks(0, 360, 4) } };
		return { error: null, r, around, across: { points: [], axes: axesOf([acrossBox], { zero: true }) } };
	}
	const p = jbearingProfiles(input, r);
	const around = { points: p.around, axes: { ...axesOf([p.around], { zero: true, xRange: [0, 360] }), xTicks: niceTicks(0, 360, 4) } };
	return { error: null, r, around, across: { points: p.across, axes: axesOf([p.across], { zero: true }) } };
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
	color: var(--MI_THEME-warn);
}
</style>
