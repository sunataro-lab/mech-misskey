<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工学ノートブックを読む形で出す。値は変えられるが、元のノートブックと端末の書きかけは変えない（Mech-Misskey で追加。2026.12.0-mech.9） -->
<template>
<div :class="$style.root">
	<div v-if="book.title !== ''" :class="$style.title">{{ book.title }}</div>
	<div v-for="item in items" :key="item.id" :class="$style.cell">
		<MkMechNotebookCell :cell="item.cell" :result="results.get(item.id) ?? null" @input="(line, v) => setInput(item.id, line, v)"/>
	</div>
	<div v-if="changed">
		<button class="_button" :class="$style.reset" type="button" @keydown.enter.stop @click="reset"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._notebook.resetInputs }}</button>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, shallowRef, watch } from 'vue';
import MkMechNotebookCell from '@/components/MkMechNotebookCell.vue';
import { setInputValue } from '@/utility/notebook-eval.js';
import type { Notebook } from '@/utility/notebook-file.js';
import { useNotebookResults } from '@/utility/notebook-view.js';
import type { NotebookItem } from '@/utility/notebook-view.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	book: Notebook;
}>();

const toItems = (book: Notebook): readonly NotebookItem[] => book.cells.map((cell, id) => ({ id, cell }));

const items = shallowRef(toItems(props.book));
watch(() => props.book, reset);
const results = useNotebookResults(items);
const changed = computed(() => items.value.some((item, i) => item.cell !== props.book.cells.at(i)));

function setInput(id: number, line: number, value: number): void {
	items.value = items.value.map((item) => {
		if (item.id !== id) return item;
		const text = setInputValue(item.cell.text, line, value);
		return text === item.cell.text ? item : { id, cell: { ...item.cell, text } };
	});
}

function reset(): void {
	items.value = toItems(props.book);
}

defineExpose({
	/** 値を変えたあとのノートブック */
	current: (): Notebook => ({ ...props.book, cells: items.value.map(i => i.cell) }),
});
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 14px;
	font-size: 14px;
	white-space: normal;
}

.title {
	font-size: 115%;
	font-weight: bold;
	overflow-wrap: anywhere;
}

.cell {
	min-width: 0;
}

.reset {
	padding: 4px 10px;
	border-radius: 6px;
	color: var(--MI_THEME-accent);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}
</style>
