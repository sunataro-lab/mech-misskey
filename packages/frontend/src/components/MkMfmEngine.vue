<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[engine 1000,90;2000,130;…]・$[engine T=150@4000 P=80@6000]: エンジンの性能曲線（Mech-Misskey で追加。2026.12.0-mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="engine" :pendingHeight="parsed.kind === 'ok' ? 400 : undefined" :error="seen ? error : null" :title="view?.title ?? ''">
	<template v-if="view != null">
		<MkMfmPlot v-bind="view.torquePlot" :xLabel="i18n.ts._mech._engine.speedAxis" yLabel="T [N·m]" :ariaLabel="i18n.ts._mech._engine.figTorque"/>
		<MkMfmPlot v-bind="view.powerPlot" :xLabel="i18n.ts._mech._engine.speedAxis" yLabel="P [kW]" :ariaLabel="i18n.ts._mech._engine.figPower"/>
		<span :class="$style.note">{{ i18n.ts._mech._engine.legend }}</span>
		<span :class="$style.info">
			<span v-for="l in view.lines" :key="l.name"><b>{{ l.name }}</b>: {{ l.value }}</span>
		</span>
		<span v-if="view.warn != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ view.warn }}</span>
		<span v-if="view.formula != null" :class="$style.formula">{{ view.formula }}</span>
		<span v-if="view.peakNote != null" :class="$style.note">{{ view.peakNote }}</span>
		<span :class="$style.note">{{ view.note }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import {
	ENGINE_POINTS_MAX,
	ENGINE_POINTS_MIN,
	LK_SHIFT_LIMIT,
	VEHICLE_MAX_LENGTH,
	engineKnees,
	enginePeaks,
	engineTorque,
	lkPeakShift,
	lkPowerPeak,
	meanEffectivePressure,
	meanPistonSpeed,
	parseEngine,
	powerKw,
} from '@/utility/vehicle.js';
import type { EngineInput, VehicleError } from '@/utility/vehicle.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（点の表か T=・P=。ほかに vd=・s=・nmax=・stroke2） */
	source: string;
}>();

const seen = ref(false);
const parsed = computed(() => parseEngine(props.source));

const error = computed(() => parsed.value.kind === 'error' ? errorText(parsed.value) : null);

function errorText(e: VehicleError): string {
	const t = i18n.ts._mech._engine;
	const tsx = i18n.tsx._mech._engine;
	const key = e.key ?? '';
	switch (e.code) {
		case 'tooLong': return tsx.tooLong({ max: VEHICLE_MAX_LENGTH });
		case 'option': return tsx.option({ key });
		case 'range': return tsx.range({ key, min: fmt(e.min ?? 0), max: fmt(e.max ?? 0), unit: e.unit ?? '' });
		case 'rangeOpen': return tsx.rangeOpen({ key, min: fmt(e.min ?? 0), max: fmt(e.max ?? 0), unit: e.unit ?? '' });
		case 'need': return tsx.need({ key });
		case 'pair': return tsx.pair({ key });
		case 'points': return tsx.points({ min: ENGINE_POINTS_MIN, max: ENGINE_POINTS_MAX, n: e.value ?? 0 });
		case 'atSpace': return t.atSpace;
		case 'pointForm': return t.pointForm;
		case 'pointOrder': return t.pointOrder;
		case 'speedOrder': return t.speedOrder;
		case 'torqueOrder': return t.torqueOrder;
		case 'torqueSign': return t.torqueSign;
		case 'engineBoth': return t.engineBoth;
		case 'needVd': return t.needVd;
		default: return t.invalid;
	}
}

/** 曲線の点の数（区間を等分する数。折れ目と山は別に足す） */
const CURVE_POINTS = 120;

function speeds(i: EngineInput): number[] {
	const ns = Array.from({ length: CURVE_POINTS + 1 }, (_, k) => i.nMin + (i.nMax - i.nMin) * k / CURVE_POINTS);
	ns.push(...engineKnees(i.curve).filter(n => n < i.nMax));
	return ns.sort((a, b) => a - b);
}

function plotOf(i: EngineInput, ns: number[], f: (n: number) => number, mark: number) {
	const points = ns.map((n): [number, number] => [n, f(n)]);
	// 横軸は曲線の範囲、縦軸は 0 から（上は軸の名前と重ならないだけ空ける）
	const top = Math.max(...points.map(p => p[1]), f(mark)) * 1.15;
	return {
		xRange: [i.nMin, i.nMax] as [number, number],
		yRange: [0, top] as [number, number],
		// 右の端の目盛りは、軸の名前と重なるので出さない
		xTicks: niceTicks(i.nMin, i.nMax, 6).filter(t => t.v < i.nMin + 0.82 * (i.nMax - i.nMin)),
		yTicks: niceTicks(0, top, 4),
		series: [{ points, style: 0 }],
		markers: [[mark, f(mark)]] as [number, number][],
	};
}

const view = computed(() => {
	const p = parsed.value;
	// 計算は見えてから
	if (p.kind === 'error' || !seen.value) return null;
	const { input } = p;
	const { curve } = input;
	const t = i18n.ts._mech._engine;
	const tsx = i18n.tsx._mech._engine;
	const peaks = enginePeaks(curve, input.nMin, input.nMax);
	const lines = [
		{ name: t.maxTorque, value: tsx.at({ v: `${fmt(peaks.torque.T)} N·m`, n: fmt(peaks.torque.n) }) },
		{ name: t.maxPower, value: tsx.at({ v: `${fmt(peaks.power.P)} kW`, n: fmt(peaks.power.n) }) },
	];
	if (input.vd != null) {
		const pme = (T: number) => fmt(meanEffectivePressure(T, input.vd ?? NaN, input.twoStroke), 3);
		lines.push({
			name: `${t.pme}${i18n.ts._mech._punct.open}${input.twoStroke ? t.stroke2 : t.stroke4}${i18n.ts._mech._punct.close}`,
			value: tsx.pmeValue({ a: pme(peaks.torque.T), b: pme(peaks.power.T) }),
		});
	}
	if (input.stroke != null) {
		lines.push({
			name: t.piston,
			value: tsx.pistonValue({ a: fmt(meanPistonSpeed(input.stroke, peaks.power.n), 3), n: fmt(input.nMax), b: fmt(meanPistonSpeed(input.stroke, input.nMax), 3) }),
		});
	}
	let warn: string | null = null;
	let peakNote: string | null = null;
	let formula: string | null = null;
	let note: string = t.notePoints;
	let title = '';
	if (curve.kind === 'lk') {
		title = tsx.title2({ t: fmt(curve.Tm), nt: fmt(curve.nT), p: fmt(curve.PN), np: fmt(curve.nN) });
		const shift = lkPeakShift(curve);
		const d = { n: fmt(lkPowerPeak(curve)), d: fmt(Math.abs(shift) * 100, 2) };
		if (Math.abs(shift) > LK_SHIFT_LIMIT) warn = tsx.shiftWarn(d);
		else peakNote = tsx.peakNote(d);
		formula = tsx.formula({ a: fmt(curve.A), b: fmt(curve.B), c: fmt(curve.C), n: fmt(curve.nN) });
		note = t.note2;
	} else title = tsx.titlePoints({ n: curve.points.length });
	const ns = speeds(input);
	return {
		title,
		lines,
		warn,
		peakNote,
		formula,
		note,
		torquePlot: plotOf(input, ns, n => engineTorque(curve, n), peaks.torque.n),
		powerPlot: plotOf(input, ns, n => powerKw(engineTorque(curve, n), n), peaks.power.n),
	};
});
</script>

<style module lang="scss">
.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.9;
	overflow-wrap: anywhere;
}

.formula {
	font-size: 80%;
	font-family: monospace;
	overflow-wrap: anywhere;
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
