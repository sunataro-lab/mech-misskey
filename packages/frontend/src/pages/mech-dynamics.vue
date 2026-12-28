<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 力学の砂場（Mech-Misskey で追加）。計算は画面だけで、サーバーには送らない（共有はノートに JSON のファイルを添えて） -->
<template>
<PageWithHeader @pointerdown.capture="claimKeys" @focusin.capture="claimKeys" @keydown.capture="claimKeys">
	<div class="_spacer" style="--MI_SPACER-w: 1100px;">
		<div class="_gaps">
			<!-- サンプル -->
			<div class="_panel _gaps_s" :class="$style.panel">
				<button class="_button" :class="$style.foldHead" type="button" :aria-expanded="samplesOpen" @click="samplesOpen = !samplesOpen">
					<i :class="samplesOpen ? 'ti ti-chevron-down' : 'ti ti-chevron-right'"></i> {{ i18n.ts._mech._dyn.samples }}
				</button>
				<div v-if="samplesOpen" :class="$style.samples">
					<button v-for="s in DYN_SAMPLES" :key="s.key" class="_button" :class="$style.sample" type="button" :data-sample="s.key" @click="openSample(s)">
						<b>{{ i18n.ts._mech._dyn._sample[s.key].title }}</b>
						<span :class="$style.small">{{ i18n.ts._mech._dyn._sample[s.key].description }}</span>
					</button>
				</div>
			</div>

			<!-- 道具 -->
			<div class="_panel" :class="[$style.panel, $style.toolbar]">
				<div :class="$style.segment">
					<button
						v-for="t in TOOLS" :key="t.tool" class="_button" :class="[$style.toolButton, tool === t.tool ? $style.active : null]" type="button"
						:title="toolName(t.tool)" :aria-label="toolName(t.tool)" :aria-pressed="tool === t.tool" :disabled="started && t.tool !== 'select'" :data-tool="t.tool"
						@click="setTool(t.tool)"
					>
						<i :class="t.icon"></i><span :class="$style.toolText">{{ toolName(t.tool) }}</span>
					</button>
				</div>
				<div :class="$style.segment">
					<MkButton small rounded :disabled="undoStack.length === 0 || playing" :title="i18n.ts._mech._sandbox.undo" :aria-label="i18n.ts._mech._sandbox.undo" @click="undo"><i class="ti ti-arrow-back-up"></i></MkButton>
					<MkButton small rounded :disabled="redoStack.length === 0 || playing" :title="i18n.ts._mech._sandbox.redo" :aria-label="i18n.ts._mech._sandbox.redo" @click="redo"><i class="ti ti-arrow-forward-up"></i></MkButton>
					<MkButton small rounded :title="i18n.ts._mech._sandbox.fit" :aria-label="i18n.ts._mech._sandbox.fit" @click="fit"><i class="ti ti-zoom-reset"></i></MkButton>
				</div>
			</div>

			<!-- 置く物体の値と、道具の説明 -->
			<div v-if="tool !== 'select' && !started" class="_panel _gaps_s" :class="$style.panel">
				<div v-if="tool === 'circle' || tool === 'box' || tool === 'poly'" :class="$style.params">
					<MkInput v-if="tool === 'circle'" v-model="newR" type="number" step="any" small :min="DYN_LIMITS.size[0]" :max="DYN_LIMITS.size[1]" :class="$style.param">
						<template #label>{{ i18n.ts._mech._dyn.radius }}</template>
						<template #suffix>m</template>
					</MkInput>
					<template v-if="tool === 'box'">
						<MkInput v-model="newW" type="number" step="any" small :min="DYN_LIMITS.size[0]" :max="DYN_LIMITS.size[1]" :class="$style.param">
							<template #label>{{ i18n.ts._mech._dyn.width }}</template>
							<template #suffix>m</template>
						</MkInput>
						<MkInput v-model="newH" type="number" step="any" small :min="DYN_LIMITS.size[0]" :max="DYN_LIMITS.size[1]" :class="$style.param">
							<template #label>{{ i18n.ts._mech._dyn.height }}</template>
							<template #suffix>m</template>
						</MkInput>
					</template>
					<MkInput v-model="newM" type="number" step="any" small :min="DYN_LIMITS.mass[0]" :max="DYN_LIMITS.mass[1]" :disabled="newFixed" :class="$style.param">
						<template #label>{{ i18n.ts._mech._dyn.mass }}</template>
						<template #suffix>kg</template>
					</MkInput>
					<MkSwitch v-model="newFixed">{{ i18n.ts._mech._dyn.fixed }}</MkSwitch>
				</div>
				<div :class="$style.hint">{{ hintText }}</div>
				<div v-if="points.length > 0" :class="$style.segment">
					<MkButton v-if="tool === 'poly'" small rounded primary :disabled="points.length < 3" data-act="close-polygon" @click="finishPolygon"><i class="ti ti-check"></i> {{ i18n.ts._mech._dyn.closePolygon }}</MkButton>
					<MkButton small rounded @click="points = []"><i class="ti ti-x"></i> {{ i18n.ts.cancel }}</MkButton>
				</div>
			</div>

			<!-- 画面 -->
			<div ref="stageEl" :class="$style.stage">
				<canvas
					ref="canvasEl"
					:class="[$style.canvas, tool !== 'select' ? $style.placing : null]"
					role="application"
					tabindex="0"
					:aria-label="i18n.ts._mech._dyn.title"
					:aria-describedby="kbdHelpId"
					@keydown="onStageKeydown"
					@blur="onBlur"
					@pointerdown="onPointerDown"
					@pointermove="onPointerMove"
					@pointerup="onPointerUp"
					@pointercancel="onPointerCancel"
					@pointerleave="onPointerLeave"
					@wheel.prevent="onWheel"
				></canvas>
				<div :class="$style.zoomButtons">
					<button class="_button" :class="$style.zoomButton" type="button" :aria-label="i18n.ts._mech._sandbox.zoomIn" @click="view = zoomView(view, 1.25)"><i class="ti ti-plus"></i></button>
					<button class="_button" :class="$style.zoomButton" type="button" :aria-label="i18n.ts._mech._sandbox.zoomOut" @click="view = zoomView(view, 0.8)"><i class="ti ti-minus"></i></button>
				</div>
				<div :id="kbdHelpId" :class="$style.srOnly">{{ i18n.ts._mech._dyn.kbdHelp }}</div>
				<div :class="$style.srOnly" aria-live="polite">{{ announce }}</div>
				<div v-if="isEmptyDyn(doc) && points.length === 0" :class="$style.empty">{{ i18n.ts._mech._dyn.emptyHint }}</div>
			</div>

			<!-- 再生 -->
			<div class="_panel _gaps_s" :class="$style.panel">
				<div :class="$style.toolbar">
					<div :class="$style.segment">
						<MkButton v-if="!playing" small rounded primary :disabled="!canPlay" data-act="play" @click="start"><i class="ti ti-player-play"></i> {{ i18n.ts._mech._dyn.play }}</MkButton>
						<MkButton v-else small rounded primary data-act="pause" @click="pause"><i class="ti ti-player-pause"></i> {{ i18n.ts._mech._dyn.pause }}</MkButton>
						<MkButton small rounded :disabled="!canPlay || playing" data-act="step" @click="stepOnce"><i class="ti ti-player-track-next"></i> {{ i18n.ts._mech._dyn.step }}</MkButton>
						<MkButton small rounded :disabled="!started" data-act="reset" @click="toStart"><i class="ti ti-player-skip-back"></i> {{ i18n.ts._mech._dyn.toStart }}</MkButton>
						<button class="_button" :class="[$style.toolButton, speed !== 1 ? $style.active : null]" type="button" :aria-label="i18n.ts._mech._dyn.slowMotion" :title="i18n.ts._mech._dyn.slowMotion" :aria-pressed="speed !== 1" data-act="speed" @click="speed = speed === 1 ? 0.25 : 1">×0.25</button>
						<button class="_button" :class="[$style.toolButton, follow ? $style.active : null]" type="button" :aria-label="i18n.ts._mech._dyn.follows" :title="i18n.ts._mech._dyn.follows" :aria-pressed="follow" data-act="follow" @click="follow = !follow"><i class="ti ti-focus-centered"></i></button>
					</div>
					<div :class="$style.time" data-time>t = {{ time.toFixed(2) }} s</div>
				</div>
				<div v-if="status !== 'ok'" :class="$style.error" role="alert"><i class="ti ti-alert-triangle"></i> {{ dynStatusText(status) }}</div>
				<div v-if="slow" :class="$style.warn"><i class="ti ti-hourglass"></i> {{ i18n.ts._mech._dyn.slow }}</div>
				<div v-if="started && !playing" :class="$style.small">{{ i18n.ts._mech._dyn.lockedHint }}</div>
				<div v-if="problems.length > 0" :class="$style.error" data-problems>
					<div v-for="p in problems.slice(0, 5)" :key="`${p.kind}:${p.id}`"><i class="ti ti-alert-triangle"></i> {{ dynProblemText(doc, p) }}</div>
				</div>
			</div>

			<!-- 選んだもの -->
			<div v-if="selected != null && selectedExists" class="_panel" :class="$style.panel">
				<MkMechDynamicsPanel :doc="doc" :selected="selected" :disabled="started" @edit="change" @remove="deleteSelected"/>
			</div>

			<!-- グラフ -->
			<div v-if="doc.bodies.some(b => !b.fixed)" class="_panel" :class="$style.panel">
				<MkMechDynamicsGraph :doc="doc" :recorder="recorder" :energy="energy" :tick="tick" :target="graphTarget"/>
			</div>

			<!-- 重力 -->
			<div class="_panel _gaps_s" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2">{{ i18n.ts._mech._dyn.gravity }}</div>
				<div :class="$style.params">
					<div :class="$style.segment">
						<button
							v-for="g in GRAVITY" :key="g.key" class="_button" :class="[$style.toolButton, doc.g[0] === 0 && doc.g[1] === g.y ? $style.active : null]" type="button"
							:aria-pressed="doc.g[0] === 0 && doc.g[1] === g.y" :disabled="started" :data-gravity="g.key"
							@click="setG(0, g.y)"
						>
							{{ i18n.ts._mech._dyn._gravity[g.key] }}
						</button>
					</div>
					<MkInput v-for="(axis, i) in (['x', 'y'] as const)" :key="axis" :modelValue="doc.g[i]" type="number" step="any" small :min="-DYN_LIMITS.gravity" :max="DYN_LIMITS.gravity" :disabled="started" :class="$style.param" @update:modelValue="v => i === 0 ? setG(v, doc.g[1], 'gx') : setG(doc.g[0], v, 'gy')">
						<template #label>{{ axis }}</template>
						<template #suffix>m/s²</template>
					</MkInput>
				</div>
			</div>

			<!-- 保存と共有 -->
			<div class="_panel _gaps_s" :class="$style.panel">
				<MkInput :modelValue="doc.title" small :disabled="started" @update:modelValue="setTitle">
					<template #label>{{ i18n.ts.title }}</template>
				</MkInput>
				<div :class="$style.segment">
					<MkButton small rounded @click="saveFile"><i class="ti ti-download"></i> {{ i18n.ts._mech._sandbox.saveFile }}</MkButton>
					<MkButton small rounded @click="openFile"><i class="ti ti-file-upload"></i> {{ i18n.ts._mech._sandbox.loadFile }}</MkButton>
					<MkButton v-if="$i != null" small rounded @click="loadDrive"><i class="ti ti-cloud"></i> {{ i18n.ts._mech._sandbox.loadDrive }}</MkButton>
					<MkButton v-if="$i != null" small rounded :disabled="isEmptyDyn(doc) || sharing" data-act="share" @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._sandbox.share }}</MkButton>
					<MkButton small rounded danger :disabled="isEmptyDyn(doc)" @click="clearAll"><i class="ti ti-eraser"></i> {{ i18n.ts._mech._sandbox.clear }}</MkButton>
				</div>
				<input ref="fileEl" type="file" :accept="`${DYN_FILE_SUFFIX},application/json`" style="display: none;" @change="onFileChosen"/>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._sandbox.howToUse }}</div>
				<ul :class="$style.howTo">
					<li>{{ i18n.ts._mech._dyn.howTo1 }}</li>
					<li>{{ i18n.ts._mech._dyn.howTo2 }}</li>
					<li>{{ i18n.ts._mech._dyn.howTo3 }}</li>
					<li>{{ i18n.ts._mech._sandbox.howTo4 }}</li>
				</ul>
				<ul :class="[$style.howTo, $style.small]">
					<li>{{ i18n.ts._mech._dyn.note1 }}</li>
					<li>{{ i18n.ts._mech._dyn.note2 }}</li>
					<li>{{ i18n.ts._mech._dyn.note3 }}</li>
				</ul>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts">
/** キー操作を受けられる画面（本体とウィンドウなど）。最後に触ったものが末尾で、末尾の 1 つだけが受ける */
const keyScreens: symbol[] = [];
</script>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkMechDynamicsGraph from '@/components/MkMechDynamicsGraph.vue';
import MkMechDynamicsPanel from '@/components/MkMechDynamicsPanel.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { useDynPlayer } from '@/composables/use-dyn-player.js';
import { drawDyn, dynTheme, fitView, followView, forceTip, fromScreen, gridStep, prepareCanvas, zoomView } from '@/utility/dyn-draw.js';
import type { DynView } from '@/utility/dyn-draw.js';
import { addBody, addForce, addPin, addPolygon, addRod, addSpring, anchorWorld, findBody, findItem, hitEnd, hitTest, isEmptyDyn, moveItem, removeItem, setGravity, snap, snapAnchor } from '@/utility/dyn-edit.js';
import type { DynEdit, DynEnd, DynRef } from '@/utility/dyn-edit.js';
import { DYN_FILE_BYTES, DYN_HANDOFF_KEY, emptyDyn, exportDyn, parseDyn, serializeDyn } from '@/utility/dyn-file.js';
import { DYN_LIMITS } from '@/utility/dyn-model.js';
import type { DynBody, DynDoc, DynForce, DynPin, DynShape, DynSpring, Vec } from '@/utility/dyn-model.js';
import { DYN_SAMPLES } from '@/utility/dyn-samples.js';
import { dynProblems } from '@/utility/dyn-solver.js';
import { dynEditText, dynFileName, dynItemName, dynProblemText, dynReadErrorText, dynStatusText } from '@/utility/dyn-text.js';
import { DYN_FILE_SUFFIX } from '@/utility/preview-kind.js';
import { fmt } from '@/utility/mech-expr.js';
import { fetchWithLimit } from '@/utility/stl.js';
import { watchStored } from '@/utility/mech-stored.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import { genId } from '@/utility/id.js';
import { miLocalStorage } from '@/local-storage.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** handoff なら、添付の帯が sessionStorage に置いたものを開く */
	open?: string;
}>();

type Tool = 'select' | 'circle' | 'box' | 'poly' | 'spring' | 'rod' | 'pin' | 'force';
const TOOLS: { tool: Tool; icon: string }[] = [
	{ tool: 'select', icon: 'ti ti-pointer' },
	{ tool: 'circle', icon: 'ti ti-circle' },
	{ tool: 'box', icon: 'ti ti-rectangle' },
	{ tool: 'poly', icon: 'ti ti-polygon' },
	{ tool: 'spring', icon: 'ti ti-wave-saw-tool' },
	{ tool: 'rod', icon: 'ti ti-line' },
	{ tool: 'pin', icon: 'ti ti-current-location' },
	{ tool: 'force', icon: 'ti ti-arrow-up-right' },
];
const GRAVITY = [{ key: 'earth', y: -9.8 }, { key: 'moon', y: -1.62 }, { key: 'none', y: 0 }] as const;

const STORAGE_KEY = 'miux:mechDynamics';
/** 読めなかった保存の退避先（空の砂場で上書きして消さないため。次に読めないものが来たら置き換わる） */
const UNREADABLE_KEY = 'miux:mechDynamicsUnreadable';
const UNDO_LIMIT = 50;
/** この間に続けて変えた同じ欄は、元に戻す 1 回にまとめる [ms] */
const MERGE_MS = 1500;

//#region 状態

/** 最後に読んだか書いた、端末の保存（別の画面が書き換えたかの見分けに使う） */
let saved: string | null = null;
let notSavedShown = false;

const stored = watchStored(key => {
	if (key === STORAGE_KEY) syncSaved();
});

/** 保存できないことを知らせる（保存できるようになるまで 1 回だけ） */
function warnNotSaved(): void {
	if (!notSavedShown) os.toast(i18n.ts._mech._sandbox.notSaved);
	notSavedShown = true;
}

function loadInitial(): DynDoc {
	const text = miLocalStorage.getItem(STORAGE_KEY);
	if (text == null) return emptyDyn();
	const r = parseDyn(text);
	if (!r.ok) {
		// 読めなければ、元の文を別のキーに移してから空で始める。移せなければ、次に保存するときにもう一度
		try {
			miLocalStorage.setItem(UNREADABLE_KEY, text);
		} catch {
			warnNotSaved();
			return emptyDyn();
		}
	}
	saved = text;
	return r.ok ? r.doc : emptyDyn();
}

/** 置いた形。変えるときは、中身を書き換えずに新しいものに入れ替える */
const doc = shallowRef<DynDoc>(loadInitial());
const undoStack = shallowRef<readonly DynDoc[]>([]);
const redoStack = shallowRef<readonly DynDoc[]>([]);
const selected = shallowRef<DynRef | null>(null);
const tool = ref<Tool>('select');
const samplesOpen = ref(isEmptyDyn(doc.value));

const { recorder, playing, started, time, status, slow, speed, energy, tick, play, pause, step, reset, pose } = useDynPlayer(doc, () => draw());

/** 進める前に、途中の操作を片付ける */
function settle(): void {
	commitDrag();
	points.value = [];
	hover.value = null;
}

function start(): void {
	settle();
	play();
}

function stepOnce(): void {
	settle();
	step();
}

function toStart(): void {
	reset();
	// 追いかけてずれた分を戻す
	if (home != null) view.value = { ...home, w: view.value.w, h: view.value.h };
	home = null;
}

const problems = computed(() => dynProblems(doc.value));
const canPlay = computed(() => doc.value.bodies.length > 0 && problems.value.length === 0 && status.value === 'ok');
const selectedExists = computed(() => selected.value != null && findItem(doc.value, selected.value) != null);

let lastChange = { key: '', at: 0 };

/** 変える。key が前と同じ欄で、間が短ければ、元に戻す 1 回にまとめる */
function change(next: DynDoc, key = ''): void {
	if (next === doc.value) return;
	const now = performance.now();
	if (key === '' || key !== lastChange.key || now - lastChange.at > MERGE_MS) pushUndo(doc.value);
	lastChange = { key, at: now };
	doc.value = next;
	save();
}

function pushUndo(before: DynDoc): void {
	undoStack.value = [...undoStack.value.slice(1 - UNDO_LIMIT), before];
	redoStack.value = [];
}

function save(): void {
	// 読み直せない形（範囲の外など）は保存しない。前の保存が残る
	const json = exportDyn(doc.value);
	if (json == null) {
		warnNotSaved();
		return;
	}
	const now = miLocalStorage.getItem(STORAGE_KEY);
	const other = now == null || now === saved || now === json ? null : parseDyn(now);
	try {
		// 移せていない、読めない保存は、移してから上書きする
		if (now != null && other?.ok === false) miLocalStorage.setItem(UNREADABLE_KEY, now);
		miLocalStorage.setItem(STORAGE_KEY, json);
	} catch {
		warnNotSaved();
		return;
	}
	saved = json;
	notSavedShown = false;
	// 知らせが届く前に別の画面の保存を上書きしたら、「元に戻す」で戻せるようにする
	if (other?.ok === true) undoStack.value = [...undoStack.value.slice(1 - UNDO_LIMIT), other.doc];
	stored.notify(STORAGE_KEY);
}

/** 裏に回っているあいだや、別のタブとウィンドウで、別の画面が保存していれば、それに合わせる（「元に戻す」で戻せる） */
function syncSaved(): void {
	const now = miLocalStorage.getItem(STORAGE_KEY);
	if (now == null || now === saved) return;
	const r = parseDyn(now);
	if (!r.ok) return;
	saved = now;
	stopPointers();
	// 別の画面で続けて直した分は、元に戻す 1 回にまとめる
	if (lastChange.key !== 'sync') pushUndo(doc.value);
	lastChange = { key: 'sync', at: 0 };
	doc.value = r.doc;
	selected.value = null;
	lastBody.value = null;
	setTool(tool.value);
	fit();
}

function go(to: DynDoc): void {
	points.value = [];
	lastChange = { key: '', at: 0 };
	doc.value = to;
	save();
}

function undo(): void {
	cancelDrag();
	const prev = undoStack.value.at(-1);
	if (prev == null || playing.value) return;
	undoStack.value = undoStack.value.slice(0, -1);
	redoStack.value = [...redoStack.value, doc.value];
	go(prev);
}

function redo(): void {
	cancelDrag();
	const next = redoStack.value.at(-1);
	if (next == null || playing.value) return;
	redoStack.value = redoStack.value.slice(0, -1);
	undoStack.value = [...undoStack.value, doc.value];
	go(next);
}

/** 編集の結果を受け取る。できなければ知らせる */
function accept(r: DynEdit, key = ''): boolean {
	if (!r.ok) {
		os.toast(dynEditText(r.reason));
		return false;
	}
	change(r.doc, key);
	if (r.ref != null) selected.value = r.ref;
	return true;
}

function deleteSelected(): void {
	if (selected.value == null || !selectedExists.value || started.value) return;
	change(removeItem(doc.value, selected.value));
	selected.value = null;
}

/** グラフに出す物体。選んでいる物体か、最後に選んだ物体。無ければ、最初の動く物体 */
const lastBody = ref<string | null>(null);
watch(selected, s => {
	if (s?.kind === 'body') lastBody.value = s.id;
});
const graphTarget = computed(() => {
	const b = findBody(doc.value, lastBody.value);
	return b != null && !b.fixed ? b.id : doc.value.bodies.find(i => !i.fixed)?.id ?? null;
});

function setG(x: number, y: number, key = ''): void {
	if (x === doc.value.g[0] && y === doc.value.g[1]) return;
	const r = setGravity(doc.value, x, y);
	// 打っている途中の範囲の外は、欄の赤い枠で分かるので、変えないだけにする
	if (r.ok) change(r.doc, key);
}

function setTitle(v: string): void {
	const title = v.slice(0, DYN_LIMITS.title);
	if (title !== doc.value.title) change({ ...doc.value, title }, 'title');
}

//#endregion

//#region 道具

/** 線の途中: ばね・棒の 1 つ目の点か、多角形のこれまでの頂点 */
const points = shallowRef<Vec[]>([]);
const newR = ref<number | null>(0.25);
const newW = ref<number | null>(1);
const newH = ref<number | null>(0.5);
const newM = ref<number | null>(1);
const newFixed = ref(false);

function toolName(t: Tool): string {
	return t === 'select' ? i18n.ts._mech._sandbox.toolSelect : i18n.ts._mech._dyn.kind[t];
}

function setTool(t: Tool): void {
	tool.value = t;
	points.value = [];
	hover.value = null;
}

const hintText = computed(() => {
	switch (tool.value) {
		case 'circle':
		case 'box': return i18n.ts._mech._dyn._hint.body;
		case 'poly': return i18n.ts._mech._dyn._hint.poly;
		case 'spring':
		case 'rod': return points.value.length === 0 ? i18n.ts._mech._dyn._hint.link1 : i18n.ts._mech._dyn._hint.link2;
		case 'pin': return i18n.ts._mech._dyn._hint.pin;
		case 'force': return i18n.ts._mech._dyn._hint.force;
		case 'select': return '';
	}
	return '';
});

const newBody = () => ({ m: newFixed.value && !(Number(newM.value) > 0) ? 1 : Number(newM.value), fixed: newFixed.value });

/** 置く形と中心。from があれば、そこから引っ張った大きさ（円は中心から、長方形は角から角） */
function shapeFrom(from: Vec | null, at: Vec): { shape: DynShape; x: number; y: number } {
	if (tool.value === 'circle') {
		if (from == null) return { shape: { kind: 'circle', r: Number(newR.value) }, x: at[0], y: at[1] };
		return { shape: { kind: 'circle', r: snap(Math.hypot(at[0] - from[0], at[1] - from[1]), grid.value.minor / 2) }, x: from[0], y: from[1] };
	}
	if (from == null) return { shape: { kind: 'box', w: Number(newW.value), h: Number(newH.value) }, x: at[0], y: at[1] };
	const size = (i: 0 | 1) => Number(Math.abs(at[i] - from[i]).toPrecision(12));
	return { shape: { kind: 'box', w: size(0), h: size(1) }, x: (from[0] + at[0]) / 2, y: (from[1] + at[1]) / 2 };
}

/** 道具で置く点。物体は方眼に、つなぐ点は近くの角や中心にも吸い付く */
function snapFor(at: Vec): Vec {
	const { minor } = grid.value;
	if (tool.value === 'circle' || tool.value === 'box' || tool.value === 'poly') return [snap(at[0], minor), snap(at[1], minor)];
	return snapAnchor(doc.value, at[0], at[1], tolerance(10), minor);
}

function finishPolygon(): void {
	const pts = points.value;
	points.value = [];
	accept(addPolygon(doc.value, pts, newBody()));
}

/** 道具で 1 点を押したときの処理（ポインターとキーボードの両方から）。from は、引っ張って離したときの始めの点。置いたら true */
function applyTool(at: Vec, from: Vec | null = null): boolean {
	if (started.value) return false;
	const d = doc.value;
	switch (tool.value) {
		case 'circle':
		case 'box': {
			const s = shapeFrom(from, at);
			return accept(addBody(d, s.shape, s.x, s.y, newBody()));
		}
		case 'poly': {
			const first = points.value.at(0);
			if (first != null && points.value.length >= 3 && Math.hypot(at[0] - first[0], at[1] - first[1]) < tolerance(10)) {
				finishPolygon();
				return true;
			}
			if (points.value.length >= DYN_LIMITS.vertices) {
				os.toast(i18n.tsx._mech._dyn.maxVertices({ n: DYN_LIMITS.vertices }));
				return false;
			}
			points.value = [...points.value, at];
			return true;
		}
		case 'spring':
		case 'rod': {
			const start = points.value.at(0) ?? from;
			if (start == null) {
				points.value = [at];
				return true;
			}
			points.value = [];
			return accept(tool.value === 'rod' ? addRod(d, start, at) : addSpring(d, start, at, { k: 100, c: 0 }));
		}
		case 'pin': return accept(addPin(d, at));
		case 'force': return accept(addForce(d, at));
		case 'select': return false;
	}
	return false;
}

//#endregion

//#region 見る範囲と描く

const stageEl = useTemplateRef('stageEl');
const canvasEl = useTemplateRef('canvasEl');
const view = shallowRef<DynView>(fitView(doc.value, 600, 400));
const grid = computed(() => gridStep(view.value.scale));
/** 指している点（道具の影と、線の途中を描く） */
const hover = shallowRef<Vec | null>(null);
/** 物体を引っ張って置いているときの、始めの点 */
const pullFrom = shallowRef<Vec | null>(null);
let raf: number | null = null;
/** 再生中に、物体（グラフに出すもの）が画面の端に近づいたら追いかけるか */
const follow = ref(true);
/** 追いかける前の範囲 */
let home: DynView | null = null;

function chase(): void {
	const i = doc.value.bodies.findIndex(b => b.id === graphTarget.value);
	const at = i < 0 ? undefined : pose()?.(i);
	if (at == null || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
	const next = followView(view.value, at.x, at.y);
	if (next === view.value) return;
	home ??= view.value;
	view.value = next;
}

function fit(): void {
	home = null;
	view.value = fitView(shownDoc(), view.value.w, view.value.h);
}

/** 近さの幅 [m]。キーボードの十字は方眼の上だけを動くので、方眼から外れた点にも届くようにする */
function tolerance(px: number): number {
	const t = px / view.value.scale;
	return cursor.value != null ? Math.max(t, grid.value.minor * 0.71) : t;
}

/** いま見えている形（途中まで進めてあれば、物体の位置をその時刻のものにする） */
function shownDoc(): DynDoc {
	const at = pose();
	return at == null ? doc.value : { ...doc.value, bodies: doc.value.bodies.map((b, i) => ({ ...b, ...at(i) })) };
}

function draw(): void {
	const canvas = canvasEl.value;
	if (canvas == null) return;
	if (playing.value && follow.value && drag == null) chase();
	const v = view.value;
	const ctx = prepareCanvas(canvas, v.w, v.h);
	if (ctx == null) return;
	const at = hover.value == null || started.value ? null : snapFor(hover.value);
	const placing = tool.value === 'circle' || tool.value === 'box';
	drawDyn(ctx, doc.value, v, {
		theme: dynTheme(canvas),
		pose: pose(),
		selected: selected.value,
		ghost: at != null && placing ? shapeFrom(pullFrom.value, at) : null,
		draft: points.value.length > 0 ? (at != null ? [...points.value, at] : points.value) : at != null && pullFrom.value != null && !placing ? [pullFrom.value, at] : null,
		cursor: cursor.value,
	});
}

function schedule(): void {
	// 再生中は、毎コマ描いている
	if (playing.value) return;
	raf ??= window.requestAnimationFrame(() => {
		raf = null;
		draw();
	});
}

watch([doc, view, selected, hover, points, pullFrom, tool], schedule);

//#endregion

//#region 選ぶ・動かす

/** 動かしている途中。base は始めの形で、動かすたびにそこから作り直す */
type Drag =
	| { kind: 'pan'; client: Vec; view: DynView }
	| { kind: 'item'; base: DynDoc; ref: DynRef; end: DynEnd | null; start: Vec; origin: Vec; moved: boolean };
let drag: Drag | null = null;
/** 動かし始めるまでの遊び [px]。指とペンは、押しただけでもぶれるので広くする */
let slack = 3;

function pick(at: Vec): DynRef | null {
	const d = shownDoc();
	return hitTest(d, at[0], at[1], tolerance(9), f => forceTip(d, f, view.value.scale));
}

function originOf(ref: DynRef, end: DynEnd | null): Vec {
	const item = findItem(doc.value, ref);
	if (item == null) return [0, 0];
	if (ref.kind === 'pin') return anchorWorld(doc.value, (item as DynPin).a);
	if (end != null) return anchorWorld(doc.value, (item as DynSpring)[end]);
	if (ref.kind === 'force') return anchorWorld(doc.value, item as DynForce);
	return ref.kind === 'body' ? [(item as DynBody).x, (item as DynBody).y] : [0, 0];
}

/** 指した所のものを掴む。選んでいるばね・棒は、端だけを付け替えられる */
function grab(at: Vec): boolean {
	const now = selected.value;
	const end = now == null || !selectedExists.value ? null : hitEnd(doc.value, now, at[0], at[1], tolerance(12));
	const ref = end != null ? now : pick(at);
	selected.value = ref;
	if (ref == null) return false;
	if (started.value || (end == null && (ref.kind === 'spring' || ref.kind === 'rod'))) return true;
	drag = { kind: 'item', base: doc.value, ref, end, start: at, origin: originOf(ref, end), moved: false };
	return true;
}

function dragTo(at: Vec): void {
	if (drag?.kind !== 'item') return;
	const raw: Vec = [drag.origin[0] + at[0] - drag.start[0], drag.origin[1] + at[1] - drag.start[1]];
	const { minor } = grid.value;
	const to: Vec = drag.ref.kind === 'body' ? [snap(raw[0], minor), snap(raw[1], minor)] : snapAnchor(drag.base, raw[0], raw[1], tolerance(10), minor);
	const r = moveItem(drag.base, drag.ref, to[0] - drag.origin[0], to[1] - drag.origin[1], drag.end);
	// 置けない所では、最後に置けた所のまま
	if (r.ok) doc.value = r.doc;
	drag.moved = true;
}

function commitDrag(): void {
	const d = drag;
	drag = null;
	if (d?.kind !== 'item' || doc.value === d.base) return;
	pushUndo(d.base);
	lastChange = { key: '', at: 0 };
	save();
}

function cancelDrag(): void {
	const d = drag;
	drag = null;
	if (d?.kind === 'item') doc.value = d.base;
}

const pointers = new Map<number, Vec>();
let pinchDistance: number | null = null;
/** 置く道具で押している指。離したときに置く（2 本目の指が来たら、拡大とみなして置かない） */
let placing: { id: number; client: Vec; at: Vec } | null = null;

/** 押している途中の操作を取りやめる */
function stopPointers(): void {
	cancelDrag();
	placing = null;
	pullFrom.value = null;
	pointers.clear();
	pinchDistance = null;
}

function worldAt(ev: PointerEvent | WheelEvent): Vec {
	const box = canvasEl.value?.getBoundingClientRect();
	return box == null ? [0, 0] : fromScreen(view.value, ev.clientX - box.left, ev.clientY - box.top);
}

const far = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function onPointerDown(ev: PointerEvent): void {
	// 右や中のボタンでは、つかまない
	if (ev.button !== 0) return;
	// キーボードで掴んだままなら、そこに置いてから
	if (cursor.value != null) commitDrag();
	hideCursor();
	canvasEl.value?.setPointerCapture(ev.pointerId);
	pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
	if (pointers.size === 2) {
		// 2 本指は拡大縮小だけ
		const [a, b] = [...pointers.values()];
		pinchDistance = far(a, b);
		cancelDrag();
		placing = null;
		pullFrom.value = null;
		hover.value = null;
		return;
	}
	if (pointers.size > 2) return;
	const at = worldAt(ev);
	if (tool.value !== 'select' && !started.value) {
		placing = { id: ev.pointerId, client: [ev.clientX, ev.clientY], at: snapFor(at) };
		// 指でも、離す前に置く位置の影が見えるように
		hover.value = at;
		return;
	}
	slack = ev.pointerType === 'touch' || ev.pointerType === 'pen' ? 8 : 3;
	if (!grab(at)) drag = { kind: 'pan', client: [ev.clientX, ev.clientY], view: view.value };
}

function onPointerMove(ev: PointerEvent): void {
	const client: Vec = [ev.clientX, ev.clientY];
	if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, client);
	if (pointers.size === 2 && pinchDistance != null) {
		const [a, b] = [...pointers.values()];
		const dist = far(a, b);
		if (dist > 0 && pinchDistance > 0) view.value = zoomView(view.value, dist / pinchDistance);
		pinchDistance = dist;
		return;
	}
	const at = worldAt(ev);
	if (tool.value !== 'select' && !started.value) {
		hover.value = at;
		// 物体は引っ張った大きさで、ばねと棒は引っ張った 2 点で置ける
		if (placing != null && pullFrom.value == null && points.value.length === 0 && ['circle', 'box', 'spring', 'rod'].includes(tool.value) && far(client, placing.client) > 8) pullFrom.value = placing.at;
		return;
	}
	if (drag == null || !pointers.has(ev.pointerId)) return;
	if (drag.kind === 'pan') {
		// 自分で動かしたら、追いかけるのをやめる
		if (playing.value) follow.value = false;
		view.value = { ...view.value, cx: drag.view.cx - (client[0] - drag.client[0]) / view.value.scale, cy: drag.view.cy + (client[1] - drag.client[1]) / view.value.scale };
		return;
	}
	if (!drag.moved && far(at, drag.start) * view.value.scale < slack) return;
	dragTo(at);
}

function onPointerUp(ev: PointerEvent): void {
	// 押したことになっていないもの（右ボタンなど）
	if (!pointers.delete(ev.pointerId)) return;
	if (pointers.size < 2) pinchDistance = null;
	if (placing?.id === ev.pointerId) {
		const from = pullFrom.value;
		placing = null;
		pullFrom.value = null;
		const box = canvasEl.value?.getBoundingClientRect();
		// 図の外で離したら置かない
		if (box != null && ev.clientX >= box.left && ev.clientX <= box.right && ev.clientY >= box.top && ev.clientY <= box.bottom) applyTool(snapFor(worldAt(ev)), from);
		if (ev.pointerType !== 'mouse') hover.value = null;
	}
	if (drag?.kind === 'item') commitDrag();
	drag = null;
}

function onPointerCancel(ev: PointerEvent): void {
	placing = null;
	pullFrom.value = null;
	cancelDrag();
	onPointerUp(ev);
}

function onPointerLeave(): void {
	if (placing == null) hover.value = null;
}

function onWheel(ev: WheelEvent): void {
	view.value = zoomView(view.value, ev.deltaY < 0 ? 1.15 : 1 / 1.15, worldAt(ev));
}

//#endregion

//#region 図のキーボード操作（矢印で十字を動かし、Enter・Space で押す、選んだものの上でもう一度押すと掴む、Delete で消す。Esc と Ctrl+Z は下の onKeydown）

const kbdHelpId = `mk-mech-dynamics-${genId()}`;
/** 十字の位置（キーボードで動かしている間だけ）と、隠したときの位置 */
const cursor = shallowRef<Vec | null>(null);
let lastCursor: Vec | null = null;
/** 読み上げの 1 行 */
const announce = ref('');
watch(cursor, schedule);

const ARROWS: Record<string, Vec> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

function hideCursor(): void {
	if (cursor.value == null) return;
	cursor.value = null;
	hover.value = null;
}

function onBlur(): void {
	if (cursor.value != null) commitDrag();
	hideCursor();
}

function setCursor(at: Vec): void {
	cursor.value = lastCursor = at;
	hover.value = at;
	// 画面の外に出たら、ついていく
	const v = view.value;
	const hw = v.w / 2 / v.scale * 0.9;
	const hh = v.h / 2 / v.scale * 0.9;
	const cx = Math.min(at[0] + hw, Math.max(at[0] - hw, v.cx));
	const cy = Math.min(at[1] + hh, Math.max(at[1] - hh, v.cy));
	if (cx !== v.cx || cy !== v.cy) view.value = { ...v, cx, cy };
}

const posText = (at: Vec) => i18n.tsx._mech._dyn.kbdAt({ x: fmt(at[0], 4), y: fmt(at[1], 4) });

function pressAt(at: Vec): void {
	setCursor(at);
	if (drag?.kind === 'item') {
		commitDrag();
		announce.value = i18n.ts._mech._dyn.kbdDropped;
		return;
	}
	if (tool.value === 'select' || started.value) {
		const before = selected.value;
		grab(at);
		const ref = selected.value;
		if (ref == null) {
			announce.value = i18n.ts._mech._sandbox.kbdNothing;
			return;
		}
		const name = dynItemName(doc.value, ref);
		// 1 回目は選ぶだけ。選んだものの上でもう一度押すと、矢印で動かせる
		if (drag != null && before?.kind === ref.kind && before.id === ref.id) {
			announce.value = i18n.tsx._mech._dyn.kbdGrabbed({ name });
		} else {
			drag = null;
			announce.value = i18n.tsx._mech._sandbox.kbdSelected({ name });
		}
		return;
	}
	const count = points.value.length;
	const before = doc.value;
	const ok = applyTool(snapFor(at));
	if (doc.value !== before && selected.value != null) announce.value = i18n.tsx._mech._sandbox.kbdPlaced({ name: dynItemName(doc.value, selected.value) });
	else if (ok && points.value.length > count) announce.value = i18n.tsx._mech._dyn.kbdPoint({ n: points.value.length });
	else announce.value = i18n.ts._mech._sandbox.kbdNotPlaced;
}

function onStageKeydown(ev: KeyboardEvent): void {
	if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
	const dir = Object.hasOwn(ARROWS, ev.key) ? ARROWS[ev.key] : null;
	const isPress = ev.key === 'Enter' || ev.key === ' ';
	const isDelete = ev.key === 'Delete' || ev.key === 'Backspace';
	const isCancel = ev.key === 'Escape' && (drag?.kind === 'item' || points.value.length > 0);
	if (dir == null && !isPress && !isCancel && !(isDelete && cursor.value != null)) return;
	const { minor } = grid.value;
	const at: Vec = cursor.value ?? (lastCursor != null && isOnScreen(lastCursor) ? lastCursor : [snap(view.value.cx, minor), snap(view.value.cy, minor)]);
	if (dir != null) {
		// 方眼 1 目ずつ。Shift で 10 目
		const n = ev.shiftKey ? 10 : 1;
		const lim = DYN_LIMITS.coord;
		const next: Vec = cursor.value == null ? at : [Math.max(-lim, Math.min(lim, snap(at[0] + dir[0] * n * minor, minor))), Math.max(-lim, Math.min(lim, snap(at[1] + dir[1] * n * minor, minor)))];
		setCursor(next);
		if (drag?.kind === 'item') {
			dragTo(next);
			announce.value = posText(next);
		} else {
			const hit = pick(next);
			announce.value = hit == null ? posText(next) : `${posText(next)} ${dynItemName(doc.value, hit)}`;
		}
	} else if (isCancel) {
		cancelDrag();
		points.value = [];
		announce.value = i18n.ts._mech._dyn.kbdCancelled;
	} else if (isDelete) {
		cancelDrag();
		const hit = pick(at);
		// 十字の下に何も無ければ、選んでいるものを消す（下の onKeydown に任せる）
		if (hit == null) return;
		const name = dynItemName(doc.value, hit);
		selected.value = hit;
		deleteSelected();
		announce.value = started.value ? i18n.ts._mech._dyn.lockedHint : i18n.tsx._mech._sandbox.kbdDeleted({ name });
	} else if (!ev.repeat) {
		pressAt(at);
	}
	ev.preventDefault();
	ev.stopPropagation();
}

function isOnScreen([x, y]: Vec): boolean {
	const v = view.value;
	return Math.abs(x - v.cx) * v.scale <= v.w / 2 && Math.abs(y - v.cy) * v.scale <= v.h / 2;
}

function onKeydown(ev: KeyboardEvent): void {
	if (keyScreens.at(-1) !== keyScreen) return;
	const target = ev.target as HTMLElement | null;
	if (target != null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
	if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
		ev.preventDefault();
		if (ev.shiftKey) redo(); else undo();
	} else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
		ev.preventDefault();
		redo();
	} else if (ev.key === 'Delete' || ev.key === 'Backspace') {
		if (selected.value != null) {
			ev.preventDefault();
			deleteSelected();
		}
	} else if (ev.key === 'Escape') {
		cancelDrag();
		setTool('select');
		selected.value = null;
		hideCursor();
	}
}

//#endregion

//#region 開く・保存・共有

/** 開いたものと入れ替える（「元に戻す」で戻せる） */
function replaceWith(next: DynDoc): void {
	change(next);
	selected.value = null;
	lastBody.value = null;
	points.value = [];
	setTool('select');
	samplesOpen.value = false;
	fit();
}

function openSample(s: typeof DYN_SAMPLES[number]): void {
	replaceWith({ ...s.make(), title: i18n.ts._mech._dyn._sample[s.key].title });
}

function loadText(text: string): void {
	const r = parseDyn(text);
	if (r.ok) replaceWith(r.doc);
	else os.alert({ type: 'error', text: dynReadErrorText(r) });
}

/** 添付の帯から渡されたものを受け取る（1 回だけ）。置いたものがあれば、先に聞く */
async function takeHandoff(): Promise<void> {
	if (props.open !== 'handoff') return;
	let raw: string | null = null;
	try {
		raw = window.sessionStorage.getItem(DYN_HANDOFF_KEY);
		window.sessionStorage.removeItem(DYN_HANDOFF_KEY);
	} catch {
		// 使えなければ、保存してあったもののまま
	}
	if (raw == null) return;
	if (!isEmptyDyn(doc.value) && serializeDyn(doc.value) !== raw) {
		const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mech._dyn.replaceConfirm });
		if (canceled) return;
	}
	loadText(raw);
}

/** ファイルにする文。読み直せない形なら、知らせて null */
function toFile(): string | null {
	const json = exportDyn(doc.value);
	if (json == null) os.alert({ type: 'error', text: i18n.ts._mech._dyn._file.notExportable });
	return json;
}

function saveFile(): void {
	const json = toFile();
	if (json == null) return;
	const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
	const a = window.document.createElement('a');
	a.href = url;
	a.download = dynFileName(doc.value.title);
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileEl = useTemplateRef('fileEl');

function openFile(): void {
	fileEl.value?.click();
}

async function onFileChosen(ev: Event): Promise<void> {
	const input = ev.target as HTMLInputElement;
	const file = input.files?.[0];
	input.value = '';
	if (file == null) return;
	if (file.size > DYN_FILE_BYTES) {
		os.alert({ type: 'error', text: dynReadErrorText({ ok: false, reason: 'limit' }) });
		return;
	}
	loadText(await file.text());
}

async function loadDrive(): Promise<void> {
	const files = await chooseDriveFile({ multiple: false });
	const f = files.at(0);
	if (f == null) return;
	if (f.size > DYN_FILE_BYTES) {
		os.alert({ type: 'error', text: dynReadErrorText({ ok: false, reason: 'limit' }) });
		return;
	}
	try {
		const buf = await fetchWithLimit(f.url, DYN_FILE_BYTES);
		loadText(new TextDecoder().decode(buf));
	} catch {
		os.alert({ type: 'error', text: i18n.ts._mech._dyn._file.loadFailed });
	}
}

async function clearAll(): Promise<void> {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mech._sandbox.clearConfirm });
	if (canceled) return;
	change(emptyDyn());
	selected.value = null;
}

const sharing = ref(false);

async function share(): Promise<void> {
	if (sharing.value) return;
	const json = toFile();
	if (json == null) return;
	sharing.value = true;
	try {
		const { title } = doc.value;
		const blob = new Blob([json], { type: 'application/json' });
		const file = await uploadFile(blob, { name: dynFileName(title) }).filePromise;
		const text = title.trim() !== '' ? i18n.tsx._mech._dyn.shareTextWithTitle({ title }) : i18n.ts._mech._dyn.shareText;
		os.post({ initialText: `${text}\n#MechDynamics`, initialFiles: [file], instant: true });
	} catch {
		// 取りやめたとき・上げられなかったとき（アップロードの側で知らせる）
	} finally {
		sharing.value = false;
	}
}

//#endregion

/** キー操作と、別の画面の保存の知らせを受けるか。ほかのページに移ってページが残っている間（KeepAlive）は受けない */
let listening = false;

const keyScreen = Symbol();

function releaseKeys(): void {
	const i = keyScreens.indexOf(keyScreen);
	if (i >= 0) keyScreens.splice(i, 1);
}

/** 触ったか開いたので、キー操作をこの画面で受ける */
function claimKeys(): void {
	if (!listening || keyScreens.at(-1) === keyScreen) return;
	releaseKeys();
	keyScreens.push(keyScreen);
}

function listen(on: boolean): void {
	if (on === listening) return;
	listening = on;
	if (on) {
		claimKeys();
		window.addEventListener('keydown', onKeydown);
		stored.start();
	} else {
		// 残った画面のうち、最後に触ったものが受ける
		releaseKeys();
		window.removeEventListener('keydown', onKeydown);
		stored.stop();
	}
}

let resizeObserver: ResizeObserver | null = null;

function resize(): void {
	const el = stageEl.value;
	if (el == null || el.clientWidth === 0) return;
	view.value = { ...view.value, w: el.clientWidth, h: el.clientHeight };
}

onMounted(() => {
	if (stageEl.value != null) {
		resizeObserver = new ResizeObserver(resize);
		resizeObserver.observe(stageEl.value);
	}
	resize();
	fit();
	schedule();
	listen(true);
	nextTick(takeHandoff);
});

onActivated(() => {
	listen(true);
	syncSaved();
	schedule();
	// 残っていたページを、もう一度「砂場で開く」で開いたとき
	nextTick(takeHandoff);
});

function leave(): void {
	listen(false);
	stopPointers();
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
}

onDeactivated(leave);

onUnmounted(() => {
	leave();
	resizeObserver?.disconnect();
	resizeObserver = null;
});

definePage(() => ({
	title: i18n.ts._mech._dyn.title,
	icon: 'ti ti-atom',
}));
</script>

<style lang="scss" module>
.panel {
	padding: 12px 16px;
}

.subtitle, .foldHead {
	font-weight: bold;
}

.foldHead {
	text-align: left;
}

.samples {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
	gap: 8px;
}

.sample {
	display: flex;
	flex-direction: column;
	gap: 2px;
	padding: 8px 12px;
	border-radius: 8px;
	text-align: left;
	background: var(--MI_THEME-buttonBg);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.toolbar {
	display: flex;
	flex-wrap: wrap;
	gap: 8px 16px;
	align-items: center;
}

.segment {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	align-items: center;
}

.toolButton {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 6px 10px;
	border-radius: 8px;
	background: var(--MI_THEME-buttonBg);
	font-size: 0.9em;

	&:hover:not(:disabled) {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.5;
	}
}

.active {
	background: var(--MI_THEME-accent) !important;
	color: var(--MI_THEME-fgOnAccent);
}

@media (max-width: 600px) {
	.toolText {
		display: none;
	}
}

.params {
	display: flex;
	flex-wrap: wrap;
	gap: 12px;
	align-items: flex-end;
}

.param {
	width: 9em;
}

.hint {
	font-size: 0.9em;
	opacity: 0.8;
}

.stage {
	position: relative;
	height: min(60vh, 540px);
	min-height: 260px;
	border-radius: var(--MI-radius);
	overflow: hidden;
	background: var(--MI_THEME-panel);
	border: solid 1px var(--MI_THEME-divider);
}

.canvas {
	display: block;
	width: 100%;
	height: 100%;
	touch-action: none;
	user-select: none;
	cursor: grab;
}

.canvas:focus-visible {
	outline: solid 2px var(--MI_THEME-focus);
	outline-offset: -2px;
}

.placing {
	cursor: crosshair;
}

.srOnly {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}

.zoomButtons {
	position: absolute;
	right: 8px;
	bottom: 8px;
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.zoomButton {
	width: 32px;
	height: 32px;
	border-radius: 8px;
	background: var(--MI_THEME-buttonBg);
	box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.empty {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 24px;
	text-align: center;
	opacity: 0.6;
	pointer-events: none;
}

.time {
	font-variant-numeric: tabular-nums;
}

.error {
	color: var(--MI_THEME-error);
	font-size: 0.9em;
}

.warn {
	color: var(--MI_THEME-warn);
	font-size: 0.9em;
}

.small {
	font-size: 0.85em;
	opacity: 0.8;
}

.howTo {
	margin: 8px 0;
	padding-left: 1.4em;
	line-height: 1.7;
}
</style>
