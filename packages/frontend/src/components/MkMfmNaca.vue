<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[naca 2412]: NACA 4 桁の翼型を、その場で計算して描く（Mech-Misskey で追加） -->
<template>
<span v-if="shape" :class="$style.root">
	<svg
		:class="$style.svg"
		:viewBox="`0 0 ${VIEW_WIDTH} ${viewHeight}`"
		role="img"
		:aria-label="`NACA ${code}`"
	>
		<line :class="$style.chord" :x1="MARGIN" :y1="originY" :x2="MARGIN + CHORD" :y2="originY"/>
		<path :class="$style.foil" :d="foilPath"/>
		<path v-if="cambered" :class="$style.camber" :d="camberPath"/>
	</svg>
	<span :class="$style.label">NACA {{ code }}</span>
</span>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { naca4Params, naca4Shape, toSvgPath } from '@/utility/naca4.js';

const props = defineProps<{
	code: string;
}>();

// 描く座標（viewBox の単位）
const CHORD = 180;
const MARGIN = 10;
const VIEW_WIDTH = CHORD + MARGIN * 2;

const params = computed(() => naca4Params(props.code));
const shape = computed(() => params.value == null ? null : naca4Shape(params.value));
const cambered = computed(() => (params.value?.m ?? 0) > 0);

// 上下の端から viewBox の高さと翼弦線の位置を決める
const bounds = computed(() => {
	if (shape.value == null) return { top: 0, bottom: 0 };
	const ys = [...shape.value.upper, ...shape.value.lower].map(([, y]) => y);
	return { top: Math.max(...ys), bottom: Math.min(...ys) };
});
const originY = computed(() => MARGIN + bounds.value.top * CHORD);
const viewHeight = computed(() => (bounds.value.top - bounds.value.bottom) * CHORD + MARGIN * 2);

const foilPath = computed(() => shape.value == null ? '' : toSvgPath(shape.value.upper, CHORD, MARGIN, originY.value, shape.value.lower));
const camberPath = computed(() => shape.value == null ? '' : toSvgPath(shape.value.camber, CHORD, MARGIN, originY.value));
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-direction: column;
	align-items: center;
	vertical-align: middle;
	margin: 4px 2px;
	padding: 6px 10px 4px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
}

.svg {
	width: 12em;
	max-width: 100%;
	height: auto;
	overflow: visible;
}

.foil {
	fill: color(from var(--MI_THEME-accent) srgb r g b / 0.25);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.2;
	stroke-linejoin: round;
}

.chord {
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.8;
	stroke-dasharray: 3 3;
}

.camber {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-dasharray: 2 2;
	opacity: 0.5;
}

.label {
	font-size: 85%;
	opacity: 0.8;
}
</style>
