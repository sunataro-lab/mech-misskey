<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[flow cylinder U=1 R=1 G=4]: 2 次元のポテンシャル流れ（一様流・わき出し・吸い込み・渦・二重わき出し）の流線とよどみ点（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="flow" :pendingHeight="parsedOk ? 260 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.f != null">
		<svg :class="$style.scene" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="i18n.ts._mech._flow.scene">
			<rect :class="$style.frame" x="0" y="0" :width="W" :height="H"/>
			<line :class="$style.axis" x1="0" :x2="W" :y1="H / 2" :y2="H / 2"/>
			<line :class="$style.axis" :x1="W / 2" :x2="W / 2" y1="0" :y2="H"/>
			<path v-for="(d, i) in view.paths" :key="i" :class="$style.line" :d="d"/>
			<circle v-if="view.f.R != null" :class="$style.body" :cx="sx(0)" :cy="sy(0)" :r="view.f.R * view.scale"/>
			<template v-for="(e, i) in view.f.elements" :key="`e${i}`">
				<circle v-if="e.kind === 'source'" :class="e.m > 0 ? $style.source : $style.sink" :cx="sx(e.x)" :cy="sy(e.y)" r="3.5"/>
				<circle v-else-if="e.kind === 'vortex' && view.f.preset !== 'cylinder'" :class="$style.vortex" :cx="sx(e.x)" :cy="sy(e.y)" r="4"/>
				<circle v-else-if="e.kind === 'doublet' && view.f.preset !== 'cylinder'" :class="$style.doublet" :cx="sx(e.x)" :cy="sy(e.y)" r="3"/>
			</template>
			<circle v-for="(p, i) in view.stag" :key="`s${i}`" :class="$style.stag" :cx="sx(p[0])" :cy="sy(p[1])" r="3"/>
			<g v-if="view.f.U !== 0" :transform="`translate(14 14) rotate(${-view.f.alpha * 180 / Math.PI + (view.f.U < 0 ? 180 : 0)})`">
				<line :class="$style.arrow" x1="-9" x2="9" y1="0" y2="0"/>
				<path :class="$style.arrowHead" d="M9,0 L4,-3 L4,3 Z"/>
			</g>
		</svg>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._flow.stagnation }}: {{ view.stag.length === 0 ? i18n.ts._mech._flow.none : view.stag.map(([x, y]) => `(${fmt(x, 3)}, ${fmt(y, 3)})`).join(' ') }}</span>
			<span v-if="view.lift != null">{{ i18n.ts._mech._flow.lift }}: L′/ρ = −U·Γ = {{ fmt(view.lift) }}</span>
			<span v-if="view.lift != null" :class="$style.note">{{ i18n.ts._mech._flow.liftNote }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._flow.legend }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._flow.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { cylinderLift, parseFlow, stagnationPoints, streamlines } from '@/utility/fluid.js';
import type { PotentialFlow } from '@/utility/fluid.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（cylinder / rankine / halfbody と U= R= G= m= a= alpha= w=、または source= sink= vortex= doublet=） */
	source: string;
}>();

// 絵の大きさ（viewBox の単位）。縦は横の 2/3
const W = 300;
const H = 200;

const seen = ref(false);
const parsedOk = computed(() => parseFlow(props.source) != null);

const view = computed((): { error: string | null; title: string; f: PotentialFlow | null; scale: number; paths: string[]; stag: [number, number][]; lift: number | null } => {
	const bad = { error: i18n.ts._mech._flow.invalid, title: '', f: null, scale: 1, paths: [], stag: [], lift: null };
	const f = parseFlow(props.source);
	if (f == null) return bad;
	let lines: [number, number][][];
	let stag: [number, number][];
	try {
		lines = streamlines(f);
		stag = stagnationPoints(f);
	} catch {
		return bad;
	}
	const scale = W / 2 / f.w;
	const toX = (x: number) => W / 2 + x * scale;
	const toY = (y: number) => H / 2 - y * scale;
	const paths = lines.map(l => l.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y)).map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${toX(x).toFixed(1)},${toY(y).toFixed(1)}`).join('')).filter(d => d !== '');
	const vortex = f.elements.find(e => e.kind === 'vortex');
	const title = f.preset != null ? i18n.ts._mech._flow[f.preset] : i18n.tsx._mech._flow.custom({ n: f.elements.length });
	return {
		error: null,
		title,
		f,
		scale,
		paths,
		stag,
		lift: f.preset === 'cylinder' && vortex != null && vortex.kind === 'vortex' ? cylinderLift(f.U, vortex.gamma) : null,
	};
});

function sx(x: number): number {
	return W / 2 + x * view.value.scale;
}

function sy(y: number): number {
	return H / 2 - y * view.value.scale;
}
</script>

<style module lang="scss">
.scene {
	width: 100%;
	height: auto;
}

.frame {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 1;
}

.axis {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.5;
	opacity: 0.2;
}

.line {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1;
	opacity: 0.8;
}

.body {
	fill: color(from var(--MI_THEME-fg) srgb r g b / 0.15);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
}

.source {
	fill: var(--MI_THEME-warn);
}

.sink {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-warn);
	stroke-width: 1.5;
}

.vortex {
	fill: none;
	stroke: var(--MI_THEME-success);
	stroke-width: 1.5;
	stroke-dasharray: 3 2;
}

.doublet {
	fill: var(--MI_THEME-fg);
}

.stag {
	fill: var(--MI_THEME-error);
}

.arrow {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
	opacity: 0.7;
}

.arrowHead {
	fill: var(--MI_THEME-fg);
	opacity: 0.7;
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
