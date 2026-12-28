<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- NACA 4 桁の翼型でグライダーを飛ばすゲーム（/mech-glider の「NACA で飛ばす」。Mech-Misskey で追加） -->
<template>
<div class="_gaps">
	<div :class="$style.description">{{ i18n.ts._mech._glider.description }}</div>

	<div :class="$style.stage">
		<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="canvasLabel"></canvas>
		<div v-if="flight != null" :class="$style.hud">
			<span :class="$style.pill"><i class="ti ti-ruler-measure"></i> {{ liveDistance.toFixed(1) }} m</span>
			<span :class="$style.pill"><i class="ti ti-clock"></i> {{ liveTime.toFixed(1) }} s</span>
			<span :class="$style.pill"><i class="ti ti-arrow-up"></i> {{ liveHeight.toFixed(1) }} m</span>
		</div>
		<div v-if="flight != null && !flying" :key="flight.id" :class="$style.result">
			<div v-if="isNewBest" :class="$style.newBest">{{ i18n.ts._mech._glider.newBest }}</div>
			<div :class="$style.resultDistance">{{ flight.result.distance.toFixed(1) }}<span :class="$style.unit">m</span></div>
			<div v-if="flight.result.stalled" :class="$style.resultStall"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._glider.stalled }}</div>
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
		<div :class="$style.buttons">
			<MkButton primary gradate large rounded :disabled="sol == null || flying" @click="launch"><i class="ti ti-send"></i> {{ flight == null ? i18n.ts._mech._glider.launch : i18n.ts._mech._glider.again }}</MkButton>
			<MkButton v-if="$i != null && flight != null && !flying" large rounded @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._glider.share }}</MkButton>
		</div>
	</div>

	<div v-if="records.length > 0" class="_panel" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-trophy"></i> {{ i18n.ts._mech._glider.history }}</div>
		<div v-for="(h, i) in records" :key="h.id" :class="[$style.record, h.id === bestId ? $style.best : null]">
			<span :class="$style.recordNo">{{ records.length - i }}</span>
			<span>NACA {{ h.code }}</span>
			<span>{{ h.aoa.toFixed(1) }}°</span>
			<span>{{ h.speed }} m/s</span>
			<b :class="$style.recordDistance">{{ h.distance.toFixed(1) }} m</b>
			<span v-if="h.id === bestId" :class="$style.bestBadge"><i class="ti ti-crown"></i> {{ i18n.ts._mech._glider.best }}</span>
		</div>
	</div>

	<div class="_panel" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._glider.howToPlay }}</div>
		<ol :class="$style.howTo">
			<li>{{ i18n.ts._mech._glider.howToPlay1 }}</li>
			<li>{{ i18n.ts._mech._glider.howToPlay2 }}</li>
			<li>{{ i18n.ts._mech._glider.howToPlay3 }}</li>
		</ol>
		<div :class="$style.note">{{ i18n.ts._mech._glider.model }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { parseNacaCode } from '@@/js/mfm-extra.js';
import type { GlideResult } from '@/utility/glider.js';
import type { AirfoilSolution } from '@/utility/panel.js';
import type { Point } from '@/utility/naca4.js';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkRange from '@/components/MkRange.vue';
import MkMfmNaca from '@/components/MkMfmNaca.vue';
import { GLIDER, gliderCoefficients, sampleAt, simulateGlide } from '@/utility/glider.js';
import { naca4Params } from '@/utility/naca4.js';
import { trySolveAirfoil } from '@/utility/panel.js';
import { GLIDER_COLOR, drawScene, drawTrail, fitCanvas, sceneBox, sceneFlag, sceneLabel } from '@/utility/wing-scene.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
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
	// 解けない番号（輪郭が自分と交わるなど）は、読めない番号と同じに扱う
	return params == null ? null : trySolveAirfoil(params);
});
const preview = computed(() => sol.value == null ? null : gliderCoefficients(sol.value, aoa.value));

type Flight = { id: number; code: string; aoa: number; speed: number; result: GlideResult; outline: Point[] };
const flight = shallowRef<Flight | null>(null);
const flying = ref(false);
const playTime = ref(0);

const liveSample = computed(() => flight.value == null ? null : sampleAt(flight.value.result.samples, playTime.value));
const liveDistance = computed(() => Math.max(0, liveSample.value?.x ?? 0));
const liveTime = computed(() => liveSample.value?.t ?? 0);
const liveHeight = computed(() => Math.max(0, liveSample.value?.y ?? 0));

type GlideRecord = { id: number; code: string; aoa: number; speed: number; distance: number };
const records = ref<GlideRecord[]>([]);
const bestId = computed(() => records.value.reduce<GlideRecord | null>((best, h) => best == null || h.distance > best.distance ? h : best, null)?.id ?? null);
// 2 回目以降で、いま飛んだものが最高を更新した
const isNewBest = computed(() => flight.value != null && records.value.length > 1 && bestId.value === flight.value.id);
let nextId = 1;

const canvasLabel = computed(() => flight.value == null
	? i18n.ts._mech._glider.title
	: `NACA ${flight.value.code} ${flight.value.aoa}° ${flight.value.speed} m/s: ${flight.value.result.distance.toFixed(1)} m`);

//#region 描画

const canvasEl = useTemplateRef('canvasEl');
let rafId: number | null = null;
let startedAt: number | null = null;

function draw() {
	const canvas = canvasEl.value;
	if (canvas == null) return;
	const fit = fitCanvas(canvas);
	if (fit == null) return;
	const { ctx, w, h, ratio } = fit;
	const box = sceneBox(w, h, ratio, flight.value?.result ?? null);
	const px = (x: number) => (x - box.x0) * box.scale;
	const py = (y: number) => h - (y - box.y0) * box.scale;
	const groundY = py(0);
	drawScene(ctx, w, h, ratio, box);

	const f = flight.value;
	if (f == null) {
		drawGlider(ctx, px(0), py(GLIDER.hillHeight) - 10 * ratio, 0, aoa.value, sol.value?.nodes ?? null, ratio);
		return;
	}

	// これまでの最高の旗（いま飛んでいるもの以外）
	const best = records.value.find(r => r.id === bestId.value);
	if (best != null && best.id !== f.id && best.distance > 0) {
		sceneFlag(ctx, px(best.distance), groundY, ratio, GLIDER_COLOR.best);
		sceneLabel(ctx, `${i18n.ts._mech._glider.bestFlag} ${best.distance.toFixed(0)} m`, px(best.distance), groundY - 44 * ratio, ratio, GLIDER_COLOR.best, GLIDER_COLOR.ink);
	}

	// 軌跡（ここまで飛んだ分。白い縁どりの上に濃い色）
	const t = playTime.value;
	const now = sampleAt(f.result.samples, t);
	const trail: Point[] = [];
	for (const s of f.result.samples) {
		if (s.t > t) break;
		trail.push([px(s.x), py(s.y)]);
	}
	trail.push([px(now.x), py(now.y)]);
	drawTrail(ctx, trail, ratio);

	if (!flying.value) {
		// 着地の旗と距離
		sceneFlag(ctx, px(f.result.distance), groundY, ratio, GLIDER_COLOR.trail);
		sceneLabel(ctx, `${f.result.distance.toFixed(1)} m`, px(f.result.distance), groundY - 44 * ratio, ratio, GLIDER_COLOR.trail, '#ffffff');
	}

	drawGlider(ctx, px(now.x), py(now.y), Math.atan2(now.vy, now.vx), f.aoa, f.outline, ratio);
}

/** グライダー（機首が進む向き。翼型の形を、飛ぶ向き + 迎角だけ傾けて描く。大きさは画面で一定） */
function drawGlider(ctx: CanvasRenderingContext2D, cx: number, cy: number, pathAngle: number, aoaDeg: number, outline: Point[] | null, ratio: number) {
	const size = 40 * ratio;
	const pitch = pathAngle + aoaDeg * Math.PI / 180;
	ctx.save();
	ctx.translate(cx, cy);
	// 画面の y は下向きなので、頭上げ（反時計回り）は負の回転
	ctx.rotate(-pitch);
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	// 胴体（機首が +x、尾が −x）
	ctx.strokeStyle = GLIDER_COLOR.ink;
	ctx.lineWidth = 4 * ratio;
	ctx.beginPath();
	ctx.moveTo(0.45 * size, 0);
	ctx.lineTo(-1.1 * size, 0);
	ctx.stroke();
	// 垂直尾翼
	ctx.fillStyle = GLIDER_COLOR.tail;
	ctx.lineWidth = 2 * ratio;
	ctx.beginPath();
	ctx.moveTo(-0.85 * size, -0.02 * size);
	ctx.lineTo(-1.2 * size, -0.42 * size);
	ctx.lineTo(-1.18 * size, -0.02 * size);
	ctx.closePath();
	ctx.fill();
	ctx.stroke();
	// 主翼（翼型の形。前縁が機首の側。1/4 翼弦の点を重心に合わせる。厚みは見やすいよう 1.5 倍）
	if (outline != null) {
		ctx.beginPath();
		outline.forEach(([x, y], i) => {
			const X = -(x - 0.25) * size * 0.9;
			const Y = -y * size * 0.9 * 1.5;
			if (i === 0) ctx.moveTo(X, Y);
			else ctx.lineTo(X, Y);
		});
		ctx.closePath();
		ctx.fillStyle = GLIDER_COLOR.wing;
		ctx.fill();
		ctx.stroke();
	}
	// 機首
	ctx.fillStyle = GLIDER_COLOR.nose;
	ctx.beginPath();
	ctx.arc(0.45 * size, 0, 4.5 * ratio, 0, Math.PI * 2);
	ctx.fill();
	ctx.stroke();
	ctx.restore();
}

function frame(now: number) {
	rafId = null;
	const f = flight.value;
	if (f == null || !flying.value) return;
	// 止めていたあとは、止めた所の時刻から続ける
	startedAt ??= now - playTime.value / PLAYBACK * 1000;
	playTime.value = Math.min(f.result.time, (now - startedAt) / 1000 * PLAYBACK);
	if (playTime.value >= f.result.time) {
		finish();
		return;
	}
	draw();
	rafId = window.requestAnimationFrame(frame);
}

//#endregion

// 投げたあとの飛ぶ様子は、押して始めるものなので、動きを減らす設定でも動かす（3 倍の速さで、長くても数十秒）
function launch() {
	if (sol.value == null || flying.value) return;
	const result = simulateGlide(sol.value, aoa.value, speed.value);
	flight.value = { id: nextId++, code: code.value, aoa: aoa.value, speed: speed.value, result, outline: sol.value.nodes };
	flying.value = true;
	playTime.value = 0;
	startedAt = null;
	rafId = window.requestAnimationFrame(frame);
}

function finish() {
	const f = flight.value;
	flying.value = false;
	if (f == null) return;
	records.value.unshift({ id: f.id, code: f.code, aoa: f.aoa, speed: f.speed, distance: f.result.distance });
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
	draw();
	if (canvasEl.value != null) {
		resizeObserver = new ResizeObserver(() => {
			if (!flying.value) draw();
		});
		resizeObserver.observe(canvasEl.value);
	}
});

// ほかのページに移ったら（KeepAlive でページは残る）コマ送りを止め、戻ったら続きから飛ばす
onDeactivated(() => {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	startedAt = null;
});

onActivated(() => {
	if (flying.value && rafId == null) rafId = window.requestAnimationFrame(frame);
});

onUnmounted(() => {
	resizeObserver?.disconnect();
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
});
</script>

<style module lang="scss">
.description {
	text-align: center;
	font-weight: bold;
	opacity: 0.85;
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
	top: 50%;
	left: 50%;
	transform: translate(-50%, -60%);
	text-align: center;
	color: #fff;
	pointer-events: none;
	animation: pop 0.5s cubic-bezier(0.2, 1.6, 0.4, 1) both;
}

.resultDistance {
	font-size: clamp(36px, 9vw, 72px);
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

.newBest {
	display: inline-block;
	margin-bottom: 6px;
	padding: 2px 14px;
	border-radius: 999px;
	background: #ffb627;
	color: #25306b;
	font-weight: 900;
	letter-spacing: 1px;
	box-shadow: 0 3px 0 #25306b;
	transform: rotate(-4deg);
}

.resultStall {
	margin-top: 6px;
	display: inline-block;
	padding: 2px 10px;
	border-radius: 999px;
	background: rgba(37, 48, 107, 0.8);
	font-size: 85%;
	font-weight: bold;
}

@keyframes pop {
	from {
		opacity: 0;
		transform: translate(-50%, -60%) scale(0.4);
	}
	to {
		opacity: 1;
		transform: translate(-50%, -60%) scale(1);
	}
}

@media (prefers-reduced-motion: reduce) {
	.result {
		animation: none;
	}
}

.panel {
	padding: 16px;
	border-radius: 16px;
}

.subtitle {
	font-weight: bold;
	margin-bottom: 8px;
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

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	justify-content: center;
}

.warn {
	color: var(--MI_THEME-warn);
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

.recordDistance {
	margin-left: auto;
}

.best .recordNo {
	background: #ffb627;
	color: #25306b;
}

.bestBadge {
	padding: 0 8px;
	border-radius: 999px;
	background: #ffb627;
	color: #25306b;
	font-weight: bold;
	font-size: 85%;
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
