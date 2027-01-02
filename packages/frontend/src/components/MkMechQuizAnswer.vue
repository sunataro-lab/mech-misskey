<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- クイズの正解と解説（Mech-Misskey で追加）。アンケートの下に出し、選んだあとか締め切りのあとに開く -->
<template>
<div :class="$style.root">
	<MkButton v-if="!open" rounded type="button" @keydown.enter.stop @click="reveal"><i class="ti ti-bulb"></i> {{ i18n.ts._mech._quiz.showAnswer }}</MkButton>
	<div v-else ref="panel" :class="$style.panel" role="group" tabindex="-1" :aria-label="i18n.ts._mech._quiz.answer">
		<div v-if="voted != null" :class="[$style.verdict, voted === quiz.correct ? $style.right : $style.wrong]">
			<i :class="voted === quiz.correct ? 'ti ti-circle-check' : 'ti ti-circle-x'" aria-hidden="true"></i> {{ verdict }}
		</div>
		<div :class="$style.correct">
			<span>{{ i18n.tsx._mech._quiz.correctChoice({ n: quiz.correct + 1 }) }}</span>
			<b><Mfm :text="choices[quiz.correct].text" :plain="true" :author="note.user" :emojiUrls="note.emojis"/></b>
		</div>
		<MkMechQuizExplanation v-if="quiz.explanation !== ''" :text="quiz.explanation" :userId="note.userId"/>
	</div>
	<div :class="$style.live" role="status">{{ announcement }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import { useLowresTime } from '@@/js/use-lowres-time.js';
import type { QuizAnswer } from '@/utility/mech-quiz.js';
import MkButton from '@/components/MkButton.vue';
import MkMechQuizExplanation from '@/components/MkMechQuizExplanation.vue';
import { noteEvents } from '@/composables/use-note-capture.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	note: Misskey.entities.Note;
	choices: NonNullable<Misskey.entities.Note['poll']>['choices'];
	quiz: QuizAnswer;
}>();

const panel = useTemplateRef('panel');
const now = useLowresTime();

// 複数選べるアンケートでは正解・不正解を決められないので、「答えを見る」だけにする
const multiple = computed(() => props.note.poll?.multiple === true);

/** この画面で選んだ選択肢。引用や返信の中のアンケートは、選んでも choices が変わらないので、知らせを自分で受ける */
const votedHere = ref<number | null>(null);
const voted = computed(() => {
	if (multiple.value) return null;
	const i = props.choices.findIndex(x => x.isVoted);
	return i >= 0 ? i : votedHere.value;
});

// アンケートの部品（MkPoll）の締め切りと同じ秒で開く
const closed = computed(() => {
	const expiresAt = props.note.poll?.expiresAt;
	return expiresAt != null && Math.floor((new Date(expiresAt).getTime() - now.value) / 1000) <= 0;
});

const revealed = ref(false);
const open = computed(() => revealed.value || voted.value != null || (!multiple.value && closed.value));
const verdict = computed(() => voted.value === props.quiz.correct ? i18n.ts._mech._quiz.right : i18n.ts._mech._quiz.wrong);

// 読み上げは、見ている間に開いたときの 1 回だけ。はじめから開いているノートでは知らせない
const announcement = ref('');
watch(open, () => {
	announcement.value = voted.value == null ? i18n.ts._mech._quiz.opened : `${verdict.value} ${i18n.ts._mech._quiz.opened}`;
}, { once: true });

function onVoted(ctx: { userId: string; choice: number }): void {
	if ($i != null && ctx.userId === $i.id) votedHere.value = ctx.choice;
}

const event = `pollVoted:${props.note.id}` as const;
noteEvents.on(event, onVoted);
onUnmounted(() => noteEvents.off(event, onVoted));

function reveal(): void {
	revealed.value = true;
	// 押したボタンが消えるので、開いた所へフォーカスを移す
	nextTick(() => panel.value?.focus({ preventScroll: true }));
}
</script>

<style lang="scss" module>
.root {
	position: relative;
	margin-top: 8px;
	font-size: 0.95em;
}

.panel {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding: 10px 12px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
	overflow-wrap: anywhere;

	&:focus-visible {
		outline: solid 2px var(--MI_THEME-focus);
	}
}

.verdict {
	font-weight: bold;
}

.right {
	color: var(--MI_THEME-success);
}

.wrong {
	color: var(--MI_THEME-error);
}

.correct {
	display: flex;
	flex-wrap: wrap;
	gap: 0 8px;
}

.live {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}
</style>
