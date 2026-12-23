<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[cfd cavity re=100] / $[cfd cylinder re=100] / $[cfd naca 0012 aoa=5 re=500]: 2 次元の格子ボルツマン法で流れを解き、渦度か速さで塗る。円柱・翼は力の係数の時間の線、キャビティは中心線の速さを Ghia ら（1982）の表と比べる（Mech-Misskey で追加。2026.12.0-mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="cfd" wide :pendingHeight="input != null ? (input.kind === 'cavity' ? 680 : 600) : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<span v-if="input != null && view.error == null" ref="bodyEl" :class="$style.body">
		<MkCfdView
			v-if="info != null && snapshot != null"
			:info="info"
			:snapshot="snapshot"
			:show="show"
			:streamlines="streamlines"
			:particles="true"
			:running="state === 'running'"
			:maxHeight="300"
			:ariaLabel="sceneLabel"
		/>
		<span :class="$style.buttons">
			<button class="_button" :class="$style.button" type="button" :disabled="state === 'unsupported'" @keydown.enter.stop @click="state === 'running' ? stop() : run()">
				<i :class="state === 'running' ? 'ti ti-player-stop' : 'ti ti-player-play'"></i> {{ state === 'running' ? i18n.ts._mech._sph.stop : state === 'idle' || state === 'unsupported' ? i18n.ts._mech._sph.run : i18n.ts._mech._sph.rerun }}
			</button>
			<span :class="$style.toggles" role="group" :aria-label="i18n.ts._mech._cfd.showBy">
				<button class="_button" :class="[$style.button, show === 'vort' ? $style.on : null]" type="button" :aria-pressed="show === 'vort'" @keydown.enter.stop @click="show = 'vort'">{{ i18n.ts._mech._cfd.showVort }}</button>
				<button class="_button" :class="[$style.button, show === 'speed' ? $style.on : null]" type="button" :aria-pressed="show === 'speed'" @keydown.enter.stop @click="show = 'speed'">{{ i18n.ts._mech._cfd.showSpeed }}</button>
			</span>
			<button class="_button" :class="[$style.button, streamlines ? $style.on : null]" type="button" :aria-pressed="streamlines" @keydown.enter.stop @click="streamlines = !streamlines">{{ i18n.ts._mech._cfd.showStreamlines }}</button>
		</span>
		<MkMfmPlot v-bind="view.axes" :series="view.series" :xLabel="view.xLabel" :yLabel="view.yLabel" :ariaLabel="view.plotLabel"/>
		<span :class="$style.legend">{{ view.legend }}</span>
		<span :class="$style.info">
			<span>t* = {{ fmt(time, 3) }} / {{ fmt(tEnd, 3) }}</span>
			<template v-if="input.kind === 'cavity'">
				<span v-if="ghiaText != null">{{ ghiaText }}</span>
			</template>
			<template v-else>
				<span v-if="coefText != null">{{ coefText }}</span>
				<span v-if="stText != null">{{ stText }}</span>
			</template>
			<!-- 読み上げで知らせる入れ物は常に置き、中の文だけを出し入れする -->
			<span role="status" :class="state === 'diverged' || state === 'failed' ? $style.ng : undefined"><template v-if="stateText != null">{{ stateText }}</template></span>
			<span>{{ conditionText }}</span>
			<span v-if="shortenedText != null">{{ shortenedText }}</span>
			<span :class="$style.note">{{ noteText }}</span>
		</span>
		<MkA :class="$style.link" :to="`/mech-cfd?mfm=${encodeURIComponent(source)}`" @keydown.enter.stop><i class="ti ti-flask"></i> {{ i18n.ts._mech._cfd.openLab }}</MkA>
	</span>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkCfdView from '@/components/MkCfdView.vue';
import { CFD_AOA_RANGE, CFD_MAX_POINTS, CFD_RANGES, CFD_THICKNESS_RANGE, parseCfd, planCfd } from '@/utility/cfd-cases.js';
import type { CfdSnapshot } from '@/utility/cfd-cases.js';
import { appendHistory, cavityCenterline, coefStats, emptyHistory, GHIA_U, ghiaError, strouhal } from '@/utility/cfd-analysis.js';
import type { CfdHistory } from '@/utility/cfd-analysis.js';
import { useCfdRun } from '@/utility/cfd-run.js';
import { sphStateText } from '@/utility/sph-text.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（cavity re=100 / cylinder re=100 / naca 0012 aoa=5 re=500。res= t= も書ける） */
	source: string;
}>();

/** 円柱の後ろに渦が出始めるレイノルズ数の目安（これより小さいと St を読まない理由を「渦が出ていない」にする） */
const RE_SHEDDING = 47;
/** 力の係数の線を描く点の数の上限（多ければ間引く） */
const PLOT_MAX_POINTS = 1000;
/** 流し始めの音の波で力の係数が大きく振れる時間（t*）。これより後の点で軸の範囲を決める */
const T_SETTLE = 2;

const seen = ref(false);
const input = parseCfd(props.source);
const plan = input != null ? planCfd(input) : null;
const tEnd = plan?.ok ? plan.plan.tEnd : 1;

const show = ref<'vort' | 'speed'>('vort');
const streamlines = ref(false);

/** 円柱・翼の力の係数の記録（押し直したら空にする） */
const history = shallowRef<CfdHistory>(emptyHistory());

function onFrame(s: CfdSnapshot) {
	if (s.hist.t.length > 0) history.value = appendHistory(history.value, s.hist);
}

const bodyEl = useTemplateRef('bodyEl');
const { info, snapshot, state, prepare, start, stop } = useCfdRun(bodyEl, () => input != null && plan?.ok ? input : null, onFrame);

watch(seen, (v) => {
	if (v && plan?.ok) prepare();
}, { immediate: true });

function run() {
	if (state.value === 'unsupported') return;
	history.value = emptyHistory();
	start();
}

const time = computed(() => snapshot.value?.t ?? 0);
const stateText = computed(() => {
	const text = sphStateText(state.value);
	// 翼は迎角が大きく τ が 0.5 に近いと発散しやすいので、変える引数を添える
	return state.value === 'diverged' && input?.kind === 'naca' ? i18n.tsx._mech._cfd.divergedAirfoil({ text: text ?? '' }) : text;
});

const sceneLabel = computed(() => {
	const what = show.value === 'vort' ? i18n.ts._mech._cfd.showVort : i18n.ts._mech._cfd.showSpeed;
	return streamlines.value ? i18n.tsx._mech._cfd.sceneStreamlines({ what }) : i18n.tsx._mech._cfd.scene({ what });
});

/** 計算の条件（格子の数・緩和時間・マッハ数の目安 Ma = U/c_s = U√3） */
const conditionText = computed(() => {
	const p = plan?.ok ? plan.plan : null;
	const i = info.value;
	const nx = i?.nx ?? p?.nx ?? 0;
	const ny = i?.ny ?? p?.ny ?? 0;
	const tau = i?.tau ?? p?.tau ?? 0;
	const U = i?.U ?? p?.U ?? 0;
	return i18n.tsx._mech._cfd.condition({ nx: String(nx), ny: String(ny), tau: fmt(tau, 3), ma: fmt(U * Math.sqrt(3), 2) });
});

/** t= を書かず、計算の量の上限に合わせて終わりの時刻を縮めたとき */
const shortenedText = computed(() => {
	if (input == null || !plan?.ok || input.tGiven || plan.plan.tEnd >= input.tEnd) return null;
	return i18n.tsx._mech._cfd.shortened({ t: fmt(plan.plan.tEnd, 3) });
});

const noteText = computed(() => {
	switch (input?.kind) {
		case 'cavity': return i18n.ts._mech._cfd.noteCavity;
		case 'cylinder': return i18n.ts._mech._cfd.noteCylinder;
		case 'naca': return i18n.ts._mech._cfd.noteNaca;
		default: return '';
	}
});

/** 後ろ半分の時間の平均 */
const coefText = computed(() => {
	const cd = coefStats(history.value, 'cd');
	const cl = coefStats(history.value, 'cl');
	if (cd == null || cl == null) return null;
	return i18n.tsx._mech._cfd.coefMean({ cd: fmt(cd.mean, 3), cl: fmt(cl.mean, 3) });
});

/** 円柱のストローハル数（流し始めたあとだけ出す） */
const stText = computed(() => {
	if (input?.kind !== 'cylinder' || history.value.t.length === 0) return null;
	const s = strouhal(history.value);
	if (s != null) return i18n.tsx._mech._cfd.strouhal({ st: fmt(s.st, 3), amp: fmt(s.amp, 2) });
	return input.re < RE_SHEDDING ? i18n.ts._mech._cfd.stNoShedding : i18n.ts._mech._cfd.stNotYet;
});

/** キャビティの縦の中心線 [y/L, u/U]（流し始めたあとだけ） */
const centerline = computed<[number, number][] | null>(() => {
	const i = info.value;
	const s = snapshot.value;
	if (input?.kind !== 'cavity' || i == null || s == null || s.t <= 0) return null;
	return cavityCenterline(i, s);
});

const ghiaText = computed(() => {
	if (input == null) return null;
	if (GHIA_U[input.re] == null) return i18n.ts._mech._cfd.noGhia;
	const line = centerline.value;
	if (line == null) return null;
	const err = ghiaError(input.re, line);
	return err != null ? i18n.tsx._mech._cfd.ghiaError({ err: fmt(err, 2) }) : null;
});

/** 点が多ければ一定の間隔で間引く（最後の点は残す） */
function thin(t: number[], v: number[]): [number, number][] {
	const stride = Math.max(1, Math.ceil(t.length / PLOT_MAX_POINTS));
	const out: [number, number][] = [];
	for (let k = 0; k < t.length; k += stride) out.push([t[k], v[k]]);
	if (t.length > 0 && (t.length - 1) % stride !== 0) out.push([t[t.length - 1], v[v.length - 1]]);
	return out;
}

const invalidText = computed(() => {
	const r = CFD_RANGES;
	const span = (a: readonly [number, number]) => i18n.tsx._mech._cfd.range({ lo: String(a[0]), hi: String(a[1]) });
	return i18n.tsx._mech._cfd.invalid({
		cavityRe: span(r.cavity.re), cylinderRe: span(r.cylinder.re), nacaRe: span(r.naca.re),
		cavityRes: span(r.cavity.res), cylinderRes: span(r.cylinder.res), nacaRes: span(r.naca.res),
		aoa: span(CFD_AOA_RANGE), thickness: span(CFD_THICKNESS_RANGE),
	});
});

const view = computed(() => {
	const none = { title: '', axes: axesOf([[[0, 0], [1, 1]]]), series: [], xLabel: '', yLabel: '', plotLabel: '', legend: '' };
	if (input == null) return { ...none, error: invalidText.value };
	if (plan == null || !plan.ok) return { ...none, error: plan?.ok === false ? (plan.code === 'tooMany' ? i18n.tsx._mech._cfd.tooMany({ max: CFD_MAX_POINTS.toLocaleString() }) : i18n.ts._mech._cfd[plan.code]) : invalidText.value };
	const re = fmt(input.re);
	const title = input.kind === 'cavity' ? i18n.tsx._mech._cfd.titleCavity({ re })
		: input.kind === 'cylinder' ? i18n.tsx._mech._cfd.titleCylinder({ re })
		: i18n.tsx._mech._cfd.titleNaca({ code: input.code, aoa: fmt(input.aoa), re });

	if (input.kind === 'cavity') {
		// 横軸 u/U・縦軸 y/L になるよう、[y, u] を [u, y] に入れ替えて描く
		const table = GHIA_U[input.re];
		const series: { points: [number, number][]; muted?: boolean; style?: number; dots?: boolean }[] = [];
		if (table != null) series.push({ points: table.map(([y, u]) => [u, y]), muted: true, dots: true });
		const line = centerline.value;
		if (line != null) series.push({ points: line.map(([y, u]) => [u, y]) });
		const axes = axesOf([[[-0.5, 0], [1, 1]]], { xRange: [-0.5, 1] });
		return {
			error: null, title, axes, series,
			xLabel: 'u/U', yLabel: 'y/L',
			plotLabel: i18n.ts._mech._cfd.plotCavity,
			legend: table != null ? i18n.ts._mech._cfd.legendCavity : i18n.ts._mech._cfd.legendCavityNoTable,
		};
	}

	const h = history.value;
	const cd = thin(h.t, h.cd);
	const cl = thin(h.t, h.cl);
	// 流し始めの大きな振れを軸の範囲に入れない（その後の点が無いうちは全部で決める）
	const late = (p: [number, number][]) => {
		const l = p.filter(([t]) => t >= T_SETTLE);
		return l.length > 1 ? l : p;
	};
	const axes = axesOf([late(cd), late(cl), [[0, 0]]], { zero: true, xRange: [0, tEnd] });
	const series: { points: [number, number][]; style?: number }[] = [];
	if (cd.length > 1) series.push({ points: cd, style: 0 });
	if (cl.length > 1) series.push({ points: cl, style: 1 });
	return {
		error: null, title, axes, series,
		xLabel: 't*', yLabel: 'C_D, C_L',
		plotLabel: i18n.ts._mech._cfd.plotCoef,
		legend: i18n.ts._mech._cfd.legendCoef,
	};
});
</script>

<style module lang="scss">
.body {
	display: flex;
	flex-direction: column;
	gap: 3px;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
}

.toggles {
	display: inline-flex;
	gap: 2px;
}

.button {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover:not(:disabled) {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.5;
	}
}

.on {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
}

.legend {
	font-size: 75%;
	opacity: 0.7;
}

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

.ng {
	color: var(--MI_THEME-warn);
}

.link {
	font-size: 80%;
}
</style>
