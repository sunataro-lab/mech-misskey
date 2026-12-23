<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[pump H0=30 Q0=0.02 Hs=5 K=20000]: ポンプの揚程曲線と管路の抵抗曲線から作動点を出す（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="pump" :pendingHeight="params != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && view.axes != null">
		<MkMfmPlot
			v-bind="view.axes"
			:series="[{ points: view.pump }, { points: view.system, muted: true }]"
			:markers="view.op != null ? [[view.op.Q * 1000, view.op.H]] : []"
			xLabel="Q L/s"
			yLabel="H m"
			:ariaLabel="i18n.ts._mech._pump.curve"
		/>
		<MkMfmKnob v-model="ratio" :label="i18n.ts._mech._pump.speed" :min="0.3" :max="1.5" unit="×"/>
		<span :class="$style.info">
			<template v-if="view.op != null">
				<span>{{ i18n.ts._mech._pump.point }}: <b>Q = {{ fmt(view.op.Q * 1000) }} L/s{{ i18n.ts._mech._punct.sep }}H = {{ fmt(view.op.H) }} m</b></span>
				<span>{{ i18n.ts._mech._pump.power }}: ρgQH = {{ fmt(view.op.power / 1000) }} kW</span>
			</template>
			<span v-else :class="$style.ng">{{ view.beyond ? i18n.ts._mech._pump.beyond : i18n.ts._mech._pump.noFlow }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._pump.legend }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._pump.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { noOperatingPoint, operatingPoint, parsePump, pumpHead, systemHead } from '@/utility/fluid.js';
import { linspace } from '@/utility/mech-args.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（H0= Q0= Hs= K=、または K の代わりに D= L= e= zeta=） */
	source: string;
}>();

const seen = ref(false);
const params = parsePump(props.source);
/** 回転数の比（相似則） */
const ratio = ref(1);

const view = computed((): { error: string | null; title: string; axes: PlotAxes | null; pump: [number, number][]; system: [number, number][]; op: { Q: number; H: number; power: number } | null; beyond: boolean } => {
	const bad = { error: i18n.ts._mech._pump.invalid, title: '', axes: null, pump: [], system: [], op: null, beyond: false };
	if (params == null) return bad;
	try {
		const s = ratio.value;
		// 横軸は回転数 1.5 倍のときの最大流量まで（つまみを動かしても変えない）
		const qMax = params.Q0 * 1.5;
		const pump = linspace(0, s * params.Q0, 40).map(q => [q * 1000, pumpHead(params, q, s)] as [number, number]);
		const system = linspace(0, qMax, 40).map(q => [q * 1000, systemHead(params, q)] as [number, number]);
		if (system.some(([, h]) => !Number.isFinite(h))) return bad;
		const op = operatingPoint(params, s);
		// 縦軸は締切揚程の 1.5 倍まで（回転数を上げた曲線の上の端ははみ出して切れる）
		const top = Math.max(params.H0 * 1.5, params.Hs * 1.2);
		return {
			error: null,
			title: params.pipe != null ? i18n.tsx._mech._pump.titlePipe({ d: fmt(params.pipe.D), l: fmt(params.pipe.L) }) : i18n.ts._mech._pump.title,
			axes: axesOf([[[0, Math.min(0, params.Hs)], [qMax * 1000, top]]], { xRange: [0, qMax * 1000] }),
			pump,
			system,
			op,
			beyond: noOperatingPoint(params, s) === 'beyond',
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

.ng {
	font-family: initial;
	color: var(--MI_THEME-error);
}
</style>
