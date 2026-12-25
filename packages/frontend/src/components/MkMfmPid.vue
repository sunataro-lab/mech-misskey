<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[pid 1/(s(s+1)) kp=2 ki=0.5 kd=1]: PID のつまみで、閉ループのステップ応答がその場で変わる（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="$style.root" @click.stop>
	<span v-if="!seen" :class="$style.pending"></span>
	<span v-else-if="setup.error != null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i> {{ setup.error }}
		<code :class="$style.source">{{ source }}</code>
	</span>
	<template v-else>
		<span :class="$style.title">{{ i18n.ts._mech._control.plant }} G(s) = {{ setup.tfText }}</span>
		<span :class="$style.subtitle">{{ i18n.ts._mech._control.closedLoop }}{{ i18n.ts._mech._punct.open }}C(s) = Kp + Ki/s + Kd·s{{ i18n.ts._mech._punct.close }}</span>
		<span v-if="view.error != null" :class="$style.error">
			<i class="ti ti-alert-triangle"></i> {{ view.error }}
		</span>
		<template v-else-if="view.plot != null && view.result != null">
			<MkMfmPlot
				v-bind="view.plot"
				:xLabel="i18n.ts._mech._control.time"
				:yLabel="i18n.ts._mech._control.output"
				:ariaLabel="`${i18n.ts._mech._control.stepLabel}: Kp=${kp} Ki=${ki} Kd=${kd}`"
			/>
			<MkMfmStepInfo :result="view.result"/>
		</template>
		<span :class="$style.knobs">
			<label v-for="knob in knobs" :key="knob.name" :class="$style.knob">
				<span :class="$style.knobName">{{ knob.label }}</span>
				<input
					v-model.number="knob.model.value"
					:class="$style.range"
					type="range"
					:min="0"
					:max="knob.max"
					:step="knob.max / 1000"
				/>
				<span :class="$style.knobValue">{{ formatNumber(knob.model.value) }}</span>
			</label>
		</span>
	</template>
</span>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useSeenOnce } from '@/utility/mech-seen.js';
import type { Ref } from 'vue';
import type { StepResult, TransferFunction } from '@/utility/control.js';
import type { StepPlot } from '@/utility/control-view.js';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmStepInfo from '@/components/MkMfmStepInfo.vue';
import { autoTimeSpan, closedLoopPid, formatNumber, parseTransferFunction, splitControlSource, stepResponse } from '@/utility/control.js';
import { controlErrorMessage, formatTf, stepPlot } from '@/utility/control-view.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（制御対象の式と、kp= / ki= / kd= / t= のつまみ） */
	source: string;
}>();

/** つまみの上限（初めの値の 4 倍か 10 の大きいほうを、1・2・5 の 10 のべき倍に切り上げる） */
function knobMax(initial: number): number {
	const target = Math.max(10, initial * 4);
	const pow = 10 ** Math.floor(Math.log10(target));
	return ([1, 2, 5, 10].map(m => m * pow).find(v => v >= target) ?? 10 * pow);
}

// 見えてから計算する（mech.5 の D）
const rootEl = useTemplateRef('rootEl');
const seen = useSeenOnce(rootEl);

// 書いた中身から、制御対象・つまみの初めの値・見る時間を決める（つまみを動かしても変えない。
// 中身が変わったら作り直す。投稿の画面のプレビューで書き換えたときなど）
const setup = computed(() => {
	const fail = (error: string) => ({ error, plant: null as TransferFunction | null, tfText: '', tEnd: 1, kp: 1, ki: 0, kd: 0 });
	const split = splitControlSource(props.source, ['kp', 'ki', 'kd', 't']);
	if (split == null) return fail(i18n.ts._mech._control.invalid);
	const { kp = 1, ki = 0, kd = 0, t } = split.options;
	if (kp < 0 || ki < 0 || kd < 0 || kp > 1e6 || ki > 1e6 || kd > 1e6) return fail(i18n.ts._mech._control.invalid);
	if (t != null && !(t > 0 && t <= 1e4)) return fail(i18n.ts._mech._control.invalid);
	try {
		const plant = parseTransferFunction(split.expr);
		// 見る時間は、初めのつまみでの閉ループの極から決める（動かすたびに横軸が変わらないように）
		const tEnd = t ?? autoTimeSpan(closedLoopPid(plant, kp, ki, kd));
		return { error: null, plant, tfText: formatTf(plant), tEnd, kp, ki, kd };
	} catch (err) {
		return fail(controlErrorMessage(err));
	}
});

const kp = ref(setup.value.kp);
const ki = ref(setup.value.ki);
const kd = ref(setup.value.kd);
watch(setup, (s) => {
	kp.value = s.kp;
	ki.value = s.ki;
	kd.value = s.kd;
});

const knobs = computed((): { name: string; label: string; model: Ref<number>; max: number }[] => [
	{ name: 'kp', label: 'Kp', model: kp, max: knobMax(setup.value.kp) },
	{ name: 'ki', label: 'Ki', model: ki, max: knobMax(setup.value.ki) },
	{ name: 'kd', label: 'Kd', model: kd, max: knobMax(setup.value.kd) },
]);

const view = computed<{ error: string | null; plot: StepPlot | null; result: StepResult | null }>(() => {
	const st = setup.value;
	if (!seen.value || st.plant == null) return { error: null, plot: null, result: null };
	try {
		const result = stepResponse(closedLoopPid(st.plant, kp.value, ki.value, kd.value), st.tEnd);
		// 目標値（1）の線を引く
		return { error: null, plot: { ...stepPlot(result, st.tEnd), hlines: [1] }, result };
	} catch (err) {
		return { error: controlErrorMessage(err), plot: null, result: null };
	}
});
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-direction: column;
	gap: 2px;
	vertical-align: middle;
	width: 22em;
	max-width: calc(100% - 26px);
	margin: 4px 2px;
	padding: 6px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
}

.title {
	font-size: 85%;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.subtitle {
	font-size: 75%;
	opacity: 0.7;
}

.knobs {
	display: flex;
	flex-direction: column;
	gap: 2px;
	margin-top: 4px;
}

.knob {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 80%;
}

.knobName {
	width: 2em;
	font-family: monospace;
}

.range {
	flex: 1;
	min-width: 0;
	accent-color: var(--MI_THEME-accent);
}

.knobValue {
	width: 4.5em;
	text-align: right;
	font-variant-numeric: tabular-nums;
}

.pending {
	display: block;
	min-height: 320px;
}

.error {
	font-size: 90%;
	opacity: 0.8;
}

.source {
	margin-left: 0.5em;
	font-size: 90%;
}
</style>
