<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[vib m=1 k=100 zeta=0.05 F=1 w=8]: 1 自由度の減衰振動（自由振動・強制振動）の時間の応答と共振曲線（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="vib" :pendingHeight="params != null ? 440 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && view.p != null && view.timeAxes != null && view.freqAxes != null">
		<MkMfmPlot v-bind="view.timeAxes" :series="[{ points: view.response }]" :hlines="[0]" :xLabel="i18n.ts._mech._control.time" yLabel="x mm" :ariaLabel="i18n.ts._mech._vib.response"/>
		<MkMfmPlot
			v-if="params.F !== 0"
			v-bind="view.freqAxes"
			:series="[{ points: view.resonance }]"
			:markers="[[view.p.r, magnification(view.p.r, view.p.zeta)]]"
			xLabel="ω/ωn"
			yLabel="X/(F/k)"
			:ariaLabel="i18n.ts._mech._vib.resonance"
		/>
		<MkMfmKnob v-if="params.F !== 0" v-model="omega" label="ω" :name="i18n.ts._mech._vib.driving" :min="0" :max="omegaMax" unit="rad/s"/>
		<MkMfmKnob v-model="zeta" label="ζ" :name="i18n.ts._mech._vib.damping" :min="0" :max="zetaMax"/>
		<span :class="$style.info">
			<span>ωn = √(k/m) = {{ fmt(view.p.wn) }} rad/s{{ i18n.ts._mech._punct.open }}fn = {{ fmt(view.p.wn / (2 * Math.PI)) }} Hz{{ i18n.ts._mech._punct.close }}</span>
			<span>ζ = c/(2√(mk)) = {{ fmt(view.p.zeta) }}{{ view.p.zeta < 1 ? `${i18n.ts._mech._punct.sep}ωd = ${fmt(view.p.wd)} rad/s${i18n.ts._mech._punct.sep}δ = ${fmt(view.p.logDec)}` : '' }}{{ i18n.ts._mech._punct.open }}{{ view.p.zeta < 1 ? i18n.ts._mech._vib.under : view.p.zeta === 1 ? i18n.ts._mech._vib.critical : i18n.ts._mech._vib.over }}{{ i18n.ts._mech._punct.close }}</span>
			<span v-if="params.F !== 0">{{ i18n.ts._mech._vib.steady }}: <b>X = {{ fmt(view.p.X * 1000) }} mm</b>{{ i18n.ts._mech._punct.sep }}φ = {{ fmt(view.p.phase * 180 / Math.PI) }}°</span>
			<span v-if="params.F !== 0 && view.p.zeta > 0 && view.p.zeta < Math.SQRT1_2" :class="$style.note">{{ i18n.tsx._mech._vib.peak({ q: fmt(1 / (2 * view.p.zeta * Math.sqrt(1 - view.p.zeta ** 2))) }) }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { magnification, parseVib, vibDuration, vibProps, vibResponse } from '@/utility/vibration.js';
import { linspace } from '@/utility/mech-args.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（m= c= か zeta= k= F= w= x0=） */
	source: string;
}>();

const seen = ref(false);
const params = parseVib(props.source);
const omega = ref(params?.w ?? 0);
const zeta = ref(params != null ? params.c / (2 * Math.sqrt(params.k * params.m)) : 0.05);
// つまみの範囲は、書いた値を含むように広げる（書いた値を丸めない）
const zetaMax = Math.max(1.2, zeta.value);
const omegaMax = params != null ? Math.max(Math.sqrt(params.k / params.m) * 3, params.w) : 1;

const view = computed((): { error: string | null; title: string; p: ReturnType<typeof vibProps> | null; response: [number, number][]; resonance: [number, number][]; timeAxes: PlotAxes | null; freqAxes: PlotAxes | null } => {
	const bad = { error: i18n.ts._mech._vib.invalid, title: '', p: null, response: [], resonance: [], timeAxes: null, freqAxes: null };
	if (params == null) return bad;
	try {
		const cur = { ...params, w: omega.value, c: 2 * zeta.value * Math.sqrt(params.k * params.m) };
		const p = vibProps(cur);
		const response = vibResponse(cur, vibDuration(cur)).map(([t, x]) => [t, x * 1000] as [number, number]);
		if (response.some(([, x]) => !Number.isFinite(x))) return bad;
		const resonance = linspace(0, 3, 150).map(r => [r, magnification(r, p.zeta)] as [number, number]);
		const peak = Math.min(Math.max(...resonance.map(([, y]) => y)), 50);
		return {
			error: null,
			title: params.F !== 0 ? i18n.ts._mech._vib.forced : i18n.ts._mech._vib.free,
			p,
			response,
			resonance,
			timeAxes: axesOf([response], { zero: true }),
			freqAxes: axesOf([[[0, 0], [3, peak]]], { xRange: [0, 3] }),
		};
	} catch {
		return bad;
	}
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
