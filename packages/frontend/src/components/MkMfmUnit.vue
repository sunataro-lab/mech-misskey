<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[unit 9.81 m/s^2]: 単位つきの数値を、ほかの単位に換算した値と並べる（Mech-Misskey で追加） -->
<template>
<span v-if="view.error != null" :class="$style.error">
	<i class="ti ti-alert-triangle"></i> {{ source }} <span :class="$style.reason">{{ view.error }}</span>
</span>
<span v-else :class="$style.root">
	<span :class="$style.value">{{ view.value }}&nbsp;{{ view.unit }}</span>
	<span v-for="(r, i) in view.results" :key="i" :class="$style.result">=&nbsp;{{ r.value }}&nbsp;{{ r.unit }}</span>
	<span v-if="view.hzNote" :class="$style.reason">{{ i18n.ts._mech._unit.hzNote }}</span>
</span>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { convertUnitSource, UnitError } from '@/utility/unit.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（数値・単位と、to= の換算先） */
	source: string;
}>();

const view = computed(() => {
	try {
		const r = convertUnitSource(props.source);
		return { error: null, ...r };
	} catch (err) {
		let error: string = i18n.ts._mech._unit.invalid;
		if (err instanceof UnitError) {
			if (err.code === 'unknownUnit') error = i18n.tsx._mech._unit.unknownUnit({ unit: err.detail });
			else if (err.code === 'mismatch') error = i18n.ts._mech._unit.mismatch;
			else if (err.code === 'noUnit') error = i18n.ts._mech._unit.noUnit;
			else if (err.code === 'angleMismatch') error = i18n.ts._mech._unit.angleMismatch;
			else if (err.code === 'range') error = i18n.ts._mech._unit.range;
		}
		return { error, value: '', unit: '', results: [], hzNote: false };
	}
});
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-wrap: wrap;
	align-items: baseline;
	gap: 0 0.5em;
	margin: 0 2px;
	padding: 0 6px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	vertical-align: baseline;
}

.value {
	font-weight: bold;
	font-variant-numeric: tabular-nums;
}

.result {
	font-size: 90%;
	opacity: 0.8;
	font-variant-numeric: tabular-nums;
}

.error {
	opacity: 0.8;
}

.reason {
	font-size: 75%;
	opacity: 0.8;
}
</style>
