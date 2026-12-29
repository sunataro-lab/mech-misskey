<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 骨組みを斜めから見た 3D の図（正射影の SVG）。ドラッグか矢印のキーで回し、Home かダブルクリックで戻す。右上のボタンで見下ろす角を変える（タッチの縦の動きはスクロールに残すため）。Z が上（Mech-Misskey で追加。mech.12） -->
<template>
<span :class="$style.root">
<!-- 図の矢印や線に重ならないよう、ボタンは図の上の行に置く -->
<span :class="$style.tilt">
	<button class="_button" :class="$style.tiltButton" type="button" :aria-label="i18n.ts._mech._view3d.tiltUp" :title="i18n.ts._mech._view3d.tiltUp" :aria-disabled="pitch >= PITCH_MAX" @keydown.enter.stop @click="tilt(1)"><i class="ti ti-chevron-up"></i></button>
	<button class="_button" :class="$style.tiltButton" type="button" :aria-label="i18n.ts._mech._view3d.tiltDown" :title="i18n.ts._mech._view3d.tiltDown" :aria-disabled="pitch <= -PITCH_MAX" @keydown.enter.stop @click="tilt(-1)"><i class="ti ti-chevron-down"></i></button>
</span>
<svg
	ref="viewEl"
	:class="$style.view"
	:viewBox="`0 0 ${W} ${H}`"
	role="application"
	tabindex="0"
	:aria-label="i18n.tsx._mech._view3d.label({ label: ariaLabel })"
	:aria-roledescription="i18n.ts._mech._view3d.roleDescription"
	aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home"
	@pointerdown="onDown"
	@pointermove="onMove"
	@pointerup="onUp"
	@pointercancel="onUp"
	@keydown.enter.stop
	@keydown="onKey"
	@dblclick="reset"
>
	<g v-for="(l, i) in drawn.lines" :key="`l${i}`">
		<polyline :class="$style[l.cls]" :style="l.width != null ? { strokeWidth: l.width } : undefined" :points="l.points"/>
	</g>
	<g v-for="(a, i) in drawn.arrows" :key="`a${i}`" :class="$style.arrow">
		<line :x1="a.x0" :y1="a.y0" :x2="a.x1" :y2="a.y1"/>
		<polyline :points="a.head"/>
	</g>
	<template v-for="(p, i) in drawn.points" :key="`p${i}`">
		<rect v-if="p.kind === 'fix'" :class="$style.fix" :x="p.x - 4" :y="p.y - 4" width="8" height="8"/>
		<circle v-else-if="p.kind === 'pin'" :class="$style.pin" :cx="p.x" :cy="p.y" r="4"/>
		<circle v-else :class="$style.node" :cx="p.x" :cy="p.y" r="1.8"/>
	</template>
	<g :class="$style.triad" aria-hidden="true">
		<template v-for="t in drawn.triad" :key="t.name">
			<line :x1="TRIAD_X" :y1="TRIAD_Y" :x2="t.x" :y2="t.y"/>
			<text :x="t.tx" :y="t.ty" text-anchor="middle" dominant-baseline="middle">{{ t.name }}</text>
		</template>
	</g>
</svg>
</span>
</template>

<script lang="ts" setup>
import { computed, onDeactivated, onUnmounted, ref, useTemplateRef } from 'vue';
import { boundingSphere, clampAngles, drawOrder, rotateView, VIEW3D_PITCH_MAX as PITCH_MAX } from '@/utility/mech-view3d.js';
import type { Vec3, View3dArrow, View3dLine, View3dPoint } from '@/utility/mech-view3d.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 縮尺と真ん中を決める点（変形の大きさで縮尺が変わらないよう、元の形を渡す） */
	frame: Vec3[];
	lines: View3dLine[];
	points?: View3dPoint[];
	arrows?: View3dArrow[];
	/** 何の図か。回し方の説明はこの部品が付ける */
	ariaLabel: string;
}>();

const W = 300;
const H = 220;
const YAW0 = -35;
const PITCH0 = 25;
/** 1 px のドラッグで回す角度 [°] */
const DRAG_DEG = 0.6;
/** キー 1 回で回す角度 [°] */
const KEY_DEG = 10;
const ARROW_LEN = 26;
const TRIAD_X = 22;
const TRIAD_Y = H - 22;
const TRIAD_LEN = 14;

const yaw = ref(YAW0);
const pitch = ref(PITCH0);

/** 回転の中心と縮尺（元の形の外接球から決める） */
const fit = computed(() => {
	const { c, r } = boundingSphere(props.frame);
	return { c, s: (Math.min(W, H) / 2 - 16) / r };
});

function rotate(v: Vec3): Vec3 {
	return rotateView(v, yaw.value, pitch.value);
}

function project(p: Vec3): Vec3 {
	const { c, s } = fit.value;
	const [x, up, depth] = rotate([p[0] - c[0], p[1] - c[1], p[2] - c[2]]);
	return [W / 2 + s * x, H / 2 - s * up, s * depth];
}

const drawn = computed(() => {
	// 奥の線から先に描く
	const projected = props.lines.map(l => l.pts.map(project));
	const lines = drawOrder(projected).map((i) => {
		const { cls, width } = props.lines[i];
		return { cls, width, points: projected[i].map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ') };
	});
	const points = (props.points ?? []).map((pt) => {
		const [x, y] = project(pt.p);
		return { kind: pt.kind, x, y };
	});
	const arrows = (props.arrows ?? []).map((a) => {
		const [x1, y1] = project(a.p);
		const [dx, dup] = rotate(a.d);
		let n = Math.hypot(dx, dup);
		// 画面に垂直な荷重は、短い点の印にする
		const ux = n > 1e-6 ? dx / n : 0;
		const uy = n > 1e-6 ? -dup / n : 0;
		n = n > 1e-6 ? ARROW_LEN * Math.max(0.35, n) : 0;
		const x0 = x1 - ux * n;
		const y0 = y1 - uy * n;
		const hx = x1 - ux * 6;
		const hy = y1 - uy * 6;
		const head = n > 0 ? `${(hx - uy * 3.5).toFixed(1)},${(hy + ux * 3.5).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)} ${(hx + uy * 3.5).toFixed(1)},${(hy - ux * 3.5).toFixed(1)}` : '';
		return { x0, y0, x1, y1, head };
	});
	const triad = (['X', 'Y', 'Z'] as const).map((name, k) => {
		const v: Vec3 = [0, 0, 0];
		v[k] = 1;
		const [x, up] = rotate(v);
		return {
			name,
			x: TRIAD_X + TRIAD_LEN * x,
			y: TRIAD_Y - TRIAD_LEN * up,
			tx: TRIAD_X + (TRIAD_LEN + 7) * x,
			ty: TRIAD_Y - (TRIAD_LEN + 7) * up,
		};
	});
	return { lines, points, arrows, triad };
});

function setAngles(y: number, p: number) {
	[yaw.value, pitch.value] = clampAngles(y, p);
}

/** 見下ろす角をキー 1 回ぶん変える（上へ: 上から見る向き。矢印の上のキーと同じ） */
function tilt(dir: 1 | -1) {
	setAngles(yaw.value, pitch.value + dir * KEY_DEG);
}

function reset() {
	pending = [0, 0];
	setAngles(YAW0, PITCH0);
}

// ドラッグはフレームごとにまとめて回す（ポインタの動きのたびに描き直さない）
const viewEl = useTemplateRef('viewEl');
let dragging: number | null = null;
let lastX = 0;
let lastY = 0;
let pending: [number, number] = [0, 0];
let raf: number | null = null;

function flush() {
	raf = null;
	const [dx, dy] = pending;
	pending = [0, 0];
	if (dx === 0 && dy === 0) return;
	setAngles(yaw.value - dx * DRAG_DEG, pitch.value + dy * DRAG_DEG);
}

function stopFrame() {
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
	pending = [0, 0];
	dragging = null;
}

function onDown(ev: PointerEvent) {
	if (ev.button !== 0) return;
	dragging = ev.pointerId;
	lastX = ev.clientX;
	lastY = ev.clientY;
	viewEl.value?.setPointerCapture?.(ev.pointerId);
}

function onMove(ev: PointerEvent) {
	if (dragging !== ev.pointerId) return;
	const el = viewEl.value;
	const rect = el?.getBoundingClientRect();
	// 表示の大きさが変わっても、viewBox の 1 単位あたりの回りかたをそろえる
	const k = rect != null && rect.width > 0 ? W / rect.width : 1;
	pending[0] += (ev.clientX - lastX) * k;
	pending[1] += (ev.clientY - lastY) * k;
	lastX = ev.clientX;
	lastY = ev.clientY;
	if (raf == null) raf = window.requestAnimationFrame(flush);
}

function onUp(ev: PointerEvent) {
	if (dragging !== ev.pointerId) return;
	dragging = null;
	viewEl.value?.releasePointerCapture?.(ev.pointerId);
}

function onKey(ev: KeyboardEvent) {
	if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
	const step: Record<string, [number, number]> = {
		ArrowLeft: [KEY_DEG, 0],
		ArrowRight: [-KEY_DEG, 0],
		ArrowUp: [0, KEY_DEG],
		ArrowDown: [0, -KEY_DEG],
	};
	if (ev.key === 'Home') {
		ev.preventDefault();
		ev.stopPropagation();
		reset();
		return;
	}
	const s = step[ev.key];
	if (s == null) return;
	ev.preventDefault();
	ev.stopPropagation();
	setAngles(yaw.value + s[0], pitch.value + s[1]);
}

onUnmounted(stopFrame);
onDeactivated(stopFrame);
</script>

<style module lang="scss">
.root {
	display: block;
}

.tilt {
	display: flex;
	justify-content: flex-end;
	gap: 4px;
	margin-bottom: 2px;
}

.tiltButton {
	width: 28px;
	height: 28px;
	touch-action: manipulation;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);

	&:not([aria-disabled="true"]):hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&[aria-disabled="true"] {
		opacity: 0.35;
		cursor: default;
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 1px;
	}
}

.view {
	display: block;
	width: 100%;
	height: auto;
	cursor: grab;
	// 縦のスワイプはページのスクロールに残し、横のドラッグで回す（見下ろす角は右上のボタンで変える）
	touch-action: pan-y;
	user-select: none;

	&:active {
		cursor: grabbing;
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}

	polyline {
		fill: none;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
}

.muted {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	stroke-dasharray: 3 3;
	opacity: 0.35;
}

.c0 {
	stroke: var(--MI_THEME-fg);
	stroke-width: 2.5;
	opacity: 0.55;
}

.c1 {
	stroke: var(--MI_THEME-accent);
	stroke-width: 2.5;
}

.c2 {
	stroke: var(--MI_THEME-warn);
	stroke-width: 3;
}

.c3 {
	stroke: var(--MI_THEME-error);
	stroke-width: 3.5;
}

.tension {
	stroke: var(--MI_THEME-accent);
	stroke-width: 2.5;
}

.compression {
	stroke: var(--MI_THEME-error);
	stroke-width: 2.5;
}

.fix {
	fill: var(--MI_THEME-fg);
	opacity: 0.8;
}

.pin {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
}

.node {
	fill: var(--MI_THEME-fg);
	opacity: 0.6;
}

.arrow {
	stroke: var(--MI_THEME-success);
	stroke-width: 1.5;
	fill: none;
}

.triad {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	opacity: 0.6;

	text {
		stroke: none;
		fill: var(--MI_THEME-fg);
		font-size: 9px;
		font-family: monospace;
	}
}
</style>
