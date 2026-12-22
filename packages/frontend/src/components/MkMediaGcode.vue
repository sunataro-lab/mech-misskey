<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の G コード（.nc・.gcode・.ngc・.tap）を 3D で見る（Mech-Misskey で追加。mech.14）。最初は帯だけで、押したときに three.js とファイルを読む -->
<template>
<div :class="$style.root">
	<div v-if="hide" :class="$style.sensitive" @click="reveal">
		<span style="font-size: 1.6em;"><i class="ti ti-alert-triangle"></i></span>
		<b>{{ i18n.ts.sensitive }}</b>
		<span>{{ i18n.ts.clickToShow }}</span>
	</div>
	<template v-else>
		<div :class="$style.bar">
			<span :class="$style.icon"><i class="ti ti-route"></i></span>
			<b :class="$style.name" :title="media.name">{{ media.name }}</b>
			<span :class="$style.size">{{ bytes(media.size, 1) }}</span>
			<span :class="$style.spacer"></span>
			<button v-if="state === 'idle' && !tooLarge" class="_button" type="button" :class="$style.action" @keydown.enter.stop @click.stop="open">
				<i class="ti ti-eye"></i> {{ i18n.ts._mech._model.view3d }}
			</button>
			<button v-else-if="state === 'ready' || state === 'loading'" class="_button" type="button" :class="$style.action" @keydown.enter.stop @click.stop="close">
				<i class="ti ti-x"></i> {{ i18n.ts._mech._model.close }}
			</button>
			<a :class="$style.action" :href="media.url" :title="media.name" :download="media.name" @keydown.enter.stop @click.stop>
				<i class="ti ti-download"></i>
			</a>
		</div>
		<div v-if="tooLarge && state === 'idle'" :class="$style.note">
			{{ i18n.tsx._mech._model.tooLarge({ max: bytes(GCODE_FILE_MAX_BYTES) }) }}
		</div>
		<div v-if="state === 'error'" :class="$style.note">
			<i class="ti ti-alert-triangle"></i> {{ errorText }}
		</div>
		<div v-if="state === 'loading' || state === 'ready'" ref="stageEl" :class="$style.stage" @click.stop>
			<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="ariaLabel"></canvas>
			<div v-if="state === 'loading'" :class="$style.loading">
				<MkLoading :em="true"/>
				<span v-if="progress == null">{{ i18n.ts._mech._model.loading }}</span>
				<span v-else>{{ i18n.tsx._mech._gcodeFile.reading({ p: Math.floor(progress * 100) }) }}</span>
			</div>
			<button v-if="state === 'ready'" class="_button" type="button" :class="$style.reset" :title="i18n.ts._mech._model.resetView" :aria-label="i18n.ts._mech._model.resetView" @keydown.enter.stop @click.stop="viewer?.reset()">
				<i class="ti ti-focus-centered"></i>
			</button>
		</div>
		<div v-if="state === 'ready' && read != null" :class="$style.info">
			<span>{{ i18n.ts._mech._gcodeFile.legend }}</span>
			<span v-if="sizeText != null"><b>{{ sizeText }}</b></span>
			<span>{{ i18n.tsx._mech._gcode.cutLength({ l: fmt(read.result.cutLength, 4) }) }}</span>
			<span>{{ i18n.tsx._mech._gcode.rapidLength({ l: fmt(read.result.rapidLength, 4) }) }}</span>
			<span>{{ timeText }}</span>
			<span>{{ read.result.units === 'inch' ? i18n.ts._mech._gcode.unitsInch : i18n.ts._mech._gcode.unitsMm }}</span>
			<span v-if="skippedText != null">{{ skippedText }}</span>
			<span v-if="stopText != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ stopText }}</span>
			<span>{{ i18n.ts._mech._gcode.note }}</span>
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import type { GcodeViewer } from '@/utility/gcode-viewer.js';
import type { GcodeFileRead } from '@/utility/gcode-file.js';
import type { GcodeNotice } from '@/utility/gcode.js';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';
import number from '@/filters/number.js';
import { fmt } from '@/utility/mech-expr.js';
import { shouldHideFileByDefault, canRevealFile } from '@/utility/sensitive-file.js';
import { StlTooLargeError, fetchWithLimit } from '@/utility/stl.js';
import { GCODE_FILE_MAX_BYTES, GCODE_FILE_MAX_SEGMENTS, GCODE_FILE_RAPID, GcodeBinaryError, checkGcodeText, decodeGcode, readGcodeChunked } from '@/utility/gcode-file.js';
import { gcodeExtent, gcodeStopReason, gcodeSyntaxReason } from '@/utility/gcode.js';

const props = defineProps<{
	media: Misskey.entities.DriveFile;
}>();

const hide = ref(shouldHideFileByDefault(props.media));
const tooLarge = computed(() => props.media.size > GCODE_FILE_MAX_BYTES);

const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const errorText = ref('');
/** 読み取りの進み具合（0〜1）。ファイルを取っている間は null */
const progress = ref<number | null>(null);
const read = shallowRef<GcodeFileRead | null>(null);
const viewer = shallowRef<GcodeViewer | null>(null);

const stageEl = useTemplateRef('stageEl');
const canvasEl = useTemplateRef('canvasEl');

let abort: AbortController | null = null;

async function reveal() {
	if (!(await canRevealFile(props.media))) return;
	hide.value = false;
}

class NothingToDraw extends Error {
	constructor(public text: string) {
		super('nothing to draw');
	}
}

async function open() {
	if (tooLarge.value) return;
	state.value = 'loading';
	progress.value = null;
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const [{ createGcodeViewer }, buffer] = await Promise.all([
			import('@/utility/gcode-viewer.js'),
			fetchWithLimit(props.media.url, GCODE_FILE_MAX_BYTES, signal),
		]);
		if (signal.aborted) return;
		// .nc は NetCDF、.tap はバイナリにも使われるので、文字のファイルかを先に確かめる
		checkGcodeText(buffer);
		progress.value = 0;
		const out = await readGcodeChunked(decodeGcode(buffer), {
			signal,
			onProgress: (p) => { progress.value = p; },
		});
		if (out == null || signal.aborted) return;
		const r = out.result;
		if (r.cut.length === 0 && r.rapid.length === 0) {
			const stop = r.notices.find(n => n.kind !== 'skipped');
			throw new NothingToDraw(stop != null
				? i18n.tsx._mech._gcode.stoppedNothing({ line: stop.line, reason: noticeReason(stop) })
				: i18n.ts._mech._gcode.nothing);
		}
		await nextTick();
		if (signal.aborted || canvasEl.value == null || stageEl.value == null) return;
		const style = window.getComputedStyle(stageEl.value);
		const v = createGcodeViewer(canvasEl.value, stageEl.value, r, style.getPropertyValue('--MI_THEME-accent'), style.getPropertyValue('--MI_THEME-fg'));
		viewer.value = v;
		read.value = out;
		state.value = 'ready';
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMediaGcode]', err);
		errorText.value = err instanceof NothingToDraw
			? err.text
			: err instanceof StlTooLargeError
				? i18n.tsx._mech._model.tooLarge({ max: bytes(GCODE_FILE_MAX_BYTES) })
				: err instanceof GcodeBinaryError
					? i18n.ts._mech._gcodeFile.binary
					: i18n.ts._mech._model.loadFailed;
		disposeViewer();
		state.value = 'error';
	} finally {
		abort = null;
	}
}

function disposeViewer() {
	viewer.value?.dispose();
	viewer.value = null;
	read.value = null;
	progress.value = null;
}

function close() {
	// 読み取りの途中なら止める（区切りごとに signal を見る）
	abort?.abort();
	abort = null;
	disposeViewer();
	state.value = 'idle';
}

onUnmounted(() => {
	close();
});

// ---- 帯の下の文 ----

function noticeReason(n: GcodeNotice): string {
	const t = i18n.ts._mech._gcode;
	const tsx = i18n.tsx._mech._gcode;
	if (n.kind === 'stopped') {
		switch (gcodeStopReason(n.code)) {
			case 'cutterComp': return t.reasonCutterComp;
			case 'cycle': return t.reasonCycle;
			case 'home': return t.reasonHome;
			case 'machine': return t.reasonMachine;
			default: return t.reasonOffset;
		}
	}
	const { reason, word } = gcodeSyntaxReason(n.code);
	switch (reason) {
		case 'comment': return t.reasonComment;
		case 'expr': return t.reasonExpr;
		case 'var': return t.reasonVar;
		case 'ocall': return t.reasonOcall;
		case 'group': return tsx.reasonGroup({ word });
		case 'unsupported': return tsx.reasonUnsupported({ word });
		case 'axis': return tsx.reasonAxis({ word });
		case 'motion': return t.reasonMotion;
		case 'arc': return t.reasonArc;
		case 'range': return t.reasonRange;
		case 'number': return tsx.reasonNumber({ word });
		default: return word !== '' ? tsx.reasonWord({ word }) : t.invalid;
	}
}

/** 分を m:ss（1 時間以上は h:mm:ss）に */
function clock(min: number): string {
	const s = Math.max(0, Math.round(min * 60));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const ss = String(s % 60).padStart(2, '0');
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const ariaLabel = computed(() => {
	const r = read.value?.result;
	return r != null
		? i18n.tsx._mech._gcode.view({ cut: fmt(r.cutLength, 4), rapid: fmt(r.rapidLength, 4) })
		: i18n.ts._mech._gcodeFile.viewLoading;
});

const sizeText = computed(() => {
	const r = read.value?.result;
	if (r == null) return null;
	const b = r.cut.length > 0 ? r.bounds : gcodeExtent(r);
	if (b == null) return null;
	const size = { x: fmt(b.max[0] - b.min[0], 4), y: fmt(b.max[1] - b.min[1], 4), z: fmt(b.max[2] - b.min[2], 4) };
	return r.cut.length > 0 ? i18n.tsx._mech._gcode.sizeCut(size) : i18n.tsx._mech._gcode.sizeRapid(size);
});

const timeText = computed(() => {
	const r = read.value?.result;
	if (r == null || r.timeMin == null) return i18n.ts._mech._gcode.timeNone;
	return i18n.tsx._mech._gcode.time({ t: clock(r.timeMin), rapid: fmt(GCODE_FILE_RAPID, 6) });
});

const skippedText = computed(() => {
	const list = read.value?.result.notices.filter(n => n.kind === 'skipped') ?? [];
	if (list.length === 0) return null;
	const items = list.map(n => i18n.tsx._mech._gcode.skippedItem({ code: n.code, line: n.line }));
	return i18n.tsx._mech._gcode.skipped({ list: items.join(', ') });
});

const stopText = computed(() => {
	const out = read.value;
	if (out == null) return null;
	const r = out.result;
	if (r.truncated) return i18n.tsx._mech._gcodeFile.truncated({ max: number(GCODE_FILE_MAX_SEGMENTS), line: r.stoppedAt ?? out.lastLine });
	if (out.timedOut) return i18n.tsx._mech._gcodeFile.timedOut({ line: out.lastLine, total: out.totalLines });
	const n = r.notices.find(x => x.kind !== 'skipped');
	if (n == null) return null;
	return n.kind === 'stopped'
		? i18n.tsx._mech._gcode.stopped({ line: n.line, code: n.code, reason: noticeReason(n) })
		: i18n.tsx._mech._gcode.syntax({ line: n.line, reason: noticeReason(n) });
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
	align-items: center;
	gap: 4px;
	font-size: 12px;
	padding: 8px 12px;
	white-space: nowrap;
	background: #111;
	color: #fff;
	cursor: pointer;
}

.bar {
	display: flex;
	align-items: center;
	gap: 8px;
	font-size: 12px;
	padding: 8px 12px;
	white-space: nowrap;
}

.icon {
	font-size: 1.6em;
}

.name {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}

.size {
	opacity: 0.7;
}

.spacer {
	flex: 1;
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
	// 指でなぞったときに画面ごと動かないように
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
	display: flex;
	flex-direction: column;
	gap: 2px;
	font-size: 12px;
	padding: 4px 12px 8px;
	white-space: normal;

	> span {
		opacity: 0.8;
	}
}

.warn {
	color: var(--MI_THEME-warn);
}
</style>
