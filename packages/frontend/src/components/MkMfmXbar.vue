<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[xbar …]: X̄-R 管理図。1 行が 1 つの群（Mech-Misskey で追加。2026.12.0-mech.7） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="xbar" :pendingHeight="parsed.kind === 'ok' ? 420 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.result != null && view.xPlot != null && view.rPlot != null">
		<MkMfmPlot
			v-bind="view.xPlot"
			:xLabel="i18n.ts._mech._xbar.axisGroup"
			yLabel="X̄"
			:ariaLabel="i18n.ts._mech._xbar.figX"
		/>
		<MkMfmPlot
			v-bind="view.rPlot"
			:xLabel="i18n.ts._mech._xbar.axisGroup"
			yLabel="R"
			:ariaLabel="i18n.ts._mech._xbar.figR"
		/>
		<span :class="$style.note">{{ i18n.ts._mech._xbar.legend }}</span>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._xbar.grandMean }}</b> = {{ num(view.result.grandMean) }}</span>
			<span><b>{{ i18n.ts._mech._xbar.rBar }}</b> = {{ num(view.result.rBar) }}</span>
			<span>{{ i18n.tsx._mech._xbar.xLimits({ ucl: num(view.result.xbar.ucl), lcl: num(view.result.xbar.lcl) }) }}</span>
			<span>{{ i18n.tsx._mech._xbar.rLimits({ ucl: num(view.result.r.ucl), lcl: num(view.result.r.lcl) }) }}</span>
			<span><b>{{ i18n.ts._mech._xbar.sigma }}</b> = {{ num(view.result.sigma) }}</span>
			<span>{{ i18n.tsx._mech._xbar.size({ n: view.result.n, k: view.result.k }) }}</span>
			<span :class="$style.sub">{{ i18n.tsx._mech._xbar.constants({ n: view.result.n, a2: view.result.constants.A2, d3: view.result.constants.D3, d4: view.result.constants.D4, d2: view.result.constants.d2 }) }}</span>
		</span>
		<span v-if="view.result.xOut.length > 0" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ outText('x', view.result.xOut) }}</span>
		<span v-if="view.result.rOut.length > 0" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ outText('r', view.result.rOut) }}</span>
		<span v-if="view.result.xOut.length === 0 && view.result.rOut.length === 0" :class="$style.ok">{{ i18n.ts._mech._xbar.inControl }}</span>
		<span v-if="view.result.zeroRange" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._xbar.zeroRange }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._xbar.note }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { parseXbar, solveXbar } from '@/utility/xbar.js';
import type { XbarError, XbarLimits, XbarResult } from '@/utility/xbar.js';
import type { Tick } from '@/utility/control-plot.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（1 行に 1 つの群の値） */
	source: string;
}>();

const seen = ref(false);

type Plot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][]; muted?: boolean; style?: number; dots?: boolean }[];
	hlines: number[];
};

// 読むのは軽いので先に（場所取りの高さを決めるため）。計算は見えてから
const parsed = computed(() => parseXbar(props.source));

function num(v: number): string {
	return fmt(v, 5);
}

function errorText(e: XbarError): string {
	const t = i18n.ts._mech._xbar;
	const tsx = i18n.tsx._mech._xbar;
	switch (e.code) {
		case 'tooLong': return tsx.tooLong({ max: e.max });
		case 'empty': return t.empty;
		case 'args': return tsx.args({ name: e.name });
		case 'value': return tsx.value({ max: e.max.toExponential(0) });
		case 'groups': return tsx.groups({ count: e.count, min: e.min, max: e.max });
		case 'size': return tsx.groupSize({ size: e.size, min: e.min, max: e.max });
		case 'uneven': return tsx.uneven({ group: e.group, count: e.count, expected: e.expected });
		default: return t.invalid;
	}
}

/** 管理限界の外の群の番号（1 から）を並べる */
function outText(chart: 'x' | 'r', out: readonly number[]): string {
	const list = out.map(i => String(i + 1)).join(i18n.ts._mech._punct.sep);
	const tsx = i18n.tsx._mech._xbar;
	return chart === 'x' ? tsx.outX({ count: out.length, list }) : tsx.outR({ count: out.length, list });
}

/** 群の番号の目盛り（整数だけ。6 本程度まで） */
function groupTicks(k: number): Tick[] {
	const step = [1, 2, 5, 10].find(s => k / s <= 6) ?? 5;
	const ticks: Tick[] = [{ v: 1, label: '1' }];
	for (let v = step; v <= k; v += step) {
		if (v !== 1) ticks.push({ v, label: String(v) });
	}
	return ticks;
}

/** 点つきの線、CL（実線）、UCL・LCL（破線）、限界の外の点（■） */
function plotOf(values: readonly number[], lim: XbarLimits, out: readonly number[], floor: number | null): Plot {
	const k = values.length;
	const pts: [number, number][] = values.map((v, i): [number, number] => [i + 1, v]);
	const outSet = new Set(out);
	const lo = Math.min(lim.lcl, ...values);
	const hi = Math.max(lim.ucl, ...values);
	let yRange = niceRange(lo, hi);
	if (floor != null && yRange[0] < floor && lo >= floor) yRange = [floor, yRange[1]];
	return {
		xRange: [0.5, k + 0.5],
		yRange,
		xTicks: groupTicks(k),
		yTicks: niceTicks(yRange[0], yRange[1], 4),
		series: [
			{ points: [[0.5, lim.cl], [k + 0.5, lim.cl]], muted: true },
			{ points: pts },
			{ points: pts.filter((_, i) => !outSet.has(i)), dots: true, style: 1 },
			{ points: pts.filter((_, i) => outSet.has(i)), dots: true, style: 3 },
		],
		hlines: [lim.ucl, lim.lcl],
	};
}

const view = computed<{ error: string | null; title: string; result: XbarResult | null; xPlot: Plot | null; rPlot: Plot | null }>(() => {
	const none = { title: '', result: null, xPlot: null, rPlot: null };
	const p = parsed.value;
	if (p.kind === 'error') return { ...none, error: errorText(p.error) };
	if (!seen.value) return { ...none, error: null };
	const result = solveXbar(p.groups);
	return {
		error: null,
		title: i18n.ts._mech._xbar.title,
		result,
		xPlot: plotOf(result.means, result.xbar, result.xOut, null),
		// 範囲は 0 より小さくならないので、軸も 0 から
		rPlot: plotOf(result.ranges, result.r, result.rOut, 0),
	};
});
</script>

<style module lang="scss">
.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.9;
}

.sub {
	opacity: 0.75;
}

.ok {
	font-size: 85%;
	color: var(--MI_THEME-success);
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
