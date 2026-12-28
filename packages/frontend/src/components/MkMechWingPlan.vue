<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 上から見た機体の形と、重心・中立点の位置（/mech-glider の「自分の翼」。Mech-Misskey で追加） -->
<template>
<div>
	<svg :class="$style.root" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" :aria-label="i18n.tsx._mech._wing.planFig({ b: design.span, ar: aspect.toFixed(1) })">
		<line :x1="CX" :x2="CX" :y1="y(-nose)" :y2="y(design.tailArm + tailChord * 0.75)" :class="$style.body"/>
		<path :d="wingPath" :class="$style.wing"/>
		<path :d="tailPath" :class="$style.tail"/>
		<path v-if="neutralPoint != null" :d="`M${CX} ${y(at(neutralPoint)) - 7} l7 7 l-7 7 l-7 -7 z`" :class="$style.np"/>
		<circle :cx="CX" :cy="y(at(design.cg / 100))" r="5.5" :class="$style.cg"/>
	</svg>
	<div :class="$style.legend">
		<span><svg viewBox="0 0 14 14" :class="$style.mark" aria-hidden="true"><circle cx="7" cy="7" r="5.5" :class="$style.cg"/></svg> {{ i18n.ts._mech._wing.legendCg }}</span>
		<span v-if="neutralPoint != null"><svg viewBox="0 0 14 14" :class="$style.mark" aria-hidden="true"><path d="M7 0 l7 7 l-7 7 l-7 -7 z" :class="$style.np"/></svg> {{ i18n.ts._mech._wing.legendNp }}</span>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { WingDesign } from '@/utility/wing-flight.js';
import { WING_MATERIAL, meanAeroChord } from '@/utility/wing-flight.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	design: WingDesign;
	/** 中立点（平均空力翼弦に対する比）。飛ばせない形なら null */
	neutralPoint: number | null;
}>();

const WIDTH = 400;
const HEIGHT = 200;
const MARGIN = 14;
const CX = WIDTH / 2;

const area = computed(() => props.design.span * props.design.root * (1 + props.design.taper) / 2);
const aspect = computed(() => props.design.span ** 2 / area.value);
const mac = computed(() => meanAeroChord(props.design.root, props.design.taper));
const nose = computed(() => WING_MATERIAL.noseBase + WING_MATERIAL.noseChord * mac.value);
const tailChord = computed(() => Math.sqrt(area.value * props.design.tailArea / 100 / WING_MATERIAL.tailAspect));

/** 1 m の長さ。翼幅と全長の両方が収まるように */
const scale = computed(() => Math.min(
	(WIDTH - MARGIN * 2) / props.design.span,
	(HEIGHT - MARGIN * 2) / (nose.value + Math.max(props.design.tailArm, props.design.root) + tailChord.value),
));

/** 主翼の 1/4 翼弦から後ろに d [m] の所 */
function y(d: number): number {
	return MARGIN + (nose.value + d) * scale.value;
}

/** 平均空力翼弦の比で書いた位置を、主翼の 1/4 翼弦からの距離 [m] に直す */
function at(ratio: number): number {
	return (ratio - 0.25) * mac.value;
}

/** 1/4 翼弦の線がまっすぐな台形 */
function trapezoid(center: number, half: number, root: number, tip: number): string {
	const w = half * scale.value;
	const points = [
		[-w, y(center - tip / 4)], [0, y(center - root / 4)], [w, y(center - tip / 4)],
		[w, y(center + tip * 0.75)], [0, y(center + root * 0.75)], [-w, y(center + tip * 0.75)],
	];
	return `M${points.map(([px, py]) => `${(CX + px).toFixed(1)} ${py.toFixed(1)}`).join(' L')} Z`;
}

const wingPath = computed(() => trapezoid(0, props.design.span / 2, props.design.root, props.design.root * props.design.taper));
const tailPath = computed(() => trapezoid(props.design.tailArm, tailChord.value * WING_MATERIAL.tailAspect / 2, tailChord.value, tailChord.value));
</script>

<style module lang="scss">
.root {
	display: block;
	width: 100%;
	max-width: 480px;
	margin: 0 auto;
}

.body {
	stroke: var(--MI_THEME-fg);
	stroke-width: 4;
	stroke-linecap: round;
}

.wing {
	fill: var(--MI_THEME-accentedBg);
	stroke: var(--MI_THEME-accent);
	stroke-width: 2;
	stroke-linejoin: round;
}

.tail {
	fill: var(--MI_THEME-buttonBg);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
	stroke-linejoin: round;
}

.cg {
	fill: var(--MI_THEME-error);
	stroke: var(--MI_THEME-panel);
	stroke-width: 1.5;
}

.np {
	fill: var(--MI_THEME-success);
	stroke: var(--MI_THEME-panel);
	stroke-width: 1.5;
}

.legend {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 4px 16px;
	font-size: 85%;
}

.mark {
	width: 1em;
	height: 1em;
	vertical-align: -0.1em;
}
</style>
