<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 落書きの強度試験（/mech-sketch。Mech-Misskey で追加）。描いた輪郭と穴に、持つ所と押す所をなぞって付け、応力の集まる所を色で見る。数は出さない（輪郭の丸め方で最大の応力が 2 倍ほど変わるため） -->
<template>
<div class="_panel" :class="$style.panel">
	<div :class="$style.note">{{ i18n.ts._mech._sketch.strengthIntro }}</div>

	<template v-if="result == null">
		<div :class="$style.row" role="group" :aria-label="i18n.ts._mech._sketch.tool">
			<MkButton v-for="t in TOOLS" :key="t.key" small :primary="tool === t.key" :aria-pressed="tool === t.key" :disabled="solving || (t.key !== 'outline' && part.outline.length === 0)" @keydown.enter.stop @click="tool = t.key"><i :class="t.icon"></i> {{ i18n.ts._mech._sketch.tools[t.key] }}</MkButton>
		</div>
		<div :class="$style.note">{{ i18n.ts._mech._sketch.toolNote[tool] }}</div>
		<MkMechSketchBoard ref="boardEl" :label="i18n.ts._mech._sketch.strengthBoard" :disabled="solving" @draft="draft = $event" @stroke="onStroke">
			<path v-if="part.outline.length > 0" :class="$style.shape" fill-rule="evenodd" :d="shapePath"/>
			<g :class="$style.hold"><path v-for="t in part.holds" :key="`${t.kind}${t.i}`" :d="targetPath(part, t)"/></g>
			<g :class="$style.push">
				<path v-for="t in part.pushes" :key="`${t.kind}${t.i}`" :d="targetPath(part, t)"/>
				<path v-for="(d, i) in arrows" :key="i" :class="$style.arrow" :d="d"/>
			</g>
			<circle v-if="draftHole != null" :class="$style.draft" :cx="draftHole.x" :cy="draftHole.y" :r="draftHole.r"/>
			<path v-else-if="draft != null" :class="[$style.draft, tool === 'outline' ? null : $style.trace]" :d="draftPath"/>
		</MkMechSketchBoard>
		<div :class="$style.note">{{ i18n.ts._mech._sketch.keyHint }}</div>
		<div :class="$style.row">
			<MkButton small :disabled="past.length === 0 || solving" @keydown.enter.stop @click="undo"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._sketch.undo }}</MkButton>
			<MkButton small :disabled="part.outline.length === 0 || solving" @keydown.enter.stop @click="clear"><i class="ti ti-trash"></i> {{ i18n.ts._mech._sketch.clear }}</MkButton>
		</div>
		<div :class="$style.row" role="group" :aria-label="i18n.ts._mech._sketch.samples">
			<span :class="$style.rowLabel">{{ i18n.ts._mech._sketch.samples }}</span>
			<MkButton v-for="k in PART_SAMPLES" :key="k" small :disabled="solving" @keydown.enter.stop @click="openSample(k)">{{ i18n.ts._mech._sketch.partSample[k] }}</MkButton>
		</div>
	</template>

	<template v-else>
		<div ref="sceneEl" :class="$style.scene">
			<MkCaeView :model="result.model" :mesh="result.mesh" :field="result.field" :scalar="result.scalar" qualitative :ariaLabel="i18n.ts._mech._sketch.strengthScene"/>
		</div>
		<div :class="$style.row">
			<MkButton small @keydown.enter.stop @click="backToBoard"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._sketch.backToBoard }}</MkButton>
		</div>
	</template>

	<div :class="$style.row">
		<MkSelect v-model="settings.dir" :items="DIR_ITEMS" small :disabled="solving">
			<template #label>{{ i18n.ts._mech._sketch.pushDir }}</template>
		</MkSelect>
		<MkSelect v-model="settings.material" :items="MATERIAL_ITEMS" small :disabled="solving">
			<template #label>{{ i18n.ts._mech._sketch.material }}</template>
		</MkSelect>
		<MkSelect v-model="settings.size" :items="SIZE_ITEMS" small :disabled="solving">
			<template #label>{{ i18n.ts._mech._sketch.size }}</template>
		</MkSelect>
		<MkSelect v-model="settings.thickness" :items="THICKNESS_ITEMS" small :disabled="solving">
			<template #label>{{ i18n.ts._mech._sketch.thickness }}</template>
		</MkSelect>
	</div>

	<div :class="$style.row">
		<!-- 始めると「止める」に替わる。ボタンを作り直すと焦点が消えるので、同じボタンの中身だけを替える -->
		<MkButton :primary="!solving" :danger="solving" :disabled="problem != null && !solving" @keydown.enter.stop="(ev: KeyboardEvent) => { if (ev.repeat) ev.preventDefault(); }" @click="toggleSolve">
			<template v-if="solving"><i class="ti ti-player-stop"></i> {{ i18n.ts._mech._sph.stop }}</template>
			<template v-else><i class="ti ti-player-play"></i> {{ i18n.ts._mech._sketch.test }}</template>
		</MkButton>
	</div>
	<!-- 読み上げで知らせる入れ物は常に置き、中の文だけを出し入れする -->
	<div role="status" :class="[$style.status, result != null && !solving ? $style.lead : null]">{{ message }}</div>
	<div :class="$style.note">{{ i18n.ts._mech._sketch.strengthNote }}</div>

	<div :class="$style.share">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-share"></i> {{ i18n.ts._mech._sketch.more }}</div>
		<div :class="$style.note">{{ i18n.ts._mech._sketch.moreNote }}</div>
		<div :class="$style.row">
			<MkButton small :disabled="problem != null || solving" @keydown.enter.stop @click="openCae"><i class="ti ti-chart-dots-3"></i> {{ i18n.ts._mech._sketch.openCae }}</MkButton>
			<MkButton v-if="$i != null" small primary :disabled="problem != null || solving || sharing" @keydown.enter.stop @click="share"><i class="ti ti-share"></i> {{ i18n.ts.shareWithNote }}</MkButton>
		</div>
	</div>
</div>
</template>

<script lang="ts">
/** 描いた形と条件の控え。ページを離れて作り直されたあとも残す（読み込み直すと消える） */
const shelf: { part: Part; settings: PartSettings } = { part: emptyPart(), settings: { ...DEFAULT_SETTINGS } };
</script>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onUnmounted, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkCaeView from '@/components/MkCaeView.vue';
import MkMechSketchBoard from '@/components/MkMechSketchBoard.vue';
import MkSelect from '@/components/MkSelect.vue';
import { startCae } from '@/utility/cae-client.js';
import type { CaeJob } from '@/utility/cae-client.js';
import type { CaeErrorCode, CaeStaticResult } from '@/utility/cae-run.js';
import { CAE_FILE_SUFFIX, CAE_HANDOFF_KEY, CAE_LIMITS, CAE_MATERIALS } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import { DEFAULT_SETTINGS, PUSH_DIRS, SKETCH_MATERIALS, SKETCH_SIZES, SKETCH_THICKNESSES, addTargets, colorTop, emptyPart, eraseAt, holeAt, outlineFromStroke, partModel, partProblem, putHole, traceTargets } from '@/utility/sketch-cae.js';
import type { Part, PartProblem, PartSettings, PartTarget } from '@/utility/sketch-cae.js';
import { BOARD_H, BOARD_W } from '@/utility/sketch.js';
import type { Pt } from '@/utility/sketch.js';
import { PART_SAMPLES, partSample } from '@/utility/sketch-samples.js';
import type { PartSample } from '@/utility/sketch-samples.js';
import { uploadFile } from '@/utility/drive.js';
import { useRouter } from '@/router.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const TOOLS = [
	{ key: 'outline', icon: 'ti ti-pencil' },
	{ key: 'hole', icon: 'ti ti-circle-dashed' },
	{ key: 'hold', icon: 'ti ti-hand-grab' },
	{ key: 'push', icon: 'ti ti-arrow-big-down-line' },
	{ key: 'erase', icon: 'ti ti-eraser' },
] as const;
type Tool = typeof TOOLS[number]['key'];

const DIR_ITEMS = PUSH_DIRS.map(value => ({ value, label: i18n.ts._mech._sketch.pushDirs[value] }));
const MATERIAL_ITEMS = SKETCH_MATERIALS.map(value => ({ value, label: CAE_MATERIALS[value].name }));
const SIZE_ITEMS = SKETCH_SIZES.map(value => ({ value, label: `${value} mm` }));
const THICKNESS_ITEMS = SKETCH_THICKNESSES.map(value => ({ value, label: `${value} mm` }));
/** 元に戻せる回数 */
const UNDO_MAX = 50;

const router = useRouter();

const tool = ref<Tool>('outline');
const part = shallowRef<Part>(shelf.part);
const past = shallowRef<Part[]>([]);
const draft = shallowRef<Pt[] | null>(null);
const settings = reactive<PartSettings>({ ...shelf.settings });
/** 描けなかった理由など */
const notice = ref('');

watch([part, settings], () => {
	shelf.part = part.value;
	shelf.settings = { ...settings };
});

// 前に開いたページが残っていても、いちばん新しい形を出す（「元に戻す」で、ここにあった形に戻せる）
onActivated(() => {
	if (part.value === shelf.part) return;
	const latest = { ...shelf };
	replace(latest.part);
	Object.assign(settings, latest.settings);
	notice.value = '';
});

//#region 形

function replace(next: Part) {
	if (next === part.value) return;
	past.value = [...past.value, part.value].slice(-UNDO_MAX);
	part.value = next;
}

function undo() {
	const prev = past.value.at(-1);
	if (prev == null) return;
	past.value = past.value.slice(0, -1);
	part.value = prev;
	notice.value = '';
	if (prev.outline.length === 0) tool.value = 'outline';
}

function clear() {
	replace(emptyPart());
	notice.value = '';
	tool.value = 'outline';
}

function openSample(k: PartSample) {
	replace(partSample(k));
	notice.value = '';
}

function onStroke(points: Pt[]) {
	notice.value = '';
	const p = part.value;
	switch (tool.value) {
		case 'outline': {
			const outline = outlineFromStroke(points);
			// 輪郭を描き直したら、辺の番号が変わるので、穴と印も外す
			if (outline == null) notice.value = i18n.ts._mech._sketch.outlineTooSmall;
			else replace({ ...emptyPart(), outline });
			break;
		}
		case 'hole':
			if (p.holes.length >= CAE_LIMITS.holes && holeAt(p, points[0]) < 0) notice.value = i18n.tsx._mech._sketch.tooManyHoles({ n: CAE_LIMITS.holes });
			else replace(putHole(p, points[0], points[points.length - 1]));
			break;
		case 'hold':
		case 'push': {
			const targets = traceTargets(p, points);
			if (targets.length === 0) {
				notice.value = i18n.ts._mech._sketch.nothingNear;
				break;
			}
			const r = addTargets(p, tool.value === 'hold' ? 'holds' : 'pushes', targets);
			replace(r.part);
			if (r.dropped > 0) notice.value = i18n.tsx._mech._sketch.targetsDropped({ n: CAE_LIMITS.supports });
			break;
		}
		case 'erase':
			if (traceTargets(p, points).length === 0) notice.value = i18n.ts._mech._sketch.nothingNear;
			else replace(eraseAt(p, points));
			break;
	}
}

function ringPath(points: readonly Pt[]): string {
	return `M${points.map(p => `${p[0]} ${p[1]}`).join('L')}`;
}

function circlePath(x: number, y: number, r: number): string {
	return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
}

const shapePath = computed(() => `${ringPath(part.value.outline)}Z${part.value.holes.map(h => circlePath(h.x, h.y, h.r)).join('')}`);

function targetPath(p: Part, t: PartTarget): string {
	if (t.kind === 'hole') {
		const h = p.holes[t.i];
		return circlePath(h.x, h.y, h.r);
	}
	return ringPath([p.outline[t.i], p.outline[(t.i + 1) % p.outline.length]]);
}

/** 輪郭は閉じた所が分かるように、描いている途中も始点と結んで見せる */
const draftPath = computed(() => draft.value == null ? '' : `${ringPath(draft.value)}${tool.value === 'outline' ? 'Z' : ''}`);

const draftHole = computed(() => {
	const d = draft.value;
	if (d == null || tool.value !== 'hole') return null;
	const at = holeAt(part.value, d[0]);
	return putHole(at < 0 ? { ...part.value, holes: [] } : part.value, d[0], d[d.length - 1]).holes[Math.max(0, at)];
});

//#endregion

//#region 計算

const model = computed((): CaeModel | null => part.value.outline.length > 0 ? partModel(part.value, settings) : null);
const problem = computed((): PartProblem | null => partProblem(part.value, settings));

/** 押す向きの矢印（押す所の真ん中へ向かう。モデルの荷重の向きをそのまま描く） */
const arrows = computed((): string[] => {
	const m = model.value;
	if (m == null) return [];
	const k = BOARD_W / settings.size;
	return m.loads.flatMap(({ target, fx, fy }) => {
		const len = Math.hypot(fx, fy);
		if (len === 0 || target.kind === 'vertex') return [];
		const [mx, my] = target.kind === 'hole'
			? [m.holes[target.i].x, m.holes[target.i].y]
			: [0, 1].map(c => (m.outline[target.i][c] + m.outline[(target.i + 1) % m.outline.length][c]) / 2);
		const x = mx * k;
		const y = BOARD_H - my * k;
		const ux = fx / len;
		const uy = -fy / len;
		return [`M${x - 18 * ux} ${y - 18 * uy}L${x} ${y}M${x - 6 * ux - 4 * uy} ${y - 6 * uy + 4 * ux}L${x} ${y}L${x - 6 * ux + 4 * uy} ${y - 6 * uy - 4 * ux}`];
	});
});

type Shown = { model: CaeModel; mesh: CaeStaticResult['mesh']; field: CaeStaticResult['field']; scalar: { values: Float64Array; unit: string; range: [number, number] } };

const result = shallowRef<Shown | null>(null);
const job = shallowRef<CaeJob | null>(null);
const solving = computed(() => job.value != null);
const error = ref<CaeErrorCode | null>(null);

const boardEl = useTemplateRef('boardEl');
const sceneEl = useTemplateRef('sceneEl');

async function solve() {
	const m = model.value;
	if (m == null || problem.value != null || solving.value) return;
	notice.value = '';
	error.value = null;
	draft.value = null;
	const j = startCae({ analysis: 'static', model: m });
	job.value = j;
	const r = await j.promise;
	if (job.value !== j) return;
	job.value = null;
	if (!r.ok) {
		error.value = r.code;
	} else if (r.analysis === 'static') {
		result.value = { model: m, mesh: r.mesh, field: r.field, scalar: { values: r.field.mises, unit: '', range: [0, colorTop(r.field.mises)] } };
		await nextTick();
		// 板より図のほうが小さいと、画面の外に出ることがある
		sceneEl.value?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
	}
}

function toggleSolve(ev: MouseEvent) {
	// 続けて 2 回押したときに、始めてすぐ止めたり、止めてすぐ始めたりしない
	if (ev.detail >= 2) return;
	if (solving.value) job.value?.cancel();
	else void solve();
}

/** 結果の図から板に戻る。押したボタンは消えるので、焦点を板に移す */
async function backToBoard() {
	result.value = null;
	await nextTick();
	boardEl.value?.focus();
}

// 形や条件を変えたら、前の結果も、解いている途中の計算も合わない
watch([part, settings], () => {
	stopJob();
	result.value = null;
	error.value = null;
});

function stopJob() {
	const j = job.value;
	job.value = null;
	j?.cancel();
}

onDeactivated(stopJob);
onUnmounted(stopJob);

const message = computed((): string => {
	if (solving.value) return i18n.ts._mech._sketch.solving;
	if (notice.value !== '') return notice.value;
	switch (error.value) {
		case null: break;
		// 形の細かい所が原因なので、CAE のメッシュの言葉では書かない
		case 'mesh':
		case 'tooMany':
		case 'holeSmall':
			return i18n.ts._mech._sketch.tooFine;
		case 'timeout': return i18n.ts._mech._sketch.timeout;
		case 'cancelled':
		case 'unsupported':
			return i18n.ts._mech._cae.errors[error.value];
		default: return i18n.ts._mech._cae.errors.failed;
	}
	switch (problem.value) {
		case null: return result.value != null ? i18n.ts._mech._sketch.redIsWeak : '';
		case 'empty': return i18n.ts._mech._sketch.problems.empty;
		case 'noHold': return i18n.ts._mech._sketch.problems.noHold;
		case 'noPush': return i18n.ts._mech._sketch.problems.noPush;
		case 'selfIntersect': return i18n.ts._mech._sketch.problems.selfIntersect;
		case 'hole': return i18n.ts._mech._sketch.problems.hole;
		default: return i18n.ts._mech._sketch.problems.outline;
	}
});

//#endregion

//#region CAE への受け渡しと共有

function openCae() {
	if (model.value == null || problem.value != null) return;
	try {
		window.sessionStorage.setItem(CAE_HANDOFF_KEY, JSON.stringify(model.value));
	} catch {
		notice.value = i18n.ts._mech._sketch.cannotOpenCae;
		return;
	}
	router.push('/mech-cae', { query: { open: 'handoff' } });
}

const sharing = ref(false);

async function share() {
	if (model.value == null || problem.value != null || sharing.value) return;
	sharing.value = true;
	try {
		const blob = new Blob([JSON.stringify(model.value)], { type: 'application/json' });
		const file = await uploadFile(blob, { name: `sketch${CAE_FILE_SUFFIX}` }).filePromise;
		os.post({ initialText: `${i18n.ts._mech._sketch.strengthShareText}\n#MechSketch`, initialFiles: [file], instant: true });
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

.scene {
	/* 画面の外から動かしたとき、上に貼り付いたヘッダーに隠れないように */
	scroll-margin: calc(var(--MI-stickyTop, 0px) + 8px) 0 calc(var(--MI-stickyBottom, 0px) + 8px);
}

.lead {
	font-weight: bold;
}

.shape {
	fill: currentColor;
	fill-opacity: 0.15;
	stroke: currentColor;
	stroke-width: 1.5;
	stroke-linejoin: round;
}

.hold,
.push {
	fill: none;
	stroke-width: 4;
	stroke-linecap: round;
}

/* 色だけで見分けなくて済むよう、持つ所は点線、押す所は矢印を添える */
.hold {
	stroke: var(--MI_THEME-success);
	stroke-dasharray: 1 6;
	stroke-width: 6;
}

.push {
	stroke: var(--MI_THEME-error);
}

.arrow {
	stroke-width: 2;
}

.draft {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 2;
	stroke-linecap: round;
	stroke-linejoin: round;
}

.trace {
	stroke-width: 10;
	stroke-opacity: 0.4;
}

.status {
	font-size: 90%;
	min-height: 1.5em;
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
