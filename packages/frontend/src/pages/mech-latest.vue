<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ひとり 1 件のタイムライン（Mech-Misskey で追加）。ホームの最近のノートから、人ごとに 1 件を並べる。自動では更新しない -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<div :class="$style.head">
				<div :class="$style.summary">
					<div role="status">{{ statusText }}</div>
					<div :class="$style.description">{{ i18n.ts._mech._latest.description }}</div>
				</div>
				<MkButton rounded :class="$style.button" :disabled="running" @click="load(EMPTY_LATEST)"><i class="ti ti-refresh"></i> {{ i18n.ts.reload }}</MkButton>
			</div>

			<MkLoading v-if="running && items.length === 0"/>
			<MkResult v-else-if="items.length === 0 && read.ended" type="empty" :text="i18n.ts.noNotes"/>
			<div v-else-if="items.length > 0" :key="String(withSensitive)" :class="$style.notes">
				<MkNote v-for="note in items.slice(0, shown)" :key="note.id" :class="$style.note" :note="note" :withHardMute="true"/>
			</div>

			<button v-if="items.length > shown" v-appear="prefer.s.enableInfiniteScroll ? showMore : null" class="_button" :class="$style.more" type="button" @click="showMore">{{ i18n.ts.loadMore }}</button>
			<div v-else :class="$style.foot">
				<div v-if="failed" role="alert" :class="$style.failed">{{ i18n.ts._mech._latest.failed }}</div>
				<MkButton v-if="canReadMore(read) && !(running && items.length === 0)" primary rounded :class="$style.button" :wait="running" @click="load(read)">{{ failed ? i18n.ts.retry : i18n.ts._mech._latest.readMore }}</MkButton>
				<div v-else-if="!running && !read.ended" :class="$style.description">{{ i18n.tsx._mech._latest.limit({ n: number(LATEST_MAX_NOTES) }) }}</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onActivated, onDeactivated, onUnmounted, provide, ref, shallowRef } from 'vue';
import type { LatestRead } from '@/utility/mech-latest.js';
import { EMPTY_LATEST, LATEST_MAX_NOTES, LATEST_SHOW, canReadMore, readLatest, selectLatest } from '@/utility/mech-latest.js';
import MkButton from '@/components/MkButton.vue';
import MkNote from '@/components/MkNote.vue';
import number from '@/filters/number.js';
import { checkNoteWordMute } from '@/utility/check-word-mute.js';
import { mutedWordsWithTimed } from '@/utility/mech-timed-mute.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { useGlobalEvent } from '@/events.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { definePage } from '@/page.js';
import { ensureSignin } from '@/i.js';
import { i18n } from '@/i18n.js';

const $i = ensureSignin();

// ノートの見え方をタイムラインと同じにする。センシティブなファイルの扱いは、タイムラインの設定に合わせる
const withSensitive = computed(() => store.r.tl.value.filter.withSensitive);
provide('inTimeline', true);
provide('tl_withSensitive', withSensitive);

const read = shallowRef<LatestRead>(EMPTY_LATEST);
const running = ref(false);
const failed = ref(false);
/** 読んでいる途中の件数 */
const progress = ref(0);
const shown = ref(LATEST_SHOW);

/** この画面を開いている間に消されたノート。読んでいる途中の分にも当てるため、別に持つ */
const deleted = ref(new Set<string>());
useGlobalEvent('noteDeleted', noteId => {
	deleted.value.add(noteId);
});

const items = computed(() => {
	const soft = mutedWordsWithTimed($i.mutedWords, 'soft');
	const hard = mutedWordsWithTimed($i.hardMutedWords, 'hard');
	return selectLatest(read.value, note => deleted.value.has(note.id) || checkNoteWordMute(note, $i, soft) !== false || checkNoteWordMute(note, $i, hard) !== false);
});

const statusText = computed(() => {
	if (running.value) return i18n.tsx._mech._latest.progress({ n: number(progress.value) });
	return read.value.pages > 0 ? i18n.tsx._mech._latest.summary({ n: number(read.value.notes.length), m: number(items.value.length) }) : '';
});

let abort: AbortController | null = null;
/** ページを離れて止めた読み込み。戻ったら続きから読む */
let interrupted: LatestRead | null = null;

/** base の続きから読む。EMPTY_LATEST を渡すと最初から読み直す */
async function load(base: LatestRead): Promise<void> {
	if (running.value) return;
	const controller = new AbortController();
	abort = controller;
	running.value = true;
	failed.value = false;
	interrupted = null;
	progress.value = base.notes.length;
	const result = await readLatest(base, {
		signal: controller.signal,
		fetchPage: params => misskeyApi('notes/timeline', { withRenotes: false, ...params }, undefined, controller.signal),
		onProgress: count => progress.value = count,
	});
	running.value = false;
	failed.value = result.status === 'failed';
	if (result.status === 'aborted') {
		interrupted = result.read;
		// 読み終わる前に戻ってきていた
		if (active) load(result.read);
		return;
	}
	// 読み直しで 1 件も読めなかったら、前の一覧を残す
	if (result.status === 'failed' && result.read.pages === 0) return;
	if (base.pages === 0) shown.value = LATEST_SHOW;
	read.value = result.read;
}

function showMore(): void {
	shown.value += LATEST_SHOW;
}

let active = true;

onActivated(() => {
	active = true;
	if (interrupted != null) load(interrupted);
});

function leave(): void {
	active = false;
	abort?.abort();
}

onDeactivated(leave);
onUnmounted(leave);

load(EMPTY_LATEST);

definePage(() => ({
	title: i18n.ts._mech._latest.title,
	icon: 'ti ti-user-star',
}));
</script>

<style module lang="scss">
.head {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px 16px;
}

.summary {
	flex: 1 1 200px;
	min-width: 0;
}

.description {
	font-size: 0.9em;
	opacity: 0.8;
}

.button {
	min-height: 40px;
}

.notes {
	container-type: inline-size;
	overflow: clip;
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-panel);
}

.note:not(:empty) {
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.more {
	display: block;
	box-sizing: border-box;
	width: 100%;
	padding: 16px;
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-panel);
}

.foot {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	text-align: center;
}

.failed {
	color: var(--MI_THEME-error);
}
</style>
