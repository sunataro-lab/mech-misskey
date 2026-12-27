<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!--
	工学ノートブックの図のセル（独自の MFM 1 つ）（Mech-Misskey で追加。2026.12.0-mech.9）。
	図の部品は、値が変わると作り直されて、描き終わるまで空の箱になる。新しい図を見えない所で描き、描けてから前の図と入れ替える
-->
<template>
<div ref="rootEl" :class="$style.root">
	<div v-if="result.error != null" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ notebookErrorText(result.error, 'figure') }}</div>
	<div v-else :class="$style.layers">
		<div v-for="layer in layers" :key="layer.id" :ref="el => setLayer(layer.id, el)" :class="[$style.layer, layer.id !== shownId ? $style.hidden : null]" :inert="layer.id !== shownId">
			<Mfm :text="layer.source" :isNote="false"/>
		</div>
	</div>
	<div v-if="result.tempOffset" :class="$style.about">{{ i18n.ts._mech._notebook.tempOffset }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onDeactivated, ref, shallowRef, useTemplateRef, watch } from 'vue';
import Mfm from '@/components/global/MkMfm.js';
import type { NotebookCellResult } from '@/utility/notebook-eval.js';
import { notebookErrorText } from '@/utility/notebook-message.js';
import { useNearby } from '@/utility/notebook-view.js';
import { useMechStill } from '@/utility/mech-still.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	result: Extract<NotebookCellResult, { kind: 'figure' }>;
}>();

/** 新しい図が描けたかを見る間隔と、待つ長さの上限 [ms] */
const POLL_MS = 30;
const WAIT_MAX_MS = 1500;

type Layer = { id: number; source: string };

const rootEl = useTemplateRef('rootEl');
const near = useNearby(rootEl);
const source = computed(() => props.result.source);

let lastId = 0;
/** 並びは、いま見せている図と、描いている途中の図（あれば） */
const layers = shallowRef<readonly Layer[]>([]);
const shownId = ref(0);
const elements = new Map<number, Element>();
let timer: number | null = null;

if (useMechStill() != null && source.value != null) show(source.value);

function setLayer(id: number, el: unknown): void {
	if (el instanceof Element) elements.set(id, el);
	else elements.delete(id);
}

function show(text: string): void {
	const layer = { id: ++lastId, source: text };
	layers.value = [layer];
	shownId.value = layer.id;
}

function stop(): void {
	if (timer != null) window.clearTimeout(timer);
	timer = null;
}

/** 描き終わったか。描く前の部品は、文字も絵も無い箱を置く */
function isDrawn(el: Element | undefined): boolean {
	return el != null && (el.querySelector('svg, canvas') != null || (el.textContent ?? '').trim() !== '');
}

function finish(): void {
	stop();
	const next = layers.value.at(-1);
	if (next == null) return;
	layers.value = [next];
	shownId.value = next.id;
	// 描いている間に、また値が変わっていれば続けて描く
	update();
}

function update(): void {
	const text = source.value;
	if (text == null) {
		stop();
		layers.value = [];
		return;
	}
	if (!near.value || timer != null) return;
	const shown = layers.value.at(-1);
	if (shown == null) {
		show(text);
		return;
	}
	if (shown.source === text) return;
	const next = { id: ++lastId, source: text };
	layers.value = [shown, next];
	const start = performance.now();
	const poll = () => {
		timer = null;
		if (isDrawn(elements.get(next.id)) || performance.now() - start > WAIT_MAX_MS) finish();
		else timer = window.setTimeout(poll, POLL_MS);
	};
	timer = window.setTimeout(poll, POLL_MS);
}

watch([source, near], update);

onDeactivated(() => {
	if (timer != null) finish();
});
onBeforeUnmount(stop);
</script>

<style lang="scss" module>
.root {
	min-height: 2em;
}

.layers {
	position: relative;
}

.layer {
	overflow-x: auto;
}

.hidden {
	position: absolute;
	top: 0;
	left: 0;
	right: 0;
	visibility: hidden;
	pointer-events: none;
}

.about {
	margin-top: 4px;
	font-size: 85%;
	opacity: 0.75;
}

.error {
	font-size: 90%;
	color: var(--MI_THEME-error);
	overflow-wrap: anywhere;
}
</style>
