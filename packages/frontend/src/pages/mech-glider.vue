<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- グライダーの滑空のゲーム（Mech-Misskey で追加）。計算は画面だけで、サーバーには記録を送らない（記録はノートで共有する） -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<div class="_panel" :class="$style.panel">
				<div :class="$style.title"><i class="ti ti-plane-tilt"></i> {{ i18n.ts._mech._glider.title }}</div>
				<div :class="$style.description">{{ i18n.ts._mech._glider.description }}</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.view">
					<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="canvasLabel"></canvas>
					<div v-if="flight != null" :class="$style.hud">
						<span>{{ i18n.ts._mech._glider.distance }} <b>{{ liveDistance.toFixed(1) }} m</b></span>
						<span>{{ liveTime.toFixed(1) }} s</span>
					</div>
				</div>
			</div>

			<div class="_panel _gaps_m" :class="$style.panel">
				<div :class="$style.airfoilRow">
					<MkInput v-model="codeInput" type="text" :class="$style.codeInput" :disabled="flying" inputmode="numeric">
						<template #label>{{ i18n.ts._mech._glider.airfoil }}</template>
						<template #prefix>NACA</template>
						<template v-if="sol == null" #caption>{{ i18n.ts._mech._glider.invalidAirfoil }}</template>
					</MkInput>
					<MkMfmNaca v-if="sol != null" :code="code" :class="$style.preview"/>
				</div>
				<MkRange v-model="aoa" :min="GLIDER.minAoa" :max="GLIDER.maxAoa" :step="0.5" :disabled="flying" :textConverter="(v) => `${v.toFixed(1)}°`" continuousUpdate>
					<template #label>{{ i18n.ts._mech._glider.angle }}</template>
					<template #caption>
						<span v-if="preview != null">
							CL = {{ preview.cl.toFixed(2) }}, CD = {{ preview.cd.toFixed(3) }}, {{ i18n.ts._mech._glider.glideRatio }} ≈ {{ (preview.cl / preview.cd).toFixed(1) }}
							<span v-if="preview.stalled" :class="$style.warn"> — {{ i18n.ts._mech._glider.stalled }}</span>
						</span>
					</template>
				</MkRange>
				<MkRange v-model="speed" :min="GLIDER.minSpeed" :max="GLIDER.maxSpeed" :step="1" :disabled="flying" :textConverter="(v) => `${v} m/s`" continuousUpdate>
					<template #label>{{ i18n.ts._mech._glider.speed }}</template>
				</MkRange>
				<div class="_buttons">
					<MkButton primary rounded :disabled="sol == null || flying" @click="launch"><i class="ti ti-send"></i> {{ flight == null ? i18n.ts._mech._glider.launch : i18n.ts._mech._glider.again }}</MkButton>
					<MkButton v-if="$i != null && flight != null && !flying" rounded @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._glider.share }}</MkButton>
				</div>
				<div v-if="flight != null && !flying" :class="$style.result">
					<div>{{ i18n.ts._mech._glider.distance }}: <b>{{ flight.result.distance.toFixed(1) }} m</b> / {{ i18n.ts._mech._glider.time }}: {{ flight.result.time.toFixed(1) }} s</div>
					<div v-if="flight.result.stalled" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._glider.stalled }}</div>
				</div>
			</div>

			<div v-if="records.length > 0" class="_panel" :class="$style.panel">
				<div :class="$style.subtitle">{{ i18n.ts._mech._glider.history }}</div>
				<div v-for="(h, i) in records" :key="h.id" :class="[$style.record, h.id === bestId ? $style.best : null]">
					<span>{{ records.length - i }}.</span>
					<span>NACA {{ h.code }}</span>
					<span>{{ h.aoa.toFixed(1) }}°</span>
					<span>{{ h.speed }} m/s</span>
					<b>{{ h.distance.toFixed(1) }} m</b>
					<span v-if="h.id === bestId">{{ i18n.ts._mech._glider.best }}</span>
				</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle">{{ i18n.ts._mech._glider.howToPlay }}</div>
				<ol :class="$style.howTo">
					<li>{{ i18n.ts._mech._glider.howToPlay1 }}</li>
					<li>{{ i18n.ts._mech._glider.howToPlay2 }}</li>
					<li>{{ i18n.ts._mech._glider.howToPlay3 }}</li>
				</ol>
				<div :class="$style.note">{{ i18n.ts._mech._glider.model }}</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { parseNacaCode } from '@@/js/mfm-extra.js';
import type { GlideResult } from '@/utility/glider.js';
import type { AirfoilSolution } from '@/utility/panel.js';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkRange from '@/components/MkRange.vue';
import MkMfmNaca from '@/components/MkMfmNaca.vue';
import { GLIDER, gliderCoefficients, sampleAt, simulateGlide } from '@/utility/glider.js';
import { naca4Params } from '@/utility/naca4.js';
import { solveAirfoil } from '@/utility/panel.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import * as os from '@/os.js';

/** 再生の速さ（実際の時間の何倍で見せるか） */
const PLAYBACK = 3;

const codeInput = ref('2412');
const aoa = ref(4);
const speed = ref(12);

const code = computed(() => parseNacaCode(codeInput.value.trim()) ?? '');
// 翼は番号が変わったときだけ解き直す（数ミリ秒）
const sol = computed<AirfoilSolution | null>(() => {
	const params = code.value === '' ? null : naca4Params(code.value);
	return params == null ? null : solveAirfoil(params);
});
const preview = computed(() => sol.value == null ? null : gliderCoefficients(sol.value, aoa.value));

type Flight = { code: string; aoa: number; speed: number; result: GlideResult; outline: [number, number][] };
const flight = shallowRef<Flight | null>(null);
const flying = ref(false);
const playTime = ref(0);

const liveSample = computed(() => flight.value == null ? null : sampleAt(flight.value.result.samples, playTime.value));
const liveDistance = computed(() => Math.max(0, liveSample.value?.x ?? 0));
const liveTime = computed(() => liveSample.value?.t ?? 0);

type GlideRecord = { id: number; code: string; aoa: number; speed: number; distance: number };
const records = ref<GlideRecord[]>([]);
const bestId = computed(() => records.value.reduce<GlideRecord | null>((best, h) => best == null || h.distance > best.distance ? h : best, null)?.id ?? null);
let nextId = 1;

const canvasLabel = computed(() => flight.value == null
	? i18n.ts._mech._glider.title
	: `NACA ${flight.value.code} ${flight.value.aoa}° ${flight.value.speed} m/s: ${flight.value.result.distance.toFixed(1)} m`);

const reduceMotion = !prefer.s.animation || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

//#region 描画

const canvasEl = useTemplateRef('canvasEl');
let rafId: number | null = null;
let startedAt: number | null = null;
let colors = { fg: '#888', accent: '#86b300', divider: '#8884', bg: '#fff' };

function readColors() {
	if (canvasEl.value == null) return;
	const style = window.getComputedStyle(canvasEl.value);
	const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
	colors = { fg: get('--MI_THEME-fg', colors.fg), accent: get('--MI_THEME-accent', colors.accent), divider: get('--MI_THEME-divider', colors.divider), bg: get('--MI_THEME-panel', colors.bg) };
}

/** 見せる範囲 [m]。飛ぶ前は丘のまわり、飛んだあとは軌跡の全体（縦横の縮尺は同じ） */
function viewBox(width: number, height: number): { x0: number; y0: number; scale: number } {
	const aspect = width / height;
	let w = 80;
	if (flight.value != null) {
		const r = flight.value.result;
		const xMax = Math.max(...r.samples.map(s => s.x));
		w = Math.max(w, xMax * 1.08 + 15, (r.maxHeight * 1.15 + 5) * aspect);
	}
	return { x0: -15, y0: -w / aspect * 0.08, scale: width / w };
}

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
	const { x0, y0, scale } = viewBox(w, h);
	const px = (x: number) => (x - x0) * scale;
	const py = (y: number) => h - (y - y0) * scale;
	ctx.clearRect(0, 0, w, h);

	// 地面と丘
	ctx.fillStyle = colors.divider;
	ctx.beginPath();
	ctx.moveTo(0, h);
	ctx.lineTo(0, py(GLIDER.hillHeight));
	ctx.lineTo(px(0), py(GLIDER.hillHeight));
	ctx.lineTo(px(0), py(0));
	ctx.lineTo(w, py(0));
	ctx.lineTo(w, h);
	ctx.closePath();
	ctx.fill();

	// 距離の目盛り（きりのよい間隔で）
	const span = w / scale;
	const tick = [10, 20, 50, 100, 200].find(t => span / t <= 10) ?? 500;
	ctx.fillStyle = colors.fg;
	ctx.globalAlpha = 0.6;
	ctx.font = `${Math.round(10 * ratio)}px sans-serif`;
	ctx.textAlign = 'center';
	for (let x = tick; x < x0 + span; x += tick) {
		ctx.fillRect(px(x) - ratio / 2, py(0), ratio, 4 * ratio);
		ctx.fillText(`${x} m`, px(x), py(0) + 15 * ratio);
	}
	ctx.globalAlpha = 1;

	const f = flight.value;
	if (f == null) {
		drawGlider(ctx, px(0), py(GLIDER.hillHeight) - 6 * ratio, 0, aoa.value, sol.value?.nodes ?? null, ratio);
		return;
	}

	// 軌跡（ここまで飛んだ分）
	const t = playTime.value;
	ctx.strokeStyle = colors.accent;
	ctx.lineWidth = 2 * ratio;
	ctx.setLineDash([]);
	ctx.beginPath();
	let started = false;
	for (const s of f.result.samples) {
		if (s.t > t) break;
		if (!started) ctx.moveTo(px(s.x), py(s.y));
		else ctx.lineTo(px(s.x), py(s.y));
		started = true;
	}
	const now = sampleAt(f.result.samples, t);
	ctx.lineTo(px(now.x), py(now.y));
	ctx.stroke();

	// これまでの最高の印
	const best = records.value.find(r => r.id === bestId.value);
	if (best != null && best.distance > 0) {
		ctx.strokeStyle = colors.fg;
		ctx.globalAlpha = 0.5;
		ctx.setLineDash([4 * ratio, 4 * ratio]);
		ctx.beginPath();
		ctx.moveTo(px(best.distance), py(0));
		ctx.lineTo(px(best.distance), py(0) - 30 * ratio);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.globalAlpha = 1;
	}

	drawGlider(ctx, px(now.x), py(now.y), Math.atan2(now.vy, now.vx), f.aoa, f.outline, ratio);
}

/** グライダー（翼型の形を、飛ぶ向き + 迎角だけ傾けて描く。大きさは画面で一定） */
function drawGlider(ctx: CanvasRenderingContext2D, cx: number, cy: number, pathAngle: number, aoaDeg: number, outline: [number, number][] | null, ratio: number) {
	const size = 36 * ratio;
	const pitch = pathAngle + aoaDeg * Math.PI / 180;
	ctx.save();
	ctx.translate(cx, cy);
	ctx.rotate(-pitch);
	// 胴体と尾翼
	ctx.strokeStyle = colors.fg;
	ctx.lineWidth = 1.5 * ratio;
	ctx.beginPath();
	ctx.moveTo(-0.3 * size, 0);
	ctx.lineTo(1.2 * size, 0);
	ctx.lineTo(1.35 * size, -0.25 * size);
	ctx.stroke();
	if (outline != null) {
		// 1/4 翼弦の点を重心に合わせる。翼型は少し大きめに描く
		ctx.beginPath();
		outline.forEach(([x, y], i) => {
			const X = (x - 0.25) * size * 0.8;
			const Y = -y * size * 0.8 * 1.5;
			if (i === 0) ctx.moveTo(X, Y);
			else ctx.lineTo(X, Y);
		});
		ctx.closePath();
		ctx.fillStyle = colors.accent;
		ctx.fill();
	}
	ctx.restore();
}

function frame(now: number) {
	rafId = null;
	const f = flight.value;
	if (f == null || !flying.value) return;
	startedAt ??= now;
	playTime.value = Math.min(f.result.time, (now - startedAt) / 1000 * PLAYBACK);
	draw();
	if (playTime.value >= f.result.time) {
		finish();
		return;
	}
	rafId = window.requestAnimationFrame(frame);
}

//#endregion

function launch() {
	if (sol.value == null || flying.value) return;
	const result = simulateGlide(sol.value, aoa.value, speed.value);
	flight.value = { code: code.value, aoa: aoa.value, speed: speed.value, result, outline: sol.value.nodes };
	readColors();
	if (reduceMotion) {
		// 動きを減らす設定では、軌跡を全部描いたまま出す
		playTime.value = result.time;
		finish();
		return;
	}
	flying.value = true;
	playTime.value = 0;
	startedAt = null;
	rafId = window.requestAnimationFrame(frame);
}

function finish() {
	const f = flight.value;
	flying.value = false;
	if (f == null) return;
	records.value.unshift({ id: nextId++, code: f.code, aoa: f.aoa, speed: f.speed, distance: f.result.distance });
	if (records.value.length > 20) records.value.pop();
	draw();
}

function share() {
	const f = flight.value;
	if (f == null) return;
	const text = i18n.tsx._mech._glider.shareText({
		distance: f.result.distance.toFixed(1),
		angle: f.aoa.toFixed(1),
		speed: f.speed.toString(),
		time: f.result.time.toFixed(1),
	});
	os.post({
		initialText: `${text}\n$[naca ${f.code}]\n#MechGlider`,
		instant: true,
	});
}

// 飛ぶ前は、つまみを動かしたらグライダーの絵を描き直す
watch([aoa, sol], () => {
	if (!flying.value && flight.value == null) draw();
});

let resizeObserver: ResizeObserver | null = null;
onMounted(() => {
	readColors();
	draw();
	if (canvasEl.value != null) {
		resizeObserver = new ResizeObserver(() => {
			if (!flying.value) draw();
		});
		resizeObserver.observe(canvasEl.value);
	}
});

onUnmounted(() => {
	resizeObserver?.disconnect();
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
});

definePage(() => ({
	title: i18n.ts._mech._glider.title,
	icon: 'ti ti-plane-tilt',
}));
</script>

<style module lang="scss">
.panel {
	padding: 16px;
}

.title {
	font-weight: bold;
	font-size: 1.2em;
}

.subtitle {
	font-weight: bold;
	margin-bottom: 8px;
}

.description {
	margin-top: 4px;
	opacity: 0.8;
}

.view {
	position: relative;
}

.canvas {
	display: block;
	width: 100%;
	aspect-ratio: 2.5 / 1;
}

.hud {
	position: absolute;
	top: 6px;
	left: 8px;
	display: flex;
	gap: 1em;
	font-size: 90%;
	font-variant-numeric: tabular-nums;
}

.airfoilRow {
	display: flex;
	align-items: flex-end;
	gap: 12px;
	flex-wrap: wrap;
}

.codeInput {
	width: 12em;
}

.preview {
	font-size: 90%;
}

.result {
	font-variant-numeric: tabular-nums;
}

.warn {
	color: var(--MI_THEME-warn);
}

.record {
	display: flex;
	gap: 0.8em;
	padding: 2px 0;
	font-variant-numeric: tabular-nums;
	font-size: 90%;
}

.best {
	color: var(--MI_THEME-accent);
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
