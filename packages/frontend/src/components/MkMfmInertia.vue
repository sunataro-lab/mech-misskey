<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[inertia Jm=1e-4 JL=0.01 N=5]: 減速機を通した慣性の換算・慣性比・最適な減速比（Mech-Misskey で追加。2026.12.0-mech.7） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="inertia" :pendingHeight="input != null ? 330 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null && view.plot != null">
		<MkMfmPlot
			:xRange="view.plot.xRange"
			:yRange="view.plot.yRange"
			:xTicks="view.plot.xTicks"
			:yTicks="view.plot.yTicks"
			:series="view.plot.series"
			:hlines="[0]"
			:markers="view.plot.markers"
			xLabel="N"
			:yLabel="view.plot.yLabel"
			:ariaLabel="view.r.accel != null ? i18n.ts._mech._inertia.plotAccel : i18n.ts._mech._inertia.plotRatio"
		/>
		<span :class="$style.info">
			<span>{{ i18n.tsx._mech._inertia.reflected({ v: fmt(view.r.reflected) }) }}</span>
			<span v-if="input.eff < 1">{{ i18n.tsx._mech._inertia.reflectedAcc({ v: fmt(view.r.reflectedAcc), eff: fmt(input.eff) }) }}</span>
			<span>{{ i18n.tsx._mech._inertia.jeq({ v: fmt(view.r.jeq) }) }}</span>
			<span><b>{{ i18n.tsx._mech._inertia.ratio({ v: fmt(view.r.ratio) }) }}</b></span>
			<span><b>{{ i18n.tsx._mech._inertia.nStar({ v: fmt(view.r.nStar) }) }}</b></span>
			<template v-if="view.r.accel != null">
				<span v-if="input.TL > 0">{{ i18n.tsx._mech._inertia.tlReflected({ v: fmt(view.r.accel.tlReflected) }) }}</span>
				<span><b>{{ i18n.tsx._mech._inertia.alpha({ a: fmt(view.r.accel.alphaL), am: fmt(view.r.accel.alphaM) }) }}</b></span>
				<span><b>{{ i18n.tsx._mech._inertia.nOpt({ n: fmt(view.r.accel.nOpt), a: fmt(view.r.accel.alphaOpt) }) }}</b></span>
			</template>
		</span>
		<span v-if="view.r.accel != null && !view.r.accel.accelerates" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._inertia.noAccel({ drive: fmt(view.r.accel.drive), tl: fmt(input.TL) }) }}</span>
		<span :class="$style.note">{{ view.r.accel != null ? i18n.ts._mech._inertia.legendAccel : i18n.ts._mech._inertia.legendRatio }}</span>
		<span v-if="view.outside != null" :class="$style.note">{{ i18n.tsx._mech._inertia.outside({ name: view.outside }) }}</span>
		<span v-if="view.r.accel != null" :class="$style.note">{{ input.TL > 0 || input.eff < 1 ? i18n.ts._mech._inertia.noteOpt : i18n.ts._mech._inertia.noteOptSame }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._inertia.noteEff }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._inertia.noteModel }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import {
	INERTIA_MAX_LENGTH,
	INERTIA_RANGES,
	InertiaError,
	inertiaCurve,
	parseInertia,
	solveInertia,
} from '@/utility/inertia.js';
import type { InertiaInput, InertiaKey, InertiaResult } from '@/utility/inertia.js';
import { decadeTicks, niceRange, niceTicks } from '@/utility/control-plot.js';
import type { Tick } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（Jm= JL= N=、eff= Tm= TL=） */
	source: string;
}>();

const seen = ref(false);

/** 引数の単位（範囲の理由の文に、値の後ろへ空白を付けて出す） */
const UNITS: Record<InertiaKey, string> = { Jm: ' kg·m²', JL: ' kg·m²', N: '', eff: '', Tm: ' N·m', TL: ' N·m' };

// 読むのは 1 回だけ（解くのは見えてから）
let input: InertiaInput | null = null;
let parseError: string | null = null;
try {
	input = parseInertia(props.source);
} catch (err) {
	parseError = errorText(err);
}

function errorText(err: unknown): string {
	const t = i18n.ts._mech._inertia;
	const tsx = i18n.tsx._mech._inertia;
	if (!(err instanceof InertiaError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: INERTIA_MAX_LENGTH });
		case 'syntax': return t.invalid;
		case 'option': return tsx.option({ name: err.detail });
		case 'missing': return tsx.missing({ name: err.detail });
		case 'positive': return tsx.positive({ name: err.detail });
		case 'tlNeedsTm': return t.tlNeedsTm;
		case 'range': {
			if (!Object.hasOwn(INERTIA_RANGES, err.detail)) return t.invalid;
			const r: { min: number; max: number } = INERTIA_RANGES[err.detail as keyof typeof INERTIA_RANGES];
			return tsx.range({ name: err.detail, min: fmt(r.min), max: fmt(r.max), unit: UNITS[err.detail as InertiaKey] });
		}
		default: return t.invalid;
	}
}

type Plot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][]; muted?: boolean; style?: number }[];
	markers: [number, number][];
	yLabel: string;
};

function plotOf(inp: InertiaInput, r: InertiaResult): Plot {
	const c = inertiaCurve(inp, r);
	const ys = c.points.map(p => p[1]).filter(Number.isFinite);
	const xN = Math.log10(inp.N);
	if (c.kind === 'accel' && r.accel != null) {
		// 負荷トルクが大きく JL が小さいと、N の小さい側の −TL/JL が範囲を占めて山がつぶれるので、下の端を山の高さの 2 倍で切る
		const top = Math.max(...ys, 0);
		// 今の N の運転点は切らない（加速しない側に大きく出ても図から消えないように）
		const bottom = Math.max(Math.min(...ys, 0), Math.min(-2 * Math.max(r.accel.alphaOpt, 0), 1.1 * r.accel.alphaL));
		const yRange = niceRange(Math.min(bottom, 0), top);
		const xOpt = Math.log10(r.accel.nOpt);
		return {
			xRange: c.xRange,
			yRange,
			xTicks: decadeTicks(c.xRange[0], c.xRange[1]),
			yTicks: niceTicks(yRange[0], yRange[1], 4),
			series: [
				{ points: c.points },
				// N_opt の縦の点線
				{ points: [[xOpt, yRange[0]], [xOpt, yRange[1]]], muted: true, style: 2 },
			],
			markers: [[xN, r.accel.alphaL], [xOpt, r.accel.alphaOpt]],
			yLabel: 'αL rad/s²',
		};
	}
	// 慣性比は log10 で描く（N に対して傾き −2 の直線）
	const yRange: [number, number] = [Math.floor(Math.min(...ys, 0)), Math.ceil(Math.max(...ys, 0))];
	if (!(yRange[1] > yRange[0])) yRange[1] = yRange[0] + 1;
	const xStar = Math.log10(r.nStar);
	return {
		xRange: c.xRange,
		yRange,
		xTicks: decadeTicks(c.xRange[0], c.xRange[1]),
		yTicks: decadeTicks(yRange[0], yRange[1]),
		series: [
			{ points: c.points },
			// N* の縦の点線
			{ points: [[xStar, yRange[0]], [xStar, yRange[1]]], muted: true, style: 2 },
		],
		markers: [[xN, Math.log10(r.ratio)], [xStar, 0]],
		yLabel: 'JL/(N²Jm)',
	};
}

const view = computed(() => {
	const none = { title: '', r: null as InertiaResult | null, plot: null as Plot | null, outside: null as string | null };
	if (input == null) return { ...none, error: parseError ?? i18n.ts._mech._inertia.invalid };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const r = solveInertia(input);
	const title = i18n.tsx._mech._inertia.title({ jm: fmt(input.Jm), jl: fmt(input.JL), n: fmt(input.N) });
	const plot = plotOf(input, r);
	// 今の N から離れすぎると、N* か N_opt の点と点線が図に入らない（inertiaCurve が今の N を中心に切るため）
	const [name, best] = r.accel != null ? ['N_opt', r.accel.nOpt] : ['N*', r.nStar];
	const x = Math.log10(best);
	const outside = x < plot.xRange[0] || x > plot.xRange[1] ? name : null;
	return { error: null, title, r, plot, outside };
});
</script>

<style module lang="scss">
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
