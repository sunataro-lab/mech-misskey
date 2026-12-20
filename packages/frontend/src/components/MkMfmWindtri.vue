<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[windtri tas=120 tc=90 wd=30 ws=20]: 風の三角形。真コースに沿って飛ぶための機首方位・偏流修正角・対地速度（Mech-Misskey で追加。mech.13） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="windtri" :pendingHeight="input != null ? 380 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null && view.fig != null">
		<svg :class="$style.svg" :viewBox="`0 0 ${SIZE} ${SIZE}`" role="img" :aria-label="view.r.kind === 'ok' ? i18n.ts._mech._windtri.figLabel : i18n.ts._mech._windtri.figLabelNone">
			<circle :class="$style.ring" :cx="C" :cy="C" :r="RING"/>
			<path :class="$style.ring" :d="TICKS"/>
			<text v-for="l in CARDINALS" :key="l.text" :class="$style.cardinal" :x="l.x" :y="l.y" text-anchor="middle" dominant-baseline="central">{{ l.text }}</text>
			<line :class="$style.course" :x1="C" :y1="C" :x2="view.fig.course[0]" :y2="view.fig.course[1]"/>
			<circle v-if="view.fig.tasCircle != null" :class="$style.tasCircle" :cx="view.fig.tasCircle.cx" :cy="view.fig.tasCircle.cy" :r="view.fig.tasCircle.r"/>
			<g v-for="a in view.fig.arrows" :key="a.label" :class="$style[a.cls]">
				<line :x1="a.x1" :y1="a.y1" :x2="a.x2" :y2="a.y2"/>
				<polygon :points="a.head"/>
				<text :class="$style.label" :x="a.lx" :y="a.ly" text-anchor="middle" dominant-baseline="central">{{ a.label }}</text>
			</g>
			<circle :class="$style.origin" :cx="C" :cy="C" r="2.5"/>
		</svg>
		<span :class="$style.info">
			<template v-if="view.r.kind === 'ok'">
				<span><b>{{ i18n.tsx._mech._windtri.hdg({ hdg: headingText(view.r.hdg) }) }}</b></span>
				<span><b>{{ i18n.tsx._mech._windtri.gs({ gs: fixed(view.r.gs) }) }}</b></span>
				<span>{{ wcaText(view.r.wca) }}</span>
			</template>
			<span>{{ headText(view.r.head) }}</span>
			<span>{{ crossText(view.r.cross) }}</span>
		</span>
		<span v-if="view.r.kind !== 'ok'" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ noneText(view.r) }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._windtri.legend }}</span>
		<span v-if="view.r.kind !== 'ok'" :class="$style.note">{{ i18n.ts._mech._windtri.legendNone }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._windtri.noteSign }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._windtri.noteModel }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts">
/** 図の大きさ・中心・方位の輪の半径・ベクトルを収める半径（SVG の単位） */
const SIZE = 240;
const C = SIZE / 2;
const RING = 100;
const DRAW = 84;
/** 矢じりの長さと半分の幅 */
const HEAD_LEN = 8;
const HEAD_HALF = 3.5;

/** 方位の目盛り（10° ごと、30° ごとは長く） */
const TICKS = (() => {
	let d = '';
	for (let deg = 0; deg < 360; deg += 10) {
		const len = deg % 30 === 0 ? 7 : 3.5;
		const s = Math.sin(deg * Math.PI / 180);
		const c = Math.cos(deg * Math.PI / 180);
		const x1 = C + RING * s; const y1 = C - RING * c;
		const x2 = C + (RING - len) * s; const y2 = C - (RING - len) * c;
		d += `M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}`;
	}
	return d;
})();

/** 東西南北の字（輪の外） */
const CARDINALS = [
	{ text: 'N', x: C, y: C - RING - 10 },
	{ text: 'E', x: C + RING + 10, y: C },
	{ text: 'S', x: C, y: C + RING + 10 },
	{ text: 'W', x: C - RING - 10, y: C },
];

type Arrow = { cls: 'wind' | 'air' | 'ground'; label: string; x1: number; y1: number; x2: number; y2: number; head: string; lx: number; ly: number };

/**
 * 画面の 2 点の矢印（短すぎるものは null）。名前は線の脇に少し離して置き、away の点から遠ざかる側にする
 * （三角形の重心を渡すと外側に出る）。線が away を通るなど決まらないときは side の側（1 なら進む向きの左）
 */
function arrow(cls: Arrow['cls'], label: string, x1: number, y1: number, x2: number, y2: number, away: [number, number], side: 1 | -1): Arrow | null {
	const dx = x2 - x1;
	const dy = y2 - y1;
	const len = Math.hypot(dx, dy);
	if (!(len >= 1)) return null;
	const ux = dx / len; const uy = dy / len;
	// 矢じりが線より長くならないように
	const hl = Math.min(HEAD_LEN, len * 0.6);
	const bx = x2 - ux * hl; const by = y2 - uy * hl;
	const head = `${x2.toFixed(2)},${y2.toFixed(2)} ${(bx - uy * HEAD_HALF).toFixed(2)},${(by + ux * HEAD_HALF).toFixed(2)} ${(bx + uy * HEAD_HALF).toFixed(2)},${(by - ux * HEAD_HALF).toFixed(2)}`;
	const mx = (x1 + x2) / 2;
	const my = (y1 + y2) / 2;
	// (uy, −ux) は画面で進む向きの左
	const dot = uy * (mx - away[0]) - ux * (my - away[1]);
	const sgn = Math.abs(dot) > 0.5 ? Math.sign(dot) : side;
	const off = 9 * sgn;
	return { cls, label, x1, y1, x2, y2, head, lx: mx + uy * off, ly: my - ux * off };
}
</script>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import {
	WINDTRI_MAX_LENGTH,
	WINDTRI_RANGES,
	WindtriError,
	fixed,
	headingText,
	parseWindtri,
	solveWindtri,
	vec,
	windtriFigure,
} from '@/utility/windtri.js';
import type { WindtriInput, WindtriNone, WindtriResult } from '@/utility/windtri.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（tas=・tc=・wd=・ws=） */
	source: string;
}>();

const seen = ref(false);

// 読むのは 1 回だけ（解くのは見えてから）
let input: WindtriInput | null = null;
let parseError: string | null = null;
try {
	input = parseWindtri(props.source);
} catch (err) {
	parseError = errorText(err);
}

function errorText(err: unknown): string {
	const t = i18n.ts._mech._windtri;
	const tsx = i18n.tsx._mech._windtri;
	if (!(err instanceof WindtriError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: WINDTRI_MAX_LENGTH });
		case 'syntax': return t.invalid;
		case 'option': return tsx.option({ name: err.detail });
		case 'range': {
			if (!Object.hasOwn(WINDTRI_RANGES, err.detail)) return t.invalid;
			const r: { min: number; max: number; open?: boolean } = WINDTRI_RANGES[err.detail as keyof typeof WINDTRI_RANGES];
			return r.open === true
				? tsx.rangeOpen({ name: err.detail, min: fmt(r.min), max: fmt(r.max) })
				: tsx.range({ name: err.detail, min: fmt(r.min), max: fmt(r.max) });
		}
		default: return t.invalid;
	}
}

function wcaText(wca: number): string {
	const tsx = i18n.tsx._mech._windtri;
	const v = fixed(Math.abs(wca));
	if (Number(v) === 0) return i18n.ts._mech._windtri.wcaZero;
	return wca > 0 ? tsx.wcaRight({ wca: v }) : tsx.wcaLeft({ wca: v });
}

function headText(head: number): string {
	const tsx = i18n.tsx._mech._windtri;
	const v = fixed(Math.abs(head));
	return head < 0 && Number(v) !== 0 ? tsx.tail({ v }) : tsx.head({ v });
}

function crossText(cross: number): string {
	const tsx = i18n.tsx._mech._windtri;
	const v = fixed(Math.abs(cross));
	if (Number(v) === 0) return i18n.ts._mech._windtri.crossZero;
	return cross > 0 ? tsx.crossRight({ v }) : tsx.crossLeft({ v });
}

function noneText(r: WindtriNone): string {
	const tsx = i18n.tsx._mech._windtri;
	if (r.kind === 'cross') return tsx.noneCross({ x: fixed(Math.abs(r.cross)), tas: fixed(input?.tas ?? 0) });
	return tsx.noneGs({ gs: fixed(r.gs ?? 0) });
}

type Fig = {
	/** コースの線の先（輪の上） */
	course: [number, number];
	arrows: Arrow[];
	/** 解なしのときの、風の先を中心にした半径 TAS の円 */
	tasCircle: { cx: number; cy: number; r: number } | null;
};

function figureOf(inp: WindtriInput, r: WindtriResult): Fig {
	const f = windtriFigure(inp, r);
	const s = DRAW / f.extent;
	const px = (p: [number, number]): [number, number] => [C + s * p[0], C - s * p[1]];
	const c = vec(inp.tc, RING);
	const course: [number, number] = [C + c[0], C - c[1]];
	const w = px(f.wind);
	const arrows: Arrow[] = [];
	if (f.ground != null) {
		const g = px(f.ground);
		// 名前は三角形の外側に置く
		const mid: [number, number] = [(C + w[0] + g[0]) / 3, (C + w[1] + g[1]) / 3];
		for (const a of [
			arrow('wind', 'Vw', C, C, w[0], w[1], mid, 1),
			arrow('air', 'TAS', w[0], w[1], g[0], g[1], mid, 1),
			arrow('ground', 'GS', C, C, g[0], g[1], mid, -1),
		]) if (a != null) arrows.push(a);
		return { course, arrows, tasCircle: null };
	}
	// 解なし: 風と、風の先を中心にした半径 TAS の円。風の名前はコースの線から遠い側に
	const windArrow = arrow('wind', 'Vw', C, C, w[0], w[1], course, 1);
	if (windArrow != null) arrows.push(windArrow);
	return { course, arrows, tasCircle: { cx: w[0], cy: w[1], r: s * inp.tas } };
}

const view = computed(() => {
	const none = { title: '', r: null as WindtriResult | null, fig: null as Fig | null };
	if (input == null) return { ...none, error: parseError ?? i18n.ts._mech._windtri.invalid };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const r = solveWindtri(input);
	const title = i18n.tsx._mech._windtri.title({ tas: fmt(input.tas), tc: headingText(input.tc), wd: headingText(input.wd), ws: fmt(input.ws) });
	return { error: null, title, r, fig: figureOf(input, r) };
});
</script>

<style module lang="scss">
.svg {
	align-self: center;
	width: 100%;
	max-width: 240px;
	height: auto;
}

.ring {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	opacity: 0.4;
}

.cardinal {
	fill: var(--MI_THEME-fg);
	font-size: 10px;
	opacity: 0.7;
}

.course {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-dasharray: 4 3;
	opacity: 0.5;
}

.tasCircle {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	stroke-dasharray: 3 3;
	opacity: 0.7;
}

.origin {
	fill: var(--MI_THEME-fg);
}

.label {
	font-size: 10px;
	stroke: none;
}

.wind {
	stroke: var(--MI_THEME-link);
	fill: var(--MI_THEME-link);
	stroke-width: 1.6;
}

.air {
	stroke: var(--MI_THEME-fg);
	fill: var(--MI_THEME-fg);
	stroke-width: 1.6;
}

.ground {
	stroke: var(--MI_THEME-accent);
	fill: var(--MI_THEME-accent);
	stroke-width: 2.2;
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
