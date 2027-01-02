<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- クイズの答えのページ（Mech-Misskey で追加）。中身はアドレスの # のうしろだけにあり、だれでも好きな文で作れるので、注意をいつも出す -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<MkInfo warn>{{ i18n.ts._mech._quiz.pageWarning }}</MkInfo>
			<div v-if="result.quiz != null" :key="data" class="_panel" :class="$style.panel">
				<div :class="$style.correct">{{ i18n.tsx._mech._quiz.correctChoice({ n: result.quiz.correct + 1 }) }}</div>
				<MkMechQuizExplanation v-if="result.quiz.explanation !== ''" :text="result.quiz.explanation"/>
				<div :class="$style.hint">{{ i18n.ts._mech._quiz.pageHint }}</div>
			</div>
			<div v-else class="_panel" :class="$style.panel" role="alert">{{ errorText }}</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkInfo from '@/components/MkInfo.vue';
import MkMechQuizExplanation from '@/components/MkMechQuizExplanation.vue';
import { decodeQuiz } from '@/utility/mech-quiz.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

// ウィンドウやデッキの中で開いたときはブラウザのアドレスと違うので、ルーターから受け取る。# のうしろだけが変わったときも、ルーターが渡し直す
const props = defineProps<{
	/** アドレスの # のうしろ */
	data?: string;
}>();

const result = computed(() => decodeQuiz(props.data));

const errorText = computed(() => {
	switch (result.value.error) {
		case 'empty': return i18n.ts._mech._quiz.errorEmpty;
		case 'tooLong': return i18n.ts._mech._quiz.errorTooLong;
		case 'version': return i18n.ts._mech._quiz.errorVersion;
		default: return i18n.ts._mech._quiz.errorBroken;
	}
});

definePage(() => ({
	title: i18n.ts._mech._quiz.answer,
	icon: 'ti ti-bulb',
}));
</script>

<style lang="scss" module>
.panel {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 20px;
}

.correct {
	font-size: 1.1em;
	font-weight: bold;
}

.hint {
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}
</style>
