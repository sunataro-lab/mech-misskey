<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[fin L=50 d=5 h=25 k=200]: フィン（ピン・板）の温度分布と放熱量・効率（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="fin" :pendingHeight="params != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && shown != null && shown.r != null && shown.axes != null">
		<!-- つまみの値で解けないときは、前の図を薄くして理由を重ね、つまみを残す（下の画面を揺らさない） -->
		<div :class="$style.stage">
			<MkMfmPlot :class="{ [$style.stale]: view.r == null }" v-bind="shown.axes" :series="[{ points: shown.curve }]" :hlines="[params.Tinf]" xLabel="x mm" yLabel="T °C" :ariaLabel="i18n.ts._mech._fin.curve"/>
			<span v-if="view.r == null" :class="$style.over">{{ i18n.ts._mech._play.knobOut }}</span>
		</div>
		<MkMfmKnob v-model="length" label="L" :name="i18n.ts._mech._fin.length" :min="lengthMin" :max="lengthMax" unit="mm"/>
		<span :class="[$style.info, { [$style.stale]: view.r == null }]">
			<span>{{ i18n.ts._mech._fin.heat }}: <b>q = {{ fmt(shown.r.q) }} W</b>{{ params.d == null ? ` ${i18n.ts._mech._fin.perWidth}` : '' }}</span>
			<span>{{ i18n.ts._mech._fin.efficiency }}: η = {{ fmt(shown.r.eta * 100) }} %{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._fin.effectiveness }}: ε = {{ fmt(shown.r.eff) }}</span>
			<span>m = {{ fmt(shown.r.m) }} 1/m{{ i18n.ts._mech._punct.sep }}mL = {{ fmt(shown.r.mL) }}{{ i18n.ts._mech._punct.sep }}T(L) = {{ fmt(shown.r.temp(shown.length)) }} °C</span>
			<span :class="$style.note">{{ params.tip === 'ins' ? i18n.ts._mech._fin.tipIns : i18n.ts._mech._fin.tipConv }}</span>
			<span v-if="shown.r.bi > FIN_BI_MAX" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._fin.biNote({ bi: fmt(shown.r.bi) }) }}</span>
			<span v-if="shown.r.mL > 3" :class="$style.note">{{ i18n.ts._mech._fin.tooLong }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { FIN_BI_MAX, parseFin, solveFin } from '@/utility/heat-transfer.js';
import type { FinResult } from '@/utility/heat-transfer.js';
import { linspace } from '@/utility/mech-args.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（L= d= か t= h= k= Tb= Tinf= tip=） */
	source: string;
}>();

const seen = ref(false);
const params = parseFin(props.source);
const length = ref(params?.L ?? 50);
const lengthMin = (params?.L ?? 50) / 5;
const lengthMax = (params?.L ?? 50) * 3;

type FinView = { error: string | null; title: string; r: FinResult | null; axes: PlotAxes | null; curve: [number, number][]; length: number };

const view = computed((): FinView => {
	const bad: FinView = { error: i18n.ts._mech._fin.invalid, title: '', r: null, axes: null, curve: [], length: length.value };
	if (params == null) return bad;
	// 書いた値で解けなければエラー。つまみを動かした先で解けないときは、つまみを残して理由だけを出す
	// last はここで読むと、last を書くたびに計算し直して止まらなくなるので、解けなかったときだけ読む
	const knobBad = (): FinView => length.value === params.L ? bad : { ...bad, error: null, title: last.value?.title ?? '' };
	let r: FinResult;
	try {
		r = solveFin(params, length.value);
	} catch {
		return knobBad();
	}
	if (!Number.isFinite(r.q) || !Number.isFinite(r.m) || !Number.isFinite(r.temp(length.value))) return knobBad();
	const curve = linspace(0, length.value, 60).map(x => [x, r.temp(x)] as [number, number]);
	const shape = params.d != null ? i18n.tsx._mech._fin.pin({ d: fmt(params.d) }) : i18n.tsx._mech._fin.plate({ t: fmt(params.t ?? 0) });
	return {
		error: null,
		title: i18n.tsx._mech._fin.title({ shape, length: fmt(length.value) }),
		r,
		// 縦軸は周りの温度から根元の温度まで（つまみを動かしても変えない）
		axes: axesOf([curve, [[0, params.Tb], [0, params.Tinf]]], { xRange: [0, length.value] }),
		curve,
		length: length.value,
	};
});

// 最後に解けた図（つまみの先で解けないときに薄くして見せる）
const last = shallowRef<FinView | null>(null);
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

.warn {
	font-family: initial;
	color: var(--MI_THEME-warn);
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
