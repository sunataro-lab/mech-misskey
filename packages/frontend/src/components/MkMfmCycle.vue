<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[cycle otto r=10]: 空気標準のサイクル（オットー・ディーゼル・サバテ・ブレイトン・カルノー）の p-v 線図・T-s 線図と熱効率（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="cycle" :pendingHeight="input != null ? 420 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null">
		<!-- つまみの値で成り立たないときは、前の図を薄くして理由を重ねる（図の場所を保ち、下の画面を揺らさない） -->
		<div v-if="shown != null && shown.r != null && shown.pvAxes != null && shown.tsAxes != null" :class="$style.stage">
			<div :class="{ [$style.stale]: view.r == null }">
				<MkMfmPlot v-bind="shown.pvAxes" :series="[{ points: shown.r.pv }]" :markers="shown.r.states.map(s => [s.v, s.p])" xLabel="v m³/kg" yLabel="p kPa" :ariaLabel="i18n.ts._mech._cycle.pv"/>
				<MkMfmPlot v-bind="shown.tsAxes" :series="[{ points: shown.r.ts }]" :markers="shown.r.states.map(s => [s.s, s.T])" xLabel="s kJ/(kg·K)" yLabel="T K" :ariaLabel="i18n.ts._mech._cycle.ts"/>
			</div>
			<span v-if="view.r == null" :class="$style.over">{{ view.reason }}</span>
		</div>
		<span v-else-if="view.reason !== ''" :class="$style.ng">{{ view.reason }}</span>
		<MkMfmKnob v-model="knob" :label="knobDef.key" :min="knobDef.min" :max="knobDef.max"/>
		<span v-if="shown != null && shown.r != null" :class="[$style.info, { [$style.stale]: view.r == null }]">
			<span>{{ i18n.ts._mech._cycle.eta }}: <b>η = {{ fmt(shown.r.eta * 100) }} %</b>{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._cycle.etaFormula }} {{ fmt(shown.r.etaFormula * 100) }} %{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._cycle.work }}: {{ fmt(shown.r.wNet) }} kJ/kg{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._cycle.heatIn }} {{ fmt(shown.r.qIn) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._cycle.heatOut }} {{ fmt(shown.r.qOut) }}{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._cycle.mep }}: {{ fmt(shown.r.mep) }} kPa</span>
			<span v-for="(s, i) in shown.r.states" :key="i">{{ i + 1 }}: p = {{ fmt(s.p) }} kPa, v = {{ fmt(s.v) }} m³/kg, T = {{ fmt(s.T) }} K</span>
			<span :class="$style.note">{{ i18n.ts._mech._cycle.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { mainKnob, parseCycle, solveCycle } from '@/utility/thermo-cycle.js';
import type { CycleResult } from '@/utility/thermo-cycle.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（種類の名前と r= rc= rp= k= T1= p1= T3= TH= TL=） */
	source: string;
}>();

const seen = ref(false);
// 書いた中身は最初に読むだけ（つまみは画面の中だけで動かす）
const input = parseCycle(props.source);
// つまみの範囲は、書いた値を含むように広げる（書いた値を丸めない）
const knobBase = mainKnob(input?.kind ?? 'otto');
const knobDef = input != null
	? { ...knobBase, min: Math.min(knobBase.min, input[knobBase.key]), max: Math.max(knobBase.max, input[knobBase.key]) }
	: knobBase;
const knob = ref(input != null ? input[knobDef.key] : knobDef.min);

type CycleView = { error: string | null; title: string; reason: string; r: CycleResult | null; pvAxes: PlotAxes | null; tsAxes: PlotAxes | null };

const view = computed((): CycleView => {
	const none = { title: '', reason: '', r: null, pvAxes: null, tsAxes: null };
	if (input == null) return { error: i18n.ts._mech._cycle.invalid, ...none };
	const title = i18n.tsx._mech._cycle.title({ name: i18n.ts._mech._cycle[input.kind] });
	// 書いた値のままで解けないときはエラー。つまみを動かした先で解けないときは理由だけ（つまみを戻せるように）
	const knobMoved = knob.value !== input[knobDef.key];
	const bad = () => knobMoved ? { ...none, error: null, title, reason: i18n.ts._mech._play.knobOut } : { error: i18n.ts._mech._cycle.invalid, ...none };
	let r: CycleResult | 'rc' | 'T3' | 'TH';
	try {
		r = solveCycle({ ...input, [knobDef.key]: knob.value });
	} catch {
		return bad();
	}
	if (typeof r === 'string') {
		const msg = r === 'rc' ? i18n.ts._mech._cycle.errRc : r === 'T3' ? i18n.ts._mech._cycle.errT3 : i18n.ts._mech._cycle.errTH;
		// つまみで作った組み合わせのときは、エラーにせず理由だけを出す（つまみを戻せるように）
		return { ...none, error: null, title, reason: msg };
	}
	if (!Number.isFinite(r.eta)) return bad();
	return {
		error: null,
		title,
		reason: '',
		r,
		pvAxes: axesOf([r.pv], { zero: true }),
		tsAxes: axesOf([r.ts]),
	};
});

// 最後に成り立った図（つまみの先で成り立たないときに薄くして見せる）
const last = shallowRef<CycleView | null>(null);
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

.ng {
	font-size: 85%;
	color: var(--MI_THEME-error);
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
