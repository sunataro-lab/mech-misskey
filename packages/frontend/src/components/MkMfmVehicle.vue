<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[vehicle m=1200 T=150@4000 P=80@6000 ig=3.5,2.0,1.4,1.0,0.8 if=4.1 r=0.3]: 走行性能線図と加速（Mech-Misskey で追加。2026.12.0-mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="vehicle" :pendingHeight="parsed.kind === 'ok' ? 560 : undefined" :error="seen ? error : null" :title="view?.title ?? ''">
	<template v-if="view != null">
		<MkMfmPlot v-bind="view.plot" :xLabel="i18n.ts._mech._vehicle.speedAxis" :yLabel="i18n.ts._mech._vehicle.forceAxis" :ariaLabel="i18n.ts._mech._vehicle.fig"/>
		<span :class="$style.note">{{ view.legend }}</span>
		<span :class="$style.info">
			<span v-for="l in view.lines" :key="l.name"><b>{{ l.name }}</b>: {{ l.value }}</span>
		</span>
		<span v-if="view.noStart" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._vehicle.noStart }}</span>
		<!-- 狭い画面では横に送るので、キーボードでも送れるように焦点を受ける（矢印キーはノートの間の移動に使わせない） -->
		<div
			:class="$style.scroll"
			tabindex="0"
			role="region"
			:aria-label="i18n.ts._mech._vehicle.table"
			@keydown.enter.stop
			@keydown.left.stop
			@keydown.right.stop
		>
			<table :class="$style.table">
				<thead>
					<tr>
						<th>{{ i18n.ts._mech._vehicle.colGear }}</th>
						<th>{{ i18n.ts._mech._vehicle.colForce }}</th>
						<th>{{ i18n.ts._mech._vehicle.colShift }}</th>
						<th>{{ i18n.ts._mech._vehicle.colGrade }}</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="(row, k) in view.rows" :key="k">
						<td>{{ k + 1 }}</td>
						<td>{{ row.force }}</td>
						<td>{{ row.shift }}</td>
						<td>{{ row.grade }}</td>
					</tr>
				</tbody>
			</table>
		</div>
		<span v-if="view.tractionMark" :class="$style.note">{{ i18n.ts._mech._vehicle.tractionMark }}</span>
		<span v-if="view.warn != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ view.warn }}</span>
		<span v-if="view.defaults !== ''" :class="$style.info"><span><b>{{ i18n.ts._mech._vehicle.defaults }}</b>: {{ view.defaults }}</span></span>
		<span :class="$style.note">{{ i18n.ts._mech._vehicle.noteAccel }}</span>
		<span :class="$style.note">{{ view.gammaNote }}</span>
		<span :class="$style.note">{{ view.coastNote }}</span>
		<span v-if="view.limited" :class="$style.note">{{ i18n.ts._mech._vehicle.noteTraction }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._vehicle.noteOmit }}</span>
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
	MAX_GEARS,
	RUN_LIMIT_S,
	VEHICLE_MAX_LENGTH,
	VEHICLE_RANGES,
	coastGamma,
	driveForce,
	engineKnees,
	gearSpeed,
	lkPeakShift,
	lkPowerPeak,
	parseVehicle,
	resistance,
	solveVehicle,
} from '@/utility/vehicle.js';
import type { VehicleError, VehicleInput, VehicleKey, VehicleResult } from '@/utility/vehicle.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（m=・T=・P=・curve=・ig=・if=・r= と、省ける引数） */
	source: string;
}>();

const seen = ref(false);
const parsed = computed(() => parseVehicle(props.source));

const error = computed(() => parsed.value.kind === 'error' ? errorText(parsed.value) : null);

/** エンジンの書き方の誤りは $[engine] と同じ文を使う */
function errorText(e: VehicleError): string {
	const t = i18n.ts._mech._vehicle;
	const tsx = i18n.tsx._mech._vehicle;
	const engine = i18n.ts._mech._engine;
	const engineX = i18n.tsx._mech._engine;
	const key = e.key ?? '';
	switch (e.code) {
		case 'tooLong': return engineX.tooLong({ max: VEHICLE_MAX_LENGTH });
		case 'option': return tsx.option({ key });
		case 'range': return engineX.range({ key, min: fmt(e.min ?? 0), max: fmt(e.max ?? 0), unit: e.unit ?? '' });
		case 'rangeOpen': return engineX.rangeOpen({ key, min: fmt(e.min ?? 0), max: fmt(e.max ?? 0), unit: e.unit ?? '' });
		case 'need': return tsx.need({ key });
		case 'pair': return engineX.pair({ key });
		case 'points': return engineX.points({ min: ENGINE_POINTS_MIN, max: ENGINE_POINTS_MAX, n: e.value ?? 0 });
		case 'atSpace': return engine.atSpace;
		case 'pointForm': return engine.pointForm;
		case 'pointOrder': return engine.pointOrder;
		case 'speedOrder': return engine.speedOrder;
		case 'torqueOrder': return engine.torqueOrder;
		case 'torqueSign': return engine.torqueSign;
		case 'engineBoth': return engine.engineBoth;
		case 'engineNone': return t.engineNone;
		case 'gears': return tsx.gears({ max: MAX_GEARS, n: e.value ?? 0 });
		case 'gearOrder': return t.gearOrder;
		case 'drive': return t.drive;
		case 'height': return t.height;
		case 'needGm': return tsx.needGm({ v: fmt(e.value ?? 0), max: fmt(e.max ?? 0) });
		default: return t.invalid;
	}
}

const kmh = (v: number) => v * 3.6;

/** 1 つの曲線の点の数（区間を等分する数。エンジンの曲線の折れ目と山は別に足す） */
const CURVE_POINTS = 100;

function plotOf(input: VehicleInput, r: VehicleResult) {
	const { car } = r;
	const knees = [car.nLaunch, ...engineKnees(input.curve)].filter(n => n >= car.nLaunch && n < car.nMax);
	const gears = car.ratios.map((_, g) => {
		// 1 速だけは、クラッチを滑らせる発進の範囲（速度 0 から）も描く
		const lo = g === 0 ? 0 : gearSpeed(car, g, car.nLaunch);
		const hi = gearSpeed(car, g, car.nMax);
		const vs = Array.from({ length: CURVE_POINTS + 1 }, (_e, k) => lo + (hi - lo) * k / CURVE_POINTS);
		vs.push(...knees.map(n => gearSpeed(car, g, n)));
		return vs.sort((a, b) => a - b).map((v): [number, number] => [kmh(v), driveForce(car, g, v) / 1000]);
	});
	const vEnd = gearSpeed(car, car.ratios.length - 1, car.nMax);
	const road = Array.from({ length: CURVE_POINTS + 1 }, (_, k): [number, number] => {
		const v = vEnd * k / CURVE_POINTS;
		return [kmh(v), resistance(car.road, v) / 1000];
	});
	const top = Math.max(r.forces[0].force / 1000, road[0][1]) * 1.15;
	const bottom = Math.min(0, road[0][1]) * 1.15;
	// 駆動輪の限界で頭打ちになるときだけ、限界の線を引く
	const limited = r.forces[0].byTraction;
	return {
		limited,
		plot: {
			xRange: [0, kmh(vEnd)] as [number, number],
			yRange: [bottom, top] as [number, number],
			// 右の端の目盛りは、軸の名前と重なるので出さない
			xTicks: niceTicks(0, kmh(vEnd), 6).filter(t => t.v < 0.82 * kmh(vEnd)),
			yTicks: niceTicks(bottom, top, 4),
			series: [...gears.map(points => ({ points, style: 0 })), { points: road, style: 1 }],
			hlines: limited ? [car.maxForce / 1000] : [],
			markers: (r.top != null ? [[kmh(r.top.v), resistance(car.road, r.top.v) / 1000]] : []) as [number, number][],
		},
	};
}

function defaultsText(i: VehicleInput): string {
	return i.defaults.map((key) => {
		if (key === 'drive') return `drive = ${i.drive}`;
		if (key === 'nmax' || key === 'n0') return `${key} = ${fmt(i[key])} min⁻¹`;
		const k = key as VehicleKey;
		return `${k} = ${fmt(i[k])} ${VEHICLE_RANGES[k].unit}`.trimEnd();
	}).join(', ');
}

const view = computed(() => {
	const p = parsed.value;
	// 計算は見えてから
	if (p.kind === 'error' || !seen.value) return null;
	const { input } = p;
	const r = solveVehicle(input);
	const t = i18n.ts._mech._vehicle;
	const tsx = i18n.tsx._mech._vehicle;
	const { plot, limited } = plotOf(input, r);
	const noStart = r.run.status === 'noStart';

	const lines: { name: string; value: string }[] = [];
	// 調べたのは発進の回転数より上なので、滑らせれば走れるときは、そう分けて書く
	let top: string = r.slip == null ? t.topNone : tsx.topEngaged({ n: fmt(input.n0) });
	if (r.top != null) {
		const a = { v: fmt(kmh(r.top.v)), g: r.top.gear + 1 };
		top = r.top.by === 'rev' ? tsx.topRev(a) : tsx.topBalance(a);
	}
	lines.push({ name: t.top, value: top });
	if (r.slip != null) lines.push({ name: t.slip, value: tsx.slipValue({ v: fmt(kmh(r.slip.v)), g: r.slip.gear + 1 }) });
	if (!noStart) {
		const noReach = tsx.noReach({ t: RUN_LIMIT_S });
		lines.push({ name: '0–100 km/h', value: r.t100 != null ? `${fmt(r.t100, 3)} s` : noReach });
		lines.push({ name: '0–400 m', value: r.t400 != null ? tsx.passSpeed({ t: fmt(r.t400.t, 3), v: fmt(kmh(r.t400.v), 3) }) : noReach });
	}
	lines.push({
		name: t.limit,
		value: `${fmt(r.car.maxForce / 1000, 3)} kN${i18n.ts._mech._punct.open}${{ fwd: t.fwd, rwd: t.rwd, awd: t.awd }[input.drive]}${i18n.ts._mech._punct.close}`,
	});

	const rows = r.car.ratios.map((_, g) => {
		const s = r.shifts[g] ?? null;
		const { grade, byTraction } = r.grades[g];
		return {
			force: fmt(r.forces[g].force / 1000, 3),
			shift: s != null ? fmt(kmh(s), 3) : '—',
			grade: grade > 0 ? `${fmt(grade * 100, 3)}${byTraction ? '*' : ''}` : '—',
		};
	});

	const legend: string[] = [t.legend];
	if (limited) legend.push(t.legendLimit);
	if (r.top != null) legend.push(t.legendTop);

	let warn: string | null = null;
	if (input.curve.kind === 'lk') {
		const shift = lkPeakShift(input.curve);
		if (Math.abs(shift) > LK_SHIFT_LIMIT) warn = i18n.tsx._mech._engine.shiftWarn({ n: fmt(lkPowerPeak(input.curve)), d: fmt(Math.abs(shift) * 100, 2) });
	}

	return {
		title: tsx.title({ m: fmt(input.m), ig: input.ig.map(v => fmt(v)).join(', '), fd: fmt(input.if), r: fmt(input.r) }),
		plot,
		legend: legend.join(' / '),
		lines,
		noStart,
		rows,
		tractionMark: r.grades.some(g => g.grade > 0 && g.byTraction),
		warn,
		defaults: defaultsText(input),
		gammaNote: input.gm == null ? tsx.noteGamma({ f: t.gammaRule }) : tsx.noteGm({ f: fmt(input.gm) }),
		coastNote: tsx.noteCoast({ f: fmt(coastGamma(input.gm)) }),
		limited,
	};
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

	th, td {
		padding: 1px 4px;
		text-align: right;
	}

	th {
		font-weight: normal;
		opacity: 0.7;
	}

	td {
		font-family: monospace;
		white-space: nowrap;
	}
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.9;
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
