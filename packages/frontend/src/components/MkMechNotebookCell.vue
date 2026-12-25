<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工学ノートブックのセル 1 つの表示。編集ページと、ノートの添付と、結果の画像で使う（Mech-Misskey で追加。2026.12.0-mech.9） -->
<template>
<div :class="$style.root">
	<div v-if="cell.kind === 'text'" class="_selectable" :class="$style.text">
		<Mfm v-if="cell.text.trim() !== ''" :text="cell.text" :parsedNodes="nodes" :isNote="false"/>
	</div>
	<template v-else-if="result?.kind === 'calc'">
		<div v-for="r in rows" :key="`${r.line}:${r.name ?? ''}`" :class="[$style.row, r.error != null ? $style.bad : null]">
			<MkMechNotebookInput v-if="r.input != null && r.name != null && !still" :name="r.name" :value="r.input.value" :unit="r.input.unit" :note="r.note" @update="v => emit('input', r.line, v)"/>
			<div v-else-if="r.expr !== '' || r.name != null" class="_selectable" :class="$style.formula">
				<span :class="$style.expr"><template v-if="r.name != null">{{ r.name }}&nbsp;=&nbsp;</template><template v-if="r.input == null || r.error != null">{{ r.expr }}</template></span>
				<span v-if="r.error == null" :class="$style.value"><template v-if="r.input == null">=&nbsp;{{ r.value }}<template v-if="r.unit !== ''">&nbsp;{{ r.unit }}</template></template><template v-else>{{ r.input.value }}<template v-if="r.input.unit !== ''">&nbsp;{{ r.input.unit }}</template></template></span>
			</div>
			<div v-if="r.note !== ''" :class="[$style.note, r.expr === '' && r.name == null ? $style.heading : null]">{{ r.note }}</div>
			<div v-if="r.error != null" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ notebookErrorText(r.error, 'calc') }}</div>
			<div v-for="name in r.asUnit" :key="name" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._notebook.asUnit({ name }) }}</div>
		</div>
		<div v-for="(n, i) in notes" :key="`n${i}`" :class="n.warn ? $style.warn : $style.about"><i v-if="n.warn" class="ti ti-alert-triangle"></i> {{ n.text }}</div>
	</template>
	<MkMechNotebookPlot v-else-if="result?.kind === 'plot'" :result="result"/>
	<MkMechNotebookFigure v-else-if="result?.kind === 'figure'" :result="result"/>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
// 結果の画像にするときは、全体に登録した部品が無いので、直に読む
import Mfm from '@/components/global/MkMfm.js';
import MkMechNotebookFigure from '@/components/MkMechNotebookFigure.vue';
import MkMechNotebookInput from '@/components/MkMechNotebookInput.vue';
import MkMechNotebookPlot from '@/components/MkMechNotebookPlot.vue';
import { readInputValue } from '@/utility/notebook-eval.js';
import type { NotebookCellResult } from '@/utility/notebook-eval.js';
import type { NotebookCell } from '@/utility/notebook-file.js';
import { notebookErrorText } from '@/utility/notebook-message.js';
import { parseNotebookText } from '@/utility/notebook-mfm.js';
import { useMechStill } from '@/utility/mech-still.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	cell: NotebookCell;
	/** 計算の結果（まだ無ければ null） */
	result: NotebookCellResult | null;
}>();

const emit = defineEmits<{
	(ev: 'input', line: number, value: number): void;
}>();

const still = useMechStill() != null;
const nodes = computed(() => props.cell.kind === 'text' ? parseNotebookText(props.cell.text) : null);

// 計算は少し遅れて追いつくので、入力欄の値は、結果ではなく今の文から読む
const rows = computed(() => {
	if (props.result?.kind !== 'calc') return [];
	const lines = props.cell.text.split('\n');
	return props.result.rows.map(r => r.input == null ? r : { ...r, input: { ...r.input, value: readInputValue(lines.at(r.line) ?? '') ?? r.input.value } });
});

const notes = computed(() => {
	const r = props.result;
	if (r?.kind !== 'calc') return [];
	const out: { text: string; warn: boolean }[] = [];
	if (r.hzAngle) out.push({ text: i18n.ts._mech._calc.hzAngle, warn: true });
	else if (r.flags.angle) out.push({ text: i18n.ts._mech._calc.angle, warn: false });
	if (r.flags.hz && !r.hzAngle) out.push({ text: i18n.ts._mech._calc.hz, warn: false });
	if (r.flags.tempOffset) out.push({ text: i18n.ts._mech._calc.temperature, warn: false });
	return out;
});
</script>

<style lang="scss" module>
.root {
	min-width: 0;
}

.text {
	overflow-wrap: anywhere;
}

.row {
	display: flex;
	flex-direction: column;
	gap: 2px;
	padding: 5px 0;

	& + & {
		border-top: solid 0.5px var(--MI_THEME-divider);
	}
}

.formula {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	gap: 0 0.6em;
	font-family: monospace;
}

.expr {
	min-width: 0;
	overflow-wrap: anywhere;
}

.value {
	font-weight: bold;
	font-variant-numeric: tabular-nums;
	overflow-wrap: anywhere;
}

.note,
.about {
	font-size: 85%;
	opacity: 0.75;
	overflow-wrap: anywhere;
}

.heading {
	font-size: 95%;
	font-weight: bold;
	opacity: 1;
}

.about {
	margin-top: 4px;
}

.error,
.warn {
	font-size: 85%;
	overflow-wrap: anywhere;
}

.error {
	color: var(--MI_THEME-error);
}

.warn {
	color: var(--MI_THEME-warn);
}
</style>
