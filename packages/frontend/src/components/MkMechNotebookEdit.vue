<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工学ノートブックのセルの編集欄（Mech-Misskey で追加。2026.12.0-mech.9） -->
<template>
<div ref="rootEl" :class="$style.root">
	<MkTextarea :modelValue="cell.text" :class="cell.kind !== 'text' ? $style.code : null" :spellcheck="cell.kind === 'text'" autofocus @update:modelValue="v => update({ ...cell, text: v })">
		<template #caption>{{ hint }}</template>
	</MkTextarea>
	<div v-if="cell.kind === 'calc'">
		<MkButton small inline @click="insertArrow">{{ i18n.ts._mech._notebook.insertArrow }}</MkButton>
	</div>
	<template v-if="cell.kind === 'plot'">
		<fieldset :class="$style.axis">
			<legend :class="$style.legend">{{ i18n.ts._mech._notebook.xAxis }}</legend>
			<MkInput v-for="f in X_FIELDS" :key="f" :modelValue="cell.x[f]" :class="$style.field" small :spellcheck="false" autocapitalize="off" :placeholder="f === 'unit' ? i18n.ts.auto : undefined" @update:modelValue="v => setX(f, v)">
				<template #label>{{ fieldLabel(f) }}</template>
			</MkInput>
		</fieldset>
		<fieldset :class="$style.axis">
			<legend :class="$style.legend">{{ i18n.ts._mech._notebook.yAxis }}</legend>
			<MkInput v-for="f in Y_FIELDS" :key="f" :modelValue="cell.y[f]" :class="$style.field" small :spellcheck="false" autocapitalize="off" :placeholder="i18n.ts.auto" @update:modelValue="v => setY(f, v)">
				<template #label>{{ fieldLabel(f) }}</template>
			</MkInput>
		</fieldset>
		<div :class="$style.note">{{ i18n.ts._mech._notebook.axisHint }}</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, useTemplateRef } from 'vue';
import insertTextAtCursor from 'insert-text-at-cursor';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import type { NotebookCell } from '@/utility/notebook-file.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	cell: NotebookCell;
}>();

const emit = defineEmits<{
	/** field は変えた欄（続けて変えたものを、元に戻すときの 1 回にまとめるため） */
	(ev: 'update', cell: NotebookCell, field: string): void;
}>();

const X_FIELDS = ['name', 'unit', 'from', 'to'] as const;
const Y_FIELDS = ['unit', 'from', 'to'] as const;

const rootEl = useTemplateRef('rootEl');

const hint = computed(() => {
	switch (props.cell.kind) {
		case 'text': return i18n.ts._mech._notebook.hint.text;
		case 'calc': return i18n.ts._mech._notebook.hint.calc;
		case 'plot': return i18n.ts._mech._notebook.hint.plot;
		case 'figure': return i18n.tsx._mech._notebook.hint.figure({ open: '{', close: '}' });
	}
	return '';
});

function fieldLabel(f: typeof X_FIELDS[number]): string {
	switch (f) {
		case 'name': return i18n.ts._mech._notebook.axisName;
		case 'unit': return i18n.ts._mech._notebook.axisUnit;
		case 'from': return i18n.ts._mech._notebook.axisFrom;
		case 'to': return i18n.ts._mech._notebook.axisTo;
	}
}

function update(cell: NotebookCell, field = 'text'): void {
	emit('update', cell, field);
}

function setX(field: typeof X_FIELDS[number], value: string): void {
	if (props.cell.kind !== 'plot' || props.cell.x[field] === value) return;
	update({ ...props.cell, x: { ...props.cell.x, [field]: value } }, `x.${field}`);
}

function setY(field: typeof Y_FIELDS[number], value: string): void {
	if (props.cell.kind !== 'plot' || props.cell.y[field] === value) return;
	update({ ...props.cell, y: { ...props.cell.y, [field]: value } }, `y.${field}`);
}

/** スマホの文字盤には → が無いことが多いので、ボタンで入れる */
function insertArrow(): void {
	const el = rootEl.value?.querySelector('textarea');
	if (el != null) insertTextAtCursor(el, ' → ');
}
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.code textarea,
.field input {
	font-family: monospace;
}

.axis {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(8em, 1fr));
	gap: 8px;
	margin: 0;
	padding: 0;
	border: none;
	min-width: 0;
}

.legend {
	padding: 0 0 4px;
	font-size: 85%;
	font-weight: bold;
}

.field {
	min-width: 0;
}

.note {
	font-size: 85%;
	opacity: 0.75;
}
</style>
