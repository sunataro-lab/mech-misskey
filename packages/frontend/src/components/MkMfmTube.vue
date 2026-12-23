<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[tube open L=0.5 n=3 T=20]: 管の共鳴周波数と、定在波の圧力・粒子の変位の形（押して動かす）（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="tube" :pendingHeight="input != null ? 380 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<svg ref="sceneEl" :class="$style.scene" :viewBox="`0 0 ${W} ${SCENE_H}`" role="img" :aria-label="i18n.tsx._mech._tube.sceneLabel({ n: input.n })">
			<line :class="$style.wall" :x1="X0" :x2="X1" :y1="MID - HALF" :y2="MID - HALF"/>
			<line :class="$style.wall" :x1="X0" :x2="X1" :y1="MID + HALF" :y2="MID + HALF"/>
			<line v-if="input.kind === 'closed'" :class="$style.end" :x1="X0" :x2="X0" :y1="MID - HALF" :y2="MID + HALF"/>
			<path :class="$style.pressure" :d="pressurePath"/>
			<circle v-for="(d, i) in dots" :key="i" :class="$style.dot" :cx="d[0]" :cy="d[1]" r="1.6"/>
		</svg>
		<MkMfmPlayBar :playing="playing" :disabled="elapsed >= MAX_TIME" @toggle="toggle" @reset="reset"/>
		<MkMfmPlot :xRange="[0, input.L]" :yRange="[-1.1, 1.1]" :xTicks="view.xTicks" :yTicks="Y_TICKS" :series="[{ points: view.xi, muted: true }, { points: view.p }]" xLabel="x m" :yLabel="i18n.ts._mech._tube.amplitude" :ariaLabel="i18n.ts._mech._tube.plot"/>
		<span :class="$style.info">
			<span><b>f{{ input.kind === 'closed' ? 2 * input.n - 1 : input.n }} = {{ fmt(view.r.f) }} Hz{{ i18n.ts._mech._punct.sep }}λ = {{ fmt(view.r.lambda, 3) }} m</b></span>
			<span>{{ i18n.ts._mech._tube.series }}: {{ view.r.freqs.slice(0, 6).map(f => fmt(f)).join(i18n.ts._mech._punct.sep) }} Hz</span>
			<span>c = {{ fmt(view.r.c) }} m/s{{ i18n.ts._mech._punct.open }}{{ fmt(input.T) }} ℃{{ i18n.ts._mech._punct.close }}<template v-if="input.d != null">{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._tube.endCorrection }} {{ fmt(view.r.delta * 1000, 3) }} mm{{ i18n.ts._mech._punct.sep }}L' = {{ fmt(view.r.Leff, 4) }} m</template></span>
			<span v-if="view.r.thick" :class="$style.warn">{{ i18n.ts._mech._tube.thick }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._tube.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmPlayBar from '@/components/MkMfmPlayBar.vue';
import { parseTube, solveTube, tubeShape } from '@/utility/acoustics.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { linspace } from '@/utility/mech-args.js';
import { niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（open か closed、L= n= T= d=） */
	source: string;
}>();

const W = 300;
const SCENE_H = 80;
const X0 = 16;
const X1 = 284;
const MID = 40;
const HALF = 26;
/** 圧力の線の振れ（viewBox の単位） */
const P_AMP = 20;
/** 粒子の振れ（viewBox の単位） */
const XI_AMP = 6;
/** 1 周期を何秒で見せるか（本当の周波数より遅く見せる） */
const PERIOD = 1.5;
const MAX_TIME = 60;
const Y_TICKS = [-1, 0, 1].map(v => ({ v, label: String(v) }));
/** 粒子の並び（横の数と縦の段） */
const DOT_COLS = 28;
const DOT_ROWS = [MID - 16, MID, MID + 16];

const seen = ref(false);
const input = parseTube(props.source);
const phase = ref(0);
const elapsed = ref(0);

const view = computed(() => {
	const none = { r: null, title: '', p: [] as [number, number][], xi: [] as [number, number][], xTicks: [] as { v: number; label: string }[] };
	if (input == null) return { ...none, error: i18n.ts._mech._tube.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveTube(input);
	if (!Number.isFinite(r.f) || !Number.isFinite(r.Leff)) return { ...none, error: i18n.ts._mech._tube.invalid };
	const xs = linspace(0, input.L, Math.max(120, input.n * 16));
	return {
		error: null,
		r,
		title: i18n.ts._mech._tube[input.kind === 'open' ? 'titleOpen' : 'titleClosed'],
		p: xs.map(x => [x, tubeShape(input, r, x).p] as [number, number]),
		xi: xs.map(x => [x, tubeShape(input, r, x).xi] as [number, number]),
		xTicks: niceTicks(0, input.L, 5),
	};
});

/** 管の中の位置 x [m] を viewBox の横の位置に */
function sx(x: number): number {
	return X0 + (X1 - X0) * x / (input?.L ?? 1);
}

const pressurePath = computed(() => {
	const r = view.value.r;
	if (input == null || r == null) return '';
	const c = Math.cos(phase.value);
	return linspace(0, input.L, Math.max(80, input.n * 12)).map((x, i) => `${i === 0 ? 'M' : 'L'}${sx(x).toFixed(1)},${(MID - P_AMP * c * tubeShape(input, r, x).p).toFixed(1)}`).join('');
});

const dots = computed(() => {
	const r = view.value.r;
	if (input == null || r == null) return [];
	const s = Math.sin(phase.value);
	const out: [number, number][] = [];
	for (const y of DOT_ROWS) {
		for (let i = 0; i < DOT_COLS; i++) {
			const x = input.L * (i + 0.5) / DOT_COLS;
			out.push([sx(x) + XI_AMP * s * tubeShape(input, r, x).xi, y]);
		}
	}
	return out;
});

const sceneEl = useTemplateRef('sceneEl');
const { playing, toggle, pause } = usePlayLoop(sceneEl, (dt) => {
	phase.value = (phase.value + dt * 2 * Math.PI / PERIOD) % (2 * Math.PI);
	elapsed.value += dt;
	return elapsed.value < MAX_TIME;
});

function reset() {
	pause();
	phase.value = 0;
	elapsed.value = 0;
}
</script>

<style module lang="scss">
.scene {
	width: 100%;
	height: auto;
}

.wall {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
	opacity: 0.6;
}

.end {
	stroke: var(--MI_THEME-fg);
	stroke-width: 4;
	opacity: 0.6;
}

.pressure {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.5;
}

.dot {
	fill: var(--MI_THEME-fg);
	opacity: 0.6;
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

.warn {
	color: var(--MI_THEME-warn);
}
</style>
