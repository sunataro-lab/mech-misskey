<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!--
MFM の $[sandglass 10m]: 砂時計のタイマー（Mech-Misskey で追加。mech.2 で $[countdown.sand=…] から分けた。2026-12-16 のユーザーの決定）。
ふつうは見る人ごとに「スタート」で落ち始め、一時停止と最初に戻すができる（状態はこの画面だけで、どこにも残さない）。
.posted を付けると、ノートの投稿の時刻から数える（全員が同じ残り時間。投稿の時刻が分からない所では止めた絵）
-->
<template>
<span ref="rootEl" :class="[$style.root, { [$style.done]: status === 'done' }]">
	<MkMfmHourglass :class="$style.glass" :time="endAt ?? 0" :sand="length" :now="now" :animate="animate" :frozen="frozen" :started="!posted && status === 'running'" :width="72" :height="112"/>
	<span :class="$style.side">
		<span :class="$style.time" role="timer" :aria-label="i18n.tsx._mech._sandglass.remaining({ time: label })">{{ label }}</span>
		<span v-if="status === 'done'" :class="$style.state">{{ i18n.ts._mech._sandglass.done }}</span>
		<span v-else-if="posted && createdAt == null" :class="$style.state">{{ i18n.ts._mech._sandglass.startsWhenPosted }}</span>
		<span v-else-if="posted" :class="$style.state">{{ i18n.ts._mech._sandglass.fromPosted }}</span>
		<span v-if="!posted" :class="$style.buttons">
			<MkButton v-if="status !== 'running'" small rounded primary :disabled="status === 'done'" @click.stop="start" @keydown.enter.stop><i class="ti ti-player-play"></i> {{ status === 'paused' ? i18n.ts._mech._sandglass.resume : i18n.ts._mech._sandglass.start }}</MkButton>
			<MkButton v-else small rounded @click.stop="pause" @keydown.enter.stop><i class="ti ti-player-pause"></i> {{ i18n.ts._mech._sandglass.pause }}</MkButton>
			<MkButton small rounded :disabled="status === 'idle'" :aria-label="i18n.ts._mech._sandglass.reset" @click.stop="reset" @keydown.enter.stop><i class="ti ti-refresh"></i></MkButton>
		</span>
	</span>
</span>
</template>

<script lang="ts" setup>
import { computed, inject, onActivated, onDeactivated, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import MkMfmHourglass from '@/components/MkMfmHourglass.vue';
import MkButton from '@/components/MkButton.vue';
import { formatSandglass } from '@/utility/hourglass.js';
import { DI } from '@/di.js';
import { i18n } from '@/i18n.js';

const props = withDefaults(defineProps<{
	/** 長さ [ms]（10 秒〜24 時間） */
	length: number;
	/** ノートの投稿の時刻から数えるか（`.posted`） */
	posted?: boolean;
	/** 砂を落として動かすか（1 つのノートで 2 つまで。ほかは止めた絵） */
	animate?: boolean;
}>(), {
	posted: false,
	animate: false,
});

const noteCreatedAt = inject(DI.mfmNoteCreatedAt, null);
const createdAt = computed((): number | null => {
	const v = noteCreatedAt?.value;
	if (v == null) return null;
	const t = Date.parse(v);
	return Number.isNaN(t) ? null : t;
});

const now = ref(Date.now());
/** 手で動かすときの状態。終わったら done */
const manual = ref<'idle' | 'running' | 'paused'>('idle');
/** 手で動かしているときの終わりの時刻 [ms] */
const manualEnd = ref<number | null>(null);
/** 一時停止したときの残り [ms] */
const pausedLeft = ref<number | null>(null);

const endAt = computed((): number | null => {
	if (props.posted) return createdAt.value != null ? createdAt.value + props.length : null;
	return manual.value === 'running' ? manualEnd.value : null;
});

const status = computed((): 'idle' | 'running' | 'paused' | 'done' => {
	if (props.posted) {
		if (endAt.value == null) return 'idle';
		return now.value >= endAt.value ? 'done' : 'running';
	}
	if (manual.value === 'running' && endAt.value != null && now.value >= endAt.value) return 'done';
	return manual.value;
});

/** 止めているときの残り（砂時計の絵に渡す）。動いているときは null */
const frozen = computed((): number | null => {
	if (status.value === 'running' || status.value === 'done') return status.value === 'done' ? 0 : null;
	if (status.value === 'paused') return pausedLeft.value ?? props.length;
	return props.length;
});

const left = computed((): number => {
	if (frozen.value != null) return frozen.value;
	return endAt.value != null ? Math.max(0, endAt.value - now.value) : props.length;
});

const label = computed(() => formatSandglass(left.value));

// 画面の外・裏のタブ・しまわれたページでは時刻を進めない（残りは終わりの時刻から出すので、見えたときに追いつく）
const rootEl = useTemplateRef('rootEl');
const inView = ref(typeof IntersectionObserver === 'undefined');
const tabVisible = ref(window.document.visibilityState === 'visible');
const active = ref(true);
let observer: IntersectionObserver | null = null;

function onVisibility() {
	tabVisible.value = window.document.visibilityState === 'visible';
}

onMounted(() => {
	if (typeof IntersectionObserver !== 'undefined' && rootEl.value != null) {
		observer = new IntersectionObserver((entries) => {
			inView.value = entries[entries.length - 1].isIntersecting;
		});
		observer.observe(rootEl.value);
	}
	window.document.addEventListener('visibilitychange', onVisibility);
});
onActivated(() => { active.value = true; });
onDeactivated(() => { active.value = false; });

// 動いていて見えているあいだだけ 0.25 秒ごとに時刻を進める（残りの秒の切り替わりを遅らせないため）。
// 始める前・一時停止中・終わったあと・投稿の時刻が分からないときは進めない（止まった絵を描き直さない）
let timer: number | null = null;

function stopTimer() {
	if (timer != null) window.clearInterval(timer);
	timer = null;
}

watch(() => status.value === 'running' && inView.value && tabVisible.value && active.value, (run) => {
	stopTimer();
	if (!run) return;
	now.value = Date.now();
	timer = window.setInterval(() => { now.value = Date.now(); }, 250);
}, { immediate: true });

onUnmounted(() => {
	stopTimer();
	observer?.disconnect();
	observer = null;
	window.document.removeEventListener('visibilitychange', onVisibility);
});

function start() {
	const t = Date.now();
	now.value = t;
	manualEnd.value = t + (manual.value === 'paused' ? (pausedLeft.value ?? props.length) : props.length);
	pausedLeft.value = null;
	manual.value = 'running';
}

function pause() {
	const t = Date.now();
	now.value = t;
	pausedLeft.value = manualEnd.value != null ? Math.max(0, manualEnd.value - t) : props.length;
	manualEnd.value = null;
	manual.value = 'paused';
}

function reset() {
	manual.value = 'idle';
	manualEnd.value = null;
	pausedLeft.value = null;
	now.value = Date.now();
}
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	align-items: center;
	gap: 14px;
	max-width: 100%;
	box-sizing: border-box;
	padding: 10px 16px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 14px;
	vertical-align: middle;
}

.glass {
	flex-shrink: 0;
}

.side {
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 6px;
	min-width: 0;
}

.time {
	font-size: 2em;
	font-weight: bold;
	line-height: 1.1;
	font-variant-numeric: tabular-nums;
}

.state {
	font-size: 0.85em;
	opacity: 0.8;
}

.done .time {
	color: var(--MI_THEME-accent);
}

.buttons {
	display: flex;
	gap: 6px;
}
</style>
