<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[weibull 120,190,250,300,410+,500] / $[weibull beta=2 eta=1000]: 寿命のデータからワイブル分布の β・η を推定してワイブル確率紙に描く。または分布の形（信頼度と故障率）（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="weibull" :pendingHeight="input != null ? (input.mode === 'dist' ? 420 : 240) : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._weibull.title : ''">
	<template v-if="input != null && view.params != null">
		<MkMfmPlot v-if="view.paper != null" v-bind="view.paper.axes" :series="[{ points: view.paper.line }]" :markers="view.paper.markers" xLabel="t" yLabel="F" :ariaLabel="i18n.ts._mech._weibull.paper"/>
		<template v-if="view.dist != null">
			<MkMfmPlot v-bind="view.dist.rAxes" :series="[{ points: view.dist.R }]" :markers="view.dist.markers" xLabel="t" yLabel="R(t)" :ariaLabel="i18n.ts._mech._weibull.plotR"/>
			<MkMfmPlot v-bind="view.dist.hAxes" :series="[{ points: view.dist.h }]" xLabel="t" yLabel="η·h(t)" :ariaLabel="i18n.ts._mech._weibull.plotH"/>
		</template>
		<span :class="$style.info">
			<span><b>β = {{ fmt(view.params.beta, 3) }}{{ i18n.ts._mech._punct.sep }}η = {{ fmt(view.params.eta) }}</b></span>
			<span v-if="view.fit != null">{{ i18n.tsx._mech._weibull.data({ failures: view.fit.failures, suspensions: view.fit.suspensions, r: fmt(view.fit.r, 4) }) }}</span>
			<span>MTTF = {{ fmt(view.params.mttf) }}{{ i18n.ts._mech._punct.sep }}B10 = {{ fmt(view.params.b10) }}</span>
			<span v-if="input.t != null"><b>R({{ fmt(input.t) }}) = {{ formatReliability(view.params.Rt!, view.params.Qt!, 4) }}</b></span>
			<span>{{ i18n.ts._mech._weibull[view.params.regime] }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._weibull[input.mode === 'data' ? 'noteData' : 'noteDist'] }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { decadeTicks, niceTicks } from '@/utility/control-plot.js';
import { linspace } from '@/utility/mech-args.js';
import { fmt } from '@/utility/mech-expr.js';
import { WEIBULL_PAPER_F, fitWeibull, formatReliability, parseWeibull, weibullDistRange, weibullHazard, weibullLife, weibullMttf, weibullPaper, weibullQ, weibullR, weibullRegime, weibullY } from '@/utility/reliability.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（寿命のデータ。+ は打ち切り。または beta= eta=。t= で信頼度） */
	source: string;
}>();

/** 故障率の図の縦の範囲（log10(η h)） */
const H_RANGE: [number, number] = [-3, 3];

const seen = ref(false);
const input = parseWeibull(props.source);

const view = computed(() => {
	const none = { params: null, fit: null, paper: null, dist: null };
	if (input == null) return { ...none, error: i18n.ts._mech._weibull.invalid };
	if (!seen.value) return { ...none, error: null };
	const fit = input.mode === 'data' ? fitWeibull(input.data) : null;
	if (input.mode === 'data' && fit == null) return { ...none, error: i18n.ts._mech._weibull.noFit };
	const beta = fit != null ? fit.beta : input.mode === 'dist' ? input.beta : 1;
	const eta = fit != null ? fit.eta : input.mode === 'dist' ? input.eta : 1;
	const params = {
		beta,
		eta,
		mttf: weibullMttf(beta, eta),
		b10: weibullLife(beta, eta, 0.1),
		Rt: input.t == null ? null : weibullR(beta, eta, input.t),
		Qt: input.t == null ? null : weibullQ(beta, eta, input.t),
		regime: weibullRegime(beta),
	};
	let paper = null;
	if (fit != null) {
		const p = weibullPaper(fit);
		paper = {
			axes: {
				xRange: p.xRange,
				yRange: p.yRange,
				xTicks: decadeTicks(p.xRange[0], p.xRange[1]),
				yTicks: WEIBULL_PAPER_F.map(F => ({ v: weibullY(F), label: `${Number((F * 100).toPrecision(3))}%` })),
			},
			line: p.line,
			markers: fit.points.map(q => [Math.log10(q.t), q.y] as [number, number]),
		};
	}
	let dist = null;
	if (input.mode === 'dist') {
		const xr = weibullDistRange(beta, eta);
		const xs = linspace(xr[0], xr[1], 120);
		const R = xs.map(x => [x, weibullR(beta, eta, 10 ** x)] as [number, number]);
		const h = xs.flatMap(x => {
			const y = Math.log10(eta * weibullHazard(beta, eta, 10 ** x));
			return y >= H_RANGE[0] && y <= H_RANGE[1] ? [[x, y] as [number, number]] : [];
		});
		const markers: [number, number][] = input.t != null && input.t > 0 && Math.log10(input.t) >= xr[0] && Math.log10(input.t) <= xr[1] ? [[Math.log10(input.t), params.Rt!]] : [];
		dist = {
			rAxes: { xRange: xr, yRange: [0, 1] as [number, number], xTicks: decadeTicks(xr[0], xr[1]), yTicks: niceTicks(0, 1, 4) },
			hAxes: { xRange: xr, yRange: H_RANGE, xTicks: decadeTicks(xr[0], xr[1]), yTicks: decadeTicks(H_RANGE[0], H_RANGE[1]) },
			R,
			h,
			markers,
		};
	}
	return { error: null, params, fit, paper, dist };
});
</script>

<style module lang="scss">
.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-family: initial;
	opacity: 0.7;
}
</style>
