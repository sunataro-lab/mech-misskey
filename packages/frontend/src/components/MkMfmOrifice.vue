<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[orifice h=100 d=10 W=60]: 水槽の底のすき間からの流出を SPH で解き、水位の下がり方と噴流の速さをトリチェリの式と比べる（Mech-Misskey で追加。mech.9） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="orifice" :pendingHeight="input != null ? 460 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<span v-if="input != null && view.error == null" ref="bodyEl" :class="$style.body">
		<MkMfmSphView v-if="info != null" :info="info" :snapshot="snapshot" :colorMax="vRef" :ariaLabel="i18n.ts._mech._orifice.scene"/>
		<span :class="$style.buttons">
			<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="state === 'running' ? stop() : run()">
				<i :class="state === 'running' ? 'ti ti-player-stop' : 'ti ti-player-play'"></i> {{ state === 'running' ? i18n.ts._mech._sph.stop : state === 'idle' ? i18n.ts._mech._sph.run : i18n.ts._mech._sph.rerun }}
			</button>
		</span>
		<MkMfmPlot v-bind="view.axes" :series="view.series" xLabel="t s" yLabel="h mm" :ariaLabel="i18n.ts._mech._orifice.plot"/>
		<span :class="$style.info">
			<span>t = {{ fmt(time, 3) }} s{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._orifice.level }} {{ fmt(level * 1000) }} mm</span>
			<span v-if="jet != null">{{ i18n.ts._mech._orifice.jet }}: {{ fmt(jet, 3) }} m/s{{ i18n.ts._mech._punct.open }}√(2gh) = {{ fmt(torricelli(level, input.g), 3) }} m/s{{ i18n.ts._mech._punct.close }}</span>
			<span v-if="cd != null">{{ i18n.ts._mech._orifice.cd }}: <b>{{ fmt(cd, 2) }}</b>{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._orifice.cdLine({ cd: fmt(input.Cd) }) }}{{ i18n.ts._mech._punct.close }}</span>
			<span v-if="rounded != null">{{ rounded }}</span>
			<span v-if="stateText != null" :class="state === 'diverged' || state === 'failed' ? $style.ng : undefined">{{ stateText }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._orifice.note }}</span>
		</span>
	</span>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmSphView from '@/components/MkMfmSphView.vue';
import { orificeCd, orificeLevel, parseOrifice, planOrifice, torricelli } from '@/utility/sph-cases.js';
import type { SphSnapshot } from '@/utility/sph-cases.js';
import { useSphRun } from '@/utility/sph-run.js';
import { sphStateText } from '@/utility/sph-text.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（h= d= W= g= Cd= nu=） */
	source: string;
}>();

const seen = ref(false);
const input = parseOrifice(props.source);
const plan = input != null ? planOrifice(input) : null;
const tEnd = plan?.ok ? plan.plan.tEnd : 1;

/** 粒子法の水位の線 [t s, h mm] と、噴流の速さをならしたもの（指数の移動平均） */
const history = shallowRef<[number, number][]>([]);
const jet = ref<number | null>(null);
let lastT = -Infinity;

function onFrame(s: SphSnapshot) {
	const [h, v] = s.data;
	if (Number.isFinite(v) && v > 0) jet.value = jet.value == null ? v : jet.value * 0.9 + v * 0.1;
	if (s.t - lastT >= tEnd / 300 || s.t === 0) {
		lastT = s.t;
		history.value = [...history.value, [s.t, h * 1000]];
	}
}

const bodyEl = useTemplateRef('bodyEl');
const { info, snapshot, state, prepare, start, stop } = useSphRun(bodyEl, input != null && plan?.ok ? { kind: 'orifice', input } : null, onFrame);

watch(seen, (v) => {
	if (v && plan?.ok) prepare();
}, { immediate: true });

function run() {
	history.value = [];
	jet.value = null;
	lastT = -Infinity;
	start();
}

const time = computed(() => snapshot.value?.t ?? 0);
const level = computed(() => snapshot.value?.data[0] ?? info.value?.h0 ?? 0);
/** 色をいちばん赤くする速さ（初めの水深のトリチェリの速さ） */
const vRef = computed(() => input != null && info.value != null ? torricelli(info.value.h0, input.g) : 1);
const cd = computed(() => {
	const i = info.value;
	const s = snapshot.value;
	if (input == null || i == null || s == null || s.t <= 0 || s.data[0] > 0.9 * i.h0) return null;
	const v = orificeCd(s.t, i.h0, s.data[0], i.d, i.W, input.g);
	return Number.isFinite(v) ? v : null;
});
const stateText = computed(() => sphStateText(state.value));

/** 粒子の間隔に合わせて丸めた寸法（書いた値と違うときだけ出す） */
const rounded = computed(() => {
	const i = info.value;
	if (input == null || i == null) return null;
	const W = i.W * 1000; const h = i.h0 * 1000;
	if (Math.abs(W - input.W) < 1e-6 * input.W && Math.abs(h - input.h) < 1e-6 * input.h) return null;
	return i18n.tsx._mech._orifice.rounded({ W: fmt(W), h: fmt(h) });
});

const view = computed(() => {
	const none = { title: '', axes: axesOf([[[0, 0], [1, 1]]]), series: [] };
	if (input == null) return { ...none, error: i18n.ts._mech._orifice.invalid };
	if (plan == null || !plan.ok) return { ...none, error: plan?.ok === false ? i18n.ts._mech._sph[plan.code] : i18n.ts._mech._orifice.invalid };
	const title = i18n.tsx._mech._orifice.title({ h: fmt(input.h), d: fmt(input.d), W: fmt(input.W) });
	const i = info.value;
	const h0 = i?.h0 ?? input.h / 1000;
	const d = i?.d ?? input.d / 1000;
	const W = i?.W ?? input.W / 1000;
	const theory: [number, number][] = [];
	for (let k = 0; k <= 60; k++) {
		const t = tEnd * k / 60;
		theory.push([t, orificeLevel(t, h0, d, W, input.Cd, input.g) * 1000]);
	}
	const series: { points: [number, number][]; muted?: boolean }[] = [{ points: theory, muted: true }];
	if (history.value.length > 1) series.push({ points: history.value });
	return { error: null, title, axes: axesOf([theory, [[0, 0]]], { zero: true, xRange: [0, tEnd] }), series };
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
