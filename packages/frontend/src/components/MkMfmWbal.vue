<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[wbal empty=2100@78.3 fuel=450@75 env=… burn=…]: 航空機の重量と重心。項目の表、総重量・重心、包絡線の中か外かの図（Mech-Misskey で追加。mech.13） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="wbal" :pendingHeight="input != null ? 250 + input.items.length * 16 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null && view.plot != null">
		<svg :class="$style.svg" :viewBox="`0 0 ${SW} ${SH}`" role="img" :aria-label="i18n.ts._mech._wbal.plot">
			<line v-for="t in view.plot.xTicks" :key="`x${t.v}`" :class="$style.grid" :x1="px(t.v)" :x2="px(t.v)" :y1="PT" :y2="SH - PB"/>
			<line v-for="t in view.plot.yTicks" :key="`y${t.v}`" :class="$style.grid" :x1="PL" :x2="SW - PR" :y1="py(t.v)" :y2="py(t.v)"/>
			<rect :class="$style.frame" :x="PL" :y="PT" :width="SW - PL - PR" :height="SH - PT - PB"/>
			<text v-for="t in view.plot.xTicks" :key="`xl${t.v}`" :class="$style.tick" :x="px(t.v)" :y="SH - PB + 9" text-anchor="middle">{{ t.label }}</text>
			<text v-for="t in view.plot.yTicks" :key="`yl${t.v}`" :class="$style.tick" :x="PL - 3" :y="py(t.v) + 3" text-anchor="end">{{ t.label }}</text>
			<text :class="$style.axis" :x="SW - PR" :y="SH - 1" text-anchor="end">x_cg {{ sym.length }}</text>
			<text :class="$style.axis" :x="PL + 2" :y="PT + 8">W {{ sym.weight }}</text>
			<path v-if="view.plot.env" :class="$style.env" :d="view.plot.env"/>
			<path v-if="view.plot.path" :class="$style.path" :d="view.plot.path" stroke-dasharray="4 2"/>
			<circle v-if="view.r.burned != null" :class="[$style.burned, view.r.burned.inside === false ? $style.outPoint : null]" :cx="px(view.r.burned.cg)" :cy="py(view.r.burned.weight)" r="3"/>
			<circle :class="[$style.takeoff, view.r.takeoff.inside === false ? $style.outPoint : null]" :cx="px(view.r.takeoff.cg)" :cy="py(view.r.takeoff.weight)" r="3"/>
		</svg>
		<MkMfmLegend :class="$style.legend" :items="legend"/>
		<div :class="$style.tableWrap">
			<table :class="$style.table">
				<thead>
					<tr>
						<th scope="col">{{ i18n.ts._mech._wbal.colItem }}</th>
						<th scope="col">{{ i18n.ts._mech._wbal.colWeight }} {{ sym.weight }}</th>
						<th scope="col">{{ i18n.ts._mech._wbal.colArm }} {{ sym.length }}</th>
						<th scope="col">{{ i18n.ts._mech._wbal.colMoment }} {{ sym.moment }}</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="(row, i) in view.r.rows" :key="i">
						<th scope="row" :class="$style.name">{{ row.name }}</th>
						<td>{{ fmt(row.weight, 6) }}</td>
						<td>{{ fmt(row.arm, 6) }}</td>
						<td>{{ fmt(row.moment, 6) }}</td>
					</tr>
					<tr :class="$style.sum">
						<th scope="row">{{ i18n.ts._mech._wbal.rowTotal }}</th>
						<td>{{ fmt(view.r.takeoff.weight, 6) }}</td>
						<td>{{ fmt(view.r.takeoff.cg) }}</td>
						<td>{{ fmt(view.r.takeoff.moment, 6) }}</td>
					</tr>
					<tr v-if="view.r.burned != null" :class="$style.sum">
						<th scope="row">{{ i18n.ts._mech._wbal.rowBurned }}</th>
						<td>{{ fmt(view.r.burned.weight, 6) }}</td>
						<td>{{ fmt(view.r.burned.cg) }}</td>
						<td>{{ fmt(view.r.burned.moment, 6) }}</td>
					</tr>
				</tbody>
			</table>
		</div>
		<span :class="$style.info">
			<span>{{ i18n.tsx._mech._wbal.summary({ w: fmt(view.r.takeoff.weight, 6), m: fmt(view.r.takeoff.moment, 6), cg: fmt(view.r.takeoff.cg), wu: sym.weight, mu: sym.moment, lu: sym.length }) }}</span>
			<span v-if="view.r.burned != null && input.burn != null">{{ i18n.tsx._mech._wbal.summaryBurned({ b: fmt(input.burn, 6), w: fmt(view.r.burned.weight, 6), cg: fmt(view.r.burned.cg), wu: sym.weight, lu: sym.length }) }}</span>
			<span :class="$style.sub">{{ view.other }}</span>
		</span>
		<template v-if="input.env != null">
			<span :class="view.r.takeoff.inside ? $style.ok : $style.ng"><i v-if="!view.r.takeoff.inside" class="ti ti-alert-triangle"></i> {{ view.r.takeoff.inside ? i18n.ts._mech._wbal.takeoffIn : i18n.ts._mech._wbal.takeoffOut }}</span>
			<span v-if="view.r.burned != null" :class="view.r.burned.inside ? $style.ok : $style.ng"><i v-if="!view.r.burned.inside" class="ti ti-alert-triangle"></i> {{ view.r.burned.inside ? i18n.ts._mech._wbal.burnedIn : i18n.ts._mech._wbal.burnedOut }}</span>
			<span v-if="view.r.takeoff.inside && view.r.burned?.inside && view.r.pathOut" :class="$style.ng"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._wbal.pathOut }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._wbal.noteEdge }}</span>
		</template>
		<span v-else :class="$style.note">{{ i18n.ts._mech._wbal.noEnv }}</span>
		<span v-if="view.r.burned != null" :class="$style.note">{{ i18n.ts._mech._wbal.notePath }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import type { Tick } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import {
	WBAL_ENV_MAX,
	WBAL_ENV_MIN,
	WBAL_MAX_ITEMS,
	WBAL_MAX_LENGTH,
	WBAL_MAX_NAME,
	WBAL_RANGES,
	WbalError,
	computeWbal,
	convertLength,
	convertMoment,
	convertWeight,
	parseWbal,
	wbalUnitSymbols,
} from '@/utility/wbal.js';
import type { WbalInput, WbalPoint, WbalResult } from '@/utility/wbal.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（名前=重さ@腕 の項目と、units=・env=・burn=） */
	source: string;
}>();

// 図の大きさ（viewBox の単位）と余白
const SW = 300;
const SH = 170;
const PL = 40;
const PR = 8;
const PT = 6;
const PB = 16;

const seen = ref(false);

// 読むのは 1 回だけ（計算は見えてから）
let input: WbalInput | null = null;
let parseError: string | null = null;
try {
	input = parseWbal(props.source);
} catch (err) {
	parseError = errorText(err);
}

const sym = wbalUnitSymbols(input?.units ?? 'si');

function errorText(err: unknown): string {
	const t = i18n.ts._mech._wbal;
	const tsx = i18n.tsx._mech._wbal;
	if (!(err instanceof WbalError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: WBAL_MAX_LENGTH });
		case 'syntax': return t.invalid;
		case 'option': return tsx.option({ name: err.detail });
		case 'name': return tsx.name({ name: err.detail, max: WBAL_MAX_NAME });
		case 'weightRange': return tsx.weightRange({ name: err.detail, min: fmt(WBAL_RANGES.weight.min), max: fmt(WBAL_RANGES.weight.max) });
		case 'armRange': return tsx.armRange({ name: err.detail, min: fmt(WBAL_RANGES.arm.min), max: fmt(WBAL_RANGES.arm.max) });
		case 'items': return tsx.items({ max: WBAL_MAX_ITEMS });
		case 'envelope': return tsx.envelope({ min: WBAL_ENV_MIN, max: WBAL_ENV_MAX });
		case 'envShape': return t.envShape;
		case 'noFuel': return t.noFuel;
		case 'burnRange': return t.burnRange;
		case 'zero': return t.zero;
		default: return t.invalid;
	}
}

const legend = (() => {
	const t = i18n.ts._mech._wbal;
	const items: { label: string; style?: number; dots?: boolean; muted?: boolean }[] = [];
	if (input?.env != null) items.push({ label: t.envelopeLabel, style: 0, muted: true });
	items.push({ label: t.takeoffLabel, style: 1, dots: true });
	if (input?.burn != null) {
		items.push({ label: t.burnedLabel, style: 0, dots: true });
		items.push({ label: t.pathLabel, style: 1 });
	}
	return items;
})();

type Range = [number, number];

// 図の座標（xr は重心の位置の範囲、yr は重さの範囲）
function toPx(x: number, xr: Range): number {
	return PL + ((x - xr[0]) / (xr[1] - xr[0] || 1)) * (SW - PL - PR);
}

function toPy(y: number, yr: Range): number {
	return PT + (1 - (y - yr[0]) / (yr[1] - yr[0] || 1)) * (SH - PT - PB);
}

function px(x: number): number {
	return toPx(x, view.value.plot?.xr ?? [0, 1]);
}

function py(y: number): number {
	return toPy(y, view.value.plot?.yr ?? [0, 1]);
}

function pathOf(points: WbalPoint[], xr: Range, yr: Range, close: boolean): string {
	const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${toPx(p.x, xr).toFixed(2)},${toPy(p.w, yr).toFixed(2)}`).join('');
	return close ? `${d}Z` : d;
}

// 計算は見えてから 1 回だけ
const solved = computed<WbalResult | null>(() => {
	if (input == null || !seen.value) return null;
	return computeWbal(input);
});

const view = computed(() => {
	const none = { title: '', r: null as WbalResult | null, plot: null as { xr: Range; yr: Range; xTicks: Tick[]; yTicks: Tick[]; env: string | null; path: string | null } | null, other: '' };
	if (input == null) return { ...none, error: parseError ?? i18n.ts._mech._wbal.invalid };
	const r = solved.value;
	if (r == null) return { ...none, error: null };
	const title = i18n.tsx._mech._wbal.title({ n: input.items.length, wu: sym.weight, lu: sym.length });

	// 軸の範囲は、包絡線と 2 つの点が入るように
	const pts: WbalPoint[] = [{ x: r.takeoff.cg, w: r.takeoff.weight }];
	if (r.burned != null) pts.push({ x: r.burned.cg, w: r.burned.weight });
	if (input.env != null) pts.push(...input.env);
	let x0 = Infinity; let x1 = -Infinity; let w0 = Infinity; let w1 = -Infinity;
	for (const p of pts) {
		if (!Number.isFinite(p.x) || !Number.isFinite(p.w)) continue;
		x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
		w0 = Math.min(w0, p.w); w1 = Math.max(w1, p.w);
	}
	const xr = niceRange(x0, x1);
	const yr = niceRange(w0, w1);
	const plot = {
		xr,
		yr,
		xTicks: niceTicks(xr[0], xr[1], 5),
		yTicks: niceTicks(yr[0], yr[1], 4),
		env: input.env != null ? pathOf(input.env, xr, yr, true) : null,
		path: r.path.length > 1 ? pathOf(r.path, xr, yr, false) : null,
	};

	// もう一方の単位での総重量と重心
	const to = input.units === 'si' ? 'us' : 'si';
	const os = wbalUnitSymbols(to);
	const other = i18n.tsx._mech._wbal.other({
		w: fmt(convertWeight(r.takeoff.weight, input.units, to), 5),
		m: fmt(convertMoment(r.takeoff.moment, input.units, to), 5),
		cg: fmt(convertLength(r.takeoff.cg, input.units, to)),
		wu: os.weight,
		mu: os.moment,
		lu: os.length,
	});
	return { error: null, title, r, plot, other };
});
</script>

<style module lang="scss">
.svg {
	display: block;
	width: 100%;
	height: auto;
	font-family: inherit;
}

.grid {
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.5;
}

.frame {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.8;
}

.tick {
	fill: var(--MI_THEME-fg);
	opacity: 0.7;
	font-size: 7px;
}

.axis {
	fill: var(--MI_THEME-fg);
	opacity: 0.6;
	font-size: 7px;
}

.env {
	fill: var(--MI_THEME-accent);
	fill-opacity: 0.1;
	stroke: var(--MI_THEME-fg);
	stroke-opacity: 0.5;
	stroke-width: 0.9;
	stroke-linejoin: round;
}

.path {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.2;
}

.takeoff {
	fill: var(--MI_THEME-accent);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.2;
}

.burned {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.2;
}

.outPoint {
	stroke: var(--MI_THEME-warn);
}

.legend {
	font-size: 75%;
	margin: 2px 0;
}

// 狭い画面では表だけを横に送る（MkMfmMatrix の式と同じ形）
.tableWrap {
	display: block;
	overflow-x: auto;
	overflow-y: hidden;
	max-width: 100%;
}

.table {
	width: 100%;
	border-collapse: collapse;
	font-size: 80%;
	font-family: monospace;

	th, td {
		padding: 1px 4px;
		border-bottom: solid 0.5px var(--MI_THEME-divider);
		white-space: nowrap;
	}

	// 数の列は右寄せ、項目の列（見出しの先頭と行の見出し）は左寄せ
	td {
		text-align: right;
	}

	thead th {
		text-align: right;
	}

	thead th:first-child, th[scope="row"] {
		text-align: left;
	}

	th[scope="row"] {
		font-weight: inherit;
	}
}

.name {
	overflow-wrap: anywhere;
	white-space: normal;
}

.sum {
	font-weight: bold;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.sub {
	opacity: 0.7;
}

.ok {
	font-size: 80%;
}

.ng {
	font-size: 80%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 80%;
	opacity: 0.7;
}
</style>
