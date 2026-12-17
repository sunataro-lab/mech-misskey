<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 制御の図（$[bode] / $[step] / $[pid]）の、軸つきのグラフ（Mech-Misskey で追加） -->
<template>
<svg :class="$style.svg" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="ariaLabel">
	<defs>
		<clipPath :id="clipId">
			<rect :x="L" :y="T" :width="W - L - R" :height="H - T - B"/>
		</clipPath>
	</defs>
	<!-- x の範囲の帯（ムーディ線図の遷移域など。2026-12-15 に足した）。目盛りの線より下に薄く -->
	<template v-for="(b, i) in bands ?? []" :key="`b${i}`">
		<rect :class="$style.band" :x="Math.max(L, px(b.from))" :y="T" :width="Math.max(0, Math.min(W - R, px(b.to)) - Math.max(L, px(b.from)))" :height="H - T - B"/>
		<text v-if="b.label" :class="$style.bandLabel" :x="(Math.max(L, px(b.from)) + Math.min(W - R, px(b.to))) / 2" :y="H - B - 3" text-anchor="middle">{{ b.label }}</text>
	</template>
	<!-- 目盛りの線 -->
	<line v-for="t in xTicks" :key="`x${t.v}`" :class="$style.grid" :x1="px(t.v)" :x2="px(t.v)" :y1="T" :y2="H - B"/>
	<line v-for="t in yTicks" :key="`y${t.v}`" :class="$style.grid" :x1="L" :x2="W - R" :y1="py(t.v)" :y2="py(t.v)"/>
	<rect :class="$style.frame" :x="L" :y="T" :width="W - L - R" :height="H - T - B"/>
	<text v-for="t in xTicks" :key="`xl${t.v}`" :class="$style.tick" :x="px(t.v)" :y="H - B + 9" text-anchor="middle">{{ t.label }}</text>
	<text v-for="t in yTicks" :key="`yl${t.v}`" :class="$style.tick" :x="L - 3" :y="py(t.v) + 3" text-anchor="end">{{ t.label }}</text>
	<text v-if="xLabel" :class="$style.axis" :x="W - R" :y="H - 1" text-anchor="end">{{ xLabel }}</text>
	<text v-if="yLabel" :class="$style.axis" :x="L + 2" :y="T + 8">{{ yLabel }}</text>
	<g :clip-path="`url(#${clipId})`">
		<line v-for="(h, i) in hlines ?? []" :key="`h${i}`" :class="$style.ref" :x1="L" :x2="W - R" :y1="py(h)" :y2="py(h)"/>
		<template v-for="(s, i) in series" :key="`s${i}`">
			<path
				v-if="!s.dots"
				:class="[$style.line, s.muted ? $style.muted : null]"
				:d="pathOf(s.points)"
				:pathLength="progress == null || s.muted ? undefined : 1"
				:stroke-dasharray="progress == null || s.muted ? SERIES_DASH[s.style ?? 0] : 1"
				:stroke-dashoffset="progress == null || s.muted ? undefined : 1 - progress"
			/>
			<!-- 点だけで描く系列（$[csv scatter]。2026-12-17 に足した）。style で形を変える -->
			<template v-else>
				<template v-for="(p, j) in finitePoints(s.points)" :key="`d${i}-${j}`">
					<circle v-if="(s.style ?? 0) < 2" :class="[$style.dot, (s.style ?? 0) === 1 ? $style.dotFill : null]" :cx="px(p[0])" :cy="py(p[1])" r="1.8"/>
					<rect v-else :class="[$style.dot, (s.style ?? 0) === 3 ? $style.dotFill : null]" :x="px(p[0]) - 1.6" :y="py(p[1]) - 1.6" width="3.2" height="3.2"/>
				</template>
			</template>
		</template>
		<circle v-for="(m, i) in markers ?? []" :key="`m${i}`" :class="$style.marker" :cx="px(m[0])" :cy="py(m[1])" r="2.5"/>
	</g>
</svg>
</template>

<script lang="ts" setup>
import { SERIES_DASH } from '@/utility/control-plot.js';
import type { Tick } from '@/utility/control-plot.js';
import { genId } from '@/utility/id.js';

const props = defineProps<{
	/** x の範囲（対数の軸なら 10 の何乗か） */
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	/** style は線の形（0 実線・1 破線・2 点線・3 一点鎖線。dots なら点の形）。2026-12-17 に足した */
	series: { points: [number, number][]; muted?: boolean; style?: number; dots?: boolean }[];
	hlines?: number[];
	/** x の範囲に薄い帯を敷く（from < to。label は帯の下の端に小さく） */
	bands?: { from: number; to: number; label?: string }[];
	markers?: [number, number][];
	xLabel?: string;
	yLabel?: string;
	ariaLabel?: string;
	/** 0〜1。描き進める途中なら値を入れる（null なら全部描く） */
	progress?: number | null;
}>();

// 描く大きさ（viewBox の単位）と余白
const W = 300;
const H = 140;
const L = 34;
const R = 6;
const T = 6;
const B = 14;

const clipId = `mk-mfm-plot-${genId()}`;

function finitePoints(points: [number, number][]): [number, number][] {
	return points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
}

function px(x: number): number {
	const [a, b] = props.xRange;
	return L + ((x - a) / (b - a || 1)) * (W - L - R);
}

function py(y: number): number {
	const [a, b] = props.yRange;
	// 範囲の外に大きく飛ぶ点は、描く座標が大きくなりすぎないように丸める（はみ出た分は clipPath で隠れる）
	const v = T + (1 - (y - a) / (b - a || 1)) * (H - T - B);
	return Math.max(-1e4, Math.min(1e4, v));
}

function pathOf(points: [number, number][]): string {
	let d = '';
	let pen = false;
	for (const [x, y] of points) {
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			pen = false;
			continue;
		}
		d += `${pen ? 'L' : 'M'}${px(x).toFixed(2)},${py(y).toFixed(2)}`;
		pen = true;
	}
	return d;
}
</script>

<style module lang="scss">
.svg {
	display: block;
	width: 100%;
	height: auto;
	font-family: inherit;
}

.grid {
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.5;
}

.band {
	fill: var(--MI_THEME-fg);
	opacity: 0.08;
}

.bandLabel {
	fill: var(--MI_THEME-fg);
	opacity: 0.6;
	font-size: 6px;
}

.frame {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.8;
}

.tick {
	fill: var(--MI_THEME-fg);
	opacity: 0.7;
	font-size: 7px;
}

.axis {
	fill: var(--MI_THEME-fg);
	opacity: 0.6;
	font-size: 7px;
}

.ref {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.7;
	stroke-dasharray: 3 2;
	opacity: 0.5;
}

.line {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.4;
	stroke-linejoin: round;
}

.muted {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	opacity: 0.35;
}

.dot {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-accent);
	stroke-width: 0.9;
}

.dotFill {
	fill: var(--MI_THEME-accent);
}

.marker {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.2;
}
</style>
