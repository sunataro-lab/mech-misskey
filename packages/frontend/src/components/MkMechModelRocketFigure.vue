<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 機体を横から見た図と、重心・圧力中心の位置（/mech-rocket。Mech-Misskey で追加）。寸法は比のとおり -->
<template>
<div>
	<svg :class="$style.root" :viewBox="`0 0 ${WIDTH} ${height}`" role="img" :aria-label="label">
		<path v-for="(p, i) in backFins" :key="`b${i}`" :d="p" :class="$style.fin"/>
		<path :d="bodyPath" :class="$style.body"/>
		<path :d="nosePath" :class="$style.nose"/>
		<rect :x="x(length - ENGINE_LENGTH)" :y="cy - ENGINE_RADIUS * scale" :width="ENGINE_LENGTH * scale" :height="ENGINE_RADIUS * 2 * scale" :class="$style.engine"/>
		<path v-if="frontFin != null" :d="frontFin" :class="$style.fin"/>
		<line :x1="MARGIN" :x2="WIDTH - MARGIN" :y1="cy" :y2="cy" :class="$style.axis"/>
		<g v-if="build != null">
			<circle :cx="x(build.burnout.x * 1000)" :cy="cy" r="5" :class="$style.burnout"/>
			<circle :cx="x(build.launch.x * 1000)" :cy="cy" r="5.5" :class="$style.cg"/>
			<path :d="`M${x(build.cp * 1000)} ${cy - 7.5} l7.5 7.5 l-7.5 7.5 l-7.5 -7.5 z`" :class="$style.cp"/>
		</g>
	</svg>
	<div :class="$style.legend">
		<span><svg viewBox="0 0 16 16" :class="$style.mark" aria-hidden="true"><circle cx="8" cy="8" r="6" :class="$style.cg"/></svg> {{ i18n.ts._mech._modelRocket.legendCg }}</span>
		<span><svg viewBox="0 0 16 16" :class="$style.mark" aria-hidden="true"><circle cx="8" cy="8" r="6" :class="$style.burnout"/></svg> {{ i18n.ts._mech._modelRocket.legendBurnout }}</span>
		<span><svg viewBox="0 0 16 16" :class="$style.mark" aria-hidden="true"><path d="M8 0.5 l7.5 7.5 l-7.5 7.5 l-7.5 -7.5 z" :class="$style.cp"/></svg> {{ i18n.ts._mech._modelRocket.legendCp }}</span>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { RocketBuild, RocketDesign } from '@/utility/model-rocket.js';
import { ENGINE_ASSUMPTION, noseRadius } from '@/utility/model-rocket.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	design: RocketDesign;
	/** 作れない形なら null（重心と圧力中心を出さない） */
	build: RocketBuild | null;
}>();

const WIDTH = 400;
const MARGIN = 10;
const MAX_HEIGHT = 200;
const ENGINE_LENGTH = ENGINE_ASSUMPTION.length * 1000;
const ENGINE_RADIUS = ENGINE_ASSUMPTION.diameter * 500;

/** 全長 [mm] と、フィンの端の後ろへの張り出しを入れた長さ */
const length = computed(() => props.design.noseLength + props.design.bodyLength);
const overall = computed(() => Math.max(length.value, length.value - props.design.finRoot + props.design.finSweep + props.design.finTip));
const radius = computed(() => props.design.diameter / 2);

/** フィンを横から見たときの、軸からの高さの割合（1 は真横、負は下）。3 枚は 1 枚を真上に、4 枚は十字に置く */
const finSides = computed(() => props.design.finCount === 4 ? [1, -1] : [1, -0.5]);
const upper = computed(() => radius.value + props.design.finSpan);
const lower = computed(() => Math.max(radius.value, upper.value * -finSides.value[1]));
const scale = computed(() => Math.min((WIDTH - MARGIN * 2) / overall.value, (MAX_HEIGHT - MARGIN * 2) / (upper.value + lower.value)));
const cy = computed(() => MARGIN + upper.value * scale.value);
const height = computed(() => Math.max(50, Math.ceil(cy.value + Math.max(lower.value * scale.value, 9) + MARGIN)));

/** 先端から v [mm] の所 */
function x(v: number): number {
	return MARGIN + v * scale.value;
}

const fixed = (v: number) => v.toFixed(1);

const nosePath = computed(() => {
	const n = 16;
	const slender = props.design.noseLength / radius.value;
	const side = (sign: number) => Array.from({ length: n + 1 }, (_, i) => {
		const u = (i / n) ** 2; // 先のほうを細かく
		return `${fixed(x(u * props.design.noseLength))} ${fixed(cy.value + sign * noseRadius(props.design.nose, u, slender) * radius.value * scale.value)}`;
	});
	return `M${side(-1).join(' L')} L${side(1).reverse().join(' L')} Z`;
});

const bodyPath = computed(() => {
	const r = radius.value * scale.value;
	return `M${fixed(x(props.design.noseLength))} ${fixed(cy.value - r)} H${fixed(x(length.value))} V${fixed(cy.value + r)} H${fixed(x(props.design.noseLength))} Z`;
});

/** 付け根と端の、軸からの高さ（上が正、[mm]）を決めて台形を描く */
function finPath(root: number, tip: number): string {
	const d = props.design;
	const front = length.value - d.finRoot;
	const y = (v: number) => fixed(cy.value - v * scale.value);
	return `M${fixed(x(front))} ${y(root)} L${fixed(x(front + d.finSweep))} ${y(tip)} L${fixed(x(front + d.finSweep + d.finTip))} ${y(tip)} L${fixed(x(length.value))} ${y(root)} Z`;
}

const backFins = computed(() => finSides.value.map(k => finPath(radius.value * k, upper.value * k)));
/** 4 枚のとき、こちらを向いた 1 枚（端から見るので線になる） */
const frontFin = computed(() => props.design.finCount === 4 ? finPath(0.6, -0.6) : null);

const label = computed(() => {
	const b = props.build;
	return b == null
		? i18n.ts._mech._modelRocket.figure
		: i18n.tsx._mech._modelRocket.figureLabel({ l: length.value.toFixed(0), cg: (b.launch.x * 1000).toFixed(0), cp: (b.cp * 1000).toFixed(0) });
});
</script>

<style module lang="scss">
.root {
	display: block;
	width: 100%;
	max-width: 640px;
	margin: 0 auto;
}

.body {
	fill: var(--MI_THEME-buttonBg);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
	stroke-linejoin: round;
}

.nose {
	fill: var(--MI_THEME-accentedBg);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.5;
	stroke-linejoin: round;
}

.fin {
	fill: var(--MI_THEME-accentedBg);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.5;
	stroke-linejoin: round;
}

.engine {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	stroke-dasharray: 3 2;
	opacity: 0.6;
}

.axis {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.75;
	stroke-dasharray: 8 3 2 3;
	opacity: 0.45;
}

.cg {
	fill: var(--MI_THEME-error);
	stroke: var(--MI_THEME-panel);
	stroke-width: 1.5;
}

.burnout {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-error);
	stroke-width: 2;
}

.cp {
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
