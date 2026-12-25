<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工学ノートブックを、結果の画像にするために並べる（Mech-Misskey で追加。2026.12.0-mech.9）。画像はまとまり（data-block）の間で切る -->
<template>
<div :class="$style.root">
	<div v-if="book.title !== ''" :class="$style.title" data-block>{{ book.title }}</div>
	<div v-for="(cell, i) in book.cells" :key="i" data-block>
		<MkMechNotebookCell :cell="cell" :result="results[i]"/>
	</div>
</div>
</template>

<script lang="ts" setup>
import MkMechNotebookCell from '@/components/MkMechNotebookCell.vue';
import { evaluateNotebook } from '@/utility/notebook-eval.js';
import type { Notebook } from '@/utility/notebook-file.js';

const props = defineProps<{
	book: Notebook;
}>();

const results = evaluateNotebook(props.book).cells;
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 0 12px;
}

.title {
	font-size: 130%;
	font-weight: bold;
	overflow-wrap: anywhere;
}
</style>
