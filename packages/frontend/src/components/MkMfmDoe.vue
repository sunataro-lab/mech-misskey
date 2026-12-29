<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[doe L8 k=3 names=温度,圧力,時間 sn=larger\n…]: 直交表による実験計画。直交表と結果、要因効果図、分散分析表（Mech-Misskey で追加。mech.14） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="doe" wide :pendingHeight="input != null ? 520 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.r != null && view.plot != null">
		<span v-if="view.legend != null" :class="$style.info">{{ view.legend }}</span>
		<div :class="$style.scroll">
			<table :class="$style.table">
				<thead>
					<tr>
						<th rowspan="2">{{ i18n.ts._mech._doe.colNo }}</th>
						<th v-for="c in view.r.columns" :key="`c${c}`" :class="c - 1 >= view.r.input.k ? $style.free : undefined">{{ c }}</th>
						<th rowspan="2">{{ view.r.reps > 1 ? i18n.ts._mech._doe.colMean : i18n.ts._mech._doe.colValue }}</th>
						<th v-if="view.r.snValues != null" rowspan="2">{{ i18n.ts._mech._doe.colSn }}</th>
					</tr>
					<tr>
						<th v-for="c in view.r.columns" :key="`a${c}`" :class="c - 1 >= view.r.input.k ? $style.free : undefined">{{ c - 1 < view.r.input.k ? letter(c - 1) : i18n.ts._mech._doe.colFree }}</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="(row, i) in view.rows" :key="i">
						<td>{{ i + 1 }}</td>
						<td v-for="(lv, c) in row" :key="c" :class="c >= view.r.input.k ? $style.free : undefined">{{ lv }}</td>
						<td>{{ fmt(view.r.rowMeans[i]) }}</td>
						<td v-if="view.r.snValues != null">{{ fmt(view.r.snValues[i]) }}</td>
					</tr>
				</tbody>
			</table>
		</div>

		<span :class="$style.heading">{{ i18n.ts._mech._doe.effectTitle }}</span>
		<MkMfmPlot
			:xRange="view.plot.xRange"
			:yRange="view.plot.yRange"
			:xTicks="view.plot.xTicks"
			:yTicks="view.plot.yTicks"
			:series="view.plot.series"
			:markers="view.plot.markers"
			:hlines="[view.r.grandMean]"
			:bands="view.plot.bands"
			:yLabel="view.r.analyzed === 'sn' ? i18n.ts._mech._doe.colSn : i18n.ts._mech._doe.colMean"
			:ariaLabel="i18n.ts._mech._doe.effectLabel"
		/>
		<span :class="$style.info">{{ view.pick }}</span>

		<span :class="$style.heading">{{ i18n.ts._mech._doe.anovaTitle }}</span>
		<div :class="$style.scroll">
			<table :class="$style.table">
				<thead>
					<tr>
						<th :class="$style.left">{{ i18n.ts._mech._doe.hFactor }}</th>
						<th>S</th>
						<th>{{ i18n.ts._mech._doe.hDof }}</th>
						<th>V</th>
						<th>F</th>
						<th>p</th>
						<th>{{ i18n.ts._mech._doe.hContrib }}</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="(f, i) in view.r.anova.factors" :key="i">
						<td :class="$style.left">{{ factorLabel(i) }}</td>
						<td>{{ fmt(f.S) }}</td>
						<td>{{ f.dof }}</td>
						<td>{{ fmt(f.V) }}</td>
						<td>{{ f.F != null ? fmt(f.F) : '—' }}</td>
						<td>{{ f.p != null ? pText(f.p) : '—' }}</td>
						<td>{{ fmt(f.contrib * 100, 3) }}</td>
					</tr>
					<tr>
						<td :class="$style.left">{{ i18n.ts._mech._doe.error }}</td>
						<td>{{ view.r.anova.error.dof > 0 ? fmt(view.r.anova.error.S) : '—' }}</td>
						<td>{{ view.r.anova.error.dof }}</td>
						<td>{{ view.r.anova.error.V != null ? fmt(view.r.anova.error.V) : '—' }}</td>
						<td></td>
						<td></td>
						<td>{{ view.r.anova.error.dof > 0 ? fmt(view.r.anova.error.contrib * 100, 3) : '—' }}</td>
					</tr>
					<tr :class="$style.total">
						<td :class="$style.left">{{ i18n.ts.total }}</td>
						<td>{{ fmt(view.r.anova.total.S) }}</td>
						<td>{{ view.r.anova.total.dof }}</td>
						<td></td>
						<td></td>
						<td></td>
						<td>100</td>
					</tr>
				</tbody>
			</table>
		</div>
		<span v-if="view.r.fState === 'noErrorDof'" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._doe.noteNoErrorDof }}</span>
		<span v-else-if="view.r.fState === 'zeroError'" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._doe.noteZeroError }}</span>
		<span v-if="view.errorNote != null" :class="$style.note">{{ view.errorNote }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._doe.noteContrib }}</span>
		<span :class="$style.note">{{ view.snNote }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._doe.noteEffect }}</span>
		<span v-if="view.r.input.table === 'L8'" :class="$style.note">{{ i18n.ts._mech._doe.noteL8 }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { analyzeDoe, DOE_TABLES, parseDoe } from '@/utility/doe.js';
import type { DoeError, DoeInput, DoeResult } from '@/utility/doe.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import type { Tick } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（1 行目に L4・L8・L9 と k=・names=・sn=、2 行目から 1 行 1 実験の値） */
	source: string;
}>();

const seen = ref(false);

// 読むのは 1 回だけ（解くのは見えてから）
const parsed = parseDoe(props.source);
const input: DoeInput | null = 'code' in parsed ? null : parsed;

function errorText(e: DoeError): string {
	const t = i18n.ts._mech._doe;
	const tsx = i18n.tsx._mech._doe;
	switch (e.code) {
		case 'tooLong': return tsx.tooLong({ max: e.max });
		case 'empty': return t.empty;
		case 'table': return t.table;
		case 'option': return tsx.option({ name: e.name });
		case 'k': return tsx.k({ max: e.max });
		case 'names': return tsx.names({ k: e.k });
		case 'nameLong': return tsx.nameLong({ max: e.max });
		case 'sn': return t.sn;
		case 'data': return t.data;
		case 'big': return tsx.big({ max: e.max.toExponential(0) });
		case 'small': return tsx.small({ min: e.min.toExponential(0) });
		case 'rows': return tsx.rows({ expected: e.expected, got: e.got });
		case 'reps': return tsx.reps({ row: e.row, expected: e.expected, got: e.got });
		case 'repRange': return tsx.repRange({ max: e.max });
		case 'snZero': return tsx.snZero({ row: e.row });
		case 'snReps': return t.snReps;
		case 'snSpread': return tsx.snSpread({ row: e.row });
		case 'snMean': return tsx.snMean({ row: e.row });
		case 'constant': return t.constant;
		default: return t.invalid;
	}
}

/** 因子の記号（A, B, C…） */
function letter(i: number): string {
	return String.fromCharCode(65 + i);
}

function factorLabel(i: number): string {
	const name = input?.names[i] ?? letter(i);
	return name === letter(i) ? name : `${letter(i)} ${name}`;
}

function pText(p: number): string {
	return p < 0.001 ? '< 0.001' : fmt(p, 3);
}

type Plot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][] }[];
	markers: [number, number][];
	bands: { from: number; to: number; label: string }[];
};

function effectPlot(r: DoeResult): Plot {
	const lv = r.levels;
	const step = lv + 1;
	const series: Plot['series'] = [];
	const markers: [number, number][] = [];
	const bands: Plot['bands'] = [];
	const xTicks: Tick[] = [];
	let lo = r.grandMean;
	let hi = r.grandMean;
	r.effects.forEach((e, f) => {
		const base = f * step;
		const points: [number, number][] = e.means.map((m, l) => [base + l, m]);
		series.push({ points });
		markers.push(...points);
		bands.push({ from: base - 0.4, to: base + lv - 1 + 0.4, label: letter(f) });
		for (let l = 0; l < lv; l++) xTicks.push({ v: base + l, label: String(l + 1) });
		for (const m of e.means) {
			lo = Math.min(lo, m);
			hi = Math.max(hi, m);
		}
	});
	const yRange = niceRange(lo, hi);
	return {
		xRange: [-0.6, (r.effects.length - 1) * step + lv - 1 + 0.6],
		yRange,
		xTicks,
		yTicks: niceTicks(yRange[0], yRange[1], 4),
		series,
		markers,
		bands,
	};
}

const view = computed(() => {
	const none = { title: '', r: null as DoeResult | null, plot: null as Plot | null, rows: [] as (readonly number[])[], legend: null as string | null, pick: '', errorNote: null as string | null, snNote: '' };
	if (input == null) return { ...none, error: errorText(parsed as DoeError) };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const r = analyzeDoe(input);
	if ('code' in r) return { ...none, error: errorText(r) };
	const t = i18n.ts._mech._doe;
	const tsx = i18n.tsx._mech._doe;
	const title = tsx.title({ table: input.table, k: input.k, r: r.reps });
	const named = input.names.some((n, i) => n !== letter(i));
	const legend = named ? tsx.legend({ list: input.names.map((n, i) => `${letter(i)}: ${n}`).join(i18n.ts._mech._punct.sep) }) : null;
	const pickList = r.effects.map((e, f) => `${letter(f)}${e.pick + 1}`).join(' ');
	const pick = r.pickKind === 'snMax' ? tsx.pickSn({ list: pickList }) : tsx.pickValue({ list: pickList });
	const err = r.anova.error;
	const cols = err.columns.map(c => String(c + 1)).join(i18n.ts._mech._punct.sep);
	let errorNote: string | null = null;
	if (err.columns.length > 0 && err.pureDof > 0) errorNote = tsx.errorBoth({ cols, dof: err.pureDof });
	else if (err.columns.length > 0) errorNote = tsx.errorCols({ cols });
	else if (err.pureDof > 0) errorNote = tsx.errorPure({ dof: err.pureDof });
	const snNote = input.sn === 'larger' ? t.snLarger : input.sn === 'smaller' ? t.snSmaller : input.sn === 'nominal' ? t.snNominal : t.noteValue;
	return { error: null, title, r, plot: effectPlot(r), rows: DOE_TABLES[input.table].rows, legend, pick, errorNote, snNote };
});
</script>

<style module lang="scss">
.scroll {
	overflow-x: auto;
	max-width: 100%;
}

.table {
	width: 100%;
	border-collapse: collapse;
	font-size: 80%;
	font-family: monospace;

	th, td {
		padding: 1px 4px;
		text-align: right;
		white-space: nowrap;
	}

	th {
		font-family: initial;
		font-weight: normal;
		opacity: 0.7;
	}

	.left {
		text-align: left;
		white-space: normal;
		overflow-wrap: anywhere;
	}

	.free {
		opacity: 0.45;
	}
}

.total td {
	border-top: solid 1px var(--MI_THEME-divider);
}

.heading {
	font-size: 85%;
	margin-top: 4px;
}

.info {
	font-size: 80%;
	font-family: monospace;
	overflow-wrap: anywhere;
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
