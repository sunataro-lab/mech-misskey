<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 着陸のゲームと、着陸のパズル（?puzzle=…。Mech-Misskey で追加）。?seed=…&body=… は共有された地形。計算は画面だけで、サーバーには記録を送らない -->
<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div class="_gaps">
		<div :class="$style.hero">
			<MkMechLanderLogo :label="puzzleIndex >= 0 ? i18n.ts._mech._landerPuzzle.title : i18n.ts._mech._landerGame.title"/>
			<div :class="$style.description">{{ puzzleIndex >= 0 ? i18n.ts._mech._landerPuzzle.description : i18n.ts._mech._landerGame.description }}</div>
		</div>
		<MkMechLanderPuzzle v-if="puzzleIndex >= 0" :index="puzzleIndex"/>
		<MkMechLanderGame v-else :seed="seed" :body="body"/>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMechLanderLogo from '@/components/MkMechLanderLogo.vue';
import MkMechLanderGame from '@/components/MkMechLanderGame.vue';
import MkMechLanderPuzzle from '@/components/MkMechLanderPuzzle.vue';
import { puzzleIndexOf } from '@/utility/lander-puzzles.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	puzzle?: string;
	seed?: string;
	body?: string;
}>();

const puzzleIndex = computed(() => puzzleIndexOf(props.puzzle));

definePage(() => ({
	title: puzzleIndex.value >= 0 ? i18n.ts._mech._landerPuzzle.title : i18n.ts._mech._landerGame.title,
	icon: 'ti ti-rocket',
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
