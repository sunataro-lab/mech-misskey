<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 軌道に乗せるゲーム（/mech-orbit。Mech-Misskey で追加）。計算は画面だけで、記録はノートで共有する（ログインしているときだけ） -->
<template>
<div ref="rootEl" class="_gaps" @pointerdown.capture="keyScreen.claim" @focusin.capture="keyScreen.claim">
	<div :class="$style.stage">
		<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="canvasLabel"></canvas>
		<div :class="$style.hud">
			<span :class="$style.pill">{{ i18n.ts._mech._orbitGame.altitude }} {{ fmtKm(alt) }} km</span>
			<span :class="$style.pill">{{ i18n.ts._mech._orbitGame.speed }} {{ Math.round(speedNow) }} m/s</span>
			<span :class="$style.pill">{{ i18n.ts._mech._orbitGame.apo }} {{ sc.apo == null ? '—' : fmtKm(sc.apo) }} km</span>
			<span :class="$style.pill">{{ i18n.ts._mech._orbitGame.peri }} {{ sc.peri == null ? '—' : fmtKm(sc.peri) }} km</span>
			<span :class="$style.pill">{{ i18n.tsx._mech._orbitGame.stageN({ n: (state.stage + 1).toString() }) }} {{ fuelPct }}%</span>
			<span :class="$style.pill">Δv {{ Math.round(sc.dvLeft) }} m/s</span>
			<span :class="$style.pill"><i class="ti ti-clock"></i> {{ fmtTime(state.t) }}</span>
		</div>
		<div v-if="banner != null" :class="[$style.banner, banner.good ? $style.good : $style.bad]">
			<span v-if="banner.stars > 0" :class="$style.stars">{{ '★'.repeat(banner.stars) }}<span :class="$style.starsOff">{{ '★'.repeat(3 - banner.stars) }}</span></span>
			{{ banner.text }}
		</div>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.controls">
			<MkButton
				large rounded :disabled="!active" :aria-label="i18n.ts._mech._orbitGame.left"
				@pointerdown.prevent="hold(-1)" @pointerup="hold(0)" @pointerleave="hold(0)" @pointercancel="hold(0)" @contextmenu.prevent
			><i class="ti ti-rotate-2"></i></MkButton>
			<div :class="$style.tilt">{{ i18n.ts._mech._orbitGame.tilt }} {{ Math.round(state.tilt * 180 / Math.PI) }}°</div>
			<MkButton
				large rounded :disabled="!active" :aria-label="i18n.ts._mech._orbitGame.right"
				@pointerdown.prevent="hold(1)" @pointerup="hold(0)" @pointerleave="hold(0)" @pointercancel="hold(0)" @contextmenu.prevent
			><i class="ti ti-rotate-clockwise-2"></i></MkButton>
		</div>
		<MkRange v-model="throttle" :min="0" :max="100" :step="5" :disabled="!active" :textConverter="(v) => `${v}%`" continuousUpdate>
			<template #label>{{ i18n.ts._mech._orbitGame.throttle }}</template>
		</MkRange>
		<div :class="$style.buttons">
			<MkButton v-if="!started" primary gradate large rounded @click="launch"><i class="ti ti-rocket"></i> {{ i18n.ts._mech._orbitGame.launch }}</MkButton>
			<MkButton v-else large rounded @click="reset"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._orbitGame.restart }}</MkButton>
			<MkButton rounded :disabled="!active || state.stage >= ROCKET.stages.length - 1" @click="doSeparate"><i class="ti ti-arrows-split-2"></i> {{ i18n.ts._mech._orbitGame.separate }}</MkButton>
			<MkButton rounded :disabled="!started" @click="paused = !paused"><i :class="paused ? 'ti ti-player-play' : 'ti ti-player-pause'"></i> {{ paused ? i18n.ts._mech._orbitGame.resume : i18n.ts._mech._orbitGame.pause }}</MkButton>
			<MkButton rounded @click="view = view === 'near' ? 'map' : 'near'"><i :class="view === 'near' ? 'ti ti-world' : 'ti ti-zoom-in'"></i> {{ view === 'near' ? i18n.ts._mech._orbitGame.mapView : i18n.ts._mech._orbitGame.nearView }}</MkButton>
		</div>
		<div :class="$style.buttons">
			<span :class="$style.small">{{ i18n.ts._mech._orbitGame.warp }}</span>
			<MkButton v-for="w in WARPS" :key="w" small rounded :primary="warp === w" @click="warp = w">×{{ w }}</MkButton>
		</div>
		<div v-if="started && (sc.inOrbit || ended)" :class="$style.buttons">
			<MkButton v-if="sc.inOrbit && !finished" primary rounded @click="finish"><i class="ti ti-flag"></i> {{ i18n.ts._mech._orbitGame.finish }}</MkButton>
			<MkButton v-if="finished && $i != null" rounded @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._orbitGame.share }}</MkButton>
		</div>
	</div>

	<div v-if="records.length > 0" class="_panel" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-trophy"></i> {{ i18n.ts._mech._orbitGame.history }}</div>
		<div v-for="(r, i) in records" :key="r.id" :class="$style.record">
			<span :class="$style.recordNo">{{ records.length - i }}</span>
			<span :class="$style.stars">{{ '★'.repeat(r.stars) }}<span :class="$style.starsOff">{{ '★'.repeat(3 - r.stars) }}</span></span>
			<span>{{ fmtKm(r.peri) }} × {{ fmtKm(r.apo) }} km</span>
			<b :class="$style.recordRight">Δv {{ Math.round(r.dvLeft) }} m/s</b>
		</div>
	</div>

	<div class="_panel" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._orbitGame.howToPlay }}</div>
		<ol :class="$style.howTo">
			<li>{{ i18n.ts._mech._orbitGame.howToPlay1 }}</li>
			<li>{{ i18n.ts._mech._orbitGame.howToPlay2 }}</li>
			<li>{{ i18n.tsx._mech._orbitGame.howToPlay3({ target: fmtKm(GAME.target), band: fmtKm(GAME.band), reserve: GAME.reserveDv.toString() }) }}</li>
			<li>{{ i18n.ts._mech._orbitGame.howToPlay4 }}</li>
		</ol>
		<div :class="$style.note">{{ i18n.ts._mech._orbitGame.model }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { GameState } from '@/utility/orbit-game.js';
import MkButton from '@/components/MkButton.vue';
import MkRange from '@/components/MkRange.vue';
import { useKeyScreen } from '@/composables/use-key-screen.js';
import { GAME, PLANET, ROCKET, advance, altitude, elements, initialState, orbitPath, score, separate, thrustDir } from '@/utility/orbit-game.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const WARPS = [1, 4, 16] as const;
/** 軌跡に残す点の数の上限 */
const TRAIL_MAX = 1500;

const COLOR = {
	space: '#0b0f2e',
	sky: '#5fb7ff',
	planet: '#3fae74',
	planetEdge: '#1f6b47',
	atm: 'rgba(127, 214, 255, 0.18)',
	trail: '#ff4f8b',
	orbit: '#ffffff',
	target: '#ffd93d',
	body: '#f3f3f8',
	ink: '#141a46',
	flame: '#ffb627',
	fin: '#ff4f8b',
} as const;

const state = shallowRef<GameState>(initialState());
const throttle = ref(100);
const turn = ref(0);
const warp = ref<typeof WARPS[number]>(1);
const view = ref<'near' | 'map'>('near');
const started = ref(false);
const paused = ref(false);
const finished = ref(false);
let trail: [number, number][] = [];
let lastTrailT = -Infinity;

const sc = computed(() => score(state.value));
const alt = computed(() => Math.max(0, altitude(state.value)));
const speedNow = computed(() => Math.hypot(state.value.vx, state.value.vy));
const ended = computed(() => ['crashed', 'escaped', 'timeout'].includes(state.value.status));
const active = computed(() => started.value && !ended.value && !finished.value && !paused.value);
const fuelPct = computed(() => {
	const st = ROCKET.stages[state.value.stage];
	return Math.round(state.value.prop[state.value.stage] / st.prop * 100);
});

type GameRecord = { id: number; stars: number; peri: number; apo: number; dvLeft: number; time: number };
const records = ref<GameRecord[]>([]);
let nextId = 1;

const banner = computed<{ text: string; good: boolean; stars: number } | null>(() => {
	const s = state.value;
	if (s.status === 'crashed') return { text: i18n.ts._mech._orbitGame.crashed, good: false, stars: 0 };
	if (s.status === 'escaped') return { text: i18n.ts._mech._orbitGame.escaped, good: false, stars: 0 };
	// 軌道に乗ったまま時間の上限になったら、失敗ではなくそのまま記録する（loop の中で finish）ので、軌道の札を先に見る
	if (sc.value.inOrbit) return { text: finished.value ? i18n.ts._mech._orbitGame.recorded : i18n.ts._mech._orbitGame.inOrbit, good: true, stars: sc.value.stars };
	if (s.status === 'timeout') return { text: i18n.ts._mech._orbitGame.timeout, good: false, stars: 0 };
	return null;
});

const canvasLabel = computed(() => `${i18n.ts._mech._orbitGame.title}: ${i18n.ts._mech._orbitGame.altitude} ${fmtKm(alt.value)} km, ${i18n.ts._mech._orbitGame.speed} ${Math.round(speedNow.value)} m/s`);

function fmtKm(m: number): string {
	return (m / 1000).toFixed(m < 10e3 ? 2 : 1);
}

function fmtTime(t: number): string {
	const m = Math.floor(t / 60);
	const s = Math.floor(t % 60);
	return `${m}:${s.toString().padStart(2, '0')}`;
}

//#region 動かす

let rafId: number | null = null;
let lastNow: number | null = null;

function loop(now: number) {
	rafId = null;
	// 一時停止の間は毎コマ描き直さない（大きさ・見る所が変わったときは、それぞれの見張りが描く。再開は watch(paused)）
	if (!started.value || ended.value || finished.value || paused.value) {
		draw();
		return;
	}
	if (!window.document.hidden) {
		// 戻ってきた直後などの長い間は飛ばす（1 コマ 0.05 s まで）
		const realDt = lastNow == null ? 0 : Math.min(0.05, (now - lastNow) / 1000);
		if (realDt > 0) {
			state.value = advance(state.value, { throttle: throttle.value / 100, turn: turn.value }, realDt * warp.value);
			pushTrail();
			if (state.value.status === 'timeout') finish();
		}
	}
	lastNow = now;
	draw();
	rafId = window.requestAnimationFrame(loop);
}

function pushTrail() {
	const s = state.value;
	if (s.t - lastTrailT < 1) return;
	lastTrailT = s.t;
	trail.push([s.x, s.y]);
	if (trail.length > TRAIL_MAX) trail = trail.slice(-TRAIL_MAX);
}

function start() {
	if (rafId == null) {
		lastNow = null;
		rafId = window.requestAnimationFrame(loop);
	}
}

// 押して始めるものなので、動きを減らす設定でも動かす（止める・速さを変えるボタンを置く）
function launch() {
	reset();
	started.value = true;
	start();
}

function reset() {
	state.value = initialState();
	trail = [];
	lastTrailT = -Infinity;
	throttle.value = 100;
	turn.value = 0;
	finished.value = false;
	paused.value = false;
	started.value = false;
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	draw();
}

function hold(dir: number) {
	turn.value = active.value ? dir : 0;
}

function doSeparate() {
	if (!active.value) return;
	state.value = separate(state.value);
}

function finish() {
	if (!sc.value.inOrbit || finished.value) return;
	finished.value = true;
	const r = sc.value;
	records.value.unshift({ id: nextId++, stars: r.stars, peri: r.peri ?? 0, apo: r.apo ?? 0, dvLeft: r.dvLeft, time: state.value.t });
	if (records.value.length > 20) records.value.pop();
	draw();
}

function share() {
	const r = records.value[0];
	if (r == null) return;
	const text = i18n.tsx._mech._orbitGame.shareText({
		stars: '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars),
		peri: fmtKm(r.peri),
		apo: fmtKm(r.apo),
		dv: Math.round(r.dvLeft).toString(),
		time: fmtTime(r.time),
	});
	os.post({ initialText: `${text}\n#MechOrbit`, instant: true });
}

// window の capture の段で受け、ゲームが使ったキーは伝わりを止める（本家のホットキーは document で受けるので、
// 止めないと d でダーク モードが切り替わる）
function onKey(ev: KeyboardEvent, down: boolean) {
	if (!active.value) return;
	// 本家のホットキーと同じく大文字と小文字を区別しない（CapsLock のときも本家の d に渡さない）
	const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
	const isLeft = k === 'ArrowLeft' || k === 'a';
	const isRight = k === 'ArrowRight' || k === 'd';
	// 離したときは、フォーカスがどこにあっても傾きを戻す（伝わりは止めない）
	if (!down) {
		if (isLeft && turn.value === -1) turn.value = 0;
		if (isRight && turn.value === 1) turn.value = 0;
	}
	const t = ev.target as HTMLElement | null;
	if (t != null && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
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
	} else if (k === ' ') {
		// ボタンにフォーカスがあるときは、そのボタンの操作に任せる。押し続けても 1 段ずつ
		if (t != null && t.tagName === 'BUTTON') return;
		if (down && !ev.repeat) doSeparate();
	} else {
		return;
	}
	ev.preventDefault();
	ev.stopPropagation();
}

const onKeyDown = (ev: KeyboardEvent) => onKey(ev, true);
const onKeyUp = (ev: KeyboardEvent) => onKey(ev, false);

watch(active, v => {
	if (!v) turn.value = 0;
});

watch(paused, v => {
	if (!v && started.value) start();
});

//#endregion

//#region 描く

const rootEl = useTemplateRef('rootEl');
const canvasEl = useTemplateRef('canvasEl');

function draw() {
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
	const altNow = Math.max(0, altitude(s));
	const el = elements(s);

	// 見る所（世界の座標 [m]）と縮尺 [px/m]
	let cx: number;
	let cy: number;
	let scale: number;
	if (view.value === 'map') {
		const reach = el.bound ? Math.min(el.ra, PLANET.R * 4) : PLANET.R * 2;
		cx = 0;
		cy = 0;
		scale = Math.min(w, h) / 2 / Math.max(PLANET.R * 1.25, reach * 1.08);
	} else {
		cx = s.x;
		cy = s.y;
		const span = Math.min(400e3, Math.max(3000, altNow * 1.6 + 2000));
		scale = w / span;
	}
	const px = (x: number) => w / 2 + (x - cx) * scale;
	const py = (y: number) => h / 2 - (y - cy) * scale;

	// 空（高さとともに宇宙の色へ）
	const k = Math.min(1, altNow / PLANET.atmTop);
	ctx.fillStyle = mix(COLOR.sky, COLOR.space, view.value === 'map' ? 1 : Math.sqrt(k));
	ctx.fillRect(0, 0, w, h);

	// 大気と星
	ctx.fillStyle = COLOR.atm;
	ctx.beginPath();
	ctx.arc(px(0), py(0), (PLANET.R + PLANET.atmTop) * scale, 0, Math.PI * 2);
	ctx.fill();

	// ねらいの円（点線）
	ctx.setLineDash([4 * ratio, 8 * ratio]);
	ctx.strokeStyle = COLOR.target;
	ctx.globalAlpha = 0.7;
	ctx.lineWidth = 2 * ratio;
	ctx.beginPath();
	ctx.arc(px(0), py(0), (PLANET.R + GAME.target) * scale, 0, Math.PI * 2);
	ctx.stroke();
	ctx.globalAlpha = 1;
	ctx.setLineDash([]);

	// 今の軌道（先の見込み）
	if (el.bound && s.status !== 'pad') {
		ctx.strokeStyle = COLOR.orbit;
		ctx.globalAlpha = 0.8;
		ctx.lineWidth = 1.5 * ratio;
		ctx.beginPath();
		orbitPath(el, 240).forEach(([x, y], i) => i === 0 ? ctx.moveTo(px(x), py(y)) : ctx.lineTo(px(x), py(y)));
		ctx.stroke();
		ctx.globalAlpha = 1;
	}

	ctx.fillStyle = COLOR.planet;
	ctx.strokeStyle = COLOR.planetEdge;
	ctx.lineWidth = 3 * ratio;
	ctx.beginPath();
	ctx.arc(px(0), py(0), PLANET.R * scale, 0, Math.PI * 2);
	ctx.fill();
	ctx.stroke();

	// 軌跡
	if (trail.length > 0) {
		ctx.strokeStyle = COLOR.trail;
		ctx.lineWidth = 2.5 * ratio;
		ctx.lineJoin = 'round';
		ctx.beginPath();
		trail.forEach(([x, y], i) => i === 0 ? ctx.moveTo(px(x), py(y)) : ctx.lineTo(px(x), py(y)));
		ctx.lineTo(px(s.x), py(s.y));
		ctx.stroke();
	}

	// ロケット（大きさは画面で一定）
	const [dx, dy] = thrustDir(s);
	drawRocket(ctx, px(s.x), py(s.y), Math.atan2(dx, dy), ratio, s, view.value === 'map' ? 0.5 : 1);
}

function drawRocket(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, ratio: number, s: GameState, size: number) {
	const k = 1.4 * ratio * size;
	ctx.save();
	ctx.translate(x, y);
	// 画面の上が 0、時計回りが正（推力の向き）
	ctx.rotate(angle);
	const burning = started.value && !ended.value && !finished.value && throttle.value > 0 && s.prop[s.stage] > 0;
	if (burning) {
		ctx.fillStyle = COLOR.flame;
		ctx.beginPath();
		ctx.moveTo(-4 * k, 12 * k);
		ctx.quadraticCurveTo(0, (22 + throttle.value / 8) * k, 4 * k, 12 * k);
		ctx.closePath();
		ctx.fill();
	}
	ctx.lineWidth = 2 * ratio;
	ctx.strokeStyle = COLOR.ink;
	ctx.lineJoin = 'round';
	// 段が 2 つ残っているときは長く
	const len = s.stage === 0 ? 14 : 4;
	ctx.fillStyle = COLOR.fin;
	ctx.beginPath();
	ctx.moveTo(-5 * k, (len - 4) * k);
	ctx.lineTo(-9 * k, (len + 2) * k);
	ctx.lineTo(-5 * k, (len + 1) * k);
	ctx.moveTo(5 * k, (len - 4) * k);
	ctx.lineTo(9 * k, (len + 2) * k);
	ctx.lineTo(5 * k, (len + 1) * k);
	ctx.fill();
	ctx.stroke();
	ctx.fillStyle = COLOR.body;
	ctx.beginPath();
	ctx.moveTo(0, -14 * k);
	ctx.quadraticCurveTo(6 * k, -8 * k, 5 * k, 0);
	ctx.lineTo(5 * k, (len + 1) * k);
	ctx.lineTo(-5 * k, (len + 1) * k);
	ctx.lineTo(-5 * k, 0);
	ctx.quadraticCurveTo(-6 * k, -8 * k, 0, -14 * k);
	ctx.closePath();
	ctx.fill();
	ctx.stroke();
	ctx.restore();
}

function mix(a: string, b: string, t: number): string {
	const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16));
	const pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
	return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(', ')})`;
}

//#endregion

watch(view, () => draw());

const onBlur = () => { turn.value = 0; };

// キーの受け手は、ページが見えている間だけ付ける（ページは KeepAlive で残るので、外れたときだけでなく隠れたときにも外す）
let keysAttached = false;

const keyScreen = useKeyScreen();

function attachKeys() {
	if (keysAttached) return;
	keyScreen.open();
	window.addEventListener('keydown', onKeyDown, { capture: true });
	window.addEventListener('keyup', onKeyUp, { capture: true });
	window.addEventListener('blur', onBlur);
	keysAttached = true;
}

function detachKeys() {
	if (!keysAttached) return;
	keyScreen.close();
	window.removeEventListener('keydown', onKeyDown, { capture: true });
	window.removeEventListener('keyup', onKeyUp, { capture: true });
	window.removeEventListener('blur', onBlur);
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

// ほかのページに移ったら、飛行中なら一時停止にし、コマ送りも止める（戻ったら再開のボタンで続ける）
onDeactivated(() => {
	detachKeys();
	turn.value = 0;
	if (started.value && !ended.value && !finished.value) paused.value = true;
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
});

onActivated(() => {
	attachKeys();
	if (started.value && !ended.value && !finished.value) start();
	else draw();
});

onUnmounted(() => {
	detachKeys();
	resizeObserver?.disconnect();
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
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
	// 狭い画面でも、上の札と下の帯のあいだに星とロケットが見える高さを残す
	min-height: 260px;
}

.hud {
	position: absolute;
	top: 8px;
	left: 8px;
	right: 8px;
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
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

.banner {
	position: absolute;
	left: 50%;
	bottom: 12px;
	transform: translateX(-50%);
	padding: 4px 16px;
	border-radius: 999px;
	font-weight: 900;
	white-space: nowrap;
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

.controls {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 16px;
	user-select: none;
	// 押しっぱなしのボタンで、指が少し動いてもスクロールにせず（pointercancel で止まらない）、長押しの吹き出しも出さない
	touch-action: none;
	-webkit-touch-callout: none;
}

.tilt {
	min-width: 8em;
	text-align: center;
	font-weight: bold;
	font-variant-numeric: tabular-nums;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	justify-content: center;
	align-items: center;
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
