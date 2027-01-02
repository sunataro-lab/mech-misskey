<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- クイズを作る画面（Mech-Misskey で追加）。できた本文とアンケートを投稿欄に渡すだけで、ここでは投稿しない -->
<template>
<MkModalWindow
	ref="dialog"
	:width="500"
	:height="720"
	@close="cancel"
	@esc="cancel"
	@closed="emit('closed')"
>
	<template #header>{{ i18n.ts._mech._quiz.title }}</template>
	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<div class="_gaps">
			<div>
				<MkTextarea v-model="question" autofocus>
					<template #label>{{ i18n.ts._mech._quiz.question }}</template>
				</MkTextarea>
				<div :class="$style.room">
					<span :class="{ [$style.over]: room.chars < 0 }">{{ i18n.tsx._mech._quiz.charsLeft({ n: room.chars }) }}</span>
					<span :class="{ [$style.over]: room.lines < 0 }">{{ i18n.tsx._mech._quiz.linesLeft({ n: room.lines }) }}</span>
				</div>
			</div>

			<div role="radiogroup" :aria-label="i18n.ts._mech._quiz.correct">
				<div :class="$style.label">{{ i18n.ts._mech._quiz.choices }}</div>
				<ul ref="list" role="presentation" :class="$style.choices">
					<li v-for="(choice, i) in choices" :key="choice.id" :class="$style.choice" role="group" :aria-label="i18n.tsx._poll.choiceN({ n: i + 1 })">
						<label :class="$style.radio">
							<input v-model="correctId" type="radio" :name="radioName" :value="choice.id" :aria-label="i18n.tsx._mech._quiz.markCorrect({ n: i + 1 })">
						</label>
						<MkInput v-model="choice.text" :class="$style.choiceInput" :placeholder="i18n.tsx._poll.choiceN({ n: i + 1 })"/>
						<button class="_button" :class="$style.remove" type="button" :disabled="choices.length <= QUIZ_MIN_CHOICES" :aria-label="i18n.tsx._mech._quiz.removeChoice({ n: i + 1 })" @click="remove(i)"><i class="ti ti-x"></i></button>
					</li>
				</ul>
				<MkButton rounded :disabled="choices.length >= QUIZ_MAX_CHOICES" @click="add"><i class="ti ti-plus"></i> {{ choices.length < QUIZ_MAX_CHOICES ? i18n.ts.add : i18n.ts._poll.noMore }}</MkButton>
			</div>

			<div>
				<MkTextarea v-model="explanation">
					<template #label>{{ i18n.ts._mech._quiz.explanation }}</template>
				</MkTextarea>
				<div :class="$style.room">
					<span :class="{ [$style.over]: explanationLeft < 0 }">{{ i18n.tsx._mech._quiz.charsLeft({ n: explanationLeft }) }}</span>
				</div>
			</div>

			<div class="_gaps_s">
				<MkSelect v-model="expiration" :items="expirationDef">
					<template #label>{{ i18n.ts._poll.expiration }}</template>
				</MkSelect>
				<div v-if="expiration === 'at'" :class="$style.deadline">
					<MkInput v-model="atDate" type="date"><template #label>{{ i18n.ts._poll.deadlineDate }}</template></MkInput>
					<MkInput v-model="atTime" type="time"><template #label>{{ i18n.ts._poll.deadlineTime }}</template></MkInput>
				</div>
				<div v-else-if="expiration === 'after'" :class="$style.deadline">
					<MkInput v-model="after" type="number" :min="1"><template #label>{{ i18n.ts._poll.duration }}</template></MkInput>
					<MkSelect v-model="unit" :items="unitDef"/>
				</div>
			</div>

			<MkInfo>{{ i18n.ts._mech._quiz.notice }}</MkInfo>
		</div>
	</div>
	<template #footer>
		<div :class="$style.footer">
			<div role="status" :class="$style.problem">{{ problem == null ? '' : problemText(problem) }}</div>
			<MkButton primary rounded :disabled="problem != null" @click="done"><i class="ti ti-check"></i> {{ i18n.ts._mech._quiz.insert }}</MkButton>
		</div>
	</template>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import { useLowresTime } from '@@/js/use-lowres-time.js';
import type { PollEditorModelValue } from '@/components/MkPollEditor.vue';
import type { QuizDraft, QuizProblem, RestoredQuiz } from '@/utility/mech-quiz-make.js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkInput from '@/components/MkInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import { QUIZ_MAX_CHOICES } from '@/utility/mech-quiz.js';
import { QUIZ_MAX_CHOICE_LENGTH, QUIZ_MIN_CHOICES, buildQuiz, explanationRoom, quizProblem, quizRoom, splitQuizText } from '@/utility/mech-quiz-make.js';
import { useMkSelect } from '@/composables/use-mkselect.js';
import { formatDateTimeString } from '@/utility/format-time-string.js';
import { addTime } from '@/utility/time.js';
import { genId } from '@/utility/id.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** 投稿欄の書きかけの本文。問題の欄に入れておく */
	initialText: string;
	/** 投稿欄にあるクイズを開き直すときの、選択肢・正解・期限 */
	restored?: RestoredQuiz;
}>();

const emit = defineEmits<{
	(ev: 'done', quiz: { text: string; poll: PollEditorModelValue }): void;
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');
const list = useTemplateRef('list');
const radioName = genId();
const now = useLowresTime();

const initial = splitQuizText(props.initialText);
const question = ref(initial.question);
const explanation = ref(initial.explanation);

let lastId = 0;
const newChoice = (text = '') => ({ id: ++lastId, text });
const choices = ref((props.restored?.choices ?? []).map(x => newChoice(x)));
const correctId = ref<number | null>(props.restored?.correct == null ? null : choices.value[props.restored.correct]?.id ?? null);
while (choices.value.length < QUIZ_MIN_CHOICES) choices.value.push(newChoice());

// 期限の欄の形は、アンケートの編集（MkPollEditor）に合わせる
const { model: expiration, def: expirationDef } = useMkSelect({
	items: [
		{ label: i18n.ts._poll.infinite, value: 'infinite' },
		{ label: i18n.ts._poll.at, value: 'at' },
		{ label: i18n.ts._poll.after, value: 'after' },
	],
	initialValue: 'infinite',
});
const atDate = ref(formatDateTimeString(addTime(new Date(), 1, 'day'), 'yyyy-MM-dd'));
const atTime = ref('00:00');
const after = ref(1);
const { model: unit, def: unitDef } = useMkSelect({
	items: [
		{ label: i18n.ts._time.second, value: 'second' },
		{ label: i18n.ts._time.minute, value: 'minute' },
		{ label: i18n.ts._time.hour, value: 'hour' },
		{ label: i18n.ts._time.day, value: 'day' },
	],
	initialValue: 'day',
});
const UNITS = { second: 1000, minute: 60 * 1000, hour: 60 * 60 * 1000, day: 24 * 60 * 60 * 1000 };

if (props.restored?.expiresAt) {
	const expiresAt = new Date(props.restored.expiresAt);
	expiration.value = 'at';
	atDate.value = formatDateTimeString(expiresAt, 'yyyy-MM-dd');
	atTime.value = formatDateTimeString(expiresAt, 'HH:mm');
} else if (typeof props.restored?.expiredAfter === 'number') {
	const duration = props.restored.expiredAfter;
	expiration.value = 'after';
	// 割り切れる、いちばん大きい単位で出す
	unit.value = (['day', 'hour', 'minute'] as const).find(x => duration % UNITS[x] === 0) ?? 'second';
	after.value = duration / UNITS[unit.value];
}

const draft = computed<QuizDraft>(() => {
	const correct = choices.value.findIndex(x => x.id === correctId.value);
	return {
		question: question.value,
		choices: choices.value.map(x => x.text),
		correct: correct < 0 ? null : correct,
		explanation: explanation.value,
		expiresAt: expiration.value === 'at' ? new Date(`${atDate.value} ${atTime.value}`).getTime() : null,
		expiredAfter: expiration.value === 'after' ? parseInt(String(after.value)) * UNITS[unit.value] : null,
	};
});

const room = computed(() => quizRoom(draft.value, i18n.ts._mech._quiz.linkLabel));
const explanationLeft = computed(() => explanationRoom(explanation.value));
const problem = computed(() => quizProblem(draft.value, i18n.ts._mech._quiz.linkLabel, now.value));

function problemText(code: QuizProblem): string {
	switch (code) {
		case 'noQuestion': return i18n.ts._mech._quiz.noQuestion;
		case 'tooLong': return i18n.ts._mech._quiz.tooLong;
		case 'tooManyLines': return i18n.ts._mech._quiz.tooManyLines;
		case 'collapsed': return i18n.ts._mech._quiz.collapsed;
		case 'choiceCount': return choices.value.length > QUIZ_MAX_CHOICES ? i18n.tsx._mech._quiz.tooManyChoices({ n: QUIZ_MAX_CHOICES }) : i18n.ts._poll.noOnlyOneChoice;
		case 'emptyChoice': return i18n.ts._mech._quiz.emptyChoice;
		case 'longChoice': return i18n.tsx._mech._quiz.longChoice({ n: QUIZ_MAX_CHOICE_LENGTH });
		case 'sameChoice': return i18n.ts._mech._quiz.sameChoice;
		case 'noCorrect': return i18n.ts._mech._quiz.noCorrect;
		case 'longExplanation': return i18n.ts._mech._quiz.longExplanation;
		case 'badDeadline': return i18n.ts._mech._quiz.badDeadline;
	}
}

function focusChoice(i: number): void {
	nextTick(() => list.value?.children[i].querySelector<HTMLInputElement>('input:not([type="radio"])')?.focus());
}

function add(): void {
	if (choices.value.length >= QUIZ_MAX_CHOICES) return;
	choices.value.push(newChoice());
	focusChoice(choices.value.length - 1);
}

function remove(i: number): void {
	if (choices.value.length <= QUIZ_MIN_CHOICES) return;
	const [removed] = choices.value.splice(i, 1);
	if (removed.id === correctId.value) correctId.value = null;
	focusChoice(Math.min(i, choices.value.length - 1));
}

/** 書いたものの控え。空の選択肢を足しただけなら変わらない */
const written = () => JSON.stringify({ ...draft.value, choices: draft.value.choices.filter(x => x !== '') });
const writtenAtOpen = written();

let finished = false;
let asking = false;

function done(): void {
	if (finished || problem.value != null) return;
	finished = true;
	emit('done', buildQuiz(draft.value, i18n.ts._mech._quiz.linkLabel));
	dialog.value?.close();
}

async function cancel(): Promise<void> {
	if (finished || asking) return;
	if (written() !== writtenAtOpen) {
		asking = true;
		const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts.leaveConfirm });
		asking = false;
		if (canceled) return;
	}
	dialog.value?.close();
}
</script>

<style lang="scss" module>
.label {
	font-size: 0.85em;
	padding: 0 0 8px 0;
}

.room {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: 0 12px;
	font-size: 0.85em;
	font-variant-numeric: tabular-nums;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}

.over {
	color: var(--MI_THEME-error);
	font-weight: bold;
}

.choices {
	margin: 0 0 8px 0;
	padding: 0;
	list-style: none;
}

.choice {
	display: flex;
	align-items: center;
	margin-bottom: 4px;
}

.radio {
	flex-shrink: 0;
	display: grid;
	place-items: center;
	width: 40px;
	height: 40px;
	cursor: pointer;

	> input {
		width: 20px;
		height: 20px;
		margin: 0;
		accent-color: var(--MI_THEME-accent);
		cursor: pointer;

		&:focus-visible {
			outline: solid 2px var(--MI_THEME-focus);
			outline-offset: 2px;
		}
	}
}

.choiceInput {
	flex: 1;
	min-width: 0;
}

.remove {
	flex-shrink: 0;
	width: 40px;
	height: 40px;
	border-radius: 6px;

	&:disabled {
		opacity: 0.4;
	}

	&:focus-visible {
		outline: solid 2px var(--MI_THEME-focus);
	}
}

.deadline {
	display: flex;
	flex-wrap: wrap;
	align-items: end;
	gap: 8px;

	> * {
		flex: 1 1 120px;
		min-width: 0;
	}
}

.footer {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: flex-end;
	gap: 8px 12px;
}

.problem {
	flex: 1 1 160px;
	font-size: 0.9em;
}
</style>
