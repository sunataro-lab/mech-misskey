<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[specspeed pump Q=2 H=30 n=1450] / $[specspeed turbine P=1000 H=100 n=300]: ポンプと水車の比速度と、形式の目安の範囲（Mech-Misskey で追加。2026.12.0-mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="specspeed" :pendingHeight="parsed.kind === 'ok' ? 230 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.input != null && view.result != null">
		<span :class="$style.main">
			<b>n<sub>s</sub> = {{ fmt(view.result.ns) }}</b>
			<span :class="$style.unit">{{ i18n.tsx._mech._specspeed.unit({ unit: view.input.kind === 'pump' ? 'm³/min, m, min⁻¹' : 'kW, m, min⁻¹' }) }}</span>
		</span>
		<svg :class="$style.svg" :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="`${i18n.ts._mech._specspeed.fig}: ${formText}`">
			<g v-for="t in ticks" :key="t">
				<line :class="$style.grid" :x1="px(t)" :x2="px(t)" :y1="TOP" :y2="H - BOTTOM"/>
				<text :class="$style.tick" :x="px(t)" :y="H - 3" text-anchor="middle">{{ t }}</text>
			</g>
			<g v-for="(b, i) in bands" :key="b.form">
				<rect :class="[$style.band, view.result.forms.includes(b.form) ? $style.hit : null]" :x="px(b.min)" :y="TOP + i * ROW + 2" :width="px(b.max) - px(b.min)" :height="ROW - 4" rx="2"/>
				<text :class="$style.label" :x="(px(b.min) + px(b.max)) / 2" :y="TOP + i * ROW + ROW / 2 + 2.5" text-anchor="middle">{{ formName(b.form) }}</text>
			</g>
			<line v-if="inAxis" :class="$style.mark" :x1="px(view.result.ns)" :x2="px(view.result.ns)" :y1="TOP - 4" :y2="H - BOTTOM"/>
		</svg>
		<span :class="$style.info">
			<span><b>{{ formText }}</b></span>
			<template v-if="view.input.kind === 'pump'">
				<span v-if="view.input.double || view.input.stages > 1">{{ i18n.tsx._mech._specspeed.used({ q: fmt(view.result.used.q), h: fmt(view.result.used.h) }) }}</span>
				<span v-if="view.result.nq != null">{{ i18n.tsx._mech._specspeed.other({ v: fmt(view.result.nq), unit: 'm³/s, m, min⁻¹' }) }}</span>
				<span>{{ i18n.tsx._mech._specspeed.other({ v: fmt(view.result.us), unit: 'US gal/min, ft, min⁻¹' }) }}</span>
				<span>{{ i18n.tsx._mech._specspeed.typeNumber({ v: fmt(view.result.omega) }) }}</span>
			</template>
			<template v-else>
				<span>{{ i18n.tsx._mech._specspeed.other({ v: fmt(view.result.us), unit: 'hp, ft, min⁻¹' }) }}</span>
				<span>{{ i18n.tsx._mech._specspeed.powerNumber({ v: fmt(view.result.omega), rho: WATER_RHO }) }}</span>
			</template>
		</span>
		<span :class="$style.note">{{ i18n.ts._mech._specspeed.noteBands }}</span>
		<span v-if="view.input.kind === 'turbine'" :class="$style.note">{{ i18n.ts._mech._specspeed.noteNozzle }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._specspeed.noteBest }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import type { SpecspeedErrorCode, SpecspeedForm, SpecspeedInput, SpecspeedRange, SpecspeedResult } from '@/utility/specspeed.js';
import { fmt } from '@/utility/mech-expr.js';
import { parseSpecspeed, solveSpecspeed, SPECSPEED_AXIS, SPECSPEED_BANDS, SPECSPEED_MAX_LENGTH, SPECSPEED_RANGES, WATER_RHO } from '@/utility/specspeed.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（pump Q= H= n= か turbine P= H= n=） */
	source: string;
}>();

const seen = ref(false);

// 図の大きさ（viewBox の単位）
const W = 300;
const H = 72;
const SIDE = 6;
const TOP = 7;
const BOTTOM = 11;
const ROW = 18;

const parsed = computed(() => parseSpecspeed(props.source));

function errorText(code: SpecspeedErrorCode, key = ''): string {
	const t = i18n.tsx._mech._specspeed;
	switch (code) {
		case 'tooLong': return t.tooLong({ max: SPECSPEED_MAX_LENGTH });
		case 'kind': return i18n.ts._mech._specspeed.kind;
		case 'word': return t.word({ word: key });
		case 'option': return t.option({ key });
		case 'notFor': return t.notFor({ key });
		case 'need': return t.need({ key });
		case 'flow': return i18n.ts._mech._specspeed.flow;
		case 'range': {
			if (!Object.hasOwn(SPECSPEED_RANGES, key)) return i18n.ts._mech._specspeed.invalid;
			const s: SpecspeedRange = SPECSPEED_RANGES[key as keyof typeof SPECSPEED_RANGES];
			const args = { key, min: String(s.min), max: s.unit === '' ? String(s.max) : `${s.max} ${s.unit}` };
			return s.int === true ? t.rangeInt(args) : t.range(args);
		}
		default: return i18n.ts._mech._specspeed.invalid;
	}
}

function formName(form: SpecspeedForm): string {
	switch (form) {
		case 'centrifugal': return i18n.ts._mech._specspeed.centrifugal;
		case 'mixed': return i18n.ts._mech._specspeed.mixed;
		case 'axial': return i18n.ts._mech._specspeed.axial;
		case 'pelton': return i18n.ts._mech._specspeed.pelton;
		case 'francis': return i18n.ts._mech._specspeed.francis;
		default: return i18n.ts._mech._specspeed.kaplan;
	}
}

function titleOf(i: SpecspeedInput): string {
	if (i.kind === 'turbine') return i18n.tsx._mech._specspeed.titleTurbine({ p: fmt(i.P), h: fmt(i.H), n: fmt(i.n, 6) });
	const parts = [i18n.tsx._mech._specspeed.titlePump({ q: fmt(i.Q), qs: fmt(i.Q / 60), h: fmt(i.H), n: fmt(i.n, 6) })];
	if (i.double) parts.push(i18n.ts._mech._specspeed.double);
	if (i.stages > 1) parts.push(i18n.tsx._mech._specspeed.stages({ n: i.stages }));
	return parts.join(i18n.ts._mech._punct.sep);
}

const view = computed<{ error: string | null; title: string; input: SpecspeedInput | null; result: SpecspeedResult | null }>(() => {
	const p = parsed.value;
	if (p.kind === 'error') return { title: '', input: null, result: null, error: errorText(p.code, p.key) };
	if (!seen.value) return { title: '', input: null, result: null, error: null };
	return { error: null, title: titleOf(p.input), input: p.input, result: solveSpecspeed(p.input) };
});

const kind = computed(() => view.value.input?.kind ?? 'pump');
const bands = computed(() => SPECSPEED_BANDS[kind.value]);
const ticks = computed(() => [10, 30, 100, 300, 1000, 3000].filter(t => t > SPECSPEED_AXIS[kind.value][0] && t < SPECSPEED_AXIS[kind.value][1]));

/** 横軸は比速度の対数 */
function px(v: number): number {
	const [lo, hi] = SPECSPEED_AXIS[kind.value];
	return SIDE + Math.log(v / lo) / Math.log(hi / lo) * (W - 2 * SIDE);
}

const inAxis = computed(() => {
	const ns = view.value.result?.ns ?? 0;
	return ns >= SPECSPEED_AXIS[kind.value][0] && ns <= SPECSPEED_AXIS[kind.value][1];
});

const formText = computed(() => {
	const r = view.value.result;
	if (r == null) return '';
	if (r.forms.length > 0) return i18n.tsx._mech._specspeed.form({ form: r.forms.map(formName).join(i18n.ts._mech._punct.sep) });
	switch (r.outside) {
		case 'below': return i18n.ts._mech._specspeed.below;
		case 'above': return i18n.ts._mech._specspeed.above;
		default: return i18n.ts._mech._specspeed.between;
	}
});
</script>

<style module lang="scss">
.main {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	gap: 0 8px;
	font-size: 115%;
}

.unit {
	font-size: 85%;
}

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

.tick {
	fill: var(--MI_THEME-fg);
	opacity: 0.7;
	font-size: 7px;
}

.band {
	fill: var(--MI_THEME-fg);
	opacity: 0.12;
}

.hit {
	fill: var(--MI_THEME-accent);
	opacity: 0.35;
}

.label {
	fill: var(--MI_THEME-fg);
	font-size: 7px;
}

.mark {
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.4;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.9;
	overflow-wrap: anywhere;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
