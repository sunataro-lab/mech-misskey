<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[arm2 L1=1 L2=0.8 x=1.2 y=0.6]: 2 リンクのロボットアームの逆運動学と届く範囲（押した所へ動かす）（Mech-Misskey で追加。mech.11） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="arm2" :pendingHeight="input != null ? 400 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._arm2.title : ''">
	<template v-if="input != null && view.ok">
		<svg
			ref="sceneEl"
			:class="$style.scene"
			:viewBox="`0 0 ${W} ${H}`"
			role="application"
			tabindex="0"
			:aria-label="i18n.ts._mech._arm2.sceneLabel"
			@pointerdown="onPointer"
			@keydown.enter.stop
			@keydown="onKey"
		>
			<circle :class="$style.reach" :cx="CX" :cy="CY" :r="scale * (input.L1 + input.L2)"/>
			<circle v-if="input.L1 !== input.L2" :class="$style.reach" :cx="CX" :cy="CY" :r="scale * Math.abs(input.L1 - input.L2)"/>
			<line :class="$style.axis" :x1="CX - 6" :x2="CX + 6" :y1="CY" :y2="CY"/>
			<polyline v-if="ghost != null" :class="$style.ghost" :points="armPoints(forwardArm2(input.L1, input.L2, ghost))"/>
			<polyline :class="$style.arm" :points="armPoints(forward)"/>
			<circle :class="$style.joint" :cx="CX" :cy="CY" r="4"/>
			<circle :class="$style.joint" :cx="sx(forward.elbow[0])" :cy="sy(forward.elbow[1])" r="3"/>
			<g :class="view.sol.kind === 'out' ? $style.targetOut : $style.target">
				<line :x1="sx(target[0]) - 5" :x2="sx(target[0]) + 5" :y1="sy(target[1])" :y2="sy(target[1])"/>
				<line :x1="sx(target[0])" :x2="sx(target[0])" :y1="sy(target[1]) - 5" :y2="sy(target[1]) + 5"/>
			</g>
		</svg>
		<span :class="$style.buttons">
			<button v-if="view.sol.kind === 'two'" class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="switchBranch">
				<i class="ti ti-arrows-exchange"></i> {{ branch === 'a' ? i18n.ts._mech._arm2.toB : i18n.ts._mech._arm2.toA }}
			</button>
			<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="resetTarget">
				<i class="ti ti-refresh"></i> {{ i18n.ts._mech._play.reset }}
			</button>
		</span>
		<span :class="$style.info">
			<span><b>x = {{ fmt(target[0], 3) }}{{ i18n.ts._mech._punct.sep }}y = {{ fmt(target[1], 3) }}{{ i18n.ts._mech._punct.open }}r = {{ fmt(Math.hypot(target[0], target[1]), 3) }}{{ i18n.ts._mech._punct.close }}</b></span>
			<template v-if="view.sol.kind === 'two'">
				<span :class="branch === 'a' ? $style.current : undefined">{{ i18n.ts._mech._arm2.solA }}: θ1 = {{ deg(view.sol.a.t1) }}°{{ i18n.ts._mech._punct.sep }}θ2 = {{ deg(view.sol.a.t2) }}°</span>
				<span :class="branch === 'b' ? $style.current : undefined">{{ i18n.ts._mech._arm2.solB }}: θ1 = {{ deg(view.sol.b.t1) }}°{{ i18n.ts._mech._punct.sep }}θ2 = {{ deg(view.sol.b.t2) }}°</span>
			</template>
			<span v-else-if="view.sol.kind === 'edge'">θ1 = {{ deg(view.sol.a.t1) }}°{{ i18n.ts._mech._punct.sep }}θ2 = {{ deg(view.sol.a.t2) }}°</span>
			<span>{{ i18n.ts._mech._arm2.det }} = {{ fmt(arm2Det(input.L1, input.L2, pose), 3) }}</span>
			<span v-if="view.sol.kind === 'edge'" :class="$style.warn">{{ i18n.ts._mech._arm2.edge }}</span>
			<span v-if="view.sol.kind === 'origin'" :class="$style.warn">{{ i18n.ts._mech._arm2.origin }}</span>
			<span v-if="view.sol.kind === 'out'" :class="$style.warn">{{ view.sol.tooFar ? i18n.ts._mech._arm2.tooFar : i18n.ts._mech._arm2.tooNear }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._arm2.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef } from 'vue';
import type { Arm2Pose, Arm2Solution } from '@/utility/arm2.js';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { arm2Det, forwardArm2, inverseArm2, lerpPose, parseArm2 } from '@/utility/arm2.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（L1= L2= x= y=） */
	source: string;
}>();

const W = 300;
const H = 240;
const CX = 150;
const CY = 120;
/** 動きにかける時間 [s] */
const MOVE_TIME = 0.8;
/** 矢印のキー 1 回で動かす量（届く半径に対する割合） */
const KEY_STEP = 1 / 40;

const seen = ref(false);
const input = parseArm2(props.source);
const target = ref<[number, number]>(input != null ? [input.x, input.y] : [0, 0]);
const branch = ref<'a' | 'b'>('a');

const scale = input != null ? (Math.min(W, H) / 2 - 10) / (input.L1 + input.L2) : 1;

function sx(x: number): number {
	return CX + scale * x;
}

function sy(y: number): number {
	return CY - scale * y;
}

const view = computed((): { ok: false; error: string | null } | { ok: true; error: null; sol: Arm2Solution } => {
	if (input == null) return { ok: false, error: i18n.ts._mech._arm2.invalid };
	if (!seen.value) return { ok: false, error: null };
	return { ok: true, error: null, sol: inverseArm2(input.L1, input.L2, target.value[0], target.value[1]) };
});

/** 今の目標と枝の姿勢 */
function goal(sol: Arm2Solution): Arm2Pose {
	return sol.kind === 'two' && branch.value === 'b' ? sol.b : sol.a;
}

function initialPose(): Arm2Pose {
	if (input == null) return { t1: 0, t2: 0 };
	const sol = inverseArm2(input.L1, input.L2, input.x, input.y);
	return sol.a;
}

const pose = ref<Arm2Pose>(initialPose());
let from: Arm2Pose = pose.value;
let to: Arm2Pose = pose.value;
let k = 1;

/** もう 1 つの解（薄く描く） */
const ghost = computed(() => {
	const v = view.value;
	if (!v.ok || v.sol.kind !== 'two') return null;
	return branch.value === 'a' ? v.sol.b : v.sol.a;
});

const forward = computed(() => forwardArm2(input?.L1 ?? 0, input?.L2 ?? 0, pose.value));

function armPoints(f: ReturnType<typeof forwardArm2>): string {
	return [[0, 0], f.elbow, f.tip].map(q => `${sx(q[0]).toFixed(1)},${sy(q[1]).toFixed(1)}`).join(' ');
}

function deg(a: number): string {
	return fmt(a * 180 / Math.PI, 4);
}

const sceneEl = useTemplateRef('sceneEl');
const { play, pause } = usePlayLoop(sceneEl, (dt) => {
	k = Math.min(1, k + dt / MOVE_TIME);
	// なめらかに始めて止める
	const e = k * k * (3 - 2 * k);
	pose.value = lerpPose(from, to, e);
	return k < 1;
});

/** 目標に向けて動かし始める（押したときだけ動くので、動きを減らす設定でも動かす） */
function moveTo() {
	const v = view.value;
	if (!v.ok) return;
	from = pose.value;
	to = goal(v.sol);
	k = 0;
	play();
}

function onPointer(ev: PointerEvent) {
	if (input == null) return;
	const el = sceneEl.value;
	if (el == null) return;
	const rect = el.getBoundingClientRect();
	if (rect.width === 0 || rect.height === 0) return;
	const vx = (ev.clientX - rect.left) * W / rect.width;
	const vy = (ev.clientY - rect.top) * H / rect.height;
	const lim = 1.2 * (input.L1 + input.L2);
	target.value = [Math.max(-lim, Math.min(lim, (vx - CX) / scale)), Math.max(-lim, Math.min(lim, (CY - vy) / scale))];
	moveTo();
}

function onKey(ev: KeyboardEvent) {
	if (input == null) return;
	const d = KEY_STEP * (input.L1 + input.L2);
	const step: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] };
	const s = step[ev.key];
	if (s == null) return;
	ev.preventDefault();
	// ノートのホットキー（前後のノートへの移動）に届かないようにする
	ev.stopPropagation();
	const lim = 1.2 * (input.L1 + input.L2);
	target.value = [Math.max(-lim, Math.min(lim, target.value[0] + s[0])), Math.max(-lim, Math.min(lim, target.value[1] + s[1]))];
	moveTo();
}

function switchBranch() {
	branch.value = branch.value === 'a' ? 'b' : 'a';
	moveTo();
}

function resetTarget() {
	if (input == null) return;
	pause();
	target.value = [input.x, input.y];
	branch.value = 'a';
	pose.value = initialPose();
	k = 1;
}
</script>

<style module lang="scss">
.scene {
	width: 100%;
	height: auto;
	cursor: crosshair;
	touch-action: manipulation;
}

.reach {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-dasharray: 4 3;
	opacity: 0.4;
}

.axis {
	stroke: var(--MI_THEME-fg);
	opacity: 0.4;
}

.arm {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 4;
	stroke-linecap: round;
	stroke-linejoin: round;
}

.ghost {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 2;
	stroke-linecap: round;
	stroke-linejoin: round;
	opacity: 0.25;
}

.joint {
	fill: var(--MI_THEME-fg);
}

.target {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
}

.targetOut {
	stroke: var(--MI_THEME-warn);
	stroke-width: 1.5;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	margin-top: 2px;
}

.button {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover:not(:disabled) {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.current {
	font-weight: bold;
}

.note {
	font-family: initial;
	opacity: 0.7;
}

.warn {
	color: var(--MI_THEME-warn);
}
</style>
