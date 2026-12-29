<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ギア比で加速を競うゲーム（/mech-drag。Mech-Misskey で追加。2026.12.0-mech.8）。計算は画面だけで、記録はノートで共有する（ログインしているときだけ） -->
<template>
<div ref="rootEl" class="_gaps" @pointerdown.capture="keyScreen.claim" @focusin.capture="keyScreen.claim">
	<div ref="stageEl" :class="$style.stage">
		<svg :class="$style.scene" viewBox="0 24 400 100" preserveAspectRatio="xMidYMid slice" role="img" :aria-label="sceneLabel">
			<rect x="0" y="0" width="400" height="130" :class="$style.sky"/>
			<g :transform="`translate(${-far} 0)`">
				<path v-for="i in 4" :key="i" :transform="`translate(${(i - 1) * 200} 0)`" d="M0 96 Q30 62 62 84 Q92 50 130 80 Q160 66 200 96 V130 H0 Z" :class="$style.hills"/>
			</g>
			<!-- 坂道では、路面と車をいっしょに傾ける -->
			<g :transform="`rotate(${tiltDeg} ${CAR_X} ${GROUND_Y})`">
				<rect x="-100" :y="GROUND_Y" width="620" height="120" :class="$style.road"/>
				<line x1="-100" x2="520" :y1="GROUND_Y" :y2="GROUND_Y" :class="$style.roadEdge"/>
				<g v-for="p in posts" :key="p.d">
					<line :x1="p.x" :x2="p.x" :y1="GROUND_Y + 6" :y2="GROUND_Y + 11" :class="$style.tick"/>
					<text v-if="p.label != null" :x="p.x" :y="GROUND_Y + 20" text-anchor="middle" :class="$style.post">{{ p.label }}</text>
				</g>
				<g v-if="finishX != null">
					<line :x1="finishX" :x2="finishX" :y1="GROUND_Y - 44" :y2="GROUND_Y" :class="$style.pole"/>
					<path :d="`M${finishX} ${GROUND_Y - 44} h20 v12 h-20 z`" :class="$style.flag"/>
				</g>
				<g :transform="`translate(${CAR_X} ${GROUND_Y})`">
					<path :d="shape.body" :class="$style.body"/>
					<path :d="shape.glass" :class="$style.glass"/>
					<g v-for="wx in shape.wheels" :key="wx" :transform="`translate(${wx} ${-wheelR}) rotate(${wheelDeg})`">
						<circle cx="0" cy="0" :r="wheelR" :class="$style.wheel"/>
						<path :d="`M${-wheelR * 0.6} 0 H${wheelR * 0.6} M0 ${-wheelR * 0.6} V${wheelR * 0.6}`" :class="$style.spoke"/>
					</g>
				</g>
			</g>
		</svg>
		<div :class="$style.hud">
			<div :class="$style.big"><b>{{ kmh.toFixed(0) }}</b> km/h</div>
			<div :class="$style.item"><span :class="$style.small">{{ i18n.ts._mech._drag._game.gear }}</span><b>{{ run.state.shiftLeft > 0 ? i18n.ts._mech._drag._game.shifting : `${run.state.gear + 1} / ${runCar.ratios.length}` }}</b></div>
			<div :class="$style.item"><span :class="$style.small">{{ i18n.ts._mech._drag._game.time }}</span><b>{{ seconds.toFixed(2) }} s</b></div>
			<div :class="$style.item"><span :class="$style.small">{{ i18n.ts._mech._drag._game.distance }}</span><b>{{ run.state.x.toFixed(0) }} m</b></div>
			<div :class="$style.rev">
				<span :class="$style.small">{{ i18n.ts._mech._drag._game.rpm }} <b>{{ rpm }}</b> min⁻¹</span>
				<div :class="$style.bar">
					<div :class="[$style.fill, rpm >= shiftRpm ? $style.fillOver : null]" :style="{ width: `${Math.min(100, rpm / runCar.nMax * 100)}%` }"></div>
					<div v-if="runCar.ratios.length > 1" :class="$style.mark" :style="{ left: `${shiftRpm / runCar.nMax * 100}%` }"></div>
				</div>
			</div>
		</div>
		<!-- role=status は常にある要素に付ける -->
		<div role="status">
			<div v-if="banner != null" :class="[$style.banner, banner.good ? $style.good : $style.bad]">
				<i :class="banner.good ? 'ti ti-flag' : 'ti ti-alert-triangle'"></i> {{ banner.text }}
			</div>
		</div>
	</div>

	<!-- 走っている間 -->
	<div v-if="phase === 'running'" class="_panel _gaps_m" :class="$style.panel">
		<div v-if="manual" :class="$style.buttons">
			<button
				ref="shiftEl"
				class="_button" type="button" :class="$style.shiftUp" :disabled="!canShift"
				@keydown.enter.stop="onEnterRepeat" @pointerdown.prevent="onShiftPointer" @click="onShiftClick" @contextmenu.prevent
			><i class="ti ti-arrow-big-up-lines"></i> {{ i18n.ts._mech._drag._game.shiftUp }}</button>
		</div>
		<div :class="$style.buttons">
			<MkButton rounded @click="togglePause($event)"><i :class="paused ? 'ti ti-player-play' : 'ti ti-player-pause'"></i> {{ paused ? i18n.ts._mech._drag._game.resume : i18n.ts._mech._drag._game.pause }}</MkButton>
			<template v-if="!manual">
				<span :class="$style.small">{{ i18n.ts._mech._drag._game.warp }}</span>
				<button
					v-for="w in WARPS" :key="w"
					class="_button" type="button" :class="[$style.chip, warp === w ? $style.chipOn : null]" :aria-pressed="warp === w"
					@keydown.enter.stop @click="warp = w; releaseFocus($event)"
				>×{{ w }}</button>
				<MkButton rounded @click="skip"><i class="ti ti-player-skip-forward"></i> {{ i18n.ts._mech._drag._game.skip }}</MkButton>
			</template>
			<MkButton rounded @click="quit"><i class="ti ti-x"></i> {{ i18n.ts._mech._drag._game.quit }}</MkButton>
		</div>
		<div v-if="manual" :class="[$style.small, $style.center]">{{ i18n.ts._mech._drag._game.manualKeys }}</div>
	</div>

	<template v-else>
		<div v-if="phase === 'ended' && last != null" class="_panel _gaps_m" :class="$style.panel">
			<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-chart-line"></i> {{ i18n.ts._mech._drag._game.result }}</div>
			<MkMfmPlot v-bind="speedPlot(run.trace)" xLabel="t [s]" :yLabel="i18n.ts._mech._vehicle.speedAxis" :ariaLabel="i18n.ts._mech._drag._game.speedFig"/>
			<div v-if="last.course === 'top'" :class="$style.small">{{ i18n.ts._mech._drag._game.topNote }}</div>
			<div v-if="last.value != null && $i != null" :class="$style.buttons">
				<MkButton rounded @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._drag._game.share }}</MkButton>
			</div>
		</div>

		<div class="_panel _gaps_m" :class="$style.panel">
			<div v-if="linkState !== 'none'" :class="linkState === 'bad' ? $style.warn : $style.small"><i class="ti ti-link"></i> {{ linkState === 'bad' ? i18n.ts._mech._drag._game.badLink : i18n.ts._mech._drag._game.sharedSetup }}</div>
			<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-car"></i> {{ i18n.ts._mech._drag._game.chooseCar }}</div>
			<div :class="$style.cars">
				<button
					v-for="k in DRAG_CAR_KEYS" :key="k"
					class="_button" type="button" :class="[$style.choice, carKey === k ? $style.choiceOn : null]" :aria-pressed="carKey === k"
					@keydown.enter.stop @click="chooseCar(k)"
				>
					<b>{{ i18n.ts._mech._drag._car[k] }}</b>
					<span :class="$style.small">{{ i18n.tsx._mech._drag._game.carFacts({ m: DRAG_CARS[k].mass, drive: i18n.ts._mech._vehicle[DRAG_CARS[k].drive] }) }}</span>
				</button>
			</div>
			<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-road"></i> {{ i18n.ts._mech._drag._game.chooseCourse }}</div>
			<div :class="$style.row">
				<button
					v-for="c in DRAG_COURSES" :key="c"
					class="_button" type="button" :class="[$style.chip, course === c ? $style.chipOn : null]" :disabled="!DRAG_CARS[carKey].courses.includes(c)" :aria-pressed="course === c"
					@keydown.enter.stop @click="chooseCourse(c)"
				>{{ courseName(c) }}</button>
			</div>
			<div v-if="DRAG_CARS[carKey].courses.length < DRAG_COURSES.length" :class="$style.small">{{ i18n.ts._mech._drag._game.courseOff }}</div>
			<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-manual-gearbox"></i> {{ i18n.ts._mech._drag._game.mode }}</div>
			<div :class="$style.row">
				<button
					v-for="m in MODES" :key="m"
					class="_button" type="button" :class="[$style.chip, mode === m ? $style.chipOn : null]" :disabled="m === 'manual' && (course === 'top' || oneGear)" :aria-pressed="mode === m"
					@keydown.enter.stop @click="mode = m"
				>{{ i18n.ts._mech._drag._game[m] }}</button>
			</div>
			<div :class="$style.small">{{ course === 'top' ? i18n.ts._mech._drag._game.topAutoOnly : oneGear ? i18n.ts._mech._drag._game.oneGear : mode === 'manual' ? i18n.ts._mech._drag._game.manualDesc : i18n.ts._mech._drag._game.autoDesc }}</div>
		</div>

		<div class="_panel _gaps_m" :class="$style.panel">
			<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-settings"></i> {{ i18n.ts._mech._drag._setup.title }}</div>
			<div :class="$style.inputs">
				<MkInput v-model="inputs.fd" type="number" :min="spec.fdRange.min" :max="spec.fdRange.max" :step="0.05">
					<template #label>{{ i18n.ts._mech._drag._setup.fd }}</template>
				</MkInput>
				<MkInput v-model="inputs.shift" type="number" :min="spec.shiftRange.min" :max="spec.shiftRange.max" :step="50">
					<template #label>{{ i18n.ts._mech._drag._setup.shift }}</template>
					<template #suffix>min⁻¹</template>
				</MkInput>
			</div>
			<div :class="$style.inputs">
				<MkInput v-for="(_, k) in inputs.ig" :key="`${carKey}-${k}`" v-model="inputs.ig[k]" type="number" :min="spec.igRange.min" :max="spec.igRange.max" :step="0.05">
					<template #label>{{ i18n.tsx._mech._drag._setup.gear({ n: k + 1 }) }}</template>
				</MkInput>
			</div>
			<div :class="$style.buttons">
				<MkButton small rounded :disabled="problem != null || addGear(carKey, setup) == null" @click="changeGears(addGear(carKey, setup))"><i class="ti ti-plus"></i> {{ i18n.ts._mech._drag._setup.addGear }}</MkButton>
				<MkButton small rounded :disabled="problem != null || removeGear(carKey, setup) == null" @click="changeGears(removeGear(carKey, setup))"><i class="ti ti-minus"></i> {{ i18n.ts._mech._drag._setup.removeGear }}</MkButton>
				<MkButton small rounded @click="resetSetup"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._drag._setup.reset }}</MkButton>
			</div>
			<div aria-live="polite">
				<div v-if="problem != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ problemText }}</div>
			</div>
			<template v-if="force != null">
				<MkMfmPlot v-bind="force" :xLabel="i18n.ts._mech._vehicle.speedAxis" :yLabel="i18n.ts._mech._vehicle.forceAxis" :ariaLabel="i18n.ts._mech._vehicle.fig"/>
				<div :class="$style.note">{{ i18n.ts._mech._drag._setup.legend }}<template v-if="force.limited"> / {{ i18n.ts._mech._drag._setup.legendLimit }}</template></div>
			</template>
			<div :class="$style.buttons">
				<MkButton primary gradate large rounded :disabled="problem != null" @keydown.enter="onEnterRepeat" @click="begin"><i class="ti ti-flag"></i> {{ i18n.ts._mech._drag._game.start }}</MkButton>
			</div>
		</div>
	</template>

	<div v-if="records.length > 0" class="_panel" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-trophy"></i> {{ i18n.ts._mech._drag._game.history }}</div>
		<div v-for="(r, i) in records" :key="r.id" :class="$style.record">
			<span :class="$style.recordNo">{{ records.length - i }}</span>
			<span>{{ i18n.ts._mech._drag._car[r.car] }} · {{ courseName(r.course) }} · {{ i18n.ts._mech._drag._game[r.mode] }}<br><span :class="$style.small">{{ setupText(r.setup) }}</span></span>
			<b :class="$style.recordRight">{{ formatResult(r.course, r.value) }}</b>
		</div>
	</div>

	<div class="_panel" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._drag._game.howToPlay }}</div>
		<ol :class="$style.howTo">
			<li>{{ i18n.ts._mech._drag._game.howToPlay1 }}</li>
			<li>{{ i18n.ts._mech._drag._game.howToPlay2 }}</li>
			<li>{{ i18n.ts._mech._drag._game.howToPlay3 }}</li>
		</ol>
		<div :class="$style.note">{{ i18n.tsx._mech._drag._game.model({ dt: RUN_DT, limit: RUN_LIMIT_S }) }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { url } from '@@/js/config.js';
import type { DragCarKey, DragConfig, DragCourse, DragOutcome, DragSetup } from '@/utility/drag-game.js';
import type { ShiftRule } from '@/utility/vehicle.js';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { useKeyScreen } from '@/composables/use-key-screen.js';
import {
	DRAG_CARS, DRAG_CAR_KEYS, DRAG_COURSES, DRAG_DISTANCE, DRAG_HILL, RUN_STEPS_MAX,
	addGear, continueRun, defaultConfig, defaultSetup, dragLinkQuery, dragRunCar, forcePlot, formatResult, measure, parseDragLink, removeGear,
	roundSetup, setupProblem, shiftAt, shiftAtSteps, speedPlot, startRun,
} from '@/utility/drag-game.js';
import { RUN_DT, RUN_LIMIT_S, gearRpm } from '@/utility/vehicle.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** 共有された設定（URL の ?car= &course= &fd= &ig= &n=）。1 つでも読めなければ、デフォルトの設定にする */
	car?: string;
	course?: string;
	fd?: string;
	ig?: string;
	n?: string;
}>();

const WARPS = [1, 2, 4] as const;
const MODES = ['auto', 'manual'] as const;
type Mode = typeof MODES[number];

// 動きを減らす設定: 自動は結果とグラフをすぐ出し、手動は絵を止めて計器だけ動かす
const reduceMotion = !prefer.s.animation || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

//#region 設定

type Inputs = { fd: number | null; ig: (number | null)[]; shift: number | null };

function linkQuery() {
	return { car: props.car, course: props.course, fd: props.fd, ig: props.ig, n: props.n };
}

function hasLink(): boolean {
	return Object.values(linkQuery()).some(v => v != null);
}

const linked = parseDragLink(linkQuery());
const initial: DragConfig = linked ?? defaultConfig();
const linkState = ref<'none' | 'shared' | 'bad'>(linked != null ? 'shared' : hasLink() ? 'bad' : 'none');

const carKey = ref<DragCarKey>(initial.car);
const course = ref<DragCourse>(initial.course);
const mode = ref<Mode>('auto');
const inputs = ref<Inputs>({ ...initial.setup, ig: [...initial.setup.ig] });
/** 車を替えて戻ったときのために、車ごとの設定を覚えておく */
const kept: Partial<Record<DragCarKey, DragSetup>> = {};

const spec = computed(() => DRAG_CARS[carKey.value]);
const setup = computed<DragSetup>(() => roundSetup({ fd: inputs.value.fd ?? NaN, ig: inputs.value.ig.map(v => v ?? NaN), shift: inputs.value.shift ?? NaN }));
const problem = computed(() => setupProblem(carKey.value, setup.value));
const problemText = computed(() => {
	const p = problem.value;
	if (p == null) return '';
	switch (p.code) {
		case 'order': return i18n.tsx._mech._drag._setup.order({ n: p.gear });
		case 'ig': return i18n.tsx._mech._drag._setup.range({ name: i18n.tsx._mech._drag._setup.gear({ n: p.gear }), min: p.min, max: p.max });
		case 'fd': return i18n.tsx._mech._drag._setup.range({ name: i18n.ts._mech._drag._setup.fd, min: p.min, max: p.max });
		case 'shift': return i18n.tsx._mech._drag._setup.range({ name: i18n.ts._mech._drag._setup.shift, min: p.min, max: p.max });
		default: return i18n.tsx._mech._drag._setup.gears({ min: p.min, max: p.max });
	}
});
const force = computed(() => problem.value == null ? forcePlot(dragRunCar(carKey.value, setup.value, course.value), setup.value.shift, spec.value.knees) : null);

function setInputs(s: DragSetup) {
	inputs.value = { ...s, ig: [...s.ig] };
}

/** 段が 1 つなら変速しないので、手動は選べない */
const oneGear = computed(() => inputs.value.ig.length < 2);
watch(oneGear, v => {
	if (v) mode.value = 'auto';
}, { flush: 'sync' });

function changeGears(s: DragSetup | null) {
	if (s != null) setInputs(s);
}

function resetSetup() {
	setInputs(defaultSetup(carKey.value));
}

function chooseCar(k: DragCarKey) {
	if (k === carKey.value) return;
	if (problem.value == null) kept[carKey.value] = setup.value;
	carKey.value = k;
	setInputs(kept[k] ?? defaultSetup(k));
	if (!DRAG_CARS[k].courses.includes(course.value)) course.value = DRAG_CARS[k].courses[0];
	linkState.value = 'none';
	toStart();
}

function chooseCourse(c: DragCourse) {
	course.value = c;
	if (c === 'top') mode.value = 'auto';
	toStart();
}

function courseName(c: DragCourse): string {
	return c === 'hill' ? i18n.tsx._mech._drag._course.hill({ d: DRAG_HILL.distance, s: DRAG_HILL.grade * 100 }) : i18n.ts._mech._drag._course[c];
}

function setupText(s: DragSetup): string {
	return i18n.tsx._mech._drag._setup.summary({ fd: s.fd, ig: s.ig.join(' / '), n: s.shift });
}

/** URL の設定が変わったとき（同じページのまま別のノートのリンクを開いたなど）。走っている間は変えない */
watch(() => [props.car, props.course, props.fd, props.ig, props.n], () => {
	if (phase.value === 'running' || !hasLink()) return;
	const c = parseDragLink(linkQuery());
	const next = c ?? defaultConfig();
	carKey.value = next.car;
	course.value = next.course;
	setInputs(next.setup);
	linkState.value = c != null ? 'shared' : 'bad';
	if (next.course === 'top') mode.value = 'auto';
	toStart();
});

//#endregion

//#region 走らせる

const phase = ref<'setup' | 'running' | 'ended'>('setup');
const paused = ref(false);
const warp = ref<typeof WARPS[number]>(1);
/** 走っている車と、その設定（走り終えたあとに設定を変えても、結果の側は変わらない） */
const runCar = shallowRef(dragRunCar(carKey.value, setup.value, course.value));
const run = shallowRef(startRun(runCar.value));
const runMode = ref<Mode>('auto');
const runConfig = shallowRef<DragConfig>({ car: carKey.value, course: course.value, setup: setup.value });
const last = shallowRef<DragOutcome | null>(null);
/** 手動で、次の刻みに変速する */
let pressed = false;

const manual = computed(() => runMode.value === 'manual');
const active = computed(() => phase.value === 'running' && !paused.value);
/** 手動で変速できる（変速中と、いちばん上の段では受けない） */
const canShift = computed(() => active.value && manual.value && run.value.state.shiftLeft === 0 && run.value.state.gear < runCar.value.ratios.length - 1);

type DragRecord = DragConfig & { id: number; mode: Mode; value: number };
const records = ref<DragRecord[]>([]);
let nextId = 1;

function rule(): ShiftRule {
	return manual.value ? () => pressed : shiftAt(runConfig.value.setup.shift);
}

/** 止まった状態（スタートの前）に戻す。設定が範囲の外なら、絵と計器は同じ車の前の設定（車が違えばデフォルト）で止まった形にする */
function toStart() {
	stopLoop();
	phase.value = 'setup';
	paused.value = false;
	last.value = null;
	const s = problem.value == null ? setup.value : runConfig.value.car === carKey.value ? runConfig.value.setup : defaultSetup(carKey.value);
	runConfig.value = { car: carKey.value, course: course.value, setup: s };
	runCar.value = dragRunCar(carKey.value, s, course.value);
	run.value = startRun(runCar.value);
}

const stageEl = useTemplateRef('stageEl');

/** 計器と絵が画面の外にあるときだけ、見える所まで動かす */
function revealStage() {
	void nextTick(() => stageEl.value?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' }));
}

function begin() {
	if (problem.value != null) return;
	// 計算に使う桁に丸めた値を、欄にも戻す
	setInputs(setup.value);
	toStart();
	runMode.value = mode.value;
	pressed = false;
	refocusShift = false;
	phase.value = 'running';
	revealStage();
	if (run.value.status !== 'running') finish();
	else if (reduceMotion && !manual.value) skip();
	else startLoop();
}

function skip() {
	if (phase.value !== 'running' || manual.value) return;
	run.value = continueRun(runCar.value, runConfig.value.course, run.value, rule(), RUN_STEPS_MAX);
	finish();
}

function quit() {
	toStart();
}

/** 記録は、画面のコマ送りではなく、はじめから計算し直して出す（手動は、変速した刻みの番号をなぞる） */
function finish() {
	stopLoop();
	const c = runConfig.value;
	const o = measure(runCar.value, c.course, manual.value ? shiftAtSteps(run.value.shiftSteps) : shiftAt(c.setup.shift));
	last.value = o;
	phase.value = 'ended';
	paused.value = false;
	if (o.value == null) return;
	records.value.unshift({ ...c, id: nextId++, mode: runMode.value, value: o.value });
	if (records.value.length > 20) records.value.pop();
}

let rafId: number | null = null;
let lastNow: number | null = null;
/** 刻みに満たず持ち越した時間 [s] */
let carry = 0;

function loop(now: number) {
	rafId = null;
	if (!active.value) return;
	const realDt = lastNow == null ? 0 : Math.min(0.05, (now - lastNow) / 1000);
	lastNow = now;
	if (!window.document.hidden && realDt > 0) {
		carry += realDt * (manual.value ? 1 : warp.value);
		const steps = Math.floor(carry / RUN_DT);
		carry -= steps * RUN_DT;
		if (steps > 0) {
			// 手動の変速は、押したあとの最初の刻みで 1 回だけ受ける
			if (manual.value && pressed) {
				run.value = continueRun(runCar.value, runConfig.value.course, run.value, rule(), 1);
				pressed = false;
				run.value = continueRun(runCar.value, runConfig.value.course, run.value, rule(), steps - 1);
			} else {
				run.value = continueRun(runCar.value, runConfig.value.course, run.value, rule(), steps);
			}
		}
		if (run.value.status !== 'running') {
			finish();
			return;
		}
	}
	rafId = window.requestAnimationFrame(loop);
}

function startLoop() {
	if (rafId != null) return;
	lastNow = null;
	rafId = window.requestAnimationFrame(loop);
}

function stopLoop() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	carry = 0;
}

watch(paused, v => {
	if (v) stopLoop();
	else if (phase.value === 'running') startLoop();
});

function togglePause(ev: MouseEvent) {
	paused.value = !paused.value;
	releaseFocus(ev);
}

function pressShift() {
	if (canShift.value) pressed = true;
}

/** 左ボタン（タッチとペンも 0）だけ受ける */
function onShiftPointer(ev: PointerEvent) {
	if (ev.button === 0) pressShift();
}

const shiftEl = useTemplateRef('shiftEl');
/** キーボードで押したボタンは、変速中に押せなくなってフォーカスが外れるので、変速が済んだら戻す */
let refocusShift = false;

/** ポインターで押した分は pointerdown で受けているので、キーボードや読み上げからの click（detail が 0）だけ受ける */
function onShiftClick(ev: MouseEvent) {
	if (ev.detail === 0) {
		pressShift();
		refocusShift = true;
	}
	releaseFocus(ev);
}

/** Enter の押しっぱなしでは、変速・スタートを繰り返さない（ブラウザは繰り返しのたびに click を出す） */
function onEnterRepeat(ev: KeyboardEvent) {
	if (ev.repeat) ev.preventDefault();
}

watch(canShift, (v) => {
	if (!v || !refocusShift) return;
	refocusShift = false;
	// 変速の間にほかの所へ移っていたら、そのままにする
	void nextTick(() => {
		if (window.document.activeElement === window.document.body) shiftEl.value?.focus();
	});
});

/** マウスやタッチで押したボタンからフォーカスを外す（キーボードで押したときは detail が 0 なので残す） */
function releaseFocus(ev: MouseEvent) {
	if (ev.detail > 0 && ev.currentTarget instanceof HTMLElement) ev.currentTarget.blur();
}

const banner = computed<{ text: string; good: boolean } | null>(() => {
	const o = last.value;
	if (phase.value !== 'ended' || o == null) return null;
	if (o.value != null) {
		const value = formatResult(o.course, o.value);
		const text = o.top != null
			? i18n.tsx._mech._drag._game[o.top.by === 'rev' ? 'topRev' : 'topBalance']({ v: value, g: o.top.gear + 1 })
			: `${courseName(o.course)} ${value}`;
		return { text, good: true };
	}
	switch (o.status) {
		case 'noStart': return { text: i18n.ts._mech._drag._game.noStart, good: false };
		case 'slipOnly': return { text: i18n.ts._mech._drag._game.slipOnly, good: false };
		case 'stopped': return { text: i18n.ts._mech._drag._game.stopped, good: false };
		default: return { text: i18n.tsx._mech._drag._game.timeout({ t: RUN_LIMIT_S }), good: false };
	}
});

function share() {
	const r = records.value[0];
	if (r == null) return;
	const a = { car: i18n.ts._mech._drag._car[r.car], course: courseName(r.course), value: formatResult(r.course, r.value), setup: setupText(r.setup) };
	// 手動の走りは、設定だけでは同じ記録にならないので、リンクを付けない
	const text = r.mode === 'auto'
		? i18n.tsx._mech._drag._game.shareText({ ...a, link: `${url}/mech-drag?${dragLinkQuery(r)}` })
		: i18n.tsx._mech._drag._game.shareTextManual(a);
	os.post({ initialText: `${text}\n#MechDrag`, instant: true });
}

//#endregion

//#region 絵と計器（長さは 1 m を SCALE 単位で描く）

const SCALE = 10;
const CAR_X = 110;
const GROUND_Y = 96;

/** 車の絵。原点は車の真ん中の接地面（どれも架空の形） */
const SHAPES: Record<DragCarKey, { body: string; glass: string; wheels: number[] }> = {
	light: {
		body: 'M-17 -3 V-9 Q-16 -10 -13 -10 L-9 -15 H3 L9 -10 L15 -9 Q17 -8 17 -3 Z',
		glass: 'M-10 -10 L-7.5 -13.6 H-3.6 V-10 Z M-2.2 -10 V-13.6 H2.4 L6.4 -10 Z',
		wheels: [-10.5, 10.5],
	},
	sports: {
		body: 'M-21 -3 L-21.5 -9.5 L-18 -9.5 Q-10 -13 -4 -13 H1 Q6 -10 12 -9 Q20 -8 21.5 -3 Z M-22.5 -12.5 H-17 V-11 H-22.5 Z',
		glass: 'M-8 -9.6 L-3 -12 H0.6 Q4 -10.6 5.6 -9.6 Z',
		wheels: [-13, 13],
	},
	truck: {
		body: 'M-42 -6 V-33 H16 V-6 Z M18 -6 V-27 H30 Q33 -26 35 -17 L38 -14 V-6 Z',
		glass: 'M23 -16.5 V-24 H29 Q31 -23 32.6 -16.5 Z',
		wheels: [-31, -20, 27],
	},
	ev: {
		body: 'M-22 -3.5 V-9 Q-20 -12 -14 -14 Q-6 -17 2 -16 Q10 -14 15 -10.5 Q22 -9.5 22 -3.5 Z',
		glass: 'M-13 -11 Q-6 -15 1.6 -14.2 Q7 -13.2 11 -10.6 Z',
		wheels: [-13.5, 13.5],
	},
};

const kmh = computed(() => run.value.state.v * 3.6);
const seconds = computed(() => run.value.status === 'done' && last.value?.value != null && last.value.course !== 'top' ? last.value.value : run.value.state.step * RUN_DT);
const shiftRpm = computed(() => runConfig.value.setup.shift);
const rpm = computed(() => {
	const c = runCar.value;
	return Math.round(Math.max(c.nLaunch, gearRpm(c, run.value.state.gear, run.value.state.v)) / 10) * 10;
});

const shape = computed(() => SHAPES[runConfig.value.car]);
const wheelR = computed(() => runCar.value.radius * SCALE);
const sceneX = computed(() => reduceMotion ? 0 : run.value.state.x);
const wheelDeg = computed(() => (sceneX.value / runCar.value.radius * 180 / Math.PI) % 360);
const far = computed(() => sceneX.value * 1.5 % 200);
const tiltDeg = computed(() => runConfig.value.course === 'hill' ? -Math.atan(DRAG_HILL.grade) * 180 / Math.PI : 0);
const finishAt = computed(() => runConfig.value.course === 'm400' ? DRAG_DISTANCE : runConfig.value.course === 'hill' ? DRAG_HILL.distance : null);

const toScene = (d: number) => CAR_X + (d - sceneX.value) * SCALE;
/** 見えている 10 m ごとの印（50 m ごとに数字） */
const posts = computed(() => {
	const from = Math.max(0, Math.ceil((sceneX.value - 20) / 10));
	return Array.from({ length: 7 }, (_, k) => (from + k) * 10).map(d => ({ d, x: toScene(d), label: d % 50 === 0 ? `${d} m` : null }));
});
const finishX = computed(() => {
	if (finishAt.value == null) return null;
	const x = toScene(finishAt.value);
	return x > -50 && x < 450 ? x : null;
});

const sceneLabel = computed(() => i18n.tsx._mech._drag._game.sceneLabel({ car: i18n.ts._mech._drag._car[runConfig.value.car], course: courseName(runConfig.value.course) }));

// スタートの前は、設定を変えたら絵と計器の車も合わせる
watch(setup, () => {
	if (phase.value === 'setup') toStart();
});

//#endregion

//#region キーと、見えなくなったとき

const rootEl = useTemplateRef('rootEl');

// window の capture の段で受け、ゲームが使ったキーは伝わりを止める（本家のホットキーは document で受けるので。着陸のゲームと同じ）
function onKeyDown(ev: KeyboardEvent) {
	if (!active.value || !manual.value) return;
	const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
	if (k !== 'ArrowUp' && k !== 'w' && k !== ' ') return;
	if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
	const t = ev.target as HTMLElement | null;
	if (t != null && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
	// フォーカスがゲームの外（メニュー・ダイアログ・ほかのリンクなど）にあるときは受けない
	const doc = window.document;
	if (t != null && t !== doc.body && t !== doc.documentElement) {
		if (!(rootEl.value?.contains(t) ?? false)) return;
		keyScreen.claim();
	}
	if (!keyScreen.isMine()) return;
	// ボタンにフォーカスがあるときのスペースは、そのボタンの操作に任せる
	if (k === ' ' && t != null && t.tagName === 'BUTTON') return;
	// 押しっぱなしの繰り返しでは変速しない
	if (!ev.repeat) pressShift();
	ev.preventDefault();
	ev.stopPropagation();
}

// 見えなくなったら一時停止にする（戻ったら「続ける」で再開）
const onVisibility = () => {
	if (window.document.hidden && active.value) paused.value = true;
};

// キーの受け手は、ページが見えている間だけ付ける（ページは KeepAlive で残るので、外れたときだけでなく隠れたときにも外す）
let keysAttached = false;

const keyScreen = useKeyScreen();

function attachKeys() {
	if (keysAttached) return;
	keyScreen.open();
	window.addEventListener('keydown', onKeyDown, { capture: true });
	window.document.addEventListener('visibilitychange', onVisibility);
	keysAttached = true;
}

function detachKeys() {
	if (!keysAttached) return;
	keyScreen.close();
	window.removeEventListener('keydown', onKeyDown, { capture: true });
	window.document.removeEventListener('visibilitychange', onVisibility);
	keysAttached = false;
}

onMounted(attachKeys);

// ほかのページに移ったら、走っている途中なら一時停止にし、コマ送りも止める（戻ったら「続ける」で続ける）
onDeactivated(() => {
	detachKeys();
	pressed = false;
	if (phase.value === 'running') paused.value = true;
	stopLoop();
});

onActivated(() => {
	attachKeys();
	if (active.value) startLoop();
});

onUnmounted(() => {
	detachKeys();
	stopLoop();
});

//#endregion
</script>

<style module lang="scss">
.stage {
	border-radius: 16px;
	overflow: hidden;
	background: var(--MI_THEME-panel);
	border: solid 1px var(--MI_THEME-divider);
	// 画面の外から動かしたとき、上に貼り付いたヘッダーに隠れないように
	scroll-margin: calc(var(--MI-stickyTop, 0px) + 8px) 0 calc(var(--MI-stickyBottom, 0px) + 8px);
}

.scene {
	display: block;
	width: 100%;
	// 狭い画面でも車が見える高さを残す（はみ出す左右は切る）
	min-height: 110px;
}

.sky {
	fill: var(--MI_THEME-bg);
}

.hills {
	fill: var(--MI_THEME-accent);
	fill-opacity: 0.15;
}

.road {
	fill: color-mix(in srgb, var(--MI_THEME-panel), var(--MI_THEME-fg) 18%);
}

.roadEdge,
.tick {
	stroke: var(--MI_THEME-fg);
	stroke-opacity: 0.5;
}

.post {
	fill: var(--MI_THEME-fg);
	fill-opacity: 0.75;
	font-size: 8px;
}

.pole {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
}

.flag {
	fill: var(--MI_THEME-success);
}

.body {
	fill: var(--MI_THEME-accent);
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.6;
	stroke-linejoin: round;
}

.glass {
	fill: var(--MI_THEME-panel);
}

.wheel {
	fill: var(--MI_THEME-fg);
	stroke: var(--MI_THEME-panel);
	stroke-width: 0.6;
}

.spoke {
	stroke: var(--MI_THEME-panel);
	stroke-width: 0.8;
}

.hud {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px 18px;
	padding: 10px 16px;
	font-variant-numeric: tabular-nums;
}

.big {
	min-width: 6.5em;

	b {
		font-size: 1.8em;
	}
}

.item {
	display: flex;
	flex-direction: column;
	min-width: 4.5em;
}

.rev {
	flex: 1 1 180px;
}

.bar {
	position: relative;
	height: 10px;
	border-radius: 999px;
	overflow: hidden;
	background: var(--MI_THEME-buttonBg);
}

.fill {
	height: 100%;
	background: var(--MI_THEME-accent);
}

.fillOver {
	background: var(--MI_THEME-warn);
}

/* 変速する回転数の印 */
.mark {
	position: absolute;
	top: 0;
	bottom: 0;
	width: 2px;
	background: var(--MI_THEME-fg);
}

.banner {
	padding: 6px 16px;
	font-weight: bold;
	text-align: center;
	border-top: solid 1px var(--MI_THEME-divider);
}

.good {
	color: var(--MI_THEME-success);
}

.bad,
.warn {
	color: var(--MI_THEME-error);
	font-weight: bold;
}

.panel {
	padding: 16px;
	border-radius: 16px;
}

.cars {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
	gap: 8px;
}

.choice {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 2px;
	padding: 10px;
	border-radius: 12px;
	background: var(--MI_THEME-buttonBg);
	border: solid 2px transparent;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.choiceOn {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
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

	&:disabled {
		opacity: 0.5;
	}
}

.chipOn {
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
}

.shiftUp {
	min-width: 220px;
	padding: 16px 24px;
	border-radius: 999px;
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
	font-weight: bold;
	font-size: 1.1em;
	user-select: none;
	// 続けて押しても拡大やスクロールにせず、長押しの吹き出しも出さない
	touch-action: none;
	-webkit-touch-callout: none;

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}

	&:disabled {
		opacity: 0.5;
	}
}

.inputs {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
	gap: 8px;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	justify-content: center;
	align-items: center;
}

.center {
	text-align: center;
}

.small {
	font-size: 85%;
	opacity: 0.8;
}

.subtitle {
	font-weight: bold;
	margin-bottom: 4px;
}

.record {
	display: flex;
	align-items: center;
	gap: 0.8em;
	padding: 4px 0;
	font-variant-numeric: tabular-nums;
	font-size: 90%;
}

.recordNo {
	display: inline-grid;
	place-items: center;
	min-width: 1.8em;
	height: 1.8em;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);
	font-weight: bold;
}

.recordRight {
	margin-left: auto;
	white-space: nowrap;
}

.howTo {
	margin: 0;
	padding-left: 1.5em;
}

.note {
	font-size: 85%;
	opacity: 0.7;
}
</style>
