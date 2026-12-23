<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[beam simple L=6 P=10@2 w=2]: はりの曲げ。せん断力図・曲げモーメント図・たわみを描く（Mech-Misskey で追加。mech.5） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="beam" :pendingHeight="parsedOk ? 740 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.p != null && view.r != null && view.shearAxes != null && view.momentAxes != null && view.deflAxes != null">
		<svg :class="$style.beam" viewBox="0 0 300 54" role="img" :aria-label="view.title">
			<line :class="$style.bar" :x1="X(0)" :x2="X(view.p.length)" y1="30" y2="30"/>
			<!-- 支え -->
			<template v-for="(s, i) in view.supports" :key="`s${i}`">
				<template v-if="s.kind === 'fixed'">
					<line :class="$style.wall" :x1="X(s.x)" :x2="X(s.x)" y1="18" y2="42"/>
					<line v-for="k in 4" :key="k" :class="$style.hatch" :x1="X(s.x)" :x2="X(s.x) + (s.x === 0 ? -5 : 5)" :y1="16 + k * 6" :y2="20 + k * 6"/>
				</template>
				<polygon v-else :class="$style.pin" :points="`${X(s.x)},31 ${X(s.x) - 6},41 ${X(s.x) + 6},41`"/>
			</template>
			<!-- 分布荷重 -->
			<g v-for="(d, i) in view.p.distributed" :key="`d${i}`">
				<rect :class="$style.dist" :x="X(d.x0)" :width="Math.max(1, X(d.x1) - X(d.x0))" :y="d.w >= 0 ? 18 : 30" height="12"/>
			</g>
			<!-- 集中荷重 -->
			<g v-for="(pt, i) in view.p.points" :key="`p${i}`" :class="$style.load">
				<line :x1="X(pt.x)" :x2="X(pt.x)" :y1="pt.p >= 0 ? 4 : 56 - 4" :y2="pt.p >= 0 ? 27 : 33"/>
				<polygon :points="pt.p >= 0 ? `${X(pt.x)},29 ${X(pt.x) - 3},22 ${X(pt.x) + 3},22` : `${X(pt.x)},31 ${X(pt.x) - 3},38 ${X(pt.x) + 3},38`"/>
			</g>
			<!-- モーメント荷重 -->
			<g v-for="(m, i) in view.p.moments" :key="`m${i}`" :class="$style.load">
				<path :class="$style.arc" :d="`M ${X(m.x) + 7} 30 A 7 7 0 1 ${m.m >= 0 ? 0 : 1} ${X(m.x) - 7} 30`"/>
			</g>
		</svg>
		<span :class="$style.label">{{ i18n.ts._mech._beam.shear }} [kN]</span>
		<MkMfmPlot v-bind="view.shearAxes" :series="[{ points: view.r.shear }]" :hlines="[0]" :ariaLabel="i18n.ts._mech._beam.shear"/>
		<span :class="$style.label">{{ i18n.ts._mech._beam.moment }} [kN·m]</span>
		<MkMfmPlot v-bind="view.momentAxes" :series="[{ points: view.r.moment }]" :hlines="[0]" :markers="[[view.r.maxMoment.x, view.r.maxMoment.v]]" :ariaLabel="i18n.ts._mech._beam.moment"/>
		<span :class="$style.label">{{ i18n.ts._mech._beam.deflection }} [{{ view.p.ei != null ? 'mm' : 'kN·m³ / EI' }}]</span>
		<MkMfmPlot v-bind="view.deflAxes" :series="[{ points: view.r.deflection }]" :hlines="[0]" :markers="[[view.r.maxDeflection.x, view.r.maxDeflection.v]]" :ariaLabel="i18n.ts._mech._beam.deflection"/>
		<span :class="$style.info">
			<span v-for="(re, i) in view.r.reactions" :key="`r${i}`">{{ i18n.tsx._mech._beam.reaction({ x: fmt(re.x) }) }}: R = {{ fmt(re.force) }} kN<template v-if="re.moment != null">, M = {{ fmt(re.moment) }} kN·m</template></span>
			<span>{{ i18n.ts._mech._beam.maxMoment }}: {{ fmt(view.r.maxMoment.v) }} kN·m (x = {{ fmt(view.r.maxMoment.x) }} m)</span>
			<span>{{ i18n.ts._mech._beam.maxShear }}: {{ fmt(view.r.maxShear.v) }} kN</span>
			<span>{{ i18n.ts._mech._beam.maxDeflection }}: {{ view.p.ei != null ? `${fmt(view.r.maxDeflection.v)} mm` : `${fmt(view.r.maxDeflection.v)} kN·m³ / EI` }} (x = {{ fmt(view.r.maxDeflection.x) }} m)</span>
			<span :class="$style.note">{{ view.r.indeterminate ? i18n.ts._mech._beam.indeterminate : i18n.ts._mech._beam.determinate }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { BEAM_MIN_SPACING, BeamSpacingError, parseBeam, solveBeam } from '@/utility/beam.js';
import type { BeamParams, BeamResult } from '@/utility/beam.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（simple L=6 P=10@2 w=2） */
	source: string;
}>();

// 見えてから計算する（画面に近づくまで view を読まない）
const seen = ref(false);
// 引数を読めるか（軽い）。読めないものは見えたとたん 1 行のエラーに縮むので、高い場所取りにしない
const parsedOk = computed(() => parseBeam(props.source) != null);

const view = computed((): {
	error: string | null;
	title: string;
	p: BeamParams | null;
	r: BeamResult | null;
	supports: { x: number; kind: 'fixed' | 'pin' }[];
	shearAxes: PlotAxes | null;
	momentAxes: PlotAxes | null;
	deflAxes: PlotAxes | null;
} => {
	const empty = { title: '', p: null, r: null, supports: [], shearAxes: null, momentAxes: null, deflAxes: null };
	const p = parseBeam(props.source);
	if (p == null) return { error: i18n.ts._mech._beam.invalid, ...empty };
	let r: BeamResult;
	try {
		r = solveBeam(p);
	} catch (err) {
		return { error: err instanceof BeamSpacingError ? i18n.tsx._mech._beam.tooClose({ d: fmt(p.length * BEAM_MIN_SPACING) }) : i18n.ts._mech._beam.unstable, ...empty };
	}
	const supports: { x: number; kind: 'fixed' | 'pin' }[] =
		p.support === 'cantilever' ? [{ x: 0, kind: 'fixed' }]
		: p.support === 'simple' ? [{ x: p.at[0], kind: 'pin' }, { x: p.at[1], kind: 'pin' }]
		: p.support === 'fixed' ? [{ x: 0, kind: 'fixed' }, { x: p.length, kind: 'fixed' }]
		: [{ x: 0, kind: 'fixed' }, { x: p.length, kind: 'pin' }];
	const xRange: [number, number] = [0, p.length];
	return {
		error: null,
		title: `${i18n.ts._mech._beam.supports[p.support]}, L = ${fmt(p.length)} m`,
		p,
		r,
		supports,
		shearAxes: axesOf([r.shear], { zero: true, xRange }),
		momentAxes: axesOf([r.moment], { zero: true, xRange }),
		deflAxes: axesOf([r.deflection], { zero: true, xRange }),
	};
});

/** はりの図の x（両端に余白） */
function X(x: number): number {
	const L = view.value.p?.length ?? 1;
	return 20 + x / L * 260;
}
</script>

<style module lang="scss">
.beam {
	width: 100%;
	height: auto;
}

.bar {
	stroke: var(--MI_THEME-fg);
	stroke-width: 3;
}

.wall {
	stroke: var(--MI_THEME-fg);
	stroke-width: 2;
}

.hatch {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	opacity: 0.6;
}

.pin {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.2;
}

.dist {
	fill: color(from var(--MI_THEME-accent) srgb r g b / 0.25);
	stroke: var(--MI_THEME-accent);
	stroke-width: 0.8;
}

.load {
	stroke: var(--MI_THEME-accent);
	fill: var(--MI_THEME-accent);
	stroke-width: 1.5;
}

.arc {
	fill: none;
}

.label {
	font-size: 75%;
	opacity: 0.75;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-family: initial;
	opacity: 0.7;
}
</style>
