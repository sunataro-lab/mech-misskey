<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[hertz sphere R1=10 F=100]: ヘルツの接触の半径・最大の圧力と、軸の上の応力の分布（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="hertz" :pendingHeight="input != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="[[view.r.zTau, view.r.tauMax]]" xLabel="z mm" yLabel="σ MPa" :ariaLabel="i18n.ts._mech._hertz.plot"/>
		<MkMfmKnob v-model="load" :label="input.shape === 'sphere' ? i18n.ts._mech._hertz.F : i18n.ts._mech._hertz.q" :min="knob.min" :max="knob.max" :step="knob.step" :unit="input.shape === 'sphere' ? 'N' : 'N/mm'"/>
		<span :class="$style.info">
			<span><b>{{ input.shape === 'sphere' ? i18n.ts._mech._hertz.radius : i18n.ts._mech._hertz.halfWidth }} a = {{ fmt(view.r.a) }} mm{{ i18n.ts._mech._punct.sep }}p0 = {{ fmt(view.r.p0) }} MPa</b></span>
			<span>{{ i18n.ts._mech._hertz.mean }} {{ fmt(view.r.pm) }} MPa<template v-if="view.r.delta != null">{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._hertz.approach }} {{ fmt(view.r.delta * 1000) }} µm</template></span>
			<span>{{ i18n.ts._mech._hertz.tauMax }}: {{ fmt(view.r.tauMax) }} MPa{{ i18n.ts._mech._punct.open }}{{ fmt(view.r.tauMax / view.r.p0, 3) }} p0{{ i18n.ts._mech._punct.close }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._hertz.depth }} {{ fmt(view.r.zTau) }} mm{{ i18n.ts._mech._punct.open }}{{ fmt(view.r.zTau / view.r.a, 3) }} a{{ i18n.ts._mech._punct.close }}</span>
			<span>R = {{ fmt(view.r.R) }} mm{{ i18n.ts._mech._punct.sep }}E* = {{ fmt(view.r.Estar / 1000) }} GPa</span>
			<span v-if="view.r.large" :class="$style.warn">{{ i18n.ts._mech._hertz.large }}</span>
			<span :class="$style.note">{{ i18n.tsx._mech._hertz.note({ nu: fmt(input.nu1) }) }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { hertzProfile, loadKnob, parseHertz, solveHertz } from '@/utility/tribology.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（sphere|cylinder R1= R2= F= q= E1= nu1= E2= nu2=） */
	source: string;
}>();

const seen = ref(false);
const input = parseHertz(props.source);
const load = ref(input?.load ?? 1);
const knob = loadKnob(input?.load ?? 1);

const view = computed(() => {
	const none = { title: '', r: null, series: [], axes: null };
	if (input == null) return { ...none, error: i18n.ts._mech._hertz.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveHertz(input, Math.min(Math.max(load.value, knob.min), knob.max));
	const p = hertzProfile(input, r);
	return {
		error: null,
		title: i18n.tsx._mech._hertz.title({ shape: i18n.ts._mech._hertz[input.shape] }),
		r,
		series: [{ points: p.tau }, { points: p.sz, muted: true }, { points: p.sr, muted: true }],
		axes: axesOf([p.tau, p.sz, p.sr], { zero: true }),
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

.warn {
	color: var(--MI_THEME-warn);
}
</style>
