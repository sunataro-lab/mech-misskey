<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[step 10/(s^2+2s+10)]: 単位ステップの応答と、立ち上がり時間・オーバーシュート・整定時間（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="$style.root">
	<span v-if="!seen" :class="$style.pending"></span>
	<span v-else-if="view.error != null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i> {{ view.error }}
		<code :class="$style.source">{{ source }}</code>
	</span>
	<template v-else-if="view.plot != null && view.result != null">
		<span :class="$style.title">G(s) = {{ view.tfText }}</span>
		<button class="_button" :class="$style.plot" type="button" :title="i18n.ts._mech._control.replay" @click.stop="play" @keydown.enter.stop @keydown.space.stop>
			<MkMfmPlot
				v-bind="view.plot"
				:progress="progress"
				:xLabel="i18n.ts._mech._control.time"
				:yLabel="i18n.ts._mech._control.output"
				:ariaLabel="`${i18n.ts._mech._control.stepLabel}: G(s) = ${view.tfText}`"
			/>
		</button>
		<MkMfmStepInfo :result="view.result"/>
	</template>
</span>
</template>

<script lang="ts" setup>
import { computed, useTemplateRef } from 'vue';
import { useSeenOnce } from '@/utility/mech-seen.js';
import type { StepResult } from '@/utility/control.js';
import type { StepPlot } from '@/utility/control-view.js';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmStepInfo from '@/components/MkMfmStepInfo.vue';
import { autoTimeSpan, parseTransferFunction, splitControlSource, stepResponse } from '@/utility/control.js';
import { controlErrorMessage, formatTf, stepPlot, useDrawProgress } from '@/utility/control-view.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（式と、t= のつまみ） */
	source: string;
}>();

// 見えてから計算する（タイムラインに並んでも、画面の外のものは解かない。mech.5 の D）
const rootEl = useTemplateRef('rootEl');
const seen = useSeenOnce(rootEl);

const view = computed<{ error: string | null; tfText: string; plot: StepPlot | null; result: StepResult | null }>(() => {
	const split = splitControlSource(props.source, ['t']);
	if (split == null) return { error: i18n.ts._mech._control.invalid, tfText: '', plot: null, result: null };
	try {
		const tf = parseTransferFunction(split.expr);
		const t = split.options.t;
		if (t != null && !(t > 0 && t <= 1e4)) return { error: i18n.ts._mech._control.invalid, tfText: '', plot: null, result: null };
		const tEnd = t ?? autoTimeSpan(tf);
		const result = stepResponse(tf, tEnd);
		return { error: null, tfText: formatTf(tf), plot: stepPlot(result, tEnd), result };
	} catch (err) {
		return { error: controlErrorMessage(err), tfText: '', plot: null, result: null };
	}
});

// 押すと最初から描き進める（最初は全部描いておく。タイムラインで見てすぐ分かるように）
const { progress, play } = useDrawProgress();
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

.plot {
	display: block;
	width: 100%;
}

.pending {
	display: block;
	min-height: 230px;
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
