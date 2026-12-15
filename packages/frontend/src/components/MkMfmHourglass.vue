<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- $[countdown.sand=1h …] の砂時計の絵（Mech-Misskey で追加。mech.9）。砂の量は残り時間 ÷ 長さ。落ちる粒は見えているときだけ動かす -->
<template>
<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="ariaLabel"></canvas>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, useTemplateRef, watch } from 'vue';
import { BULB, bulbHalfWidth, sandShape, sandTopFraction, stepGrains } from '@/utility/hourglass.js';
import type { Grain } from '@/utility/hourglass.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 目標の時刻 [ms] */
	time: number;
	/** 砂時計の長さ [ms] */
	sand: number;
	/** 親の 1 秒ごとの時計 [ms]（止めた絵はこれで描き直す） */
	now: number;
	/** 粒を動かしてよいか（1 つのノートで 2 つまで） */
	animate: boolean;
}>();

/** 描く大きさ [CSS px] と、1 秒あたりの描く回数の上限 */
const WIDTH = 26;
const HEIGHT = 40;
const MIN_FRAME_MS = 1000 / 30;

const canvasEl = useTemplateRef('canvasEl');
const reduceMotion = !prefer.s.animation || !prefer.s.animatedMfm || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const ariaLabel = computed(() => i18n.tsx._mech._hourglass.label({ percent: Math.round(sandTopFraction(props.time - props.now, props.sand) * 100) }));

let grains: Grain[] = [];
const carry = { spawn: 0 };
let raf: number | null = null;
let lastFrame: number | null = null;
let visible = false;
let observer: IntersectionObserver | null = null;

function canAnimate(): boolean {
	return props.animate && !reduceMotion && visible && window.document.visibilityState === 'visible';
}

function flowing(now: number): boolean {
	const remaining = props.time - now;
	return remaining > 0 && remaining < props.sand;
}

function draw(now: number) {
	const canvas = canvasEl.value;
	if (canvas == null) return;
	const dpr = Math.min(3, window.devicePixelRatio || 1);
	if (canvas.width !== Math.round(WIDTH * dpr)) {
		canvas.width = Math.round(WIDTH * dpr);
		canvas.height = Math.round(HEIGHT * dpr);
		canvas.style.width = `${WIDTH}px`;
		canvas.style.height = `${HEIGHT}px`;
	}
	const ctx = canvas.getContext('2d');
	if (ctx == null) return;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, WIDTH, HEIGHT);
	// 形の座標（x −0.8〜0.8、y −1.05〜1.05）を絵に写す
	const scale = Math.min(WIDTH / 1.7, HEIGHT / 2.2);
	const px = (x: number) => WIDTH / 2 + x * scale;
	const py = (y: number) => HEIGHT / 2 - y * scale;
	const outline = (ctx2: CanvasRenderingContext2D) => {
		ctx2.beginPath();
		for (let k = 0; k <= 40; k++) {
			const y = -1 + 2 * k / 40;
			const x = -bulbHalfWidth(Math.abs(y));
			if (k === 0) ctx2.moveTo(px(x), py(y)); else ctx2.lineTo(px(x), py(y));
		}
		for (let k = 40; k >= 0; k--) {
			const y = -1 + 2 * k / 40;
			ctx2.lineTo(px(bulbHalfWidth(Math.abs(y))), py(y));
		}
		ctx2.closePath();
	};
	const shape = sandShape(sandTopFraction(props.time - now, props.sand));
	const sandColor = 'hsl(40, 70%, 55%)';
	ctx.save();
	outline(ctx);
	ctx.clip();
	ctx.fillStyle = sandColor;
	if (shape.top > 0) ctx.fillRect(px(-BULB), py(shape.top), 2 * BULB * scale, shape.top * scale);
	if (shape.bottom > -1) {
		const wb = bulbHalfWidth(-shape.bottom);
		ctx.beginPath();
		ctx.moveTo(px(-BULB), py(-1));
		ctx.lineTo(px(-BULB), py(shape.foot));
		ctx.lineTo(px(-wb), py(shape.foot));
		ctx.lineTo(px(0), py(shape.peak));
		ctx.lineTo(px(wb), py(shape.foot));
		ctx.lineTo(px(BULB), py(shape.foot));
		ctx.lineTo(px(BULB), py(-1));
		ctx.closePath();
		ctx.fill();
	}
	for (const g of grains) ctx.fillRect(px(g.x) - 0.5, py(g.y) - 0.5, 1, 1);
	ctx.restore();
	// ガラスの輪郭と上下の板
	const style = getComputedStyle(canvas);
	ctx.strokeStyle = style.getPropertyValue('--MI_THEME-fg').trim() || '#888';
	ctx.globalAlpha = 0.6;
	ctx.lineWidth = 1;
	outline(ctx);
	ctx.stroke();
	ctx.beginPath();
	ctx.moveTo(px(-BULB - 0.06), py(1)); ctx.lineTo(px(BULB + 0.06), py(1));
	ctx.moveTo(px(-BULB - 0.06), py(-1)); ctx.lineTo(px(BULB + 0.06), py(-1));
	ctx.stroke();
	ctx.globalAlpha = 1;
}

function frame(ts: number) {
	raf = null;
	const now = Date.now();
	if (!canAnimate()) {
		grains = [];
		lastFrame = null;
		draw(now);
		return;
	}
	if (lastFrame == null || ts - lastFrame >= MIN_FRAME_MS) {
		const dt = lastFrame == null ? 0 : (ts - lastFrame) / 1000;
		lastFrame = ts;
		const shape = sandShape(sandTopFraction(props.time - now, props.sand));
		grains = stepGrains(grains, dt, flowing(now), shape.peak > -1 ? shape.peak : -0.98, Math.random, carry);
		draw(now);
	}
	// 砂が落ち切って粒も無くなったら止める（目標の時刻を過ぎたあとなど）
	if (flowing(now) || grains.length > 0) raf = window.requestAnimationFrame(frame);
	else lastFrame = null;
}

function kick() {
	if (raf == null) raf = window.requestAnimationFrame(frame);
}

function onVisibility() {
	kick();
}

watch(() => [props.now, props.time, props.sand, props.animate], kick);

onMounted(() => {
	draw(Date.now());
	if (typeof IntersectionObserver !== 'undefined' && canvasEl.value != null) {
		observer = new IntersectionObserver((entries) => {
			visible = entries.some(e => e.isIntersecting);
			kick();
		});
		observer.observe(canvasEl.value);
	}
	window.document.addEventListener('visibilitychange', onVisibility);
});

onUnmounted(() => {
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
	observer?.disconnect();
	observer = null;
	window.document.removeEventListener('visibilitychange', onVisibility);
});
</script>

<style module lang="scss">
.canvas {
	display: inline-block;
	vertical-align: middle;
}
</style>
