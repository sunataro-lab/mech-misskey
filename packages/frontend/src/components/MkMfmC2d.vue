<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[c2d 1/(s+1) T=0.1 method=zoh]: 伝達関数の離散化（零次ホールド・双一次変換）と z 平面の極・零点、連続と離散のステップ応答（Mech-Misskey で追加。mech.14） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="c2d" :pendingHeight="parsed.kind === 'ok' ? 560 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.input != null && view.solve != null">
		<span :class="$style.method">{{ view.methodLine }}</span>
		<span v-if="view.solve.kind === 'none'" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ noneText(view.solve.reason) }}</span>
		<template v-else>
			<span :class="$style.gz">G(z) = {{ formatTfZ(view.solve.result.gz) }}</span>
			<MkMfmComplexPlane
				:bounds="view.solve.result.bounds"
				:series="[]"
				:markers="markersOf(view.solve.result)"
				:unitCircle="true"
				:ariaLabel="`${i18n.ts._mech._c2d.figPlane}: G(z) = ${formatTfZ(view.solve.result.gz)}`"
			/>
			<span :class="$style.note">{{ i18n.ts._mech._c2d.legendPlane }}</span>
			<span v-if="view.solve.result.outside" :class="$style.note">{{ i18n.ts._mech._c2d.outside }}</span>
			<span :class="$style.info">
				<span :class="$style.head">{{ i18n.ts._mech._pzmap.poles }}</span>
				<span v-for="(e, i) in view.solve.result.poleGroups" :key="`p${i}`" :class="$style.entry">
					<span :class="$style.num">{{ formatRoot(e) }}</span>
					<span v-if="e.count > (e.im === 0 ? 1 : 2)" :class="$style.sub">{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._pzmap.multiple({ n: e.im === 0 ? e.count : e.count / 2 }) }}{{ i18n.ts._mech._punct.close }}</span>
					<span :class="$style.sub">|z| = {{ formatNumber(Math.hypot(e.re, e.im)) }}</span>
				</span>
				<span :class="$style.head">{{ i18n.ts._mech._pzmap.zeros }}</span>
				<span v-for="(e, i) in view.solve.result.zeroGroups" :key="`z${i}`" :class="$style.entry">
					<span :class="$style.num">{{ formatRoot(e) }}</span>
					<span v-if="e.count > (e.im === 0 ? 1 : 2)" :class="$style.sub">{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._pzmap.multiple({ n: e.im === 0 ? e.count : e.count / 2 }) }}{{ i18n.ts._mech._punct.close }}</span>
				</span>
				<span v-if="view.solve.result.zeroGroups.length === 0" :class="$style.sub">{{ i18n.ts._mech._control.none }}</span>
				<span :class="view.solve.result.stability === 'stable' ? $style.ok : view.solve.result.stability === 'marginal' ? $style.warnText : $style.ng">
					{{ stabilityText(view.solve.result.stability) }}
				</span>
				<span>{{ dcText(view.solve.result) }}</span>
			</span>
			<template v-if="view.plot != null">
				<MkMfmPlot
					v-bind="view.plot"
					:xLabel="i18n.ts._mech._control.time"
					:yLabel="i18n.ts._mech._control.output"
					:ariaLabel="i18n.ts._mech._c2d.figStep"
				/>
				<span :class="$style.note">{{ i18n.ts._mech._c2d.legendStep }}</span>
			</template>
			<span v-else-if="view.solve.result.stepSkipped != null" :class="$style.warn">
				<i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._c2d.samples({ span: formatNumber(view.solve.result.stepSkipped.span), need: view.solve.result.stepSkipped.need, max: C2D_MAX_SAMPLES }) }}
			</span>
			<span :class="$style.note">{{ view.input.method === 'zoh' ? i18n.ts._mech._c2d.noteZoh : i18n.ts._mech._c2d.noteTustin }}</span>
		</template>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmComplexPlane from '@/components/MkMfmComplexPlane.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { C2D_MAX_SAMPLES, C2D_T_MAX, C2D_T_MIN, formatTfZ, groupPoints, parseC2d, solveC2d } from '@/utility/c2d.js';
import type { C2dErrorCode, C2dInput, C2dNone, C2dResult, C2dSolve } from '@/utility/c2d.js';
import type { Complex } from '@/utility/control.js';
import type { Tick } from '@/utility/control-plot.js';
import { MAX_SOURCE_LENGTH, formatNumber } from '@/utility/control.js';
import { formatRoot } from '@/utility/control-complex.js';
import { formatTf } from '@/utility/control-view.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（伝達関数の式と T=・method=） */
	source: string;
}>();

const seen = ref(false);

type C2dPlot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][]; muted?: boolean }[];
	hlines: number[];
};

// 読むのは軽いので先に（場所取りの高さを決めるため）。解くのは見えてから
const parsed = computed(() => parseC2d(props.source));

function errorText(code: C2dErrorCode): string {
	const t = i18n.ts._mech._c2d;
	switch (code) {
		case 'tooLong': return i18n.tsx._mech._c2d.tooLong({ max: MAX_SOURCE_LENGTH });
		case 'order': return t.order;
		case 'improper': return i18n.ts._mech._control.improper;
		case 'zeroDenominator': return i18n.ts._mech._control.zeroDenominator;
		case 'period': return i18n.tsx._mech._c2d.period({ min: C2D_T_MIN.toExponential(0), max: String(C2D_T_MAX) });
		case 'method': return t.method;
		default: return t.invalid;
	}
}

function noneText(reason: C2dNone): string {
	const t = i18n.ts._mech._c2d;
	switch (reason) {
		case 'overflow': return t.overflow;
		case 'precision': return t.precision;
		case 'tustinPole': return t.tustinPole;
		default: return t.failed;
	}
}

function stabilityText(s: C2dResult['stability']): string {
	const t = i18n.ts._mech._c2d;
	return s === 'stable' ? t.stable : s === 'marginal' ? t.marginal : t.unstable;
}

function dcText(r: C2dResult): string {
	if (r.dcContinuous == null) return i18n.ts._mech._c2d.dcNone;
	// 連続にはあるが、離散の極が z = 1（のすぐ近く）にあって G(1) を出さない
	if (r.dcDiscrete == null) return i18n.tsx._mech._c2d.dcUnitPole({ c: formatNumber(r.dcContinuous) });
	return i18n.tsx._mech._c2d.dc({ c: formatNumber(r.dcContinuous), d: formatNumber(r.dcDiscrete) });
}

function markersOf(r: C2dResult): { p: Complex; shape: 'x' | 'o' }[] {
	return [
		...r.zeros.map(p => ({ p, shape: 'o' as const })),
		...groupPoints(r.poleGroups).map(p => ({ p, shape: 'x' as const })),
	];
}

/** ステップ応答のグラフ（連続は薄い線、離散は階段）。発散するものは ±(DC ゲインの 3 倍か 3) で切る（$[step] と同じ） */
function plotOf(r: C2dResult): C2dPlot | null {
	const step = r.step;
	if (step == null) return null;
	const ref = r.stability === 'stable' && r.dcContinuous != null ? r.dcContinuous : 1;
	const ys = [...step.continuous.map(([, y]) => y), ...step.samples].filter(Number.isFinite);
	const cap = Math.max(3, Math.abs(ref) * 3);
	const lo = Math.max(Math.min(0, ref, ...ys), -cap);
	const hi = Math.min(Math.max(0, ref, ...ys), cap);
	const yRange = niceRange(lo, hi);
	return {
		xRange: [0, step.tEnd],
		yRange,
		xTicks: niceTicks(0, step.tEnd, 5),
		yTicks: niceTicks(yRange[0], yRange[1], 4),
		series: [
			{ points: step.continuous, muted: true },
			{ points: step.stairs },
		],
		hlines: r.stability === 'stable' && r.dcContinuous != null ? [r.dcContinuous] : [],
	};
}

const view = computed<{ error: string | null; title: string; input: C2dInput | null; solve: C2dSolve | null; methodLine: string; plot: C2dPlot | null }>(() => {
	const none = { title: '', input: null, solve: null, methodLine: '', plot: null };
	const p = parsed.value;
	if (p.kind === 'error') return { ...none, error: errorText(p.code) };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const input = p.input;
	const solve = solveC2d(input);
	const methodName = input.method === 'zoh' ? i18n.ts._mech._c2d.zoh : i18n.ts._mech._c2d.tustin;
	return {
		error: null,
		title: `G(s) = ${formatTf(input.tf)}`,
		input,
		solve,
		methodLine: i18n.tsx._mech._c2d.methodLine({ method: methodName, t: formatNumber(input.t) }),
		plot: solve.kind === 'ok' ? plotOf(solve.result) : null,
	};
});
</script>

<style module lang="scss">
.method {
	font-size: 85%;
	opacity: 0.85;
}

.gz {
	font-size: 85%;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.9;
}

.head {
	margin-top: 2px;
	font-weight: bold;
	opacity: 0.8;
}

.entry {
	display: flex;
	flex-wrap: wrap;
	gap: 0 0.6em;
	padding-left: 0.8em;
}

.num {
	font-family: monospace;
}

.sub {
	opacity: 0.75;
}

.ok {
	color: var(--MI_THEME-success);
}

.ng {
	color: var(--MI_THEME-error);
}

.warnText {
	color: var(--MI_THEME-warn);
}

.warn {
	font-size: 85%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
