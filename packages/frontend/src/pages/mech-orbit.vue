<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 軌道に乗せるゲームと、ホーマン遷移のパズル（?puzzle=…。Mech-Misskey で追加）。計算は画面だけで、サーバーには記録を送らない -->
<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div class="_gaps">
		<div :class="$style.hero">
			<MkMechOrbitLogo :label="puzzleIndex >= 0 ? i18n.ts._mech._orbitPuzzle.title : undefined"/>
			<div :class="$style.description">{{ puzzleIndex >= 0 ? i18n.ts._mech._orbitPuzzle.description : i18n.ts._mech._orbitGame.description }}</div>
		</div>
		<MkMechOrbitPuzzle v-if="puzzleIndex >= 0" :index="puzzleIndex"/>
		<MkMechOrbitGame v-else/>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMechOrbitLogo from '@/components/MkMechOrbitLogo.vue';
import MkMechOrbitGame from '@/components/MkMechOrbitGame.vue';
import MkMechOrbitPuzzle from '@/components/MkMechOrbitPuzzle.vue';
import { puzzleIndexOf } from '@/utility/orbit-puzzles.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	puzzle?: string;
}>();

const puzzleIndex = computed(() => puzzleIndexOf(props.puzzle));

definePage(() => ({
	title: puzzleIndex.value >= 0 ? i18n.ts._mech._orbitPuzzle.title : i18n.ts._mech._orbitGame.title,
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
