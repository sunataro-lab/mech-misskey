<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- SPH の MFM の粒子の図（Mech-Misskey で追加。mech.9）。壁は灰色、流体は速さで青から赤に塗る（液の種類を渡したときは種類で塗り分ける） -->
<template>
<span ref="boxEl" :class="$style.box">
	<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="ariaLabel"></canvas>
	<span v-if="phaseLabels != null" :class="$style.legend">
		<span :class="$style.swatch" :style="{ background: PHASE_COLORS[1] }"></span>
		<span>{{ phaseLabels[1] }}</span>
		<span :class="$style.swatch" :style="{ background: PHASE_COLORS[0] }"></span>
		<span>{{ phaseLabels[0] }}</span>
	</span>
	<span v-else :class="$style.legend">
		<span :class="$style.bar"></span>
		<span>0 {{ i18n.ts._mech._punct.range }} {{ legendMax }}</span>
	</span>
</span>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, useTemplateRef, watch } from 'vue';
import type { SphInfo, SphSnapshot } from '@/utility/sph-cases.js';
import { fmt } from '@/utility/mech-expr.js';
import { themeManager } from '@/theme.js';
import { i18n } from '@/i18n.js';

const props = withDefaults(defineProps<{
	info: SphInfo;
	snapshot: SphSnapshot | null;
	/** 色をいちばん赤くする速さ [m/s] */
	colorMax: number;
	/** 周期の向きに何枚並べて描くか（ポアズイユ流れ） */
	tileX?: number;
	/** 描く高さの上限 [px] */
	maxHeight?: number;
	/** 凡例に出す速さの単位の倍率と名前（mm/s なら 1000 と 'mm/s'） */
	unitScale?: number;
	unit?: string;
	ariaLabel?: string;
	/** 液の種類で塗り分けるときの凡例 [もとの液（0）, 押し込む液（1）]。省略なら速さで塗る */
	phaseLabels?: [string, string];
}>(), {
	tileX: 1,
	maxHeight: 240,
	unitScale: 1,
	unit: 'm/s',
	ariaLabel: undefined,
	phaseLabels: undefined,
});

/** 液の種類の色 [もとの液, 押し込む液] */
const PHASE_COLORS = ['hsl(35, 85%, 50%)', 'hsl(210, 80%, 55%)'] as const;

const boxEl = useTemplateRef('boxEl');
const canvasEl = useTemplateRef('canvasEl');

const legendMax = computed(() => `${fmt(props.colorMax * props.unitScale, 3)} ${props.unit}`);

let raf: number | null = null;
let resizeObserver: ResizeObserver | null = null;

function colorOf(v: number): string {
	const s = Math.max(0, Math.min(1, v / (props.colorMax || 1)));
	// 青（210°）から赤（0°）へ
	return `hsl(${Math.round(210 * (1 - s))}, 80%, 50%)`;
}

function draw() {
	raf = null;
	const canvas = canvasEl.value;
	const box = boxEl.value;
	if (canvas == null || box == null) return;
	const { x0, x1, y0, y1 } = props.info.view;
	const worldW = (x1 - x0) * props.tileX;
	const worldH = y1 - y0;
	const boxW = Math.max(1, box.clientWidth);
	let scale = boxW / worldW;
	if (worldH * scale > props.maxHeight) scale = props.maxHeight / worldH;
	const cssW = Math.max(1, Math.round(worldW * scale));
	const cssH = Math.max(1, Math.round(worldH * scale));
	const dpr = Math.min(3, window.devicePixelRatio || 1);
	if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
		canvas.width = Math.round(cssW * dpr);
		canvas.height = Math.round(cssH * dpr);
		canvas.style.width = `${cssW}px`;
		canvas.style.height = `${cssH}px`;
	}
	const ctx = canvas.getContext('2d');
	if (ctx == null) return;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, cssW, cssH);
	const lx = x1 - x0;
	const px = (x: number, k: number) => (x - x0 + k * lx) * scale;
	const py = (y: number) => (y1 - y) * scale;
	const r = Math.max(0.8, props.info.dx * scale * 0.45);
	const style = getComputedStyle(canvas);
	ctx.fillStyle = style.getPropertyValue('--MI_THEME-divider').trim() || '#888';
	const walls = props.info.walls;
	for (let k = 0; k < props.tileX; k++) {
		for (let i = 0; i < walls.length; i += 2) {
			ctx.fillRect(px(walls[i], k) - r, py(walls[i + 1]) - r, 2 * r, 2 * r);
		}
	}
	const snap = props.snapshot;
	if (snap == null) return;
	const phase = props.phaseLabels != null ? snap.phase : undefined;
	for (let k = 0; k < props.tileX; k++) {
		for (let i = 0; i < snap.spd.length; i++) {
			ctx.fillStyle = phase != null ? PHASE_COLORS[phase[i] === 1 ? 1 : 0] : colorOf(snap.spd[i]);
			ctx.beginPath();
			ctx.arc(px(snap.pos[i * 2], k), py(snap.pos[i * 2 + 1]), r, 0, Math.PI * 2);
			ctx.fill();
		}
	}
}

function schedule() {
	if (raf == null) raf = window.requestAnimationFrame(draw);
}

watch(() => [props.info, props.snapshot, props.colorMax], schedule);
// 壁の色はテーマの色
themeManager.on('themeChanged', schedule);

onMounted(() => {
	schedule();
	if (typeof ResizeObserver !== 'undefined' && boxEl.value != null) {
		resizeObserver = new ResizeObserver(schedule);
		resizeObserver.observe(boxEl.value);
	}
});

onUnmounted(() => {
	themeManager.off('themeChanged', schedule);
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
	resizeObserver?.disconnect();
	resizeObserver = null;
});
</script>

<style module lang="scss">
.box {
	display: flex;
	flex-direction: column;
	align-items: center;
	width: 100%;
}

.canvas {
	display: block;
	max-width: 100%;
}

.legend {
	display: flex;
	align-items: center;
	gap: 4px;
	font-size: 70%;
	opacity: 0.8;
}

.swatch {
	display: inline-block;
	width: 10px;
	height: 10px;
	border-radius: 50%;
}

.bar {
	display: inline-block;
	width: 48px;
	height: 6px;
	border-radius: 3px;
	background: linear-gradient(to right, hsl(210, 80%, 50%), hsl(105, 80%, 50%), hsl(0, 80%, 50%));
}
</style>
