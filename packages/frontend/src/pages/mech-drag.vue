<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ギア比で加速を競うゲームと、ギア比のパズル（?puzzle=…。Mech-Misskey で追加。2026.12.0-mech.8）。?car=…&course=…&fd=…&ig=…&n=… は共有された設定。計算は画面だけで、サーバーには記録を送らない -->
<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div class="_gaps">
		<div :class="$style.hero">
			<MkMechDragLogo :label="puzzleIndex >= 0 ? i18n.ts._mech._drag._puzzle.title : i18n.ts._mech._drag._game.title"/>
			<div :class="$style.description">{{ puzzleIndex >= 0 ? i18n.ts._mech._drag._puzzle.description : i18n.ts._mech._drag._game.description }}</div>
		</div>
		<MkMechDragPuzzle v-if="puzzleIndex >= 0" :index="puzzleIndex"/>
		<MkMechDragGame v-else :car="car" :course="course" :fd="fd" :ig="ig" :n="n"/>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMechDragLogo from '@/components/MkMechDragLogo.vue';
import MkMechDragGame from '@/components/MkMechDragGame.vue';
import MkMechDragPuzzle from '@/components/MkMechDragPuzzle.vue';
import { dragPuzzleIndex } from '@/utility/drag-puzzles.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	puzzle?: string;
	car?: string;
	course?: string;
	fd?: string;
	ig?: string;
	n?: string;
}>();

const puzzleIndex = computed(() => dragPuzzleIndex(props.puzzle));

definePage(() => ({
	title: puzzleIndex.value >= 0 ? i18n.ts._mech._drag._puzzle.title : i18n.ts._mech._drag._game.title,
	icon: 'ti ti-manual-gearbox',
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
