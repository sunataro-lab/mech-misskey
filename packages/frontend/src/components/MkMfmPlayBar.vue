<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- mech.6 の押して動かす MFM の「動かす・止める・初めから」のボタン（Mech-Misskey で追加） -->
<template>
<span :class="$style.buttons">
	<button class="_button" :class="$style.button" type="button" :disabled="disabled" @keydown.enter.stop @click="emit('toggle')">
		<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ playing ? i18n.ts._mech._play.pause : i18n.ts._mech._play.start }}
	</button>
	<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="emit('reset')">
		<i class="ti ti-refresh"></i> {{ i18n.ts._mech._play.reset }}
	</button>
	<slot></slot>
</span>
</template>

<script lang="ts" setup>
import { i18n } from '@/i18n.js';

defineProps<{
	playing: boolean;
	disabled?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'toggle'): void;
	(ev: 'reset'): void;
}>();
</script>

<style module lang="scss">
.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	margin-top: 2px;
}

.button {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover:not(:disabled) {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.5;
	}
}
</style>
