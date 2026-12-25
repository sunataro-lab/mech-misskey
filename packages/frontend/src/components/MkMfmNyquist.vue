<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[nyquist 10/((s+1)(s+2)(s+3))]: ナイキスト線図と、ナイキストの安定判別（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="$style.root">
	<span v-if="!seen" :class="$style.pending"></span>
	<span v-else-if="view.error != null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i> {{ view.error }}
		<code :class="$style.source">{{ source }}</code>
	</span>
	<template v-else-if="view.result != null">
		<span :class="$style.title">G(s) = {{ view.tfText }}</span>
		<MkMfmComplexPlane
			:bounds="view.bounds"
			:series="view.series"
			:arrows="view.arrows"
			:markers="[{ p: [-1, 0], shape: 'critical' }]"
			:ariaLabel="`Nyquist: G(s) = ${view.tfText}`"
		/>
		<span :class="$style.legend">{{ i18n.ts._mech._nyquist.legend }}</span>
		<span :class="$style.info">
			<span>{{ i18n.tsx._mech._nyquist.openPoles({ n: view.result.openRight }) }}</span>
			<span v-if="view.result.openAxis > 0">{{ i18n.tsx._mech._nyquist.openAxis({ n: view.result.openAxis }) }}</span>
			<!-- 線図が −1 を通るときは囲む回数が決まらないので、Z = N + P ではなく、極を数えた結果だけを出す -->
			<template v-if="view.result.encirclements != null">
				<span>{{ i18n.tsx._mech._nyquist.encirclements({ n: view.result.encirclements }) }}</span>
				<span>{{ i18n.tsx._mech._nyquist.closedPoles({ n: view.result.closedRight }) }}</span>
			</template>
			<span v-else>{{ i18n.tsx._mech._nyquist.closedAxis({ n: view.result.closedAxis, r: view.result.closedRight }) }}</span>
			<span v-if="view.result.closedAxisRepeated || (view.result.closedAxis > 0 && view.result.closedRight > 0)" :class="$style.ng">{{ i18n.ts._mech._control.closedLoopUnstable }}</span>
			<span v-else-if="view.result.closedAxis > 0" :class="$style.warn">{{ i18n.ts._mech._nyquist.marginal }}</span>
			<span v-else :class="view.result.closedRight === 0 ? $style.ok : $style.ng">{{ view.result.closedRight === 0 ? i18n.ts._mech._control.closedLoopStable : i18n.ts._mech._control.closedLoopUnstable }}</span>
		</span>
	</template>
</span>
</template>

<script lang="ts" setup>
import { computed, useTemplateRef } from 'vue';
import type { Complex } from '@/utility/control.js';
import type { NyquistResult, PlaneBounds } from '@/utility/control-complex.js';
import MkMfmComplexPlane from '@/components/MkMfmComplexPlane.vue';
import { autoFrequencyRange, parseTransferFunction, splitControlSource } from '@/utility/control.js';
import { nyquist, nyquistBounds } from '@/utility/control-complex.js';
import { controlErrorMessage, formatTf } from '@/utility/control-view.js';
import { useSeenOnce } from '@/utility/mech-seen.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（式と、wmin= / wmax= のつまみ） */
	source: string;
}>();

type View = {
	error: string | null;
	tfText: string;
	result: NyquistResult | null;
	bounds: PlaneBounds;
	series: { points: Complex[]; dashed?: boolean }[];
	arrows: { at: Complex; dir: Complex }[];
};

const EMPTY: Omit<View, 'error'> = { tfText: '', result: null, bounds: { x: [-1, 1], y: [-1, 1] }, series: [], arrows: [] };

// 見えてから計算する（タイムラインに並んでも、画面の外のものは解かない）
const rootEl = useTemplateRef('rootEl');
const seen = useSeenOnce(rootEl);

const view = computed<View>(() => {
	const split = splitControlSource(props.source, ['wmin', 'wmax']);
	if (split == null) return { ...EMPTY, error: i18n.ts._mech._control.invalid };
	try {
		const tf = parseTransferFunction(split.expr);
		// ボード線図より 1 桁ずつ広く見る（低い周波数と高い周波数の端まで線を伸ばすため）
		let [lo, hi] = autoFrequencyRange(tf);
		lo -= 1;
		hi += 1;
		if ('wmin' in split.options && split.options.wmin > 0) lo = Math.log10(split.options.wmin);
		if ('wmax' in split.options && split.options.wmax > 0) hi = Math.log10(split.options.wmax);
		if (!(hi > lo) || hi - lo > 12) return { ...EMPTY, error: i18n.ts._mech._control.invalid };

		const result = nyquist(tf, [lo, hi]);
		const bounds = nyquistBounds(result.points);
		const mirror = result.points.map(([r, i]) => [r, -i] as Complex);
		return {
			error: null,
			tfText: formatTf(tf),
			result,
			bounds,
			series: [{ points: result.points }, { points: mirror, dashed: true }],
			arrows: arrowsOf(result.points, bounds),
		};
	} catch (err) {
		return { ...EMPTY, error: controlErrorMessage(err) };
	}
});

/** 見えている点の真ん中に、ω が増える向きの矢印を置く（ω が負の側は鏡に映した位置に） */
function arrowsOf(points: Complex[], bounds: PlaneBounds): { at: Complex; dir: Complex }[] {
	const inside = (p: Complex) => p[0] >= bounds.x[0] && p[0] <= bounds.x[1] && p[1] >= bounds.y[0] && p[1] <= bounds.y[1];
	const visible = points.map((p, i) => ({ p, i })).filter(({ p, i }) => i > 0 && i < points.length - 1 && inside(p));
	if (visible.length === 0) return [];
	const { p, i } = visible[Math.floor(visible.length / 2)];
	const dir: Complex = [points[i + 1][0] - points[i - 1][0], points[i + 1][1] - points[i - 1][1]];
	if (Math.hypot(dir[0], dir[1]) === 0) return [];
	return [
		{ at: p, dir },
		{ at: [p[0], -p[1]], dir: [-dir[0], dir[1]] },
	];
}
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-direction: column;
	gap: 2px;
	vertical-align: middle;
	width: 22em;
	max-width: calc(100% - 26px);
	margin: 4px 2px;
	padding: 6px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
}

.title {
	font-size: 85%;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.legend {
	font-size: 75%;
	opacity: 0.7;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.85;
}

.ok {
	color: var(--MI_THEME-success);
}

.ng {
	color: var(--MI_THEME-error);
}

.warn {
	color: var(--MI_THEME-warn);
}

.pending {
	display: block;
	min-height: 380px;
}

.error {
	font-size: 90%;
	opacity: 0.8;
}

.source {
	margin-left: 0.5em;
	font-size: 90%;
}
</style>
