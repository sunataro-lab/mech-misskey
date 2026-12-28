<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 力学の砂場（Mech-Misskey で追加）の形を、その場で再生するだけの小さな画面（編集はできない）。添付の帯（MkMediaDynamics.vue）が、押されてから読み込む -->
<template>
<div :class="$style.root">
	<div v-if="doc.title.trim() !== ''" :class="$style.title">{{ doc.title }}</div>
	<div ref="stageEl" :class="$style.stage">
		<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="i18n.tsx._mech._dyn._file.scene({ n: doc.bodies.length })"></canvas>
	</div>
	<div :class="$style.controls">
		<button class="_button" :class="$style.action" type="button" :disabled="!playing && !canPlay" @keydown.enter.stop @click.stop="playing ? pause() : play()">
			<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ playing ? i18n.ts._mech._dyn.pause : i18n.ts._mech._dyn.play }}
		</button>
		<button class="_button" :class="$style.action" type="button" :disabled="!started" @keydown.enter.stop @click.stop="reset">
			<i class="ti ti-player-skip-back"></i> {{ i18n.ts._mech._dyn.toStart }}
		</button>
		<span :class="$style.time">t = {{ time.toFixed(2) }} s</span>
	</div>
	<div v-if="status !== 'ok'" :class="$style.note" role="alert"><i class="ti ti-alert-triangle"></i> {{ dynStatusText(status) }}</div>
	<div v-else-if="problems.length > 0" :class="$style.note"><i class="ti ti-alert-triangle"></i> {{ dynProblemText(doc, problems[0]) }}</div>
	<div v-if="slow" :class="$style.note"><i class="ti ti-hourglass"></i> {{ i18n.ts._mech._dyn.slow }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onActivated, onMounted, onUnmounted, toRef, useTemplateRef } from 'vue';
import { useDynPlayer } from '@/composables/use-dyn-player.js';
import { drawDyn, dynTheme, fitView, followView, prepareCanvas } from '@/utility/dyn-draw.js';
import type { DynView } from '@/utility/dyn-draw.js';
import type { DynDoc } from '@/utility/dyn-model.js';
import { dynProblems } from '@/utility/dyn-solver.js';
import { dynProblemText, dynStatusText } from '@/utility/dyn-text.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	doc: DynDoc;
}>();

const stageEl = useTemplateRef('stageEl');
const canvasEl = useTemplateRef('canvasEl');
let view: DynView | null = null;

const { playing, started, time, status, slow, play, pause, reset, pose } = useDynPlayer(toRef(props, 'doc'), draw);
const problems = computed(() => dynProblems(props.doc));
const canPlay = computed(() => props.doc.bodies.length > 0 && problems.value.length === 0 && status.value === 'ok');

function draw(): void {
	const canvas = canvasEl.value;
	const box = stageEl.value;
	if (canvas == null || box == null) return;
	const w = box.clientWidth || 300;
	const h = box.clientHeight || 220;
	const at = pose();
	if (view == null || view.w !== w || view.h !== h || !started.value) view = fitView(props.doc, w, h);
	// 最初の動く物体が端に近づいたら、追いかける
	const lead = props.doc.bodies.findIndex(b => !b.fixed);
	if (at != null && lead >= 0 && status.value === 'ok') view = followView(view, at(lead).x, at(lead).y);
	const ctx = prepareCanvas(canvas, w, h);
	if (ctx != null) drawDyn(ctx, props.doc, view, { theme: dynTheme(canvas), pose: at });
}

let resizeObserver: ResizeObserver | null = null;

onMounted(() => {
	draw();
	if (stageEl.value != null) {
		resizeObserver = new ResizeObserver(draw);
		resizeObserver.observe(stageEl.value);
	}
});

onActivated(draw);

onUnmounted(() => {
	resizeObserver?.disconnect();
	resizeObserver = null;
});
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 6px;
	font-size: 12px;
}

.title {
	font-weight: bold;
	overflow-wrap: anywhere;
}

.stage {
	height: 240px;
	border-radius: 6px;
	overflow: clip;
	background: var(--MI_THEME-panel);
	border: solid 1px var(--MI_THEME-divider);
}

.canvas {
	display: block;
	width: 100%;
	height: 100%;
}

.controls {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 8px;
}

.action {
	padding: 4px 8px;
	border-radius: 6px;
	color: var(--MI_THEME-accent);

	&:hover:not(:disabled) {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.5;
	}
}

.time {
	margin-left: auto;
	font-variant-numeric: tabular-nums;
	opacity: 0.8;
}

.note {
	opacity: 0.8;
	white-space: normal;
}
</style>
