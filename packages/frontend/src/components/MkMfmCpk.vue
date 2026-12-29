<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[cpk lsl=… usl=…]: 工程能力指数（Cp・Cpk・Pp・Ppk）とヒストグラム（Mech-Misskey で追加。2026.12.0-mech.7） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="cpk" :pendingHeight="parsed.kind === 'ok' ? 400 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.result != null">
		<template v-if="view.plot != null">
			<MkMfmPlot
				v-bind="view.plot"
				:xLabel="i18n.ts._mech._cpk.axisValue"
				:yLabel="i18n.ts._mech._cpk.axisCount"
				:ariaLabel="i18n.ts._mech._cpk.fig"
			/>
			<span :class="$style.note">{{ i18n.ts._mech._cpk.legend }}</span>
		</template>
		<span :class="$style.info">
			<span>N = {{ view.result.count }}{{ i18n.ts._mech._punct.sep }}x̄ = {{ num(view.result.mu) }}{{ i18n.ts._mech._punct.sep }}s = {{ num(view.result.s) }}</span>
			<span v-if="view.result.sigmaW != null && view.result.n != null">{{ i18n.tsx._mech._cpk.sigmaW({ v: num(view.result.sigmaW), n: view.result.n, k: view.groups }) }}</span>
		</span>
		<span v-if="view.result.overall == null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._cpk.sigmaZero }}</span>
		<template v-else>
			<span :class="$style.info">
				<template v-if="view.result.within != null">
					<span><b>{{ indexLine('C', view.result.within) }}</b></span>
					<span v-if="sideText(view.result.within) != null" :class="$style.sub">{{ sideText(view.result.within) }}</span>
				</template>
				<span><b>{{ indexLine('P', view.result.overall) }}</b></span>
				<span v-if="sideText(view.result.overall) != null" :class="$style.sub">{{ sideText(view.result.overall) }}</span>
			</span>
			<span v-if="view.result.sigmaW == null" :class="$style.note">{{ i18n.ts._mech._cpk.noGroups }}</span>
			<span v-else-if="view.result.within == null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._cpk.sigmaWZero }}</span>
			<span :class="$style.info">
				<span :class="$style.head">{{ i18n.ts._mech._cpk.expected }}</span>
				<span v-if="view.result.within != null" :class="$style.entry">{{ ppmLine(i18n.ts._mech._cpk.byWithin, view.result.within) }}</span>
				<span :class="$style.entry">{{ ppmLine(i18n.ts._mech._cpk.byOverall, view.result.overall) }}</span>
			</span>
		</template>
		<span :class="$style.info">
			<span>{{ actualText(view.result) }}</span>
		</span>
		<span :class="$style.note">{{ i18n.ts._mech._cpk.noteNormal }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { PPM_FLOOR, densityCurve, formatPpm, parseCpk, solveCpk } from '@/utility/cpk.js';
import type { Capability, CpkError, CpkResult, CpkSpec } from '@/utility/cpk.js';
import type { Tick } from '@/utility/control-plot.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（最初の行に lsl=・usl=、あとは値。1 行を 1 つの群にできる） */
	source: string;
}>();

const seen = ref(false);

type Plot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][]; muted?: boolean; style?: number }[];
	bands: { from: number; to: number; label?: string }[];
};

// 読むのは軽いので先に（場所取りの高さを決めるため）。計算は見えてから
const parsed = computed(() => parseCpk(props.source));

function num(v: number): string {
	return fmt(v, 5);
}

function idx(v: number): string {
	return fmt(v, 3);
}

function errorText(e: CpkError): string {
	const t = i18n.ts._mech._cpk;
	const tsx = i18n.tsx._mech._cpk;
	switch (e.code) {
		case 'tooLong': return tsx.tooLong({ max: e.max });
		case 'empty': return t.empty;
		case 'spec': return t.spec;
		case 'specOrder': return t.specOrder;
		case 'specValue': return tsx.specValue({ name: e.name });
		case 'args': return tsx.args({ name: e.name });
		case 'value': return tsx.value({ max: e.max.toExponential(0) });
		case 'small': return tsx.small({ min: e.min.toExponential(0) });
		case 'count': return tsx.count({ count: e.count, min: e.min, max: e.max });
		default: return t.invalid;
	}
}

function specText(spec: CpkSpec): string {
	const parts: string[] = [];
	if (spec.lsl != null) parts.push(`LSL = ${num(spec.lsl)}`);
	if (spec.usl != null) parts.push(`USL = ${num(spec.usl)}`);
	return parts.join(i18n.ts._mech._punct.sep);
}

/** Cp・Cpk（kind = 'C'）か Pp・Ppk（kind = 'P'）の行。片側の規格なら Cp・Pp は出さない */
function indexLine(kind: 'C' | 'P', c: Capability): string {
	const parts: string[] = [];
	if (c.cp != null) parts.push(`${kind}p = ${idx(c.cp)}`);
	parts.push(`${kind}pk = ${idx(c.cpk)}`);
	return parts.join(i18n.ts._mech._punct.sep);
}

/** 両側の規格なら上側と下側の指数を、片側ならどちらの側かを書く */
function sideText(c: Capability): string | null {
	if (c.cpu != null && c.cpl != null) return `CPU = ${idx(c.cpu)}${i18n.ts._mech._punct.sep}CPL = ${idx(c.cpl)}`;
	return c.cpu != null ? i18n.ts._mech._cpk.upperOnly : i18n.ts._mech._cpk.lowerOnly;
}

function ppmText(v: number): string {
	const s = formatPpm(v);
	return s != null ? `${s} ppm` : i18n.tsx._mech._cpk.ppmBelow({ v: PPM_FLOOR });
}

function ppmLine(label: string, c: Capability): string {
	const parts: string[] = [];
	if (c.ppmUpper != null) parts.push(i18n.tsx._mech._cpk.ppmUpper({ v: ppmText(c.ppmUpper) }));
	if (c.ppmLower != null) parts.push(i18n.tsx._mech._cpk.ppmLower({ v: ppmText(c.ppmLower) }));
	if (c.ppmUpper != null && c.ppmLower != null) parts.push(i18n.tsx._mech._cpk.ppmTotal({ v: ppmText(c.ppmTotal) }));
	return `${label}: ${parts.join(i18n.ts._mech._punct.sep)}`;
}

function actualText(r: CpkResult): string {
	return i18n.tsx._mech._cpk.actual({ count: r.outUpper + r.outLower, upper: r.outUpper, lower: r.outLower, n: r.count });
}

/** 度数の目盛り（整数だけ） */
function countTicks(max: number): Tick[] {
	if (max >= 5) return niceTicks(0, max, 4).filter(t => Number.isInteger(t.v));
	const out: Tick[] = [];
	for (let v = 0; v <= max; v++) out.push({ v, label: String(v) });
	return out;
}

/** ヒストグラム（階段の線）、全体の s の正規分布の密度（度数の尺度）、LSL・USL の縦線と外側の帯 */
function plotOf(r: CpkResult, spec: CpkSpec): Plot | null {
	const h = r.histogram;
	if (h == null) return null;
	const edges = h.edges;
	const lo = Math.min(edges[0], spec.lsl ?? Infinity, r.mu - 3.5 * r.s);
	const hi = Math.max(edges[edges.length - 1], spec.usl ?? -Infinity, r.mu + 3.5 * r.s);
	const xRange = niceRange(lo, hi);
	const stairs: [number, number][] = [[edges[0], 0]];
	h.counts.forEach((c, i) => {
		stairs.push([edges[i], c], [edges[i + 1], c]);
	});
	stairs.push([edges[edges.length - 1], 0]);
	const curve = densityCurve(r.mu, r.s, r.count, h.width, xRange[0], xRange[1]);
	const peak = Math.max(...h.counts, ...curve.map(p => p[1]));
	const yMax = peak * 1.1;
	const series: Plot['series'] = [];
	const bands: Plot['bands'] = [];
	if (spec.lsl != null) {
		series.push({ points: [[spec.lsl, 0], [spec.lsl, yMax]], muted: true });
		bands.push({ from: xRange[0], to: spec.lsl, label: 'LSL' });
	}
	if (spec.usl != null) {
		series.push({ points: [[spec.usl, 0], [spec.usl, yMax]], muted: true });
		bands.push({ from: spec.usl, to: xRange[1], label: 'USL' });
	}
	series.push({ points: curve, style: 1 }, { points: stairs });
	return {
		xRange,
		yRange: [0, yMax],
		xTicks: niceTicks(xRange[0], xRange[1], 5),
		yTicks: countTicks(peak),
		series,
		bands,
	};
}

const view = computed<{ error: string | null; title: string; result: CpkResult | null; plot: Plot | null; groups: number }>(() => {
	const none = { title: '', result: null, plot: null, groups: 0 };
	const p = parsed.value;
	if (p.kind === 'error') return { ...none, error: errorText(p.error) };
	if (!seen.value) return { ...none, error: null };
	const result = solveCpk(p.input);
	return {
		error: null,
		title: i18n.tsx._mech._cpk.title({ spec: specText(p.input.spec) }),
		result,
		plot: plotOf(result, p.input.spec),
		groups: p.input.groups.length,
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

.head {
	margin-top: 2px;
	font-weight: bold;
	opacity: 0.8;
}

.entry {
	padding-left: 0.8em;
}

.sub {
	opacity: 0.75;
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
