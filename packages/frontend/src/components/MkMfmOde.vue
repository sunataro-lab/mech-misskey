<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[ode x'=v; v'=-x-0.2*v x0=1 t=0,20]: 1 階の連立常微分方程式（状態 4 つまで）の時刻歴。状態が 2 つなら相平面も（Mech-Misskey で追加。mech.12） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="ode" :pendingHeight="input != null ? 210 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._ode.title : ''">
	<template v-if="input != null && view.axes != null">
		<span v-if="input.names.length === 2" :class="$style.modes" role="group" :aria-label="i18n.ts._mech._viewSwitch">
			<button class="_button" :class="[$style.modeButton, mode === 'time' ? $style.active : null]" type="button" :aria-pressed="mode === 'time'" @keydown.enter.stop @click="mode = 'time'">{{ i18n.ts._mech._ode.time }}</button>
			<button class="_button" :class="[$style.modeButton, mode === 'phase' ? $style.active : null]" type="button" :aria-pressed="mode === 'phase'" @keydown.enter.stop @click="mode = 'phase'">{{ i18n.ts._mech._ode.phase }}</button>
		</span>
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="view.markers" :xLabel="view.xLabel" :yLabel="view.yLabel" :ariaLabel="i18n.ts._mech._ode.plot"/>
		<MkMfmLegend v-if="mode === 'time'" :class="$style.legend" :items="legend"/>
		<span v-else :class="$style.note">{{ i18n.ts._mech._ode.phaseNote }}</span>
		<span v-if="view.stop != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ view.stop }}</span>
		<span :class="$style.note">{{ view.info }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { ODE_EXPR_MAX_LENGTH, ODE_MAX_LENGTH, ODE_MAX_STATES, ODE_MAX_STEPS, ODE_TIME_LIMIT_MS, OdeError, parseOde, solveOde } from '@/utility/mech-ode.js';
import type { OdeInput, OdeResult } from '@/utility/mech-ode.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（; か改行で区切った x'=… の式と、状態0=・t=・rtol=・atol=） */
	source: string;
}>();

// 描く範囲の幅と高さ（MkMfmPlot の 300×140 から余白を除いたもの）。相平面を同じ縮尺にするのに使う
const PLOT_W = 260;
const PLOT_H = 120;

const seen = ref(false);
const mode = ref<'time' | 'phase'>('time');

// 読むのは 1 回だけ（解くのは見えてから）
let input: OdeInput | null = null;
let parseError: string | null = null;
try {
	input = parseOde(props.source);
} catch (err) {
	parseError = errorText(err);
}

function errorText(err: unknown): string {
	const t = i18n.ts._mech._ode;
	const tsx = i18n.tsx._mech._ode;
	if (!(err instanceof OdeError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: ODE_MAX_LENGTH, exprMax: ODE_EXPR_MAX_LENGTH });
		case 'tooMany': return tsx.tooMany({ max: ODE_MAX_STATES });
		case 'noEquation': return t.noEquation;
		case 'duplicate': return tsx.duplicate({ name: err.detail });
		case 'reserved': return tsx.reserved({ name: err.detail });
		case 'expr': return tsx.expr({ name: err.detail });
		case 'option': return tsx.option({ name: err.detail });
		case 'range': return t.range;
		default: return t.invalid;
	}
}

const legend = (input?.names ?? []).map((n, i) => ({ label: `${n}(t)`, style: i }));

// 解くのは見えてから 1 回だけ（表示の切り替えでは解き直さない）
const solved = computed<OdeResult | null>(() => {
	if (input == null || !seen.value) return null;
	return solveOde(input);
});

/** 相平面の軸。縦と横の 1 目盛りの長さをそろえるため、狭い方の範囲を広げる */
function equalAxes(points: [number, number][]): PlotAxes {
	let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
	for (const [x, y] of points) {
		if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
		x0 = Math.min(x0, x); x1 = Math.max(x1, x);
		y0 = Math.min(y0, y); y1 = Math.max(y1, y);
	}
	if (!Number.isFinite(x0)) { x0 = -1; x1 = 1; y0 = -1; y1 = 1; }
	const pad = (a: number, b: number): [number, number] => b > a ? [a, b] : niceRange(a, b);
	[x0, x1] = pad(x0, x1);
	[y0, y1] = pad(y0, y1);
	// 1 px あたりの値を大きい方にそろえ、真ん中を保って広げる
	const s = Math.max((x1 - x0) / PLOT_W, (y1 - y0) / PLOT_H) * 1.05;
	const cx = (x0 + x1) / 2;
	const cy = (y0 + y1) / 2;
	const xRange: [number, number] = [cx - s * PLOT_W / 2, cx + s * PLOT_W / 2];
	const yRange: [number, number] = [cy - s * PLOT_H / 2, cy + s * PLOT_H / 2];
	return { xRange, yRange, xTicks: niceTicks(xRange[0], xRange[1], 5), yTicks: niceTicks(yRange[0], yRange[1], 4) };
}

function stopText(r: OdeResult): string | null {
	const tsx = i18n.tsx._mech._ode;
	const t = fmt(r.tEnd);
	switch (r.stop) {
		case null: return null;
		case 'steps': return tsx.stopSteps({ max: ODE_MAX_STEPS, t });
		case 'time': return tsx.stopTime({ ms: ODE_TIME_LIMIT_MS, t });
		case 'stiff': return tsx.stopStiff({ t });
		case 'hmin': return tsx.stopHmin({ t });
		case 'diverged': return tsx.stopDiverged({ t });
	}
}

const view = computed(() => {
	const none = {
		axes: null as PlotAxes | null,
		series: [] as { points: [number, number][]; style: number }[],
		markers: [] as [number, number][],
		xLabel: '',
		yLabel: '',
		stop: null as string | null,
		info: '',
	};
	if (input == null) return { ...none, error: parseError ?? i18n.ts._mech._ode.invalid };
	const r = solved.value;
	if (r == null) return { ...none, error: null };
	const info = i18n.tsx._mech._ode.info({ steps: r.steps, rejected: r.rejected, rtol: fmt(input.rtol, 2), atol: fmt(input.atol, 2) });
	const stop = stopText(r);
	if (mode.value === 'phase' && r.y.length === 2) {
		const points = r.y[0].map((v, i) => [v, r.y[1][i]] as [number, number]);
		return {
			error: null,
			axes: equalAxes(points),
			series: [{ points, style: 0 }],
			markers: [[r.y[0][0], r.y[1][0]] as [number, number]],
			xLabel: input.names[0],
			yLabel: input.names[1],
			stop,
			info,
		};
	}
	const series = r.y.map((row, k) => ({ points: row.map((v, i) => [r.t[i], v] as [number, number]), style: k }));
	return {
		error: null,
		axes: axesOf(series.map(s => s.points), { xRange: [input.t0, input.t1] }),
		series,
		markers: [] as [number, number][],
		xLabel: 't',
		yLabel: '',
		stop,
		info,
	};
});
</script>

<style module lang="scss">
.modes {
	display: flex;
	gap: 6px;
	margin-bottom: 4px;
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

.legend {
	font-size: 75%;
	font-family: monospace;
	margin: 2px 0;
}

.warn {
	font-size: 80%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 80%;
	opacity: 0.7;
}
</style>
