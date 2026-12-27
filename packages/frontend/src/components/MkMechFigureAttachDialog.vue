<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 本文の図を画像にして添付する画面（Mech-Misskey で追加。2026.12.0-mech.9）。開いたら前から 1 枚ずつ描き、選んだものを押してから上げる -->
<template>
<MkModalWindow
	ref="dialog"
	:width="560"
	:height="640"
	@close="close"
	@esc="close"
	@closed="emit('closed')"
>
	<template #header>{{ redo ? i18n.ts._mech._figureAttach.redoTitle : i18n.ts._mech._figureAttach.title }}</template>
	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<div class="_gaps_s">
			<MkInfo>{{ i18n.tsx._mech._figureAttach.note({ max: `${FIGURE_MAX_BYTES / 1000} KB` }) }}</MkInfo>
			<ul :class="$style.list">
				<li v-for="row in rows" :key="row.figure.source" class="_panel" :class="$style.item">
					<label :class="[$style.row, { [$style.off]: !row.checked && !selectable(row) }]">
						<input v-model="row.checked" type="checkbox" :class="$style.check" :disabled="!selectable(row)">
						<span :class="$style.thumbnail">
							<img v-if="row.url != null" :class="$style.image" :src="row.url" alt="">
							<i v-else-if="problemOf(row) != null" class="ti ti-photo-off"></i>
							<i v-else-if="row.attached" class="ti ti-check"></i>
							<MkLoading v-else :em="true"/>
						</span>
						<span :class="$style.body">
							<b :class="$style.name">{{ figureTitle(row.figure.name) }}</b>
							<code :class="$style.source">{{ row.figure.source }}</code>
							<span :class="[$style.state, { [$style.problem]: problemOf(row) != null }]">
								<i v-if="row.attached" class="ti ti-check"></i>
								{{ stateText(row) }}
							</span>
						</span>
					</label>
				</li>
			</ul>
		</div>
	</div>
	<template #footer>
		<div :class="$style.footer">
			<div :class="$style.status" role="status">
				<template v-if="running">{{ i18n.tsx._mech._figureAttach.progress({ n: step, total: steps }) }}</template>
				<template v-else>{{ i18n.tsx._mech._figureAttach.selected({ n: selected.length, max: limit }) }}</template>
			</div>
			<MkButton v-if="running" ref="stopButton" rounded @click="pressStop"><i class="ti ti-player-stop"></i> {{ i18n.ts._mech._figureAttach.stop }}</MkButton>
			<MkButton v-else ref="runButton" primary rounded :disabled="selected.length === 0" @click="run"><i class="ti ti-paperclip"></i> {{ redo ? i18n.ts._mech._figureAttach.redo : i18n.ts._mech._figureAttach.attach }}</MkButton>
		</div>
		<div v-if="running" :class="$style.track"><div :class="$style.bar" :style="{ width: `${ratio * 100}%` }"></div></div>
	</template>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import type * as Misskey from 'misskey-js';
import type { CollectedFigure } from '@/utility/mech-figure-list.js';
import type { FigureImage } from '@/utility/mech-figure-image.js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import { FIGURE_MAX_BYTES, renderFigureImage } from '@/utility/mech-figure-image.js';
import { figureErrorText, figureReasonText } from '@/utility/mech-figure-save.js';
import { attachableCount, figureTitle, uploadFigure } from '@/utility/mech-figure-attach.js';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';

const props = defineProps<{
	/** 本文の図。attached は、画像がもう付いているもの */
	figures: { figure: CollectedFigure; attached: boolean }[];
	/** いま付いている添付の数 */
	filesNow: number;
	/** 古くなった画像の作り直し。開いたらすぐ始め、選び直さない */
	redo?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'attached', figure: CollectedFigure, file: Misskey.entities.DriveFile): void;
	/** 選んだ図を全部付け終えた */
	(ev: 'done'): void;
	(ev: 'closed'): void;
}>();

type Row = {
	figure: CollectedFigure;
	attached: boolean;
	checked: boolean;
	image: FigureImage | null;
	url: string | null;
	/** 画像にできない理由、上げられなかったことの文 */
	drawError: string | null;
	uploadError: string | null;
	drawing: boolean;
	/** 上げた割合。上げていないときは null */
	upload: number | null;
};

const dialog = useTemplateRef('dialog');
const stopButton = useTemplateRef('stopButton');
const runButton = useTemplateRef('runButton');

const attachedNow = ref(0);
const limit = computed(() => props.redo ? props.figures.length : attachableCount(props.filesNow + attachedNow.value));

const rows = ref<Row[]>([]);
for (const { figure, attached } of props.figures) {
	rows.value.push({
		figure,
		attached,
		checked: figure.supported && !attached && rows.value.filter(r => r.checked).length < limit.value,
		image: null,
		url: null,
		drawError: figure.reason != null ? figureReasonText(figure.reason) : null,
		uploadError: null,
		drawing: false,
		upload: null,
	});
}
const selected = computed(() => rows.value.filter(r => r.checked));

function selectable(row: Row): boolean {
	if (running.value || props.redo || row.attached || row.drawError != null) return false;
	return row.checked || selected.value.length < limit.value;
}

function problemOf(row: Row): string | null {
	return row.drawError ?? row.uploadError;
}

function stateText(row: Row): string {
	if (row.attached) return i18n.ts._mech._figureAttach.attached;
	const problem = problemOf(row);
	if (problem != null) return problem;
	if (row.upload != null) return `${i18n.ts.uploading} ${Math.round(row.upload * 100)}%`;
	if (row.image != null) return `${row.image.width} × ${row.image.height} px, ${bytes(row.image.blob.size)}`;
	return row.drawing ? i18n.ts._mech._figure.saving : i18n.ts._mech._figureAttach.waiting;
}

//#region 描く

const closing = new AbortController();
const drawn = new Map<string, Promise<void>>();

function draw(row: Row): Promise<void> {
	let work = drawn.get(row.figure.source);
	if (work == null) {
		work = (async () => {
			row.drawing = true;
			const image = await renderFigureImage(row.figure.source, { signal: closing.signal });
			if (closing.signal.aborted) return;
			row.drawing = false;
			if ('error' in image) {
				row.drawError = figureErrorText(image.error);
				row.checked = false;
				return;
			}
			row.image = image;
			row.url = URL.createObjectURL(image.blob);
		})();
		drawn.set(row.figure.source, work);
	}
	return work;
}

async function drawAll() {
	for (const row of rows.value) {
		if (closing.signal.aborted) return;
		if (row.figure.supported && !row.attached) await draw(row);
	}
}

//#endregion

//#region 上げて添付する

const running = ref(false);
const step = ref(0);
const steps = ref(0);
/** いまの 1 枚の進み */
const part = ref(0);
const ratio = computed(() => steps.value === 0 ? 0 : (step.value - 1 + part.value) / steps.value);
const stopper = shallowRef<AbortController | null>(null);
/** 「添付」の二重押しの 2 回目が、同じ場所に出る「中止」に当たらないようにする時間 [ms] */
const STOP_GUARD = 500;
let startedAt = 0;
let pressedStop = false;

function focusButton(button: typeof stopButton) {
	nextTick(() => (button.value?.$el as HTMLElement | undefined)?.focus({ preventScroll: true }));
}

async function run() {
	if (running.value) return;
	const targets = selected.value;
	const controller = new AbortController();
	const { signal } = controller;
	const stopped = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
	stopper.value = controller;
	running.value = true;
	startedAt = performance.now();
	pressedStop = false;
	step.value = 0;
	steps.value = targets.length;
	// 押したボタンは「中止」に入れ替わるので、キーボードの位置もそこへ移す
	focusButton(stopButton);
	let done = 0;
	for (const row of targets) {
		step.value++;
		part.value = 0;
		row.uploadError = null;
		await Promise.race([draw(row), stopped]);
		if (signal.aborted) break;
		if (row.image == null) continue;
		// 描くのと上げるのを、半分ずつと数える
		part.value = 0.5;
		row.upload = 0;
		const { filePromise, abort } = uploadFigure(row.figure, row.image.blob, (r) => {
			row.upload = r;
			part.value = 0.5 + r / 2;
		});
		signal.addEventListener('abort', abort, { once: true });
		try {
			const file = await filePromise;
			row.attached = true;
			row.checked = false;
			attachedNow.value++;
			done++;
			emit('attached', row.figure, file);
		} catch {
			// 理由はアップロードの側で出る。容量の不足などは次も同じになるので、続けない
			if (!signal.aborted) row.uploadError = i18n.ts.failedToUpload;
			break;
		} finally {
			row.upload = null;
			signal.removeEventListener('abort', abort);
		}
	}
	running.value = false;
	stopper.value = null;
	if (done === targets.length && !signal.aborted) {
		emit('done');
		dialog.value?.close();
	} else if (pressedStop) {
		// 「中止」は消えるので、続きから試せるように、入れ替わったボタンへ移す
		focusButton(runButton);
	}
}

function pressStop() {
	if (performance.now() - startedAt < STOP_GUARD) return;
	pressedStop = true;
	stop();
}

function stop() {
	stopper.value?.abort();
}

//#endregion

function close() {
	stop();
	dialog.value?.close();
}

onMounted(() => {
	void drawAll();
	if (props.redo) void run();
});

onUnmounted(() => {
	stop();
	closing.abort();
	for (const row of rows.value) {
		if (row.url != null) URL.revokeObjectURL(row.url);
	}
});
</script>

<style lang="scss" module>
.list {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.item {
	border-radius: 8px;
}

.row {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 10px 12px;
	cursor: pointer;

	&:has(:disabled) {
		cursor: default;
	}
}

.off {
	.name,
	.source,
	.thumbnail {
		opacity: 0.6;
	}
}

.check {
	flex-shrink: 0;
	width: 18px;
	height: 18px;
	margin: 0;
	accent-color: var(--MI_THEME-accent);
}

.thumbnail {
	display: flex;
	align-items: center;
	justify-content: center;
	flex-shrink: 0;
	width: 112px;
	height: 84px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	overflow: clip;
	font-size: 1.4em;
}

.image {
	width: 100%;
	height: 100%;
	object-fit: contain;
	// 図の画像の地は、どのテーマでも白
	background: #fff;
}

.body {
	display: flex;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
}

.name {
	overflow-wrap: anywhere;
}

.source {
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	overflow: hidden;
	font-family: Consolas, Monaco, Andale Mono, Ubuntu Mono, monospace;
	font-size: 85%;
	overflow-wrap: anywhere;
}

.state {
	font-size: 85%;
	opacity: 0.8;
}

.problem {
	color: var(--MI_THEME-warn);
	opacity: 1;
}

.footer {
	display: flex;
	align-items: center;
	gap: 12px;
}

.status {
	flex: 1;
	min-width: 0;
	font-size: 90%;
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

@container (max-width: 420px) {
	.thumbnail {
		width: 88px;
		height: 66px;
	}
}
</style>
