<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[rocket isp=300,350 mr=4,3]: ツィオルコフスキーの式と多段化（Mech-Misskey で追加。mech.7） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="rocket" :pendingHeight="input != null ? 220 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<span :class="$style.bars" role="group" :aria-label="i18n.ts._mech._rocket.bars">
			<span v-for="(dv, i) in view.r.stages" :key="i" :class="$style.row">
				<span :class="$style.label">{{ i18n.tsx._mech._rocket.stage({ n: i + 1 }) }}</span>
				<span :class="$style.track"><span :class="$style.bar" :style="{ width: `${100 * dv / view.max}%` }"></span></span>
				<span :class="$style.value">{{ fmt(dv / 1000) }} km/s</span>
			</span>
		</span>
		<MkMfmPlot v-if="view.curve != null" v-bind="view.curve.axes" :series="[{ points: view.curve.points }]" :markers="[[view.r.stages.length, view.r.total / 1000]]" :xLabel="i18n.ts._mech._rocket.stages" yLabel="Δv km/s" :ariaLabel="i18n.ts._mech._rocket.staging"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._rocket.total }}: <b>Δv = {{ fmt(view.r.total / 1000) }} km/s</b></span>
			<span v-for="(m, i) in view.r.mr" :key="i">{{ i + 1 }}: Isp = {{ fmt(input.isp[i]) }} s{{ i18n.ts._mech._punct.sep }}m₀/m_f = {{ fmt(m) }}</span>
			<span :class="$style.note">{{ input.kind === 'split' ? i18n.ts._mech._rocket.noteSplit : i18n.ts._mech._rocket.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { parseRocket, rocketDeltaV, stagingCurve } from '@/utility/aerospace.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（isp= mr=、または isp= eps= pay=） */
	source: string;
}>();

const seen = ref(false);
const input = parseRocket(props.source);

const view = computed(() => {
	if (input == null) return { error: i18n.ts._mech._rocket.invalid, title: '', r: null, max: 1, curve: null };
	const r = rocketDeltaV(input);
	if (!r.stages.every(Number.isFinite)) return { error: i18n.ts._mech._rocket.invalid, title: '', r: null, max: 1, curve: null };
	// 同じ段に分けるときは、段の数を 1〜5 にしたときの Δv も描く（1 段目の比推力と構造係数で）
	let curve = null;
	if (input.kind === 'split') {
		const points = stagingCurve(input.isp[0], input.eps[0], input.pay).map(([n, v]): [number, number] => [n, v / 1000]);
		curve = { points, axes: axesOf([points], { zero: true }) };
	}
	return { error: null, title: i18n.tsx._mech._rocket.title({ n: r.stages.length }), r, max: Math.max(...r.stages, 1), curve };
});
</script>

<style module lang="scss">
.bars {
	display: flex;
	flex-direction: column;
	gap: 4px;
	font-size: 80%;
}

.row {
	display: grid;
	grid-template-columns: 4em 1fr 6.5em;
	gap: 6px;
	align-items: center;
}

.label {
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.track {
	height: 0.9em;
	border-radius: 4px;
	background: var(--MI_THEME-buttonBg);
	overflow: hidden;
}

.bar {
	display: block;
	height: 100%;
	background: var(--MI_THEME-accent);
}

.value {
	font-family: monospace;
	text-align: right;
}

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
