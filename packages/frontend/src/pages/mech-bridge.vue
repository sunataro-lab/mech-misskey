<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 橋を架けるゲーム（?puzzle=…。Mech-Misskey で追加）。計算は画面だけで、サーバーには記録を送らない。作りかけは端末に残す -->
<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div class="_gaps">
		<div :class="$style.hero">
			<MkMechBridgeLogo :label="i18n.ts._mech._bridgePuzzle.title"/>
			<div :class="$style.description">{{ i18n.ts._mech._bridgePuzzle.description }}</div>
		</div>
		<MkMechBridgePuzzle :index="puzzleIndex"/>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMechBridgeLogo from '@/components/MkMechBridgeLogo.vue';
import MkMechBridgePuzzle from '@/components/MkMechBridgePuzzle.vue';
import { bridgePuzzleIndexOf } from '@/utility/bridge-puzzles.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	puzzle?: string;
}>();

const puzzleIndex = computed(() => bridgePuzzleIndexOf(props.puzzle));

definePage(() => ({
	title: i18n.ts._mech._bridgePuzzle.title,
	icon: 'ti ti-building-bridge',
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
