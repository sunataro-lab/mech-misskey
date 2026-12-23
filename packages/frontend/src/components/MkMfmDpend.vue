<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[dpend th1=120 th2=-10 d=0.01]: 二重振り子 2 つを、初めの角度を少しだけ変えて同時に動かす（カオス）（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="dpend" :pendingHeight="params != null ? 300 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && view.error == null">
		<svg ref="sceneEl" :class="$style.scene" :viewBox="`0 0 ${W} ${SCENE_H}`" role="img" :aria-label="i18n.ts._mech._dpend.scene">
			<polyline :class="$style.trailB" :points="trailB"/>
			<polyline :class="$style.trailA" :points="trailA"/>
			<template v-for="(arm, i) in arms" :key="i">
				<line :class="i === 0 ? $style.rodA : $style.rodB" :x1="CX" :y1="CY" :x2="arm.p1[0]" :y2="arm.p1[1]"/>
				<line :class="i === 0 ? $style.rodA : $style.rodB" :x1="arm.p1[0]" :y1="arm.p1[1]" :x2="arm.p2[0]" :y2="arm.p2[1]"/>
				<circle :class="i === 0 ? $style.bobA : $style.bobB" :cx="arm.p1[0]" :cy="arm.p1[1]" r="4"/>
				<circle :class="i === 0 ? $style.bobA : $style.bobB" :cx="arm.p2[0]" :cy="arm.p2[1]" r="4"/>
			</template>
			<circle :class="$style.pivot" :cx="CX" :cy="CY" r="2.5"/>
		</svg>
		<MkMfmPlayBar :playing="playing" :disabled="elapsed >= MAX_TIME" @toggle="toggle" @reset="reset"/>
		<span :class="$style.info">
			<span>t = {{ slow ? fmt(time, 3) : time.toFixed(1) }} s{{ i18n.ts._mech._punct.sep }}Δθ2 = {{ fmt(diffDeg, 3) }}°</span>
			<span>{{ i18n.ts._mech._dpend.energy }}: {{ fmt(drift, 2) }} %</span>
			<span :class="$style.note">{{ i18n.tsx._mech._dpend.legend({ d: fmt(params.d) }) }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, useTemplateRef } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlayBar from '@/components/MkMfmPlayBar.vue';
import { dpendStepSize, energyDPend, energyDrift, initialDPend, parseDPend, stepDPend, tipDPend } from '@/utility/double-pendulum.js';
import type { DPendState } from '@/utility/double-pendulum.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（th1= th2= d= l1= l2= m1= m2= g=） */
	source: string;
}>();

const W = 300;
const SCENE_H = 200;
const CX = W / 2;
const CY = SCENE_H / 2;
/** 腕 2 本の長さの和を何 px にするか */
const REACH = 90;
/** 1 コマで計算するステップの上限。とても短い腕などで超えるときは、粗くせずにゆっくり動かす */
const MAX_STEPS = 400;
/** 止めるまでの動かした時間 [s] と、軌跡に残す点の数 */
const MAX_TIME = 60;
const TRAIL = 240;

const seen = ref(false);
const params = parseDPend(props.source);
const stepSize = params != null ? dpendStepSize(params) : 1;
/** 上限にかかって、実際の時間よりゆっくり動く（時刻は桁を細かく出す） */
const slow = MAX_STEPS * stepSize < 1 / 60;
const scale = params != null ? REACH / (params.l1 + params.l2) : 1;

const stateA = shallowRef<DPendState>(params != null ? initialDPend(params) : [0, 0, 0, 0]);
const stateB = shallowRef<DPendState>(params != null ? initialDPend(params, params.d) : [0, 0, 0, 0]);
/** 振り子の時刻 [s] と、動かした時間 [s] */
const time = ref(0);
const elapsed = ref(0);
/** ステップに満たない残りの時間 [s] */
let rest = 0;
const pathA = shallowRef<[number, number][]>([]);
const pathB = shallowRef<[number, number][]>([]);
const e0 = params != null ? energyDPend(params, stateA.value) : 0;

const view = computed(() => {
	if (params == null) return { error: i18n.ts._mech._dpend.invalid, title: '' };
	if (!Number.isFinite(e0)) return { error: i18n.ts._mech._dpend.invalid, title: '' };
	return { error: null, title: i18n.tsx._mech._dpend.title({ th1: fmt(params.th1), th2: fmt(params.th2) }) };
});

function toScreen([x, y]: [number, number]): [number, number] {
	return [CX + x * scale, CY - y * scale];
}

const arms = computed(() => params == null ? [] : [stateA.value, stateB.value].map(s => {
	const { p1, p2 } = tipDPend(params, s);
	return { p1: toScreen(p1), p2: toScreen(p2) };
}));
const trailA = computed(() => pathA.value.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
const trailB = computed(() => pathB.value.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
const diffDeg = computed(() => Math.abs(stateA.value[1] - stateB.value[1]) * 180 / Math.PI);
const drift = computed(() => params == null ? 0 : energyDrift(params, energyDPend(params, stateA.value), e0) * 100);

const sceneEl = useTemplateRef('sceneEl');
const { playing, toggle, pause } = usePlayLoop(sceneEl, (dt) => {
	if (params == null) return false;
	let a = stateA.value;
	let b = stateB.value;
	rest += dt;
	const steps = Math.min(MAX_STEPS, Math.floor(rest / stepSize));
	rest = steps === MAX_STEPS ? 0 : rest - steps * stepSize;
	elapsed.value += dt;
	if (steps === 0) return elapsed.value < MAX_TIME;
	for (let i = 0; i < steps; i++) {
		a = stepDPend(params, a, stepSize);
		b = stepDPend(params, b, stepSize);
	}
	if (!a.every(Number.isFinite) || !b.every(Number.isFinite)) return false;
	stateA.value = a;
	stateB.value = b;
	time.value += steps * stepSize;
	pathA.value = [...pathA.value, toScreen(tipDPend(params, a).p2)].slice(-TRAIL);
	pathB.value = [...pathB.value, toScreen(tipDPend(params, b).p2)].slice(-TRAIL);
	return elapsed.value < MAX_TIME;
});

function reset() {
	pause();
	if (params == null) return;
	stateA.value = initialDPend(params);
	stateB.value = initialDPend(params, params.d);
	time.value = 0;
	elapsed.value = 0;
	rest = 0;
	pathA.value = [];
	pathB.value = [];
}
</script>

<style module lang="scss">
.scene {
	width: 100%;
	height: auto;
}

.rodA {
	stroke: var(--MI_THEME-accent);
	stroke-width: 2;
	stroke-linecap: round;
}

.rodB {
	stroke: var(--MI_THEME-warn);
	stroke-width: 2;
	stroke-linecap: round;
	opacity: 0.8;
}

.bobA {
	fill: var(--MI_THEME-accent);
}

.bobB {
	fill: var(--MI_THEME-warn);
	opacity: 0.8;
}

.trailA {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1;
	opacity: 0.4;
}

.trailB {
	fill: none;
	stroke: var(--MI_THEME-warn);
	stroke-width: 1;
	opacity: 0.4;
}

.pivot {
	fill: var(--MI_THEME-fg);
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
