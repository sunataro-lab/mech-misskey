<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 翼型の点を上下に引っ張る図（/mech-glider の「自分の翼」。Mech-Misskey で追加） -->
<template>
<svg ref="svgEl" :class="$style.root" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="group" :aria-label="label">
	<line :x1="X0 - 20" :x2="X0 + CHORD + 20" :y1="Y0" :y2="Y0" :class="$style.axis"/>
	<path :d="outline" :class="[$style.foil, bad ? $style.bad : null]"/>
	<g
		v-for="h in handles" :key="h.key"
		:class="[$style.handle, disabled ? $style.off : null, dragging?.key === h.key ? $style.on : null]"
		role="slider" :tabindex="disabled ? -1 : 0"
		:aria-label="h.label" :aria-disabled="disabled" aria-orientation="vertical"
		:aria-valuemin="percent(h.range.min)" :aria-valuemax="percent(h.range.max)" :aria-valuenow="percent(h.value)" :aria-valuetext="i18n.tsx._mech._wing.heightValue({ v: percent(h.value).toFixed(1) })"
		@keydown="onKey($event, h)"
		@pointerdown="onDown($event, h)" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp" @lostpointercapture="onUp"
	>
		<line :x1="h.cx" :x2="h.cx" :y1="h.y" :y2="h.cy" :class="$style.stem"/>
		<circle :cx="h.cx" :cy="h.y" r="4" :class="$style.dot"/>
		<circle :cx="h.cx" :cy="h.cy" r="30" :class="$style.hit"/>
		<circle :cx="h.cx" :cy="h.cy" r="13" :class="$style.knob"/>
		<path :d="`M${h.cx} ${h.cy - 7} l4 5 h-8 z M${h.cx} ${h.cy + 7} l4 -5 h-8 z`" :class="$style.arrow"/>
	</g>
</svg>
</template>

<script lang="ts" setup>
import { computed, onDeactivated, onUnmounted, shallowRef, useTemplateRef } from 'vue';
import type { ParamRange } from '@/utility/wing-flight.js';
import type { FourPoints } from '@/utility/wing-shape.js';
import { snap } from '@/utility/wing-flight.js';
import { toSvgPath } from '@/utility/naca4.js';
import { HANDLE_X, LOWER_RANGE, UPPER_RANGE, sectionFromPoints, sectionNodes } from '@/utility/wing-shape.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	upper: FourPoints;
	lower: FourPoints;
	/** 飛ばせない形（線の色を変える） */
	bad?: boolean;
	disabled?: boolean;
	label: string;
}>();

type Side = 'upper' | 'lower';

const emit = defineEmits<{
	(ev: 'change', side: Side, points: FourPoints, key: string): void;
	/** 引っ張り終えた（元に戻す単位の区切り） */
	(ev: 'settle'): void;
}>();

const WIDTH = 580;
const HEIGHT = 340;
const CHORD = 500;
const X0 = 40;
const Y0 = HEIGHT / 2;
/** 指で隠れないように、つまむ丸を線から離しておく長さ */
const STEM = 32;

type Handle = { key: string; side: Side; index: number; value: number; range: ParamRange; label: string; cx: number; y: number; cy: number };

const svgEl = useTemplateRef('svgEl');

const outline = computed(() => toSvgPath(sectionNodes(sectionFromPoints(props.upper, props.lower)), CHORD, X0, Y0) + ' Z');

const handles = computed<Handle[]>(() => (['upper', 'lower'] as const).flatMap(side => HANDLE_X.map((x, index) => {
	const value = props[side][index];
	const y = Y0 - value * CHORD;
	const args = { n: index + 1, x: percent(x) };
	return {
		key: `${side}${index}`, side, index, value,
		range: side === 'upper' ? UPPER_RANGE : LOWER_RANGE,
		label: side === 'upper' ? i18n.tsx._mech._wing.upperPoint(args) : i18n.tsx._mech._wing.lowerPoint(args),
		cx: X0 + x * CHORD, y, cy: y + (side === 'upper' ? -STEM : STEM),
	};
})));

function percent(v: number): number {
	return Math.round(v * 1000) / 10;
}

function set(h: Pick<Handle, 'key' | 'side' | 'index' | 'range'>, value: number) {
	const next = snap(value, h.range);
	if (next === props[h.side][h.index]) return;
	emit('change', h.side, props[h.side].map((v, i) => i === h.index ? next : v) as unknown as FourPoints, h.key);
}

//#region 引っ張る

type Drag = { key: string; handle: Handle; pointerId: number; startY: number; perPixel: number };
const dragging = shallowRef<Drag | null>(null);
/** まだ反映していない、いまの高さ。1 コマに 1 回だけ反映する */
let pending: number | null = null;
let rafId: number | null = null;

function flush() {
	rafId = null;
	if (dragging.value != null && pending != null) set(dragging.value.handle, pending);
	pending = null;
}

function onDown(ev: PointerEvent, h: Handle) {
	if (props.disabled || ev.button !== 0 || dragging.value != null) return;
	const width = svgEl.value?.getBoundingClientRect().width ?? 0;
	const target = ev.currentTarget as SVGGElement;
	target.setPointerCapture(ev.pointerId);
	target.focus({ preventScroll: true });
	dragging.value = { key: h.key, handle: h, pointerId: ev.pointerId, startY: ev.clientY, perPixel: (width > 0 ? WIDTH / width : 1) / CHORD };
}

function onMove(ev: PointerEvent) {
	const d = dragging.value;
	if (d == null || d.pointerId !== ev.pointerId) return;
	pending = d.handle.value - (ev.clientY - d.startY) * d.perPixel;
	rafId ??= window.requestAnimationFrame(flush);
}

function onUp(ev: PointerEvent) {
	if (dragging.value == null || dragging.value.pointerId !== ev.pointerId) return;
	stop();
}

function stop() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	if (dragging.value == null) return;
	flush();
	dragging.value = null;
	emit('settle');
}

onDeactivated(stop);
onUnmounted(() => {
	if (rafId != null) window.cancelAnimationFrame(rafId);
});

//#endregion

function onKey(ev: KeyboardEvent, h: Handle) {
	if (props.disabled || ev.ctrlKey || ev.metaKey || ev.altKey) return;
	const unit = h.range.step * (ev.shiftKey ? 10 : 1);
	const move: Record<string, number> = {
		ArrowUp: unit, ArrowRight: unit, ArrowDown: -unit, ArrowLeft: -unit,
		PageUp: h.range.step * 10, PageDown: -h.range.step * 10,
	};
	if (!Object.hasOwn(move, ev.key)) return;
	ev.preventDefault();
	ev.stopPropagation();
	set(h, h.value + move[ev.key]);
}
</script>

<style module lang="scss">
.root {
	display: block;
	width: 100%;
	max-width: 620px;
	margin: 0 auto;
	user-select: none;
	-webkit-user-select: none;
}

.axis {
	stroke: var(--MI_THEME-divider);
	stroke-width: 1.5;
	stroke-dasharray: 6 5;
}

.foil {
	fill: var(--MI_THEME-accentedBg);
	stroke: var(--MI_THEME-accent);
	stroke-width: 3;
	stroke-linejoin: round;
}

.bad {
	fill: none;
	stroke: var(--MI_THEME-warn);
	stroke-dasharray: 8 6;
}

.handle {
	cursor: ns-resize;
	touch-action: none;
	outline: none;

	&:hover .knob,
	&.on .knob {
		stroke-width: 4;
	}

	&:focus-visible .knob {
		stroke: var(--MI_THEME-focus);
		stroke-width: 6;
	}
}

.off {
	cursor: default;
	opacity: 0.4;
}

.stem {
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.5;
	opacity: 0.6;
}

.dot {
	fill: var(--MI_THEME-accent);
}

.hit {
	fill: transparent;
	touch-action: none;
}

.knob {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-accent);
	stroke-width: 2.5;
}

.arrow {
	fill: var(--MI_THEME-accent);
	pointer-events: none;
}
</style>
