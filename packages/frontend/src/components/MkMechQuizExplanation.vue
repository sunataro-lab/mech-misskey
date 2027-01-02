<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- クイズの解説（Mech-Misskey で追加）。リンクを作った人が書いた文なので、飾りやリンクにせず文字だけで出す -->
<template>
<div v-if="muted && !shown" :class="$style.muted">
	<span>{{ i18n.ts._mech._quiz.mutedExplanation }}</span>
	<button class="_textButton" :class="$style.show" type="button" @keydown.enter.stop @click="shown = true">{{ i18n.ts._mech._quiz.showExplanation }}</button>
</div>
<div v-else class="_selectable" :class="$style.text" dir="auto">{{ text }}</div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import { checkWordMute } from '@/utility/check-word-mute.js';
import { mutedWordsWithTimed } from '@/utility/mech-timed-mute.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	text: string;
	/** ノートの作者。自分の文は隠さない */
	userId?: string;
}>();

const shown = ref(false);
const muted = computed(() => $i != null && checkWordMute(
	{ userId: props.userId ?? '', text: props.text, cw: null },
	$i,
	mutedWordsWithTimed([...$i.mutedWords, ...$i.hardMutedWords], 'both'),
) !== false);
</script>

<style lang="scss" module>
.text {
	// 改行だらけの解説で、タイムラインを埋めさせない
	max-height: 15em;
	overflow-y: auto;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

.muted {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 12px;
}

.show {
	min-height: 40px;
}
</style>
