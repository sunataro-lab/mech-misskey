<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[buckling L=1000 d=20 end=pinned]: 柱の座屈荷重を、細長比でオイラーとジョンソンの式から選んで出す（Mech-Misskey で追加。mech.5） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="buckling" :pendingHeight="parsedOk ? 300 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.r != null && view.axes != null">
		<MkMfmPlot
			v-bind="view.axes"
			:series="[{ points: view.r.euler, muted: view.r.formula !== 'euler' }, { points: view.r.johnson, muted: view.r.formula !== 'johnson' }]"
			:markers="[[view.r.slenderness, view.r.sigmaCr]]"
			xLabel="λ"
			yLabel="σcr MPa"
			:ariaLabel="i18n.ts._mech._buckling.curve"
		/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._buckling.load }}: <b>{{ fmt(view.r.load) }} kN</b>{{ i18n.ts._mech._punct.open }}σcr = {{ fmt(view.r.sigmaCr) }} MPa{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._buckling.slenderness }}: λ = {{ fmt(view.r.slenderness) }}{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._buckling.transition }} {{ fmt(view.r.transition) }}{{ i18n.ts._mech._punct.close }}</span>
			<span>A = {{ fmt(view.r.area) }} mm², I = {{ fmt(view.r.inertia) }} mm⁴, r = {{ fmt(view.r.r) }} mm</span>
			<span :class="$style.note">{{ view.r.formula === 'euler' ? i18n.ts._mech._buckling.euler : i18n.ts._mech._buckling.johnson }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._buckling.caution }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { buckling, parseBuckling } from '@/utility/buckling.js';
import type { BucklingResult } from '@/utility/buckling.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（L=1000 d=20 E=200 sy=245 end=pinned） */
	source: string;
}>();

// 見えてから計算する（画面に近づくまで view を読まない）
const seen = ref(false);
// 引数を読めるか（軽い）。読めないものは見えたとたん 1 行のエラーに縮むので、高い場所取りにしない
const parsedOk = computed(() => parseBuckling(props.source) != null);

const view = computed((): { error: string | null; title: string; r: BucklingResult | null; axes: PlotAxes | null } => {
	const p = parseBuckling(props.source);
	if (p == null) return { error: i18n.ts._mech._buckling.invalid, title: '', r: null, axes: null };
	let r: BucklingResult;
	try {
		r = buckling(p);
	} catch {
		return { error: i18n.ts._mech._buckling.invalid, title: '', r: null, axes: null };
	}
	if (!Number.isFinite(r.load) || !Number.isFinite(r.sigmaCr)) return { error: i18n.ts._mech._buckling.invalid, title: '', r: null, axes: null };
	const end = p.end != null ? p.end : `K = ${fmt(p.k)}`;
	return {
		error: null,
		title: i18n.tsx._mech._buckling.title({ length: fmt(p.length), end }),
		r,
		axes: axesOf([r.euler, r.johnson, [[0, 0]]], { xRange: [0, r.lambdaMax] }),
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
