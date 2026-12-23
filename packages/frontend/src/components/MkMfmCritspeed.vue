<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[critspeed L=1000 d=30 disk=300,5;700,10]: 両端を単純支持した回転軸の 1 次の危険速度（レイリー・ダンケルレイ・固有値）（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="critspeed" :pendingHeight="parsedOk ? 260 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.r != null && view.axes != null && view.s != null">
		<MkMfmPlot
			v-bind="view.axes"
			:series="[{ points: view.shape }]"
			:markers="view.markers"
			:hlines="[0]"
			xLabel="x mm"
			:yLabel="i18n.ts._mech._critspeed.deflection"
			:ariaLabel="i18n.ts._mech._critspeed.curve"
		/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._critspeed.exact }}: <b>Nc = {{ fmt(view.r.exact) }} rpm</b></span>
			<span>{{ i18n.ts._mech._critspeed.rayleigh }}: {{ fmt(view.r.rayleigh) }} rpm{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._critspeed.dunkerley }}: {{ fmt(view.r.dunkerley) }} rpm</span>
			<span v-if="view.s.self">{{ i18n.ts._mech._critspeed.shaftOnly }}: {{ fmt(view.r.shaftOnly) }} rpm</span>
			<span>{{ i18n.ts._mech._critspeed.maxDefl }}: {{ fmt(view.r.maxDefl * 1000) }} µm</span>
			<span :class="$style.note">{{ i18n.ts._mech._critspeed.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { parseCritspeed, solveCritspeed } from '@/utility/vibration.js';
import type { CritResult, CritShaft } from '@/utility/vibration.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（L= d= disk=位置,質量;… E= rho= self=） */
	source: string;
}>();

const seen = ref(false);
const parsedOk = computed(() => parseCritspeed(props.source) != null);

const view = computed((): { error: string | null; title: string; s: CritShaft | null; r: CritResult | null; axes: PlotAxes | null; shape: [number, number][]; markers: [number, number][] } => {
	const bad = { error: i18n.ts._mech._critspeed.invalid, title: '', s: null, r: null, axes: null, shape: [], markers: [] };
	const s = parseCritspeed(props.source);
	if (s == null) return bad;
	let r: CritResult;
	try {
		r = solveCritspeed(s);
	} catch {
		return bad;
	}
	if (![r.exact, r.rayleigh, r.dunkerley, r.maxDefl].every(Number.isFinite)) return bad;
	// たわみは下向きに描く（µm）
	const shape = r.deflection.map(([x, y]) => [x, -y * 1000] as [number, number]);
	const at = (x: number) => {
		const i = Math.min(Math.round(x / s.L * 40), 40);
		return shape[i][1];
	};
	return {
		error: null,
		title: i18n.tsx._mech._critspeed.title({ l: fmt(s.L), d: fmt(s.d), n: s.disks.length }),
		s,
		r,
		axes: axesOf([shape], { zero: true, xRange: [0, s.L] }),
		shape,
		markers: s.disks.map(k => [k.x, at(k.x)] as [number, number]),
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
