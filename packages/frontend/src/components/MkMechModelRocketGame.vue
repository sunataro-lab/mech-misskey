<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モデルロケットを設計して打ち上げるゲーム（/mech-rocket。Mech-Misskey で追加）。計算は画面だけで、設計と記録は端末に残す。共有はノートのリンクで（ログインしているときだけ） -->
<template>
<div class="_gaps">
	<div :class="$style.description">{{ i18n.ts._mech._modelRocket.description }}</div>
	<MkInfo warn>{{ i18n.ts._mech._modelRocket.notForReal }}</MkInfo>

	<div v-if="linkState !== 'none'" class="_panel" :class="[$style.panel, $style.linkNote]">
		<div :class="linkState === 'bad' ? $style.warn : null"><i class="ti ti-link"></i> {{ linkState === 'bad' ? i18n.ts._mech._modelRocket.badLink : i18n.ts._mech._modelRocket.sharedDesign }}</div>
		<MkButton v-if="linkState === 'shared'" small rounded type="button" :disabled="playing" @keydown.enter.stop @click="backToMine"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._modelRocket.backToMine }}</MkButton>
	</div>
	<div v-else-if="keptOther != null" class="_panel" :class="[$style.panel, $style.linkNote]">
		<div><i class="ti ti-history"></i> {{ i18n.ts._mech._modelRocket.kept }}</div>
		<MkButton small rounded type="button" :disabled="playing" @keydown.enter.stop @click="swapKept"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._modelRocket.restoreKept }}</MkButton>
	</div>

	<MkMechModelRocketMissions :mission="mission" :marks="marks" :solved="solved" :starred="starred" :disabled="playing" @choose="chooseMission"/>

	<div ref="stageEl" :class="$style.stage">
		<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="canvasLabel"></canvas>
		<div v-if="now != null" :class="$style.hud">
			<span :class="$style.pill"><i class="ti ti-arrow-up"></i> {{ now.y.toFixed(0) }} m</span>
			<span :class="$style.pill"><i class="ti ti-gauge"></i> {{ Math.hypot(now.vx, now.vy).toFixed(0) }} m/s</span>
			<span :class="$style.pill"><i class="ti ti-clock"></i> {{ now.t.toFixed(1) }} s</span>
		</div>
	</div>

	<!-- role=status は常にある要素に付ける -->
	<div class="_panel _gaps_m" :class="$style.panel">
		<!-- 値を直しても、前の結果は薄くして残す（消すと下のスライダーの位置が動いて、つかめなくなる） -->
		<div v-if="shown != null" :class="[$style.note, $style.resultTitle]">{{ stale ? i18n.ts._mech._modelRocket.resultBefore : i18n.ts._mech._modelRocket.resultNow }}</div>
		<div role="status">
			<div v-if="shown != null" :key="shown.id" :class="[$style.result, stale ? $style.stale : null]">
				<div v-if="shown.newBest" :class="$style.newBest">{{ i18n.ts._mech._modelRocket.newBest }}</div>
				<div v-if="shown.flight.status === 'ok'" :class="$style.resultMain">{{ i18n.tsx._mech._modelRocket.resultHeight({ h: shown.flight.apogee.y.toFixed(1) }) }}</div>
				<div v-if="problemAfter !== ''" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ problemAfter }}</div>
				<div v-if="shown.marks != null" :class="shown.marks.solved ? $style.good : $style.warn">{{ verdict }}</div>
				<div v-if="shown.shared || shown.design.cd != null" :class="$style.note">{{ shown.shared ? i18n.ts._mech._modelRocket.noRecordShared : i18n.ts._mech._modelRocket.noRecordCd }}</div>
			</div>
			<div v-if="build == null && !playing" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._modelRocket.cannotBuild }}</div>
		</div>
		<div :class="$style.buttons">
			<!-- 打ち上げると「結果を見る」に替わる。ボタンを作り直すと焦点が消えるので、同じボタンの中身だけを替える -->
			<MkButton :primary="!playing" :gradate="!playing" large rounded type="button" :disabled="build == null && !playing" @keydown.enter.stop="(ev: KeyboardEvent) => { if (ev.repeat) ev.preventDefault(); }" @click="launchOrSkip">
				<template v-if="playing"><i class="ti ti-player-skip-forward"></i> {{ i18n.ts._mech._modelRocket.skip }}</template>
				<template v-else><i class="ti ti-rocket"></i> {{ shown == null ? i18n.ts._mech._modelRocket.launch : i18n.ts._mech._modelRocket.again }}</template>
			</MkButton>
			<MkButton v-if="$i != null && shown != null && shown.flight.status === 'ok'" large rounded type="button" :disabled="stale" @keydown.enter.stop @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._modelRocket.share }}</MkButton>
		</div>
		<MkMechModelRocketResult v-if="shown != null" :class="stale ? $style.stale : null" :build="shown.build" :flight="shown.flight"/>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.head">
			<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-ruler-2"></i> {{ i18n.ts._mech._modelRocket.figure }}</div>
			<MkButton small rounded type="button" :disabled="playing || undoStack.length === 0" @keydown.enter.stop @click="undo"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._modelRocket.undo }}</MkButton>
			<MkButton small rounded type="button" :disabled="playing" @keydown.enter.stop @click="change(DEFAULT_ROCKET, '')"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._modelRocket.reset }}</MkButton>
		</div>
		<MkMechModelRocketFigure :design="design" :build="build"/>
		<dl v-if="build != null" :class="$style.facts">
			<div>
				<dt>{{ i18n.ts._mech._modelRocket.margin }}</dt>
				<dd>{{ i18n.tsx._mech._modelRocket.caliber({ v: build.margin.toFixed(2) }) }} <span :class="stability === 'good' ? $style.good : $style.warn">{{ i18n.ts._mech._modelRocket._stability[stability] }}</span></dd>
			</div>
			<div><dt>{{ i18n.ts._mech._modelRocket.marginBurnout }}</dt><dd>{{ i18n.tsx._mech._modelRocket.caliber({ v: build.marginBurnout.toFixed(2) }) }}</dd></div>
			<div><dt>{{ i18n.ts._mech._modelRocket.cg }}</dt><dd>{{ (build.launch.x * 1000).toFixed(0) }} mm</dd></div>
			<div><dt>{{ i18n.ts._mech._modelRocket.cp }}</dt><dd>{{ (build.cp * 1000).toFixed(0) }} mm</dd></div>
			<div><dt>{{ i18n.ts._mech._modelRocket.mass }}</dt><dd>{{ (build.launch.mass * 1000).toFixed(1) }} g</dd></div>
			<div><dt>{{ i18n.ts._mech._modelRocket.massBurnout }}</dt><dd>{{ (build.burnout.mass * 1000).toFixed(1) }} g</dd></div>
			<div><dt>{{ i18n.ts._mech._modelRocket.cd }}</dt><dd>{{ build.cd.toFixed(2) }}</dd></div>
		</dl>
		<div :class="$style.note">{{ i18n.ts._mech._modelRocket.marginNote }}</div>
	</div>

	<MkMechModelRocketParts :design="design" :build="build" :disabled="playing" @change="change" @settle="settle"/>

	<div class="_panel _gaps_s" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-trophy"></i> {{ i18n.ts._mech._modelRocket.bests }}</div>
		<div v-if="bestRows.length === 0" :class="$style.note">{{ i18n.ts._mech._modelRocket.noRecord }}</div>
		<div v-for="r in bestRows" :key="r.engine" :class="$style.record">
			<span>{{ i18n.tsx._mech._modelRocket.engineName({ v: r.engine }) }}</span>
			<b :class="$style.recordValue">{{ r.value.toFixed(1) }} m</b>
			<MkButton small rounded type="button" :disabled="playing" @keydown.enter.stop @click="openBest(r.rocket)">{{ i18n.ts._mech._modelRocket.openBest }}</MkButton>
		</div>
	</div>

	<MkMechModelRocketNotes/>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { url } from '@@/js/config.js';
import type { EngineClass, RocketBuild, RocketDesign } from '@/utility/model-rocket.js';
import type { RocketFlight, RocketSample } from '@/utility/model-rocket-flight.js';
import type { RocketSetup } from '@/utility/model-rocket-link.js';
import type { MissionResult } from '@/utility/model-rocket-missions.js';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkMechModelRocketFigure from '@/components/MkMechModelRocketFigure.vue';
import MkMechModelRocketMissions from '@/components/MkMechModelRocketMissions.vue';
import MkMechModelRocketNotes from '@/components/MkMechModelRocketNotes.vue';
import MkMechModelRocketParts from '@/components/MkMechModelRocketParts.vue';
import MkMechModelRocketResult from '@/components/MkMechModelRocketResult.vue';
import { DEFAULT_ROCKET, ENGINE_CLASSES, buildRocket, rocketStability, sameRocket, snapRocket } from '@/utility/model-rocket.js';
import { flyRocket, rocketSampleAt } from '@/utility/model-rocket-flight.js';
import { decodeRocket, encodeRocket } from '@/utility/model-rocket-link.js';
import { ROCKET_MISSIONS, judgeMission } from '@/utility/model-rocket-missions.js';
import { readBests, readSolved } from '@/utility/model-rocket-records.js';
import { drawFlight, drawLauncher, drawRocket, drawSky, rocketBox } from '@/utility/model-rocket-scene.js';
import { watchStored } from '@/utility/mech-stored.js';
import { GLIDER_COLOR, fitCanvas, sceneFlag } from '@/utility/wing-scene.js';
import { miLocalStorage } from '@/local-storage.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** 共有された設計（URL の ?r=。utility/model-rocket-link.ts の文字） */
	link?: string;
}>();

const emit = defineEmits<{
	/** リンクの設計を直したか、自分の機体に戻した（もうリンクのとおりではない） */
	(ev: 'leaveLink'): void;
}>();

const DESIGN_KEY = 'miux:mechModelRocket';
/** リンクや記録の設計で置き換える前の、自分の機体。1 つだけ */
const KEPT_KEY = 'miux:mechModelRocketKept';
const BEST_KEY = 'miux:mechModelRocketBest';
const SOLVED_KEY = 'miux:mechModelRocketSolved';
const STAR_KEY = 'miux:mechModelRocketStar';
const UNDO_LIMIT = 50;
/** 同じ値を続けて動かしたとき、元に戻す 1 回分にまとめる間隔 [ms] */
const MERGE_MS = 1000;
/** 見せる時間の目安 [s]。上がって開くまでと、降りるあいだ */
const PLAY_UP = 6;
const PLAY_DOWN = 4;

// 動きを減らす設定では、飛ぶ様子を見せずに軌跡と結果を出す
const reduceMotion = () => !prefer.s.animation || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

//#region 設計

const linkState = ref<'none' | 'shared' | 'bad'>('none');
const design = shallowRef<RocketDesign>(DEFAULT_ROCKET);
const mission = ref<number | null>(null);
const undoStack = shallowRef<readonly RocketDesign[]>([]);
const kept = shallowRef<RocketSetup | null>(decodeRocket(miLocalStorage.getItem(KEPT_KEY)));
let lastChange = { key: '', at: 0 };
/** 残っているだけのページでは、再生も、別の画面の保存に合わせることもしない（戻ったときにする） */
let active = true;

const keptOther = computed(() => kept.value == null || sameRocket(kept.value.design, design.value) ? null : kept.value);

const stored = watchStored(key => {
	if (active && (key === DESIGN_KEY || key === KEPT_KEY)) syncSaved();
});

/** リンクの設計か、端末に残した自分の設計を開く */
function load(link: string | undefined) {
	const shared = link == null ? null : decodeRocket(link);
	const setup = shared ?? decodeRocket(miLocalStorage.getItem(DESIGN_KEY));
	linkState.value = shared != null ? 'shared' : link == null ? 'none' : 'bad';
	design.value = setup?.design ?? DEFAULT_ROCKET;
	mission.value = setup?.mission ?? null;
	undoStack.value = [];
	settle();
}

load(props.link);

watch(() => props.link, (v) => {
	if (v == null) return;
	stopFlight();
	load(v);
	draw();
});

watch(linkState, (v) => {
	if (v === 'none') emit('leaveLink');
});

function backToMine() {
	stopFlight();
	load(undefined);
	draw();
}

const notStored = new Set<string>();

/** 端末に書く。書けなければ知らせる（書けるようになるまで 1 回だけ） */
function store(key: typeof DESIGN_KEY | typeof KEPT_KEY | typeof BEST_KEY | typeof SOLVED_KEY | typeof STAR_KEY, value: string) {
	try {
		miLocalStorage.setItem(key, value);
		notStored.delete(key);
	} catch {
		if (notStored.size === 0) os.toast(i18n.ts._mech._storage.notSaved);
		notStored.add(key);
	}
}

/** 端末に残す。リンクで開いた設計は、直すまで残さない */
function save() {
	if (linkState.value === 'shared') return;
	store(DESIGN_KEY, encodeRocket({ design: design.value, mission: mission.value }));
	stored.notify(DESIGN_KEY);
}

/** 別の画面が自分の設計を保存していれば、それに合わせる（「元に戻す」で戻せる） */
function syncSaved() {
	kept.value = decodeRocket(miLocalStorage.getItem(KEPT_KEY));
	if (linkState.value === 'shared') return;
	const setup = decodeRocket(miLocalStorage.getItem(DESIGN_KEY));
	if (setup == null || (sameRocket(setup.design, design.value) && setup.mission === mission.value)) return;
	stopFlight();
	if (!sameRocket(setup.design, design.value)) {
		// 別の画面で続けて直した分は、元に戻す 1 回にまとめる
		if (lastChange.key !== 'sync') pushUndo();
		lastChange = { key: 'sync', at: 0 };
	}
	design.value = setup.design;
	mission.value = setup.mission;
	draw();
}

/** 端末にある自分の機体を、別の設計で置き換える前に控える */
function keepMine() {
	const mine = decodeRocket(miLocalStorage.getItem(DESIGN_KEY));
	if (mine == null || sameRocket(mine.design, DEFAULT_ROCKET) || sameRocket(mine.design, design.value)) return;
	store(KEPT_KEY, encodeRocket(mine));
	kept.value = mine;
	stored.notify(KEPT_KEY);
}

/** 控えと、いまの機体を入れ替える */
function swapKept() {
	const k = kept.value;
	if (k == null || playing.value) return;
	pushUndo();
	settle();
	design.value = k.design;
	mission.value = k.mission;
	keepMine();
	clearFlight();
	save();
}

/** 続けて動かしている値の区切り */
function settle() {
	lastChange = { key: '', at: 0 };
}

function pushUndo() {
	undoStack.value = [...undoStack.value.slice(1 - UNDO_LIMIT), design.value];
}

function replaceDesign(d: RocketDesign) {
	const shared = linkState.value === 'shared';
	design.value = d;
	if (shared) keepMine();
	linkState.value = 'none';
	save();
}

/** key: 同じ値を続けて動かしている間は、元に戻す 1 回分にまとめる（空ならまとめない） */
function change(d: RocketDesign, key: string) {
	if (playing.value) return;
	const next = snapRocket(d);
	if (sameRocket(next, design.value)) return;
	const at = Date.now();
	if (key === '' || key !== lastChange.key || at - lastChange.at > MERGE_MS) pushUndo();
	lastChange = { key, at };
	replaceDesign(next);
}

function undo() {
	const prev = undoStack.value.at(-1);
	if (prev == null || playing.value) return;
	undoStack.value = undoStack.value.slice(0, -1);
	settle();
	replaceDesign(prev);
}

function chooseMission(m: number | null) {
	if (playing.value || m === mission.value) return;
	mission.value = m;
	clearFlight();
	save();
}

const build = computed<RocketBuild | null>(() => {
	const b = buildRocket(design.value);
	return typeof b === 'string' ? null : b;
});
const stability = computed(() => rocketStability(build.value?.margin ?? 0));

//#endregion

//#region 記録

const bests = shallowRef(readBests(miLocalStorage.getItem(BEST_KEY)));
const bestRows = computed(() => ENGINE_CLASSES.flatMap(engine => {
	const b = bests.value[engine];
	return b == null ? [] : [{ engine, ...b }];
}));
const solved = shallowRef(readSolved(miLocalStorage.getItem(SOLVED_KEY)));
const starred = shallowRef(readSolved(miLocalStorage.getItem(STAR_KEY)));

/** 最高なら残す。2 回目からの更新のときだけ true（初めての記録では「最高記録」と出さない） */
function keepBest(engine: EngineClass, value: number, rocket: string): boolean {
	const latest = readBests(miLocalStorage.getItem(BEST_KEY)); // 別のタブで更新した分も合わせる
	const before = latest[engine];
	const better = before == null || value > before.value + 1e-6;
	if (better) {
		latest[engine] = { value, rocket };
		store(BEST_KEY, JSON.stringify(latest));
	}
	bests.value = latest;
	return before != null && better;
}

function remember(key: typeof SOLVED_KEY | typeof STAR_KEY, name: string): string[] {
	const keys = readSolved(miLocalStorage.getItem(key));
	if (keys.includes(name)) return keys;
	const next = [...keys, name];
	store(key, JSON.stringify(next));
	return next;
}

function openBest(rocket: string) {
	const setup = decodeRocket(rocket);
	if (setup == null || playing.value) return;
	// いまの機体のままなら、結果を古いものにしない
	if (sameRocket(setup.design, design.value) && setup.mission === mission.value) return;
	if (!sameRocket(setup.design, design.value)) {
		pushUndo();
		settle();
		design.value = setup.design;
		keepMine();
		linkState.value = 'none';
	}
	mission.value = setup.mission;
	clearFlight();
	save();
}

//#endregion

//#region 打ち上げる

type Launched = {
	id: number; design: RocketDesign; mission: number | null; build: RocketBuild; flight: RocketFlight; marks: MissionResult | null;
	/** 直していないリンクの設計（記録を残さない） */
	shared: boolean;
	newBest: boolean;
};
/** 絵に出ている打ち上げ。設計を直すと null */
const launched = shallowRef<Launched | null>(null);
/** 結果の欄に出す打ち上げ。設計を直しても、次に打ち上げるまで残す */
const last = shallowRef<Launched | null>(null);
/** 飛ぶ様子を見せている間 */
const playing = ref(false);
const playTime = ref(0);
const now = computed<RocketSample | null>(() => launched.value == null ? null : rocketSampleAt(launched.value.flight.samples, playTime.value));
/** 結果の欄の打ち上げ（飛んでいる間は出さない） */
const shown = computed(() => playing.value ? null : last.value);
/** 結果のあとに設計を直した */
const stale = computed(() => shown.value != null && launched.value == null);
const marks = computed(() => playing.value ? null : launched.value?.marks ?? null);

let nextId = 1;
let rafId: number | null = null;
/** 再生を始めてから見せた時間 [s] と、前のコマの時刻 */
let playedFor = 0;
let lastFrame: number | null = null;

const stageEl = useTemplateRef('stageEl');

function launch() {
	const b = build.value;
	if (b == null || playing.value) return;
	settle();
	const flight = flyRocket(b);
	if (flight == null) {
		os.toast(i18n.ts._mech._modelRocket.cannotBuild);
		return;
	}
	const m = mission.value == null ? null : ROCKET_MISSIONS[mission.value];
	launched.value = {
		id: nextId++, design: design.value, mission: mission.value, build: b, flight,
		marks: m == null ? null : judgeMission(m, { design: design.value, build: b, flight }),
		shared: linkState.value === 'shared', newBest: false,
	};
	playTime.value = 0;
	playedFor = 0;
	lastFrame = null;
	if (reduceMotion()) {
		finish();
	} else {
		playing.value = true;
		resumePlayback();
	}
	void nextTick(() => stageEl.value?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' }));
}

/** 見せ始めてからの時間 [s] を、打ち上げてからの時間に直す。降りるあいだは早送り */
function flightTime(f: RocketFlight, s: number): number {
	const up = Math.min(f.landing.t, Math.max(f.apogee.t, f.ejection?.t ?? 0) + 0.5);
	const rateUp = Math.max(1, up / PLAY_UP);
	const rateDown = Math.max(rateUp, (f.landing.t - up) / PLAY_DOWN);
	return s * rateUp <= up ? s * rateUp : up + (s - up / rateUp) * rateDown;
}

function frame(at: number) {
	rafId = null;
	const f = launched.value;
	if (f == null || !playing.value) return;
	// 止めていたあとは、止めた所から続ける
	if (lastFrame != null) playedFor += Math.max(0, at - lastFrame) / 1000;
	lastFrame = at;
	playTime.value = Math.min(f.flight.landing.t, flightTime(f.flight, playedFor));
	if (playTime.value >= f.flight.landing.t) {
		finish();
		return;
	}
	draw();
	rafId = window.requestAnimationFrame(frame);
}

function launchOrSkip(ev: MouseEvent) {
	// 続けて 2 回押したときに、始めてすぐ結果に進んだり、結果のあとすぐ打ち上げたりしない
	if (ev.detail >= 2) return;
	if (playing.value) skip();
	else launch();
}

function skip() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	finish();
}

function finish() {
	playing.value = false;
	const f = launched.value;
	if (f == null) return;
	playTime.value = f.flight.landing.t;
	if (!f.shared) {
		const key = f.mission == null ? null : ROCKET_MISSIONS[f.mission].key;
		if (key != null && f.marks?.solved) solved.value = remember(SOLVED_KEY, key);
		if (key != null && f.marks?.star) starred.value = remember(STAR_KEY, key);
		if (f.flight.status === 'ok' && !f.flight.crashed && f.design.cd == null && keepBest(f.design.engine, f.flight.apogee.y, encodeRocket(f))) {
			launched.value = { ...f, newBest: true };
		}
	}
	last.value = launched.value;
	draw();
}

function stopFlight() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	playing.value = false;
	launched.value = null;
	last.value = null;
}

/** 飛んだ跡を消して、飛ぶ前の絵に戻す */
function clearFlight() {
	if (playing.value) return;
	launched.value = null;
	draw();
}

// お題を替えたら、前のお題の判定は出さない
watch(mission, () => {
	last.value = null;
});

const problemAfter = computed(() => {
	const f = last.value?.flight;
	if (f == null) return '';
	if (f.status === 'noLiftoff') return i18n.ts._mech._modelRocket.noLiftoff;
	if (f.status === 'tumble') return i18n.ts._mech._modelRocket.tumble;
	if (f.crashed) return i18n.ts._mech._modelRocket.crashed;
	return f.early ? i18n.ts._mech._modelRocket.early : '';
});

const verdict = computed(() => last.value?.marks == null ? '' : last.value.marks.star ? i18n.ts._mech._modelRocket.starred : last.value.marks.solved ? i18n.ts._mech._modelRocket.solved : i18n.ts._mech._modelRocket.missed);

function share() {
	const f = launched.value;
	if (f == null) return;
	const a = { h: f.flight.apogee.y.toFixed(1), e: f.design.engine, m: f.build.margin.toFixed(2) };
	const lines = [i18n.tsx._mech._modelRocket.shareText(a)];
	if (f.mission != null && f.marks?.solved) lines.push(i18n.tsx._mech._modelRocket.shareMission({ t: i18n.ts._mech._modelRocket._mission[ROCKET_MISSIONS[f.mission].key], s: f.marks.star ? '★' : '✓' }));
	os.post({
		initialText: `${lines.join('\n')}\n${url}/mech-rocket?r=${encodeRocket(f)}\n#MechRocket`,
		instant: true,
	});
}

//#endregion

//#region 描画

const canvasEl = useTemplateRef('canvasEl');
const canvasLabel = computed(() => {
	const f = launched.value;
	if (f == null || playing.value) return i18n.ts._mech._modelRocket.stageFig;
	return i18n.tsx._mech._modelRocket.flightFig({ h: f.flight.apogee.y.toFixed(0), x: f.flight.landing.x.toFixed(0) });
});

const rules = computed(() => mission.value == null ? [] : ROCKET_MISSIONS[mission.value].rules);
const targetHeight = computed(() => {
	const r = rules.value.find(v => v.kind === 'heightNear' || v.kind === 'heightMin');
	return r == null ? null : r.kind === 'heightNear' ? r.target : r.kind === 'heightMin' ? r.min : null;
});
const targetLanding = computed(() => {
	const r = rules.value.find(v => v.kind === 'landNear');
	return r?.kind === 'landNear' ? r.target : null;
});

function draw() {
	const canvas = canvasEl.value;
	if (canvas == null) return;
	const fit = fitCanvas(canvas);
	if (fit == null) return;
	const { ctx, w, h, ratio } = fit;
	const f = launched.value;
	const box = rocketBox(w, h, ratio, f?.flight ?? null, targetHeight.value, targetLanding.value);
	const px = (x: number) => (x - box.x0) * box.scale;
	const groundY = h + box.y0 * box.scale;
	drawSky(ctx, w, h, ratio, box, targetHeight.value);
	if (targetLanding.value != null) sceneFlag(ctx, px(targetLanding.value), groundY, ratio, GLIDER_COLOR.best);
	if (f == null) {
		const tilt = design.value.tilt * Math.PI / 180;
		drawLauncher(ctx, px(0), groundY, ratio, tilt);
		drawRocket(ctx, px(0), groundY - 2 * ratio, tilt, design.value, ratio, 0);
		return;
	}
	drawFlight(ctx, h, ratio, box, f, playTime.value, !playing.value, `${f.flight.apogee.y.toFixed(1)} m`);
}

// 設計を直したら、飛んだ跡を消して、飛ぶ前の絵を描き直す
watch(design, () => clearFlight());

//#endregion

function pausePlayback() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	lastFrame = null;
}

function resumePlayback() {
	if (!active || window.document.hidden) return;
	if (playing.value && rafId == null) rafId = window.requestAnimationFrame(frame);
}

// 画面が隠れている間は止め、戻ったら続きから
function onVisibility() {
	if (window.document.hidden) pausePlayback();
	else resumePlayback();
}

let resizeObserver: ResizeObserver | null = null;
onMounted(() => {
	window.document.addEventListener('visibilitychange', onVisibility);
	stored.start();
	draw();
	if (canvasEl.value != null) {
		resizeObserver = new ResizeObserver(() => {
			if (!playing.value) draw();
		});
		resizeObserver.observe(canvasEl.value);
	}
});

// ページを移ったら（KeepAlive で残る）コマ送りを止め、戻ったら続きから
onDeactivated(() => {
	active = false;
	pausePlayback();
});

onActivated(() => {
	active = true;
	syncSaved();
	resumePlayback();
});

onUnmounted(() => {
	window.document.removeEventListener('visibilitychange', onVisibility);
	stored.stop();
	resizeObserver?.disconnect();
	stopFlight();
});
</script>

<style module lang="scss">
.description {
	text-align: center;
	font-weight: bold;
	opacity: 0.85;
}

.panel {
	padding: 16px;
	border-radius: 16px;
}

.linkNote {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px 16px;
	font-size: 90%;
}

.stage {
	position: relative;
	border-radius: 20px;
	overflow: hidden;
	border: solid 4px #25306b;
	box-shadow: 0 6px 0 #25306b;
	container-type: inline-size;
}

.canvas {
	display: block;
	width: 100%;
	aspect-ratio: 16 / 10;

	@container (max-width: 500px) {
		aspect-ratio: 1 / 1;
	}
}

.hud {
	position: absolute;
	bottom: 4px;
	inset-inline: 4px;
	display: flex;
	justify-content: center;
	gap: 6px;
}

.pill {
	padding: 2px 10px;
	border-radius: 999px;
	white-space: nowrap;
	background: rgba(255, 255, 255, 0.88);
	color: #25306b;
	font-weight: bold;
	font-size: 90%;
	font-variant-numeric: tabular-nums;
	box-shadow: 0 2px 0 rgba(37, 48, 107, 0.35);
}

.result {
	display: grid;
	gap: 6px;
	justify-items: center;
	text-align: center;
}

.resultMain {
	font-size: 150%;
	font-weight: bold;
	font-variant-numeric: tabular-nums;
}

.resultTitle {
	text-align: center;
}

.stale {
	opacity: 0.5;
}

.newBest {
	padding: 2px 14px;
	border-radius: 999px;
	background: #ffb627;
	color: #25306b;
	font-weight: 900;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	justify-content: center;
}

.head {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;

	> .subtitle {
		margin-right: auto;
	}
}

.subtitle {
	font-weight: bold;
}

.facts {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
	gap: 8px 20px;
	margin: 0;
	font-variant-numeric: tabular-nums;

	dt {
		font-size: 85%;
		opacity: 0.8;
	}

	dd {
		margin: 0;
		font-weight: bold;
	}
}

.good {
	color: color-mix(in srgb, var(--MI_THEME-success) 75%, var(--MI_THEME-fg));
	font-weight: bold;
}

.warn {
	color: color-mix(in srgb, var(--MI_THEME-warn) 75%, var(--MI_THEME-fg));
}

.note {
	font-size: 85%;
	opacity: 0.75;
}

.record {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 12px;
}

.recordValue {
	margin-left: auto;
	font-variant-numeric: tabular-nums;
}
</style>
