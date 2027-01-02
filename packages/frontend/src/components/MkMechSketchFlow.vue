<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 描いた絵のまわりの流れ（/mech-sketch。Mech-Misskey で追加）。「流す」を押すと、板が流れの図に替わる -->
<template>
<div class="_panel" :class="$style.panel">
	<div v-if="badLink" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._sketch.badLink }}</div>
	<div :class="$style.note">{{ i18n.ts._mech._sketch.flowIntro }}</div>

	<template v-if="!showFlow">
		<div :class="$style.row" role="group" :aria-label="i18n.ts._mech._sketch.tool">
			<MkButton v-for="w in TOOLS" :key="w" small :primary="tool === w" :aria-pressed="tool === w" @keydown.enter.stop @click="tool = w"><i :class="w === 0 ? 'ti ti-shape' : 'ti ti-pencil'"></i> {{ i18n.ts._mech._sketch.pens[PEN_NAMES[w]] }}</MkButton>
		</div>
		<MkMechSketchBoard ref="boardEl" :label="i18n.ts._mech._sketch.flowBoard" @draft="draft = $event" @stroke="addStroke">
			<g :class="$style.ink">
				<path v-for="(s, i) in strokes" :key="i" :d="pathOf(s.points, s.width === 0)" :class="s.width === 0 ? $style.fill : null" :stroke-width="s.width"/>
				<path v-if="draft != null" :d="pathOf(draft, tool === 0)" :class="tool === 0 ? $style.fillDraft : null" :stroke-width="tool === 0 ? 1 : tool"/>
			</g>
			<path :class="$style.wind" d="M4 12h22m-5 -4l5 4l-5 4M4 168h22m-5 -4l5 4l-5 4"/>
		</MkMechSketchBoard>
		<div :class="$style.note">{{ i18n.ts._mech._sketch.keyHint }}</div>
		<div :class="$style.row">
			<MkButton small :disabled="past.length === 0" @keydown.enter.stop @click="undo"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._sketch.undo }}</MkButton>
			<MkButton small :disabled="strokes.length === 0" @keydown.enter.stop @click="edit([])"><i class="ti ti-trash"></i> {{ i18n.ts._mech._sketch.clear }}</MkButton>
		</div>
		<div :class="$style.row" role="group" :aria-label="i18n.ts._mech._sketch.samples">
			<span :class="$style.rowLabel">{{ i18n.ts._mech._sketch.samples }}</span>
			<MkButton v-for="k in FLOW_SAMPLES" :key="k" small @keydown.enter.stop @click="edit(flowSample(k))">{{ i18n.ts._mech._sketch.flowSample[k] }}</MkButton>
		</div>
	</template>

	<template v-else>
		<!-- 画面の外に出たら止めるので、見ている入れ物を useCfdRun に渡す -->
		<div v-show="state !== 'diverged'" ref="boxEl" :class="$style.view">
			<MkCfdView v-if="info != null && snapshot != null" :info="info" :snapshot="snapshot" :show="show" :particles="!reduceMotion" :running="running" :maxHeight="420" :ariaLabel="sceneLabel"/>
		</div>
		<div :class="$style.row">
			<MkSelect v-model="show" :items="SHOW_ITEMS" small>
				<template #label>{{ i18n.ts._mech._cfdLab.show }}</template>
			</MkSelect>
			<MkButton small @keydown.enter.stop @click="editAgain"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._sketch.backToBoard }}</MkButton>
		</div>
	</template>

	<div :class="$style.row">
		<MkSelect v-model="re" :items="RE_ITEMS" small :disabled="running">
			<template #label>{{ i18n.ts._mech._sketch.re }}</template>
		</MkSelect>
		<MkSelect v-model="grid" :items="GRID_ITEMS" small :disabled="running">
			<template #label>{{ i18n.ts._mech._sketch.grid }}</template>
		</MkSelect>
	</div>
	<div :class="$style.note">{{ i18n.ts._mech._sketch.reNote }}</div>

	<div ref="runRowEl" :class="$style.row">
		<!-- 始めると「止める」に替わる。ボタンを作り直すと焦点が消えるので、同じボタンの中身だけを替える -->
		<MkButton :primary="!running" :danger="running" :disabled="strokes.length === 0 && !running" @keydown.enter.stop="(ev: KeyboardEvent) => { if (ev.repeat) ev.preventDefault(); }" @click="toggleRun">
			<template v-if="running"><i class="ti ti-player-stop"></i> {{ i18n.ts._mech._sph.stop }}</template>
			<template v-else><i class="ti ti-player-play"></i> {{ i18n.ts._mech._sph.run }}</template>
		</MkButton>
		<MkButton v-if="showFlow && state === 'diverged' && slower != null" primary @keydown.enter.stop @click="runSlower"><i class="ti ti-player-track-prev"></i> {{ i18n.tsx._mech._sketch.runSlower({ re: slower }) }}</MkButton>
		<span v-if="running && snapshot != null && info != null" :class="$style.note">{{ i18n.tsx._mech._sketch.progress({ p: Math.floor(100 * snapshot.step / info.steps) }) }}</span>
	</div>
	<!-- 読み上げで知らせる入れ物は常に置き、中の文だけを出し入れする -->
	<div role="status" :class="$style.status">{{ message }}</div>
	<div :class="$style.note">{{ i18n.ts._mech._sketch.flowNote }}</div>

	<div :class="$style.share">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-share"></i> {{ i18n.ts.share }}</div>
		<div v-if="strokes.length > 0 && link == null" :class="$style.warn">{{ i18n.ts._mech._sketch.linkTooLong }}</div>
		<MkSwitch v-if="$i != null" :modelValue="withImage && canImage" :disabled="!canImage" @update:modelValue="v => withImage = v">
			<template #label>{{ i18n.ts._mech._sketch.withImage }}</template>
			<template #caption>{{ i18n.ts._mech._sketch.withImageNote }}</template>
		</MkSwitch>
		<div :class="$style.row">
			<MkButton small :disabled="link == null" @keydown.enter.stop @click="copyLink"><i class="ti ti-link"></i> {{ i18n.ts.copyLink }}</MkButton>
			<MkButton v-if="$i != null" small primary :disabled="link == null || sharing || running" @keydown.enter.stop @click="share"><i class="ti ti-share"></i> {{ i18n.ts.shareWithNote }}</MkButton>
		</div>
	</div>
</div>
</template>

<script lang="ts">
/** 描いた絵の控え。ページを離れて作り直されたあとも残す（読み込み直すと消える） */
const shelf: { strokes: Stroke[]; re: SketchRe } = { strokes: [], re: 100 };
</script>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { url } from '@@/js/config.js';
import MkButton from '@/components/MkButton.vue';
import MkCfdView from '@/components/MkCfdView.vue';
import MkMechSketchBoard from '@/components/MkMechSketchBoard.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { SKETCH_RES } from '@/utility/cfd-sketch-plan.js';
import type { SketchFlowInput, SketchGrid, SketchRe } from '@/utility/cfd-sketch-plan.js';
import { useCfdRun } from '@/utility/cfd-run.js';
import { PEN_WIDTHS, SKETCH_MAX_POINTS, SKETCH_MAX_STROKES, countPoints, toStroke } from '@/utility/sketch.js';
import type { Pt, Stroke } from '@/utility/sketch.js';
import { decodeSketch, encodeSketch } from '@/utility/sketch-link.js';
import { FLOW_SAMPLES, flowSample } from '@/utility/sketch-samples.js';
import { sphStateText } from '@/utility/sph-text.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { deviceKind } from '@/utility/device-kind.js';
import { uploadFile } from '@/utility/drive.js';
import { prefer } from '@/preferences.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** 共有された絵（utility/sketch-link.ts の文字） */
	link?: string;
}>();

const emit = defineEmits<{
	/** リンクの絵か条件を直した（もうリンクのとおりではない） */
	(ev: 'leaveLink'): void;
}>();

const TOOLS: Stroke['width'][] = [...PEN_WIDTHS, 0];
const PEN_NAMES = { 4: 'thin', 8: 'medium', 14: 'thick', 0: 'fill' } as const;
const RE_ITEMS = SKETCH_RES.map(value => ({ value, label: String(value) }));
const GRID_ITEMS = [
	{ value: 'normal' as const, label: i18n.ts._mech._sketch.grids.normal },
	{ value: 'fine' as const, label: i18n.ts._mech._sketch.grids.fine },
];
const SHOW_ITEMS = [
	{ value: 'vort' as const, label: i18n.ts._mech._cfdLab.showKinds.vort },
	{ value: 'speed' as const, label: i18n.ts._mech._cfdLab.showKinds.speed },
];
/** 元に戻せる回数 */
const UNDO_MAX = 50;

const reduceMotion = !prefer.s.animation || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 共有された絵で開いたときの、絵と条件 */
const opened = props.link != null ? decodeSketch(props.link) : null;
/** 開いているリンクの絵の文字。リンクで開いていなければ undefined、読めないリンクなら null */
let linked: string | null | undefined = props.link == null ? undefined : opened == null ? null : encodeSketch(opened);

const tool = ref<Stroke['width']>(8);
const strokes = shallowRef<Stroke[]>(opened?.strokes ?? (props.link == null ? shelf.strokes : []));
const past = shallowRef<Stroke[][]>([]);
const draft = shallowRef<Pt[] | null>(null);
const re = ref<SketchRe>(opened?.re ?? (props.link == null ? shelf.re : 100));
const grid = ref<SketchGrid>(deviceKind === 'desktop' ? 'fine' : 'normal');
const show = ref<'vort' | 'speed'>('vort');
const showFlow = ref(false);
const badLink = ref(props.link != null && opened == null);
/** 描けなかった理由など */
const notice = ref('');

watch([strokes, re], () => {
	// 直していないリンクの絵では、自分の絵の控えを替えない
	if (linked !== undefined && link.value === linked) return;
	shelf.strokes = strokes.value;
	shelf.re = re.value;
});

// 前に開いたページが残っていても、いちばん新しい絵を出す（「元に戻す」で、ここにあった絵に戻せる）
onActivated(() => {
	if (props.link != null || strokes.value === shelf.strokes) return;
	const latest = { ...shelf };
	backToBoard();
	replace(latest.strokes);
	re.value = latest.re;
});

//#region 絵

function pathOf(points: readonly Pt[], closed: boolean): string {
	// 1 点だけの線も丸い点として見えるよう、長さ 0 の線を足す
	const d = `M${points.map(p => `${p[0]} ${p[1]}`).join('L')}`;
	return closed ? `${d}Z` : points.length === 1 ? `${d}h0` : d;
}

function replace(next: Stroke[]) {
	past.value = [...past.value, strokes.value].slice(-UNDO_MAX);
	strokes.value = next;
	notice.value = '';
}

/** 絵を自分で直す */
function edit(next: Stroke[]) {
	replace(next);
	badLink.value = false;
}

function undo() {
	const prev = past.value.at(-1);
	if (prev == null) return;
	past.value = past.value.slice(0, -1);
	strokes.value = prev;
	notice.value = '';
}

function addStroke(raw: Pt[]) {
	const s = toStroke(raw, tool.value);
	if (s == null) {
		notice.value = i18n.ts._mech._sketch.fillTooSmall;
		return;
	}
	const next = [...strokes.value, s];
	if (next.length > SKETCH_MAX_STROKES || countPoints(next) > SKETCH_MAX_POINTS) {
		notice.value = i18n.ts._mech._sketch.tooManyLines;
		return;
	}
	edit(next);
}

watch(() => props.link, v => {
	if (v == null) return;
	const setup = decodeSketch(v);
	linked = setup == null ? null : encodeSketch(setup);
	badLink.value = setup == null;
	if (setup == null) return;
	backToBoard();
	replace(setup.strokes);
	re.value = setup.re;
});

//#endregion

//#region 計算

const boxEl = useTemplateRef('boxEl');
const { info, snapshot, state, prepare, start, stop } = useCfdRun(boxEl, (): SketchFlowInput | null => strokes.value.length > 0 ? { kind: 'sketch', strokes: strokes.value, re: re.value, grid: grid.value } : null);
const running = computed(() => state.value === 'running');

const boardEl = useTemplateRef('boardEl');
const runRowEl = useTemplateRef('runRowEl');
/** 押すたびに増やす番号。図を出すのを待つ間に、止めたか離れたかを見分ける */
let turn = 0;

async function run() {
	if (running.value || strokes.value.length === 0) return;
	notice.value = '';
	draft.value = null;
	prepare();
	if (info.value == null) {
		notice.value = i18n.ts._mech._sketch.vanished;
		return;
	}
	const mine = ++turn;
	showFlow.value = true;
	await nextTick();
	if (turn !== mine) return;
	// 図が画面の外にあると、外に出たとみなされて止まるので、先に見える所へ動かす（ゆっくり動かすと間に合わない）
	boxEl.value?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
	start();
}

function halt() {
	turn++;
	stop();
}

function toggleRun(ev: MouseEvent) {
	// 続けて 2 回押したときに、始めてすぐ止めたり、止めてすぐ始めたりしない
	if (ev.detail >= 2) return;
	if (running.value) halt();
	else void run();
}

function backToBoard() {
	halt();
	showFlow.value = false;
}

/** 流れの図から板に戻る。押したボタンは消えるので、焦点を板に移す */
async function editAgain() {
	backToBoard();
	await nextTick();
	boardEl.value?.focus();
}

/** ひとつ遅い流れ（レイノルズ数）。無ければ null */
const slower = computed(() => {
	const i = SKETCH_RES.indexOf(info.value?.re as SketchRe);
	return i > 0 ? SKETCH_RES[i - 1] : null;
});

function runSlower() {
	if (slower.value == null) return;
	re.value = slower.value;
	// 押したボタンは消えるので、焦点を隣の「止める」に移す
	runRowEl.value?.querySelector('button')?.focus();
	void run();
}

const message = computed(() => {
	if (notice.value !== '') return notice.value;
	if (!showFlow.value) return '';
	if (state.value === 'diverged') return slower.value != null ? i18n.ts._mech._sketch.diverged : i18n.ts._mech._sketch.divergedSlowest;
	return sphStateText(state.value) ?? '';
});

const sceneLabel = computed(() => i18n.tsx._mech._sketch.flowScene({ re: info.value?.re ?? re.value, what: i18n.ts._mech._cfdLab.showKinds[show.value] }));

onDeactivated(halt);

//#endregion

//#region 共有

const link = computed(() => encodeSketch({ strokes: strokes.value, re: re.value }));
const linkUrl = computed(() => `${url}/mech-sketch?s=${link.value}`);
// リンクの絵を直したら、読み込み直しても戻らないように知らせる
watch(link, v => {
	if (linked === undefined || v === linked) return;
	linked = undefined;
	emit('leaveLink');
});
const withImage = ref(false);
const sharing = ref(false);
/** 流れの図が出ていて、いまの条件で流したものなら、画像を付けられる */
const canImage = computed(() => showFlow.value && !running.value && state.value !== 'diverged' && info.value?.re === re.value && (snapshot.value?.step ?? 0) > 0);

function copyLink() {
	if (link.value != null) copyToClipboard(linkUrl.value);
}

async function flowImage(): Promise<Blob | null> {
	const from = boxEl.value?.querySelector('canvas');
	if (from == null || from.width === 0) return null;
	// 図の外は透けているので、板の色を敷く
	const canvas = window.document.createElement('canvas');
	canvas.width = from.width;
	canvas.height = from.height;
	const ctx = canvas.getContext('2d');
	if (ctx == null) return null;
	ctx.fillStyle = getComputedStyle(from).getPropertyValue('--MI_THEME-panel').trim() || '#fff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.drawImage(from, 0, 0);
	try {
		const { encodeFigurePng } = await import('@/utility/mech-figure-image.js');
		const png = await encodeFigurePng(canvas);
		return 'blob' in png ? png.blob : null;
	} catch {
		// 部品を読み込めなかったときも、画像を作れなかったと知らせる
		return null;
	}
}

async function share() {
	if (link.value == null || sharing.value) return;
	sharing.value = true;
	const initialText = `${i18n.ts._mech._sketch.flowShareText}\n${linkUrl.value}\n#MechSketch`;
	try {
		if (!withImage.value || !canImage.value) {
			os.post({ initialText, instant: true });
			return;
		}
		const blob = await flowImage();
		if (blob == null) {
			os.alert({ type: 'error', text: i18n.ts._mech._sketch.imageFailed });
			return;
		}
		const file = await uploadFile(blob, { name: 'mech-sketch.png' }).filePromise;
		os.post({ initialText, initialFiles: [file], instant: true });
	} catch {
		// アップロードの失敗は uploadFile が知らせる
	} finally {
		sharing.value = false;
	}
}

//#endregion
</script>

<style lang="scss" module>
.panel {
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding: 12px 14px;
}

.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.rowLabel,
.note {
	font-size: 85%;
	opacity: 0.8;
}

.ink {
	fill: none;
	stroke: currentColor;
	stroke-linecap: round;
	stroke-linejoin: round;
}

.fill {
	fill: currentColor;
	stroke: none;
}

.fillDraft {
	fill: currentColor;
	fill-opacity: 0.3;
}

.wind {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.5;
	stroke-linecap: round;
	stroke-linejoin: round;
	pointer-events: none;
}

.view {
	display: flex;
	justify-content: center;
	width: 100%;
	/* 画面の外から動かしたとき、上に貼り付いたヘッダーに隠れないように */
	scroll-margin: calc(var(--MI-stickyTop, 0px) + 8px) 0 calc(var(--MI-stickyBottom, 0px) + 8px);
}

.status {
	font-size: 90%;
}

.warn {
	color: color-mix(in srgb, var(--MI_THEME-warn) 75%, var(--MI_THEME-fg));
	font-size: 90%;
}

.share {
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding-top: 8px;
	border-top: solid 0.5px var(--MI_THEME-divider);
}

.subtitle {
	font-weight: bold;
}
</style>
