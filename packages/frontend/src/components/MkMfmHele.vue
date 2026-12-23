<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[hele ratio=10]: Hele-Shaw のセルの粘性フィンガリングを SPH で解く（厚さ方向に平均した式）。比べるのは定性の様子だけ（Mech-Misskey で追加。mech.9） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="hele" :pendingHeight="input != null ? 420 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<span v-if="input != null && view.error == null" ref="bodyEl" :class="$style.body">
		<MkMfmSphView v-if="info != null" :info="info" :snapshot="snapshot" :colorMax="1" :maxHeight="200" :phaseLabels="[i18n.ts._mech._hele.displaced, i18n.ts._mech._hele.injected]" :ariaLabel="i18n.ts._mech._hele.scene"/>
		<span :class="$style.buttons">
			<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="state === 'running' ? stop() : run()">
				<i :class="state === 'running' ? 'ti ti-player-stop' : 'ti ti-player-play'"></i> {{ state === 'running' ? i18n.ts._mech._sph.stop : state === 'idle' ? i18n.ts._mech._sph.run : i18n.ts._mech._sph.rerun }}
			</button>
		</span>
		<MkMfmPlot v-bind="view.axes" :series="view.series" xLabel="t" yLabel="ℓ" :ariaLabel="i18n.ts._mech._hele.plot"/>
		<span :class="$style.info">
			<span>t = {{ fmt(time, 3) }} / {{ fmt(tEnd, 3) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._hele.band }} ℓ = {{ fmt(band, 3) }}</span>
			<span>M = {{ fmt(input.ratio) }}: <b>{{ input.ratio > 1 ? i18n.ts._mech._hele.unstable : input.ratio < 1 ? i18n.ts._mech._hele.stableViscous : i18n.ts._mech._hele.neutral }}</b></span>
			<span v-if="stateText != null" :class="state === 'diverged' || state === 'failed' ? $style.ng : undefined">{{ stateText }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._hele.note }}</span>
		</span>
	</span>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmSphView from '@/components/MkMfmSphView.vue';
import { parseHele, planHele } from '@/utility/sph-cases.js';
import type { SphSnapshot } from '@/utility/sph-cases.js';
import { useSphRun } from '@/utility/sph-run.js';
import { sphStateText } from '@/utility/sph-text.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（ratio=） */
	source: string;
}>();

const seen = ref(false);
const input = parseHele(props.source);
const plan = input != null ? planHele(input) : null;
const tEnd = plan?.ok ? plan.plan.tEnd : 1;

/** 混ざった帯の長さ（押し込む液の先 − もとの液の後ろ）の移り変わり [t, ℓ]（どちらも無次元） */
const history = shallowRef<[number, number][]>([]);
let lastT = -Infinity;

function bandOf(s: SphSnapshot): number {
	return Math.max(0, s.data[0] - s.data[1]);
}

function onFrame(s: SphSnapshot) {
	if (s.t - lastT >= tEnd / 200 || s.t === 0) {
		lastT = s.t;
		history.value = [...history.value, [s.t, bandOf(s)]];
	}
}

const bodyEl = useTemplateRef('bodyEl');
const { info, snapshot, state, prepare, start, stop } = useSphRun(bodyEl, input != null && plan?.ok ? { kind: 'hele', input } : null, onFrame);

watch(seen, (v) => {
	if (v && plan?.ok) prepare();
}, { immediate: true });

function run() {
	history.value = [];
	lastT = -Infinity;
	start();
}

const time = computed(() => snapshot.value?.t ?? 0);
const band = computed(() => snapshot.value != null ? bandOf(snapshot.value) : 0);
const stateText = computed(() => sphStateText(state.value));

const view = computed(() => {
	const none = { title: '', axes: axesOf([[[0, 0], [1, 1]]]), series: [] };
	if (input == null) return { ...none, error: i18n.ts._mech._hele.invalid };
	if (plan == null || !plan.ok) return { ...none, error: plan?.ok === false ? i18n.ts._mech._sph[plan.code] : i18n.ts._mech._hele.invalid };
	const title = i18n.tsx._mech._hele.title({ M: fmt(input.ratio) });
	const series: { points: [number, number][]; muted?: boolean }[] = [];
	if (history.value.length > 1) series.push({ points: history.value });
	// 縦軸は 0〜0.3 を下限に、伸びたらそれに合わせる
	return { error: null, title, axes: axesOf([[[0, 0], [tEnd, 0.3]], history.value], { zero: true, xRange: [0, tEnd] }), series };
});
</script>

<style module lang="scss">
.body {
	display: flex;
	flex-direction: column;
	gap: 3px;
}

.buttons {
	display: flex;
	gap: 4px;
}

.button {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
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

.ng {
	color: var(--MI_THEME-error);
}
</style>
