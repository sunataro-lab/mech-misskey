<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[heat L=100 left=100 right=conv mat=al]: 棒の 1 次元の非定常の熱伝導を、押して時間を進めて見せる（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="heat" :pendingHeight="params != null ? 260 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="params != null && view.axes != null">
		<span ref="plotEl">
			<MkMfmPlot
				v-bind="view.axes"
				:series="[{ points: view.initial, muted: true }, ...(view.steady != null ? [{ points: view.steady, muted: true }] : []), { points: view.current }]"
				xLabel="x mm"
				yLabel="T °C"
				:ariaLabel="i18n.ts._mech._heat.curve"
			/>
		</span>
		<MkMfmPlayBar :playing="playing" :disabled="finished" @toggle="toggle" @reset="reset"/>
		<span :class="$style.info">
			<span>t = {{ fmt(time) }} s{{ i18n.ts._mech._punct.open }}τ = L²/α = {{ fmt(view.tau) }} s{{ i18n.ts._mech._punct.close }}</span>
			<span>α = k/(ρc) = {{ fmt(view.alpha) }} m²/s</span>
			<span>{{ i18n.ts._mech._heat.left }}: {{ endText(params.left) }} / {{ i18n.ts._mech._heat.right }}: {{ endText(params.right) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._heat.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, useTemplateRef } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmPlayBar from '@/components/MkMfmPlayBar.vue';
import { diffusivity, parseHeat, steadyHeat, stepHeat } from '@/utility/heat-transfer.js';
import type { Heat1d, HeatEnd } from '@/utility/heat-transfer.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（L= left= right= mat= k= rho= c= T0= h= Tinf= n=） */
	source: string;
}>();

const seen = ref(false);
const params = parseHeat(props.source);
/** 実時間 1 秒で進める時間（τ の何分の 1 か）と、止める時間（τ の何倍か） */
const SPEED = 1 / 8;
const MAX_TAU = 3;

const time = ref(0);
const temps = shallowRef<number[]>(params != null ? initialTemps() : []);
const finished = ref(false);

function initialTemps(): number[] {
	if (params == null) return [];
	// 温度を決めた端は、初めからその温度にする（段差から始まる）
	const t = new Array<number>(params.n + 1).fill(params.T0);
	if (params.left.kind === 'temp') t[0] = params.left.T;
	if (params.right.kind === 'temp') t[params.n] = params.right.T;
	return t;
}

const xs = computed(() => params == null ? [] : Array.from({ length: params.n + 1 }, (_, i) => params.L * i / params.n));
const pts = (t: number[]): [number, number][] => t.map((v, i) => [xs.value[i], v]);

// 図の目盛りは初めと定常で決め、動かしても変えない
const fixed = computed(() => {
	if (params == null) return null;
	try {
		const { alpha, tau } = diffusivity(params);
		const steady = steadyHeat(params);
		const initial = pts(initialTemps());
		const ends = [params.left, params.right].flatMap(e => e.kind === 'temp' ? [e.T] : e.kind === 'conv' ? [e.Tinf] : []);
		const axes = axesOf([initial, ...(steady != null ? [pts(steady)] : []), ends.map(T => [0, T] as [number, number])], { xRange: [0, params.L] });
		if (!Number.isFinite(tau) || (steady != null && steady.some(v => !Number.isFinite(v)))) return null;
		return { alpha, tau, steady: steady != null ? pts(steady) : null, initial, axes, steadyRaw: steady };
	} catch {
		return null;
	}
});

const view = computed((): { error: string | null; title: string; axes: PlotAxes | null; alpha: number; tau: number; initial: [number, number][]; steady: [number, number][] | null; current: [number, number][] } => {
	const f = fixed.value;
	if (params == null || f == null) return { error: i18n.ts._mech._heat.invalid, title: '', axes: null, alpha: 0, tau: 0, initial: [], steady: null, current: [] };
	return {
		error: null,
		title: i18n.tsx._mech._heat.title({ length: fmt(params.L), material: materialText(params) }),
		axes: f.axes,
		alpha: f.alpha,
		tau: f.tau,
		initial: f.initial,
		steady: f.steady,
		current: pts(temps.value),
	};
});

const PROP_NAMES = { k: 'k', rho: 'ρ', c: 'c' } as const;

/** 材料の名前。mat= と一緒に k= などを書いたときは、変えた値も並べる */
function materialText(p: Heat1d): string {
	if (p.matName == null) return `k = ${fmt(p.k)}`;
	return [p.matName, ...p.overrides.map(x => `${PROP_NAMES[x]} = ${fmt(p[x])}`)].join(i18n.ts._mech._punct.sep);
}

function endText(e: HeatEnd): string {
	if (e.kind === 'temp') return i18n.tsx._mech._heat.endTemp({ t: fmt(e.T) });
	if (e.kind === 'ins') return i18n.ts._mech._heat.endIns;
	return i18n.tsx._mech._heat.endConv({ h: fmt(e.h), t: fmt(e.Tinf) });
}

const plotEl = useTemplateRef('plotEl');
const { playing, toggle, pause } = usePlayLoop(plotEl, (dt) => {
	const f = fixed.value;
	if (params == null || f == null) return false;
	const step = dt * SPEED * f.tau;
	temps.value = stepHeat(params, temps.value, step);
	time.value += step;
	// 定常にほぼ着いたか、τ の 3 倍を過ぎたら止める
	const range = Math.max(...f.axes.yRange.map(Math.abs), 1);
	const near = f.steadyRaw != null && temps.value.every((v, i) => Math.abs(v - (f.steadyRaw as number[])[i]) < 1e-3 * range);
	if (near || time.value > MAX_TAU * f.tau) {
		finished.value = true;
		return false;
	}
	return true;
});

function reset() {
	pause();
	time.value = 0;
	temps.value = initialTemps();
	finished.value = false;
}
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
