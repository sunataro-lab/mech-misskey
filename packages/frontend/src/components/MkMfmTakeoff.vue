<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[takeoff w=3000 s=15 t=5300]: 離陸と着陸の距離。地上滑走は速度で数値積分し、離陸は引き起こしと上昇を足す（Mech-Misskey で追加。mech.13） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="takeoff" :pendingHeight="input != null ? (input.mode === 'takeoff' ? 300 : 230) : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.axes != null">
		<template v-if="view.segments.length > 0">
			<svg :class="$style.bar" viewBox="0 0 300 12" role="img" :aria-label="view.barLabel">
				<rect v-for="(g, i) in view.segments" :key="i" :class="$style[`seg${i}`]" :x="g.x" y="1" :width="g.w" height="10"/>
			</svg>
			<span :class="$style.segLegend">
				<span v-for="(g, i) in view.segments" :key="i" :class="$style.segItem">
					<svg :class="$style.swatch" viewBox="0 0 8 8" aria-hidden="true"><rect :class="$style[`seg${i}`]" x="0" y="0" width="8" height="8"/></svg>
					{{ g.label }}
				</span>
			</span>
		</template>
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="view.markers" :hlines="view.hlines" :bands="view.bands" :xLabel="view.xLabel" :yLabel="view.yLabel" :ariaLabel="i18n.ts._mech._takeoff.plot"/>
		<span :class="$style.info">
			<span v-for="(line, i) in view.lines" :key="i">{{ line }}</span>
		</span>
		<span v-if="view.warn != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ view.warn }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._takeoff.legendLines }}</span>
		<span :class="$style.note">{{ view.average }}</span>
		<span :class="$style.note">{{ input.mode === 'takeoff' ? i18n.ts._mech._takeoff.noteTakeoff : i18n.ts._mech._takeoff.noteLanding }}</span>
		<span :class="$style.note">{{ i18n.tsx._mech._takeoff.noteAtm({ rho: fmt(input.rho), alt: altText(input) }) }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import {
	OBSTACLE_FT,
	TAKEOFF_MAX_LENGTH,
	TAKEOFF_TIME_LIMIT_MS,
	TRANSITION_N,
	TakeoffError,
	WING_LOADING_RANGE,
	distanceOut,
	parseTakeoff,
	solveTakeoff,
	speedOut,
	takeoffRanges,
} from '@/utility/takeoff.js';
import type { LandingResult, TakeoffInput, TakeoffResult } from '@/utility/takeoff.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（mode=・units=・w=・s=・t=・tk=・clmax=・cl=・cd0=・k=・mu=・vlo=・obs=・rev=・alt=） */
	source: string;
}>();

const seen = ref(false);

// 読むのは 1 回だけ（解くのは見えてから）
let input: TakeoffInput | null = null;
let parseError: string | null = null;
try {
	input = parseTakeoff(props.source);
} catch (err) {
	parseError = errorText(err);
}

/** 書いた単位での表示（距離・速度・重さ・面積・力） */
function unitsOf(units: TakeoffInput['units']) {
	return units === 'us'
		? { dist: 'ft', speed: 'kt', w: 'lb', s: 'ft²', f: 'lbf', alt: 'ft' }
		: { dist: 'm', speed: 'm/s', w: 'kg', s: 'm²', f: 'N', alt: 'm' };
}

function errorText(err: unknown): string {
	const t = i18n.ts._mech._takeoff;
	const tsx = i18n.tsx._mech._takeoff;
	if (!(err instanceof TakeoffError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: TAKEOFF_MAX_LENGTH });
		case 'syntax': return t.invalid;
		case 'option': return tsx.option({ name: err.detail });
		case 'word': {
			if (err.detail === 'mode') return t.wordMode;
			if (err.detail === 'units') return t.wordUnits;
			return tsx.wordObs({ values: OBSTACLE_FT.join(i18n.ts._mech._punct.sep) });
		}
		case 'mode': return tsx.notForMode({ name: err.detail });
		case 'range': {
			// 範囲は書いた単位のもの
			const ranges = takeoffRanges(err.units);
			if (!Object.hasOwn(ranges, err.detail)) return t.invalid;
			const r = ranges[err.detail as keyof typeof ranges];
			return tsx.range({ name: err.detail, min: fmt(r.min), max: fmt(r.max) });
		}
		// 離陸は浮揚速度、着陸は接地速度での揚力の文（比 detail は同じ書き方）
		case 'clLift': return err.mode === 'landing'
			? tsx.clLiftLanding({ ratio: fmt(Number(err.detail)) })
			: tsx.clLift({ ratio: fmt(Number(err.detail)) });
		case 'wingLoading': {
			// 範囲と値は書いた単位で（SI は N/m²、US は lb/ft²）
			const wl = WING_LOADING_RANGE[err.units];
			const unit = err.units === 'us' ? 'lb/ft²' : 'N/m²';
			const v = Number(err.detail);
			// US の境は SI の 20〜10,000 N/m² を換算した値なので、3 桁に丸めて出す
			// 境の近くで値と境が同じ数に見えないよう、有効数字 5 桁で出す
			return tsx.wingLoading({ v: Number.isFinite(v) ? `${fmt(v, 5)} ${unit}` : '—', min: `${fmt(wl.min, 5)} ${unit}`, max: `${fmt(wl.max, 5)} ${unit}` });
		}
		case 'noThrust': return t.noThrust;
		case 'noAccel': {
			const v = Number(err.detail);
			const u = input?.units ?? 'si';
			return tsx.noAccel({ v: Number.isFinite(v) ? `${fmt(speedOut(v, u), 3)} ${unitsOf(u).speed}` : '—' });
		}
		case 'noClimb': return t.noClimb;
		case 'noStop': return t.noStop;
		case 'time': return tsx.time({ ms: TAKEOFF_TIME_LIMIT_MS });
		case 'diverged': return t.diverged;
		default: return t.invalid;
	}
}

function altText(inp: TakeoffInput): string {
	return `${fmt(inp.raw.alt)} ${unitsOf(inp.units).alt}`;
}

// 解くのは見えてから 1 回だけ。解けないときはエラーの文
const solved = computed<{ r: TakeoffResult | LandingResult | null; error: string | null }>(() => {
	if (input == null || !seen.value) return { r: null, error: null };
	try {
		return { r: solveTakeoff(input), error: null };
	} catch (err) {
		return { r: null, error: errorText(err) };
	}
});

const view = computed(() => {
	const none = {
		title: '',
		axes: null as PlotAxes | null,
		series: [] as { points: [number, number][]; style: number }[],
		markers: [] as [number, number][],
		hlines: [] as number[],
		bands: [] as { from: number; to: number; label?: string }[],
		segments: [] as { x: number; w: number; label: string }[],
		barLabel: '',
		xLabel: '',
		yLabel: '',
		lines: [] as string[],
		average: '',
		warn: null as string | null,
	};
	if (input == null) return { ...none, error: parseError ?? i18n.ts._mech._takeoff.invalid };
	const { r, error } = solved.value;
	if (error != null) return { ...none, error };
	if (r == null) return { ...none, error: null };
	const t = i18n.ts._mech._takeoff;
	const tsx = i18n.tsx._mech._takeoff;
	const u = unitsOf(input.units);
	const d = (m: number): string => `${fmt(distanceOut(m, input!.units), 4)} ${u.dist}`;
	const v = (ms: number): string => `${fmt(speedOut(ms, input!.units), 3)} ${u.speed}`;
	const wText = input.units === 'us' ? `W = ${fmt(input.raw.w)} ${u.w}` : `m = ${fmt(input.raw.w)} ${u.w}`;
	const sText = `${fmt(input.raw.s)} ${u.s}`;
	const title = r.mode === 'takeoff'
		? tsx.titleTakeoff({ w: wText, s: sText, t: `${fmt(input.raw.t)} ${u.f}` })
		: tsx.titleLanding({ w: wText, s: sText });

	// 速度–距離の図（距離・速度は表示の単位）
	const pts: [number, number][] = r.ground.points.map(p => [distanceOut(p.s, input!.units), speedOut(p.v, input!.units)]);
	// 定常の上昇の式の外（air が null）なら地上滑走の終わりまで
	const xEnd = distanceOut(r.mode === 'takeoff' && r.total != null ? r.total : r.ground.distance, input.units);
	const xRange = niceRange(0, xEnd > 0 ? xEnd : 1);
	xRange[0] = 0;
	const vTop = speedOut(r.mode === 'takeoff' ? r.vlo : r.vt, input.units);
	const yRange = niceRange(0, vTop > 0 ? vTop * 1.1 : 1);
	yRange[0] = 0;
	const axes: PlotAxes = { xRange, yRange, xTicks: niceTicks(xRange[0], xRange[1], 4), yTicks: niceTicks(yRange[0], yRange[1], 4) };
	const vsOut = speedOut(r.vs, input.units);

	if (r.mode === 'takeoff' && (r.air == null || r.total == null)) {
		// 推力の余りが重さ以上か、上昇角が 30° を超えて円弧の途中では障害物を越えない: 地上滑走だけ出し、空中の距離と合計は出さない
		const g = r.ground.distance;
		return {
			error: null,
			title,
			axes,
			series: [{ points: pts, style: 0 }],
			markers: [[distanceOut(g, input.units), speedOut(r.vlo, input.units)]] as [number, number][],
			hlines: [vsOut],
			bands: [],
			segments: [],
			barLabel: '',
			xLabel: `s ${u.dist}`,
			yLabel: `V ${u.speed}`,
			lines: [
				tsx.speeds({ vs: v(r.vs), vlo: v(r.vlo), vtr: v(r.vtr) }),
				tsx.ground({ s: d(g), t: fmt(r.ground.time, 3) }),
			],
			average: tsx.averageTakeoff({ s: d(r.average) }),
			warn: (r.steepDeg != null ? tsx.steepClimb({ deg: fmt(r.steepDeg, 3) }) : t.noSteady) as string | null,
		};
	}
	if (r.mode === 'takeoff' && r.air != null && r.total != null) {
		const g = r.ground.distance; const tr = r.air.transition; const cl = r.air.climb;
		const total = r.total;
		const scale = total > 0 ? 300 / total : 0;
		const segments = [
			{ x: 0, w: g * scale, label: tsx.segGround({ s: d(g) }) },
			{ x: g * scale, w: tr * scale, label: tsx.segTransition({ s: d(tr) }) },
		];
		if (cl > 0) segments.push({ x: (g + tr) * scale, w: cl * scale, label: tsx.segClimb({ s: d(cl) }) });
		const gOut = distanceOut(g, input.units);
		const trOut = distanceOut(g + tr, input.units);
		const bands = [{ from: gOut, to: trOut, label: t.bandTransition }];
		if (cl > 0) bands.push({ from: trOut, to: xEnd, label: t.bandClimb });
		const lines = [
			tsx.speeds({ vs: v(r.vs), vlo: v(r.vlo), vtr: v(r.vtr) }),
			tsx.ground({ s: d(g), t: fmt(r.ground.time, 3) }),
			tsx.transition({ s: d(tr), r: d(r.air.radius), n: TRANSITION_N }),
			r.air.clearedInArc
				? tsx.clearedInArc({ h: input.obsFt })
				: tsx.climb({ s: d(cl), deg: fmt(r.air.climbAngle * 180 / Math.PI, 3) }),
			tsx.total({ h: input.obsFt, s: d(total) }),
		];
		return {
			error: null,
			title,
			axes,
			series: [{ points: pts, style: 0 }],
			markers: [[gOut, speedOut(r.vlo, input.units)]] as [number, number][],
			hlines: [vsOut],
			bands,
			segments,
			barLabel: r.air.clearedInArc ? tsx.barNoClimb({ ground: d(g), transition: d(tr) }) : tsx.bar({ ground: d(g), transition: d(tr), climb: d(cl) }),
			xLabel: `s ${u.dist}`,
			yLabel: `V ${u.speed}`,
			lines,
			average: tsx.averageTakeoff({ s: d(r.average) }),
			warn: null as string | null,
		};
	}
	if (r.mode === 'takeoff') return { ...none, error: i18n.ts._mech._takeoff.invalid };
	return {
		error: null,
		title,
		axes,
		series: [{ points: pts, style: 0 }],
		markers: [[0, speedOut(r.vt, input.units)]] as [number, number][],
		hlines: [vsOut],
		bands: [],
		segments: [],
		barLabel: '',
		xLabel: `s ${u.dist}`,
		yLabel: `V ${u.speed}`,
		lines: [
			tsx.landingSpeeds({ vs: v(r.vs), vt: v(r.vt) }),
			tsx.landingRoll({ s: d(r.ground.distance), t: fmt(r.ground.time, 3) }),
		],
		average: tsx.averageLanding({ s: d(r.average) }),
		warn: null as string | null,
	};
});
</script>

<style module lang="scss">
.bar {
	display: block;
	width: 100%;
	height: auto;
}

.seg0 {
	fill: var(--MI_THEME-accent);
}

.seg1 {
	fill: var(--MI_THEME-accent);
	opacity: 0.55;
}

.seg2 {
	fill: var(--MI_THEME-accent);
	opacity: 0.25;
}

.segLegend {
	display: flex;
	flex-wrap: wrap;
	gap: 2px 10px;
	font-size: 75%;
}

.segItem {
	display: inline-flex;
	align-items: center;
	gap: 4px;
}

.swatch {
	width: 8px;
	height: 8px;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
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
