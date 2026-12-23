<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[spl L=80,85,90 src=point r=1 to=10]: dB の合成（エネルギーで足す）と、点音源・線音源の距離の減衰、暗騒音の補正（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="spl" :pendingHeight="input != null ? 220 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._spl.title : ''">
	<template v-if="input != null && view.r != null && view.axes != null">
		<MkMfmPlot v-bind="view.axes" :series="[{ points: view.curve }]" :markers="view.markers" xLabel="r m" yLabel="dB" :ariaLabel="i18n.ts._mech._spl[input.src === 'point' ? 'plotPoint' : 'plotLine']"/>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._spl.total }} {{ fmt(view.r.total, 3) }} dB{{ i18n.ts._mech._punct.open }}r = {{ fmt(input.r) }} m{{ i18n.ts._mech._punct.close }}</b></span>
			<span v-if="input.bg != null && view.r.margin != null">{{ i18n.tsx._mech._spl.corrected({ bg: fmt(input.bg, 3), source: fmt(view.r.source, 3), margin: fmt(view.r.margin, 2) }) }}</span>
			<span v-if="view.r.margin != null && view.r.margin < 3" :class="$style.warn">{{ i18n.ts._mech._spl.unreliable }}</span>
			<span v-else-if="view.r.margin != null && view.r.margin > 10" :class="$style.note">{{ i18n.ts._mech._spl.noCorrection }}</span>
			<span v-if="input.to != null && view.r.atTo != null"><b>{{ i18n.tsx._mech._spl.at({ to: fmt(input.to), value: fmt(view.r.atTo, 3) }) }}</b></span>
			<span>{{ i18n.tsx._mech._spl.sources({ n: input.levels.length }) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._spl[input.src] }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._spl.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { parseSpl, solveSpl, splAt, splRange } from '@/utility/acoustics.js';
import { decadeTicks, niceRange, niceTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（L=dB,dB,… src=point|line r= to= bg=） */
	source: string;
}>();

const seen = ref(false);
const input = parseSpl(props.source);

const view = computed(() => {
	const none = { r: null, axes: null, curve: [] as [number, number][], markers: [] as [number, number][] };
	if (input == null) return { ...none, error: i18n.ts._mech._spl.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveSpl(input);
	if (!Number.isFinite(r.source)) return { ...none, error: i18n.ts._mech._spl.invalid };
	const [lo, hi] = splRange(input);
	const curve = linspace(lo, hi, 60).map(x => [x, splAt(input, r.source, 10 ** x)] as [number, number]);
	const ys = curve.map(p => p[1]);
	const yRange = niceRange(Math.min(...ys), Math.max(...ys));
	const markers: [number, number][] = [[Math.log10(input.r), r.source]];
	if (input.to != null && r.atTo != null) markers.push([Math.log10(input.to), r.atTo]);
	return {
		error: null,
		r,
		axes: { xRange: [lo, hi] as [number, number], yRange, xTicks: decadeTicks(lo, hi), yTicks: niceTicks(yRange[0], yRange[1], 4) },
		curve,
		markers,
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
