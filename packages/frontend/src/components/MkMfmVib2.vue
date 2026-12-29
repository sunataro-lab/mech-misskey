<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[vib2 m1=1 k1=100 m2=0.1 k2=10]: 2 自由度のばね・質量の固有モード（押して動かす）と、動吸振器の効き（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="vib2" :pendingHeight="params != null ? 360 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && view.modes != null">
		<svg ref="sceneEl" :class="$style.scene" :viewBox="`0 0 ${W} ${SCENE_H}`" role="img" :aria-label="i18n.tsx._mech._vib2.modeLabel({ n: mode + 1 })">
			<line :class="$style.wall" x1="8" x2="8" y1="10" :y2="SCENE_H - 10"/>
			<line :class="$style.ground" x1="8" :x2="W - 4" :y1="SCENE_H - 10" :y2="SCENE_H - 10"/>
			<path :class="$style.spring" :d="spring(8, pos1)"/>
			<path :class="$style.spring" :d="spring(pos1 + BOX1, pos2)"/>
			<rect :class="$style.mass" :x="pos1" :y="SCENE_H - 10 - BOX1" :width="BOX1" :height="BOX1" rx="2"/>
			<rect :class="$style.absorber" :x="pos2" :y="SCENE_H - 10 - BOX2" :width="BOX2" :height="BOX2" rx="2"/>
			<text :class="$style.label" :x="pos1 + BOX1 / 2" :y="SCENE_H - 10 - BOX1 / 2 + 3" text-anchor="middle">m1</text>
			<text :class="$style.label" :x="pos2 + BOX2 / 2" :y="SCENE_H - 10 - BOX2 / 2 + 3" text-anchor="middle">m2</text>
		</svg>
		<MkMfmPlayBar :playing="playing" :disabled="elapsed >= MAX_TIME" @toggle="toggle" @reset="reset">
			<span :class="$style.group" role="group" :aria-label="i18n.ts._mech._viewSwitch">
				<button v-for="(_, i) in view.modes" :key="i" class="_button" :class="[$style.modeButton, mode === i ? $style.active : null]" type="button" :aria-pressed="mode === i" @keydown.enter.stop @click="mode = i">{{ i18n.tsx._mech._vib2.modeLabel({ n: i + 1 }) }}</button>
			</span>
		</MkMfmPlayBar>
		<MkMfmPlot
			:xRange="view.xRange"
			:yRange="Y_RANGE"
			:xTicks="view.xTicks"
			:yTicks="Y_TICKS"
			:series="[{ points: view.without, muted: true }, { points: view.with }]"
			:markers="view.modes.map(m => [m.w, 0] as [number, number])"
			xLabel="ω rad/s"
			yLabel="|X1|k1/F"
			:ariaLabel="i18n.ts._mech._vib2.response"
		/>
		<span :class="$style.info">
			<span v-for="(m, i) in view.modes" :key="i">{{ i18n.tsx._mech._vib2.modeLabel({ n: i + 1 }) }}: ω = {{ fmt(m.w) }} rad/s{{ i18n.ts._mech._punct.sep }}x1 : x2 = {{ fmt(m.shape[0], 3) }} : {{ fmt(m.shape[1], 3) }}</span>
			<span>μ = m2/m1 = {{ fmt(view.dh.mu) }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._vib2.tuning }} ω2/ω1 = {{ fmt(view.tuning) }}</span>
			<span>{{ i18n.ts._mech._vib2.optimal }}: k2 = {{ fmt(view.dh.k2Opt) }} N/m{{ i18n.ts._mech._punct.sep }}c2 = {{ fmt(view.dh.c2Opt) }} N·s/m{{ i18n.ts._mech._punct.open }}ζ2 = c2/(2√(k2·m2)) = {{ fmt(view.dh.zetaOpt) }}{{ i18n.ts._mech._punct.close }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._vib2.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmPlayBar from '@/components/MkMfmPlayBar.vue';
import { denHartog, parseVib2, vib1Response, vib2Modes, vib2Response } from '@/utility/vibration.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { linspace } from '@/utility/mech-args.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（m1= k1= c1= m2= k2= c2=） */
	source: string;
}>();

const W = 300;
const SCENE_H = 70;
const BOX1 = 30;
const BOX2 = 20;
/** 静止したときの位置と、振れの大きさ（viewBox の単位） */
const REST1 = 110;
const REST2 = 220;
const AMP = 18;
/** 1 周期を何秒で見せるか（ゆっくり見せる） */
const PERIOD = 1.5;
const MAX_TIME = 60;
// 縦軸（10 の何乗か）
const Y_RANGE: [number, number] = [-2, 2];
const Y_TICKS = [-2, -1, 0, 1, 2].map(e => ({ v: e, label: e === 0 ? '1' : `1e${e}` }));

const seen = ref(false);
const params = parseVib2(props.source);
const mode = ref(0);
const phase = ref(0);
// 動かした時間。上限で止まったら「動かす」を押せなくし、「初めから」で戻す
const elapsed = ref(0);

const view = computed(() => {
	const bad = { error: i18n.ts._mech._vib2.invalid, title: '', modes: null, with: [], without: [], xRange: [0, 1] as [number, number], xTicks: [], dh: null, tuning: 0 };
	if (params == null) return bad;
	try {
		const modes = vib2Modes(params);
		if (modes.some(m => !Number.isFinite(m.w) || !Number.isFinite(m.shape[0]) || !Number.isFinite(m.shape[1]))) return bad;
		const xRange = niceRange(0, modes[modes.length - 1].w * 1.6);
		const ws = linspace(xRange[0], xRange[1], 300);
		const log = (v: number) => Math.log10(Math.min(Math.max(v, 1e-3), 1e3));
		return {
			error: null,
			title: i18n.ts._mech._vib2.title,
			modes,
			with: ws.map(w => [w, log(vib2Response(params, w))] as [number, number]),
			without: ws.map(w => [w, log(vib1Response(params, w))] as [number, number]),
			xRange,
			xTicks: niceTicks(xRange[0], xRange[1], 5),
			dh: denHartog(params),
			tuning: Math.sqrt(params.k2 / params.m2) / Math.sqrt(params.k1 / params.m1),
		};
	} catch {
		return bad;
	}
});

const pos1 = computed(() => REST1 + AMP * (view.value.modes?.[mode.value].shape[0] ?? 0) * Math.sin(phase.value));
const pos2 = computed(() => REST2 + AMP * (view.value.modes?.[mode.value].shape[1] ?? 0) * Math.sin(phase.value));

/** x1 から x2 までのばね（ジグザグ）の線 */
function spring(x1: number, x2: number): string {
	const y = SCENE_H - 10 - BOX2 / 2;
	const n = 8;
	const len = x2 - x1;
	let d = `M${x1.toFixed(1)},${y}`;
	for (let i = 1; i < n; i++) d += `L${(x1 + len * i / n).toFixed(1)},${y + (i % 2 === 0 ? -5 : 5)}`;
	return `${d}L${x2.toFixed(1)},${y}`;
}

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

.wall, .ground {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
	opacity: 0.6;
}

.spring {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
}

.mass {
	fill: color(from var(--MI_THEME-fg) srgb r g b / 0.12);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
}

.absorber {
	fill: color(from var(--MI_THEME-accent) srgb r g b / 0.25);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1;
}

.label {
	fill: var(--MI_THEME-fg);
	font-size: 8px;
}

// 折り返しは再生のボタンと同じ並びのまま
.group {
	display: contents;
}

.modeButton {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.active {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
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
