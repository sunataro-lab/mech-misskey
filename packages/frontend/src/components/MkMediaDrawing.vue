<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の図面（.dxf と Gerber）を見る（Mech-Misskey で追加。mech.16）。最初は帯だけで、押したときに読み取りの処理とファイルを読む -->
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
				<span :class="$style.icon"><i :class="isDxf ? 'ti ti-ruler-2' : 'ti ti-cpu'"></i></span>
				<b :class="$style.name" :title="media.name">{{ media.name }}</b>
				<span :class="$style.size">{{ bytes(media.size, 1) }}</span>
			</div>
			<div :class="$style.actions">
				<button v-if="(state === 'idle' || state === 'error') && !tooLarge" ref="toggleEl" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="open">
					<i class="ti ti-eye"></i> {{ i18n.ts._mech._drawing.view }}
				</button>
				<button v-else-if="state === 'ready' || state === 'loading'" ref="toggleEl" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="close">
					<i class="ti ti-x"></i> {{ i18n.ts._mech._model.close }}
				</button>
				<a :class="$style.action" :href="media.url" :title="media.name" :aria-label="i18n.ts.download" :download="media.name" @keydown.enter.stop @click.stop>
					<i class="ti ti-download"></i>
				</a>
			</div>
		</div>
		<div v-if="tooLarge && state === 'idle'" :class="$style.note">
			{{ i18n.tsx._mech._drawing.tooLarge({ max: bytes(maxBytes) }) }}
		</div>
		<div v-if="state === 'error'" :class="$style.note" role="alert">
			<i class="ti ti-alert-triangle"></i> {{ errorText }}
		</div>
		<template v-if="state === 'loading' || state === 'ready'">
			<div ref="stageEl" :class="$style.stage" @click.stop>
				<canvas
					ref="canvasEl"
					:class="[$style.canvas, { [$style.zoomed]: zoomed }]"
					role="application"
					:tabindex="state === 'ready' ? 0 : undefined"
					:aria-label="ariaLabel"
					:aria-describedby="state === 'ready' ? `${uid}-how` : undefined"
					aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + - 0 Home"
					@keydown.enter.stop
					@keydown="onKey"
				></canvas>
				<div v-if="state === 'loading'" :class="$style.loading">
					<MkLoading :em="true"/>
					<span v-if="progress == null">{{ i18n.ts._mech._model.loading }}</span>
					<span v-else>{{ i18n.tsx._mech._drawing.reading({ p: Math.floor(progress * 100) }) }}</span>
				</div>
				<div v-if="state === 'ready' && painting != null" :class="$style.painting">{{ i18n.tsx._mech._drawing.painting({ p: Math.floor(painting * 100) }) }}</div>
				<div v-if="state === 'ready'" :class="$style.tools">
					<button class="_button" :class="$style.tool" type="button" :title="i18n.ts._mech._drawing.zoomIn" :aria-label="i18n.ts._mech._drawing.zoomIn" @keydown.enter.stop @click.stop="view?.zoom(DRAWING_ZOOM_STEP)"><i class="ti ti-plus"></i></button>
					<button class="_button" :class="$style.tool" type="button" :title="i18n.ts._mech._drawing.zoomOut" :aria-label="i18n.ts._mech._drawing.zoomOut" @keydown.enter.stop @click.stop="view?.zoom(1 / DRAWING_ZOOM_STEP)"><i class="ti ti-minus"></i></button>
					<button class="_button" :class="$style.tool" type="button" :title="i18n.ts._mech._drawing.fit" :aria-label="i18n.ts._mech._drawing.fit" @keydown.enter.stop @click.stop="view?.fit()"><i class="ti ti-focus-centered"></i></button>
				</div>
			</div>
			<div v-if="state === 'ready'" :class="$style.info" @click.stop>
				<span v-if="size != null"><b>{{ size }}</b></span>
				<div v-if="layers.length > 0" :class="$style.layers">
					<button class="_button" :class="$style.layersHead" type="button" :aria-expanded="layersOpen" :aria-controls="layersOpen ? `${uid}-layers` : undefined" @keydown.enter.stop @click.stop="layersOpen = !layersOpen">
						<i :class="layersOpen ? 'ti ti-chevron-down' : 'ti ti-chevron-right'"></i> <i class="ti ti-stack-2"></i> {{ i18n.tsx._mech._drawing.layers({ n: number(shownCount), total: number(layers.length) }) }}
					</button>
					<div v-if="layersOpen" :id="`${uid}-layers`" :class="$style.layersBody">
						<div :class="$style.layersTools">
							<button class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="showAll(true)">{{ i18n.ts._mech._drawing.showAll }}</button>
							<button class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="showAll(false)">{{ i18n.ts._mech._drawing.hideAll }}</button>
						</div>
						<div :class="$style.layersList">
							<label v-for="l in layers.slice(0, MAX_LISTED_LAYERS)" :key="l.index" :class="$style.layer">
								<input type="checkbox" :checked="visible[l.index]" @keydown.enter.stop @change="toggleLayer(l.index)">
								<span :class="$style.swatch" :style="{ background: l.css }"></span>
								<span :class="$style.layerName" :title="l.name">{{ l.name }}</span>
								<span :class="$style.layerCount">{{ number(l.count) }}</span>
							</label>
						</div>
						<span v-if="layers.length > MAX_LISTED_LAYERS">{{ i18n.tsx._mech._drawing.moreLayers({ n: number(layers.length - MAX_LISTED_LAYERS) }) }}</span>
					</div>
				</div>
				<span v-for="(n, i) in paintNotes" :key="`paint-${i}`" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ n.text }}</span>
				<span v-for="(n, i) in notes" :key="i" :class="{ [$style.warn]: n.warn }"><i v-if="n.warn" class="ti ti-alert-triangle"></i> {{ n.text }}</span>
				<span :id="`${uid}-how`">{{ i18n.ts._mech._drawing.howTo }}</span>
			</div>
		</template>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onUnmounted, ref, shallowRef, useId, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import type { DxfDrawing } from '@/utility/dxf-geom.js';
import type { DrawingNote } from '@/utility/drawing-text.js';
import type { PaintResult } from '@/utility/drawing-paint.js';
import type { DrawingView, Rgb } from '@/utility/drawing-view.js';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';
import number from '@/filters/number.js';
import { themeManager } from '@/theme.js';
import { shouldHideFileByDefault, canRevealFile } from '@/utility/sensitive-file.js';
import { holdBandFocus } from '@/utility/media-band-focus.js';
import { StlTooLargeError, fetchWithLimit } from '@/utility/stl.js';
import { DXF_MAX_BYTES, GERBER_MAX_BYTES, checkDrawingText, runStepper } from '@/utility/drawing-file.js';
import { DRAWING_ZOOM_STEP, blendCssColors, createDrawingView, readableColor } from '@/utility/drawing-view.js';
import { isDxfFile } from '@/utility/preview-kind.js';

/** 一覧に出すレイヤーの数の上限 */
const MAX_LISTED_LAYERS = 200;
/** 全体の大きさを 1 としたときの、いちばん大きい表示。Gerber の塗りは大きすぎる座標で崩れるので小さめにする */
const MAX_ZOOM_DXF = 100000;
const MAX_ZOOM_GERBER = 5000;

const props = defineProps<{
	media: Misskey.entities.DriveFile;
}>();

const uid = useId();
const isDxf = computed(() => isDxfFile(props.media));
const maxBytes = computed(() => isDxf.value ? DXF_MAX_BYTES : GERBER_MAX_BYTES);
const hide = ref(shouldHideFileByDefault(props.media));
const rootEl = useTemplateRef('rootEl');
const tooLarge = computed(() => props.media.size > maxBytes.value);

const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const errorText = ref('');
/** 読み取りの進み具合（0〜1）。ファイルを取っている間は null */
const progress = ref<number | null>(null);
const zoomed = ref(false);
const view = shallowRef<DrawingView | null>(null);
const size = ref<string | null>(null);
const notes = shallowRef<DrawingNote[]>([]);
/** 描くのに時間が掛かっている間の進み具合（0〜1）。ふだんは null */
const painting = ref<number | null>(null);
/** 描く途中で止めたときなどの知らせ。描き直すたびに変わる */
const paintNotes = shallowRef<DrawingNote[]>([]);
const layersOpen = ref(false);
const layers = shallowRef<{ index: number; name: string; count: number; css: string }[]>([]);
const visible = ref<boolean[]>([]);
const shownCount = computed(() => layers.value.filter(l => visible.value[l.index]).length);

const stageEl = useTemplateRef('stageEl');
const canvasEl = useTemplateRef('canvasEl');
const toggleEl = useTemplateRef('toggleEl');

/** 開いてから閉じるまでの処理を止めるもの */
let abort: AbortController | null = null;
/** レイヤーの表示が変わったとき */
let onLayers: (() => void) | null = null;
/** テーマが変わったとき */
let onTheme: (() => void) | null = null;

class NothingToDraw extends Error {}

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

const rgbCss = (c: Rgb) => `rgb(${c.join(' ')})`;

/** いまのテーマの、図の背景・文字・アクセントの色 */
function themeColors(el: HTMLElement): { bg: Rgb; fg: Rgb; accent: Rgb } {
	const style = window.getComputedStyle(el);
	const panel = style.getPropertyValue('--MI_THEME-panel');
	return {
		bg: blendCssColors(panel, style.backgroundColor),
		fg: blendCssColors(panel, style.getPropertyValue('--MI_THEME-fg')),
		accent: blendCssColors(panel, style.getPropertyValue('--MI_THEME-accent')),
	};
}

/** 図の表示と描画の様子を、画面に出す */
function viewEvents(paintedNotes: (result: PaintResult) => DrawingNote[], signal: AbortSignal) {
	return {
		onZoomedChange: (z: boolean) => { zoomed.value = z; },
		onProgress: (p: number | null) => { painting.value = p; },
		onPainted: (result: PaintResult) => { paintNotes.value = paintedNotes(result); },
		onError: (err: unknown) => { fail(err, signal); },
	};
}

async function openDxf(text: string, signal: AbortSignal): Promise<void> {
	const [{ parseDxf }, { dxfUnit, paintDxf, placeDxf, visibleBounds, DXF_FOREGROUND }, { dxfNotes, paintedNotes, sizeText }] = await Promise.all([
		import('@/utility/dxf.js'),
		import('@/utility/dxf-geom.js'),
		import('@/utility/drawing-text.js'),
	]);
	const read = function* () {
		return yield* placeDxf(yield* parseDxf(text));
	};
	const drawing: DxfDrawing | null = await runStepper(read(), { signal, onProgress: (p) => { progress.value = p; } });
	if (drawing == null) return;
	await nextTick();
	const canvas = canvasEl.value;
	const stage = stageEl.value;
	if (signal.aborted || canvas == null || stage == null) return;

	let css = new Map<number, string>();
	let colors = themeColors(stage);
	const colorOf = (c: number): string => {
		let s = css.get(c);
		if (s == null) {
			s = rgbCss(c === DXF_FOREGROUND ? colors.fg : readableColor([c >> 16, (c >> 8) & 255, c & 255], colors.bg, colors.fg));
			css.set(c, s);
		}
		return s;
	};
	const listLayers = () => {
		const collator = new Intl.Collator(undefined, { numeric: true });
		layers.value = drawing.layers
			.map((l, index) => ({ index, name: l.name, count: l.count, css: colorOf(l.color) }))
			.filter(l => l.count > 0)
			.sort((a, b) => collator.compare(a.name, b.name));
	};
	visible.value = drawing.layers.map(l => l.visible);
	listLayers();
	// 初めから全部のレイヤーが隠れている図は、隠れたまま全体の位置で開く
	const all = drawing.layers.map(() => true);
	const boundsNow = () => visibleBounds(drawing, visible.value) ?? visibleBounds(drawing, all);
	const start = boundsNow();
	if (start == null) throw new NothingToDraw();
	const showSize = () => {
		const b = visibleBounds(drawing, visible.value, false);
		size.value = b == null ? null : sizeText(b, dxfUnit(drawing.units));
	};
	showSize();
	notes.value = dxfNotes(drawing);
	view.value = createDrawingView(canvas, stage, {
		bounds: start,
		maxZoom: MAX_ZOOM_DXF,
		paint: (ctx, t) => paintDxf(ctx, t, drawing, visible.value, colorOf),
		...viewEvents(paintedNotes, signal),
	});
	onLayers = () => {
		view.value?.setBounds(boundsNow() ?? start);
		showSize();
	};
	onTheme = () => {
		css = new Map();
		colors = themeColors(stage);
		listLayers();
		view.value?.redraw();
	};
}

async function openGerber(text: string, signal: AbortSignal): Promise<void> {
	const [{ paintGerber, parseGerber }, { gerberNotes, gerberNothingText, paintedNotes, sizeText }] = await Promise.all([
		import('@/utility/gerber.js'),
		import('@/utility/drawing-text.js'),
	]);
	const drawing = await runStepper(parseGerber(text), { signal, onProgress: (p) => { progress.value = p; } });
	if (drawing == null) return;
	if (drawing.bounds.minX > drawing.bounds.maxX) throw new NothingToDraw(gerberNothingText(drawing));
	await nextTick();
	const canvas = canvasEl.value;
	const stage = stageEl.value;
	if (signal.aborted || canvas == null || stage == null) return;
	const pick = () => {
		const c = themeColors(stage);
		return rgbCss(readableColor(c.accent, c.bg, c.fg));
	};
	let color = pick();
	size.value = sizeText(drawing.bounds, 'mm');
	notes.value = gerberNotes(drawing);
	view.value = createDrawingView(canvas, stage, {
		bounds: drawing.bounds,
		maxZoom: MAX_ZOOM_GERBER,
		paint: (ctx, t) => paintGerber(ctx, t, drawing, color),
		...viewEvents(paintedNotes, signal),
	});
	onTheme = () => {
		color = pick();
		view.value?.redraw();
	};
}

async function open() {
	if (tooLarge.value) return;
	setState('loading');
	progress.value = null;
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const data = new Uint8Array(await fetchWithLimit(props.media.url, maxBytes.value, signal));
		if (signal.aborted) return;
		checkDrawingText(data);
		progress.value = 0;
		if (isDxf.value) {
			const { decodeDxf } = await import('@/utility/dxf-text.js');
			await openDxf(decodeDxf(data), signal);
		} else {
			await openGerber(new TextDecoder('utf-8').decode(data), signal);
		}
		if (signal.aborted || view.value == null) return;
		setState('ready');
	} catch (err) {
		await fail(err, signal);
	}
}

async function fail(err: unknown, signal: AbortSignal) {
	if (signal.aborted) return;
	console.warn('[MkMediaDrawing]', err);
	const { drawingErrorText } = await import('@/utility/drawing-text.js').catch(() => ({ drawingErrorText: () => null }));
	if (signal.aborted) return;
	disposeView();
	errorText.value = err instanceof StlTooLargeError
		? i18n.tsx._mech._drawing.tooLarge({ max: bytes(maxBytes.value) })
		: err instanceof NothingToDraw
			? err.message || i18n.ts._mech._drawing.dxfEmpty
			: drawingErrorText(err) ?? i18n.ts._mech._model.loadFailed;
	setState('error');
}

function disposeView() {
	view.value?.dispose();
	view.value = null;
	onLayers = null;
	onTheme = null;
	layers.value = [];
	visible.value = [];
	notes.value = [];
	painting.value = null;
	paintNotes.value = [];
	size.value = null;
	progress.value = null;
	zoomed.value = false;
	layersOpen.value = false;
}

function close() {
	// 読み取りの途中なら止める（区切りごとに signal を見る）
	abort?.abort();
	abort = null;
	disposeView();
	setState('idle');
}

function toggleLayer(index: number) {
	visible.value = visible.value.map((v, i) => i === index ? !v : v);
	onLayers?.();
}

function showAll(v: boolean) {
	visible.value = visible.value.map(() => v);
	onLayers?.();
}

function onKey(ev: KeyboardEvent) {
	if (view.value?.key(ev)) {
		ev.preventDefault();
		ev.stopPropagation();
	}
}

const themeChanged = () => onTheme?.();
themeManager.on('themeChanged', themeChanged);

// 読み取りの途中で画面を離れたら止める。開き終わった図は、戻ったときにそのまま見られる
onDeactivated(() => {
	if (state.value === 'loading') close();
	else view.value?.pause();
});

onActivated(() => {
	view.value?.resume();
});

onUnmounted(() => {
	themeManager.off('themeChanged', themeChanged);
	close();
});

const ariaLabel = computed(() => {
	if (state.value !== 'ready') return i18n.ts._mech._model.loading;
	const name = isDxf.value ? i18n.ts._mech._drawing.labelDxf : i18n.ts._mech._drawing.labelGerber;
	return size.value == null ? name : `${name} ${size.value}`;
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
	max-height: min(480px, 60vh);
	border-radius: 8px;
	background: color(from var(--MI_THEME-fg) srgb r g b / 0.05);
	overflow: hidden;
}

.canvas {
	display: block;
	width: 100%;
	height: 100%;
	cursor: grab;
	user-select: none;
	// 全体が見えている間は、縦のスワイプをページのスクロールに残す
	touch-action: pan-y;

	&:active {
		cursor: grabbing;
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: -2px;
		border-radius: 8px;
	}
}

.zoomed {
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

.painting {
	position: absolute;
	left: 8px;
	top: 8px;
	padding: 2px 8px;
	border-radius: 6px;
	background: color(from var(--MI_THEME-panel) srgb r g b / 0.8);
	font-size: 12px;
	pointer-events: none;
}

.tools {
	position: absolute;
	right: 8px;
	bottom: 8px;
	display: flex;
	gap: 4px;
}

.tool {
	width: 32px;
	height: 32px;
	border-radius: 6px;
	background: color(from var(--MI_THEME-panel) srgb r g b / 0.8);
	touch-action: manipulation;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.info {
	display: flex;
	flex-direction: column;
	gap: 2px;
	font-size: 12px;
	padding: 4px 12px 8px;
	white-space: normal;
	overflow-wrap: anywhere;

	> span {
		opacity: 0.8;
	}
}

.layersHead {
	padding: 4px 0;
	font-size: 12px;
}

.layersBody {
	padding: 4px 8px 8px;
	border-left: solid 2px var(--MI_THEME-divider);
}

.layersTools {
	display: flex;
	gap: 4px;
}

.layersList {
	max-height: 180px;
	overflow: auto;
	overscroll-behavior: contain;
}

.layer {
	display: flex;
	align-items: center;
	gap: 6px;
	padding: 3px 8px;
	cursor: pointer;

	> input {
		flex-shrink: 0;
		margin: 0;
		accent-color: var(--MI_THEME-accent);
	}
}

.swatch {
	flex-shrink: 0;
	width: 10px;
	height: 10px;
	border-radius: 2px;
}

.layerName {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.layerCount {
	margin-left: auto;
	opacity: 0.6;
	font-variant-numeric: tabular-nums;
}

.warn {
	color: var(--MI_THEME-warn);
}
</style>
