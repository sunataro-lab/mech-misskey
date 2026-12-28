<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 留守のあいだのまとめ（Mech-Misskey で追加）。タイムラインの上に置く。読んでいる所がずれないよう、いちばん上にいるときに出す -->
<template>
<div ref="root">
	<section v-if="placed" class="_panel" :class="$style.card" :aria-label="title">
		<header :class="$style.header">
			<div :class="$style.title"><i class="ti ti-calendar-time"></i> {{ title }}</div>
			<button class="_button" :class="$style.close" type="button" :aria-label="i18n.ts.close" @keydown.enter.stop @click="closeCatchup"><i class="ti ti-x"></i></button>
		</header>

		<div v-if="summary.mentions.length > 0">
			<div :class="$style.subtitle" role="heading" aria-level="2">{{ i18n.ts._mech._catchup.mentions }}</div>
			<ul :class="$style.list">
				<li v-for="m in summary.mentions" :key="m.note.id">
					<MkA :to="`/notes/${m.note.id}`" :class="$style.item">
						<MkAvatar :class="$style.avatar" :user="m.note.user"/>
						<span :class="$style.main">
							<span :class="$style.meta">
								<i :class="ICONS[m.type]"></i>
								<MkUserName :class="$style.name" :user="m.note.user" :nowrap="true"/>
								<MkTime :time="m.note.createdAt"/>
							</span>
							<span :class="$style.text"><Mfm :text="summaryOf(m.note)" :plain="true" :author="m.note.user" :emojiUrls="m.note.emojis"/></span>
						</span>
					</MkA>
				</li>
			</ul>
			<MkA to="/my/notifications" class="_link" :class="$style.more">{{ i18n.ts._mech._catchup.seeNotifications }}</MkA>
		</div>

		<div v-if="summary.notes.length > 0">
			<div :class="$style.subtitle" role="heading" aria-level="2">{{ i18n.ts._mech._catchup.topNotes }}</div>
			<ul :class="$style.list">
				<li v-for="n in summary.notes" :key="n.note.id">
					<MkA :to="`/notes/${n.note.id}`" :class="$style.item">
						<MkAvatar :class="$style.avatar" :user="n.note.user"/>
						<span :class="$style.main">
							<span :class="$style.meta">
								<MkUserName :class="$style.name" :user="n.note.user" :nowrap="true"/>
								<span :class="$style.reactions">{{ i18n.tsx._mech._catchup.reactions({ n: number(n.reactions) }) }}</span>
							</span>
							<span :class="$style.text"><Mfm :text="summaryOf(n.note)" :plain="true" :author="n.note.user" :emojiUrls="n.note.emojis"/></span>
						</span>
					</MkA>
				</li>
			</ul>
		</div>

		<footer :class="$style.footer">
			<span v-if="summary.truncated">{{ i18n.ts._mech._catchup.lastDays }}</span>
			<span v-if="summary.cappedAt != null">{{ i18n.tsx._mech._catchup.capped({ n: number(summary.cappedAt) }) }}</span>
			<button class="_textButton" :class="$style.never" type="button" @keydown.enter.stop @click="never">{{ i18n.ts.neverShow }}</button>
		</footer>
	</section>
</div>
</template>

<script lang="ts" setup>
import { computed, onActivated, onMounted, onUnmounted, ref, useTemplateRef } from 'vue';
import { onScrollTop } from '@@/js/scroll.js';
import type * as Misskey from 'misskey-js';
import type { CatchupSummary } from '@/utility/mech-catchup.js';
import { closeCatchup, setCatchupEnabled } from '@/utility/mech-catchup.js';
import { getNoteSummary } from '@/utility/get-note-summary.js';
import number from '@/filters/number.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const props = defineProps<{
	summary: CatchupSummary;
}>();

const ICONS = {
	reply: 'ti ti-arrow-back-up',
	mention: 'ti ti-at',
	quote: 'ti ti-quote',
} as const;

const title = computed(() => i18n.tsx._mech._catchup.title({ n: number(props.summary.days) }));

/** CW の付いたノートは、注釈の文だけになる */
function summaryOf(note: Misskey.entities.Note): string {
	return getNoteSummary(note, { showReply: false, showRenote: false });
}

function never(): void {
	setCatchupEnabled(false);
	os.toast(i18n.ts._mech._catchup.neverShowDone);
}

// 下へ読み進めているときに上に差し込むと読んでいる所がずれるので、上に戻るまで待つ
const root = useTemplateRef('root');
const placed = ref(false);
let removeListener: (() => void) | null = null;

function placeAtTop(): void {
	removeListener?.();
	removeListener = null;
	// ほかのページを見ている間に出すことになったら、戻ってから見る
	if (placed.value || root.value == null || !root.value.isConnected) return;
	removeListener = onScrollTop(root.value, visible => {
		if (visible) placed.value = true;
	}, 1, true);
}

onMounted(placeAtTop);
onActivated(placeAtTop);
onUnmounted(() => removeListener?.());
</script>

<style module lang="scss">
.card {
	display: flex;
	flex-direction: column;
	gap: 12px;
	margin-bottom: var(--MI-margin);
	padding: 14px 16px;
}

.header {
	display: flex;
	align-items: center;
	gap: 8px;
}

.title {
	flex: 1;
	font-weight: bold;
}

.close {
	width: 32px;
	height: 32px;
	border-radius: 999px;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:focus-visible {
		outline: solid 2px var(--MI_THEME-focus);
	}
}

.subtitle {
	font-size: 0.9em;
	font-weight: bold;
	opacity: 0.8;
}

.list {
	margin: 4px 0 0;
	padding: 0;
	list-style: none;
}

.item {
	display: flex;
	gap: 10px;
	padding: 6px;
	border-radius: var(--MI-radius);

	&:hover {
		text-decoration: none;
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.avatar {
	flex-shrink: 0;
	width: 32px;
	height: 32px;
}

.main {
	display: block;
	flex: 1;
	min-width: 0;
}

.meta {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 0.85em;
	opacity: 0.8;
}

.name {
	overflow: hidden;
	min-width: 0;
	text-overflow: ellipsis;
	font-weight: bold;
}

.reactions {
	flex-shrink: 0;
	margin-left: auto;
}

.text {
	display: -webkit-box;
	overflow: hidden;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
	overflow-wrap: anywhere;
}

.more {
	font-size: 0.9em;
}

.footer {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 12px;
	font-size: 0.85em;
	opacity: 0.8;
}

.never {
	margin-left: auto;
}
</style>
