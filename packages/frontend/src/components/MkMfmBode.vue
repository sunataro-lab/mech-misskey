<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[bode (s+1)/(s^2+2s+10)]: ボード線図とゲイン余裕・位相余裕（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="$style.root">
	<span v-if="!seen" :class="$style.pending"></span>
	<span v-else-if="view.error != null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i> {{ view.error }}
		<code :class="$style.source">{{ source }}</code>
	</span>
	<template v-else>
		<span :class="$style.title">G(s) = {{ view.tfText }}</span>
		<MkMfmPlot
			:xRange="view.xRange"
			:yRange="view.gainRange"
			:xTicks="view.xTicks"
			:yTicks="view.gainTicks"
			:series="[{ points: view.gain }]"
			:hlines="[0]"
			:markers="view.gainMarkers"
			:yLabel="i18n.ts._mech._control.gain"
			:ariaLabel="`${i18n.ts._mech._control.gain}: G(s) = ${view.tfText}`"
		/>
		<MkMfmPlot
			:xRange="view.xRange"
			:yRange="view.phaseRange"
			:xTicks="view.xTicks"
			:yTicks="view.phaseTicks"
			:series="[{ points: view.phase }]"
			:hlines="view.phaseLines"
			:markers="view.phaseMarkers"
			:xLabel="i18n.ts._mech._control.frequency"
			:yLabel="i18n.ts._mech._control.phase"
			:ariaLabel="`${i18n.ts._mech._control.phase}: G(s) = ${view.tfText}`"
		/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._control.gainMargin }}: {{ view.gmText }}</span>
			<span>{{ i18n.ts._mech._control.phaseMargin }}: {{ view.pmText }}</span>
			<span v-if="view.peakText != null">{{ i18n.ts._mech._control.peakGain }}: {{ view.peakText }}</span>
			<span :class="view.closedLoop === 'stable' ? $style.ok : view.closedLoop === 'marginal' ? $style.warn : $style.ng">{{ view.closedLoop === 'stable' ? i18n.ts._mech._control.closedLoopStable : view.closedLoop === 'marginal' ? i18n.ts._mech._nyquist.marginal : i18n.ts._mech._control.closedLoopUnstable }}</span>
		</span>
	</template>
</span>
</template>

<script lang="ts" setup>
import { computed, useTemplateRef } from 'vue';
import type { Stability } from '@/utility/control.js';
import type { Tick } from '@/utility/control-plot.js';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { autoFrequencyRange, bode, closedLoopPoles, formatNumber, parseTransferFunction, splitControlSource, stabilityOf } from '@/utility/control.js';
import { decadeTicks, niceRange, stepTicks } from '@/utility/control-plot.js';
import { controlErrorMessage, formatTf } from '@/utility/control-view.js';
import { useSeenOnce } from '@/utility/mech-seen.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（式と、wmin= / wmax= のつまみ） */
	source: string;
}>();

type View = {
	error: string | null;
	tfText: string;
	xRange: [number, number];
	xTicks: Tick[];
	gain: [number, number][];
	gainRange: [number, number];
	gainTicks: Tick[];
	gainMarkers: [number, number][];
	phase: [number, number][];
	phaseRange: [number, number];
	phaseTicks: Tick[];
	phaseLines: number[];
	phaseMarkers: [number, number][];
	gmText: string;
	pmText: string;
	/** ゲインの山（共振など）。無ければ null */
	peakText: string | null;
	/** 単位フィードバックの閉ループの安定性 */
	closedLoop: Stability;
};

const EMPTY: Omit<View, 'error'> = {
	tfText: '', xRange: [0, 1], xTicks: [], gain: [], gainRange: [0, 1], gainTicks: [], gainMarkers: [],
	phase: [], phaseRange: [0, 1], phaseTicks: [], phaseLines: [], phaseMarkers: [], gmText: '', pmText: '', peakText: null, closedLoop: 'stable',
};

// 見えてから計算する（タイムラインに並んでも、画面の外のものは解かない）
const rootEl = useTemplateRef('rootEl');
const seen = useSeenOnce(rootEl);

const view = computed<View>(() => {
	const split = splitControlSource(props.source, ['wmin', 'wmax']);
	if (split == null) return { ...EMPTY, error: i18n.ts._mech._control.invalid };
	try {
		const tf = parseTransferFunction(split.expr);
		let [lo, hi] = autoFrequencyRange(tf);
		// wmin / wmax は rad/s で指定する（10 の何乗かに直す）
		if (split.options.wmin != null && split.options.wmin > 0) lo = Math.log10(split.options.wmin);
		if (split.options.wmax != null && split.options.wmax > 0) hi = Math.log10(split.options.wmax);
		if (!(hi > lo) || hi - lo > 10) return { ...EMPTY, error: i18n.ts._mech._control.invalid };
		const result = bode(tf, [lo, hi]);

		const gain = result.points.map(p => [Math.log10(p.w), p.gainDb] as [number, number]);
		const phase = result.points.map(p => [Math.log10(p.w), p.phaseDeg] as [number, number]);
		const gains = gain.map(([, g]) => g).filter(Number.isFinite);
		const gMax = Math.max(...gains, 0);
		// 深い谷（零点が虚軸の上にあるときの −∞ など）で軸が伸びすぎないように、上から 200 dB までで切る
		const gMin = Math.max(Math.min(...gains, 0), gMax - 200);
		const gainRange = gMax > gMin ? niceRange(gMin, gMax, 20) : [-20, 20] as [number, number];
		const phases = phase.map(([, p]) => p);
		const pMin = Math.min(...phases, 0);
		const pMax = Math.max(...phases, 0);
		const phaseRange = pMax > pMin ? niceRange(pMin, pMax, 90) : [-90, 90] as [number, number];

		const phaseLines: number[] = [];
		for (let line = -180; line >= phaseRange[0]; line -= 360) phaseLines.push(line);
		for (let line = 180; line <= phaseRange[1]; line += 360) phaseLines.push(line);

		const gm = result.gainMargin;
		const pm = result.phaseMargin;
		const peak = result.peak;
		// 余裕は描く範囲の外でも探すので、印は範囲の中のものだけ
		const drawn = (w: number) => Math.log10(w) >= lo && Math.log10(w) <= hi;
		return {
			error: null,
			tfText: formatTf(tf),
			xRange: [lo, hi],
			xTicks: decadeTicks(lo, hi),
			gain,
			gainRange,
			gainTicks: stepTicks(gainRange[0], gainRange[1], 20),
			gainMarkers: pm != null && drawn(pm.w) ? [[Math.log10(pm.w), 0]] : [],
			phase,
			phaseRange,
			phaseTicks: stepTicks(phaseRange[0], phaseRange[1], 45),
			phaseLines,
			phaseMarkers: gm != null && drawn(gm.w) ? [[Math.log10(gm.w), phaseAt(result.points, gm.w)]] : [],
			gmText: gm == null ? '∞' : `${gm.db === -Infinity ? '−∞' : formatNumber(gm.db)} dB${i18n.ts._mech._punct.open}ω = ${formatNumber(gm.w)} rad/s${i18n.ts._mech._punct.close}`,
			pmText: pm == null ? i18n.ts._mech._control.none : `${formatNumber(pm.deg)}°${i18n.ts._mech._punct.open}ω = ${formatNumber(pm.w)} rad/s${i18n.ts._mech._punct.close}`,
			peakText: peak == null ? null : `${peak.db === Infinity ? '∞' : `${formatNumber(peak.db)} dB`}${i18n.ts._mech._punct.open}ω = ${formatNumber(peak.w)} rad/s${i18n.ts._mech._punct.close}`,
			closedLoop: stabilityOf(closedLoopPoles(tf)),
		};
	} catch (err) {
		return { ...EMPTY, error: controlErrorMessage(err) };
	}
});

function phaseAt(points: { w: number; phaseDeg: number }[], w: number): number {
	const i = points.findIndex(p => p.w >= w);
	if (i <= 0) return points[0]?.phaseDeg ?? 0;
	const a = points[i - 1];
	const b = points[i];
	const t = (Math.log10(w) - Math.log10(a.w)) / (Math.log10(b.w) - Math.log10(a.w));
	return a.phaseDeg + t * (b.phaseDeg - a.phaseDeg);
}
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
	font-size: 85%;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.85;
}

.ok {
	color: var(--MI_THEME-success);
}

.ng {
	color: var(--MI_THEME-error);
}

.warn {
	color: var(--MI_THEME-warn);
}

.pending {
	display: block;
	min-height: 420px;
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
