<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 続けて投稿の画面（Mech-Misskey で追加）。分けた結果を確かめて出し、途中で止まったら残りを続きから出す -->
<template>
<MkModalWindow
	ref="dialog"
	:width="560"
	:height="720"
	:withCloseButton="!working"
	@close="close"
	@esc="close"
	@closed="emit('closed')"
>
	<template #header>{{ i18n.ts._mech._thread.title }}</template>
	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<div class="_gaps">
			<template v-if="phase === 'edit' && draft != null">
				<MkRadios v-model="size" :options="THREAD_SIZES.map(n => ({ value: n, label: i18n.tsx._mech._thread.chars({ n }) }))">
					<template #label>{{ i18n.ts._mech._thread.size }}</template>
					<template #caption>{{ i18n.ts._mech._thread.splitHint }}</template>
				</MkRadios>
				<MkSwitch v-model="numbered">{{ i18n.ts._mech._thread.numbered }}</MkSwitch>
				<MkRadios
					v-if="draft.visibility === 'public' && !draft.inChannel"
					v-model="following"
					:options="[
						{ value: 'home', label: i18n.ts._visibility.home },
						{ value: 'same', label: i18n.ts._mech._thread.followingSame },
					]"
				>
					<template #label>{{ i18n.ts._mech._thread.following }}</template>
					<template #caption>{{ i18n.ts._mech._thread.followingCaption }}</template>
				</MkRadios>
				<MkInfo v-if="draft.hasAttachments">{{ i18n.ts._mech._thread.firstOnly }}</MkInfo>
			</template>

			<div ref="statusEl" role="status" tabindex="-1" :class="$style.status">
				<MkInfo v-if="message != null" :warn="message.warn">{{ message.text }}</MkInfo>
			</div>

			<div v-if="phase === 'unknown'" class="_gaps_s">
				<div v-for="note in recent" :key="note.id" class="_panel" :class="$style.recent">
					<div :class="$style.recentBody">
						<MkTime :time="note.createdAt" :class="$style.sub" mode="detail"/>
						<div :class="$style.excerpt">{{ note.cw ?? note.text ?? '…' }}</div>
					</div>
					<MkButton rounded @click="run({ type: 'adopt', note })">{{ i18n.tsx._mech._thread.isThis({ n: posted + 1 }) }}</MkButton>
				</div>
			</div>

			<ol v-if="phase !== 'unknown'" :class="$style.parts">
				<li v-for="(part, i) in parts" :key="part.key" :class="$style.part">
					<div :class="$style.partHeader">
						<b v-if="numbers[i] != null">{{ numbers[i] }}/{{ total }}</b>
						<span v-else :class="$style.sub">{{ i18n.ts._mech._thread.skipped }}</span>
						<template v-if="i < noteIds.length">
							<a class="_link" :href="`/notes/${noteIds[i]}`" target="_blank" rel="noopener"><i class="ti ti-check"></i> {{ i18n.ts._mech._thread.posted }}</a>
						</template>
						<template v-else-if="numbers[i] != null">
							<span v-if="isFolded(finalTexts[i], hasCw)" :class="$style.sub">{{ i18n.ts._mech._thread.folded }}</span>
							<span :class="[$style.sub, $style.count, { [$style.over]: finalTexts[i].length > maxLength }]">{{ i18n.tsx._mech._thread.chars({ n: finalTexts[i].length }) }}</span>
						</template>
					</div>
					<div v-if="i < noteIds.length" :class="$style.excerpt">{{ part.text }}</div>
					<textarea
						v-else
						v-model="part.text"
						:class="$style.textarea"
						rows="4"
						:readonly="!editable"
						:aria-label="numbers[i] != null ? `${numbers[i]}/${total}` : i18n.ts._mech._thread.skipped"
						@input="onInput"
					></textarea>
				</li>
			</ol>
		</div>
	</div>
	<template #footer>
		<div :class="$style.footer">
			<template v-if="phase === 'edit'">
				<MkButton ref="mainButton" primary rounded :disabled="problem != null" @click="begin"><i class="ti ti-send"></i> {{ i18n.tsx._mech._thread.submit({ n: sendable.length }) }}</MkButton>
			</template>
			<template v-else-if="phase === 'sending'">
				<MkButton ref="mainButton" rounded :disabled="stopping" @click="stop"><i class="ti ti-player-stop"></i> {{ i18n.ts._mech._figureAttach.stop }}</MkButton>
			</template>
			<template v-else-if="phase === 'unknown'">
				<MkButton rounded @click="run({ type: 'resend' })">{{ i18n.ts._mech._thread.notPosted }}</MkButton>
				<MkButton ref="mainButton" primary rounded @click="proceed"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._thread.lookAgain }}</MkButton>
			</template>
			<template v-else-if="phase === 'stopped'">
				<MkButton v-if="posted > 0" danger rounded @click="deleteAll"><i class="ti ti-trash"></i> {{ i18n.tsx._mech._thread.deleteAll({ n: posted }) }}</MkButton>
				<MkButton v-if="draft == null" rounded @click="discard">{{ i18n.ts._mech._thread.discardRest }}</MkButton>
				<MkButton ref="mainButton" primary rounded :disabled="problem != null" @click="proceed"><i class="ti ti-send"></i> {{ i18n.ts._mech._thread.resume }}</MkButton>
			</template>
			<template v-else-if="phase === 'finished'">
				<MkButton v-if="posted > 0" danger rounded @click="deleteAll"><i class="ti ti-trash"></i> {{ i18n.tsx._mech._thread.deleteAll({ n: posted }) }}</MkButton>
				<MkButton ref="mainButton" primary rounded @click="close">{{ i18n.ts.close }}</MkButton>
			</template>
			<template v-else-if="phase === 'moved'">
				<MkButton ref="mainButton" primary rounded @click="close">{{ i18n.ts.close }}</MkButton>
			</template>
		</div>
		<div v-if="phase === 'sending'" :class="$style.track"><div :class="$style.bar" :style="{ width: `${posted / Math.max(1, sendable.length) * 100}%` }"></div></div>
	</template>
</MkModalWindow>
</template>

<script lang="ts">
import type * as Misskey from 'misskey-js';
import type { NotePostData } from '@/utility/mech-post-data.js';

/** 投稿欄から渡す、これから出す投稿 */
export type ThreadDraft = {
	text: string;
	visibility: NotePostData['visibility'];
	inChannel: boolean;
	hasCw: boolean;
	hasAttachments: boolean;
	tags: string | null;
};

/**
 * 投稿欄の post() の、notes/create の代わりに呼ばれるもの。出したノートは、ここで 1 つごとに知らせる。
 * 出したものが残っていれば null を返し、1 つも無ければ null で断る。deleteDraft は、投稿欄の下書きを消す
 */
export type ThreadSend = (base: NotePostData, token: string | undefined, deleteDraft: () => void) => Promise<null>;
</script>

<script lang="ts" setup>
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { FollowingVisibility, Thread, ThreadDecision, ThreadOutcome, ThreadRunOptions } from '@/utility/mech-thread-post.js';
import type { ThreadSize } from '@/utility/mech-thread-split.js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { clearThread, createThread, deleteThreadNotes, discardThread, isRefusal, loadThread, rewindThread, runThread, saveEditedThread } from '@/utility/mech-thread-post.js';
import { THREAD_MAX_NOTES, THREAD_SIZES, isFolded, joinThread, splitThread, threadNoteText } from '@/utility/mech-thread-split.js';
import { claimAchievement } from '@/utility/achievements.js';
import { globalEvents } from '@/events.js';
import { incNotesCount, notesCount } from '@/i.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** 投稿するアカウント */
	accountId: string;
	/** 1 件の長さの上限 */
	maxLength: number;
	/** 新しく出すとき */
	draft: ThreadDraft | null;
	/** 本家の投稿の前の確認とアップロードを通し、送る所で send を呼ぶ。途中でやめたら send を呼ばずに終わる */
	submit: ((send: ThreadSend) => Promise<void>) | null;
	/** 続きから出すとき */
	rest: Thread | null;
	/** 続きから出すときの、アカウントのトークン */
	token?: string;
}>();

const emit = defineEmits<{
	/** ここで直した本文。投稿欄に戻す */
	(ev: 'edited', text: string): void;
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');
const mainButton = useTemplateRef('mainButton');
const statusEl = useTemplateRef('statusEl');

/** moved: 別のタブで進んだので、ここからは何もできない */

type Phase = 'edit' | 'preparing' | 'sending' | 'unknown' | 'stopped' | 'deleting' | 'finished' | 'moved';
const phase = ref<Phase>(props.rest == null ? 'edit' : 'stopped');
const working = computed(() => phase.value === 'preparing' || phase.value === 'sending' || phase.value === 'deleting');
const editable = computed(() => phase.value === 'edit' || phase.value === 'stopped');

//#region 分けた結果

const size = ref<ThreadSize>(500);
const numbered = ref(props.rest?.numbered ?? true);
const following = ref<FollowingVisibility>(props.rest?.following ?? 'home');
const hasCw = props.rest != null ? props.rest.base.cw != null : props.draft?.hasCw ?? false;
const tags = props.rest != null ? props.rest.tags : props.draft?.tags ?? null;

type Part = { key: number; text: string };
let lastKey = 0;
const toParts = (texts: readonly string[]): Part[] => texts.map(text => ({ key: ++lastKey, text }));

const parts = ref<Part[]>(toParts(props.rest?.parts ?? []));
const tooMany = ref(false);
const edited = ref(false);
/** ここで直した文を、まだ投稿欄に戻していない */
let unreturned = false;

function split() {
	if (props.draft == null) return;
	const texts = splitThread(props.draft.text, { size: size.value, numbered: numbered.value, tags, hasCw });
	tooMany.value = texts == null;
	parts.value = toParts(texts ?? []);
	edited.value = false;
	unreturned = false;
}

function onInput() {
	edited.value = true;
	unreturned = true;
}

split();

let reverting = false;
watch([size, numbered], async (_, [oldSize, oldNumbered]) => {
	if (reverting) return;
	if (edited.value) {
		const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mech._thread.resplitConfirm });
		if (canceled) {
			reverting = true;
			size.value = oldSize;
			numbered.value = oldNumbered;
			await nextTick();
			reverting = false;
			return;
		}
	}
	split();
});

/** 空にしたものは出さない */
const sendable = computed(() => parts.value.filter((part, i) => i < noteIds.value.length || part.text.trim() !== ''));
/** 番号の分母。1 つでも出したあとは変えない */
const total = computed(() => posted.value > 0 && thread.value != null ? thread.value.total : sendable.value.length);
/** 何件目になるか。出さないものは null */
const numbers = computed(() => {
	let n = 0;
	return parts.value.map((part, i) => i < noteIds.value.length || part.text.trim() !== '' ? ++n : null);
});
const finalTexts = computed(() => parts.value.map((part, i) => {
	const n = numbers.value[i];
	return n == null ? '' : threadNoteText(part.text, n - 1, total.value, { numbered: numbered.value, tags });
}));

const problem = computed((): string | null => {
	if (tooMany.value) return i18n.tsx._mech._thread.tooMany({ max: THREAD_MAX_NOTES });
	if (finalTexts.value.some((text, i) => i >= noteIds.value.length && text.length > props.maxLength)) return i18n.tsx._mech._thread.tooLong({ max: props.maxLength });
	if (phase.value === 'edit' && sendable.value.length < 2) return i18n.ts._mech._thread.single;
	if (phase.value === 'stopped' && sendable.value.length <= noteIds.value.length) return i18n.ts._mech._thread.nothingLeft;
	return null;
});

//#endregion

//#region 送る

const thread = shallowRef<Thread | null>(props.rest);
const noteIds = ref<string[]>([...props.rest?.noteIds ?? []]);
const posted = computed(() => noteIds.value.length);
/** 出ているか分からない 1 つかもしれないノート。読めなかったら null */
const recent = ref<Misskey.entities.Note[] | null>(null);
const reason = ref<string | null>(null);
const looking = ref(false);
const stopping = ref(false);
const leftToDelete = ref(0);

let token = props.token;
const options: ThreadRunOptions = {
	token: undefined,
	stored: true,
	onPosted,
	onLooking: value => { looking.value = value; },
	shouldStop: () => stopping.value,
};

/** 投稿欄の post() に返す約束。続きから出すときは無い */
let settleForm: { resolve: (result: null) => void; reject: (reason: null) => void } | null = null;
let deleteFormDraft: (() => void) | null = null;

function onPosted(note: Misskey.entities.Note) {
	noteIds.value = [...noteIds.value, note.id];
	// 途中でタブが落ちても、出した文が下書きから戻って二重に出ないようにする。残りは端末に置いてある
	if (noteIds.value.length === 1 && options.stored) deleteFormDraft?.();
	globalEvents.emit('notePosted', note);
	incNotesCount();
	if (notesCount === 1) claimAchievement('notes1');
}

/** 投稿欄の後始末を、1 回だけ動かす。1 件でも出ていれば、投稿したものとして片付ける */
function settle() {
	if (posted.value > 0) settleForm?.resolve(null);
	else settleForm?.reject(null);
	settleForm = null;
	deleteFormDraft = null;
}

const describe = (err: unknown) => i18n.tsx._mech._thread.refused({ message: err instanceof Error ? err.message : String(err) });

function begin() {
	if (phase.value !== 'edit' || problem.value != null || props.submit == null) return;
	const sending = sendable.value;
	parts.value = sending;
	// 直したものは投稿欄にも戻して、投稿の前の確認と下書きに入れる
	returnEdited();
	phase.value = 'preparing';
	reason.value = null;
	let started = false;
	props.submit(async (base, accountToken, deleteDraft) => {
		token = accountToken;
		deleteFormDraft = deleteDraft;
		thread.value = createThread({
			accountId: props.accountId,
			parts: sending.map(part => part.text),
			base,
			tags,
			numbered: numbered.value,
			following: following.value,
		});
		started = true;
		edited.value = false;
		return await new Promise<null>((resolve, reject) => {
			settleForm = { resolve, reject };
			void run();
		});
	}).catch((err: unknown) => {
		console.error(err);
		if (!started) reason.value = describe(err);
	}).finally(() => {
		if (started) return;
		phase.value = 'edit';
		if (reason.value != null) focusStatus();
	});
}

async function run(decision: ThreadDecision | null = null) {
	const current = thread.value;
	if (current == null) return;
	phase.value = 'sending';
	stopping.value = false;
	reason.value = null;
	focusMain();
	options.token = token;
	show(await runThread(current, options, decision));
}

function show(outcome: ThreadOutcome) {
	switch (outcome.type) {
		case 'done':
			phase.value = 'finished';
			settle();
			break;
		case 'unknown':
			phase.value = 'unknown';
			recent.value = outcome.notes;
			break;
		case 'moved':
			phase.value = 'moved';
			break;
		case 'busy':
			phase.value = 'stopped';
			reason.value = i18n.ts._mech._thread.busy;
			break;
		case 'refused':
			phase.value = 'stopped';
			reason.value = outcome.error != null ? describe(outcome.error.message) : i18n.tsx._mech._thread.pluginBlocked({ n: posted.value + 1 });
			break;
		case 'cannotLook':
			phase.value = 'stopped';
			reason.value = i18n.ts._mech._thread.cannotLook;
			break;
		case 'failed':
			phase.value = 'stopped';
			reason.value = describe(outcome.error);
			break;
		case 'stopped':
			phase.value = 'stopped';
			break;
	}
	focusStatus();
}

function stop() {
	stopping.value = true;
}

/** 直した残りを、送る前に入れ直す */
function applyEdits() {
	const current = thread.value;
	if (current == null || !edited.value || phase.value !== 'stopped' || sendable.value.length <= posted.value) return;
	parts.value = sendable.value;
	current.parts = parts.value.map(part => part.text);
	saveEditedThread(current);
	edited.value = false;
}

function proceed() {
	if (phase.value === 'stopped' && problem.value != null) return;
	applyEdits();
	void run();
}

//#endregion

//#region 消す・捨てる・閉じる

async function deleteAll() {
	const current = thread.value;
	if (current == null) return;
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.tsx._mech._thread.deleteConfirm({ n: posted.value }) });
	if (canceled) return;
	const finished = phase.value === 'finished';
	applyEdits();
	phase.value = 'deleting';
	leftToDelete.value = posted.value;
	reason.value = null;
	focusStatus();
	const onDeleted = (id: string, n: number) => {
		leftToDelete.value = n;
		noteIds.value = noteIds.value.slice(0, n);
		globalEvents.emit('noteDeleted', id);
	};
	options.token = token;
	const result = finished ? await deleteThreadNotes(noteIds.value, token, onDeleted) : await rewindThread(current, options, onDeleted);
	if ('type' in result) {
		show(result);
		return;
	}
	if (result.left.length > 0) {
		reason.value = i18n.tsx._mech._thread.deleteFailed({ n: result.left.length }) + (isRefusal(result.error) ? ` (${result.error.message})` : '');
	}
	phase.value = finished ? 'finished' : 'stopped';
	focusStatus();
}

async function discard() {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.tsx._mech._thread.discardConfirm({ n: (thread.value?.parts.length ?? 0) - posted.value }) });
	if (canceled) return;
	if (thread.value != null) discardThread(thread.value);
	thread.value = null;
	dialog.value?.close();
}

function returnEdited() {
	if (unreturned && props.draft != null) emit('edited', joinThread(parts.value.map(part => part.text).filter(text => text.trim() !== '')));
	unreturned = false;
}

function close() {
	if (working.value) return;
	const current = thread.value;
	if (phase.value === 'moved') {
		// 残りは別のタブのもの。ここで出した分があれば、投稿欄だけ片付ける
	} else if (phase.value === 'finished') {
		// 投稿欄はもう片付いている
	} else if (props.draft != null && posted.value === 0) {
		// 1 つも出していなければ、本文は投稿欄に残っている
		returnEdited();
		if (current != null && loadThread(current.accountId)?.id === current.id) clearThread(current.accountId);
	} else if (current != null && phase.value === 'stopped' && edited.value && sendable.value.length <= posted.value) {
		// 残りを全部空にした。出すものはもう無い
		discardThread(current);
	} else {
		applyEdits();
	}
	settle();
	dialog.value?.close();
}

//#endregion

const message = computed((): { text: string; warn: boolean } | null => {
	const lines: string[] = [];
	if (reason.value != null) lines.push(reason.value);
	switch (phase.value) {
		case 'edit':
			if (problem.value != null) lines.push(problem.value);
			break;
		case 'preparing':
			return { text: i18n.ts.processing, warn: false };
		case 'sending':
			return { text: looking.value ? i18n.ts._mech._thread.looking : i18n.tsx._mech._thread.progress({ n: posted.value + 1, total: total.value }), warn: false };
		case 'unknown':
			lines.push(recent.value == null ? i18n.ts._mech._thread.cannotLook
				: recent.value.length === 0 ? i18n.tsx._mech._thread.notFound({ n: posted.value + 1 })
					: i18n.tsx._mech._thread.unknown({ n: posted.value + 1 }));
			break;
		case 'stopped':
			if (problem.value != null) lines.push(problem.value);
			if (props.draft != null && posted.value === 0) {
				lines.push(i18n.ts._mech._thread.nothingPosted);
				break;
			}
			lines.push(i18n.tsx._mech._thread.stopped({ n: posted.value, left: sendable.value.length - posted.value }));
			if (!options.stored) lines.push(i18n.ts._mech._thread.notStored);
			break;
		case 'deleting':
			return { text: i18n.tsx._mech._thread.deleting({ n: leftToDelete.value }), warn: false };
		case 'finished':
			if (reason.value == null) return { text: posted.value > 0 ? i18n.tsx._mech._thread.done({ n: posted.value }) : i18n.ts._mech._thread.deleted, warn: false };
			break;
		case 'moved':
			lines.push(i18n.ts._mech._thread.moved);
			break;
	}
	return lines.length === 0 ? null : { text: lines.join(' '), warn: true };
});

// 押したボタンは入れ替わって消えるので、キーボードの位置を次に使う所へ移す
function focusMain() {
	nextTick(() => (mainButton.value?.$el as HTMLElement | undefined)?.focus({ preventScroll: true }));
}

function focusStatus() {
	nextTick(() => statusEl.value?.focus());
}

onMounted(() => {
	// 送っている途中で閉じたものは、出ているかを先に見る
	if (props.rest?.sending != null) void run();
});
</script>

<style lang="scss" module>
.status {
	outline: none;
	border-radius: var(--MI-radius);

	// 読み上げに使うので消さず、空の間は場所だけ取らない
	&:empty {
		position: absolute;
	}

	&:focus-visible {
		outline: solid 2px var(--MI_THEME-focus);
	}
}

.parts {
	display: flex;
	flex-direction: column;
	gap: 16px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.partHeader {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	gap: 4px 12px;
	margin-bottom: 6px;
	font-variant-numeric: tabular-nums;
}

.sub {
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}

.count {
	margin-left: auto;
}

.over {
	color: var(--MI_THEME-error);
	font-weight: bold;
}

.textarea {
	display: block;
	box-sizing: border-box;
	width: 100%;
	min-height: 100px;
	max-height: 50vh;
	padding: 12px;
	resize: vertical;
	// 対応しているブラウザでは、文の長さに合わせて伸びる
	field-sizing: content;
	font: inherit;
	color: var(--MI_THEME-fg);
	background: var(--MI_THEME-panel);
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	outline: none;

	&:focus-visible {
		border-color: var(--MI_THEME-accent);
	}

	&:read-only {
		opacity: 0.7;
	}
}

.excerpt {
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 3;
	overflow: hidden;
	overflow-wrap: anywhere;
	white-space: pre-wrap;
	font-size: 0.9em;
}

.recent {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px 12px;
	padding: 12px;
	border-radius: 8px;
}

.recentBody {
	flex: 1 1 180px;
	min-width: 0;
}

.footer {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: 8px;
}

.track {
	height: 4px;
	margin-top: 10px;
	border-radius: 999px;
	background: var(--MI_THEME-divider);
	overflow: clip;
}

.bar {
	height: 100%;
	background: var(--MI_THEME-accent);
}
</style>
