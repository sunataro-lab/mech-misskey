<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- もくもく部屋（Mech-Misskey で追加）。呼び出しとタイマーは utility/mech-mokumoku.ts にあり、この画面を離れても続く -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<!-- 段が変わったときだけ読み上げる。残りの時間は読み上げない -->
			<div aria-live="polite" :class="$style.srOnly">{{ announcement }}</div>

			<template v-if="myTag == null || myTimer == null">
				<div :class="$style.hero">
					<div :class="$style.heroTitle"><i class="ti ti-coffee"></i> {{ i18n.ts._mech._mokumoku.title }}</div>
					<div :class="$style.heroDesc">{{ i18n.ts._mech._mokumoku.description }}</div>
				</div>

				<MkInfo v-if="endReason != null" warn>{{ endReasonText(endReason) }}</MkInfo>

				<div v-if="worked.length > 0" class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2">{{ i18n.ts._mech._mokumoku.lastWork }}</div>
					<div :class="$style.worked">{{ workedText }}</div>
					<MkButton rounded @click="share"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._mokumoku.share }}</MkButton>
				</div>

				<div class="_panel" :class="$style.panel">
					<div role="status" :class="$style.count">{{ summaryText }}</div>
					<div role="group" :aria-label="i18n.ts._mech._mokumoku.tag">
						<div :class="$style.subtitle">{{ i18n.ts._mech._mokumoku.tag }}</div>
						<div :class="$style.chips">
							<button v-for="t in MOKUMOKU_TAGS" :key="t" class="_button" type="button" :class="[$style.chip, { [$style.chipOn]: tag === t }]" :aria-pressed="tag === t" @keydown.enter.stop @click="tag = t">
								{{ i18n.ts._mech._mokumoku._tag[t] }}<span v-if="summary != null && summary.tags[t] > 0" :class="$style.chipCount">{{ number(summary.tags[t]) }}</span>
							</button>
						</div>
					</div>
					<div role="group" :aria-label="i18n.ts._mech._mokumoku.timer">
						<div :class="$style.subtitle">{{ i18n.ts._mech._mokumoku.timer }}</div>
						<div :class="$style.chips">
							<button v-for="t in MOKUMOKU_TIMERS" :key="t" class="_button" type="button" :class="[$style.chip, { [$style.chipOn]: timer === t }]" :aria-pressed="timer === t" @keydown.enter.stop @click="timer = t">{{ timerName(t) }}</button>
						</div>
					</div>
					<ul :class="$style.notes">
						<li>{{ i18n.ts._mech._mokumoku.noteVisible }}</li>
						<li>{{ i18n.ts._mech._mokumoku.noteRecord }}</li>
						<li>{{ i18n.ts._mech._mokumoku.noteKeep }}</li>
						<li>{{ i18n.ts._mech._mokumoku.notePhone }}</li>
					</ul>
					<MkButton primary rounded :wait="entering" @click="enter"><i class="ti ti-door-enter"></i> {{ i18n.ts._mech._mokumoku.enter }}</MkButton>
				</div>
			</template>

			<template v-else>
				<MkInfo v-if="disconnected" warn>{{ i18n.ts._mech._mokumoku.disconnected }}</MkInfo>

				<div class="_panel" :class="[$style.panel, $style.center]">
					<div :class="[$style.phase, { [$style.onBreak]: phase === 'break' }]">{{ phase == null ? i18n.ts._mech._mokumoku.elapsed : phaseName(phase) }}</div>
					<div role="timer" :class="$style.clock">{{ clockText }}</div>
					<div :class="$style.worked">{{ worked.length > 0 ? workedText : i18n.ts._mech._mokumoku.notYet }}</div>
					<div :class="$style.buttons">
						<MkButton rounded :disabled="worked.length === 0" @click="share"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._mokumoku.share }}</MkButton>
						<MkButton rounded danger @click="leave"><i class="ti ti-door-exit"></i> {{ i18n.ts._mech._mokumoku.leave }}</MkButton>
					</div>
				</div>

				<div class="_panel" :class="$style.panel">
					<div role="group" :aria-label="i18n.ts._mech._mokumoku.tag">
						<div :class="$style.subtitle">{{ i18n.ts._mech._mokumoku.tag }}</div>
						<div :class="$style.chips">
							<button v-for="t in MOKUMOKU_TAGS" :key="t" class="_button" type="button" :class="[$style.chip, { [$style.chipOn]: myTag === t }]" :aria-pressed="myTag === t" @keydown.enter.stop @click="changeRoom({ tag: t })">{{ i18n.ts._mech._mokumoku._tag[t] }}</button>
						</div>
					</div>
					<div role="group" :aria-label="i18n.ts._mech._mokumoku.timer">
						<div :class="$style.subtitle">{{ i18n.ts._mech._mokumoku.timer }}</div>
						<div :class="$style.chips">
							<button v-for="t in MOKUMOKU_TIMERS" :key="t" class="_button" type="button" :class="[$style.chip, { [$style.chipOn]: myTimer.timer === t }]" :aria-pressed="myTimer.timer === t" @keydown.enter.stop @click="changeRoom({ timer: t })">{{ timerName(t) }}</button>
						</div>
					</div>
				</div>

				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2">{{ i18n.tsx._mech._mokumoku.members({ n: number(members.length) }) }}</div>
					<ul :class="$style.members">
						<li v-for="(m, i) in members" :key="m.user.id" :class="$style.member">
							<MkAvatar :class="$style.avatar" :user="m.user" link preview/>
							<div :class="$style.memberMain">
								<MkA :to="userPage(m.user)" :class="$style.name"><MkUserName :user="m.user" :nowrap="true"/></MkA>
								<!-- 自分の行は、変えたカテゴリとタイマーをすぐに映す -->
								<div :class="$style.memberSub">{{ i18n.ts._mech._mokumoku._tag[i === 0 ? myTag : m.tag] }}{{ i18n.ts._mech._punct.sep }}{{ i === 0 ? stateText(myTimer, startedAt) : stateText(m.timer, m.startedAt) }}</div>
							</div>
						</li>
					</ul>
				</div>

				<ul :class="$style.notes">
					<li>{{ i18n.ts._mech._mokumoku.noteOtherPages }}</li>
					<li>{{ i18n.ts._mech._mokumoku.notePhone }}</li>
				</ul>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import type { MokumokuPhase, MokumokuTag, MokumokuTimer, TimerState } from '@/utility/mech-mokumoku.js';
import {
	MOKUMOKU_TAGS, MOKUMOKU_TIMERS, advanceTimer, announcement, changeRoom, disconnected, endReason, endReasonText,
	dropAwayTime, enterRoom, entering, joined, leaveRoom, loggedTime, members, myTag, myTimer, remainingOf, workLog, workedMinutes,
} from '@/utility/mech-mokumoku.js';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import number from '@/filters/number.js';
import { userPage } from '@@/js/user.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const tag = ref<MokumokuTag>('paper');
const timer = ref<MokumokuTimer>('25-5');
const summary = shallowRef<Misskey.entities.MechMokumokuShowResponse | null>(null);
const summaryFailed = ref(false);
const now = ref(Date.now());

const summaryText = computed(() => {
	if (summary.value != null) return i18n.tsx._mech._mokumoku.usersCount({ n: number(summary.value.usersCount) });
	return summaryFailed.value ? i18n.ts._mech._mokumoku.usersCountFailed : i18n.ts.loading;
});

const current = computed(() => myTimer.value == null ? null : advanceTimer(myTimer.value, now.value));
const phase = computed(() => current.value?.phase ?? null);
const worked = computed(() => workedMinutes(workLog.value, now.value));
const workedText = computed(() => worked.value
	.map(w => i18n.tsx._mech._mokumoku.worked({ tag: i18n.ts._mech._mokumoku._tag[w.tag], n: number(w.minutes) }))
	.join(i18n.ts._mech._punct.sep));
// 端末が眠っていた間は数えない
const startedAt = computed(() => now.value - loggedTime(workLog.value, now.value));

const clockText = computed(() => {
	if (current.value == null) return '';
	// 残りは切り上げ、測った時間は切り捨て。25:00 から始まり、0:00 で次へ移る
	const sec = current.value.phase == null
		? Math.max(0, Math.floor((now.value - startedAt.value) / 1000))
		: Math.ceil(remainingOf(current.value, now.value) / 1000);
	const pad = (n: number) => n.toString().padStart(2, '0');
	const h = Math.floor(sec / 3600);
	const rest = `${h > 0 ? pad(Math.floor(sec / 60) % 60) : Math.floor(sec / 60)}:${pad(sec % 60)}`;
	return h > 0 ? `${h}:${rest}` : rest;
});

function timerName(t: MokumokuTimer): string {
	switch (t) {
		case '25-5': return i18n.tsx._mech._mokumoku.timerCycle({ work: 25, rest: 5 });
		case '50-10': return i18n.tsx._mech._mokumoku.timerCycle({ work: 50, rest: 10 });
		case 'none': return i18n.ts._mech._mokumoku.timerNone;
	}
}

function phaseName(p: MokumokuPhase): string {
	return p === 'work' ? i18n.ts._mech._mokumoku.work : i18n.ts._mech._mokumoku.break;
}

function stateText(state: TimerState, since: number): string {
	const { phase: p } = advanceTimer(state, now.value);
	if (p == null) return i18n.tsx._mech._mokumoku.workingFor({ n: number(Math.max(0, Math.floor((now.value - since) / 60000))) });
	const n = number(Math.ceil(remainingOf(state, now.value) / 60000));
	return p === 'work' ? i18n.tsx._mech._mokumoku.workRemaining({ n }) : i18n.tsx._mech._mokumoku.breakRemaining({ n });
}

async function loadSummary(): Promise<void> {
	if (joined.value) return;
	try {
		summary.value = await misskeyApi('mech/mokumoku/show', {});
		summaryFailed.value = false;
	} catch {
		summary.value = null;
		summaryFailed.value = true;
	}
}

async function enter(): Promise<void> {
	const failed = await enterRoom(tag.value, timer.value);
	if (failed != null) {
		os.alert({ type: 'error', text: failed === 'failed' ? i18n.ts._mech._mokumoku.enterFailed : endReasonText(failed) });
	}
}

async function leave(): Promise<void> {
	// 次に入るときも、いまのカテゴリとタイマーから選べるようにする
	tag.value = myTag.value ?? tag.value;
	timer.value = myTimer.value?.timer ?? timer.value;
	if (!await leaveRoom()) os.toast(i18n.ts._mech._mokumoku.leaveFailed);
	loadSummary();
}

/** 投稿フォームを開くところまで。公開範囲は、ふだんのまま */
function share(): void {
	if (worked.value.length === 0) return;
	os.post({ initialText: `${workedText.value}\n#MechMokumoku`, instant: true });
}

//#region 画面に出ている間だけ、時計を進めて人数を読み直す
let clockId: number | null = null;
let summaryId: number | null = null;

function show(): void {
	hide();
	now.value = Date.now();
	clockId = window.setInterval(() => {
		dropAwayTime();
		now.value = Date.now();
	}, 500);
	summaryId = window.setInterval(() => {
		if (window.document.visibilityState !== 'hidden') loadSummary();
	}, 60 * 1000);
	loadSummary();
}

function hide(): void {
	if (clockId != null) window.clearInterval(clockId);
	if (summaryId != null) window.clearInterval(summaryId);
	clockId = null;
	summaryId = null;
}

onMounted(show);
onActivated(() => {
	if (clockId == null) show();
});
onDeactivated(hide);
onUnmounted(hide);
// 自分で押さずに外れたとき。押して出たときは、サーバーに伝えたあとに leave() で読む
watch(joined, v => {
	if (!v && endReason.value != null && clockId != null) loadSummary();
});
//#endregion

definePage(() => ({
	title: i18n.ts._mech._mokumoku.title,
	icon: 'ti ti-coffee',
}));
</script>

<style module lang="scss">
.srOnly {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}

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
	display: flex;
	flex-direction: column;
	gap: 16px;
	padding: 16px;
}

.center {
	align-items: center;
	gap: 8px;
	text-align: center;
}

.subtitle {
	font-weight: bold;
}

.count {
	font-size: 1.2em;
	font-weight: bold;
	color: var(--MI_THEME-accent);
}

.chips {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	margin-top: 8px;
}

.chip {
	padding: 8px 14px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:focus-visible {
		outline: solid 2px var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.chipOn,
.chipOn:hover {
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
}

.chipCount {
	margin-left: 6px;
	font-size: 0.85em;
	opacity: 0.8;
}

.notes {
	margin: 0;
	padding-left: 1.4em;
	font-size: 0.9em;
	opacity: 0.8;
}

.phase {
	font-weight: bold;
	color: var(--MI_THEME-accent);
}

.onBreak {
	color: var(--MI_THEME-success);
}

.clock {
	font-size: 4em;
	font-weight: bold;
	line-height: 1.1;
	font-variant-numeric: tabular-nums;
}

.worked {
	opacity: 0.85;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 8px;
	margin-top: 8px;
}

.members {
	display: flex;
	flex-direction: column;
	gap: 12px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.member {
	display: flex;
	align-items: center;
	gap: 10px;
}

.avatar {
	flex-shrink: 0;
	width: 40px;
	height: 40px;
}

.memberMain {
	min-width: 0;
}

.name {
	display: block;
	overflow: hidden;
	text-overflow: ellipsis;
	font-weight: bold;
}

.memberSub {
	font-size: 0.9em;
	opacity: 0.8;
}
</style>
