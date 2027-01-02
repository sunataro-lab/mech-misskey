<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 期限つきワードミュートの設定（Mech-Misskey で追加） -->
<template>
<div class="_gaps_m">
	<MkInfo>{{ i18n.ts._mech._timedMute.description }}</MkInfo>

	<MkLoading v-if="status === 'loading'"/>
	<div v-else-if="status !== 'ok'" class="_gaps_s" role="alert">
		<MkInfo warn>{{ errorText(status) }}</MkInfo>
		<MkButton inline @click="load"><i class="ti ti-reload"></i> {{ i18n.ts.retry }}</MkButton>
	</div>
	<template v-else>
		<div class="_gaps_s">
			<MkInput v-model="line" :readonly="busy" :spellcheck="false" @enter="add">
				<template #label>{{ i18n.ts._wordMute.muteWords }}</template>
				<template #caption>{{ i18n.tsx._mech._timedMute.wordsCaption({ n: MAX_WORDS_LENGTH }) }}<br>{{ i18n.ts._wordMute.muteWordsDescription2 }}</template>
			</MkInput>
			<MkSelect v-model="period" :items="[...periodItems, { value: 'at' as const, label: i18n.ts._poll.at }]" :disabled="busy">
				<template #label>{{ i18n.ts.mutePeriod }}</template>
			</MkSelect>
			<MkInput v-if="period === 'at'" v-model="at" type="datetime-local" :readonly="busy">
				<template #label>{{ i18n.ts.dateAndTime }}</template>
			</MkInput>
			<MkSwitch v-model="hard" :disabled="busy">
				<template #label>{{ i18n.ts._mech._timedMute.hard }}</template>
				<template #caption>{{ i18n.ts._mech._timedMute.hardCaption }}</template>
			</MkSwitch>
			<div role="alert">
				<MkInfo v-if="error != null" warn>{{ error }}</MkInfo>
			</div>
			<MkButton primary inline :disabled="busy || line.trim() === ''" @click="add"><i class="ti ti-plus"></i> {{ i18n.ts.add }}</MkButton>
		</div>

		<section>
			<div ref="activeHeading" :class="$style.heading" role="heading" aria-level="3" tabindex="-1">{{ i18n.ts._mech._timedMute.active }} ({{ active.length }}/{{ MAX_ACTIVE }})</div>
			<div v-if="active.length === 0" :class="$style.empty">{{ i18n.ts.nothing }}</div>
			<ul v-else :class="$style.list">
				<li v-for="item in active" :key="item.id" :class="$style.item" class="_panel">
					<div :class="$style.body">
						<div :class="$style.words" class="_selectable">{{ item.words }}</div>
						<div :class="$style.meta">
							<span v-if="item.hard" :class="$style.hard"><i class="ti ti-eye-off"></i> {{ i18n.ts._mech._timedMute.hard }}</span>
							<span>{{ remainingText(item) }}</span>
							<MkTime :time="item.until" mode="absolute"/>
						</div>
					</div>
					<div :class="$style.buttons">
						<MkButton small :disabled="busy" :aria-label="`${i18n.ts._mech._timedMute.extend}: ${item.words}`" @click="extend(item, $event)"><i class="ti ti-clock-plus"></i> {{ i18n.ts._mech._timedMute.extend }}</MkButton>
						<MkButton small danger :disabled="busy" :aria-label="`${i18n.ts.delete}: ${item.words}`" @click="remove(item)"><i class="ti ti-trash"></i> {{ i18n.ts.delete }}</MkButton>
					</div>
				</li>
			</ul>
		</section>

		<section v-if="expired.length > 0">
			<div :class="$style.heading" role="heading" aria-level="3">{{ i18n.ts.expired }}</div>
			<div :class="$style.empty">{{ i18n.ts._mech._timedMute.expiredCaption }}</div>
			<ul :class="$style.list">
				<li v-for="item in expired" :key="item.id" :class="$style.item" class="_panel">
					<div :class="$style.body">
						<div :class="$style.words" class="_selectable">{{ item.words }}</div>
						<div :class="$style.meta">
							<span v-if="item.hard" :class="$style.hard"><i class="ti ti-eye-off"></i> {{ i18n.ts._mech._timedMute.hard }}</span>
							<MkTime :time="item.until" mode="absolute"/>
						</div>
					</div>
					<div :class="$style.buttons">
						<MkButton small :disabled="busy" :aria-label="`${i18n.ts._mech._timedMute.reuse}: ${item.words}`" @click="extend(item, $event)"><i class="ti ti-rotate"></i> {{ i18n.ts._mech._timedMute.reuse }}</MkButton>
						<MkButton small danger :disabled="busy" :aria-label="`${i18n.ts.delete}: ${item.words}`" @click="remove(item)"><i class="ti ti-trash"></i> {{ i18n.ts.delete }}</MkButton>
					</div>
				</li>
			</ul>
		</section>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue';
import { useInterval } from '@@/js/use-interval.js';
import type { TimedMute } from '@/utility/mech-timed-mute.js';
import type { SaveResult, TimedMuteOp } from '@/utility/mech-timed-mute-store.js';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkInput from '@/components/MkInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { MAX_ACTIVE, MAX_TIME, MAX_WORDS_LENGTH, timedMutes } from '@/utility/mech-timed-mute.js';
import { PERIODS, loadTimedMutes, normalizeWords, recentlyExpired, saveTimedMute } from '@/utility/mech-timed-mute-store.js';
import { genId } from '@/utility/id.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

type Period = keyof typeof PERIODS;

const periodItems: { value: Period; label: string }[] = [
	{ value: 'oneHour', label: i18n.ts.oneHour },
	{ value: 'oneDay', label: i18n.ts.oneDay },
	{ value: 'threeDays', label: i18n.ts.threeDays },
	{ value: 'oneWeek', label: i18n.ts.oneWeek },
	{ value: 'oneMonth', label: i18n.ts.oneMonth },
];

const activeHeading = useTemplateRef('activeHeading');

const status = ref<'loading' | Awaited<ReturnType<typeof loadTimedMutes>>>('loading');
const busy = ref(false);
const error = ref<string | null>(null);

const line = ref('');
const period = ref<Period | 'at'>('oneDay');
const at = ref('');
const hard = ref(false);

const now = ref(Date.now());
useInterval(() => { now.value = Date.now(); }, 1000, { immediate: false, afterMounted: true });

const active = computed(() => timedMutes.value.filter(x => now.value < x.until).sort((a, b) => a.until - b.until));
const expired = computed(() => recentlyExpired(timedMutes.value, now.value));

function remainingText(item: TimedMute): string {
	const s = Math.max(0, Math.ceil((item.until - now.value) / 1000));
	return i18n.tsx._poll[s >= 86400 ? 'remainingDays' : s >= 3600 ? 'remainingHours' : s >= 60 ? 'remainingMinutes' : 'remainingSeconds']({
		s: s % 60,
		m: Math.floor(s / 60) % 60,
		h: Math.floor(s / 3600) % 24,
		d: Math.floor(s / 86400),
	});
}

function errorText(result: Exclude<SaveResult, 'ok'>): string {
	switch (result) {
		case 'tooMany': return i18n.tsx._mech._timedMute.tooMany({ n: MAX_ACTIVE });
		case 'exists': return i18n.ts._mech._timedMute.exists;
		case 'gone': return i18n.ts._mech._timedMute.gone;
		case 'broken': return i18n.ts._mech._timedMute.broken;
		case 'newer': return i18n.ts._mech._timedMute.newer;
		case 'lost': return i18n.ts._mech._timedMute.lost;
		case 'unverified': return i18n.ts._mech._timedMute.unverified;
		case 'failed': return i18n.ts._mech._timedMute.failed;
	}
}

async function load(): Promise<void> {
	status.value = 'loading';
	status.value = await loadTimedMutes();
}

/** 1 つの操作を保存する。保存できたら true */
async function save(op: TimedMuteOp): Promise<boolean> {
	if (busy.value) return false;
	busy.value = true;
	error.value = null;
	const result = await saveTimedMute(op);
	busy.value = false;
	now.value = Date.now();
	if (result === 'ok') {
		os.toast(op.type === 'remove' ? i18n.ts.removed : i18n.ts.saved);
		return true;
	}
	if (result === 'broken' || result === 'newer') status.value = result;
	os.alert({ type: result === 'unverified' ? 'warning' : 'error', text: errorText(result) });
	return result === 'unverified';
}

/** 日時の欄の値を読む。読めないか、もう過ぎていれば null */
function futureTime(date: Date): number | null {
	const time = date.getTime();
	return time > Date.now() && time <= MAX_TIME ? time : null;
}

async function add(): Promise<void> {
	if (busy.value || line.value.trim() === '') return;
	error.value = null;
	const normalized = normalizeWords(line.value);
	if ('error' in normalized) {
		if (normalized.error === 'regexp') error.value = `${i18n.ts.regexpError}: ${normalized.message}`;
		if (normalized.error === 'tooLong') error.value = i18n.tsx._mech._timedMute.tooLong({ n: MAX_WORDS_LENGTH });
		return;
	}
	const until = period.value === 'at' ? futureTime(new Date(at.value)) : Date.now() + PERIODS[period.value];
	if (until == null) {
		error.value = i18n.ts._mech._timedMute.mustBeFuture;
		return;
	}
	if (await save({ type: 'add', item: { id: genId(), words: normalized.words, hard: hard.value, until } })) line.value = '';
}

function extend(item: TimedMute, ev: PointerEvent): void {
	os.popupMenu([{
		type: 'label',
		text: Date.now() < item.until ? i18n.ts._mech._timedMute.extendFromCurrent : i18n.ts.mutePeriod,
	}, ...periodItems.map(x => ({
		text: x.label,
		action: () => { save({ type: 'extend', id: item.id, by: PERIODS[x.value] }); },
	})), {
		type: 'divider',
	}, {
		text: i18n.ts._poll.at,
		action: async () => {
			const { canceled, result } = await os.inputDatetime({ title: i18n.ts.mutePeriod });
			if (canceled) return;
			const until = futureTime(result);
			if (until == null) os.alert({ type: 'error', text: i18n.ts._mech._timedMute.mustBeFuture });
			else await save({ type: 'setUntil', id: item.id, until });
		},
	}], ev.currentTarget ?? ev.target);
}

async function remove(item: TimedMute): Promise<void> {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.tsx.removeAreYouSure({ x: item.words }) });
	if (canceled || !await save({ type: 'remove', id: item.id })) return;
	// 押したボタンが無くなるので、フォーカスを一覧の見出しに移す
	nextTick(() => activeHeading.value?.focus());
}

onMounted(load);
</script>

<style lang="scss" module>
.heading {
	margin-bottom: 8px;
	font-weight: bold;
}

.empty {
	font-size: 0.9em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}

.list {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 8px 0 0;
	padding: 0;
	list-style: none;
}

.item {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px 12px;
	padding: 10px 14px;
	background: var(--MI_THEME-bg);
}

.body {
	flex: 1 1 180px;
	min-width: 0;
}

.words {
	overflow-wrap: anywhere;
}

.meta {
	display: flex;
	flex-wrap: wrap;
	gap: 2px 12px;
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}

.hard {
	color: var(--MI_THEME-warn);
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;

	> button {
		min-height: 40px;
	}
}
</style>
