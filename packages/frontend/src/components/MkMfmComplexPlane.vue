<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 制御の図（$[nyquist] / $[pzmap] / $[place] / $[c2d]）の、複素平面のグラフ。実軸と虚軸の縮尺をそろえる。mech.14 で z 平面の単位円（unitCircle）と四角の印（shape 's'）を足した（Mech-Misskey で追加） -->
<template>
<svg :class="$style.svg" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="ariaLabel">
	<defs>
		<clipPath :id="clipId">
			<rect :x="L" :y="T" :width="W - L - R" :height="H - T - B"/>
		</clipPath>
	</defs>
	<rect v-if="shadeLeft && px(0) > L" :class="$style.shade" :x="L" :y="T" :width="Math.min(px(0), W - R) - L" :height="H - T - B"/>
	<line v-for="t in ticks.x" :key="`x${t.v}`" :class="$style.grid" :x1="px(t.v)" :x2="px(t.v)" :y1="T" :y2="H - B"/>
	<line v-for="t in ticks.y" :key="`y${t.v}`" :class="$style.grid" :x1="L" :x2="W - R" :y1="py(t.v)" :y2="py(t.v)"/>
	<g :clip-path="`url(#${clipId})`">
		<line :class="$style.axisLine" :x1="L" :x2="W - R" :y1="py(0)" :y2="py(0)"/>
		<line :class="$style.axisLine" :x1="px(0)" :x2="px(0)" :y1="T" :y2="H - B"/>
		<circle v-if="unitCircle" :class="$style.unit" :cx="px(0)" :cy="py(0)" :r="Math.min(view.scale, 1e4)"/>
	</g>
	<rect :class="$style.frame" :x="L" :y="T" :width="W - L - R" :height="H - T - B"/>
	<text v-for="t in ticks.x" :key="`xl${t.v}`" :class="$style.tick" :x="px(t.v)" :y="H - B + 9" text-anchor="middle">{{ t.label }}</text>
	<text v-for="t in ticks.y" :key="`yl${t.v}`" :class="$style.tick" :x="L - 3" :y="py(t.v) + 3" text-anchor="end">{{ t.label }}</text>
	<text :class="$style.axis" :x="W - R" :y="H - 1" text-anchor="end">Re</text>
	<text :class="$style.axis" :x="L + 2" :y="T + 8">Im</text>
	<g :clip-path="`url(#${clipId})`">
		<path v-for="(s, i) in series" :key="`s${i}`" :class="[$style.line, s.dashed ? $style.dashed : null]" :d="pathOf(s.points)"/>
		<path v-for="(a, i) in arrows ?? []" :key="`a${i}`" :class="$style.arrow" :d="arrowPath(a.at, a.dir)"/>
		<template v-for="(m, i) in markers ?? []" :key="`m${i}`">
			<path v-if="m.shape === 'x'" :class="$style.pole" :d="`M ${px(m.p[0]) - 3.5} ${py(m.p[1]) - 3.5} l 7 7 m -7 0 l 7 -7`"/>
			<circle v-else-if="m.shape === 'o'" :class="$style.zero" :cx="px(m.p[0])" :cy="py(m.p[1])" r="3.5"/>
			<rect v-else-if="m.shape === 's'" :class="$style.square" :x="px(m.p[0]) - 3" :y="py(m.p[1]) - 3" width="6" height="6"/>
			<g v-else>
				<path :class="$style.critical" :d="`M ${px(m.p[0]) - 3} ${py(m.p[1])} h 6 m -3 -3 v 6`"/>
				<text :class="$style.tick" :x="px(m.p[0])" :y="py(m.p[1]) - 5" text-anchor="middle">−1</text>
			</g>
		</template>
	</g>
</svg>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { Complex } from '@/utility/control.js';
import type { PlaneBounds } from '@/utility/control-complex.js';
import { niceTicks } from '@/utility/control-plot.js';
import { genId } from '@/utility/id.js';

const props = defineProps<{
	bounds: PlaneBounds;
	series: { points: Complex[]; dashed?: boolean }[];
	/** 線の向きの矢印（at の点で、dir の向き） */
	arrows?: { at: Complex; dir: Complex }[];
	/** x = 極、o = 零点、s = 四角（極配置の閉ループの極など）、critical = −1 の点 */
	markers?: { p: Complex; shape: 'x' | 'o' | 's' | 'critical' }[];
	/** 左半面（安定な側）に色を付ける */
	shadeLeft?: boolean;
	/** 原点を中心に半径 1 の円を描く（z 平面の単位円） */
	unitCircle?: boolean;
	ariaLabel?: string;
}>();

const W = 300;
const H = 200;
const L = 34;
const R = 6;
const T = 6;
const B = 14;

const clipId = `mk-mfm-plane-${genId()}`;

// 縮尺をそろえる: 狭いほうの向きを広げて、中央に置く
const view = computed(() => {
	const [x0, x1] = props.bounds.x;
	const [y0, y1] = props.bounds.y;
	const w = W - L - R;
	const h = H - T - B;
	const dx = Math.max(x1 - x0, 1e-9);
	const dy = Math.max(y1 - y0, 1e-9);
	const scale = Math.min(w / dx, h / dy);
	const cx = (x0 + x1) / 2;
	const cy = (y0 + y1) / 2;
	return { scale, x: [cx - w / scale / 2, cx + w / scale / 2] as const, y: [cy - h / scale / 2, cy + h / scale / 2] as const };
});

const ticks = computed(() => ({
	x: niceTicks(view.value.x[0], view.value.x[1], 5),
	y: niceTicks(view.value.y[0], view.value.y[1], 4),
}));

function clampCoord(v: number): number {
	return Math.max(-1e4, Math.min(1e4, v));
}

function px(x: number): number {
	return clampCoord(L + (x - view.value.x[0]) * view.value.scale);
}

function py(y: number): number {
	return clampCoord(T + (view.value.y[1] - y) * view.value.scale);
}

function pathOf(points: Complex[]): string {
	let d = '';
	let pen = false;
	// 見ている範囲の 50 倍より遠い点は無限遠とみなして線を切る（虚軸の上の極で +∞ から −∞ へ飛ぶとき、枠の中を横切らないように）
	const far = 50 * Math.max(view.value.x[1] - view.value.x[0], view.value.y[1] - view.value.y[0]);
	const cx = (view.value.x[0] + view.value.x[1]) / 2;
	const cy = (view.value.y[0] + view.value.y[1]) / 2;
	for (const [x, y] of points) {
		if (!Number.isFinite(x) || !Number.isFinite(y) || Math.hypot(x - cx, y - cy) > far) {
			pen = false;
			continue;
		}
		d += `${pen ? 'L' : 'M'} ${px(x).toFixed(2)} ${py(y).toFixed(2)} `;
		pen = true;
	}
	return d;
}

function arrowPath(at: Complex, dir: Complex): string {
	const x = px(at[0]);
	const y = py(at[1]);
	// 画面の向き（y は下向き）
	const len = Math.hypot(dir[0], dir[1]) || 1;
	const ux = dir[0] / len;
	const uy = -dir[1] / len;
	const s = 5;
	return `M ${x + ux * s} ${y + uy * s} L ${x - ux * s - uy * s * 0.6} ${y - uy * s + ux * s * 0.6} L ${x - ux * s + uy * s * 0.6} ${y - uy * s - ux * s * 0.6} Z`;
}
</script>

<style module lang="scss">
.svg {
	display: block;
	width: 100%;
	height: auto;
}

.grid {
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.5;
}

.frame {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.8;
}

.axisLine {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.6;
	opacity: 0.5;
}

.shade {
	fill: color(from var(--MI_THEME-success) srgb r g b / 0.08);
}

.tick {
	fill: var(--MI_THEME-fg);
	font-size: 7px;
	opacity: 0.7;
}

.axis {
	fill: var(--MI_THEME-fg);
	font-size: 7px;
	opacity: 0.8;
}

.line {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.4;
	stroke-linejoin: round;
}

.dashed {
	stroke-dasharray: 3 2;
	opacity: 0.6;
}

.arrow {
	fill: var(--MI_THEME-accent);
}

.pole {
	fill: none;
	stroke: var(--MI_THEME-error);
	stroke-width: 1.4;
}

.zero {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.4;
}

.square {
	fill: var(--MI_THEME-accent);
	stroke: none;
}

.unit {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-dasharray: 2 2;
	opacity: 0.6;
}

.critical {
	stroke: var(--MI_THEME-error);
	stroke-width: 1.2;
}
</style>
