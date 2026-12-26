<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 年末のふりかえり（Mech-Misskey で追加。2026.12.0-mech.7）。?year=… で年を選ぶ。集計は押してから画面の中で行い、結果はどこにも保存しない。共有はノートで -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<div :class="$style.hero">
				<div :class="$style.heroTitle"><i class="ti ti-calendar-stats"></i> {{ i18n.tsx._mech._recap.title({ year: year.toString() }) }}</div>
				<div :class="$style.heroDesc">{{ i18n.ts._mech._recap.description }}</div>
			</div>

			<div v-if="result == null" class="_panel" :class="$style.panel">
				<div v-if="running" :class="$style.center" aria-busy="true">
					<MkLoading mini/>
					<div v-if="readMonth != null">{{ i18n.tsx._mech._recap.progress({ month: monthText(readMonth) }) }}</div>
					<MkButton rounded @click="stop">{{ i18n.ts.abort }}</MkButton>
				</div>
				<div v-else-if="tooMany" :class="$style.center" role="alert">{{ i18n.ts._mech._recap.tooMany }}</div>
				<div v-else :class="$style.center">
					<div v-if="failed" role="alert" :class="$style.failed">{{ i18n.ts._mech._recap.failed }}</div>
					<div v-if="readMonth != null">{{ i18n.tsx._mech._recap.progress({ month: monthText(readMonth) }) }}</div>
					<MkButton primary rounded @click="start">{{ readMonth != null ? i18n.ts._mech._recap.resume : i18n.ts._mech._recap.start }}</MkButton>
				</div>
			</div>

			<template v-else>
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2">{{ i18n.ts._mech._recap.notes }}</div>
					<div :class="$style.count">{{ i18n.tsx._mech._recap.count({ n: number(result.count) }) }}</div>
					<div v-if="period != null" :class="$style.note">{{ period }}</div>
				</div>

				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2">{{ i18n.ts._mech._recap.mfm }}</div>
					<template v-if="result.mfm.length > 0">
						<ol :class="$style.list">
							<li v-for="m in result.mfm.slice(0, RECAP_TOP_MFM)" :key="m.name">
								<div :class="$style.row">
									<span :class="$style.rowMain">{{ mfmName(m.name) }}</span>
									<span :class="$style.rowSub">{{ i18n.tsx._mech._recap.count({ n: number(m.count) }) }}</span>
								</div>
							</li>
						</ol>
						<div :class="$style.note">{{ i18n.tsx._mech._recap.mfmKinds({ n: number(result.mfm.length) }) }}</div>
					</template>
					<div v-else :class="$style.note">{{ i18n.ts._mech._recap.mfmNone }}</div>
				</div>

				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2">{{ i18n.ts._mech._recap.top }}</div>
					<ol v-if="result.topNotes.length > 0" :class="$style.list">
						<li v-for="n in result.topNotes" :key="n.id">
							<MkA :to="`/notes/${n.id}`" :class="$style.row">
								<span :class="$style.rowMain">{{ summaryOf(n) }}</span>
								<span :class="$style.rowSub">{{ i18n.tsx._mech._recap.reactions({ n: number(n.reactionCount) }) }}</span>
							</MkA>
						</li>
					</ol>
					<div v-else :class="$style.note">{{ i18n.ts._mech._recap.topNone }}</div>
				</div>

				<div v-if="result.count > 0" :class="$style.center">
					<MkButton primary rounded @click="share"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._lab.builderNote }}</MkButton>
				</div>
			</template>

			<div :class="$style.note">{{ i18n.ts._mech._recap.scope }}</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { url } from '@@/js/config.js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import type { RecapResult } from '@/utility/mech-recap.js';
import { RECAP_SHARE_MFM, RECAP_TOP_MFM, RecapCollector, pickLink, recapRange, recapYear } from '@/utility/mech-recap.js';
import MkButton from '@/components/MkButton.vue';
import number from '@/filters/number.js';
import { getNoteSummary } from '@/utility/get-note-summary.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { definePage } from '@/page.js';
import { ensureSignin } from '@/i.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const props = defineProps<{
	year?: string;
}>();

const $i = ensureSignin();

const year = computed(() => recapYear(props.year, new Date()));

const running = ref(false);
const failed = ref(false);
/** 読み込んだところの月。件数は、公開していないノートの分も入るので出さない */
const readMonth = ref<number | null>(null);
/** ノートが多く、丸ごと読めた月が無かった */
const tooMany = ref(false);
const result = shallowRef<RecapResult | null>(null);
/** 「12 月 30 日時点」や「3 月 1 日以降」。1 年分を全部数えたときは null */
const period = ref<string | null>(null);

let collector: RecapCollector | null = null;
let startedAt = 0;
let abort: AbortController | null = null;

// 表示言語のコードには Intl が受け付けないものがある（kab-KAB など）ので、使えると分かっている dateTimeFormat の言語にそろえる
const dateLocale = dateTimeFormat.resolvedOptions().locale;

function dateText(time: number): string {
	return new Date(time).toLocaleDateString(dateLocale, { month: 'long', day: 'numeric' });
}

function monthText(time: number): string {
	return new Date(time).toLocaleDateString(dateLocale, { month: 'long' });
}

function periodText(since: number | null): string | null {
	const parts: string[] = [];
	if (since != null) parts.push(i18n.tsx._mech._recap.since({ date: dateText(since) }));
	if (startedAt < recapRange(year.value).until) parts.push(i18n.tsx._mech._recap.asOf({ date: dateText(startedAt) }));
	return parts.length > 0 ? parts.join(i18n.ts._mech._recap.separator) : null;
}

async function start(): Promise<void> {
	if (running.value) return;
	if (collector == null) {
		startedAt = Date.now();
		collector = new RecapCollector(year.value);
	}
	const current = collector;
	const controller = new AbortController();
	abort = controller;
	running.value = true;
	failed.value = false;
	try {
		const status = await current.run({
			signal: controller.signal,
			fetchPage: params => misskeyApi('users/notes', {
				userId: $i.id,
				// 付けないと、Redis から読んだときと DB から読んだときで返信の扱いが変わる
				withReplies: true,
				withChannelNotes: true,
				withRenotes: false,
				...params,
			}, undefined, controller.signal),
			onProgress: () => {
				if (abort === controller) readMonth.value = current.month;
			},
			pause: () => new Promise(resolve => window.setTimeout(resolve, 50)),
		});
		if (abort !== controller || status === 'aborted') return;
		if (status === 'tooMany') {
			tooMany.value = true;
			return;
		}
		const r = current.result();
		period.value = periodText(r.since);
		result.value = r;
	} catch {
		// 中止と、別の年に移ったあとの失敗は知らせない
		if (abort === controller && !controller.signal.aborted) failed.value = true;
	} finally {
		if (abort === controller) {
			abort = null;
			running.value = false;
		}
	}
}

/** 止める。読めた分は残し、「続きから集計」で再開できる */
function stop(): void {
	abort?.abort();
	abort = null;
	running.value = false;
}

watch(year, () => {
	stop();
	collector = null;
	failed.value = false;
	readMonth.value = null;
	tooMany.value = false;
	result.value = null;
	period.value = null;
});

onDeactivated(stop);
onUnmounted(stop);

function mfmName(name: string): string {
	return (i18n.ts._mech._lab.mfm as Record<string, string | undefined>)[name] ?? name;
}

function summaryOf(note: Misskey.entities.Note): string {
	return getNoteSummary(note, { showReply: false, showRenote: false });
}

/** 投稿フォームを開くところまで。MFM は図にならないよう名前で書き、ノートの本文は写さない */
function share(): void {
	const r = result.value;
	if (r == null) return;
	const title = i18n.tsx._mech._recap.title({ year: year.value.toString() });
	const lines = [
		period.value != null ? i18n.tsx._mech._recap.shareTitle({ title, period: period.value }) : title,
		i18n.tsx._mech._recap.shareNotes({ n: number(r.count) }),
	];
	if (r.mfm.length > 0) {
		lines.push(i18n.tsx._mech._recap.shareMfm({
			list: r.mfm.slice(0, RECAP_SHARE_MFM).map(m => i18n.tsx._mech._recap.shareMfmItem({ name: mfmName(m.name), n: number(m.count) })).join(i18n.ts._mech._recap.separator),
		}));
	}
	const link = pickLink(r.links, $i, Date.now());
	if (link != null) lines.push(i18n.tsx._mech._recap.shareTop({ link: `${url}/notes/${link.id}` }));
	os.post({ initialText: `${lines.join('\n')}\n#MechRecap`, instant: true });
}

definePage(() => ({
	title: i18n.tsx._mech._recap.title({ year: year.value.toString() }),
	icon: 'ti ti-calendar-stats',
}));
</script>

<style module lang="scss">
.hero {
	text-align: center;
	padding: 16px 0 4px;
}

.heroTitle {
	font-size: 1.6em;
	font-weight: bold;
}

.heroDesc {
	margin-top: 8px;
	opacity: 0.85;
}

.panel {
	padding: 16px;
}

.center {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	text-align: center;
}

.failed {
	color: var(--MI_THEME-error);
}

.subtitle {
	font-weight: bold;
}

.count {
	margin-top: 4px;
	font-size: 1.8em;
	font-weight: bold;
	color: var(--MI_THEME-accent);
}

.note {
	margin-top: 4px;
	font-size: 0.9em;
	opacity: 0.8;
}

.list {
	margin: 8px 0 0;
	padding-left: 1.6em;
}

.row {
	display: flex;
	gap: 12px;
	align-items: baseline;
	padding: 6px 0;
}

.rowMain {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.rowSub {
	flex-shrink: 0;
	font-size: 0.9em;
	opacity: 0.8;
}
</style>
