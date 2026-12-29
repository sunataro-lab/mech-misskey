<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[stepper steps=200 micro=16 pps=3200]: ステッピングモーターのステップ角・分解能・回転数・送り・加速のトルクと、励磁の順番（押して動かす）（Mech-Misskey で追加。mech.14） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="stepper" :pendingHeight="input != null ? 420 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && r != null">
		<span :class="$style.info">
			<span><b>{{ i18n.tsx._mech._stepper.stepAngle({ deg: fmt(r.stepAngle) }) }}</b></span>
			<span><b>{{ i18n.tsx._mech._stepper.pulseAngle({ deg: fmt(r.pulseAngle), n: fmt(r.pulsesPerRev, 6) }) }}</b></span>
			<span v-if="input.gear !== 1">{{ i18n.tsx._mech._stepper.outAngle({ deg: fmt(r.outAngle), n: fmt(r.pulsesPerOutRev, 6), gear: fmt(input.gear) }) }}</span>
			<span v-if="r.rpm != null && r.radps != null">{{ i18n.tsx._mech._stepper.speed({ rpm: fmt(r.rpm), w: fmt(r.radps), pps: fmt(input.pps ?? 0, 6) }) }}</span>
			<span v-if="input.gear !== 1 && r.outRpm != null && r.outRadps != null">{{ i18n.tsx._mech._stepper.outSpeed({ rpm: fmt(r.outRpm), w: fmt(r.outRadps) }) }}</span>
			<template v-if="r.feed != null">
				<span v-if="r.feed.mmps != null && r.feed.mmpmin != null">{{ i18n.tsx._mech._stepper.feed({ mms: fmt(r.feed.mmps), mmmin: fmt(r.feed.mmpmin), lead: fmt(input.lead ?? 0) }) }}</span>
				<span>{{ i18n.tsx._mech._stepper.feedPulse({ um: fmt(r.feed.umPerPulse) }) }}</span>
			</template>
			<template v-if="r.inertia != null">
				<span>{{ i18n.tsx._mech._stepper.jeq({ jeq: fmt(r.inertia.Jeq), ratio: fmt(r.inertia.ratio) }) }}</span>
				<span v-if="r.inertia.accel != null"><b>{{ i18n.tsx._mech._stepper.accel({ t: fmt(r.inertia.accel.torque), acc: fmt(input.acc ?? 0), rpm: fmt(r.rpm ?? 0), alpha: fmt(r.inertia.accel.alpha) }) }}</b></span>
				<span v-else :class="$style.note">{{ i18n.ts._mech._stepper.noAcc }}</span>
			</template>
		</span>
		<svg ref="sceneEl" :class="$style.scene" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="i18n.ts._mech._stepper.scene">
			<circle :class="$style.stator" :cx="CX" :cy="CY" :r="R_OUT"/>
			<g v-for="p in poles" :key="p.label">
				<polygon :class="$style.pole" :points="p.points" :style="{ fillOpacity: p.opacity }"/>
				<text :class="$style.label" :x="p.lx" :y="p.ly" text-anchor="middle" dominant-baseline="central">{{ p.label }}</text>
			</g>
			<circle :class="$style.rotor" :cx="CX" :cy="CY" :r="R_ROTOR"/>
			<polygon :class="$style.arrow" :points="rotorArrow"/>
			<circle :class="$style.hub" :cx="CX" :cy="CY" r="2.5"/>
			<line :class="$style.zero" :x1="BAR_X0 - 18" :x2="BAR_X1 + 18" :y1="CY" :y2="CY"/>
			<g v-for="b in bars" :key="b.label">
				<rect :class="$style.bar" :x="b.x - BAR_W / 2" :y="b.y" :width="BAR_W" :height="b.h"/>
				<text :class="$style.label" :x="b.x" :y="H - 8" text-anchor="middle">{{ b.label }}</text>
				<text :class="$style.value" :x="b.x" :y="b.vy" text-anchor="middle" dominant-baseline="central">{{ b.text }}</text>
			</g>
		</svg>
		<MkMfmPlayBar :playing="playing" :disabled="elapsed >= MAX_TIME" @toggle="toggle" @reset="reset">
			<button class="_button" :class="$style.stepButton" type="button" @keydown.enter.stop @click="stepOnce">
				<i class="ti ti-player-track-next"></i> {{ i18n.ts._mech._stepper.stepOne }}
			</button>
		</MkMfmPlayBar>
		<span :class="$style.state">{{ i18n.tsx._mech._stepper.state({ k: stateNow.k, n: r.pulsesPerRev, theta: fmt(stateNow.theta), phase: fmt(stateNow.e.phase) }) }}</span>
		<span :class="$style.note">{{ i18n.tsx._mech._stepper.legend({ deg: fmt(4 * r.stepAngle) }) }}</span>
		<span v-if="input.mode === 'micro'" :class="$style.note">{{ i18n.ts._mech._stepper.noteMicro }}</span>
		<span v-if="r.inertia != null" :class="$style.note">{{ i18n.ts._mech._stepper.noteTorque }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._stepper.noteCurve }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts">
/** 図の大きさ */
const W = 300;
const H = 176;
/** モーターの中心とステータ・極・ロータの半径 */
const CX = 85;
const CY = 86;
const R_OUT = 66;
const R_POLE_OUT = 60;
const R_POLE_IN = 34;
const POLE_HALF = 11;
const R_ROTOR = 28;
/** 電流の棒（A・B）の位置・幅・定格 1 の高さ */
const BAR_X0 = 205;
const BAR_X1 = 265;
const BAR_W = 22;
const BAR_H = 52;
/** 見せる速さ（フルステップで 1 秒に何ステップか。実際の pps とは関係ない） */
const SHOW_STEPS_PER_S = 1;
/** 動かし続ける時間の上限 [s] */
const MAX_TIME = 60;

function pt(r: number, deg: number, along = 0): [number, number] {
	const a = deg * Math.PI / 180;
	// (cos, sin) の向きに r、直交の向きに along
	return [CX + r * Math.cos(a) - along * Math.sin(a), CY - r * Math.sin(a) - along * Math.cos(a)];
}

function poly(ps: [number, number][]): string {
	return ps.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
}
</script>

<script lang="ts" setup>
import { computed, ref, useTemplateRef } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlayBar from '@/components/MkMfmPlayBar.vue';
import {
	STEPPER_MAX_LENGTH,
	STEPPER_RANGES,
	StepperError,
	excitation,
	parseStepper,
	rotorAngle,
	solveStepper,
} from '@/utility/stepper.js';
import type { StepperInput, StepperKey, StepperResult } from '@/utility/stepper.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（steps=・micro=・mode=・pps=・gear=・lead=・J=・JL=・acc=） */
	source: string;
}>();

const seen = ref(false);

/** 引数の単位（範囲の理由の文に、値の後ろへ空白を付けて出す） */
const UNITS: Record<StepperKey, string> = { steps: '', micro: '', pps: ' pulse/s', gear: '', lead: ' mm', J: ' kg·m²', JL: ' kg·m²', acc: ' ms' };

// 読むのは 1 回だけ（解くのは見えてから）
let input: StepperInput | null = null;
let parseError: string | null = null;
try {
	input = parseStepper(props.source);
} catch (err) {
	parseError = errorText(err);
}

function errorText(err: unknown): string {
	const t = i18n.ts._mech._stepper;
	const tsx = i18n.tsx._mech._stepper;
	if (!(err instanceof StepperError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: STEPPER_MAX_LENGTH });
		case 'syntax': return t.invalid;
		case 'option': return tsx.option({ name: err.detail });
		case 'range': {
			if (!Object.hasOwn(STEPPER_RANGES, err.detail)) return t.invalid;
			const r: { min: number; max: number; open?: boolean } = STEPPER_RANGES[err.detail as keyof typeof STEPPER_RANGES];
			const range = { name: err.detail, min: fmt(r.min), max: fmt(r.max), unit: UNITS[err.detail as StepperKey] };
			return r.open === true ? tsx.rangeOpen(range) : tsx.range(range);
		}
		case 'steps': return t.steps;
		case 'micro': return t.micro;
		case 'mode': return t.mode;
		case 'modeMicro': return t.modeMicro;
		case 'needJ': return t.needJ;
		case 'needPps': return t.needPps;
		default: return t.invalid;
	}
}

function modeText(i: StepperInput): string {
	switch (i.mode) {
		case 'full': return i18n.ts._mech._stepper.modeFull;
		case 'half': return i18n.ts._mech._stepper.modeHalf;
		case 'micro': return i18n.tsx._mech._stepper.modeMicroTitle({ n: i.div });
	}
}

const title = input != null ? i18n.tsx._mech._stepper.title({ steps: input.steps, mode: modeText(input) }) : '';

const view = computed(() => {
	if (input == null) return { error: parseError ?? i18n.ts._mech._stepper.invalid, title: '' };
	return { error: null, title };
});

// 計算は軽いが、ほかの MFM と同じく見えてから
const r = computed<StepperResult | null>(() => {
	if (input == null || !seen.value) return null;
	return solveStepper(input);
});

// ---- 励磁の順番の動き ----

/** 初めからのパルスの数（動かしている間は小数。表示は切り捨て） */
const pos = ref(0);
const elapsed = ref(0);

const stateNow = computed(() => {
	const i = input;
	const n = i == null ? 1 : i.steps * i.div;
	const k = Math.floor(pos.value + 1e-9) % n;
	const e = i == null ? { a: 0, b: 0, phase: 0 } : excitation(i.mode, i.div, k);
	const theta = i == null ? 0 : rotorAngle(i, k);
	return { k, e, theta };
});

const poles = computed(() => {
	const e = stateNow.value.e;
	// 電流の向きの側の極を濃く（A が正なら右の A、負なら左の Ā）
	const list = [
		{ label: 'A', deg: 0, i: e.a },
		{ label: 'B', deg: 90, i: e.b },
		{ label: 'Ā', deg: 180, i: -e.a },
		{ label: 'B̄', deg: 270, i: -e.b },
	];
	return list.map(p => {
		const points = poly([
			pt(R_POLE_OUT, p.deg, -POLE_HALF),
			pt(R_POLE_OUT, p.deg, POLE_HALF),
			pt(R_POLE_IN, p.deg, POLE_HALF),
			pt(R_POLE_IN, p.deg, -POLE_HALF),
		]);
		const [lx, ly] = pt(R_OUT + 9, p.deg);
		return { label: p.label, points, opacity: (0.12 + 0.78 * Math.max(0, p.i)).toFixed(2), lx, ly };
	});
});

/** ロータの向き（模式図なので電気角の向き。先が N 極） */
const rotorArrow = computed(() => {
	const d = stateNow.value.e.phase;
	return poly([
		pt(R_ROTOR - 3, d),
		pt(R_ROTOR - 13, d, 7),
		pt(R_ROTOR - 13, d, 2.5),
		pt(-(R_ROTOR - 6), d, 2.5),
		pt(-(R_ROTOR - 6), d, -2.5),
		pt(R_ROTOR - 13, d, -2.5),
		pt(R_ROTOR - 13, d, -7),
	]);
});

const bars = computed(() => {
	const e = stateNow.value.e;
	return [
		{ label: 'A', x: BAR_X0, i: e.a },
		{ label: 'B', x: BAR_X1, i: e.b },
	].map(b => {
		const h = Math.abs(b.i) * BAR_H;
		const y = b.i >= 0 ? CY - h : CY;
		// 値の字は棒の先の外側に
		const vy = b.i >= 0 ? CY - h - 8 : CY + h + 8;
		return { label: b.label, x: b.x, y, h, vy, text: (b.i > 0 ? '+' : '') + b.i.toFixed(2) };
	});
});

const sceneEl = useTemplateRef('sceneEl');
// 押したときだけ動く（動きを減らす設定でも、押せば動かす）
const { playing, toggle, pause } = usePlayLoop(sceneEl, (dt) => {
	if (input == null) return false;
	pos.value += dt * SHOW_STEPS_PER_S * input.div;
	elapsed.value += dt;
	return elapsed.value < MAX_TIME;
});

/** 1 パルスだけ進める（止めてから） */
function stepOnce() {
	pause();
	pos.value = Math.floor(pos.value + 1e-9) + 1;
}

function reset() {
	pause();
	pos.value = 0;
	elapsed.value = 0;
}
</script>

<style module lang="scss">
.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-size: 80%;
	opacity: 0.7;
}

.state {
	font-size: 80%;
	font-family: monospace;
}

.scene {
	width: 100%;
	height: auto;
}

.stator {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.2;
	opacity: 0.6;
}

.pole {
	fill: var(--MI_THEME-accent);
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-linejoin: round;
}

.rotor {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	stroke-dasharray: 3 2;
	opacity: 0.6;
}

.arrow {
	fill: var(--MI_THEME-warn);
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.6;
	stroke-linejoin: round;
}

.hub {
	fill: var(--MI_THEME-fg);
}

.zero {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	opacity: 0.5;
}

.bar {
	fill: var(--MI_THEME-accent);
	opacity: 0.8;
}

.label {
	fill: var(--MI_THEME-fg);
	font-size: 11px;
}

.value {
	fill: var(--MI_THEME-fg);
	font-size: 9px;
	font-family: monospace;
}

.stepButton {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}
</style>
