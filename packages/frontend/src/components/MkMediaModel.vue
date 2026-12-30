<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の STL を 3D で見る（Mech-Misskey で追加）。最初は帯だけで、押したときに three.js とファイルを読む -->
<template>
<div ref="rootEl" :class="$style.root">
	<button v-if="hide" class="_button" :class="$style.sensitive" type="button" @keydown.enter.stop @click="reveal">
		<span style="font-size: 1.6em;"><i class="ti ti-alert-triangle"></i></span>
		<b>{{ i18n.ts.sensitive }}</b>
		<span>{{ i18n.ts.clickToShow }}</span>
	</button>
	<template v-else>
		<div :class="$style.bar">
			<div :class="$style.file">
				<span :class="$style.icon"><i class="ti ti-cube-3d-sphere"></i></span>
				<b :class="$style.name" :title="media.name">{{ media.name }}</b>
				<span :class="$style.size">{{ bytes(media.size, 1) }}</span>
			</div>
			<div :class="$style.actions">
				<button v-if="state === 'idle' && !tooLarge" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="open">
					<i class="ti ti-eye"></i> {{ i18n.ts._mech._model.view3d }}
				</button>
				<button v-else-if="state === 'ready' || state === 'loading'" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="close">
					<i class="ti ti-x"></i> {{ i18n.ts._mech._model.close }}
				</button>
				<button v-if="!tooLarge" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="analyze">
					<i class="ti ti-calculator"></i> {{ i18n.ts._mech._cae3._file.analyze }}
				</button>
				<a :class="$style.action" :href="media.url" :title="media.name" :download="media.name" @keydown.enter.stop @click.stop>
					<i class="ti ti-download"></i>
				</a>
			</div>
		</div>
		<div v-if="tooLarge && state === 'idle'" :class="$style.note">
			{{ i18n.tsx._mech._model.tooLarge({ max: bytes(STL_MAX_BYTES) }) }}
		</div>
		<div v-if="state === 'error'" :class="$style.note">
			<i class="ti ti-alert-triangle"></i> {{ errorText }}
		</div>
		<div v-if="state === 'loading' || state === 'ready'" ref="stageEl" :class="$style.stage" @click.stop>
			<canvas ref="canvasEl" :class="$style.canvas"></canvas>
			<div v-if="state === 'loading'" :class="$style.loading">
				<MkLoading :em="true"/>
				<span>{{ i18n.ts._mech._model.loading }}</span>
			</div>
			<button v-if="state === 'ready'" class="_button" :class="$style.reset" type="button" :title="i18n.ts._mech._model.resetView" :aria-label="i18n.ts._mech._model.resetView" @keydown.enter.stop @click.stop="viewer?.reset()">
				<i class="ti ti-focus-centered"></i>
			</button>
		</div>
		<div v-if="state === 'ready' && info" :class="$style.info">
			{{ i18n.tsx._mech._model.triangles({ n: number(info.triangles) }) }} · {{ info.dimensions }}
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import type { StlViewer } from '@/utility/stl-viewer.js';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';
import number from '@/filters/number.js';
import { shouldHideFileByDefault, canRevealFile } from '@/utility/sensitive-file.js';
import { holdBandFocus } from '@/utility/media-band-focus.js';
import { cae3FileRef, putCae3Handoff } from '@/utility/cae3/handoff.js';
import { useRouter } from '@/router.js';
import { STL_MAX_BYTES, StlFormatError, StlTooLargeError, fetchWithLimit, formatDimensions } from '@/utility/stl.js';

const props = defineProps<{
	media: Misskey.entities.DriveFile;
}>();

const router = useRouter();
const hide = ref(shouldHideFileByDefault(props.media));
const rootEl = useTemplateRef('rootEl');
const tooLarge = computed(() => props.media.size > STL_MAX_BYTES);

const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const errorText = ref('');
const info = ref<{ triangles: number; dimensions: string } | null>(null);
const viewer = shallowRef<StlViewer | null>(null);

const stageEl = useTemplateRef('stageEl');
const canvasEl = useTemplateRef('canvasEl');

let abort: AbortController | null = null;

async function reveal() {
	const focusBand = holdBandFocus(rootEl.value);
	if (!(await canRevealFile(props.media))) return;
	hide.value = false;
	focusBand();
}

async function open() {
	if (tooLarge.value) return;
	state.value = 'loading';
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const [{ createStlViewer }, buffer] = await Promise.all([
			import('@/utility/stl-viewer.js'),
			fetchWithLimit(props.media.url, STL_MAX_BYTES, signal),
		]);
		if (signal.aborted) return;
		await nextTick();
		if (signal.aborted || canvasEl.value == null || stageEl.value == null) return;
		const accent = window.getComputedStyle(stageEl.value).getPropertyValue('--MI_THEME-accent');
		const v = createStlViewer(canvasEl.value, stageEl.value, buffer, accent);
		viewer.value = v;
		info.value = { triangles: v.triangles, dimensions: formatDimensions(v.size) };
		state.value = 'ready';
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMediaModel]', err);
		errorText.value = err instanceof StlTooLargeError
			? i18n.tsx._mech._model.tooLarge({ max: bytes(STL_MAX_BYTES) })
			: err instanceof StlFormatError
				? i18n.ts._mech._model.badFormat
				: i18n.ts._mech._model.loadFailed;
		disposeViewer();
		state.value = 'error';
	} finally {
		if (abort?.signal === signal) abort = null;
	}
}

function disposeViewer() {
	viewer.value?.dispose();
	viewer.value = null;
	info.value = null;
}

function close() {
	abort?.abort();
	abort = null;
	disposeViewer();
	state.value = 'idle';
}

/** 3 次元 CAE のページで開く。ファイルは、そのページが読む */
function analyze() {
	putCae3Handoff({ model: null, stls: [cae3FileRef(props.media)] });
	router.push('/mech-cae3', { query: { open: 'handoff' } });
}

onUnmounted(() => {
	close();
});
</script>

<style lang="scss" module>
.root {
	width: 100%;
	border-radius: 4px;
	margin-top: 4px;
	overflow: clip;
}

.sensitive {
	display: flex;
	width: 100%;
	align-items: center;
	gap: 4px;
	font-size: 12px;
	padding: 8px 12px;
	white-space: nowrap;
	background: #111;
	color: #fff;
	cursor: pointer;
}

/* 狭いときは、ボタンを次の行に送る（名前が消えたり、ボタンが欠けたりしないように） */
.bar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 8px;
	font-size: 12px;
	padding: 8px 12px;
	white-space: nowrap;
}

.file {
	display: flex;
	flex: 1 1 130px;
	align-items: center;
	gap: 8px;
	min-width: 0;
}

.actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	align-items: center;
	gap: 4px 8px;
	margin-left: auto;
}

.icon {
	flex-shrink: 0;
	font-size: 1.6em;
}

.name {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}

.size {
	flex-shrink: 0;
	opacity: 0.7;
}

.action {
	flex-shrink: 0;
	padding: 4px 8px;
	border-radius: 6px;
	color: var(--MI_THEME-accent);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
		text-decoration: none;
	}
}

.note {
	font-size: 12px;
	padding: 0 12px 8px;
	opacity: 0.8;
	white-space: normal;
}

.stage {
	position: relative;
	width: 100%;
	aspect-ratio: 4 / 3;
	max-height: min(420px, 60vh);
	border-radius: 8px;
	background: color(from var(--MI_THEME-fg) srgb r g b / 0.05);
	overflow: hidden;
}

.canvas {
	display: block;
	width: 100%;
	height: 100%;
	// 指でなぞったときに画面ごと動かないように（OrbitControls も付けるが、付く前に触られたときのため）
	touch-action: none;
}

.loading {
	position: absolute;
	inset: 0;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 4px;
	font-size: 12px;
	opacity: 0.8;
}

.reset {
	position: absolute;
	right: 8px;
	bottom: 8px;
	padding: 6px 8px;
	border-radius: 6px;
	background: color(from var(--MI_THEME-panel) srgb r g b / 0.8);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.info {
	font-size: 12px;
	padding: 4px 12px 8px;
	opacity: 0.7;
}
</style>
