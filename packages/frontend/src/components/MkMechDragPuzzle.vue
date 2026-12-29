<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ギア比のパズル（/mech-drag?puzzle=…。Mech-Misskey で追加。2026.12.0-mech.8）。決められた値だけを変えて「走らせる」で結果を見る。計算は画面だけで、共有はノートで（ログインしているときだけ） -->
<template>
<div class="_gaps">
	<div class="_panel" :class="$style.panel">
		<div :class="$style.head">
			<div>
				<div :class="$style.title" role="heading" aria-level="2"><i class="ti ti-manual-gearbox"></i> {{ position + 1 }}. {{ text.title }}</div>
				<div :class="$style.desc">{{ text.desc }}</div>
			</div>
			<div :class="$style.nav">
				<MkButton small rounded type="button" :disabled="position <= 0" :aria-label="i18n.ts._mech._drag._puzzle.prev" @keydown.enter.stop @click="goto(position - 1)"><i class="ti ti-chevron-left"></i></MkButton>
				<span>{{ position + 1 }} / {{ DRAG_PUZZLES.length }}</span>
				<MkButton small rounded type="button" :disabled="position >= DRAG_PUZZLES.length - 1" :aria-label="i18n.ts._mech._drag._puzzle.next" @keydown.enter.stop @click="goto(position + 1)"><i class="ti ti-chevron-right"></i></MkButton>
			</div>
		</div>
		<dl :class="$style.facts">
			<div><dt>{{ i18n.ts._mech._drag._puzzle.car }}</dt><dd>{{ i18n.ts._mech._drag._car[puzzle.car] }}</dd></div>
			<div v-for="f in facts" :key="f.name"><dt>{{ f.name }}</dt><dd>{{ f.value }}</dd></div>
		</dl>
		<ul :class="$style.goals">
			<li>{{ goalText(puzzle.course, puzzle.goal) }}<b :class="$style.star"> ★ {{ goalText(puzzle.course, puzzle.par, true) }}</b></li>
			<li v-for="l in puzzle.limits" :key="l.course">{{ goalText(l.course, l.limit) }}</li>
		</ul>
		<div v-if="hasTop" :class="$style.note">{{ i18n.ts._mech._drag._puzzle.topNote }}</div>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div v-if="puzzle.edit.drive" :class="$style.row">
			<button
				v-for="d in DRAG_DRIVES" :key="d"
				class="_button" type="button" :class="[$style.chip, inputs.drive === d ? $style.chipOn : null]" :aria-pressed="inputs.drive === d"
				@keydown.enter.stop @click="inputs.drive = d"
			>{{ i18n.ts._mech._vehicle[d] }}</button>
		</div>
		<div v-if="puzzle.edit.drive" :class="$style.small">{{ i18n.tsx._mech._drag._puzzle.driveParts({ rm: DRIVE_PARTS.rwd.mass, re: DRIVE_PARTS.rwd.efficiency, am: DRIVE_PARTS.awd.mass, ae: DRIVE_PARTS.awd.efficiency }) }}</div>
		<div :class="$style.inputs">
			<MkInput v-model="inputs.fd" type="number" :disabled="!puzzle.edit.fd" :min="spec.fdRange.min" :max="spec.fdRange.max" :step="0.05">
				<template #label>{{ i18n.ts._mech._drag._setup.fd }}</template>
			</MkInput>
			<MkInput v-if="puzzle.start.ig.length > 1" v-model="inputs.shift" type="number" :disabled="!puzzle.edit.shift" :min="spec.shiftRange.min" :max="spec.shiftRange.max" :step="50">
				<template #label>{{ i18n.ts._mech._drag._setup.shift }}</template>
				<template #suffix>min⁻¹</template>
			</MkInput>
		</div>
		<div :class="$style.inputs">
			<MkInput v-for="(_, k) in inputs.ig" :key="`${puzzle.key}-${k}`" v-model="inputs.ig[k]" type="number" :disabled="!puzzle.edit.ig?.[k]" :min="spec.igRange.min" :max="spec.igRange.max" :step="0.05">
				<template #label>{{ i18n.tsx._mech._drag._setup.gear({ n: k + 1 }) }}</template>
			</MkInput>
		</div>
		<div aria-live="polite">
			<div v-if="problem != null" :class="$style.bad"><i class="ti ti-alert-triangle"></i> {{ problemText }}</div>
		</div>
		<template v-if="force != null">
			<MkMfmPlot v-bind="force" :xLabel="i18n.ts._mech._vehicle.speedAxis" :yLabel="i18n.ts._mech._vehicle.forceAxis" :ariaLabel="i18n.ts._mech._vehicle.fig"/>
			<div :class="$style.note">{{ i18n.ts._mech._drag._setup.legend }}<template v-if="force.limited"> / {{ i18n.ts._mech._drag._setup.legendLimit }}</template></div>
		</template>
		<div :class="$style.buttons">
			<MkButton primary rounded type="button" :disabled="problem != null" @keydown.enter.stop @click="drive"><i class="ti ti-flag"></i> {{ i18n.ts._mech._drag._puzzle.run }}</MkButton>
			<MkButton rounded type="button" @keydown.enter.stop @click="resetInputs"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._drag._puzzle.reset }}</MkButton>
		</div>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<!-- aria-live は常にある要素に付ける -->
		<div aria-live="polite">
			<!-- 同じ結果が続いても読み上げられるよう、走らせるたびに作り直す -->
			<div v-if="result != null && result.outcome != null" :key="runs" :class="$style.result">
				<div :class="result.solved ? $style.good : $style.bad">
					<i :class="result.solved ? 'ti ti-circle-check' : 'ti ti-alert-triangle'"></i> {{ verdict }}
				</div>
				<div>{{ courseName(puzzle.course) }}: <b>{{ valueText(puzzle.course, result.outcome.value) }}</b></div>
				<div v-for="l in result.limits" :key="l.course" :class="{ [$style.bad]: !l.ok }">{{ courseName(l.course) }}: <b>{{ valueText(l.course, l.value) }}</b> {{ l.ok ? '✓' : '×' }}</div>
			</div>
			<div v-else :class="$style.note">{{ i18n.ts._mech._drag._puzzle.notRun }}</div>
		</div>
		<MkMfmPlot v-if="speed != null" v-bind="speed" :progress="progress" xLabel="t [s]" :yLabel="i18n.ts._mech._vehicle.speedAxis" :ariaLabel="i18n.ts._mech._drag._game.speedFig"/>
		<div v-if="result?.solved" :class="$style.buttons">
			<MkButton v-if="position < DRAG_PUZZLES.length - 1" primary rounded type="button" @keydown.enter.stop @click="goto(position + 1)">{{ i18n.ts._mech._drag._puzzle.next }}</MkButton>
			<MkButton v-if="$i != null" rounded type="button" @keydown.enter.stop @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._drag._puzzle.share }}</MkButton>
		</div>
		<div :class="$style.note">{{ i18n.tsx._mech._drag._game.model({ dt: RUN_DT, limit: RUN_LIMIT_S }) }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue';
import type { DragCourse } from '@/utility/drag-game.js';
import type { DragAnswer, DragPuzzleResult } from '@/utility/drag-puzzles.js';
import type { DriveType } from '@/utility/vehicle.js';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { DRAG_CARS, DRAG_DRIVES, DRAG_HILL, DRIVE_PARTS, finishRun, forcePlot, formatResult, shiftAt, speedPlot } from '@/utility/drag-game.js';
import { DRAG_PUZZLES, answerProblem, puzzleCar, roundAnswer, runDragPuzzle, startAnswer } from '@/utility/drag-puzzles.js';
import { RUN_DT, RUN_LIMIT_S } from '@/utility/vehicle.js';
import { miLocalStorage } from '@/local-storage.js';
import { useRouter } from '@/router.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	index: number;
}>();

const SOLVED_KEY = 'miux:mechDragPuzzle';
const STAR_KEY = 'miux:mechDragPuzzleStar';

const router = useRouter();

const position = computed(() => Math.min(Math.max(0, Math.trunc(props.index) || 0), DRAG_PUZZLES.length - 1));
const puzzle = computed(() => DRAG_PUZZLES[position.value]);
const spec = computed(() => DRAG_CARS[puzzle.value.car]);
/** 目標か条件に最高速がある */
const hasTop = computed(() => puzzle.value.course === 'top' || puzzle.value.limits.some(l => l.course === 'top'));

type Inputs = { fd: number | null; ig: (number | null)[]; shift: number | null; drive?: DriveType };
const inputs = ref<Inputs>(startAnswer(puzzle.value));
const answer = computed<DragAnswer>(() => roundAnswer({
	fd: inputs.value.fd ?? NaN,
	ig: inputs.value.ig.map(v => v ?? NaN),
	shift: inputs.value.shift ?? NaN,
	drive: inputs.value.drive,
}));
const problem = computed(() => answerProblem(puzzle.value, answer.value));
const result = shallowRef<DragPuzzleResult | null>(null);
/** 走らせた回数 */
const runs = ref(0);

function resetInputs() {
	inputs.value = startAnswer(puzzle.value);
	clearResult();
}

//#region 文言

type PuzzleText = { title: string; desc: string };
// i18n.ts.… の部分木の扱いは MkMechOrbitPuzzle.vue の text と同じ（組み立てのときの locale-inliner の注意を参照）
const text = computed<PuzzleText>(() => {
	const all = i18n.ts._mech._drag._puzzles as unknown as Record<string, PuzzleText | undefined>;
	return all[puzzle.value.key] ?? { title: puzzle.value.key, desc: '' };
});

const problemText = computed(() => {
	const p = problem.value;
	if (p == null) return '';
	switch (p.code) {
		case 'order': return i18n.tsx._mech._drag._setup.order({ n: p.gear });
		case 'ig': return i18n.tsx._mech._drag._setup.range({ name: i18n.tsx._mech._drag._setup.gear({ n: p.gear }), min: p.min, max: p.max });
		case 'fd': return i18n.tsx._mech._drag._setup.range({ name: i18n.ts._mech._drag._setup.fd, min: p.min, max: p.max });
		case 'shift': return i18n.tsx._mech._drag._setup.range({ name: i18n.ts._mech._drag._setup.shift, min: p.min, max: p.max });
		case 'gears': return i18n.tsx._mech._drag._setup.gears({ min: p.min, max: p.max });
		default: return i18n.ts._mech._drag._puzzle.fixed;
	}
});

const facts = computed(() => {
	const { cond, edit, car } = puzzle.value;
	const out: { name: string; value: string }[] = [];
	if (!edit.drive) out.push({ name: i18n.ts._mech._drag._puzzle.drive, value: i18n.ts._mech._vehicle[DRAG_CARS[car].drive] });
	out.push({ name: i18n.ts._mech._drag._puzzle.mu, value: (cond?.mu ?? spec.value.mu).toString() });
	return out;
});

function courseName(c: DragCourse): string {
	return c === 'hill'
		? i18n.tsx._mech._drag._course.hill({ d: DRAG_HILL.distance, s: Math.round((puzzle.value.cond?.grade ?? DRAG_HILL.grade) * 100) })
		: i18n.ts._mech._drag._course[c];
}

/** short は、コースの名前を省いた形 */
function goalText(c: DragCourse, limit: number, short = false): string {
	const a = { name: courseName(c), v: formatResult(c, limit) };
	if (short) return c === 'top' ? i18n.tsx._mech._drag._puzzle.atLeast(a) : i18n.tsx._mech._drag._puzzle.within(a);
	return c === 'top' ? i18n.tsx._mech._drag._puzzle.goalAtLeast(a) : i18n.tsx._mech._drag._puzzle.goalWithin(a);
}

function valueText(c: DragCourse, v: number | null): string {
	return v == null ? i18n.ts._mech._drag._puzzle.noReach : formatResult(c, v);
}

const verdict = computed(() => {
	const r = result.value;
	if (r?.outcome == null) return '';
	if (r.star) return `★ ${i18n.ts._mech._drag._puzzle.starred}`;
	if (r.solved) return i18n.tsx._mech._drag._puzzle.solvedHint({ par: goalText(puzzle.value.course, puzzle.value.par, true) });
	if (r.outcome.status === 'noStart') return i18n.ts._mech._drag._game.noStart;
	if (r.outcome.status === 'slipOnly') return i18n.ts._mech._drag._game.slipOnly;
	if (r.outcome.status === 'stopped') return i18n.ts._mech._drag._game.stopped;
	if (r.outcome.value == null) return i18n.tsx._mech._drag._game.timeout({ t: RUN_LIMIT_S });
	return r.limits.every(l => l.ok) ? i18n.ts._mech._drag._puzzle.missGoal : i18n.ts._mech._drag._puzzle.missLimit;
});

//#endregion

//#region 図

const force = computed(() => problem.value == null ? forcePlot(puzzleCar(puzzle.value, answer.value), answer.value.shift, spec.value.knees) : null);
const speed = shallowRef<ReturnType<typeof speedPlot> | null>(null);

/** 描き進めた割合（null なら全部） */
const progress = ref<number | null>(null);
const ANIM_SECONDS = 1.5;
let rafId: number | null = null;
let startedAt: number | null = null;

function loop(now: number) {
	if (startedAt == null) startedAt = now;
	const k = (now - startedAt) / 1000 / ANIM_SECONDS;
	if (k >= 1) {
		stopAnim();
		return;
	}
	progress.value = Math.max(0, k);
	rafId = window.requestAnimationFrame(loop);
}

function startAnim() {
	stopAnim();
	if (!prefer.s.animation || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
	progress.value = 0;
	rafId = window.requestAnimationFrame(loop);
}

/** 途中で止めたら、最後まで描いた形にする */
function stopAnim() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	startedAt = null;
	progress.value = null;
}

onDeactivated(stopAnim);
onUnmounted(stopAnim);

//#endregion

//#region 走らせる・記録

function drive() {
	if (problem.value != null) return;
	const p = puzzle.value;
	const a = answer.value;
	// 計算に使う桁に丸めた値を、欄にも戻す（答えは変わらないので、結果は消えない）
	inputs.value = { ...a, ig: [...a.ig] };
	const r = runDragPuzzle(p, a);
	result.value = r;
	runs.value++;
	const run = finishRun(puzzleCar(p, a), p.course, shiftAt(a.shift));
	speed.value = run.trace.length > 1 ? speedPlot(run.trace) : null;
	if (r.solved) remember(SOLVED_KEY);
	if (r.star) remember(STAR_KEY);
	startAnim();
}

function clearResult() {
	stopAnim();
	result.value = null;
	speed.value = null;
}

function remember(key: typeof SOLVED_KEY | typeof STAR_KEY) {
	let keys: string[] = [];
	try {
		const v = JSON.parse(miLocalStorage.getItem(key) ?? '[]');
		if (Array.isArray(v)) keys = v.filter((k): k is string => typeof k === 'string');
	} catch {
		// 読めなければ空から
	}
	if (keys.includes(puzzle.value.key)) return;
	try {
		miLocalStorage.setItem(key, JSON.stringify([...keys, puzzle.value.key]));
	} catch {
		// 容量が足りなければ残せないが、結果は出す
	}
}

function goto(i: number) {
	const p = DRAG_PUZZLES[i];
	if (p != null) router.pushByPath(`/mech-drag?puzzle=${p.key}`);
}

function share() {
	const r = result.value;
	if (r?.outcome?.value == null || !r.solved) return;
	const t = i18n.tsx._mech._drag._puzzle.shareText({
		n: position.value + 1,
		title: text.value.title,
		v: formatResult(puzzle.value.course, r.outcome.value),
		star: r.star ? ' ★' : '',
	});
	os.post({ initialText: `${t}\n#MechDragPuzzle`, instant: true });
}

//#endregion

watch(position, resetInputs);
// 答えを変えたら、前の結果は消す（入力と結果が食い違わないように）
watch(() => JSON.stringify(answer.value), clearResult);
</script>

<style module lang="scss">
.panel {
	padding: 16px;
	border-radius: 16px;
}

.head {
	display: flex;
	gap: 12px;
	justify-content: space-between;
	flex-wrap: wrap;
}

.title {
	font-weight: bold;
	font-size: 110%;
}

.desc {
	margin-top: 4px;
}

.nav {
	display: flex;
	align-items: center;
	gap: 8px;
}

.facts {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
	gap: 4px 12px;
	margin: 12px 0 0;
	font-variant-numeric: tabular-nums;

	> div {
		display: flex;
		gap: 6px;
	}

	dt {
		opacity: 0.75;
	}

	dd {
		margin: 0;
		font-weight: bold;
	}
}

.goals {
	margin: 12px 0 0;
	padding-left: 1.5em;
}

.star {
	margin-left: 0.5em;
	color: color-mix(in srgb, #e09a00 75%, var(--MI_THEME-fg));
}

.row {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.chip {
	padding: 6px 14px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);
	font-weight: bold;
	font-size: 90%;

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.chipOn {
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
}

.inputs {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
	gap: 8px;
}

.result {
	display: grid;
	gap: 4px;
	font-variant-numeric: tabular-nums;
}

.good {
	color: var(--MI_THEME-success);
	font-weight: bold;
}

.bad {
	color: var(--MI_THEME-error);
	font-weight: bold;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	justify-content: center;
}

.small {
	font-size: 85%;
	opacity: 0.8;
}

.note {
	font-size: 85%;
	opacity: 0.7;
}
</style>
