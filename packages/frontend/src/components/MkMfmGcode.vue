<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[gcode …]: G コードのプレビュー。工具の通り道を 3D で描き、押すと工具が動く（Mech-Misskey で追加。mech.14） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="gcode" :pendingHeight="'body' in read ? 430 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._gcode.title : ''">
	<template v-if="view.run != null">
		<span ref="sceneEl" :class="$style.scene">
			<MkMech3dView :frame="frame" :lines="lines" :points="points" :ariaLabel="ariaLabel"/>
		</span>
		<span :class="$style.note">{{ i18n.ts._mech._gcode.legend }}</span>
		<MkMfmPlayBar :playing="playing" @toggle="onToggle" @reset="onReset">
			<span :class="$style.time">{{ playText }}</span>
		</MkMfmPlayBar>
		<span :class="$style.info">
			<span v-if="sizeText != null"><b>{{ sizeText }}</b></span>
			<span>{{ i18n.tsx._mech._gcode.cutLength({ l: fmt(view.run.result.cutLength, 4) }) }}</span>
			<span>{{ i18n.tsx._mech._gcode.rapidLength({ l: fmt(view.run.result.rapidLength, 4) }) }}</span>
			<span>{{ timeText }}</span>
			<span>{{ view.run.result.units === 'inch' ? i18n.ts._mech._gcode.unitsInch : i18n.ts._mech._gcode.unitsMm }}</span>
		</span>
		<span v-if="skippedText != null" :class="$style.note">{{ skippedText }}</span>
		<span v-if="stopText != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ stopText }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._gcode.note }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, ref, useTemplateRef } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlayBar from '@/components/MkMfmPlayBar.vue';
import { gcodeExtent, gcodeLocate, gcodeRuns, gcodeStopReason, gcodeSyntaxReason, gcodeTimeline, readGcodeMfm, runGcodeMfm } from '@/utility/gcode.js';
import type { GcodeMfmError, GcodeMove, GcodeNotice, GcodeResult, GcodeRun, Vec3 } from '@/utility/gcode.js';
import type { View3dLine, View3dPoint } from '@/utility/mech-view3d.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const MkMech3dView = defineAsyncComponent(() => import('@/components/MkMech3dView.vue'));

const props = defineProps<{
	/** 関数の中身の原文（最初の行に rapid= を書ける。あとは G コードを 1 行ずつ） */
	source: string;
}>();

/** 全体を何秒で再生するか */
const PLAY_SECONDS = 12;
/** 図を描き直す回数の上限（1 秒あたり。線分が多いときに重くならないよう） */
const REDRAW_HZ = 20;

const seen = ref(false);

// 上限・引数は先に確かめる（解くのは見えてから）
const read = readGcodeMfm(props.source);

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

function errorText(e: GcodeMfmError): string {
	const t = i18n.ts._mech._gcode;
	const tsx = i18n.tsx._mech._gcode;
	switch (e.code) {
		case 'empty': return t.empty;
		case 'binary': return t.binary;
		case 'nothing': return t.nothing;
		case 'tooLong': return tsx.tooLong({ max: e.max });
		case 'tooManyLines': return tsx.tooManyLines({ max: e.max });
		case 'args': return tsx.args({ name: e.name });
		case 'rapid': return tsx.rapid({ min: e.min, max: e.max });
		case 'segments': return tsx.segments({ max: e.max, line: e.line });
		case 'stopped': return tsx.stoppedNothing({ line: e.notice.line, reason: noticeReason(e.notice) });
		default: return t.invalid;
	}
}

// 解くのは見えてから 1 回だけ（再生では解き直さない）
const view = computed<{ error: string | null; run: { result: GcodeResult; moves: readonly GcodeMove[] } | null }>(() => {
	if (!('body' in read)) return { error: errorText(read), run: null };
	if (!seen.value) return { error: null, run: null };
	const out = runGcodeMfm(read);
	if (!('result' in out)) return { error: errorText(out), run: null };
	return { error: null, run: out };
});

/** 縮尺と真ん中を決める点（外形の箱の角） */
const frame = computed<Vec3[]>(() => {
	const run = view.value.run;
	const ext = run != null ? gcodeExtent(run.result) : null;
	if (ext == null) return [[0, 0, 0]];
	const { min, max } = ext;
	const out: Vec3[] = [];
	for (const x of [min[0], max[0]]) {
		for (const y of [min[1], max[1]]) {
			for (const z of [min[2], max[2]]) out.push([x, y, z]);
		}
	}
	return out;
});

const byTime = computed(() => view.value.run?.result.timeMin != null);
const timeline = computed(() => gcodeTimeline(view.value.run?.moves ?? [], byTime.value));
const total = computed(() => timeline.value[timeline.value.length - 1]);

/** 再生の位置（0〜1）。初めは全部を描いた終わりの位置 */
const progress = ref(1);
/** 描き直す位置（REDRAW_HZ ごとに区切る。同じ値なら描き直さない） */
const shown = computed(() => {
	const steps = PLAY_SECONDS * REDRAW_HZ;
	return progress.value >= 1 ? 1 : Math.floor(progress.value * steps) / steps;
});

const drawn = computed((): { runs: GcodeRun[]; tool: Vec3 } => {
	const run = view.value.run;
	if (run == null) return { runs: [], tool: [0, 0, 0] };
	const at = shown.value >= 1 ? null : gcodeLocate(timeline.value, shown.value * total.value);
	return gcodeRuns(run.result, run.moves, at);
});

const lines = computed((): View3dLine[] => drawn.value.runs.map(r => ({
	pts: r.pts,
	cls: r.kind === 'rapid' ? 'muted' : r.done ? 'c1' : 'c0',
	width: r.kind === 'cut' ? (r.done ? 2 : 1.2) : undefined,
})));

const points = computed((): View3dPoint[] => [{ p: drawn.value.tool, kind: 'pin' }]);

const ariaLabel = computed(() => {
	const r = view.value.run?.result;
	return r != null ? i18n.tsx._mech._gcode.view({ cut: fmt(r.cutLength, 4), rapid: fmt(r.rapidLength, 4) }) : '';
});

/** 分を m:ss（1 時間以上は h:mm:ss）に */
function clock(min: number): string {
	const s = Math.max(0, Math.round(min * 60));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const ss = String(s % 60).padStart(2, '0');
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const sizeText = computed(() => {
	const r = view.value.run?.result;
	if (r == null) return null;
	const b = r.cut.length > 0 ? r.bounds : gcodeExtent(r);
	if (b == null) return null;
	const size = { x: fmt(b.max[0] - b.min[0], 4), y: fmt(b.max[1] - b.min[1], 4), z: fmt(b.max[2] - b.min[2], 4) };
	return r.cut.length > 0 ? i18n.tsx._mech._gcode.sizeCut(size) : i18n.tsx._mech._gcode.sizeRapid(size);
});

const timeText = computed(() => {
	if (!('body' in read)) return '';
	const r = view.value.run?.result;
	if (r == null || r.timeMin == null) return i18n.ts._mech._gcode.timeNone;
	return i18n.tsx._mech._gcode.time({ t: clock(r.timeMin), rapid: fmt(read.rapid, 6) });
});

const playText = computed(() => {
	const r = view.value.run?.result;
	if (r == null) return '';
	if (r.timeMin != null) return i18n.tsx._mech._gcode.playTime({ t: clock(shown.value * r.timeMin), total: clock(r.timeMin) });
	return i18n.tsx._mech._gcode.playLength({ p: Math.round(shown.value * 100) });
});

const skippedText = computed(() => {
	const r = view.value.run?.result;
	const list = r?.notices.filter(n => n.kind === 'skipped') ?? [];
	if (list.length === 0) return null;
	const items = list.map(n => i18n.tsx._mech._gcode.skippedItem({ code: n.code, line: n.line }));
	return i18n.tsx._mech._gcode.skipped({ list: items.join(', ') });
});

const stopText = computed(() => {
	const r = view.value.run?.result;
	const n = r?.notices.find(x => x.kind !== 'skipped');
	if (n == null) return null;
	return n.kind === 'stopped'
		? i18n.tsx._mech._gcode.stopped({ line: n.line, code: n.code, reason: noticeReason(n) })
		: i18n.tsx._mech._gcode.syntax({ line: n.line, reason: noticeReason(n) });
});

const sceneEl = useTemplateRef('sceneEl');
// 押したときだけ動く（動きを減らす設定でも、押せば動かす）
const { playing, toggle, pause } = usePlayLoop(sceneEl, (dt) => {
	progress.value = Math.min(1, progress.value + dt / PLAY_SECONDS);
	return progress.value < 1;
});

function onToggle() {
	// 終わりにいるときは初めから動かす
	if (!playing.value && progress.value >= 1) progress.value = 0;
	toggle();
}

function onReset() {
	pause();
	progress.value = 0;
}
</script>

<style module lang="scss">
.scene {
	display: block;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 85%;
}

.time {
	align-self: center;
	font-size: 80%;
	font-family: monospace;
	margin-left: 4px;
}

.warn {
	font-size: 80%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 80%;
	opacity: 0.7;
}
</style>
