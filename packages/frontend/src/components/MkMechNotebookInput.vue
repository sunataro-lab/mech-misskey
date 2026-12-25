<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工学ノートブックの、値を変えられる行（数の欄とスライダー）（Mech-Misskey で追加。2026.12.0-mech.9） -->
<template>
<div :class="$style.root">
	<span :class="$style.name">{{ name }}&nbsp;=</span>
	<span :class="$style.field">
		<input v-model="draft" :class="$style.number" type="number" :step="range.step" :aria-label="label" :aria-invalid="invalid"/>
		<span v-if="unit !== ''" :class="$style.unit">{{ unit }}</span>
	</span>
	<input :class="$style.range" type="range" :min="range.min" :max="range.max" :step="range.step" :value="value" :aria-label="i18n.tsx._mech._notebook.slider({ name })" :aria-valuetext="`${value} ${unit}`" @input="onRange"/>
	<div v-if="invalid" role="alert" :class="$style.error">{{ i18n.ts._mech._notebook.inputInvalid }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { sliderRange } from '@/utility/notebook-view.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	name: string;
	value: number;
	unit: string;
	note?: string;
}>();

const emit = defineEmits<{
	(ev: 'update', value: number): void;
}>();

const label = computed(() => [props.name, props.note, props.unit].filter(s => s != null && s !== '').join(' '));
/** 欄に書いてある値。書きかけ（空や「-」だけ）のあいだは数にならない */
const draft = ref<number | string>(props.value);
const invalid = computed(() => typeof draft.value !== 'number' || !Number.isFinite(draft.value));

// スライダーの範囲は、動かしている間は変えない（つまみが飛ばないように）。値が範囲の外に出たら決め直す
const range = ref(sliderRange(props.value));
watch(() => props.value, (v) => {
	if (v < range.value.min || v > range.value.max) range.value = sliderRange(v);
});

watch(draft, (v) => {
	if (typeof v === 'number' && Number.isFinite(v) && v !== props.value) emit('update', v);
});
watch(() => props.value, (v) => {
	if (v !== draft.value) draft.value = v;
});

function onRange(ev: Event): void {
	draft.value = Number((ev.target as HTMLInputElement).value);
}
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 10px;
	min-width: 0;
}

/* 欄とスライダーの左端がそろうように、短い名前でも場所を取る */
.name {
	min-width: 3em;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.field {
	display: inline-flex;
	align-items: center;
	flex: 0 0 auto;
	width: 10.5em;
	max-width: 100%;
	box-sizing: border-box;
	padding-right: 8px;
	background: var(--MI_THEME-panel);
	border: solid 1px var(--MI_THEME-inputBorder);
	border-radius: 6px;

	&:focus-within {
		border-color: var(--MI_THEME-accent);
	}
}

.number {
	box-sizing: border-box;
	flex: 1;
	min-width: 0;
	height: 32px;
	padding: 0 4px 0 10px;
	font: inherit;
	color: var(--MI_THEME-fg);
	background: transparent;
	border: none;
	outline: none;
}

.unit {
	flex-shrink: 0;
	opacity: 0.8;
}

.range {
	flex: 1 1 80px;
	min-width: 80px;
	max-width: 260px;
	margin: 0;
}

.error {
	width: 100%;
	font-size: 85%;
	color: var(--MI_THEME-error);
}
</style>
