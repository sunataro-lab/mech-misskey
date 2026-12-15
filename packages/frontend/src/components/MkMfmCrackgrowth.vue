<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[crackgrowth C=1e-11 m=3 shape=center a0=1 W=100 ds=100 KIc=30]: Paris 則で、き裂が限界の長さまで伸びる回数（Mech-Misskey で追加。mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="crackgrowth" :pendingHeight="input != null ? 250 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<MkMfmPlot v-bind="view.axes" :series="[{ points: view.curve }]" :markers="view.marker" xLabel="N" yLabel="a mm" :ariaLabel="i18n.ts._mech._crackgrowth.plot"/>
		<MkMfmKnob v-model="ds" :label="i18n.ts._mech._crackgrowth.ds" :min="input.ds / 4" :max="input.ds * 2" :step="Number((input.ds / 40).toPrecision(2))" unit="MPa"/>
		<span :class="$style.info">
			<span v-if="view.r.N === 0" :class="$style.ng">{{ i18n.ts._mech._crackgrowth.already }}</span>
			<template v-else>
				<span>{{ i18n.ts._mech._crackgrowth.life }}: <b>N = {{ fmt(view.r.N) }}</b></span>
				<span>{{ view.r.critical ? i18n.tsx._mech._crackgrowth.toCritical({ a: fmt(view.r.aEnd) }) : i18n.tsx._mech._crackgrowth.toRange({ a: fmt(view.r.aEnd) }) }}</span>
			</template>
			<span :class="$style.note">{{ i18n.ts._mech._crackgrowth.note }}</span>
		</span>
	</template>
	<div v-else-if="input != null && seen" :class="$style.ng">{{ i18n.ts._mech._crackgrowth.invalid }}</div>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { parseCrackgrowth, solveParis } from '@/utility/fracture.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（C= m= shape= a0= W= ds= KIc=） */
	source: string;
}>();

const seen = ref(false);
const input = parseCrackgrowth(props.source);
const ds = ref(input?.ds ?? 100);

const view = computed(() => {
	const none = { title: '', r: null, curve: [], marker: [], axes: null };
	if (input == null) return { ...none, error: i18n.ts._mech._crackgrowth.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveParis({ ...input, ds: ds.value });
	const title = i18n.tsx._mech._crackgrowth.title({ shape: i18n.ts._mech._sif[input.shape] });
	if (r == null) return { ...none, title, error: null };
	// 図は（回数, a）
	const curve = r.curve.map(([x, n]) => [n, x] as [number, number]);
	return {
		error: null,
		title,
		r,
		curve,
		marker: [[r.N, r.aEnd]] as [number, number][],
		axes: axesOf([curve], { zero: true }),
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
