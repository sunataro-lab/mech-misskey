<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 着陸のゲーム（/mech-lander。Mech-Misskey で追加）。計算は画面だけで、記録はノートで共有する（ログインしているときだけ） -->
<template>
<div ref="rootEl" class="_gaps" @pointerdown.capture="keyScreen.claim" @focusin.capture="keyScreen.claim">
	<div :class="$style.stage">
		<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="canvasLabel"></canvas>
		<div :class="$style.hud">
			<span :class="$style.pill">{{ i18n.ts._mech._landerGame.altitude }} {{ fmtAlt(agl) }} m</span>
			<span :class="[$style.pill, okVy ? $style.ok : $style.ng]" :title="okVy ? i18n.ts._mech._landerGame.inLimit : i18n.ts._mech._landerGame.outLimit">
				{{ i18n.ts._mech._landerGame.vSpeed }} {{ state.vy < 0 ? '↓' : '↑' }}{{ Math.abs(state.vy).toFixed(1) }} m/s {{ okVy ? '✓' : '×' }}
			</span>
			<span :class="[$style.pill, okVx ? $style.ok : $style.ng]" :title="okVx ? i18n.ts._mech._landerGame.inLimit : i18n.ts._mech._landerGame.outLimit">
				{{ i18n.ts._mech._landerGame.hSpeed }} {{ state.vx < 0 ? '←' : '→' }}{{ Math.abs(state.vx).toFixed(1) }} m/s {{ okVx ? '✓' : '×' }}
			</span>
			<span :class="[$style.pill, okTilt ? $style.ok : $style.ng]" :title="okTilt ? i18n.ts._mech._landerGame.inLimit : i18n.ts._mech._landerGame.outLimit">
				{{ i18n.ts._mech._landerGame.tilt }} {{ tiltDeg }}° {{ okTilt ? '✓' : '×' }}
			</span>
			<span :class="[$style.pill, fuelPct <= 10 ? $style.ng : null]">{{ i18n.ts._mech._landerGame.fuel }} {{ fuelPct }}% · {{ Math.round(state.fuel) }} kg</span>
			<span :class="$style.pill">{{ i18n.ts._mech._landerGame.twr }} {{ twr.toFixed(2) }}</span>
			<span :class="$style.pill">Δv {{ Math.round(dvLeft) }} m/s</span>
			<span :class="$style.pill"><i class="ti ti-clock"></i> {{ fmtTime(state.t) }}</span>
		</div>
		<div v-if="banner != null" :class="[$style.banner, banner.good ? $style.good : $style.bad]" role="status">
			<span v-if="banner.stars > 0" :class="$style.stars">{{ '★'.repeat(banner.stars) }}<span :class="$style.starsOff">{{ '★'.repeat(3 - banner.stars) }}</span></span>
			{{ banner.text }}
		</div>
	</div>

	<!-- 始める前: 天体と地形を選ぶ -->
	<div v-if="!started" class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-planet"></i> {{ i18n.ts._mech._landerGame.chooseBody }}</div>
		<div :class="$style.bodies">
			<button
				v-for="b in BODY_KEYS" :key="b"
				class="_button" type="button" :class="[$style.body, body === b ? $style.bodyOn : null]" :aria-pressed="body === b"
				@keydown.enter.stop @click="chooseBody(b)"
			>
				<b>{{ i18n.ts._mech._landerGame[b] }}</b>
				<span :class="$style.small">{{ i18n.tsx._mech._landerGame.gravity({ g: LANDER_BODIES[b].g.toFixed(2) }) }}</span>
				<span :class="$style.small">{{ i18n.tsx._mech._landerGame.bodyTwr({ twr: thrustToWeight(b, { fuel: LANDER.fuel }).toFixed(2) }) }}</span>
			</button>
		</div>
		<div :class="$style.buttons">
			<span :class="$style.small">{{ i18n.tsx._mech._landerGame.terrainSeed({ seed: terrain.seed.toString() }) }}<template v-if="shared"> · {{ i18n.ts._mech._landerGame.sharedTerrain }}</template></span>
			<MkButton small rounded @click="rerollTerrain"><i class="ti ti-dice"></i> {{ i18n.ts._mech._landerGame.newTerrain }}</MkButton>
		</div>
		<div :class="$style.buttons">
			<MkButton primary gradate large rounded @click="begin"><i class="ti ti-rocket"></i> {{ i18n.ts._mech._landerGame.start }}</MkButton>
		</div>
	</div>

	<!-- 飛んでいる間と終わったあと -->
	<div v-else class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.controls">
			<button
				class="_button" type="button" :class="[$style.hold, turn === -1 ? $style.holdOn : null]" :disabled="!active"
				:aria-label="i18n.ts._mech._landerGame.left" :aria-pressed="turn === -1"
				@keydown.enter.stop @pointerdown.prevent="holdTurn(-1)" @pointerup="holdTurn(0)" @pointerleave="holdTurn(0)" @pointercancel="holdTurn(0)" @contextmenu.prevent
			><i class="ti ti-rotate-2"></i></button>
			<button
				class="_button" type="button" :class="$style.hold" :disabled="!active" :aria-label="i18n.ts._mech._landerGame.throttleDown"
				@keydown.enter.stop @click="bumpThrottle(-10); releaseFocus($event)"
			><i class="ti ti-minus"></i></button>
			<button
				class="_button" type="button" :class="[$style.hold, $style.boost, boost ? $style.holdOn : null]" :disabled="!active"
				:aria-label="i18n.ts._mech._landerGame.boost" :aria-pressed="boost"
				@keydown.enter.stop @pointerdown.prevent="holdBoost(true)" @pointerup="holdBoost(false)" @pointerleave="holdBoost(false)" @pointercancel="holdBoost(false)" @contextmenu.prevent
			><i class="ti ti-flame"></i></button>
			<button
				class="_button" type="button" :class="$style.hold" :disabled="!active" :aria-label="i18n.ts._mech._landerGame.throttleUp"
				@keydown.enter.stop @click="bumpThrottle(10); releaseFocus($event)"
			><i class="ti ti-plus"></i></button>
			<button
				class="_button" type="button" :class="[$style.hold, turn === 1 ? $style.holdOn : null]" :disabled="!active"
				:aria-label="i18n.ts._mech._landerGame.right" :aria-pressed="turn === 1"
				@keydown.enter.stop @pointerdown.prevent="holdTurn(1)" @pointerup="holdTurn(0)" @pointerleave="holdTurn(0)" @pointercancel="holdTurn(0)" @contextmenu.prevent
			><i class="ti ti-rotate-clockwise-2"></i></button>
		</div>
		<MkRange v-model="throttle" :min="0" :max="100" :step="5" :disabled="!active" :textConverter="(v) => `${v}%`" continuousUpdate>
			<template #label>{{ i18n.ts._mech._landerGame.throttle }}<template v-if="boost"> · {{ i18n.ts._mech._landerGame.boostOn }}</template></template>
		</MkRange>
		<div :class="$style.buttons">
			<MkButton rounded :disabled="ended" @click="togglePause($event)"><i :class="paused ? 'ti ti-player-play' : 'ti ti-player-pause'"></i> {{ paused ? i18n.ts._mech._landerGame.resume : i18n.ts._mech._landerGame.pause }}</MkButton>
			<span :class="$style.small">{{ i18n.ts._mech._landerGame.warp }}</span>
			<button
				v-for="w in WARPS" :key="w"
				class="_button" type="button" :class="[$style.warp, warp === w ? $style.warpOn : null]" :aria-pressed="warp === w"
				@keydown.enter.stop @click="warp = w; releaseFocus($event)"
			>×{{ w }}</button>
		</div>
		<div v-if="ended" :class="$style.buttons">
			<MkButton primary rounded @click="retry(false)"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._landerGame.retry }}</MkButton>
			<MkButton rounded @click="retry(true)"><i class="ti ti-repeat"></i> {{ i18n.ts._mech._landerGame.retrySame }}</MkButton>
			<MkButton rounded @click="backToSelect"><i class="ti ti-planet"></i> {{ i18n.ts._mech._landerGame.changeBody }}</MkButton>
			<MkButton v-if="state.status === 'landed' && $i != null" rounded @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._landerGame.share }}</MkButton>
		</div>
		<div :class="[$style.small, $style.center]">{{ i18n.ts._mech._landerGame[body] }} · {{ i18n.tsx._mech._landerGame.terrainSeed({ seed: terrain.seed.toString() }) }}</div>
	</div>

	<div v-if="records.length > 0" class="_panel" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-trophy"></i> {{ i18n.ts._mech._landerGame.history }}</div>
		<div v-for="(r, i) in records" :key="r.id" :class="$style.record">
			<span :class="$style.recordNo">{{ records.length - i }}</span>
			<span :class="$style.stars">{{ '★'.repeat(r.stars) }}<span :class="$style.starsOff">{{ '★'.repeat(3 - r.stars) }}</span></span>
			<span>{{ i18n.ts._mech._landerGame[r.body] }} · {{ r.seed }}</span>
			<b :class="$style.recordRight">{{ i18n.tsx._mech._landerGame.fuelLeft({ fuel: r.fuelPct.toString() }) }}</b>
		</div>
	</div>

	<div class="_panel" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._landerGame.howToPlay }}</div>
		<ol :class="$style.howTo">
			<li>{{ i18n.ts._mech._landerGame.howToPlay1 }}</li>
			<li>{{ i18n.ts._mech._landerGame.howToPlay2 }}</li>
			<li>{{ i18n.tsx._mech._landerGame.howToPlay3({ vy: LANDING.vy.toString(), vx: LANDING.vx.toString(), tilt: Math.round(LANDING.tilt * 180 / Math.PI).toString() }) }}</li>
			<li>{{ i18n.tsx._mech._landerGame.howToPlay4({ two: Math.round(LANDER_GAME.stars[0] * 100).toString(), three: Math.round(LANDER_GAME.stars[1] * 100).toString() }) }}</li>
		</ol>
		<div :class="$style.note">{{ i18n.tsx._mech._landerGame.model({ moon: LANDER_BODIES.moon.g.toFixed(3), mars: LANDER_BODIES.mars.g.toFixed(3), isp: LANDER.isp.toString() }) }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { url } from '@@/js/config.js';
import type { LanderBody, LanderState, Terrain } from '@/utility/lander-game.js';
import MkButton from '@/components/MkButton.vue';
import MkRange from '@/components/MkRange.vue';
import { useKeyScreen } from '@/composables/use-key-screen.js';
import {
	LANDER, LANDER_BODIES, LANDER_GAME, LANDING,
	advance, groundHeight, heightAboveGround, initialState, makeTerrain, normalizeSeed, remainingDv, score, thrustToWeight,
} from '@/utility/lander-game.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** 共有された地形（URL の ?seed= と ?body=）。読めなければ使わない */
	seed?: string;
	body?: string;
}>();

const WARPS = [1, 2, 4] as const;
const BODY_KEYS: LanderBody[] = ['moon', 'mars'];
/** 新しく作る seed の範囲（共有しやすいよう 6 桁まで） */
const SEED_RANGE = 1000000;
/** 見る範囲の幅 [m] の下限と上限 */
const SPAN_MIN = 150;
const SPAN_MAX = 5200;

const PALETTE = {
	moon: { sky: '#0b0f2e', skyLow: '#1c2150', ground: '#9aa0ad', groundEdge: '#5b6070', far: '#6f7486' },
	mars: { sky: '#1d0f1a', skyLow: '#4a2232', ground: '#c46a3c', groundEdge: '#7a3a1e', far: '#94502f' },
} as const;

const COLOR = {
	ink: '#141a46',
	body: '#f3f3f8',
	window: '#3fd0ff',
	leg: '#c9ccd8',
	nozzle: '#7a7f95',
	flame: '#ffb627',
	flameCore: '#fff1b8',
	pad: '#ffd93d',
	edge: 'rgba(255, 255, 255, 0.35)',
	star: '#ffffff',
} as const;

// 動きを減らす設定: 押して始めるゲームなので動かすが（軌道のゲームと同じ）、炎のちらつきは止める
const reduceMotion = !prefer.s.animation || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function parseSeed(v: string | undefined): number | null {
	if (v == null || !/^\d{1,10}$/.test(v)) return null;
	return normalizeSeed(Number(v));
}

function parseBody(v: string | undefined): LanderBody | null {
	return v === 'moon' || v === 'mars' ? v : null;
}

function randomSeed(): number {
	return Math.floor(Math.random() * SEED_RANGE);
}

const body = ref<LanderBody>(parseBody(props.body) ?? 'moon');
const sharedSeed = parseSeed(props.seed);
const shared = ref(sharedSeed != null);
const terrain = shallowRef<Terrain>(makeTerrain(sharedSeed ?? randomSeed(), body.value));
const state = shallowRef<LanderState>(initialState(terrain.value));
const throttle = ref(0);
const boost = ref(false);
const turn = ref(0);
const warp = ref<typeof WARPS[number]>(1);
const started = ref(false);
const paused = ref(false);

const ended = computed(() => state.value.status !== 'flying');
const active = computed(() => started.value && !ended.value && !paused.value);
const agl = computed(() => Math.max(0, heightAboveGround(terrain.value, state.value)));
const tiltDeg = computed(() => Math.round(state.value.angle * 180 / Math.PI));
const okVy = computed(() => -state.value.vy <= LANDING.vy);
const okVx = computed(() => Math.abs(state.value.vx) <= LANDING.vx);
const okTilt = computed(() => Math.abs(state.value.angle) <= LANDING.tilt);
const fuelPct = computed(() => Math.round(Math.max(0, state.value.fuel) / LANDER.fuel * 100));
const twr = computed(() => thrustToWeight(terrain.value.body, state.value));
const dvLeft = computed(() => remainingDv(state.value));
const throttleNow = computed(() => boost.value ? 1 : throttle.value / 100);

type LanderRecord = { id: number; body: LanderBody; seed: number; stars: number; fuelPct: number; vy: number; time: number };
const records = ref<LanderRecord[]>([]);
let nextId = 1;

const banner = computed<{ text: string; good: boolean; stars: number } | null>(() => {
	const s = state.value;
	const g = i18n.ts._mech._landerGame;
	const gx = i18n.tsx._mech._landerGame;
	if (s.status === 'landed') {
		const r = score(s);
		return { text: `${g.landed} · ${gx.fuelLeft({ fuel: Math.round(r.fuelLeft * 100).toString() })}`, good: true, stars: r.stars };
	}
	if (s.status === 'crashed') {
		const imp = s.impact;
		let text: string = g.crashTerrain;
		if (s.reason === 'tooFast') text = gx.crashTooFast({ v: (-(imp?.vy ?? s.vy)).toFixed(1), max: LANDING.vy.toString() });
		else if (s.reason === 'sideways') text = gx.crashSideways({ v: Math.abs(imp?.vx ?? s.vx).toFixed(1), max: LANDING.vx.toString() });
		else if (s.reason === 'tilt') text = gx.crashTilt({ v: Math.round(Math.abs(imp?.angle ?? s.angle) * 180 / Math.PI).toString(), max: Math.round(LANDING.tilt * 180 / Math.PI).toString() });
		else if (s.reason === 'offPad') text = g.crashOffPad;
		return { text, good: false, stars: 0 };
	}
	if (s.status === 'lost') {
		const text = s.reason === 'side' ? g.lostSide : s.reason === 'top' ? g.lostTop : g.lostInvalid;
		return { text, good: false, stars: 0 };
	}
	return null;
});

const canvasLabel = computed(() => {
	const g = i18n.ts._mech._landerGame;
	const s = state.value;
	return `${g.title}: ${g[terrain.value.body]}, ${g.altitude} ${fmtAlt(agl.value)} m, ${g.vSpeed} ${s.vy.toFixed(1)} m/s, ${g.hSpeed} ${s.vx.toFixed(1)} m/s, ${g.tilt} ${tiltDeg.value}°`;
});

function fmtAlt(m: number): string {
	return m < 100 ? m.toFixed(1) : Math.round(m).toString();
}

function fmtTime(t: number): string {
	const m = Math.floor(t / 60);
	const s = Math.floor(t % 60);
	return `${m}:${s.toString().padStart(2, '0')}`;
}

//#region 始める・やり直す

function setTerrain(seed: number) {
	terrain.value = makeTerrain(seed, body.value);
	state.value = initialState(terrain.value);
	span = null;
}

function chooseBody(b: LanderBody) {
	if (started.value) return;
	body.value = b;
	setTerrain(terrain.value.seed);
	draw();
}

function rerollTerrain() {
	if (started.value) return;
	shared.value = false;
	setTerrain(randomSeed());
	draw();
}

function resetControls() {
	throttle.value = 0;
	boost.value = false;
	turn.value = 0;
	paused.value = false;
}

function stopLoop() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
}

function begin() {
	stopLoop();
	state.value = initialState(terrain.value);
	span = null;
	resetControls();
	started.value = true;
	startLoop();
}

/** same: 同じ地形で。そうでなければ新しい地形（同じ天体） */
function retry(same: boolean) {
	if (!same) {
		shared.value = false;
		setTerrain(randomSeed());
	}
	begin();
}

function backToSelect() {
	stopLoop();
	started.value = false;
	shared.value = false;
	resetControls();
	setTerrain(randomSeed());
	draw();
}

/** URL の共有された地形が変わったとき（同じページのまま別のノートのリンクを開いたなど）。飛んでいる間は変えない */
watch(() => [props.seed, props.body], () => {
	// active は一時停止の間は偽なので、started と ended で見る
	if (started.value && !ended.value) return;
	const seed = parseSeed(props.seed);
	const b = parseBody(props.body);
	if (seed == null && b == null) return;
	stopLoop();
	started.value = false;
	resetControls();
	if (b != null) body.value = b;
	shared.value = seed != null;
	setTerrain(seed ?? randomSeed());
	draw();
});

//#endregion

//#region 動かす

let rafId: number | null = null;
let lastNow: number | null = null;

function loop(now: number) {
	rafId = null;
	if (!started.value || ended.value) {
		draw();
		return;
	}
	const realDt = lastNow == null ? 0 : Math.min(0.05, (now - lastNow) / 1000);
	if (!paused.value && !window.document.hidden && realDt > 0) {
		const before = state.value.status;
		state.value = advance(state.value, { throttle: throttleNow.value, turn: turn.value }, terrain.value, realDt * warp.value);
		if (before === 'flying' && state.value.status === 'landed') record();
	}
	lastNow = now;
	draw(realDt);
	rafId = window.requestAnimationFrame(loop);
}

function startLoop() {
	if (rafId == null) {
		lastNow = null;
		rafId = window.requestAnimationFrame(loop);
	}
}

function record() {
	const s = state.value;
	const r = score(s);
	records.value.unshift({
		id: nextId++,
		body: terrain.value.body,
		seed: terrain.value.seed,
		stars: r.stars,
		fuelPct: Math.round(r.fuelLeft * 100),
		vy: -(s.impact?.vy ?? 0),
		time: s.t,
	});
	if (records.value.length > 20) records.value.pop();
}

function holdTurn(dir: number) {
	turn.value = active.value ? dir : 0;
}

function holdBoost(on: boolean) {
	boost.value = active.value && on;
}

function bumpThrottle(d: number) {
	if (!active.value) return;
	throttle.value = Math.min(100, Math.max(0, Math.round((throttle.value + d) / 5) * 5));
}

function share() {
	const r = records.value[0];
	if (r == null) return;
	const text = i18n.tsx._mech._landerGame.shareText({
		body: i18n.ts._mech._landerGame[r.body],
		stars: '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars),
		fuel: r.fuelPct.toString(),
		vy: r.vy.toFixed(1),
		time: fmtTime(r.time),
		link: `${url}/mech-lander?body=${r.body}&seed=${r.seed}`,
	});
	os.post({ initialText: `${text}\n#MechLander`, instant: true });
}

// window の capture の段で受け、ゲームが使ったキーは伝わりを止める（本家のホットキーは document で受けるので、
// 止めないと d でダーク モードが切り替わる。軌道のゲームと同じ）
function onKey(ev: KeyboardEvent, down: boolean) {
	const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
	const isLeft = k === 'ArrowLeft' || k === 'a';
	const isRight = k === 'ArrowRight' || k === 'd';
	const isBoost = k === ' ';
	// 離したときは、フォーカスがどこにあっても回すのと全開を戻す（伝わりは止めない）
	if (!down) {
		if (isLeft && turn.value === -1) turn.value = 0;
		if (isRight && turn.value === 1) turn.value = 0;
		if (isBoost) boost.value = false;
	}
	if (!active.value) return;
	const t = ev.target as HTMLElement | null;
	// 文字を打つ欄では受けない。範囲の入力（type=range）は ← → ↑ ↓ が船とスロットルに行くよう、ゲームに渡す
	// （いまのスライダー MkRange はフォーカスを持たないが、input の range にフォーカスが残ったときのため）
	if (t != null && ((t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range') || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
	// フォーカスがゲームの外（メニュー・ダイアログ・ほかのリンクなど）にあるときは受けない
	const doc = window.document;
	if (t != null && t !== doc.body && t !== doc.documentElement) {
		if (!(rootEl.value?.contains(t) ?? false)) return;
		keyScreen.claim();
	}
	if (!keyScreen.isMine()) return;
	// 修飾キーつきは押したときだけ見送る
	if (down && (ev.ctrlKey || ev.metaKey || ev.altKey)) return;
	if (isLeft) {
		if (down) turn.value = -1;
	} else if (isRight) {
		if (down) turn.value = 1;
	} else if (k === 'ArrowUp' || k === 'w') {
		if (down) bumpThrottle(10);
	} else if (k === 'ArrowDown' || k === 's') {
		if (down) bumpThrottle(-10);
	} else if (isBoost) {
		// ボタンにフォーカスがあるときは、そのボタンの操作に任せる（軌道のゲームと同じ）。マウスやタッチで押した
		// 一時停止・早送り・スロットルの ± のボタンは releaseFocus でフォーカスを外すので、スペースは全開に使える
		if (t != null && t.tagName === 'BUTTON') return;
		if (down) boost.value = true;
	} else {
		return;
	}
	ev.preventDefault();
	ev.stopPropagation();
}

/** マウスやタッチで押したボタンからフォーカスを外す（キーボードで押したときは detail が 0 なので残す） */
function releaseFocus(ev: MouseEvent) {
	if (ev.detail > 0 && ev.currentTarget instanceof HTMLElement) ev.currentTarget.blur();
}

function togglePause(ev: MouseEvent) {
	paused.value = !paused.value;
	releaseFocus(ev);
}

// 一時停止の間はコマ送り（requestAnimationFrame）を止め、止めた絵を 1 回描く。続けるときに動かし直す。
// 止めている間の描き直しは、大きさが変わったとき（ResizeObserver）だけ要る。色はテーマに依らない
watch(paused, v => {
	if (v) {
		stopLoop();
		draw();
	} else if (started.value && !ended.value) {
		startLoop();
	}
});

const onKeyDown = (ev: KeyboardEvent) => onKey(ev, true);
const onKeyUp = (ev: KeyboardEvent) => onKey(ev, false);

watch(active, v => {
	if (!v) {
		turn.value = 0;
		boost.value = false;
	}
});

//#endregion

//#region 描く

const rootEl = useTemplateRef('rootEl');
const canvasEl = useTemplateRef('canvasEl');

/** 見る範囲の幅 [m]（なめらかに寄せる。null は次に描くときにすぐ合わせる） */
let span: number | null = null;

/** 背景の星（画面の割合 x, y と半径、濃さ）。決まった並び */
const STARS: [number, number, number, number][] = (() => {
	let a = 20261223;
	const rnd = () => {
		a = (Math.imul(a, 1103515245) + 12345) >>> 0;
		return a / 4294967296;
	};
	return Array.from({ length: 48 }, () => [rnd(), rnd() * 0.7, 0.6 + rnd() * 1.2, 0.3 + rnd() * 0.6] as [number, number, number, number]);
})();

function draw(realDt = 0) {
	const canvas = canvasEl.value;
	if (canvas == null) return;
	const ratio = window.devicePixelRatio || 1;
	const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
	const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w;
		canvas.height = h;
	}
	const ctx = canvas.getContext('2d');
	if (ctx == null) return;
	const s = state.value;
	const tr = terrain.value;
	const pal = PALETTE[tr.body];
	const height = Math.max(0, heightAboveGround(tr, s));

	// 縮尺: 高いうちは広く、地面に近づくと寄る。船は上から 35% の所に置き、真下の地面が下の端の内に入るようにする
	const target = Math.min(SPAN_MAX, Math.max(SPAN_MIN, height * 3.2 * Math.max(1, w / h / 1.6) + 100));
	span = span == null ? target : span + (target - span) * Math.min(1, realDt * 3);
	const scale = w / span;
	const cx = s.x;
	const cy = s.y - (h * 0.15) / scale;
	const px = (x: number) => w / 2 + (x - cx) * scale;
	const py = (y: number) => h / 2 - (y - cy) * scale;

	// 空と星
	const grad = ctx.createLinearGradient(0, 0, 0, h);
	grad.addColorStop(0, pal.sky);
	grad.addColorStop(1, pal.skyLow);
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, w, h);
	ctx.fillStyle = COLOR.star;
	for (const [sx, sy, r, o] of STARS) {
		ctx.globalAlpha = o;
		ctx.beginPath();
		ctx.arc(sx * w, sy * h, r * ratio, 0, Math.PI * 2);
		ctx.fill();
	}
	ctx.globalAlpha = 1;

	// 地形（見えている区間だけ。範囲の外は高さが一定）
	const x0 = cx - w / 2 / scale;
	const x1 = cx + w / 2 / scale;
	const i0 = Math.max(0, Math.floor(x0 / tr.dx) - 1);
	const i1 = Math.min(tr.heights.length - 1, Math.ceil(x1 / tr.dx) + 1);
	ctx.beginPath();
	ctx.moveTo(px(x0), h + 2);
	ctx.lineTo(px(x0), py(groundHeight(tr, x0)));
	for (let i = i0; i <= i1; i++) {
		const x = i * tr.dx;
		if (x > x0 && x < x1) ctx.lineTo(px(x), py(tr.heights[i]));
	}
	ctx.lineTo(px(x1), py(groundHeight(tr, x1)));
	ctx.lineTo(px(x1), h + 2);
	ctx.closePath();
	ctx.fillStyle = pal.ground;
	ctx.fill();
	ctx.strokeStyle = pal.groundEdge;
	ctx.lineWidth = 3 * ratio;
	ctx.lineJoin = 'round';
	ctx.stroke();

	// 左右の範囲の端（点線）
	ctx.setLineDash([6 * ratio, 6 * ratio]);
	ctx.strokeStyle = COLOR.edge;
	ctx.lineWidth = 2 * ratio;
	for (const ex of [0, tr.width]) {
		if (ex < x0 || ex > x1) continue;
		ctx.beginPath();
		ctx.moveTo(px(ex), 0);
		ctx.lineTo(px(ex), h);
		ctx.stroke();
	}
	ctx.setLineDash([]);

	// 着地点（黄色の帯と、両端の低い標識）
	for (const p of tr.pads) {
		ctx.strokeStyle = COLOR.pad;
		ctx.lineWidth = 5 * ratio;
		ctx.lineCap = 'butt';
		ctx.beginPath();
		ctx.moveTo(px(p.x0), py(p.y));
		ctx.lineTo(px(p.x1), py(p.y));
		ctx.stroke();
		ctx.lineWidth = 2 * ratio;
		for (const ex of [p.x0, p.x1]) {
			ctx.beginPath();
			ctx.moveTo(px(ex), py(p.y));
			ctx.lineTo(px(ex), py(p.y) - 10 * ratio);
			ctx.stroke();
			ctx.fillStyle = COLOR.pad;
			ctx.fillRect(px(ex) - 3 * ratio, py(p.y) - 14 * ratio, 6 * ratio, 5 * ratio);
		}
	}

	// 見えていない着地点への矢印（いちばん近いもの）
	const nearest = tr.pads.reduce<{ c: number; d: number } | null>((best, p) => {
		const c = (p.x0 + p.x1) / 2;
		const d = c - s.x;
		return best == null || Math.abs(d) < Math.abs(best.d) ? { c, d } : best;
	}, null);
	if (nearest != null && (px(nearest.c) < 0 || px(nearest.c) > w)) {
		const right = nearest.d > 0;
		const ax = right ? w - 14 * ratio : 14 * ratio;
		const ay = h * 0.5;
		ctx.fillStyle = COLOR.pad;
		ctx.beginPath();
		ctx.moveTo(ax + (right ? 8 : -8) * ratio, ay);
		ctx.lineTo(ax - (right ? 6 : -6) * ratio, ay - 8 * ratio);
		ctx.lineTo(ax - (right ? 6 : -6) * ratio, ay + 8 * ratio);
		ctx.closePath();
		ctx.fill();
		ctx.font = `bold ${12 * ratio}px sans-serif`;
		ctx.textAlign = right ? 'right' : 'left';
		ctx.textBaseline = 'top';
		ctx.fillText(i18n.tsx._mech._landerGame.padDistance({ d: Math.round(Math.abs(nearest.d)).toString() }), ax + (right ? 6 : -6) * ratio, ay + 12 * ratio);
	}

	// 船（小さく見えすぎないよう、描く大きさに下限を置く）
	const k = Math.max(scale, 28 * ratio / LANDER.width);
	const burning = started.value && s.status === 'flying' && s.fuel > 0 && throttleNow.value > 0;
	drawLander(ctx, px(s.x), py(s.y), s.angle, k, ratio, burning ? throttleNow.value : 0);
}

/** 船を描く。原点は脚の下端の真ん中、k は 1 m あたりの画素、angle は時計回りが正 */
function drawLander(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, k: number, ratio: number, thr: number) {
	ctx.save();
	ctx.translate(x, y);
	ctx.rotate(angle);
	ctx.scale(k, k);
	const lw = 1.6 * ratio / k;
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';

	// 炎（ちらつきは動きを減らす設定で止める）
	if (thr > 0) {
		const flicker = reduceMotion ? 1 : 0.85 + Math.random() * 0.3;
		const len = (2 + 7 * thr) * flicker;
		ctx.fillStyle = COLOR.flame;
		ctx.beginPath();
		ctx.moveTo(-1.1, -1.2);
		ctx.quadraticCurveTo(-0.6, -1.2 + len * 0.6, 0, -1.2 + len);
		ctx.quadraticCurveTo(0.6, -1.2 + len * 0.6, 1.1, -1.2);
		ctx.closePath();
		ctx.fill();
		ctx.fillStyle = COLOR.flameCore;
		ctx.beginPath();
		ctx.moveTo(-0.5, -1.2);
		ctx.lineTo(0, -1.2 + len * 0.55);
		ctx.lineTo(0.5, -1.2);
		ctx.closePath();
		ctx.fill();
	}

	// 脚（A の形）と足
	ctx.strokeStyle = COLOR.ink;
	ctx.lineWidth = lw * 2.4;
	ctx.beginPath();
	ctx.moveTo(-2.2, -2.4);
	ctx.lineTo(-4, 0);
	ctx.moveTo(2.2, -2.4);
	ctx.lineTo(4, 0);
	ctx.moveTo(-1.4, -2.2);
	ctx.lineTo(-3.4, -0.9);
	ctx.moveTo(1.4, -2.2);
	ctx.lineTo(3.4, -0.9);
	ctx.moveTo(-4.6, 0);
	ctx.lineTo(-3.3, 0);
	ctx.moveTo(3.3, 0);
	ctx.lineTo(4.6, 0);
	ctx.stroke();
	ctx.strokeStyle = COLOR.leg;
	ctx.lineWidth = lw * 1.1;
	ctx.stroke();

	// ノズル
	ctx.strokeStyle = COLOR.ink;
	ctx.lineWidth = lw;
	ctx.fillStyle = COLOR.nozzle;
	ctx.beginPath();
	ctx.moveTo(-0.8, -2.3);
	ctx.lineTo(0.8, -2.3);
	ctx.lineTo(1.2, -1.2);
	ctx.lineTo(-1.2, -1.2);
	ctx.closePath();
	ctx.fill();
	ctx.stroke();

	// 胴（六角形）と窓、上のアンテナ
	ctx.fillStyle = COLOR.body;
	ctx.beginPath();
	ctx.moveTo(-2.6, -2.2);
	ctx.lineTo(2.6, -2.2);
	ctx.lineTo(3.0, -3.7);
	ctx.lineTo(2.1, -5.3);
	ctx.lineTo(-2.1, -5.3);
	ctx.lineTo(-3.0, -3.7);
	ctx.closePath();
	ctx.fill();
	ctx.stroke();
	ctx.fillStyle = COLOR.window;
	ctx.beginPath();
	ctx.arc(0, -3.8, 0.85, 0, Math.PI * 2);
	ctx.fill();
	ctx.stroke();
	ctx.beginPath();
	ctx.moveTo(1.2, -5.3);
	ctx.lineTo(1.7, -6.3);
	ctx.stroke();
	ctx.fillStyle = COLOR.flame;
	ctx.beginPath();
	ctx.arc(1.7, -6.3, 0.35, 0, Math.PI * 2);
	ctx.fill();
	ctx.restore();
}

//#endregion

const onBlur = () => {
	turn.value = 0;
	boost.value = false;
};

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
	window.addEventListener('keyup', onKeyUp, { capture: true });
	window.addEventListener('blur', onBlur);
	window.document.addEventListener('visibilitychange', onVisibility);
	keysAttached = true;
}

function detachKeys() {
	if (!keysAttached) return;
	keyScreen.close();
	window.removeEventListener('keydown', onKeyDown, { capture: true });
	window.removeEventListener('keyup', onKeyUp, { capture: true });
	window.removeEventListener('blur', onBlur);
	window.document.removeEventListener('visibilitychange', onVisibility);
	keysAttached = false;
}

let resizeObserver: ResizeObserver | null = null;
onMounted(() => {
	draw();
	attachKeys();
	if (canvasEl.value != null) {
		resizeObserver = new ResizeObserver(() => draw());
		resizeObserver.observe(canvasEl.value);
	}
});

// ほかのページに移ったら、飛行中なら一時停止にし、コマ送りも止める（戻ったら「続ける」で続ける）
onDeactivated(() => {
	detachKeys();
	turn.value = 0;
	boost.value = false;
	if (started.value && !ended.value) paused.value = true;
	stopLoop();
});

onActivated(() => {
	attachKeys();
	if (started.value && !ended.value && !paused.value) startLoop();
	else draw();
});

onUnmounted(() => {
	detachKeys();
	resizeObserver?.disconnect();
	stopLoop();
});
</script>

<style module lang="scss">
.stage {
	position: relative;
	border-radius: 20px;
	overflow: hidden;
	border: solid 4px #141a46;
	box-shadow: 0 6px 0 #141a46;
}

.canvas {
	display: block;
	width: 100%;
	aspect-ratio: 1.6 / 1;
	// 狭い画面でも、上の札と下の帯のあいだに船と地面が見える高さを残す
	min-height: 280px;
}

.hud {
	position: absolute;
	top: 8px;
	left: 8px;
	right: 8px;
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	pointer-events: none;
}

.pill {
	padding: 1px 8px;
	border-radius: 999px;
	background: rgba(255, 255, 255, 0.88);
	color: #141a46;
	font-weight: bold;
	font-size: 80%;
	font-variant-numeric: tabular-nums;
}

/* 着地の上限の内は緑、外は赤（✓ と × も添える） */
.ok {
	color: #17703d;
}

.ng {
	color: #c22a35;
}

.banner {
	position: absolute;
	left: 50%;
	bottom: 12px;
	transform: translateX(-50%);
	max-width: calc(100% - 24px);
	padding: 4px 16px;
	border-radius: 999px;
	font-weight: 900;
	text-align: center;
	color: #fff;
	box-shadow: 0 3px 0 #141a46;
}

/* 白い文字が読めるよう、テーマの色を暗くして使う */
.good {
	background: color-mix(in srgb, var(--MI_THEME-success), black 35%);
}

.bad {
	background: color-mix(in srgb, var(--MI_THEME-error), black 25%);
}

.stars {
	color: #ffb627;
	margin-right: 4px;
	letter-spacing: 1px;
}

.starsOff {
	opacity: 0.3;
}

.panel {
	padding: 16px;
	border-radius: 16px;
}

.bodies {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 8px;
}

.body {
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

.bodyOn {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
}

.controls {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 10px;
	user-select: none;
	// 押しっぱなしのボタンで、指が少し動いてもスクロールにせず（pointercancel で止まらない）、長押しの吹き出しも出さない
	touch-action: none;
	-webkit-touch-callout: none;
}

.hold {
	display: grid;
	place-items: center;
	width: 52px;
	height: 52px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);
	font-size: 1.3em;

	&:hover:not(:disabled) {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}

	&:disabled {
		opacity: 0.5;
	}
}

.boost {
	width: 64px;
	height: 64px;
}

.holdOn {
	background: var(--MI_THEME-accent) !important;
	color: var(--MI_THEME-fgOnAccent);
}

.warp {
	padding: 4px 12px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);
	font-weight: bold;
	font-size: 85%;

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.warpOn {
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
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
	margin-bottom: 8px;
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
}

.howTo {
	margin: 0;
	padding-left: 1.5em;
}

.note {
	margin-top: 8px;
	font-size: 85%;
	opacity: 0.7;
}
</style>
