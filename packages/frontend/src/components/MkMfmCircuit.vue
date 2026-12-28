<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[circuit sk-low R1=10k R2=10k C1=20n C2=10n GBW=1M]: フィルタとオペアンプの基本回路の、回路図・ボード線図・遮断周波数・Q（Mech-Misskey で追加） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="circuit" :pendingHeight="parsed.kind === 'ok' ? 600 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.drawing != null && view.gain != null && view.phase != null">
		<svg :class="$style.svg" :viewBox="`0 0 ${view.drawing.w} ${view.drawing.h}`" role="img" :aria-label="view.diagramLabel">
			<path :class="$style.wire" :d="view.drawing.path"/>
			<rect v-for="(b, i) in view.drawing.boxes" :key="`b${i}`" :class="$style.wire" :x="b.x" :y="b.y" :width="b.w" :height="b.h"/>
			<circle v-for="(p, i) in view.drawing.dots" :key="`d${i}`" :class="$style.dot" :cx="p[0]" :cy="p[1]" r="2"/>
			<circle v-for="(p, i) in view.drawing.terminals" :key="`t${i}`" :class="$style.wire" :cx="p[0]" :cy="p[1]" r="3"/>
			<text v-for="(t, i) in view.drawing.texts" :key="`x${i}`" :class="$style.text" :x="t.x" :y="t.y" :text-anchor="t.anchor">{{ t.text }}</text>
		</svg>
		<span v-if="view.values !== ''" :class="$style.info">{{ view.values }}</span>
		<MkMfmPlot v-bind="view.gain" xLabel="f [Hz]" :yLabel="i18n.ts._mech._control.gain" :ariaLabel="i18n.ts._mech._circuit.figGain"/>
		<MkMfmPlot v-bind="view.phase" xLabel="f [Hz]" :yLabel="i18n.ts._mech._control.phase" :ariaLabel="i18n.ts._mech._circuit.figPhase"/>
		<span v-if="view.lineNote != null" :class="$style.note">{{ view.lineNote }}</span>
		<span :class="$style.info">
			<span v-for="(line, i) in view.lines" :key="i">{{ line }}</span>
		</span>
		<span v-for="(note, i) in view.notes" :key="`n${i}`" :class="$style.note">{{ note }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { CIRCUIT_KINDS, CIRCUIT_MAX_LENGTH, CIRCUIT_RANGES, circuitKeys, engText, parseCircuit, solveCircuit, unitOf } from '@/utility/circuit.js';
import type { CircuitInput, CircuitKey, CircuitKind, CircuitParse, CircuitResult } from '@/utility/circuit.js';
import { drawCircuit } from '@/utility/circuit-draw.js';
import type { CircuitDrawing } from '@/utility/circuit-draw.js';
import { decadeTicks, niceRange, stepTicks } from '@/utility/control-plot.js';
import type { Tick } from '@/utility/control-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（種類と、R= C= L= R1= R2= C1= C2= GBW=） */
	source: string;
}>();

type Plot = PlotAxes & { series: { points: [number, number][]; muted?: boolean; style?: number }[]; hlines: number[]; markers?: [number, number][] };

/** 縦軸に描くゲインの幅の上限 [dB] */
const GAIN_SPAN = 120;

const seen = ref(false);

// 読むのは軽いので先に（場所取りの高さを決めるため）。解くのは見えてから
const parsed = computed(() => parseCircuit(props.source));

function kindName(kind: CircuitKind): string {
	switch (kind) {
		case 'rc-low': return i18n.ts._mech._circuit.rcLow;
		case 'rc-high': return i18n.ts._mech._circuit.rcHigh;
		case 'rlc-low': return i18n.ts._mech._circuit.rlcLow;
		case 'rlc-high': return i18n.ts._mech._circuit.rlcHigh;
		case 'rlc-band': return i18n.ts._mech._circuit.rlcBand;
		case 'rlc-notch': return i18n.ts._mech._circuit.rlcNotch;
		case 'sk-low': return i18n.ts._mech._circuit.skLow;
		case 'sk-high': return i18n.ts._mech._circuit.skHigh;
		case 'inverting': return i18n.ts._mech._circuit.inverting;
		case 'noninverting': return i18n.ts._mech._circuit.noninverting;
		case 'follower': return i18n.ts._mech._circuit.follower;
		case 'difference': return i18n.ts._mech._circuit.difference;
		case 'integrator': return i18n.ts._mech._circuit.integrator;
		case 'differentiator': return i18n.ts._mech._circuit.differentiator;
	}
}

function errorText(p: Extract<CircuitParse, { kind: 'error' }>): string {
	switch (p.code) {
		case 'tooLong': return i18n.tsx._mech._circuit.tooLong({ max: CIRCUIT_MAX_LENGTH });
		case 'kind': return i18n.tsx._mech._circuit.kind({ kinds: Object.keys(CIRCUIT_KINDS).join(' ') });
		case 'option': return i18n.tsx._mech._circuit.option({ key: p.key, keys: circuitKeys(p.circuit).join(' ') });
		case 'missing': return i18n.tsx._mech._circuit.missing({ key: p.key, keys: CIRCUIT_KINDS[p.circuit].parts.join(' ') });
		case 'value': return i18n.tsx._mech._circuit.value({ key: p.key, example: { 'Ω': '10k 4k7 4R7', F: '100n 2n2', H: '10m', Hz: '1M' }[unitOf(p.key as CircuitKey)] });
		case 'range': {
			const unit = unitOf(p.key as CircuitKey);
			return i18n.tsx._mech._circuit.range({ key: p.key, min: engText(CIRCUIT_RANGES[unit].min, unit), max: engText(CIRCUIT_RANGES[unit].max, unit) });
		}
	}
}

const db = (gain: number) => 20 * Math.log10(Math.abs(gain));
const hz = (f: number) => engText(f, 'Hz');

/** 周波数の目盛り。右の端は、軸の名前と重なるので出さない */
function hzTicks([lo, hi]: [number, number]): Tick[] {
	const every = Math.ceil((hi - lo) / 7);
	return decadeTicks(lo, lo + 5).concat(Array.from({ length: Math.max(0, hi - lo - 5) }, (_, i) => ({ v: lo + 6 + i, label: `1e${lo + 6 + i}` })))
		.filter(t => (t.v - lo) % every === 0 && t.v < hi - 0.1 * (hi - lo))
		.map(t => ({ v: t.v, label: t.v >= 3 && t.v < 15 ? `${10 ** (t.v % 3)}${['k', 'M', 'G', 'T'][Math.floor(t.v / 3) - 1]}` : t.label }));
}

function plotsOf(r: CircuitResult): { gain: Plot; phase: Plot } {
	const lines = r.unity != null ? [r.unity] : r.cutoffs;
	// 帯域除去の谷の底（−∞）や、ずっと下がる線で軸が伸びすぎないように、上から決まった幅で切る
	const finite = r.points.map(p => p.gainDb).filter(Number.isFinite);
	const top = Math.max(...finite, r.gain != null ? db(r.gain) : -Infinity);
	const gainRange = niceRange(Math.max(Math.min(...finite), top - GAIN_SPAN) - 3, top + 3, 20);
	const phases = r.points.map(p => p.phaseDeg).filter(Number.isFinite);
	const phaseRange = niceRange(Math.min(...phases) - 5, Math.max(...phases) + 5, 45);
	const axes = { xRange: r.range, xTicks: hzTicks(r.range) };
	const vertical = (range: [number, number]) => lines.map(f => ({ points: [[Math.log10(f), range[0]], [Math.log10(f), range[1]]] as [number, number][], muted: true, style: 1 }));
	const level = r.gain != null && r.cutoffs.length > 0 ? db(r.gain) - 10 * Math.log10(2) : null;
	return {
		gain: {
			...axes,
			yRange: gainRange,
			yTicks: stepTicks(gainRange[0], gainRange[1], 20),
			series: [...vertical(gainRange), { points: r.points.map(p => [Math.log10(p.f), p.gainDb]) }],
			hlines: [r.unity != null ? 0 : level ?? 0],
			markers: lines.map(f => [Math.log10(f), r.unity != null ? 0 : level ?? 0]),
		},
		phase: {
			...axes,
			yRange: phaseRange,
			yTicks: stepTicks(phaseRange[0], phaseRange[1], 45),
			series: [...vertical(phaseRange), { points: r.points.map(p => [Math.log10(p.f), p.phaseDeg]) }],
			hlines: [],
		},
	};
}

function linesOf(input: CircuitInput, r: CircuitResult): string[] {
	const lines: string[] = [];
	const filter = r.shape === 'low' || r.shape === 'high' || r.shape === 'band' || r.shape === 'notch';
	if (r.shape === 'flat' && r.gain != null) {
		if (input.kind === 'difference') lines.push(`Vout = ${fmt(r.gain)} (V2 − V1)`);
		lines.push(i18n.tsx._mech._circuit.gain({ g: fmt(r.gain).replace('-', '−'), db: fmt(db(r.gain)).replace('-', '−') }));
		const { R1, R2 } = input.parts;
		if (r.cutoffs.length > 0) {
			lines.push(i18n.tsx._mech._circuit.ampBand({ f: hz(r.cutoffs[0]) }));
			if (R1 != null && R2 != null) lines.push(`GBW / (1 + R2/R1) = ${hz(input.gbw ?? 0)} / ${fmt(1 + R2 / R1)}`);
		}
	}
	if (r.f0 != null && r.q != null) {
		const v = { f: hz(r.f0), q: fmt(r.q) };
		if (r.shape === 'band' || r.shape === 'notch') lines.push(i18n.tsx._mech._circuit.center(v));
		else if (r.idealCutoff != null) lines.push(i18n.tsx._mech._circuit.f0qIdeal(v));
		else lines.push(i18n.tsx._mech._circuit.f0q(v));
	}
	if (filter) {
		if (r.cutoffs.length === 0) {
			// 低域は 0 Hz で通過域の利得なので、この文は当てはまらない
			if (r.shape === 'high') lines.push(i18n.ts._mech._circuit.noCutoff);
		} else if (r.shape === 'band' || r.shape === 'notch') {
			lines.push(i18n.tsx._mech._circuit.cutoffs({ a: hz(r.cutoffs[0]), b: hz(r.cutoffs[1]) }));
			lines.push(i18n.tsx._mech._circuit.bandwidth({ b: hz(r.bandwidth ?? 0) }));
		} else {
			lines.push(r.idealCutoff == null ? i18n.tsx._mech._circuit.cutoff({ f: hz(r.cutoffs[0]) }) : i18n.tsx._mech._circuit.cutoffIdeal({ f: hz(r.cutoffs[0]), g: hz(r.idealCutoff) }));
			if (r.shape === 'high' && r.cutoffs.length > 1) lines.push(i18n.tsx._mech._circuit.highTop({ f: hz(r.cutoffs[1]) }));
		}
	}
	if (r.unity != null) lines.push(i18n.tsx._mech._circuit.unity({ f: hz(r.unity) }));
	if (r.peak != null) lines.push(i18n.tsx._mech._circuit.peak({ db: fmt(db(r.peak.gain)), f: hz(r.peak.f) }));
	return lines;
}

function notesOf(input: CircuitInput, r: CircuitResult): string[] {
	const notes: string[] = [];
	if (input.kind === 'difference') notes.push(i18n.ts._mech._circuit.notePair);
	if (r.shape === 'diff' && r.f0 != null) notes.push(i18n.ts._mech._circuit.noteDiff);
	if (!CIRCUIT_KINDS[input.kind].opamp) notes.push(i18n.ts._mech._circuit.noteLoad);
	else notes.push(input.gbw == null ? i18n.ts._mech._circuit.noteIdeal : i18n.ts._mech._circuit.noteGbw);
	return notes;
}

type View = { error: string | null; title: string; drawing: CircuitDrawing | null; diagramLabel: string; values: string; gain: Plot | null; phase: Plot | null; lineNote: string | null; lines: string[]; notes: string[] };

const view = computed<View>(() => {
	const none = { title: '', drawing: null, diagramLabel: '', values: '', gain: null, phase: null, lineNote: null, lines: [], notes: [] };
	const p = parsed.value;
	if (p.kind === 'error') return { ...none, error: errorText(p) };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const { input } = p;
	const r = solveCircuit(input);
	if (r == null) return { ...none, error: i18n.ts._mech._circuit.failed };
	const name = kindName(input.kind);
	// 読んだ値は必ず単位つきで出す（m と M の読み違えに気付けるように）
	const values = circuitKeys(input.kind).flatMap((key) => {
		const v = key === 'GBW' ? input.gbw : input.parts[key];
		return v == null ? [] : [`${key} = ${engText(v, unitOf(key))}`];
	}).join(i18n.ts._mech._punct.sep);
	return {
		error: null,
		title: name,
		drawing: drawCircuit(input),
		diagramLabel: values === '' ? i18n.tsx._mech._circuit.diagram({ name }) : `${i18n.tsx._mech._circuit.diagram({ name })}: ${values}`,
		values,
		...plotsOf(r),
		lineNote: r.unity != null ? i18n.ts._mech._circuit.lineUnity : r.cutoffs.length > 0 ? i18n.ts._mech._circuit.lineCutoff : null,
		lines: linesOf(input, r),
		notes: notesOf(input, r),
	};
});
</script>

<style module lang="scss">
.svg {
	display: block;
	width: 100%;
	height: auto;
}

.wire {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.1;
	stroke-linejoin: round;
}

.dot {
	fill: var(--MI_THEME-fg);
}

.text {
	fill: var(--MI_THEME-fg);
	font-size: 9px;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
