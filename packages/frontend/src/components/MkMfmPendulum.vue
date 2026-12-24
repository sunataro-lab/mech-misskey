<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[pendulum kp=40 ki=0 kd=8]: 台車の上の倒立振子を、角度の PID で立てる（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="$style.root" @click.stop>
	<span v-if="params == null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._pendulum.invalid }}
		<code :class="$style.source">{{ source }}</code>
	</span>
	<template v-else>
		<span :class="$style.title">{{ i18n.ts._mech._pendulum.title }}{{ i18n.ts._mech._punct.open }}F = Kp·θ + Ki·∫θdt + Kd·θ̇{{ i18n.ts._mech._punct.close }}</span>
		<svg :class="$style.scene" :viewBox="`0 0 ${W} ${SCENE_H}`" role="img" :aria-label="`${i18n.ts._mech._pendulum.title}: θ = ${thetaDeg.toFixed(1)}°`">
			<line :class="$style.ground" x1="0" :x2="W" :y1="GROUND_Y" :y2="GROUND_Y"/>
			<template v-for="t in groundTicks" :key="t.x">
				<line :class="$style.tickLine" :x1="t.px" :x2="t.px" :y1="GROUND_Y" :y2="GROUND_Y + (t.major ? 6 : 3)"/>
				<text v-if="t.major" :class="$style.tickText" :x="t.px" :y="GROUND_Y + 14" text-anchor="middle">{{ t.x }} m</text>
			</template>
			<g :transform="`translate(${W / 2} 0)`">
				<rect :class="$style.cart" :x="-CART_W / 2" :y="GROUND_Y - CART_H - 6" :width="CART_W" :height="CART_H" rx="3"/>
				<circle :class="$style.wheel" :cx="-CART_W / 3" :cy="GROUND_Y - 3" r="3"/>
				<circle :class="$style.wheel" :cx="CART_W / 3" :cy="GROUND_Y - 3" r="3"/>
				<line :class="$style.force" x1="0" :x2="forceArrow" :y1="GROUND_Y - CART_H / 2 - 6" :y2="GROUND_Y - CART_H / 2 - 6"/>
				<line :class="[$style.pole, fallen ? $style.fallen : null]" x1="0" :y1="PIVOT_Y" :x2="poleTip[0]" :y2="poleTip[1]"/>
				<circle :class="$style.pivot" cx="0" :cy="PIVOT_Y" r="2.5"/>
			</g>
		</svg>
		<MkMfmPlot
			:xRange="plot.xRange"
			:yRange="plot.yRange"
			:xTicks="plot.xTicks"
			:yTicks="plot.yTicks"
			:series="[{ points: plot.points }]"
			:hlines="[0]"
			:xLabel="i18n.ts._mech._control.time"
			yLabel="θ [°]"
			:ariaLabel="`θ: ${thetaDeg.toFixed(1)}°`"
		/>
		<span :class="$style.readout">
			<span>t = {{ state.t.toFixed(1) }} s</span>
			<span>θ = {{ thetaDeg.toFixed(1) }}°</span>
			<span>x = {{ state.x.toFixed(2) }} m</span>
			<span>F = {{ force.toFixed(1) }} N</span>
		</span>
		<span v-if="fallen" :class="$style.ng"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._pendulum.fallen({ t: state.t.toFixed(1) }) }}</span>
		<span v-else-if="settled" :class="$style.ok">{{ i18n.ts._mech._pendulum.standing }}</span>
		<span :class="$style.buttons">
			<button class="_button" :class="$style.button" type="button" :disabled="fallen" @keydown.enter.stop @click="toggle">
				<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ playing ? i18n.ts._mech._pendulum.pause : i18n.ts._mech._pendulum.start }}
			</button>
			<button class="_button" :class="$style.button" type="button" :disabled="fallen" @keydown.enter.stop @click="push">
				<i class="ti ti-hand-finger-right"></i> {{ i18n.ts._mech._pendulum.push }}
			</button>
			<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="reset">
				<i class="ti ti-refresh"></i> {{ i18n.ts._mech._pendulum.reset }}
			</button>
		</span>
		<span :class="$style.knobs">
			<label v-for="knob in knobs" :key="knob.name" :class="$style.knob">
				<span :class="$style.knobName">{{ knob.label }}</span>
				<input v-model.number="knob.model.value" :class="$style.range" type="range" :min="0" :max="knob.max" :step="knob.max / 1000"/>
				<span :class="$style.knobValue">{{ formatNumber(knob.model.value) }}</span>
			</label>
		</span>
		<span :class="$style.note">{{ i18n.tsx._mech._pendulum.note({ min: formatNumber(minimumKp()), fmax: formatNumber(params.fmax) }) }}</span>
	</template>
</span>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import type { Ref } from 'vue';
import type { PendulumState } from '@/utility/pendulum.js';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { formatNumber } from '@/utility/control.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { controlForce, DEFAULT_PLANT, FALLEN_ANGLE, PENDULUM_LIMITS, initialState, minimumKp, parsePendulum, stepPendulum } from '@/utility/pendulum.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（kp= / ki= / kd= / angle= / fmax=） */
	source: string;
}>();

// 書いた中身は最初に読むだけ（つまみを動かしても変えない）
const params = parsePendulum(props.source);

// 絵の大きさ（viewBox の単位）。1 m = SCALE
const W = 300;
const SCENE_H = 150;
const SCALE = 100;
const GROUND_Y = 128;
const CART_W = 44;
const CART_H = 16;
const PIVOT_Y = GROUND_Y - CART_H - 6;
/** 計算のステップ [s] */
const DT = 1 / 240;
/** 見せるグラフの時間の幅 [s] */
const WINDOW = 10;
/** この時間を過ぎたら止める（開きっぱなしで回り続けないように） */
const MAX_TIME = 120;

/** つまみの上限（初めの値の 4 倍か 10 の大きいほうを、1・2・5 の 10 のべき倍に切り上げる。引数で書ける上限まで） */
function knobMax(initial: number, limit: number): number {
	const target = Math.max(10, initial * 4);
	const pow = 10 ** Math.floor(Math.log10(target));
	return Math.min(limit, [1, 2, 5, 10].map(m => m * pow).find(v => v >= target) ?? 10 * pow);
}

const kp = ref(params?.kp ?? 40);
const ki = ref(params?.ki ?? 0);
const kd = ref(params?.kd ?? 8);
const knobs: { name: string; label: string; model: Ref<number>; max: number }[] = [
	{ name: 'kp', label: 'Kp', model: kp, max: knobMax(params?.kp ?? 40, PENDULUM_LIMITS.kp[1]) },
	{ name: 'ki', label: 'Ki', model: ki, max: knobMax(params?.ki ?? 0, PENDULUM_LIMITS.ki[1]) },
	{ name: 'kd', label: 'Kd', model: kd, max: knobMax(params?.kd ?? 8, PENDULUM_LIMITS.kd[1]) },
];
const gains = () => ({ kp: kp.value, ki: ki.value, kd: kd.value });

const state = shallowRef<PendulumState>(initialState(params?.angle ?? 6));
const trace = shallowRef<[number, number][]>([[0, params?.angle ?? 6]]);
const playing = ref(false);
const force = ref(0);

const thetaDeg = computed(() => state.value.theta * 180 / Math.PI);
const fallen = computed(() => Math.abs(state.value.theta) >= FALLEN_ANGLE);
/** 直近の 3 秒の角度が ±0.5° に入っていれば立っている */
const settled = computed(() => {
	const t = state.value.t;
	if (t < 3) return false;
	return trace.value.filter(([ht]) => ht >= t - 3).every(([, th]) => Math.abs(th) < 0.5);
});

const poleTip = computed<[number, number]>(() => {
	const len = 2 * DEFAULT_PLANT.halfLength * SCALE;
	const th = Math.max(-FALLEN_ANGLE, Math.min(FALLEN_ANGLE, state.value.theta));
	return [len * Math.sin(th), PIVOT_Y - len * Math.cos(th)];
});

// 力の矢印（20 N で台車の幅の分）
const forceArrow = computed(() => force.value / Math.max(params?.fmax ?? 20, 1) * CART_W);

// 地面の目盛り（台車を画面の真ん中に置き、地面が流れる）
const groundTicks = computed(() => {
	const left = state.value.x - W / 2 / SCALE;
	const right = state.value.x + W / 2 / SCALE;
	const ticks: { x: number; px: number; major: boolean }[] = [];
	for (let k = Math.ceil(left / 0.25); k * 0.25 <= right; k++) {
		const x = k * 0.25;
		ticks.push({ x, px: W / 2 + (x - state.value.x) * SCALE, major: k % 4 === 0 });
	}
	return ticks;
});

const plot = computed(() => {
	const t = state.value.t;
	const x0 = Math.max(0, t - WINDOW);
	const x1 = Math.max(WINDOW, t);
	const points = trace.value.filter(([ht]) => ht >= x0);
	const ys = points.map(([, th]) => th);
	const amp = Math.max(5, ...ys.map(Math.abs));
	const yRange = niceRange(-amp, amp);
	return {
		xRange: [x0, x1] as [number, number],
		yRange,
		xTicks: niceTicks(x0, x1, 5),
		yTicks: niceTicks(yRange[0], yRange[1], 4),
		points,
	};
});

let rafId: number | null = null;
let last: number | null = null;
const visible = ref(false);

function frame(now: number) {
	rafId = null;
	if (!playing.value || !visible.value) {
		last = null;
		return;
	}
	if (last != null) {
		// タブが裏にいた間の分は飛ばす
		const elapsed = Math.min((now - last) / 1000, 0.05);
		let s = state.value;
		let f = force.value;
		const steps = Math.max(1, Math.round(elapsed / DT));
		for (let i = 0; i < steps; i++) {
			const r = stepPendulum(s, gains(), params?.fmax ?? 20, DT);
			s = r.state;
			f = r.force;
			if (Math.abs(s.theta) >= FALLEN_ANGLE) break;
		}
		state.value = s;
		force.value = f;
		const h = trace.value;
		// 履歴は見せる幅の分だけ残す
		trace.value = [...h.filter(([ht]) => ht >= s.t - WINDOW - 1), [s.t, s.theta * 180 / Math.PI]];
		if (Math.abs(s.theta) >= FALLEN_ANGLE || s.t >= MAX_TIME) {
			playing.value = false;
			last = null;
			return;
		}
	}
	last = now;
	rafId = window.requestAnimationFrame(frame);
}

function schedule() {
	if (rafId == null && playing.value && visible.value) {
		last = null;
		rafId = window.requestAnimationFrame(frame);
	}
}

// 押して始めるので、動きを減らす設定でも動かす（リンク機構・風洞と同じ扱い）
function toggle() {
	if (state.value.t >= MAX_TIME) reset();
	playing.value = !playing.value;
	schedule();
}

/** 棒の先を指で弾く（角速度を 1 rad/s 足す）。止まっていたら始める */
function push() {
	state.value = { ...state.value, omega: state.value.omega + 1 };
	if (!playing.value) {
		playing.value = true;
		schedule();
	}
}

function reset() {
	state.value = initialState(params?.angle ?? 6);
	trace.value = [[0, params?.angle ?? 6]];
	force.value = controlForce(state.value, gains(), params?.fmax ?? 20);
}

const rootEl = useTemplateRef('rootEl');
let observer: IntersectionObserver | null = null;
onMounted(() => {
	force.value = controlForce(state.value, gains(), params?.fmax ?? 20);
	if (rootEl.value == null) return;
	// 画面の外にあるときは止める
	observer = new IntersectionObserver((entries) => {
		visible.value = entries.some(entry => entry.isIntersecting);
		schedule();
	});
	observer.observe(rootEl.value);
});

onUnmounted(() => {
	observer?.disconnect();
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
});
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-direction: column;
	gap: 2px;
	vertical-align: middle;
	width: 22em;
	max-width: calc(100% - 26px);
	margin: 4px 2px;
	padding: 6px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
}

.title {
	font-size: 80%;
	opacity: 0.85;
}

.scene {
	width: 100%;
	height: auto;
}

.ground {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	opacity: 0.6;
}

.tickLine {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.6;
	opacity: 0.5;
}

.tickText {
	fill: var(--MI_THEME-fg);
	font-size: 7px;
	opacity: 0.6;
}

.cart {
	fill: color(from var(--MI_THEME-fg) srgb r g b / 0.12);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
}

.wheel {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
}

.force {
	stroke: var(--MI_THEME-warn);
	stroke-width: 2.5;
	stroke-linecap: round;
	opacity: 0.8;
}

.pole {
	stroke: var(--MI_THEME-accent);
	stroke-width: 4;
	stroke-linecap: round;
}

.fallen {
	stroke: var(--MI_THEME-error);
}

.pivot {
	fill: var(--MI_THEME-fg);
}

.readout {
	display: flex;
	flex-wrap: wrap;
	gap: 0 1em;
	font-size: 80%;
	font-variant-numeric: tabular-nums;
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

	&:disabled {
		opacity: 0.5;
	}
}

.knobs {
	display: flex;
	flex-direction: column;
	gap: 2px;
	margin-top: 4px;
}

.knob {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 80%;
}

.knobName {
	width: 2em;
	font-family: monospace;
}

.range {
	flex: 1;
	min-width: 0;
	accent-color: var(--MI_THEME-accent);
}

.knobValue {
	width: 4.5em;
	text-align: right;
	font-variant-numeric: tabular-nums;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}

.ok {
	font-size: 85%;
	color: var(--MI_THEME-success);
}

.ng {
	font-size: 85%;
	color: var(--MI_THEME-error);
}

.error {
	font-size: 90%;
	opacity: 0.8;
}

.source {
	margin-left: 0.5em;
	font-size: 90%;
}
</style>
