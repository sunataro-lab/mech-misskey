<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 指やマウスで描く板（/mech-sketch。Mech-Misskey で追加）。描いた点を板の座標で知らせるだけで、絵は slot に入れる -->
<!-- キーボードでは、矢印で印を動かし、Space か Enter で描き始めと描き終わり、Esc で取り消し -->
<template>
<div>
	<svg
		ref="svgEl"
		:class="[$style.board, disabled ? $style.disabled : null]"
		:viewBox="`0 0 ${BOARD_W} ${BOARD_H}`"
		role="application"
		:aria-label="label"
		:aria-roledescription="i18n.ts._mech._sketch.board"
		:aria-disabled="disabled || undefined"
		:tabindex="disabled ? undefined : 0"
		@pointerdown="onDown"
		@pointermove="onMove"
		@pointerup="onUp"
		@pointercancel="onCancel"
		@keydown="onKey"
		@blur="cursorShown = false"
	>
		<path :class="$style.grid" :d="GRID"/>
		<slot></slot>
		<g v-if="cursorShown && !disabled" :class="$style.cursor" aria-hidden="true">
			<circle :cx="cursor[0]" :cy="cursor[1]" r="4" :class="draft != null ? $style.penDown : null"/>
			<path :d="`M${cursor[0] - 8} ${cursor[1]}h16M${cursor[0]} ${cursor[1] - 8}v16`"/>
		</g>
	</svg>
	<!-- キーボードで描いている人に、描き始めと描き終わりを読み上げで知らせる -->
	<div :class="$style.srOnly" aria-live="polite">{{ announce }}</div>
</div>
</template>

<script lang="ts" setup>
import { onDeactivated, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { BOARD_H, BOARD_W, RAW_MAX_POINTS, clampToBoard } from '@/utility/sketch.js';
import type { Pt } from '@/utility/sketch.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	label: string;
	disabled?: boolean;
}>();

const emit = defineEmits<{
	/** 描いている途中の点（描き終わると null） */
	(ev: 'draft', points: Pt[] | null): void;
	/** 1 本を描き終わった */
	(ev: 'stroke', points: Pt[]): void;
}>();

/** 20 ごとの方眼 */
const GRID = [
	...Array.from({ length: BOARD_W / 20 - 1 }, (_, i) => `M${(i + 1) * 20} 0V${BOARD_H}`),
	...Array.from({ length: BOARD_H / 20 - 1 }, (_, i) => `M0 ${(i + 1) * 20}H${BOARD_W}`),
].join('');
/** 矢印のキー 1 回の動き。Shift を押すと細かく */
const KEY_STEP = 5;

const svgEl = useTemplateRef('svgEl');
const draft = shallowRef<Pt[] | null>(null);
const cursor = ref<Pt>([BOARD_W / 2, BOARD_H / 2]);
const cursorShown = ref(false);
const announce = ref('');
let pointer: number | null = null;

function toBoard(ev: PointerEvent): Pt | null {
	const rect = svgEl.value?.getBoundingClientRect();
	if (rect == null || rect.width === 0 || rect.height === 0) return null;
	// 箱の縦横比が板と違うと、板は箱の真ん中に収まり、まわりに余白ができる（SVG の preserveAspectRatio の既定）
	const k = Math.min(rect.width / BOARD_W, rect.height / BOARD_H);
	return clampToBoard([(ev.clientX - rect.left - (rect.width - BOARD_W * k) / 2) / k, (ev.clientY - rect.top - (rect.height - BOARD_H * k) / 2) / k]);
}

function update(points: Pt[] | null) {
	draft.value = points;
	emit('draft', points);
}

function extend(p: Pt) {
	if (draft.value == null || draft.value.length >= RAW_MAX_POINTS) return;
	update([...draft.value, p]);
}

function finish() {
	const points = draft.value;
	pointer = null;
	update(null);
	if (points != null && points.length > 0) emit('stroke', points);
}

function cancel() {
	pointer = null;
	if (draft.value != null) update(null);
}

function onCancel(ev: PointerEvent) {
	// 描いていない指が取り消されても、描いている線は残す
	if (ev.pointerId === pointer) cancel();
}

function onDown(ev: PointerEvent) {
	// 2 本目の指とマウスの右ボタンでは描かない
	if (props.disabled || pointer != null || ev.button !== 0) return;
	const p = toBoard(ev);
	if (p == null) return;
	pointer = ev.pointerId;
	cursorShown.value = false;
	try {
		svgEl.value?.setPointerCapture(ev.pointerId);
	} catch {
		// 捕まえられなくても、板の中では描ける
	}
	update([p]);
}

function onMove(ev: PointerEvent) {
	if (ev.pointerId !== pointer) return;
	const p = toBoard(ev);
	if (p != null) extend(p);
}

function onUp(ev: PointerEvent) {
	if (ev.pointerId !== pointer) return;
	const p = toBoard(ev);
	const last = draft.value?.at(-1);
	if (p != null && last != null && (p[0] !== last[0] || p[1] !== last[1])) extend(p);
	finish();
}

const MOVES: Record<string, Pt | undefined> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function onKey(ev: KeyboardEvent) {
	if (props.disabled || pointer != null || ev.ctrlKey || ev.metaKey || ev.altKey) return;
	const move = Object.hasOwn(MOVES, ev.key) ? MOVES[ev.key] : undefined;
	if (move != null) {
		const step = ev.shiftKey ? 1 : KEY_STEP;
		cursor.value = clampToBoard([cursor.value[0] + move[0] * step, cursor.value[1] + move[1] * step]);
		cursorShown.value = true;
		extend([...cursor.value]);
	} else if (ev.key === ' ' || ev.key === 'Enter') {
		cursorShown.value = true;
		// 押しっぱなしでは切り替えない
		if (!ev.repeat) {
			if (draft.value == null) {
				update([[...cursor.value]]);
				announce.value = i18n.ts._mech._sketch.penDown;
			} else {
				finish();
				announce.value = i18n.ts._mech._sketch.penUp;
			}
		}
	} else if (ev.key === 'Escape' && draft.value != null) {
		cancel();
		announce.value = i18n.ts._mech._sketch.penCancelled;
	} else {
		return;
	}
	ev.preventDefault();
	// ノートのホットキーと、ページを閉じる操作に届かないようにする
	ev.stopPropagation();
}

// 描いている途中で板が止まったら（計算を始めたときなど）、途中の線は捨てる
watch(() => props.disabled, v => {
	if (v) cancel();
});

onDeactivated(cancel);

defineExpose({
	focus: () => svgEl.value?.focus(),
});
</script>

<style lang="scss" module>
.board {
	display: block;
	width: 100%;
	max-width: calc(60vh * 4 / 3);
	margin: 0 auto;
	aspect-ratio: 4 / 3;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-bg);
	color: var(--MI_THEME-fg);
	cursor: crosshair;
	/* 板の上では、指の動きを画面の送りに使わない */
	touch-action: none;
	user-select: none;
	-webkit-user-select: none;

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.disabled {
	cursor: default;
	touch-action: auto;
}

.grid {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.4;
}

.cursor {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.2;
	pointer-events: none;
}

.penDown {
	fill: var(--MI_THEME-accent);
}

.srOnly {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}
</style>
