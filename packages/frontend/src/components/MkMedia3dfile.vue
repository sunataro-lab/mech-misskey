<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の GLB・3MF を 3D で見る（Mech-Misskey で追加。mech.16）。最初は帯だけで、押したときに three.js とファイルを読む。形は MkMediaModel.vue（STL）に合わせる -->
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
				<button v-if="(state === 'idle' || state === 'error') && !tooLarge" ref="toggleEl" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="open">
					<i class="ti ti-eye"></i> {{ i18n.ts._mech._model.view3d }}
				</button>
				<button v-else-if="state === 'ready' || state === 'loading'" ref="toggleEl" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="close">
					<i class="ti ti-x"></i> {{ i18n.ts._mech._model.close }}
				</button>
				<a :class="$style.action" :href="media.url" :title="media.name" :download="media.name" @keydown.enter.stop @click.stop>
					<i class="ti ti-download"></i>
				</a>
			</div>
		</div>
		<div v-if="tooLarge && state === 'idle'" :class="$style.note">
			{{ i18n.tsx._mech._model.tooLarge({ max: bytes(maxBytes) }) }}
		</div>
		<div v-if="state === 'error'" :class="$style.note" role="alert">
			<i class="ti ti-alert-triangle"></i> {{ errorText }}
		</div>
		<div v-if="state === 'loading' || state === 'ready'" ref="stageEl" :class="$style.stage" @click.stop>
			<canvas
				ref="canvasEl"
				:class="$style.canvas"
				:tabindex="state === 'ready' ? 0 : undefined"
				role="application"
				:aria-label="ariaLabel"
				:aria-roledescription="i18n.ts._mech._view3d.roleDescription"
				aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + - Home"
				@keydown.enter.stop
				@keydown="onKey"
			></canvas>
			<div v-if="state === 'loading'" :class="$style.loading">
				<MkLoading :em="true"/>
				<span>{{ progress == null ? i18n.ts._mech._model.loading : i18n.tsx._mech._file3d.reading({ p: Math.floor(progress * 100) }) }}</span>
			</div>
			<button v-if="state === 'ready'" class="_button" :class="$style.reset" type="button" :title="i18n.ts._mech._model.resetView" :aria-label="i18n.ts._mech._model.resetView" @keydown.enter.stop @click.stop="viewer?.reset()">
				<i class="ti ti-focus-centered"></i>
			</button>
		</div>
		<div v-if="state === 'ready' && info != null" :class="$style.info">
			<div>{{ i18n.tsx._mech._model.triangles({ n: number(info.triangles) }) }} · {{ i18n.tsx._mech._file3d.size({ size: info.dimensions }) }}</div>
			<div v-if="info.skipped">{{ isGlb ? i18n.ts._mech._file3d.skippedGlb : i18n.ts._mech._file3d.skipped3mf }}</div>
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onDeactivated, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import type { MeshViewer } from '@/utility/stl-viewer.js';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';
import number from '@/filters/number.js';
import { shouldHideFileByDefault, canRevealFile } from '@/utility/sensitive-file.js';
import { holdBandFocus } from '@/utility/media-band-focus.js';
import { StlTooLargeError, fetchWithLimit, formatDimensions } from '@/utility/stl.js';
import { MeshFileError } from '@/utility/mesh-file.js';
import { GLB_MAX_BYTES, THREEMF_MAX_BYTES, isGlbFile } from '@/utility/preview-kind.js';
import { FileSlicer, PREVIEW_TIME_LIMIT_MS, PreviewTimeoutError } from '@/utility/preview-slicer.js';

const props = defineProps<{
	media: Misskey.entities.DriveFile;
}>();

/** キー 1 回で回す角度 [rad]（10°） */
const KEY_ANGLE = Math.PI / 18;
const KEY_ZOOM = 1.2;

const isGlb = computed(() => isGlbFile(props.media));
const maxBytes = computed(() => isGlb.value ? GLB_MAX_BYTES : THREEMF_MAX_BYTES);
const hide = ref(shouldHideFileByDefault(props.media));
const rootEl = useTemplateRef('rootEl');
const tooLarge = computed(() => props.media.size > maxBytes.value);

const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const errorText = ref('');
/** 読み取りの進み具合（0〜1）。ファイルを取っている間は null */
const progress = ref<number | null>(null);
const info = ref<{ triangles: number; dimensions: string; skipped: boolean } | null>(null);
const viewer = shallowRef<MeshViewer | null>(null);

const stageEl = useTemplateRef('stageEl');
const canvasEl = useTemplateRef('canvasEl');
const toggleEl = useTemplateRef('toggleEl');

const ariaLabel = computed(() => info.value == null
	? i18n.ts._mech._model.loading
	: i18n.tsx._mech._file3d.view({ name: props.media.name, n: number(info.value.triangles) }));

let abort: AbortController | null = null;

/** 状態を変える。「見る」と「閉じる」のボタンが入れ替わるときは、フォーカスを代わりのボタンへ移す */
function setState(next: typeof state.value) {
	const focused = toggleEl.value != null && window.document.activeElement === toggleEl.value;
	state.value = next;
	if (focused) nextTick(() => toggleEl.value?.focus({ preventScroll: true }));
}

async function reveal() {
	const focusBand = holdBandFocus(rootEl.value);
	if (!(await canRevealFile(props.media))) return;
	hide.value = false;
	focusBand();
}

class NoWebglError extends Error {}

async function open() {
	if (tooLarge.value) return;
	setState('loading');
	progress.value = null;
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const [{ createMeshViewer }, read, buffer] = await Promise.all([
			import('@/utility/stl-viewer.js'),
			isGlb.value ? import('@/utility/glb.js').then(m => m.readGlb) : import('@/utility/threemf.js').then(m => m.read3mf),
			fetchWithLimit(props.media.url, maxBytes.value, signal),
		]);
		if (signal.aborted) return;
		progress.value = 0;
		const slicer = new FileSlicer({ signal, onProgress: p => { progress.value = p; } });
		const mesh = await read(buffer, slicer);
		await nextTick();
		if (signal.aborted || canvasEl.value == null || stageEl.value == null) return;
		const accent = window.getComputedStyle(stageEl.value).getPropertyValue('--MI_THEME-accent');
		try {
			viewer.value = createMeshViewer(canvasEl.value, stageEl.value, mesh, accent);
		} catch (err) {
			throw new NoWebglError('cannot create a viewer', { cause: err });
		}
		info.value = { triangles: mesh.triangles, dimensions: formatDimensions(mesh.size), skipped: mesh.skipped };
		setState('ready');
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMedia3dfile]', err);
		errorText.value = errorTextOf(err);
		disposeViewer();
		setState('error');
	} finally {
		// 閉じてすぐ開き直したときは、新しい読み取りの AbortController を消さない
		if (abort?.signal === signal) abort = null;
	}
}

function errorTextOf(err: unknown): string {
	if (err instanceof StlTooLargeError) return i18n.tsx._mech._model.tooLarge({ max: bytes(maxBytes.value) });
	if (err instanceof PreviewTimeoutError) return i18n.tsx._mech._file3d.timeout({ s: PREVIEW_TIME_LIMIT_MS / 1000 });
	if (err instanceof NoWebglError) return i18n.ts._mech._file3d.noWebgl;
	if (!(err instanceof MeshFileError)) return i18n.ts._mech._model.loadFailed;
	switch (err.limit) {
		case 'triangles': return i18n.tsx._mech._file3d.limitTriangles({ max: number(err.max) });
		case 'placements': return i18n.tsx._mech._file3d.limitPlacements({ max: number(err.max) });
		case 'draws': return i18n.tsx._mech._file3d.limitDraws({ max: number(err.max) });
		case 'nodes': return i18n.tsx._mech._file3d.limitNodes({ max: number(err.max) });
		case 'depth': return i18n.tsx._mech._file3d.limitDepth({ max: number(err.max) });
		case 'entries': return i18n.tsx._mech._file3d.limitEntries({ max: number(err.max) });
		case 'json': return i18n.tsx._mech._file3d.limitJson({ max: bytes(err.max) });
		case 'unpacked': return i18n.tsx._mech._file3d.limitUnpacked({ max: bytes(err.max) });
	}
	switch (err.reason) {
		case 'empty': return i18n.ts._mech._file3d.empty;
		case 'external': return i18n.ts._mech._file3d.external;
		case 'unsupported': return i18n.ts._mech._file3d.unsupported;
		case 'split': return i18n.ts._mech._file3d.split;
		case 'encrypted': return i18n.ts._mech._file3d.encrypted;
		case 'coord': return i18n.ts._mech._file3d.coord;
		default: return i18n.ts._mech._file3d.broken;
	}
}

function onKey(ev: KeyboardEvent) {
	const v = viewer.value;
	if (v == null || ev.ctrlKey || ev.altKey || ev.metaKey) return;
	switch (ev.key) {
		case 'ArrowLeft': v.rotate(-KEY_ANGLE, 0); break;
		case 'ArrowRight': v.rotate(KEY_ANGLE, 0); break;
		case 'ArrowUp': v.rotate(0, KEY_ANGLE); break;
		case 'ArrowDown': v.rotate(0, -KEY_ANGLE); break;
		case '+':
		case '=': v.zoom(1 / KEY_ZOOM); break;
		case '-': v.zoom(KEY_ZOOM); break;
		case 'Home': v.reset(); break;
		default: return;
	}
	ev.preventDefault();
	ev.stopPropagation();
}

function disposeViewer() {
	viewer.value?.dispose();
	viewer.value = null;
	info.value = null;
	progress.value = null;
}

function close() {
	// 読み取りの途中なら止める（区切りごとに signal を見る）
	abort?.abort();
	abort = null;
	disposeViewer();
	setState('idle');
}

onDeactivated(() => {
	if (state.value === 'loading') close();
});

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

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-accent);
		outline-offset: -2px;
	}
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
	white-space: normal;
}
</style>
