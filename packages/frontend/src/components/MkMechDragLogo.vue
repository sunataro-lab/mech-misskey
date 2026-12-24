<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ギア比で加速を競うゲーム（/mech-drag）のロゴ（Mech-Misskey で追加。2026.12.0-mech.8）。画像のファイルを足さないよう SVG で描く。車は架空の形 -->
<template>
<svg :class="$style.logo" viewBox="0 0 600 220" role="img" :aria-label="label ?? 'Mech Drag'">
	<defs>
		<linearGradient :id="`${id}-sky`" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#ff8a5c"/>
			<stop offset="1" stop-color="#ffd98a"/>
		</linearGradient>
		<clipPath :id="`${id}-clip`">
			<rect x="0" y="0" width="600" height="220" rx="28"/>
		</clipPath>
	</defs>
	<g :clip-path="`url(#${id}-clip)`">
		<rect x="0" y="0" width="600" height="220" :fill="`url(#${id}-sky)`"/>
		<!-- 遠くの山 -->
		<path d="M0 156 Q60 104 120 140 Q190 88 270 138 Q340 108 410 142 Q500 96 600 150 V220 H0 Z" fill="#d9694a" opacity="0.55"/>
		<!-- 道 -->
		<rect x="0" y="168" width="600" height="52" fill="#3a3f55"/>
		<path d="M0 168 H600" stroke="#141a46" stroke-width="4"/>
		<path d="M20 196 h44 M112 196 h44 M204 196 h44 M296 196 h44 M388 196 h44 M480 196 h44 M572 196 h44" stroke="#fff" stroke-width="5" opacity="0.8"/>
		<!-- かみ合う大小の歯車（減速比） -->
		<g stroke="#141a46" stroke-width="4" stroke-linejoin="round">
			<path :d="GEAR_L" transform="translate(82 74)" fill="#f3f3f8"/>
			<circle cx="82" cy="74" r="13" fill="#ffb627"/>
			<path :d="GEAR_S" transform="translate(148.5 74)" fill="#3fd0ff"/>
			<circle cx="148.5" cy="74" r="7" fill="#ffb627"/>
		</g>
		<!-- 車と風の線 -->
		<path d="M14 136 h58 M30 150 h38 M8 162 h50" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity="0.85"/>
		<g stroke="#141a46" stroke-width="4" stroke-linejoin="round">
			<path d="M84 168 L82 146 L102 143 Q120 122 146 122 H166 Q188 130 210 143 Q240 146 246 168 Z" fill="#ff5b6e"/>
			<path d="M118 143 Q128 130 146 130 V143 Z M154 143 V130 H164 Q178 134 190 143 Z" fill="#dff5ff"/>
			<circle cx="116" cy="168" r="16" fill="#141a46"/>
			<circle cx="212" cy="168" r="16" fill="#141a46"/>
			<circle cx="116" cy="168" r="6" fill="#f3f3f8"/>
			<circle cx="212" cy="168" r="6" fill="#f3f3f8"/>
		</g>
		<!-- 題名 -->
		<g :class="$style.title" transform="rotate(-3 410 96)">
			<text x="411" y="104" text-anchor="middle" textLength="310" lengthAdjust="spacingAndGlyphs" fill="#141a46" stroke="#141a46" stroke-width="14" stroke-linejoin="round">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy">{{ l.ch }}</tspan>
			</text>
			<text x="405" y="96" text-anchor="middle" textLength="310" lengthAdjust="spacingAndGlyphs" stroke="#141a46" stroke-width="12" stroke-linejoin="round" paint-order="stroke">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy" :fill="l.color">{{ l.ch }}</tspan>
			</text>
		</g>
	</g>
</svg>
</template>

<script lang="ts" setup>
import { genId } from '@/utility/id.js';

defineProps<{
	label?: string;
}>();

const id = `mk-mech-drag-logo-${genId()}`;

/** 台形の歯の歯車（歯数 z、歯底と歯先の半径、始めの角度 [rad]）。ロゴの絵だけに使う */
function gearPath(z: number, root: number, tip: number, phase: number): string {
	const at = (r: number, a: number) => `${(r * Math.cos(a)).toFixed(1)} ${(r * Math.sin(a)).toFixed(1)}`;
	const pitch = 2 * Math.PI / z;
	const points: string[] = [];
	for (let k = 0; k < z; k++) {
		const a = phase + k * pitch;
		points.push(at(root, a - pitch * 0.3), at(tip, a - pitch * 0.14), at(tip, a + pitch * 0.14), at(root, a + pitch * 0.3));
	}
	return `M${points.join(' L')} Z`;
}

// 右の小さい歯車は、左の歯車の歯と向き合う所が歯の谷になるように半歯ずらす
const GEAR_L = gearPath(16, 38, 47, 0);
const GEAR_S = gearPath(8, 17, 26, Math.PI + Math.PI / 8);

const COLORS = ['#ffd93d', '#ffb627', '#ff6b6b', '#b48cff', '#3fd0ff', '#6fd35c'];
const BOUNCE = 4;

/** 字ごとに上下へ少しずらして色を変える */
const letters = [...'MECH DRAG'].map((ch, i) => {
	const offset = i % 2 === 0 ? -BOUNCE : BOUNCE;
	const prev = i === 0 ? 0 : (i - 1) % 2 === 0 ? -BOUNCE : BOUNCE;
	return { ch, dy: offset - prev, color: COLORS[i % COLORS.length] };
});
</script>

<style module lang="scss">
.logo {
	display: block;
	width: 100%;
	max-width: 600px;
	height: auto;
	margin: auto;
}

.title {
	font-family: "Arial Rounded MT Bold", "Hiragino Maru Gothic ProN", "Hiragino Maru Gothic Pro", "M PLUS Rounded 1c", "Arial Black", "Segoe UI Black", sans-serif;
	font-size: 56px;
	font-weight: 900;
	letter-spacing: 1px;
}
</style>
