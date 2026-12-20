<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[attitude J=10 th=90 wn=0.1 zeta=0.7]: 宇宙機の姿勢制御。1 軸の姿勢変更（トルクとホイールの飽和）と、mode=free で 3 軸のトルクのかからない回転（押して再生）（Mech-Misskey で追加。mech.13） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="attitude" :pendingHeight="input == null ? undefined : input.mode === 'free' ? 460 : 290" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && input.mode === 'slew' && slewView != null">
		<span :class="$style.modes">
			<button v-for="m in SLEW_MODES" :key="m" class="_button" :class="[$style.modeButton, plotMode === m ? $style.active : null]" type="button" :aria-pressed="plotMode === m" @keydown.enter.stop @click="plotMode = m">{{ i18n.ts._mech._attitude[m] }}</button>
		</span>
		<MkMfmPlot v-bind="slewView.axes" :series="slewView.series" :hlines="slewView.hlines" xLabel="t s" :yLabel="slewView.yLabel" :ariaLabel="i18n.ts._mech._attitude.plot"/>
		<MkMfmLegend :class="$style.legend" :items="slewLegend"/>
		<span :class="$style.info">
			<span>{{ i18n.tsx._mech._attitude.gains({ wn: fmt(input.wn), zeta: fmt(input.zeta), kp: fmt(input.Kp), kd: fmt(input.Kd) }) }}</span>
			<span>{{ slewView.r.settle != null ? i18n.tsx._mech._attitude.settle({ t: fmt(slewView.r.settle) }) : i18n.tsx._mech._attitude.noSettle({ t: fmt(slewView.r.end.t) }) }}</span>
			<span>{{ i18n.tsx._mech._attitude.maxTorque({ u: fmt(slewView.r.maxTorque), h: fmt(slewView.r.maxWheel) }) }}</span>
		</span>
		<span v-if="slewView.r.torqueSatAt != null" :class="$style.sat">{{ i18n.tsx._mech._attitude.torqueSat({ umax: fmt(input.umax), t: fmt(slewView.r.torqueSatAt) }) }}</span>
		<span v-if="slewView.r.wheelSatAt != null" :class="$style.sat">{{ i18n.tsx._mech._attitude.wheelSat({ hmax: fmt(input.hmax), t: fmt(slewView.r.wheelSatAt) }) }}</span>
		<span v-if="slewView.r.torqueSatAt == null && slewView.r.wheelSatAt == null" :class="$style.end">{{ i18n.ts._mech._attitude.noSat }}</span>
		<span v-if="slewView.stopText != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ slewView.stopText }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._attitude.noteSlew }}</span>
	</template>
	<template v-else-if="input != null && input.mode === 'free' && freeView != null">
		<svg ref="sceneEl" :class="$style.scene" :viewBox="`0 0 ${W} ${SCENE_H}`" role="img" :aria-label="i18n.ts._mech._attitude.scene">
			<polygon v-for="(f, i) in faces" :key="`f${i}`" :class="f.axis === freeView.mid ? $style.faceMid : $style.face" :points="f.points" :style="{ fillOpacity: f.opacity }"/>
			<template v-if="freeView.Ldir != null">
				<line :class="$style.momentum" :x1="CX" :y1="CY" :x2="momentumEnd[0]" :y2="momentumEnd[1]"/>
				<text :class="$style.label" :x="momentumEnd[0] + 3" :y="momentumEnd[1] - 3">L</text>
			</template>
			<template v-for="(ax, i) in bodyAxes" :key="`a${i}`">
				<line :class="i === freeView.mid ? $style.axisMid : $style.axis" :x1="CX" :y1="CY" :x2="ax[0]" :y2="ax[1]"/>
				<text :class="$style.label" :x="ax[0] + 2" :y="ax[1] - 2">{{ i + 1 }}</text>
			</template>
		</svg>
		<span :class="$style.buttons">
			<button class="_button" :class="$style.button" type="button" :disabled="time >= freeView.r.tEnd" @keydown.enter.stop @click="toggle">
				<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ playing ? i18n.ts._mech._play.pause : i18n.ts._mech._play.start }}
			</button>
			<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="reset">
				<i class="ti ti-refresh"></i> {{ i18n.ts._mech._play.reset }}
			</button>
			<span :class="$style.time">t = {{ time.toFixed(1) }} s</span>
		</span>
		<MkMfmPlot v-bind="freeView.axes" :series="freeView.series" :markers="freeMarkers" xLabel="t s" yLabel="ω °/s" :ariaLabel="i18n.ts._mech._attitude.ratePlot"/>
		<MkMfmLegend :class="$style.legend" :items="FREE_LEGEND"/>
		<span :class="$style.info">
			<span v-if="freeView.mid != null">{{ i18n.tsx._mech._attitude.intermediate({ axis: freeView.mid + 1, J: fmt(input.J[freeView.mid]) }) }}</span>
			<span v-else>{{ i18n.ts._mech._attitude.noIntermediate }}</span>
			<span>{{ i18n.tsx._mech._attitude.drift({ e: fmt(freeView.r.energyDrift, 2), L: fmt(freeView.r.momentumDrift, 2) }) }}</span>
		</span>
		<span v-if="freeView.stopText != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ freeView.stopText }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._attitude.noteFree }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import {
	ATTITUDE_FREE_RANGES,
	ATTITUDE_LAMBDA_MAX,
	ATTITUDE_MAX_LENGTH,
	ATTITUDE_MAX_STEPS,
	ATTITUDE_SLEW_RANGES,
	ATTITUDE_TIME_LIMIT_MS,
	AttitudeError,
	boxFaces,
	boxHalfSizes,
	inertialMomentum,
	intermediateAxis,
	linearResponse,
	parseAttitude,
	projectView,
	quatRotate,
	solveFree,
	solveSlew,
} from '@/utility/attitude.js';
import type { AttitudeInput, AttitudeStop, FreeResult, Quat, SlewResult, Vec3 } from '@/utility/attitude.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（1 軸: J=・th=・th0=・w0=・wn=・zeta= か kp=・kd=・umax=・hmax=・tend=、3 軸: mode=free J1=・J2=・J3=・w1=・w2=・w3=・tend=） */
	source: string;
}>();

const SLEW_MODES = ['angle', 'rate', 'torque', 'wheel'] as const;
type SlewMode = typeof SLEW_MODES[number];

const RAD = 180 / Math.PI;
const W = 300;
const SCENE_H = 200;
const CX = W / 2;
const CY = SCENE_H / 2;
/** 全体を何秒で再生するか */
const PLAY_SECONDS = 20;

const seen = ref(false);
const plotMode = ref<SlewMode>('angle');

// 読むのは 1 回だけ（解くのは見えてから）
const parsed = ((): { input: AttitudeInput | null; error: string | null } => {
	try {
		return { input: parseAttitude(props.source), error: null };
	} catch (err) {
		return { input: null, error: errorText(err) };
	}
})();
const input = parsed.input;
const parseError = parsed.error;

function errorText(err: unknown): string {
	const t = i18n.ts._mech._attitude;
	const tsx = i18n.tsx._mech._attitude;
	if (!(err instanceof AttitudeError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: ATTITUDE_MAX_LENGTH });
		case 'syntax': return t.invalid;
		case 'mode': return t.mode;
		case 'option': return err.mode === 'free' ? tsx.optionFree({ name: err.detail }) : tsx.optionSlew({ name: err.detail });
		case 'range': {
			const table: Record<string, { min: number; max: number; open?: boolean }> = err.mode === 'free' ? ATTITUDE_FREE_RANGES : ATTITUDE_SLEW_RANGES;
			if (!Object.hasOwn(table, err.detail)) return t.invalid;
			const r = table[err.detail];
			return r.open === true
				? tsx.rangeOpen({ name: err.detail, min: fmt(r.min), max: fmt(r.max) })
				: tsx.range({ name: err.detail, min: fmt(r.min), max: fmt(r.max) });
		}
		case 'gains': return t.gainsPair;
		case 'stiff': return tsx.stiff({ lam: fmt(Number(err.detail)), max: ATTITUDE_LAMBDA_MAX });
		case 'triangle': return t.triangle;
		default: return t.invalid;
	}
}

/** 打ち切ったときの文（終わりの時刻まで解けたら null） */
function stopText(stop: AttitudeStop, t: number): string | null {
	const tsx = i18n.tsx._mech._attitude;
	switch (stop) {
		case 'end': return null;
		case 'steps': return tsx.endSteps({ max: ATTITUDE_MAX_STEPS, t: fmt(t) });
		case 'time': return tsx.endTime({ ms: ATTITUDE_TIME_LIMIT_MS, t: fmt(t) });
		case 'diverged': return tsx.endDiverged({ t: fmt(t) });
	}
}

const title = (() => {
	if (input == null) return '';
	if (input.mode === 'free') return i18n.tsx._mech._attitude.titleFree({ J1: fmt(input.J[0]), J2: fmt(input.J[1]), J3: fmt(input.J[2]) });
	return i18n.tsx._mech._attitude.titleSlew({ J: fmt(input.J), th0: fmt(input.th0 * RAD), th: fmt(input.thDeg) });
})();

const view = computed(() => {
	if (input == null) return { error: parseError ?? i18n.ts._mech._attitude.invalid, title: '' };
	return { error: null, title };
});

// ---- 1 軸 ----

const slewLegend = [
	{ label: i18n.ts._mech._attitude.numeric, style: 0 },
	{ label: i18n.ts._mech._attitude.linear, style: 1 },
];

// 解くのは見えてから 1 回だけ（図の切り替えでは解き直さない）
const slewSolved = computed<{ r: SlewResult; lin: { t: number; th: number; w: number; u: number; hw: number }[] } | null>(() => {
	if (input == null || input.mode !== 'slew' || !seen.value) return null;
	const p = input;
	const r = solveSlew(p);
	// 飽和なしの線形の解を、数値解と同じ時刻で（ホイールは上限なしで J(θ̇₀ − θ̇)）
	const f = linearResponse(p.wn, p.zeta, p.th0 - p.th, p.w0);
	const lin = r.points.map(q => {
		const s = f(q.t);
		return { t: q.t, th: p.th + s.e, w: s.de, u: p.J * s.dde, hw: p.J * (p.w0 - s.de) };
	});
	return { r, lin };
});

const slewView = computed<{ r: SlewResult; axes: PlotAxes; series: { points: [number, number][]; style: number }[]; hlines: number[]; yLabel: string; stopText: string | null } | null>(() => {
	const s = slewSolved.value;
	if (s == null || input == null || input.mode !== 'slew') return null;
	const m = plotMode.value;
	const yOf = (q: { th: number; w: number; u: number; hw: number }): number =>
		m === 'angle' ? q.th * RAD : m === 'rate' ? q.w * RAD : m === 'torque' ? q.u : q.hw;
	const series = [
		{ points: s.r.points.map(q => [q.t, yOf(q)] as [number, number]), style: 0 },
		{ points: s.lin.map(q => [q.t, yOf(q)] as [number, number]), style: 1 },
	];
	const hlines = m === 'angle' ? [input.thDeg] : m === 'torque' ? [input.umax, -input.umax] : m === 'wheel' ? [input.hmax, -input.hmax] : [];
	// 上限の線が図に入るよう、軸の範囲には上限の線も含める（線形の解が大きく外れても、数値解が読めるよう上限の 2 倍までに抑える）
	const clipTo = m === 'torque' ? 2 * input.umax : m === 'wheel' ? 2 * input.hmax : Infinity;
	const forAxes = series.map(x => x.points.map(([t, y]) => [t, Math.max(-clipTo, Math.min(clipTo, y))] as [number, number]));
	forAxes.push(hlines.map(h => [0, h] as [number, number]));
	const axes = axesOf(forAxes, { zero: m !== 'angle', xRange: [0, s.r.end.t > 0 ? s.r.end.t : 1] });
	const yLabel = m === 'angle' ? 'θ °' : m === 'rate' ? 'θ̇ °/s' : m === 'torque' ? 'u N·m' : 'h_w N·m·s';
	return { r: s.r, axes, series, hlines, yLabel, stopText: stopText(s.r.stop, s.r.end.t) };
});

// ---- 3 軸 ----

const FREE_LEGEND = [
	{ label: 'ω1', style: 0 },
	{ label: 'ω2', style: 1 },
	{ label: 'ω3', style: 2 },
];

const freeSolved = computed<FreeResult | null>(() => {
	if (input == null || input.mode !== 'free' || !seen.value) return null;
	return solveFree(input);
});

const freeView = computed(() => {
	const r = freeSolved.value;
	if (r == null || input == null || input.mode !== 'free') return null;
	const series = [0, 1, 2].map(i => ({ points: r.points.map(p => [p.t, p.w[i] * RAD] as [number, number]), style: i }));
	const axes = axesOf(series.map(s => s.points), { zero: true, xRange: [0, r.tEnd > 0 ? r.tEnd : 1] });
	const J = input.J;
	// 箱の寸法と、角運動量の向き（慣性の座標で一定）
	const half = boxHalfSizes(J);
	const L = inertialMomentum(J, input.w, [1, 0, 0, 0]);
	const Ln = Math.hypot(...L);
	const Ldir: Vec3 | null = Ln > 0 ? [L[0] / Ln, L[1] / Ln, L[2] / Ln] : null;
	// 画面の大きさ: 箱の対角線の半分が図の高さの 0.4 に入るように
	const scale = 0.4 * SCENE_H / Math.hypot(...half);
	return { r, axes, series, mid: intermediateAxis(J), half, Ldir, scale, stopText: stopText(r.stop, r.tEnd) };
});

const time = ref(0);

const quat = computed<Quat>(() => {
	const v = freeView.value;
	if (v == null) return [1, 0, 0, 0];
	const i = Math.min(v.r.frames.length - 1, Math.max(0, Math.round(time.value / v.r.frameDt)));
	return v.r.frames[i];
});

function toScreen(p: [number, number], scale: number): [number, number] {
	return [CX + p[0] * scale, CY - p[1] * scale];
}

const faces = computed(() => {
	const v = freeView.value;
	if (v == null) return [];
	return boxFaces(quat.value, v.half).map(f => ({
		points: f.pts.map(p => toScreen(p, v.scale).map(x => x.toFixed(1)).join(',')).join(' '),
		// 正面に近い面ほど濃く
		opacity: (0.15 + 0.45 * f.shade).toFixed(2),
		axis: f.axis,
	}));
});

/** 機体の主軸（箱から少しはみ出す長さ） */
const bodyAxes = computed(() => {
	const v = freeView.value;
	if (v == null) return [];
	return [0, 1, 2].map(i => {
		const e: Vec3 = [0, 0, 0];
		e[i] = v.half[i] + 0.25;
		return toScreen(projectView(quatRotate(quat.value, e)), v.scale);
	});
});

/** 角運動量の向き（動かない） */
const momentumEnd = computed<[number, number]>(() => {
	const v = freeView.value;
	if (v == null || v.Ldir == null) return [CX, CY];
	const len = Math.hypot(...v.half) + 0.3;
	return toScreen(projectView([v.Ldir[0] * len, v.Ldir[1] * len, v.Ldir[2] * len]), v.scale);
});

/** 図の上の今の時刻の点 */
const freeMarkers = computed<[number, number][]>(() => {
	const v = freeView.value;
	if (v == null || time.value <= 0) return [];
	const pts = v.r.points;
	let k = 0;
	while (k + 1 < pts.length && pts[k + 1].t <= time.value) k++;
	return [0, 1, 2].map(i => [pts[k].t, pts[k].w[i] * RAD] as [number, number]);
});

const sceneEl = useTemplateRef('sceneEl');
// 押したときだけ動く（動きを減らす設定でも、押せば動かす）
const { playing, toggle, pause } = usePlayLoop(sceneEl, (dt) => {
	const v = freeView.value;
	if (v == null) return false;
	time.value = Math.min(v.r.tEnd, time.value + dt * v.r.tEnd / PLAY_SECONDS);
	return time.value < v.r.tEnd;
});

function reset() {
	pause();
	time.value = 0;
}
</script>

<style module lang="scss">
.modes {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-bottom: 4px;
}

.modeButton {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	font-size: 80%;
}

.active {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
}

.legend {
	font-size: 75%;
	margin: 2px 0;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.end {
	font-size: 80%;
}

.sat {
	font-size: 80%;
	color: var(--MI_THEME-warn);
}

.warn {
	font-size: 80%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 80%;
	opacity: 0.7;
}

.scene {
	width: 100%;
	height: auto;
}

.face {
	fill: var(--MI_THEME-accent);
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-linejoin: round;
}

.faceMid {
	fill: var(--MI_THEME-warn);
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-linejoin: round;
}

.axis {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.2;
	opacity: 0.7;
}

.axisMid {
	stroke: var(--MI_THEME-warn);
	stroke-width: 1.5;
}

.momentum {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	stroke-dasharray: 4 3;
	opacity: 0.6;
}

.label {
	fill: var(--MI_THEME-fg);
	font-size: 10px;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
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

.time {
	font-size: 80%;
	font-family: monospace;
	margin-left: 4px;
}
</style>
