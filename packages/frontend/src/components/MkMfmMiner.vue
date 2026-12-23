<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[miner blocks=200,1e4;150,1e5;100,5e5 sn=900,-0.1]: マイナー則の累積損傷（段ごとの n/N の棒と合計）（Mech-Misskey で追加。mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="miner" :pendingHeight="input != null ? 60 + input.blocks.length * 22 + 70 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._miner.title : ''">
	<template v-if="view.r != null">
		<table :class="$style.table">
			<thead>
				<tr><th>{{ i18n.ts._mech._miner.sa }}</th><th>{{ i18n.ts._mech._miner.n }}</th><th>{{ i18n.ts._mech._miner.N }}</th><th>n/N</th></tr>
			</thead>
			<tbody>
				<tr v-for="(row, i) in view.r.rows" :key="i">
					<td>{{ fmt(row.sa) }}</td>
					<td>{{ fmt(row.n) }}</td>
					<td>{{ fmt(row.N) }}</td>
					<td :class="$style.barCell">
						<span :class="$style.bar" :style="{ width: `${Math.min(100, row.d / view.dMax * 100)}%` }"></span>
						<span :class="$style.barText">{{ fmt(row.d) }}</span>
					</td>
				</tr>
			</tbody>
		</table>
		<span :class="$style.info">
			<span :class="view.r.D >= 1 ? $style.ng : undefined"><b>{{ i18n.ts._mech._miner.total }} = {{ fmt(view.r.D) }}</b></span>
			<span v-if="view.r.D >= 1" :class="$style.ng">{{ i18n.ts._mech._miner.failed }}</span>
			<span v-else>{{ i18n.ts._mech._miner.repeats }}: {{ fmt(view.r.repeats) }}</span>
			<span>{{ i18n.ts._mech._miner.sn }}: {{ snLabel(input!.sn) }}<template v-if="input!.snDefault">{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._miner.snDefault }}{{ i18n.ts._mech._punct.close }}</template></span>
			<span :class="$style.note">{{ i18n.ts._mech._miner.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { parseMiner, snLabel, solveMiner } from '@/utility/fracture.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（blocks= sn=） */
	source: string;
}>();

const seen = ref(false);
const input = parseMiner(props.source);

const view = computed(() => {
	if (input == null) return { error: i18n.ts._mech._miner.invalid, r: null, dMax: 1 };
	if (!seen.value) return { error: null, r: null, dMax: 1 };
	const r = solveMiner(input);
	return { error: null, r, dMax: Math.max(...r.rows.map(x => x.d), 1e-300) };
});
</script>

<style module lang="scss">
.table {
	width: 100%;
	border-collapse: collapse;
	font-size: 80%;
	font-family: monospace;

	th, td {
		padding: 1px 4px;
		text-align: right;
		white-space: nowrap;
	}

	th {
		font-family: initial;
		font-weight: normal;
		opacity: 0.7;
	}
}

.barCell {
	position: relative;
	width: 35%;
}

.bar {
	position: absolute;
	inset: 2px auto 2px 0;
	background: var(--MI_THEME-accent);
	opacity: 0.35;
	border-radius: 2px;
}

.barText {
	position: relative;
}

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
	color: var(--MI_THEME-error);
}
</style>
