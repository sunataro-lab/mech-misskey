<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[place A=0,1;-2,-3 B=0;1 poles=-2+2i,-2-2i]: 状態フィードバックの極配置。K・前置ゲイン・極の図・応答（Mech-Misskey で追加。mech.14） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="place" :pendingHeight="input != null ? 560 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<MkMfmComplexPlane
			:bounds="view.bounds"
			:series="[]"
			:markers="view.markers"
			:shadeLeft="true"
			:ariaLabel="view.planeLabel"
		/>
		<span :class="$style.note">{{ view.r.kind === 'ok' ? i18n.ts._mech._place.legend : i18n.ts._mech._place.legendOpen }}</span>

		<template v-if="view.r.kind === 'uncontrollable' || view.r.kind === 'failed'">
			<span v-if="view.r.kind === 'uncontrollable'" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._place.uncontrollable({ rank: view.r.rank, n: input.n }) }}</span>
			<span v-else :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ view.r.reason === 'singular' ? i18n.ts._mech._place.failedSingular : view.r.reason === 'noConverge' ? i18n.ts._mech._place.failedNoConverge : i18n.ts._mech._place.failed }}</span>
			<span :class="$style.info">
				<span :class="$style.head">{{ i18n.ts._mech._place.openPoles }}</span>
				<span v-for="(e, i) in groupRoots(view.r.open)" :key="`o${i}`" :class="$style.entry">
					<span :class="$style.num">{{ formatRoot(e) }}</span>
					<span v-if="multiplicity(e) > 1" :class="$style.sub">{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._pzmap.multiple({ n: multiplicity(e) }) }}{{ i18n.ts._mech._punct.close }}</span>
				</span>
			</span>
		</template>

		<template v-else>
			<span :class="$style.info">
				<span><span :class="$style.head">{{ i18n.ts._mech._place.gain }}</span> <span :class="$style.num">K = [{{ view.r.k.map(num).join(', ') }}]</span></span>
				<span>
					<span :class="$style.head">{{ i18n.ts._mech._place.nbar }}</span>
					<span v-if="view.r.nbar != null" :class="$style.num"> N̄ = {{ num(view.r.nbar) }}</span>
					<template v-else> {{ i18n.ts._mech._control.none }}</template>
				</span>
				<span :class="$style.head">{{ i18n.ts._mech._place.closedPoles }}</span>
				<span v-if="view.r.closed == null" :class="$style.entry">{{ i18n.ts._mech._place.notConverged }}</span>
				<span v-for="(e, i) in groupRoots(view.r.closed ?? [])" :key="`c${i}`" :class="$style.entry">
					<span :class="$style.num">{{ formatRoot(e) }}</span>
					<span v-if="multiplicity(e) > 1" :class="$style.sub">{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._pzmap.multiple({ n: multiplicity(e) }) }}{{ i18n.ts._mech._punct.close }}</span>
				</span>
				<span :class="$style.head">{{ i18n.ts._mech._place.openPoles }}</span>
				<span v-for="(e, i) in groupRoots(view.r.open)" :key="`o${i}`" :class="$style.entry">
					<span :class="$style.num">{{ formatRoot(e) }}</span>
					<span v-if="multiplicity(e) > 1" :class="$style.sub">{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._pzmap.multiple({ n: multiplicity(e) }) }}{{ i18n.ts._mech._punct.close }}</span>
				</span>
				<span><span :class="$style.head">{{ i18n.ts._mech._place.mismatch }}</span> <span :class="$style.num">{{ num(view.r.mismatch ?? NaN) }}</span></span>
				<span><span :class="$style.head">{{ i18n.ts._mech._place.cond }}</span> <span :class="$style.num">{{ num(view.r.cond) }}</span></span>
			</span>
			<span v-if="view.r.mismatch == null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._place.closedNoConverge }}</span>
			<span v-if="view.r.warn" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._place.inaccurate({ e: num(view.r.mismatch ?? NaN), cond: num(view.r.cond) }) }}</span>
			<span v-if="view.r.warn && view.r.repeated" :class="$style.note">{{ i18n.ts._mech._place.repeated }}</span>
			<span v-if="view.stability === 'marginal'" :class="$style.warn">{{ i18n.ts._mech._place.marginal }}</span>
			<span v-else-if="view.stability === 'unstable'" :class="$style.ng">{{ i18n.ts._mech._place.unstable }}</span>
			<span v-if="view.r.nbarReason != null" :class="$style.note">{{ view.r.nbarReason === 'singular' ? i18n.ts._mech._place.nbarSingular : i18n.ts._mech._place.nbarZero }}</span>

			<template v-if="view.r.response != null && view.plot != null">
				<MkMfmPlot
					v-bind="view.plot"
					:xLabel="i18n.ts._mech._control.time"
					:yLabel="view.r.response.mode === 'step' ? i18n.ts._mech._control.output : 'x'"
					:ariaLabel="view.r.response.mode === 'step' ? i18n.ts._mech._place.stepLabel : i18n.ts._mech._place.initialLabel"
				/>
				<span :class="$style.note">{{ view.r.response.mode === 'step' ? i18n.ts._mech._place.stepLabel : i18n.ts._mech._place.initialLabel }}</span>
				<span v-if="view.r.response.mode === 'initial'" :class="$style.note">{{ lineLegend(input.n) }}</span>
				<span v-if="view.r.response.truncated" :class="$style.note">{{ i18n.ts._mech._control.diverged }}</span>
			</template>
			<span v-else-if="view.r.responseReason === 'nbar'" :class="$style.note">{{ i18n.ts._mech._place.noStep }}</span>
			<span v-else-if="view.r.responseReason === 'overflow'" :class="$style.note">{{ i18n.ts._mech._place.responseFailed }}</span>
		</template>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import type { Complex } from '@/utility/control.js';
import type { PlaneBounds, PoleZeroEntry } from '@/utility/control-complex.js';
import type { PlaceInput, PlacePlot, PlaceResult } from '@/utility/place.js';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmComplexPlane from '@/components/MkMfmComplexPlane.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { formatNumber } from '@/utility/control.js';
import { formatRoot, groupRoots, hasRepeatedAxisRoot, rootSide } from '@/utility/control-complex.js';
import {
	PLACE_MAX_LENGTH,
	PLACE_POLE_MAX,
	PLACE_T,
	PLACE_VALUE_MAX,
	PLACE_WN,
	PLACE_ZETA,
	PlaceError,
	parsePlace,
	placeBounds,
	placePlot,
	solvePlace,
} from '@/utility/place.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（A=・B=・C=・poles= か zeta= wn=・x0=・t=） */
	source: string;
}>();

const seen = ref(false);

// 読むのは 1 回だけ（解くのは見えてから）
let input: PlaceInput | null = null;
let parseError: string | null = null;
try {
	input = parsePlace(props.source);
} catch (err) {
	parseError = errorText(err);
}

function errorText(err: unknown): string {
	const t = i18n.ts._mech._place;
	const tsx = i18n.tsx._mech._place;
	if (!(err instanceof PlaceError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: PLACE_MAX_LENGTH });
		case 'syntax': return t.invalid;
		case 'option': return tsx.option({ name: err.detail });
		case 'missing': return tsx.missing({ name: err.detail });
		case 'order': return t.order;
		case 'size': return tsx.size({ name: err.detail, n: err.params.n ?? 0 });
		case 'range': {
			switch (err.detail) {
				case 'zeta': return tsx.rangeOpen({ name: 'zeta', min: num(PLACE_ZETA.min), max: num(PLACE_ZETA.max) });
				case 'wn': return tsx.rangeOpen({ name: 'wn', min: num(PLACE_WN.min), max: num(PLACE_WN.max) });
				case 't': return tsx.rangeClosed({ name: 't', min: num(PLACE_T.min), max: num(PLACE_T.max) });
				case 'poles': return tsx.rangePoles({ max: num(PLACE_POLE_MAX) });
				case 'zetaPoles': return tsx.rangeZeta({ max: num(PLACE_POLE_MAX) });
				default: return tsx.range({ name: err.detail, max: num(PLACE_VALUE_MAX) });
			}
		}
		case 'poleCount': return tsx.poleCount({ count: err.params.count ?? 0, n: err.params.n ?? 0 });
		case 'conjugate': return t.conjugate;
		case 'target': return t.target;
		default: return t.invalid;
	}
}

/** 数の書式（formatNumber。無限大は ∞、NaN は —） */
function num(v: number): string {
	if (Number.isFinite(v)) return formatNumber(v);
	return Number.isNaN(v) ? '—' : v > 0 ? '∞' : '−∞';
}

/** 重根の重なり（共役の対は 1 組で 1） */
function multiplicity(e: PoleZeroEntry): number {
	return e.im === 0 ? e.count : e.count / 2;
}

/** 初期値応答の線の形の説明（x₁ 実線・x₂ 破線 …） */
function lineLegend(n: number): string {
	const t = i18n.ts._mech._place;
	const names = [t.lineSolid, t.lineDashed, t.lineDotted, t.lineDashDot, t.lineMutedSolid, t.lineMutedDashed];
	const sub = ['₁', '₂', '₃', '₄', '₅', '₆'];
	return names.slice(0, n).map((name, i) => `x${sub[i]} ${name}`).join(t.sep);
}

type View = {
	error: string | null;
	title: string;
	r: PlaceResult | null;
	bounds: PlaneBounds;
	markers: { p: Complex; shape: 'x' | 's' }[];
	/** 複素平面の図の説明（読み上げ用） */
	planeLabel: string;
	plot: PlacePlot | null;
	stability: 'stable' | 'marginal' | 'unstable';
};

const view = computed<View>(() => {
	const none: View = { error: null, title: '', r: null, bounds: { x: [-1, 1], y: [-1, 1] }, markers: [], planeLabel: '', plot: null, stability: 'stable' };
	if (input == null) return { ...none, error: parseError ?? i18n.ts._mech._place.invalid };
	// 計算は見えてから
	if (!seen.value) return none;
	const r = solvePlace(input);
	const title = i18n.tsx._mech._place.title({ n: input.n });
	const closed = r.kind === 'ok' ? r.closed ?? [] : [];
	const markers = [
		...r.open.map(p => ({ p, shape: 'x' as const })),
		...closed.map(p => ({ p, shape: 's' as const })),
	];
	// 安定かどうかは指定した極で見る（計算した固有値の丸めで虚軸の上の極が左右に揺れないように）
	const sides = r.target.map(rootSide);
	const stability = sides.includes('right') || hasRepeatedAxisRoot(r.target) ? 'unstable' : sides.includes('axis') ? 'marginal' : 'stable';
	const plot = r.kind === 'ok' && r.response != null ? placePlot(r.response, stability === 'stable') : null;
	const planeLabel = r.kind === 'ok'
		? i18n.tsx._mech._place.planeLabel({ title, k: r.k.map(num).join(', ') })
		: i18n.tsx._mech._place.planeLabelOpen({ title });
	return { error: null, title, r, bounds: placeBounds([...r.open, ...closed]), markers, planeLabel, plot, stability };
});
</script>

<style module lang="scss">
.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	overflow-wrap: anywhere;
}

.head {
	font-weight: bold;
	opacity: 0.8;
}

.entry {
	display: flex;
	flex-wrap: wrap;
	gap: 0 0.6em;
	padding-left: 0.8em;
}

.num {
	font-family: monospace;
}

.sub {
	opacity: 0.75;
}

.warn {
	font-size: 80%;
	color: var(--MI_THEME-warn);
}

.ng {
	font-size: 80%;
	color: var(--MI_THEME-error);
}

.note {
	font-size: 80%;
	opacity: 0.7;
}
</style>
