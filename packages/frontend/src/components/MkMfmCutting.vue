<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[cutting D=10 z=4 vc=120 fz=0.05 ap=5 ae=2 L=200]: フライス加工の切削条件。回転数・切削速度・送り速度・材料除去率・加工時間（Mech-Misskey で追加。mech.14） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="cutting" :pendingHeight="input != null ? (input.ae != null ? 300 : 150) : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<svg v-if="view.fig != null && input.ae != null" :class="$style.svg" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="i18n.tsx._mech._cutting.figLabel({ d: fmt(input.D), ae: fmt(input.ae) })">
			<line :class="$style.surface" :x1="8" :y1="CY - R" :x2="W - 8" :y2="CY - R"/>
			<line :class="$style.surface" :x1="8" :y1="CY - R + view.fig.depth" :x2="W - 8" :y2="CY - R + view.fig.depth"/>
			<path :class="$style.segment" :d="view.fig.segment"/>
			<circle :class="$style.tool" :cx="CX" :cy="CY" :r="R"/>
			<line :class="$style.dia" :x1="CX - R" :y1="CY" :x2="CX + R" :y2="CY"/>
			<text :class="$style.label" :x="CX" :y="CY + 11" text-anchor="middle">D</text>
			<line :class="$style.dim" :x1="DIM_X" :y1="CY - R" :x2="DIM_X" :y2="CY - R + view.fig.depth"/>
			<text :class="$style.label" :x="DIM_X + 5" :y="CY - R + view.fig.depth / 2" dominant-baseline="central">ae</text>
			<g :class="$style.feed">
				<line :x1="CX - 26" :y1="FEED_Y" :x2="CX + 20" :y2="FEED_Y"/>
				<polygon :points="`${CX + 28},${FEED_Y} ${CX + 20},${FEED_Y - 3.5} ${CX + 20},${FEED_Y + 3.5}`"/>
				<text :class="$style.label" :x="CX + 34" :y="FEED_Y" dominant-baseline="central">vf</text>
			</g>
		</svg>
		<span :class="$style.info">
			<span :class="view.r.given === 'vc' ? $style.solved : undefined">{{ i18n.tsx._mech._cutting.n({ n: fmt(view.r.n) }) }}</span>
			<span :class="view.r.given === 'n' ? $style.solved : undefined">{{ i18n.tsx._mech._cutting.vc({ vc: fmt(view.r.vc) }) }}</span>
			<span :class="$style.solved">{{ i18n.tsx._mech._cutting.vf({ vf: fmt(view.r.vf) }) }}</span>
			<span v-if="view.r.q != null" :class="$style.solved">{{ i18n.tsx._mech._cutting.q({ q: fmt(view.r.q) }) }}</span>
			<span v-if="view.r.time != null" :class="$style.solved">{{ i18n.tsx._mech._cutting.time({ min: fmt(view.r.time), s: fmt(view.r.time * 60) }) }}</span>
			<span>{{ i18n.tsx._mech._cutting.feed({ fz: fmt(input.fz), z: fmt(input.z) }) }}</span>
			<span v-if="input.ap != null">{{ i18n.tsx._mech._cutting.ap({ ap: fmt(input.ap) }) }}</span>
			<span v-if="input.ae != null && view.r.aeRatio != null">{{ view.r.aeRatio >= 1 ? i18n.tsx._mech._cutting.aeFull({ ae: fmt(input.ae) }) : i18n.tsx._mech._cutting.ae({ ae: fmt(input.ae), pct: fmt(view.r.aeRatio * 100, 3) }) }}</span>
			<span v-if="input.L != null">{{ i18n.tsx._mech._cutting.length({ l: fmt(input.L) }) }}</span>
		</span>
		<span v-if="view.r.warn != null" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ warnText(view.r.warn) }}</span>
		<span v-if="view.r.q == null && (input.ap != null || input.ae != null)" :class="$style.note">{{ i18n.ts._mech._cutting.noteQ }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._cutting.noteBold }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._cutting.noteFormula }}</span>
		<span v-if="input.ae != null" :class="$style.note">{{ i18n.ts._mech._cutting.legend }}</span>
		<span v-if="input.L != null" :class="$style.note">{{ i18n.ts._mech._cutting.noteTime }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._cutting.noteDiameter }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts">
/** 図の幅・高さ、工具の円の中心と半径、ae の寸法線の x、送りの矢印の y（SVG の単位） */
const W = 200;
const H = 140;
const CX = 90;
const CY = 66;
const R = 40;
const DIM_X = CX + R + 18;
const FEED_Y = CY + R + 18;
</script>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import {
	CUTTING_MAX_LENGTH,
	CUTTING_RANGES,
	CuttingError,
	cuttingFigure,
	parseCutting,
	solveCutting,
} from '@/utility/cutting.js';
import type { CuttingFigure, CuttingInput, CuttingResult, CuttingWarn } from '@/utility/cutting.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（D=・z=・vc= か n=・fz=・ap=・ae=・L=） */
	source: string;
}>();

const seen = ref(false);

// 読むのは 1 回だけ（解くのは見えてから）
let input: CuttingInput | null = null;
let parseError: string | null = null;
try {
	input = parseCutting(props.source);
} catch (err) {
	parseError = errorText(err);
}

function errorText(err: unknown): string {
	const t = i18n.ts._mech._cutting;
	const tsx = i18n.tsx._mech._cutting;
	if (!(err instanceof CuttingError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: CUTTING_MAX_LENGTH });
		case 'syntax': return t.invalid;
		case 'option': return tsx.option({ name: err.detail });
		case 'missing': return tsx.missing({ name: err.detail });
		case 'speed': return t.speed;
		case 'both': return t.both;
		case 'integer': return t.integer;
		case 'aeOverD': return t.aeOverD;
		case 'range': {
			if (!Object.hasOwn(CUTTING_RANGES, err.detail)) return t.invalid;
			const r = CUTTING_RANGES[err.detail as keyof typeof CUTTING_RANGES];
			return tsx.range({ name: err.detail, min: fmt(r.min), max: fmt(r.max) });
		}
		default: return t.invalid;
	}
}

function warnText(w: CuttingWarn): string {
	const r = CUTTING_RANGES[w.key];
	const tsx = i18n.tsx._mech._cutting;
	return w.key === 'n'
		? tsx.warnN({ v: fmt(w.value), min: fmt(r.min), max: fmt(r.max) })
		: tsx.warnVc({ v: fmt(w.value), min: fmt(r.min), max: fmt(r.max) });
}

const view = computed(() => {
	const none = { title: '', r: null as CuttingResult | null, fig: null as CuttingFigure | null };
	if (input == null) return { ...none, error: parseError ?? i18n.ts._mech._cutting.invalid };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const r = solveCutting(input);
	const fig = input.ae != null ? cuttingFigure(input.D, input.ae, CX, CY, R) : null;
	const title = i18n.tsx._mech._cutting.title({ d: fmt(input.D), z: fmt(input.z) });
	return { error: null, title, r, fig };
});
</script>

<style module lang="scss">
.svg {
	align-self: center;
	width: 100%;
	max-width: 200px;
	height: auto;
}

.surface {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-dasharray: 4 3;
	opacity: 0.5;
}

.segment {
	fill: var(--MI_THEME-accent);
	opacity: 0.35;
	stroke: none;
}

.tool {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.4;
}

.dia {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.6;
	opacity: 0.5;
}

.dim {
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.2;
}

.feed {
	stroke: var(--MI_THEME-link);
	fill: var(--MI_THEME-link);
	stroke-width: 1.4;
}

.label {
	fill: var(--MI_THEME-fg);
	font-size: 10px;
	stroke: none;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.solved {
	font-weight: bold;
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
