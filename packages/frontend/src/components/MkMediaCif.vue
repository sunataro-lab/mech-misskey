<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の結晶構造（.cif）を 3D で見る（Mech-Misskey で追加）。最初は帯だけで、押したときに three.js と読み取りの処理とファイルを読む。形は MkMedia3dfile.vue に合わせる -->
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
				<span :class="$style.icon"><i class="ti ti-atom-2"></i></span>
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
				<a :class="$style.action" :href="media.url" :title="media.name" :aria-label="i18n.ts.download" :download="media.name" @keydown.enter.stop @click.stop>
					<i class="ti ti-download"></i>
				</a>
			</div>
		</div>
		<div v-if="tooLarge && state === 'idle'" :class="$style.note">
			{{ i18n.tsx._mech._model.tooLarge({ max: bytes(CIF_MAX_BYTES) }) }}
		</div>
		<div v-if="state === 'error'" :class="$style.note" role="alert">
			<i class="ti ti-alert-triangle"></i> {{ errorText }}
		</div>
		<div v-if="state === 'ready' && crystal != null && crystal.symmetry !== 'ok'" :class="$style.lacking" role="alert" @click.stop>
			<i class="ti ti-alert-triangle"></i> {{ crystal.symmetry === 'lacking' ? i18n.ts._mech._cif.lacking : i18n.ts._mech._cif.unknownSymmetry }}
		</div>
		<div v-if="state === 'ready' && noWebgl" :class="$style.note">
			<i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._file3d.noWebgl }}
		</div>
		<div v-if="state === 'loading' || (state === 'ready' && !noWebgl)" ref="stageEl" :class="$style.stage" @click.stop>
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
		<div v-if="state === 'ready' && !noWebgl" :class="$style.tools" @click.stop>
			<div :class="$style.choices" role="group" :aria-label="i18n.ts._mech._cif.repeat">
				<span>{{ i18n.ts._mech._cif.repeat }}</span>
				<button v-for="n in CIF_REPEATS" :key="n" class="_button" :class="[$style.choice, { [$style.active]: asked === n }]" type="button" :aria-pressed="asked === n" @keydown.enter.stop @click.stop="setRepeat(n)">{{ cube(n) }}</button>
			</div>
			<div :class="$style.choices" role="group" :aria-label="i18n.ts._mech._cif.style">
				<button v-for="s in STYLES" :key="s" class="_button" :class="[$style.choice, { [$style.active]: look === s }]" type="button" :aria-pressed="look === s" @keydown.enter.stop @click.stop="setLook(s)">{{ s === 'ball' ? i18n.ts._mech._cif.ball : i18n.ts._mech._cif.space }}</button>
			</div>
		</div>
		<div v-if="state === 'ready' && crystal != null" :class="$style.info" @click.stop>
			<div v-if="crystal.formula != null">{{ i18n.tsx._mech._cif.formula({ formula: crystal.formula }) }}</div>
			<div v-if="crystal.spaceGroup != null">{{ i18n.tsx._mech._cif.spaceGroup({ name: crystal.spaceGroup }) }}<template v-if="crystal.spaceGroupNumber != null"> (No. {{ crystal.spaceGroupNumber }})</template></div>
			<div v-else-if="crystal.spaceGroupNumber != null">{{ i18n.tsx._mech._cif.spaceGroup({ name: `No. ${crystal.spaceGroupNumber}` }) }}</div>
			<div>{{ i18n.tsx._mech._cif.lengths({ a: crystal.cellText[0], b: crystal.cellText[1], c: crystal.cellText[2] }) }}</div>
			<div>{{ i18n.tsx._mech._cif.angles({ alpha: crystal.cellText[3], beta: crystal.cellText[4], gamma: crystal.cellText[5] }) }}</div>
			<div>{{ i18n.tsx._mech._cif.atoms({ n: number(crystal.drawn.length) }) }}<template v-if="model != null && !noWebgl"> · {{ i18n.tsx._mech._cif.drawn({ atoms: number(model.elementIndex.length), bonds: number(model.bonds.length / 2) }) }}</template></div>
			<ul :class="$style.elements" :aria-label="i18n.ts._mech._cif.elements">
				<li v-for="e in crystal.elements" :key="e.element.symbol" :class="$style.element">
					<span :class="$style.swatch" :style="{ background: e.element.color }"></span>
					<span><b>{{ e.element.symbol === '?' ? i18n.ts.unknown : e.element.symbol }}</b> {{ number(e.count) }}</span>
				</li>
			</ul>
			<template v-if="!noWebgl">
				<div v-if="rebuildError !== ''" :class="$style.warn" role="alert"><i class="ti ti-alert-triangle"></i> {{ rebuildError }}</div>
				<div v-if="model != null && model.repeat < asked" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._cif.reduced({ repeat: cube(model.repeat), atoms: number(CIF_MAX_ATOMS), bonds: number(CIF_MAX_BONDS) }) }}</div>
				<div v-if="model != null && !model.edges" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._cif.noEdges }}</div>
			</template>
			<div v-if="crystal.partial > 0" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._cif.partial({ n: number(crystal.partial) }) }}</div>
			<div v-if="crystal.skipped > 0" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._cif.skipped({ n: number(crystal.skipped) }) }}</div>
			<div v-if="!noWebgl" :class="$style.sub">{{ look === 'ball' ? i18n.ts._mech._cif.bondNote : i18n.ts._mech._cif.spaceNote }}</div>
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onDeactivated, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import type { CifCrystal, CrystalModel } from '@/utility/cif.js';
import type { CrystalStyle, CrystalViewer } from '@/utility/crystal-viewer.js';
import type { CifRepeat } from '@/utility/cif-limits.js';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';
import number from '@/filters/number.js';
import { themeManager } from '@/theme.js';
import { shouldHideFileByDefault, canRevealFile } from '@/utility/sensitive-file.js';
import { holdBandFocus } from '@/utility/media-band-focus.js';
import { StlTooLargeError, fetchWithLimit } from '@/utility/stl.js';
import { CIF_MAX_ATOMS, CIF_MAX_BONDS, CIF_MAX_BYTES, CIF_REPEATS, CifError } from '@/utility/cif-limits.js';
import { FileSlicer, PREVIEW_TIME_LIMIT_MS, PreviewTimeoutError } from '@/utility/preview-slicer.js';

const props = defineProps<{
	media: Misskey.entities.DriveFile;
}>();

/** キー 1 回で回す角度 [rad]（10°） */
const KEY_ANGLE = Math.PI / 18;
const KEY_ZOOM = 1.2;
const STYLES: CrystalStyle[] = ['ball', 'space'];

const hide = ref(shouldHideFileByDefault(props.media));
const rootEl = useTemplateRef('rootEl');
const tooLarge = computed(() => props.media.size > CIF_MAX_BYTES);

const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const errorText = ref('');
/** 読み取りの進み具合（0〜1）。ファイルを取っている間は null */
const progress = ref<number | null>(null);
const crystal = shallowRef<CifCrystal | null>(null);
const model = shallowRef<CrystalModel | null>(null);
const viewer = shallowRef<CrystalViewer | null>(null);
/** 3D を描けない端末。格子定数や元素の一覧だけを出す */
const noWebgl = ref(false);
/** 選んだ繰り返しの数 */
const asked = ref<CifRepeat>(1);
const look = ref<CrystalStyle>('ball');
const rebuildError = ref('');

const stageEl = useTemplateRef('stageEl');
const canvasEl = useTemplateRef('canvasEl');
const toggleEl = useTemplateRef('toggleEl');

const ariaLabel = computed(() => crystal.value == null
	? i18n.ts._mech._model.loading
	: i18n.tsx._mech._cif.view({ name: props.media.name, n: number(crystal.value.drawn.length) }));

/** 開いてから閉じるまでの処理を止めるもの */
let abort: AbortController | null = null;
/** 繰り返しを変えたときの組み立てを止めるもの */
let rebuild: AbortController | null = null;

const cube = (n: number) => `${n}×${n}×${n}`;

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

const frameColor = (el: HTMLElement) => window.getComputedStyle(el).getPropertyValue('--MI_THEME-fg');

async function open() {
	if (tooLarge.value) return;
	setState('loading');
	progress.value = null;
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const [{ createCrystalViewer }, { buildCrystal, readCif }, buffer] = await Promise.all([
			import('@/utility/crystal-viewer.js'),
			import('@/utility/cif.js'),
			fetchWithLimit(props.media.url, CIF_MAX_BYTES, signal),
		]);
		if (signal.aborted) return;
		progress.value = 0;
		const slicer = new FileSlicer({ signal, onProgress: p => { progress.value = p; } });
		const read = await readCif(buffer, slicer);
		const built = await buildCrystal(read, 1, slicer);
		await nextTick();
		if (signal.aborted || canvasEl.value == null || stageEl.value == null) return;
		try {
			viewer.value = createCrystalViewer(canvasEl.value, stageEl.value, built, frameColor(stageEl.value));
		} catch (err) {
			console.warn('[MkMediaCif]', err);
			noWebgl.value = true;
		}
		crystal.value = read;
		model.value = built;
		setState('ready');
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMediaCif]', err);
		errorText.value = errorTextOf(err);
		disposeViewer();
		setState('error');
	} finally {
		// 閉じてすぐ開き直したときは、新しい読み取りの AbortController を消さない
		if (abort?.signal === signal) abort = null;
	}
}

function errorTextOf(err: unknown): string {
	if (err instanceof StlTooLargeError) return i18n.tsx._mech._model.tooLarge({ max: bytes(CIF_MAX_BYTES) });
	if (err instanceof PreviewTimeoutError) return i18n.tsx._mech._file3d.timeout({ s: PREVIEW_TIME_LIMIT_MS / 1000 });
	if (!(err instanceof CifError)) return i18n.ts._mech._model.loadFailed;
	switch (err.limit) {
		case 'bytes': return i18n.tsx._mech._model.tooLarge({ max: bytes(err.max) });
		case 'sites': return i18n.tsx._mech._cif.limitSites({ max: number(err.max) });
		case 'symops': return i18n.tsx._mech._cif.limitSymops({ max: number(err.max) });
		case 'atoms': return i18n.tsx._mech._cif.limitAtoms({ max: number(err.max) });
		case 'bonds': return i18n.tsx._mech._cif.limitBonds({ max: number(err.max) });
	}
	switch (err.reason) {
		case 'notCif': return i18n.ts._mech._cif.notCif;
		case 'noAtoms': return i18n.ts._mech._cif.noAtoms;
		case 'noFract': return i18n.ts._mech._cif.noFract;
		case 'cell': return i18n.ts._mech._cif.badCell;
		case 'symop': return i18n.tsx._mech._cif.badSymop({ op: err.detail });
		default: return i18n.ts._mech._cif.broken;
	}
}

/** 選びを、いま描いている図の繰り返しに戻す */
function backToShown() {
	asked.value = CIF_REPEATS.find(n => n === model.value?.repeat) ?? 1;
}

async function setRepeat(n: CifRepeat) {
	const read = crystal.value;
	if (read == null || viewer.value == null || n === asked.value) return;
	rebuild?.abort();
	rebuild = new AbortController();
	const signal = rebuild.signal;
	asked.value = n;
	rebuildError.value = '';
	try {
		const { buildCrystal } = await import('@/utility/cif.js');
		const built = await buildCrystal(read, n, new FileSlicer({ signal }));
		if (signal.aborted) return;
		// 減らした結果がいまと同じなら、視点を動かさない
		if (model.value == null || built.repeat !== model.value.repeat || built.edges !== model.value.edges) viewer.value.setModel(built);
		model.value = built;
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMediaCif]', err);
		// 前の図を残す
		backToShown();
		rebuildError.value = errorTextOf(err);
	} finally {
		if (rebuild?.signal === signal) rebuild = null;
	}
}

function setLook(next: CrystalStyle) {
	look.value = next;
	viewer.value?.setStyle(next);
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
	rebuild?.abort();
	rebuild = null;
	viewer.value?.dispose();
	viewer.value = null;
	crystal.value = null;
	model.value = null;
	noWebgl.value = false;
	asked.value = 1;
	look.value = 'ball';
	rebuildError.value = '';
	progress.value = null;
}

function close() {
	// 読み取りの途中なら止める（区切りごとに signal を見る）
	abort?.abort();
	abort = null;
	disposeViewer();
	setState('idle');
}

const themeChanged = () => {
	if (stageEl.value != null) viewer.value?.setFrameColor(frameColor(stageEl.value));
};
themeManager.on('themeChanged', themeChanged);

onDeactivated(() => {
	if (state.value === 'loading') close();
	if (rebuild != null) {
		rebuild.abort();
		backToShown();
	}
});

onUnmounted(() => {
	themeManager.off('themeChanged', themeChanged);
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

.tools {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 12px;
	padding: 6px 12px 0;
	font-size: 12px;
}

.choices {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px;
}

.choice {
	padding: 4px 10px;
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&.active {
		background: var(--MI_THEME-accent);
		color: var(--MI_THEME-fgOnAccent);
	}
}

.lacking {
	margin: 8px 12px 0;
	padding: 8px 12px;
	border-radius: 6px;
	background: color(from var(--MI_THEME-warn) srgb r g b / 0.15);
	color: var(--MI_THEME-warn);
	font-size: 14px;
	font-weight: bold;
	white-space: normal;
}

.info {
	display: flex;
	flex-direction: column;
	gap: 2px;
	font-size: 12px;
	padding: 6px 12px 8px;
	white-space: normal;
	overflow-wrap: anywhere;
}

.elements {
	display: flex;
	flex-wrap: wrap;
	gap: 2px 12px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.element {
	display: flex;
	align-items: center;
	gap: 4px;
}

.swatch {
	flex-shrink: 0;
	width: 12px;
	height: 12px;
	border-radius: 50%;
	border: solid 1px var(--MI_THEME-divider);
}

.warn {
	color: var(--MI_THEME-warn);
}

.sub {
	opacity: 0.7;
}
</style>
