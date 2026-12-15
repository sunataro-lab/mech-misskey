<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 積層の設計パズル（?puzzle=…。Mech-Misskey で追加）。計算は画面だけで、サーバーには記録を送らない -->
<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div class="_gaps">
		<div :class="$style.hero">
			<MkMechLaminateLogo :label="i18n.ts._mech._laminatePuzzle.title"/>
			<div :class="$style.description">{{ i18n.ts._mech._laminatePuzzle.description }}</div>
		</div>
		<MkMechLaminatePuzzle :index="puzzleIndex"/>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMechLaminateLogo from '@/components/MkMechLaminateLogo.vue';
import MkMechLaminatePuzzle from '@/components/MkMechLaminatePuzzle.vue';
import { puzzleIndexOf } from '@/utility/laminate-puzzles.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	puzzle?: string;
}>();

const puzzleIndex = computed(() => puzzleIndexOf(props.puzzle));

definePage(() => ({
	title: i18n.ts._mech._laminatePuzzle.title,
	icon: 'ti ti-stack-2',
}));
</script>

<style module lang="scss">
.hero {
	text-align: center;
}

.description {
	margin-top: 8px;
	font-weight: bold;
	opacity: 0.85;
}
</style>
