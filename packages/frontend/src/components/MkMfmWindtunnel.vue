<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[windtunnel 2412 aoa=4]: 翼型のまわりの流れを渦パネル法で解き、迎角のつまみで Cp と Cl がその場で変わる（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="$style.root" @click.stop>
	<span v-if="!near" :class="$style.pending"></span>
	<span v-else-if="flow == null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._windtunnel.unsolvable }}
		<code :class="$style.source">$[windtunnel {{ source }}]</code>
	</span>
	<template v-else>
	<span :class="$style.title">{{ i18n.tsx._mech._windtunnel.title({ code }) }}</span>
	<span :class="$style.tunnel" role="button" tabindex="0" :aria-pressed="playing" :aria-label="i18n.ts._mech._windtunnel.play" @click="toggle" @keydown.enter.prevent.stop="onKey" @keydown.space.prevent.stop="onKey">
		<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="`NACA ${code} α=${angle}°`"></canvas>
		<span v-if="!playing && still == null" :class="$style.overlay">
			<i class="ti ti-player-play"></i> {{ i18n.ts._mech._windtunnel.play }}
		</span>
	</span>
	<label :class="$style.knob">
		<span :class="$style.knobName">{{ i18n.ts._mech._windtunnel.angle }}</span>
		<input
			v-model.number="angle"
			:class="$style.range"
			type="range"
			:min="WINDTUNNEL_MIN_AOA"
			:max="WINDTUNNEL_MAX_AOA"
			step="0.1"
			@pointerdown="prepareGrid"
			@focus="prepareGrid"
		/>
		<span :class="$style.knobValue">{{ angle.toFixed(1) }}°</span>
	</label>
	<span :class="$style.values">
		<span>{{ i18n.ts._mech._windtunnel.clPanel }} = <b>{{ surface.cl.toFixed(3) }}</b></span>
		<span>{{ i18n.ts._mech._windtunnel.cm }} = {{ surface.cm.toFixed(3) }}</span>
	</span>
	<span v-if="aero.stalled" :class="$style.warn">
		<i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._windtunnel.stalled({ cl: aero.cl.toFixed(2) }) }}
	</span>
	<MkMfmPlot
		v-bind="cpPlot"
		:xLabel="'x/c'"
		:yLabel="'−Cp'"
		:ariaLabel="`Cp: NACA ${code} α=${angle}°`"
	/>
	<span :class="$style.note">{{ i18n.ts._mech._windtunnel.legend }}</span>
	<span :class="$style.note">{{ i18n.ts._mech._windtunnel.inviscid }}</span>
	</template>
</span>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import { WINDTUNNEL_MAX_AOA, WINDTUNNEL_MIN_AOA } from '@@/js/mfm-extra.js';
import type { Point } from '@/utility/naca4.js';
import type { Particle } from '@/utility/windtunnel.js';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import type { AirfoilSolution } from '@/utility/panel.js';
import { simpleAero, surfaceAt } from '@/utility/panel.js';
import { VIEW, spawnParticle, stepParticles, streamline, toWind, windtunnelFor } from '@/utility/windtunnel.js';
import { useSeenOnce } from '@/utility/mech-seen.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { useMechStill } from '@/utility/mech-still.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** NACA 4 桁の番号（読める番号だけが渡ってくる） */
	code: string;
	/** 初めの迎角 [°] */
	aoa: number;
	/** 関数の中身の原文（解けないときに出す） */
	source: string;
}>();

const DEG = Math.PI / 180;
const PARTICLES = 140;
// 流すのは見えている間の合わせて 60 秒まで（押し直せばまた流れる）
const PLAY_MAX_MS = 60_000;
// 粒子の格子は 1 回に 8 ms ずつ作る（主スレッドを長く止めない）
const PREPARE_SLICE_MS = 8;
const STREAMLINES = 13;

const rootEl = useTemplateRef('rootEl');
const canvasEl = useTemplateRef('canvasEl');

// 見えてから解く（mech.5 の D）。翼を解くのは番号が変わったときだけ（迎角によらない。数ミリ秒）。
// 同じ番号の風洞はノートやタイムラインのどこにあっても解いた結果を分け合う。解けない番号は null
const near = useSeenOnce(rootEl);
const still = useMechStill();
const flow = computed(() => near.value ? windtunnelFor(props.code) : null);
// 中身（つまみ・Cp の図・キャンバス）を出すのは flow があるときだけ。出していないあいだは下の値を読まないが、型のために空の解を置く
const EMPTY: AirfoilSolution = { params: { m: 0, p: 0, t: 0 }, nodes: [], mid: [], theta: [], len: [], gammaCos: [], gammaSin: [], vtCos: [], vtSin: [], alphaZeroLift: 0 };
const sol = computed(() => flow.value?.sol ?? EMPTY);

const angle = ref(0);
watch(() => props.aoa, (v) => { angle.value = v; }, { immediate: true });
const alpha = computed(() => angle.value * DEG);
const surface = computed(() => surfaceAt(sol.value, alpha.value));
const aero = computed(() => simpleAero(sol.value, alpha.value));

// −Cp を上に取る（翼の上面の吸い込みが上に出る、空力の慣例）
const cpPlot = computed(() => {
	const upper = surface.value.upper.map(([x, cp]) => [x, -cp] as [number, number]);
	const lower = surface.value.lower.map(([x, cp]) => [x, -cp] as [number, number]);
	const ys = [...upper, ...lower].map(([, y]) => y);
	// 前縁の近くの吸い込みの山が大きくなりすぎるときは、見やすさのため −6 で切る（clipPath で隠れる）
	const yRange = niceRange(Math.max(Math.min(...ys), -1.2), Math.min(Math.max(...ys), 6));
	return {
		xRange: [0, 1] as [number, number],
		yRange,
		xTicks: niceTicks(0, 1, 4),
		yTicks: niceTicks(yRange[0], yRange[1], 4),
		series: [{ points: upper }, { points: lower, muted: true }],
		hlines: [0],
	};
});

//#region 描画

// 自動では動かさず、押したときだけ流す（動きを減らす設定でも、押したら流す。リンク機構と同じ扱い）。止まっているときは流線を描く
const playing = ref(false);
const visible = ref(false);

let particles: Particle[] = [];
let lines: Point[][] = [];
let rafId: number | null = null;
let last: number | null = null;
let playedMs = 0;
let prepareTimer: number | null = null;
const rand = Math.random;

let colors = { fg: '#888', accent: '#86b300', divider: '#8884' };

function readColors() {
	if (rootEl.value == null) return;
	const style = window.getComputedStyle(rootEl.value);
	const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
	colors = { fg: get('--MI_THEME-fg', colors.fg), accent: get('--MI_THEME-accent', colors.accent), divider: get('--MI_THEME-divider', colors.divider) };
}

function updateStreamlines() {
	lines = [];
	const f = flow.value;
	if (f == null) return;
	for (let i = 0; i < STREAMLINES; i++) {
		const y = VIEW.y0 + (VIEW.y1 - VIEW.y0) * (i + 0.5) / STREAMLINES;
		lines.push(streamline(f, alpha.value, y));
	}
}

function resizeCanvas(): CanvasRenderingContext2D | null {
	const canvas = canvasEl.value;
	if (canvas == null) return null;
	const ratio = still?.pixelRatio ?? (window.devicePixelRatio || 1);
	const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
	const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w;
		canvas.height = h;
	}
	return canvas.getContext('2d');
}

function draw() {
	if (flow.value == null) return;
	const ctx = resizeCanvas();
	const canvas = canvasEl.value;
	if (ctx == null || canvas == null) return;
	const w = canvas.width;
	const h = canvas.height;
	const sx = w / (VIEW.x1 - VIEW.x0);
	const sy = h / (VIEW.y1 - VIEW.y0);
	const px = (x: number) => (x - VIEW.x0) * sx;
	const py = (y: number) => (VIEW.y1 - y) * sy;
	const unit = Math.min(sx, sy) / 200;
	ctx.clearRect(0, 0, w, h);

	// 流線（薄く）
	ctx.strokeStyle = colors.fg;
	ctx.globalAlpha = 0.25;
	ctx.lineWidth = Math.max(1, unit);
	for (const line of lines) {
		if (line.length < 2) continue;
		ctx.beginPath();
		ctx.moveTo(px(line[0][0]), py(line[0][1]));
		for (const [x, y] of line) ctx.lineTo(px(x), py(y));
		ctx.stroke();
	}

	// 粒子（速いほど濃く。一様流より速い所 = 圧力が低い所）
	if (playing.value) {
		ctx.strokeStyle = colors.accent;
		ctx.lineWidth = Math.max(1.5, 1.6 * unit);
		ctx.lineCap = 'round';
		for (const pt of particles) {
			if (pt.trail.length === 0) continue;
			ctx.globalAlpha = Math.min(1, Math.max(0.25, (pt.speed - 0.4) / 1.2));
			ctx.beginPath();
			ctx.moveTo(px(pt.trail[0][0]), py(pt.trail[0][1]));
			for (const [x, y] of pt.trail) ctx.lineTo(px(x), py(y));
			ctx.lineTo(px(pt.p[0]), py(pt.p[1]));
			ctx.stroke();
		}
	}

	// 翼（迎角だけ頭上げに傾ける）
	const outline = sol.value.nodes.map(p => toWind(alpha.value, p));
	ctx.beginPath();
	ctx.moveTo(px(outline[0][0]), py(outline[0][1]));
	for (const [x, y] of outline) ctx.lineTo(px(x), py(y));
	ctx.closePath();
	ctx.globalAlpha = 0.35;
	ctx.fillStyle = colors.accent;
	ctx.fill();
	ctx.globalAlpha = 1;
	ctx.strokeStyle = colors.accent;
	ctx.lineWidth = Math.max(1, 1.2 * unit);
	ctx.stroke();

	// 流れの向きの矢印（左上）
	ctx.globalAlpha = 0.6;
	ctx.strokeStyle = colors.fg;
	ctx.beginPath();
	const ax = px(VIEW.x0 + 0.05);
	const ay = py(VIEW.y1 - 0.06);
	const al = 0.18 * sx;
	ctx.moveTo(ax, ay);
	ctx.lineTo(ax + al, ay);
	ctx.lineTo(ax + al - 0.04 * sx, ay - 0.03 * sx);
	ctx.moveTo(ax + al, ay);
	ctx.lineTo(ax + al - 0.04 * sx, ay + 0.03 * sx);
	ctx.stroke();
	ctx.globalAlpha = 1;
}

function step(now: number) {
	rafId = null;
	if (!playing.value || !visible.value) {
		last = null;
		return;
	}
	if (last != null) {
		// タブが裏にいた間の分は飛ばす。一様流で翼弦を 1 秒に 0.7 ほど進む速さ
		const dt = Math.min((now - last) / 1000, 0.05) * 0.7;
		if (flow.value != null) stepParticles(flow.value, alpha.value, particles, dt, rand);
		playedMs += Math.min(now - last, 50);
		if (playedMs > PLAY_MAX_MS) {
			// 流しっぱなしにしない。止めて流線を描く
			playing.value = false;
			last = null;
			draw();
			return;
		}
	}
	last = now;
	draw();
	rafId = window.requestAnimationFrame(step);
}

function schedule() {
	if (rafId == null && playing.value && visible.value) {
		last = null;
		rafId = window.requestAnimationFrame(step);
	}
}

// つまみに触ったら格子を作る（ドラッグのあいだ、流線をその場の計算で引き直すと重いので）
function prepareGrid() {
	const f = flow.value;
	if (f == null || f.ready || prepareTimer != null) return;
	// 少しずつ作る。できるまでは粒子の速さをその場で計算する（同じ番号の風洞どうしで分け合う）
	const run = () => {
		prepareTimer = null;
		if (flow.value !== f) return;
		if (!f.prepareSome(PREPARE_SLICE_MS)) prepareTimer = window.setTimeout(run, 0);
	};
	run();
}

// ノートのホットキー（Enter で CW や長いノートを開閉する）に届かないよう、伝わりを止める（テンプレートの .stop）。押しっぱなしでは切り替えない
function onKey(ev: KeyboardEvent) {
	if (ev.repeat) return;
	toggle();
}

function toggle() {
	if (flow.value == null) return;
	playing.value = !playing.value;
	if (playing.value) {
		playedMs = 0;
		prepareGrid();
	}
	if (playing.value && particles.length === 0) {
		particles = Array.from({ length: PARTICLES }, () => spawnParticle(rand, true));
	}
	draw();
	schedule();
}

// つまみを動かしたとき・翼型が変わったとき（ノートの編集など）は、流線を引き直す（止まっているときは描き直しもする）
let pending = false;
/** 見えない間につまみを動かした印。見えるようになったら引き直す */
let stale = false;
watch([alpha, flow], () => {
	if (flow.value == null || pending) return;
	if (!visible.value) {
		stale = true;
		return;
	}
	pending = true;
	window.requestAnimationFrame(() => {
		pending = false;
		if (flow.value == null) return;
		updateStreamlines();
		if (!playing.value) draw();
	});
});

// 画面の外にあるときは止める。初めて見えて、翼が解けたときに流線を引く（番号が変わったら引き直す）。
// 粒子のための流れの格子は重いので、「流す」を押したときに作る（同じ番号の風洞どうしで分け合う）
let observer: IntersectionObserver | null = null;
let resizeObserver: ResizeObserver | null = null;
let prepared: unknown = null;

function prepareIfNeeded() {
	const f = flow.value;
	if (!visible.value || f == null || prepared === f) return;
	prepared = f;
	stale = false;
	// キャンバスは flow ができたときに出るので、描くのは出たあと
	window.requestAnimationFrame(() => {
		if (flow.value !== f) return;
		updateStreamlines();
		draw();
	});
}

watch(flow, () => {
	particles = [];
	if (flow.value == null) playing.value = false;
	// 前の翼型の格子づくりが残っていると、新しい翼型の格子が作られないので打ち切る
	if (prepareTimer != null) window.clearTimeout(prepareTimer);
	prepareTimer = null;
	if (playing.value) {
		// 流している最中に翼型が変わったら、格子を作り直し、粒子も出し直す
		prepareGrid();
		particles = Array.from({ length: PARTICLES }, () => spawnParticle(rand, true));
	}
	prepareIfNeeded();
});

onMounted(() => {
	if (rootEl.value == null) return;
	readColors();
	observer = new IntersectionObserver((entries) => {
		visible.value = entries.some(entry => entry.isIntersecting);
		prepareIfNeeded();
		if (visible.value && stale && prepared != null && prepared === flow.value) {
			stale = false;
			updateStreamlines();
			if (!playing.value) draw();
		}
		schedule();
	});
	observer.observe(rootEl.value);
});

// キャンバスは解けたあとに出るので、出てきたときに大きさを見る
watch(canvasEl, (canvas, old) => {
	if (still != null) {
		// 静止画では、出てきたその場で流線を 1 回だけ描く
		if (canvas != null) {
			updateStreamlines();
			draw();
		}
		return;
	}
	if (old != null) resizeObserver?.unobserve(old);
	if (canvas == null) {
		// キャンバスが消えたら（読めない番号になったときなど）、全体で見る形に戻す
		if (observer != null && rootEl.value != null) {
			if (old != null) observer.unobserve(old);
			observer.observe(rootEl.value);
		}
		return;
	}
	// 見えるかは、キャンバスが出たあとはキャンバスで見る（下の Cp の図だけが見えているときは粒子を止める）
	if (observer != null && rootEl.value != null) {
		observer.unobserve(rootEl.value);
		if (old != null) observer.unobserve(old);
		observer.observe(canvas);
	}
	resizeObserver ??= new ResizeObserver(() => {
		if (prepared != null && !playing.value) draw();
	});
	resizeObserver.observe(canvas);
});

onUnmounted(() => {
	observer?.disconnect();
	resizeObserver?.disconnect();
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	if (prepareTimer != null) window.clearTimeout(prepareTimer);
	prepareTimer = null;
});

//#endregion
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-direction: column;
	gap: 2px;
	vertical-align: middle;
	width: 24em;
	max-width: calc(100% - 26px);
	margin: 4px 2px;
	padding: 6px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
}

.title {
	font-size: 85%;
	font-weight: bold;
}

.tunnel {
	position: relative;
	display: block;
	cursor: pointer;
	border-radius: 6px;
	background: color(from var(--MI_THEME-fg) srgb r g b / 0.04);
	overflow: hidden;
}

.canvas {
	display: block;
	width: 100%;
	aspect-ratio: 2.2 / 1;
}

.overlay {
	position: absolute;
	right: 6px;
	bottom: 6px;
	padding: 2px 8px;
	font-size: 80%;
	border-radius: 999px;
	background: color(from var(--MI_THEME-bg) srgb r g b / 0.8);
	pointer-events: none;
}

.knob {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 80%;
}

.knobName {
	white-space: nowrap;
}

.range {
	flex: 1;
	min-width: 0;
	accent-color: var(--MI_THEME-accent);
}

.knobValue {
	width: 3.5em;
	text-align: right;
	font-variant-numeric: tabular-nums;
}

.values {
	display: flex;
	flex-wrap: wrap;
	gap: 0 1em;
	font-size: 85%;
	font-variant-numeric: tabular-nums;
}

.warn {
	font-size: 80%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 72%;
	opacity: 0.7;
}

// 見えるまでの場所取り（図の高さのぶん。見えてから解く）
.pending {
	display: block;
	min-height: 480px;
}

.error {
	font-size: 85%;
	color: var(--MI_THEME-error);
}

.source {
	display: block;
	margin-top: 2px;
	font-size: 90%;
	word-break: break-all;
	color: var(--MI_THEME-fg);
	opacity: 0.8;
}
</style>
