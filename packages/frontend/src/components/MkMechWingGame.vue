<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 自分の翼で飛ばすゲーム（/mech-glider の「自分の翼」。Mech-Misskey で追加）。計算は画面だけで、設計と最高の記録は端末に残す。共有はノートのリンクで（ログインしているときだけ） -->
<template>
<div class="_gaps">
	<div :class="$style.description">{{ i18n.ts._mech._wing.description }}</div>

	<div v-if="linkState !== 'none'" class="_panel" :class="[$style.panel, $style.linkNote]">
		<div :class="linkState === 'bad' ? $style.warn : null"><i class="ti ti-link"></i> {{ linkState === 'bad' ? i18n.ts._mech._wing.badLink : i18n.ts._mech._wing.sharedDesign }}</div>
		<MkButton v-if="linkState === 'shared'" small rounded type="button" :disabled="busy" @keydown.enter.stop @click="backToMine"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._wing.backToMine }}</MkButton>
	</div>
	<div v-if="keptOthers.length > 0" class="_panel" :class="[$style.panel, $style.linkNote]" data-kept>
		<div><i class="ti ti-history"></i> {{ i18n.tsx._mech._wing.keptCount({ n: keptOthers.length }) }}</div>
		<div :class="$style.linkButtons">
			<MkButton small rounded type="button" :disabled="busy" data-act="restore-kept" @keydown.enter.stop @click="chooseKept"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._wing.restoreKept }}</MkButton>
			<MkButton small rounded type="button" data-act="drop-kept" @keydown.enter.stop @click="askDropKept"><i class="ti ti-trash"></i> {{ i18n.ts._mech._wing.dropKept }}</MkButton>
		</div>
	</div>

	<div ref="stageEl" :class="$style.stage">
		<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="canvasLabel"></canvas>
		<div :class="$style.hud">
			<template v-if="now != null">
				<span :class="$style.pill"><i class="ti ti-ruler-measure"></i> {{ Math.max(0, now.x).toFixed(1) }} m</span>
				<span :class="$style.pill"><i class="ti ti-clock"></i> {{ now.t.toFixed(1) }} s</span>
				<span :class="$style.pill"><i class="ti ti-arrow-up"></i> {{ Math.max(0, now.y).toFixed(1) }} m</span>
			</template>
			<span v-if="flight == null ? wind : flight.wind" :class="$style.pill"><i class="ti ti-wind"></i> {{ i18n.tsx._mech._wing.windHead({ n: WING_FLIGHT.headwind }) }}</span>
		</div>
		<!-- role=status は常にある要素に付ける -->
		<div role="status">
			<div v-if="flight != null && !busy" :key="flight.id" :class="$style.result">
				<div v-if="flight.newBest" :class="$style.newBest">{{ i18n.ts._mech._wing.newBest }}</div>
				<div :class="$style.resultMain">{{ scoreNumber(flight.mode, flight.score) }}<span :class="$style.unit">{{ flight.mode === 'long' ? 's' : 'm' }}</span></div>
				<div v-if="flight.mode === 'aim'" :class="$style.resultSub">{{ i18n.tsx._mech._wing.missBy({ n: scoreNumber('aim', flight.score) }) }}</div>
				<div v-if="flight.result.loops > 0" :class="$style.resultSub"><i class="ti ti-rotate-2"></i> {{ i18n.tsx._mech._wing.loops({ n: flight.result.loops }) }}</div>
				<div v-if="flight.result.stalled" :class="$style.resultSub"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._wing.stalled }}</div>
				<div v-if="flight.result.timedOut" :class="$style.resultSub">{{ i18n.tsx._mech._wing.timedOut({ n: WING_FLIGHT.maxTime }) }}</div>
			</div>
		</div>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.chips" role="group" :aria-label="i18n.ts._mech._wing.mode">
			<button
				v-for="m in WING_MODES" :key="m"
				class="_button" type="button" :class="[$style.chip, mode === m ? $style.chipOn : null]" :disabled="busy" :aria-pressed="mode === m"
				@keydown.enter.stop @click="chooseMode(m)"
			>{{ i18n.ts._mech._wing._mode[m] }}</button>
		</div>
		<div :class="$style.center">{{ modeNote }}</div>
		<div :class="$style.chips" role="group" :aria-label="i18n.ts._mech._wing.wind">
			<button
				v-for="w in [false, true]" :key="String(w)"
				class="_button" type="button" :class="[$style.chip, wind === w ? $style.chipOn : null]" :disabled="busy" :aria-pressed="wind === w"
				@keydown.enter.stop @click="chooseWind(w)"
			>{{ windName(w) }}</button>
		</div>
		<div aria-live="polite">
			<div v-if="problem != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._wing.cannotFly }}: {{ problemText }}</div>
			<div v-else-if="broken" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._wing.broken }}</div>
		</div>
		<div :class="$style.buttons">
			<MkButton v-if="flying" large rounded type="button" @keydown.enter.stop @click="skip"><i class="ti ti-player-skip-forward"></i> {{ i18n.ts._mech._wing.skip }}</MkButton>
			<MkButton v-else primary gradate large rounded type="button" :disabled="build == null || broken || busy" @keydown.enter.stop @click="launch"><i class="ti ti-send"></i> {{ flight == null ? i18n.ts._mech._wing.launch : i18n.ts._mech._wing.again }}</MkButton>
			<MkButton v-if="$i != null && flight != null && !busy" large rounded type="button" @keydown.enter.stop @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._wing.share }}</MkButton>
		</div>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.head">
			<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-vector-bezier-2"></i> {{ i18n.ts._mech._wing.airfoil }}</div>
			<MkButton small rounded type="button" :disabled="busy || undoStack.length === 0" @keydown.enter.stop @click="undo"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._wing.undo }}</MkButton>
			<MkButton small rounded type="button" :disabled="busy" @keydown.enter.stop @click="change(DEFAULT_WING, '', true)"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._wing.reset }}</MkButton>
		</div>
		<MkMechWingFoil :upper="design.upper" :lower="design.lower" :bad="shapeProblem != null" :disabled="busy" :label="foilLabel" @change="onFoil" @settle="settle"/>
		<div :class="$style.note">{{ i18n.ts._mech._wing.airfoilNote }}</div>
		<dl :class="$style.facts">
			<div><dt>{{ i18n.ts._mech._wing.thickness }}</dt><dd>{{ i18n.tsx._mech._wing.atPosition({ v: (section.thickness * 100).toFixed(1), x: (section.thicknessAt * 100).toFixed(0) }) }}</dd></div>
			<div><dt>{{ i18n.ts._mech._wing.camber }}</dt><dd>{{ i18n.tsx._mech._wing.atPosition({ v: (section.camber * 100).toFixed(1), x: (section.camberAt * 100).toFixed(0) }) }}</dd></div>
		</dl>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-plane"></i> {{ i18n.ts._mech._wing.spec }}</div>
		<MkMechWingPlan :design="design" :neutralPoint="build?.neutralPoint ?? null"/>
		<dl v-if="build != null" :class="$style.facts">
			<div>
				<dt>{{ i18n.ts._mech._wing.staticMargin }}</dt>
				<dd>{{ (build.staticMargin * 100).toFixed(1) }}% <span :class="stability === 'unstable' ? $style.warn : $style.dim">{{ i18n.ts._mech._wing._stability[stability] }}</span></dd>
			</div>
			<div>
				<dt>{{ i18n.ts._mech._wing.glideRatio }}</dt>
				<dd v-if="trim != null">{{ i18n.tsx._mech._wing.glideAt({ r: trim.ratio.toFixed(1), v: trim.speed.toFixed(1) }) }}</dd>
				<dd v-else :class="$style.warn">{{ i18n.ts._mech._wing.noTrim }}</dd>
			</div>
			<div>
				<dt>{{ i18n.ts._mech._wing.mass }}</dt>
				<dd>{{ (build.mass * 1000).toFixed(0) }} g <span :class="$style.dim">{{ i18n.tsx._mech._wing.ballast({ n: (build.parts.ballast * 1000).toFixed(0) }) }}</span></dd>
			</div>
			<div><dt>{{ i18n.ts._mech._wing.loading }}</dt><dd>{{ build.loading.toFixed(1) }} N/m²</dd></div>
			<div><dt>{{ i18n.ts._mech._wing.aspect }}</dt><dd>{{ build.aspect.toFixed(1) }}</dd></div>
			<div>
				<dt>{{ i18n.ts._mech._wing.spar }}</dt>
				<dd :class="broken ? $style.warn : null">
					{{ (build.sparRatio * 100).toFixed(0) }}%
					<span :class="$style.bar"><span :class="[$style.barFill, broken ? $style.barOver : null]" :style="{ width: `${Math.min(100, build.sparRatio * 100)}%` }"></span></span>
				</dd>
			</div>
		</dl>
	</div>

	<div v-for="s in SECTIONS" :key="s.key" class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i :class="s.icon"></i> {{ i18n.ts._mech._wing[s.key] }}</div>
		<MkRange
			v-for="k in s.params" :key="k"
			:modelValue="design[k]" :min="WING_PARAMS[k].min" :max="WING_PARAMS[k].max" :step="WING_PARAMS[k].step" :disabled="busy" :textConverter="v => formatParam(k, v)" continuousUpdate
			@update:modelValue="v => change({ ...design, [k]: v }, k)" @dragEnded="settle"
		>
			<template #label>{{ i18n.ts._mech._wing._param[k] }}: <b :class="$style.value">{{ formatParam(k, design[k]) }}</b></template>
			<template #prefix><button class="_button" :class="$style.nudge" type="button" :disabled="busy || design[k] <= WING_PARAMS[k].min" :aria-label="`${i18n.ts._mech._wing._param[k]} −`" @keydown.enter.stop @click="nudge(k, -1)"><i class="ti ti-minus"></i></button></template>
			<template #suffix><button class="_button" :class="$style.nudge" type="button" :disabled="busy || design[k] >= WING_PARAMS[k].max" :aria-label="`${i18n.ts._mech._wing._param[k]} +`" @keydown.enter.stop @click="nudge(k, 1)"><i class="ti ti-plus"></i></button></template>
			<template v-if="k === 'cg' || k === 'tailAngle'" #caption>{{ i18n.ts._mech._wing._paramNote[k] }}</template>
		</MkRange>
	</div>

	<div class="_panel _gaps_s" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-trophy"></i> {{ i18n.ts._mech._wing.bests }}</div>
		<div v-if="bestRows.length === 0" :class="$style.dim">{{ i18n.ts._mech._wing.noRecord }}</div>
		<div v-for="r in bestRows" :key="r.key" :class="$style.record">
			<span>{{ i18n.ts._mech._wing._mode[r.mode] }}</span>
			<span :class="$style.dim">{{ windName(r.wind) }}</span>
			<b :class="$style.recordValue">{{ r.mode === 'aim' ? i18n.tsx._mech._wing.missBy({ n: scoreNumber(r.mode, r.value) }) : `${scoreNumber(r.mode, r.value)} ${r.mode === 'long' ? 's' : 'm'}` }}</b>
			<MkButton small rounded type="button" :disabled="busy" @keydown.enter.stop @click="openBest(r.wing)">{{ i18n.ts._mech._wing.openBest }}</MkButton>
		</div>
	</div>

	<div class="_panel" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._wing.howToPlay }}</div>
		<ol :class="$style.howTo">
			<li>{{ i18n.ts._mech._wing.howToPlay1 }}</li>
			<li>{{ i18n.ts._mech._wing.howToPlay2 }}</li>
			<li>{{ i18n.ts._mech._wing.howToPlay3 }}</li>
			<li>{{ i18n.ts._mech._wing.howToPlay4 }}</li>
		</ol>
		<div :class="$style.note">{{ i18n.ts._mech._wing.model }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { url } from '@@/js/config.js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import type { Point } from '@/utility/naca4.js';
import type { WingBuild, WingDesign, WingFlight, WingMode, WingParamKey, WingRun, WingSample } from '@/utility/wing-flight.js';
import type { WingSetup } from '@/utility/wing-link.js';
import type { FourPoints } from '@/utility/wing-shape.js';
import MkButton from '@/components/MkButton.vue';
import MkMechWingFoil from '@/components/MkMechWingFoil.vue';
import MkMechWingPlan from '@/components/MkMechWingPlan.vue';
import MkRange from '@/components/MkRange.vue';
import { GLIDER } from '@/utility/glider.js';
import {
	DEFAULT_WING, WING_FLIGHT, WING_MODES, WING_PARAMS,
	advanceWing, betterScore, buildWing, finishWing, snapDesign, startWing, trimWing, wingSampleAt, wingScore,
} from '@/utility/wing-flight.js';
import { watchStored } from '@/utility/mech-stored.js';
import { decodeWing, encodeWing } from '@/utility/wing-link.js';
import { GLIDER_COLOR, drawScene, drawTrail, fitCanvas, sceneBox, sceneFlag, sceneLabel } from '@/utility/wing-scene.js';
import { THICKNESS_RANGE, measureSection, sectionFromPoints, sectionNodes, sectionProblem } from '@/utility/wing-shape.js';
import { miLocalStorage } from '@/local-storage.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** 共有された設計（URL の ?wing=。utility/wing-link.ts の文字） */
	link?: string;
}>();

const emit = defineEmits<{
	/** リンクの設計を直したか、自分の翼に戻した（もうリンクのとおりではない） */
	(ev: 'leaveLink'): void;
}>();

const DESIGN_KEY = 'miux:mechWing';
/** リンクなどの別の設計で置き換える前の、自分の翼の控え */
const KEPT_KEY = 'miux:mechWingKept';
/** 控えの数。画面の文（sharedDesign と keptCount）にも書いてある */
const KEPT_LIMIT = 5;
/** 読めなかった保存の退避先（次に読めないものが来たら置き換わる） */
const UNREADABLE_KEY = 'miux:mechWingUnreadable';
const BEST_KEY = 'miux:mechWingBest';
const UNDO_LIMIT = 50;
/** 同じ値を続けて動かしたとき、元に戻す 1 回分にまとめる間隔 [ms] */
const MERGE_MS = 1000;
/** 1 回の計算に使う時間 [ms]。超えたら画面に返して、続きを計算する */
const SLICE_MS = 25;

const SECTIONS: { key: 'wingSection' | 'balanceSection' | 'launchSection'; icon: string; params: WingParamKey[] }[] = [
	{ key: 'wingSection', icon: 'ti ti-ruler-2', params: ['span', 'root', 'taper'] },
	{ key: 'balanceSection', icon: 'ti ti-scale', params: ['cg', 'tailAngle', 'tailArea', 'tailArm'] },
	{ key: 'launchSection', icon: 'ti ti-send', params: ['speed', 'angle'] },
];

// 動きを減らす設定では、飛ぶ様子を見せずに軌跡と結果を出す
const reduceMotion = () => !prefer.s.animation || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

//#region 設計

const linkState = ref<'none' | 'shared' | 'bad'>('none');
const design = shallowRef<WingDesign>(DEFAULT_WING);
const mode = ref<WingMode>('far');
const wind = ref(false);
const undoStack = shallowRef<readonly WingDesign[]>([]);
let lastChange = { key: '', at: 0 };
/** 最後に読んだか書いた、端末の自分の設計（別の画面が書き換えたかの見分けに使う） */
let saved: string | null = null;
/** 別の設計に置き換えたが、前の自分の翼をまだ控えていない */
let keepPending = false;
/** 最高の記録から開いた設計。直していなければ、記録からまた開けるので控えない */
let fromRecord: WingDesign | null = null;
/** 控えから戻した設計。それを「元に戻す」と、画面のどこにも残らなくなるので、また控える */
let fromKept: WingDesign | null = null;

const stored = watchStored(key => {
	if (active && (key === DESIGN_KEY || key === KEPT_KEY)) syncSaved();
});

/** リンクの設計か、端末に残した自分の設計を開く */
function load(link: string | undefined) {
	const shared = link == null ? null : decodeWing(link);
	saved = miLocalStorage.getItem(DESIGN_KEY);
	const setup = shared ?? decodeWing(saved);
	linkState.value = shared != null ? 'shared' : link == null ? 'none' : 'bad';
	keepPending = false;
	design.value = setup?.design ?? DEFAULT_WING;
	mode.value = setup?.mode ?? 'far';
	wind.value = setup?.wind ?? false;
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

/** 端末に書く。書けなければ知らせて false（書けるようになるまで 1 回だけ） */
function store(key: typeof DESIGN_KEY | typeof BEST_KEY | typeof KEPT_KEY | typeof UNREADABLE_KEY, value: string): boolean {
	try {
		miLocalStorage.setItem(key, value);
		notStored.delete(key);
		return true;
	} catch {
		if (notStored.size === 0) os.toast(i18n.ts._mech._storage.notSaved);
		notStored.add(key);
		return false;
	}
}

/** 端末に残す。リンクで開いた設計は、直すまで残さない */
function save() {
	if (linkState.value === 'shared') return;
	// 前の自分の翼を控えられないうちは、上書きしない
	if (keepPending && !keepMine()) return;
	const now = miLocalStorage.getItem(DESIGN_KEY);
	// 読めない保存（新しい版の形など）は、移してから上書きする
	if (now != null && decodeWing(now) == null && !store(UNREADABLE_KEY, now)) return;
	const other = keepPending || now === saved ? null : decodeWing(now);
	keepPending = false;
	const text = encodeWing({ design: design.value, mode: mode.value, wind: wind.value });
	if (!store(DESIGN_KEY, text)) return;
	saved = text;
	// 知らせが届く前に別の画面の保存を上書きしたら、「元に戻す」で戻せるようにする
	if (other != null && !sameDesign(other.design, design.value)) pushUndo(other.design);
	stored.notify(DESIGN_KEY);
}

/** 裏に回っているあいだや、別のタブとウィンドウで、別の画面が自分の設計を保存していれば、それに合わせる（「元に戻す」で戻せる） */
function syncSaved() {
	kept.value = readKept();
	if (linkState.value === 'shared') return;
	const now = miLocalStorage.getItem(DESIGN_KEY);
	const setup = now === saved ? null : decodeWing(now);
	if (setup == null) return;
	saved = now;
	keepPending = false;
	stopFlight();
	if (!sameDesign(setup.design, design.value)) {
		// 別の画面で続けて直した分は、元に戻す 1 回にまとめる
		if (lastChange.key !== 'sync') pushUndo();
		lastChange = { key: 'sync', at: 0 };
	}
	design.value = setup.design;
	mode.value = setup.mode;
	wind.value = setup.wind;
	draw();
}

//#region 前の自分の翼の控え（端末に、新しい順）

type Kept = { wing: string; at: number };

function readKept(): Kept[] {
	try {
		const v: unknown = JSON.parse(miLocalStorage.getItem(KEPT_KEY) ?? '[]');
		if (!Array.isArray(v)) return [];
		return v.filter((k): k is Kept => decodeWing(k?.wing) != null && typeof k.at === 'number' && !Number.isNaN(new Date(k.at).getTime())).slice(0, KEPT_LIMIT);
	} catch {
		return [];
	}
}

const kept = shallowRef(readKept());
/** いまの翼と違う控え */
const keptOthers = computed(() => linkState.value === 'shared' ? [] : kept.value.flatMap(k => {
	const setup = decodeWing(k.wing);
	return setup == null || sameDesign(setup.design, design.value) ? [] : [{ ...setup, at: k.at }];
}));

function sameDesign(a: WingDesign, b: WingDesign): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

/** 保存してある自分の翼を控える。端末に書けなければ false */
function keepMine(): boolean {
	const now = miLocalStorage.getItem(DESIGN_KEY);
	const mine = decodeWing(now)?.design;
	if (now == null || mine == null || sameDesign(mine, DEFAULT_WING) || sameDesign(mine, design.value)) return true;
	if (fromRecord != null && sameDesign(mine, fromRecord) && Object.values(loadBests()).some(b => sameDesign(decodeWing(b.wing)!.design, mine))) return true;
	const same = (k: Kept, d: WingDesign) => sameDesign(decodeWing(k.wing)!.design, d);
	let next = [{ wing: now, at: Date.now() }, ...readKept().filter(k => !same(k, mine))];
	// 多すぎれば、これから開く設計と同じ控えを先に外す
	if (next.length > KEPT_LIMIT) next = next.filter(k => !same(k, design.value)).slice(0, KEPT_LIMIT);
	if (!store(KEPT_KEY, JSON.stringify(next))) return false;
	kept.value = next;
	stored.notify(KEPT_KEY);
	return true;
}

function restoreKept(setup: WingSetup) {
	if (busy.value) return;
	stopFlight();
	pushUndo();
	settle();
	mode.value = setup.mode;
	wind.value = setup.wind;
	fromKept = setup.design;
	replaceDesign(setup.design, true);
	draw();
}

/** 控えに戻す。2 つ以上あれば選ぶ */
function chooseKept(ev: MouseEvent) {
	const list = keptOthers.value;
	if (list.length === 1) {
		restoreKept(list[0]);
		return;
	}
	os.popupMenu(list.map(k => ({
		text: dateTimeFormat.format(k.at),
		caption: `${i18n.ts._mech._wing._param.span}: ${formatParam('span', k.design.span)}`,
		icon: 'ti ti-history',
		action: () => restoreKept(k),
	})), ev.currentTarget ?? ev.target);
}

async function askDropKept() {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mech._wing.dropKeptConfirm });
	if (canceled) return;
	miLocalStorage.removeItem(KEPT_KEY);
	kept.value = [];
	stored.notify(KEPT_KEY);
}

//#endregion

/** 続けて動かしている値の区切り */
function settle() {
	lastChange = { key: '', at: 0 };
}

function pushUndo(d = design.value) {
	undoStack.value = [...undoStack.value.slice(1 - UNDO_LIMIT), d];
}

/** other: いまの翼を直したものではない、別の設計 */
function replaceDesign(d: WingDesign, other = false) {
	if (other || linkState.value === 'shared') keepPending = true;
	design.value = d;
	linkState.value = 'none';
	save();
}

/** key: 同じ値を続けて動かしている間は、元に戻す 1 回分にまとめる（空ならまとめない）。other は replaceDesign と同じ */
function change(d: WingDesign, key: string, other = false) {
	if (busy.value) return;
	const next = snapDesign(d);
	if (sameDesign(next, design.value)) return;
	const at = Date.now();
	if (key === '' || key !== lastChange.key || at - lastChange.at > MERGE_MS) pushUndo();
	lastChange = { key, at };
	replaceDesign(next, other);
}

function undo() {
	const prev = undoStack.value.at(-1);
	if (prev == null || busy.value) return;
	undoStack.value = undoStack.value.slice(0, -1);
	settle();
	replaceDesign(prev, fromKept != null && sameDesign(fromKept, design.value));
}

function onFoil(side: 'upper' | 'lower', points: FourPoints, key: string) {
	change({ ...design.value, [side]: points }, key);
}

function nudge(k: WingParamKey, by: 1 | -1) {
	change({ ...design.value, [k]: design.value[k] + by * WING_PARAMS[k].step }, k);
}

function chooseMode(m: WingMode) {
	mode.value = m;
	clearFlight();
	save();
}

function chooseWind(w: boolean) {
	wind.value = w;
	clearFlight();
	save();
}

const shape = computed(() => sectionFromPoints(design.value.upper, design.value.lower));
const section = computed(() => measureSection(shape.value));
const shapeProblem = computed(() => sectionProblem(shape.value, section.value));
const built = computed(() => buildWing(design.value));
const build = computed<WingBuild | null>(() => typeof built.value === 'string' ? null : built.value);
const problem = computed(() => typeof built.value === 'string' ? built.value : null);
const trim = computed(() => build.value == null ? null : trimWing(build.value));
const broken = computed(() => build.value != null && build.value.sparRatio > 1);
const stability = computed(() => {
	const m = build.value?.staticMargin ?? 0;
	return m < 0 ? 'unstable' : m < 0.05 ? 'low' : m <= 0.25 ? 'good' : 'high';
});

const problemText = computed(() => {
	const p = problem.value;
	switch (p) {
		case null: return '';
		case 'thin': return i18n.tsx._mech._wing._problem.thin({ min: THICKNESS_RANGE.min * 100 });
		case 'thick': return i18n.tsx._mech._wing._problem.thick({ max: THICKNESS_RANGE.max * 100 });
		case 'aspect': return i18n.tsx._mech._wing._problem.aspect({ min: WING_FLIGHT.aspect.min, max: WING_FLIGHT.aspect.max });
		default: return i18n.ts._mech._wing._problem[p];
	}
});

const foilLabel = computed(() => i18n.tsx._mech._wing.airfoilFig({ t: (section.value.thickness * 100).toFixed(1), c: (section.value.camber * 100).toFixed(1) }));
const modeNote = computed(() => mode.value === 'aim' ? i18n.tsx._mech._wing._modeNote.aim({ n: WING_FLIGHT.target }) : i18n.ts._mech._wing._modeNote[mode.value]);

function windName(w: boolean): string {
	return w ? i18n.tsx._mech._wing.windHead({ n: WING_FLIGHT.headwind }) : i18n.ts._mech._wing.windNone;
}

function formatParam(k: WingParamKey, v: number): string {
	switch (k) {
		case 'span': case 'root': case 'tailArm': return `${v.toFixed(2)} m`;
		case 'taper': return v.toFixed(2);
		case 'cg': case 'tailArea': return `${v.toFixed(0)}%`;
		case 'tailAngle': return `${v.toFixed(1)}°`;
		case 'speed': return `${v.toFixed(1)} m/s`;
		case 'angle': return `${v.toFixed(0)}°`;
	}
}

/** 点の桁。旗とのずれは 1 cm まで */
function scoreNumber(m: WingMode, v: number): string {
	return v.toFixed(m === 'aim' ? 2 : 1);
}

//#endregion

//#region 最高の記録

type Best = { value: number; wing: string };

function bestKey(m: WingMode, w: boolean): string {
	return `${m}${w ? '-wind' : ''}`;
}

function loadBests(): Record<string, Best> {
	const found: Record<string, Best> = {};
	try {
		const v = JSON.parse(miLocalStorage.getItem(BEST_KEY) ?? '{}');
		for (const m of WING_MODES) {
			for (const w of [false, true]) {
				const b = v?.[bestKey(m, w)];
				if (Number.isFinite(b?.value) && b.value >= 0 && decodeWing(b.wing) != null) found[bestKey(m, w)] = { value: b.value, wing: b.wing };
			}
		}
	} catch {
		// 壊れていたら、記録が無いのと同じに扱う
	}
	return found;
}

const bests = shallowRef(loadBests());
const bestRows = computed(() => WING_MODES.flatMap(m => [false, true].flatMap(w => {
	const key = bestKey(m, w);
	const b = bests.value[key];
	return b == null ? [] : [{ key, mode: m, wind: w, ...b }];
})));

/** 最高なら残す。2 回目からの更新のときだけ true（初めての記録では「最高記録」と出さない） */
function keepBest(m: WingMode, w: boolean, value: number, wing: string): boolean {
	const latest = loadBests(); // 別のタブで更新した分も合わせる
	const key = bestKey(m, w);
	const before = latest[key];
	if (before == null || betterScore(m, value, before.value)) {
		latest[key] = { value, wing };
		store(BEST_KEY, JSON.stringify(latest));
	}
	bests.value = latest;
	return before != null && betterScore(m, value, before.value);
}

function openBest(wing: string) {
	const setup = decodeWing(wing);
	if (setup == null || busy.value) return;
	mode.value = setup.mode;
	wind.value = setup.wind;
	if (!sameDesign(setup.design, design.value)) {
		change(setup.design, '', true);
		fromRecord = setup.design;
	}
	clearFlight();
	save();
}

//#endregion

//#region 飛ばす

type Flight = {
	id: number; design: WingDesign; mode: WingMode; wind: boolean;
	/** 直していないリンクの設計（記録を残さない） */
	shared: boolean;
	result: WingFlight; score: number; outline: Point[]; mac: number; newBest: boolean;
};
const flight = shallowRef<Flight | null>(null);
/** 飛ぶ様子を見せている間 */
const flying = ref(false);
/** 計算している間 */
const computing = ref(false);
const busy = computed(() => flying.value || computing.value);
const playTime = ref(0);
const now = computed<WingSample | null>(() => flight.value == null ? null : wingSampleAt(flight.value.result.samples, playTime.value));

let nextId = 1;
let rafId: number | null = null;
let timerId: number | null = null;
let startedAt: number | null = null;
let run: WingRun | null = null;
let pendingFlight: Omit<Flight, 'result' | 'score' | 'newBest'> | null = null;

const stageEl = useTemplateRef('stageEl');

function launch() {
	const b = build.value;
	if (b == null || broken.value || busy.value) return;
	settle();
	run = startWing(b, wind.value ? WING_FLIGHT.headwind : 0);
	pendingFlight = { id: nextId++, design: design.value, mode: mode.value, wind: wind.value, shared: linkState.value === 'shared', outline: b.nodes, mac: b.mac };
	computing.value = true;
	compute();
	void nextTick(() => stageEl.value?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' }));
}

function compute() {
	timerId = null;
	if (run == null || pendingFlight == null) return;
	const t0 = performance.now();
	while (!advanceWing(run, 400)) {
		if (performance.now() - t0 > SLICE_MS) {
			timerId = window.setTimeout(compute, 0);
			return;
		}
	}
	const result = finishWing(run);
	run = null;
	computing.value = false;
	flight.value = { ...pendingFlight, result, score: wingScore(pendingFlight.mode, result), newBest: false };
	pendingFlight = null;
	playTime.value = 0;
	startedAt = null;
	if (reduceMotion()) {
		finish();
	} else {
		flying.value = true;
		resumePlayback();
	}
}

/** 再生の速さ（実際の時間の何倍で見せるか）。長い飛行も 10 秒ほどで見せる */
function playback(f: Flight): number {
	return Math.max(2, f.result.time / 10);
}

function frame(at: number) {
	rafId = null;
	const f = flight.value;
	if (f == null || !flying.value) return;
	// 止めていたあとは、止めた所の時刻から続ける
	startedAt ??= at - playTime.value / playback(f) * 1000;
	playTime.value = Math.max(0, Math.min(f.result.time, (at - startedAt) / 1000 * playback(f)));
	if (playTime.value >= f.result.time) {
		finish();
		return;
	}
	draw();
	rafId = window.requestAnimationFrame(frame);
}

function skip() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	finish();
}

function finish() {
	const f = flight.value;
	flying.value = false;
	if (f == null) return;
	playTime.value = f.result.time;
	if (!f.shared) {
		const newBest = keepBest(f.mode, f.wind, f.score, encodeWing(f));
		if (newBest) flight.value = { ...f, newBest };
	}
	draw();
}

/** 計算と再生を止める */
function stopFlight() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	if (timerId != null) window.clearTimeout(timerId);
	rafId = null;
	timerId = null;
	run = null;
	pendingFlight = null;
	computing.value = false;
	flying.value = false;
	flight.value = null;
}

/** 飛んだ跡を消して、飛ぶ前の絵に戻す */
function clearFlight() {
	if (busy.value) return;
	flight.value = null;
	draw();
}

function share() {
	const f = flight.value;
	if (f == null) return;
	const n = scoreNumber(f.mode, f.score);
	const text = f.mode === 'aim'
		? i18n.tsx._mech._wing._shareText.aim({ n, target: WING_FLIGHT.target, wind: windName(f.wind) })
		: i18n.tsx._mech._wing._shareText[f.mode]({ n, wind: windName(f.wind) });
	os.post({
		initialText: `${text}\n${url}/mech-glider?wing=${encodeWing(f)}\n#MechGlider`,
		instant: true,
	});
}

//#endregion

//#region 描画

const canvasEl = useTemplateRef('canvasEl');
const canvasLabel = computed(() => flight.value == null || busy.value
	? i18n.ts._mech._wing.stageFig
	: i18n.tsx._mech._wing.flightFig({ d: flight.value.result.distance.toFixed(1), t: flight.value.result.time.toFixed(1) }));

function draw() {
	const canvas = canvasEl.value;
	if (canvas == null) return;
	const fit = fitCanvas(canvas);
	if (fit == null) return;
	const { ctx, w, h, ratio } = fit;
	const f = flight.value;
	const box = sceneBox(w, h, ratio, f?.result ?? null);
	const px = (x: number) => (x - box.x0) * box.scale;
	const py = (y: number) => h - (y - box.y0) * box.scale;
	const groundY = py(0);
	drawScene(ctx, w, h, ratio, box);

	const m = f?.mode ?? mode.value;
	if (m === 'aim') {
		sceneFlag(ctx, px(WING_FLIGHT.target), groundY, ratio, GLIDER_COLOR.best);
		sceneLabel(ctx, `${i18n.ts._mech._wing.targetFlag} ${WING_FLIGHT.target} m`, px(WING_FLIGHT.target), groundY - 44 * ratio, ratio, GLIDER_COLOR.best, GLIDER_COLOR.ink);
	} else if (m === 'far' && f != null && !f.newBest) {
		// 画面の中に入るときだけ、これまでの最高の旗を立てる
		const best = bests.value[bestKey(m, f.wind)]?.value;
		if (best != null && Math.abs(best - f.result.distance) > 0.05 && px(best) < w) {
			sceneFlag(ctx, px(best), groundY, ratio, GLIDER_COLOR.best);
			sceneLabel(ctx, `${i18n.ts._mech._wing.bestFlag} ${best.toFixed(0)} m`, px(best), groundY - 44 * ratio, ratio, GLIDER_COLOR.best, GLIDER_COLOR.ink);
		}
	}

	if (f == null) {
		drawGlider(ctx, px(0), py(GLIDER.hillHeight) - 10 * ratio, design.value.angle * Math.PI / 180, sectionNodes(shape.value), design.value, build.value?.mac ?? design.value.root, ratio);
		return;
	}
	// 軌跡（ここまで飛んだ分）
	const at = wingSampleAt(f.result.samples, playTime.value);
	const trail: Point[] = [];
	for (const s of f.result.samples) {
		if (s.t > playTime.value) break;
		trail.push([px(s.x), py(s.y)]);
	}
	trail.push([px(at.x), py(at.y)]);
	drawTrail(ctx, trail, ratio);
	if (!flying.value) {
		// 飛ばし終えたら、途中の傾きも薄く残す
		ctx.globalAlpha = 0.55;
		for (let i = 1; i <= 5; i++) {
			const s = wingSampleAt(f.result.samples, f.result.time * i / 6);
			drawGlider(ctx, px(s.x), py(s.y), s.pitch, f.outline, f.design, f.mac, ratio * 0.6);
		}
		ctx.globalAlpha = 1;
		sceneFlag(ctx, px(f.result.distance), py(at.y), ratio, GLIDER_COLOR.trail);
		sceneLabel(ctx, `${f.result.distance.toFixed(1)} m`, px(f.result.distance), py(at.y) - (m === 'aim' ? 64 : 44) * ratio, ratio, GLIDER_COLOR.trail, '#ffffff');
	}
	drawGlider(ctx, px(at.x), py(at.y), at.pitch, f.outline, f.design, f.mac, ratio);
}

/** グライダー（機首が +x の向き。頭上げの角度 pitch だけ傾ける。大きさは画面で一定で、尾翼までの長さは設計に合わせる） */
function drawGlider(ctx: CanvasRenderingContext2D, cx: number, cy: number, pitch: number, outline: Point[], d: WingDesign, mac: number, ratio: number) {
	const chord = 32 * ratio;
	const tail = Math.min(3, Math.max(1.1, d.tailArm / mac)) * chord * 0.8;
	ctx.save();
	ctx.translate(cx, cy);
	// 画面の y は下向きなので、頭上げ（反時計回り）は負の回転
	ctx.rotate(-pitch);
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	// 胴体
	ctx.strokeStyle = GLIDER_COLOR.ink;
	ctx.lineWidth = 3.5 * ratio;
	ctx.beginPath();
	ctx.moveTo(0.7 * chord, 0);
	ctx.lineTo(-tail, 0);
	ctx.stroke();
	// 垂直尾翼
	ctx.fillStyle = GLIDER_COLOR.tail;
	ctx.lineWidth = 2 * ratio;
	ctx.beginPath();
	ctx.moveTo(-tail + 0.3 * chord, 0);
	ctx.lineTo(-tail - 0.1 * chord, -0.5 * chord);
	ctx.lineTo(-tail - 0.1 * chord, 0);
	ctx.closePath();
	ctx.fill();
	ctx.stroke();
	// 水平尾翼（角度が見えるように、3 倍に傾けて描く）
	ctx.save();
	ctx.translate(-tail, 0);
	ctx.rotate(-d.tailAngle * 3 * Math.PI / 180);
	ctx.lineWidth = 4 * ratio;
	ctx.beginPath();
	ctx.moveTo(-0.3 * chord, 0);
	ctx.lineTo(0.25 * chord, 0);
	ctx.stroke();
	ctx.restore();
	// 主翼（1/4 翼弦の点を中心に。厚みは見やすいよう 1.5 倍）
	ctx.lineWidth = 2 * ratio;
	ctx.beginPath();
	outline.forEach(([x, y], i) => {
		const X = -(x - 0.25) * chord;
		const Y = -y * chord * 1.5;
		if (i === 0) ctx.moveTo(X, Y);
		else ctx.lineTo(X, Y);
	});
	ctx.closePath();
	ctx.fillStyle = GLIDER_COLOR.wing;
	ctx.fill();
	ctx.stroke();
	// 機首
	ctx.fillStyle = GLIDER_COLOR.nose;
	ctx.beginPath();
	ctx.arc(0.7 * chord, 0, 4 * ratio, 0, Math.PI * 2);
	ctx.fill();
	ctx.stroke();
	ctx.restore();
}

// 設計を直したら、飛んだ跡を消して、飛ぶ前の絵を描き直す
watch(design, () => clearFlight());

//#endregion

/** 残っているだけのページやタブでは、再生も、別のタブの保存に合わせることもしない（戻ったときにする） */
let active = true;

function pausePlayback() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	startedAt = null;
}

function resumePlayback() {
	if (!active || window.document.hidden) return;
	if (flying.value && rafId == null) rafId = window.requestAnimationFrame(frame);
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
			if (!flying.value) draw();
		});
		resizeObserver.observe(canvasEl.value);
	}
});

// タブやページを移ったら（KeepAlive で残る）計算とコマ送りを止め、戻ったら続きから
onDeactivated(() => {
	active = false;
	pausePlayback();
	if (timerId != null) window.clearTimeout(timerId);
	timerId = null;
});

onActivated(() => {
	active = true;
	syncSaved();
	if (computing.value && timerId == null) timerId = window.setTimeout(compute, 0);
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

.linkButtons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.stage {
	position: relative;
	border-radius: 20px;
	overflow: hidden;
	border: solid 4px #25306b;
	box-shadow: 0 6px 0 #25306b;
}

.canvas {
	display: block;
	width: 100%;
	aspect-ratio: 2.2 / 1;
}

.hud {
	position: absolute;
	top: 10px;
	left: 10px;
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.pill {
	padding: 2px 10px;
	border-radius: 999px;
	background: rgba(255, 255, 255, 0.88);
	color: #25306b;
	font-weight: bold;
	font-size: 90%;
	font-variant-numeric: tabular-nums;
	box-shadow: 0 2px 0 rgba(37, 48, 107, 0.35);
}

.result {
	position: absolute;
	top: 46%;
	left: 50%;
	transform: translate(-50%, -50%);
	text-align: center;
	color: #fff;
	pointer-events: none;
}

.resultMain {
	font-size: clamp(32px, 8vw, 64px);
	font-weight: 900;
	font-style: italic;
	line-height: 1;
	-webkit-text-stroke: 6px #25306b;
	paint-order: stroke fill;
	font-variant-numeric: tabular-nums;
}

.unit {
	margin-left: 4px;
	font-size: 50%;
}

.resultSub {
	width: fit-content;
	margin: 6px auto 0;
	padding: 2px 10px;
	border-radius: 999px;
	background: rgba(37, 48, 107, 0.8);
	font-size: 85%;
	font-weight: bold;
}

.newBest {
	display: inline-block;
	margin-bottom: 6px;
	padding: 2px 14px;
	border-radius: 999px;
	background: #ffb627;
	color: #25306b;
	font-weight: 900;
	box-shadow: 0 3px 0 #25306b;
}

.chips,
.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	justify-content: center;
}

.chip {
	padding: 6px 16px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);

	&:disabled {
		opacity: 0.6;
	}
}

.chipOn {
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	font-weight: bold;
}

.center {
	text-align: center;
	font-size: 90%;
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
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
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

.bar {
	display: inline-block;
	vertical-align: middle;
	width: 100px;
	height: 8px;
	margin-left: 8px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);
	overflow: hidden;
}

.barFill {
	display: block;
	height: 100%;
	background: var(--MI_THEME-success);
}

.barOver {
	background: var(--MI_THEME-error);
}

.dim {
	font-weight: normal;
	font-size: 90%;
	opacity: 0.8;
}

.warn {
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 85%;
	opacity: 0.75;
}

.value {
	font-variant-numeric: tabular-nums;
}

.nudge {
	display: grid;
	place-items: center;
	width: 32px;
	height: 32px;
	border-radius: 999px;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.4;
	}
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

.howTo {
	margin: 8px 0;
	padding-left: 1.5em;
}
</style>
