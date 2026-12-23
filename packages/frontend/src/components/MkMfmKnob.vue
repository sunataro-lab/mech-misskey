<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- mech.6 の MFM のつまみ（名前・横棒・値）。書いた値は変えず、画面の中だけで動かす（Mech-Misskey で追加） -->
<template>
<label :class="$style.knob">
	<span :class="$style.name">{{ label }}</span>
	<input v-model.number="model" :class="$style.range" type="range" :min="min" :max="max" :step="step ?? (max - min) / 500" :aria-label="name ?? label"/>
	<span :class="$style.value">{{ fmt(model, 3) }}{{ unit ? ` ${unit}` : '' }}</span>
</label>
</template>

<script lang="ts" setup>
import { fmt } from '@/utility/mech-expr.js';

defineProps<{
	label: string;
	/** 読み上げの名前（label が記号だけのとき） */
	name?: string;
	min: number;
	max: number;
	step?: number;
	unit?: string;
}>();

const model = defineModel<number>({ required: true });
</script>

<style module lang="scss">
.knob {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 80%;
}

.name {
	flex-shrink: 0;
	min-width: 3em;
	font-family: monospace;
}

.range {
	flex: 1;
	min-width: 0;
}

.value {
	flex-shrink: 0;
	min-width: 5em;
	text-align: right;
	font-family: monospace;
}
</style>
