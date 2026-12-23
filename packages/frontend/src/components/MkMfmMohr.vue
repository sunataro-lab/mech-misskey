<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[mohr sx=80 sy=-20 txy=30]: 平面応力のモールの応力円と、主応力・最大せん断応力・主軸の向き（Mech-Misskey で追加。mech.5） -->
<template>
<MkMfmMechCard :source="source" name="mohr" :error="view.error" :title="view.title">
	<template v-if="view.r != null && view.p != null">
		<svg :class="$style.svg" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="view.title">
			<!-- 軸（τ は下向きが正） -->
			<line :class="$style.axis" :x1="0" :x2="W" :y1="cy" :y2="cy"/>
			<line :class="$style.axis" :x1="sx(0)" :x2="sx(0)" y1="0" :y2="H"/>
			<text :class="$style.axisLabel" :x="W - 2" :y="cy - 3" text-anchor="end">σ</text>
			<text :class="$style.axisLabel" :x="sx(0) + 3" :y="H - 3">τ</text>
			<circle :class="$style.circle" :cx="sx(view.r.center)" :cy="cy" :r="view.r.radius * k"/>
			<!-- X 面 (σx, τxy) と Y 面 (σy, −τxy) を結ぶ直径 -->
			<line :class="$style.diameter" :x1="sx(view.p.sx)" :y1="ty(view.p.txy)" :x2="sx(view.p.sy)" :y2="ty(-view.p.txy)"/>
			<circle :class="$style.point" :cx="sx(view.p.sx)" :cy="ty(view.p.txy)" r="2.5"/>
			<circle :class="$style.point" :cx="sx(view.p.sy)" :cy="ty(-view.p.txy)" r="2.5"/>
			<text :class="$style.ptLabel" :x="sx(view.p.sx) + 4" :y="ty(view.p.txy) + (view.p.txy >= 0 ? 10 : -4)">X</text>
			<text :class="$style.ptLabel" :x="sx(view.p.sy) + 4" :y="ty(-view.p.txy) + (view.p.txy >= 0 ? -4 : 10)">Y</text>
			<circle :class="$style.principal" :cx="sx(view.r.s1)" :cy="cy" r="2.5"/>
			<circle :class="$style.principal" :cx="sx(view.r.s2)" :cy="cy" r="2.5"/>
			<text :class="$style.ptLabel" :x="sx(view.r.s1) + 3" :y="cy - 4">σ1</text>
			<text :class="$style.ptLabel" :x="sx(view.r.s2) - 3" :y="cy - 4" text-anchor="end">σ2</text>
		</svg>
		<span :class="$style.info">
			<span>σ1 = {{ fmt(view.r.s1) }} {{ view.p.unit }}, σ2 = {{ fmt(view.r.s2) }} {{ view.p.unit }}</span>
			<span>τmax = {{ fmt(view.r.tauMax) }} {{ view.p.unit }}{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._mohr.inPlane }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._mohr.center }} {{ fmt(view.r.center) }}{{ i18n.ts._mech._punct.close }}</span>
			<span>θp = {{ fmt(view.r.thetaP) }}°{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._mohr.principalAngle }}{{ i18n.ts._mech._punct.close }}</span>
			<span>θs = {{ fmt(view.r.thetaS) }}°{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._mohr.shearAngle }}{{ i18n.ts._mech._punct.close }}</span>
			<span>σvM = {{ fmt(view.r.mises) }} {{ view.p.unit }}{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._mohr.mises }}{{ i18n.ts._mech._punct.close }}</span>
		</span>
		<span :class="$style.note">{{ i18n.ts._mech._mohr.convention }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._mohr.tauNote }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { mohr, parseMohr } from '@/utility/mohr.js';
import type { MohrParams, MohrResult } from '@/utility/mohr.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（sx=80 sy=-20 txy=30） */
	source: string;
}>();

const W = 300;
const H = 160;
const cy = H / 2;

const view = computed((): { error: string | null; title: string; p: MohrParams | null; r: MohrResult | null } => {
	const p = parseMohr(props.source);
	if (p == null) return { error: i18n.ts._mech._mohr.invalid, title: '', p: null, r: null };
	return { error: null, title: `σx = ${fmt(p.sx)}, σy = ${fmt(p.sy)}, τxy = ${fmt(p.txy)} ${p.unit}`, p, r: mohr(p) };
});

// 円と原点が入るように縮尺を決める
const frame = computed(() => {
	const r = view.value.r;
	if (r == null) return { k: 1, lo: -1 };
	const lo = Math.min(0, r.s2);
	const hi = Math.max(0, r.s1);
	const span = Math.max(hi - lo, 2 * r.radius, 1e-9);
	const k = Math.min((W - 30) / span, (H - 20) / Math.max(2 * r.radius, span * 0.3));
	const mid = (lo + hi) / 2;
	return { k, lo: mid - (W / 2) / k };
});

const k = computed(() => frame.value.k);

function sx(v: number): number {
	return (v - frame.value.lo) * frame.value.k;
}

function ty(t: number): number {
	return cy + t * frame.value.k;
}
</script>

<style module lang="scss">
.svg {
	width: 100%;
	height: auto;
}

.axis {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	opacity: 0.5;
}

.axisLabel {
	font-size: 10px;
	fill: var(--MI_THEME-fg);
	opacity: 0.7;
}

.circle {
	fill: color(from var(--MI_THEME-accent) srgb r g b / 0.08);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.5;
}

.diameter {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	stroke-dasharray: 3 2;
}

.point {
	fill: var(--MI_THEME-fg);
}

.principal {
	fill: var(--MI_THEME-accent);
}

.ptLabel {
	font-size: 9px;
	fill: var(--MI_THEME-fg);
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
