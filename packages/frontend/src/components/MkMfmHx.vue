<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[hx Th=150 Tc=20 Ch=2000 Cc=4000 UA=1500 flow=counter]: 熱交換器の温度分布を ε-NTU 法で出す（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="hx" :pendingHeight="params != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && shown != null && shown.r != null && shown.axes != null">
		<!-- つまみの値で解けないときは、前の図を薄くして理由を重ね、つまみを残す（下の画面を揺らさない） -->
		<div :class="$style.stage">
			<MkMfmPlot
				:class="{ [$style.stale]: view.r == null }"
				v-bind="shown.axes"
				:series="[{ points: shown.r.profile.map(([z, th]) => [z, th]) }, { points: shown.r.profile.map(([z, , tc]) => [z, tc]), muted: true }]"
				:xLabel="i18n.ts._mech._hx.position"
				yLabel="T °C"
				:ariaLabel="i18n.ts._mech._hx.curve"
			/>
			<span v-if="view.r == null" :class="$style.over">{{ i18n.ts._mech._play.knobOut }}</span>
		</div>
		<MkMfmKnob v-model="ua" label="UA" :name="i18n.ts._mech._hx.ua" :min="uaMin" :max="uaMax" unit="W/K"/>
		<span :class="[$style.info, { [$style.stale]: view.r == null }]">
			<span>{{ i18n.ts._mech._hx.heat }}: <b>Q = {{ fmt(shown.r.q / 1000) }} kW</b>{{ i18n.ts._mech._punct.open }}ε = {{ fmt(shown.r.eps) }}{{ i18n.ts._mech._punct.close }}</span>
			<span>NTU = {{ fmt(shown.r.ntu) }}{{ i18n.ts._mech._punct.sep }}Cr = Cmin/Cmax = {{ fmt(shown.r.cr) }}</span>
			<span>{{ i18n.ts._mech._hx.hot }}: {{ fmt(params.Th) }} → {{ fmt(shown.r.ThOut) }} °C{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._hx.cold }}: {{ fmt(params.Tc) }} → {{ fmt(shown.r.TcOut) }} °C</span>
			<span :class="$style.note">{{ i18n.ts._mech._hx.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { parseHx, solveHx } from '@/utility/heat-transfer.js';
import type { HxResult } from '@/utility/heat-transfer.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（Th= Tc= Ch= Cc= UA= flow=counter|parallel） */
	source: string;
}>();

const seen = ref(false);
const params = parseHx(props.source);
const ua = ref(params?.UA ?? 1500);
const uaMin = (params?.UA ?? 1500) / 10;
const uaMax = (params?.UA ?? 1500) * 5;

type HxView = { error: string | null; title: string; r: HxResult | null; axes: PlotAxes | null };

const view = computed((): HxView => {
	const bad: HxView = { error: i18n.ts._mech._hx.invalid, title: '', r: null, axes: null };
	if (params == null) return bad;
	// 書いた値で解けなければエラー。つまみを動かした先で解けないときは、つまみを残して理由だけを出す
	// last はここで読むと、last を書くたびに計算し直して止まらなくなるので、解けなかったときだけ読む
	const knobBad = (): HxView => ua.value === params.UA ? bad : { ...bad, error: null, title: last.value?.title ?? '' };
	let r: HxResult;
	try {
		r = solveHx(params, ua.value);
	} catch {
		return knobBad();
	}
	if (!Number.isFinite(r.q) || r.profile.some(([, a, b]) => !Number.isFinite(a) || !Number.isFinite(b))) return knobBad();
	return {
		error: null,
		title: params.flow === 'counter' ? i18n.ts._mech._hx.counter : i18n.ts._mech._hx.parallel,
		r,
		// 縦軸は 2 つの入口の温度で決める（つまみを動かしても変えない）
		axes: axesOf([[[0, params.Th], [1, params.Tc]]], { xRange: [0, 1] }),
	};
});

// 最後に解けた図（つまみの先で解けないときに薄くして見せる）
const last = shallowRef<HxView | null>(null);
// 見えるまでは view を読まない（見えてから計算する）
watch(() => seen.value ? view.value : null, v => {
	if (v?.r != null) last.value = v;
}, { immediate: true });
const shown = computed(() => view.value.r != null ? view.value : last.value);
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
.stage {
	position: relative;
}

.stale {
	opacity: 0.3;
}

.over {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 8px;
	text-align: center;
	font-size: 85%;
	color: var(--MI_THEME-error);
}
</style>
