<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 着陸のゲーム（/mech-lander）のロゴ（Mech-Misskey で追加）。画像のファイルを足さないよう SVG で描く -->
<template>
<svg :class="$style.logo" viewBox="0 0 600 220" role="img" :aria-label="label ?? 'Mech Lander'">
	<defs>
		<linearGradient :id="`${id}-sky`" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#0b0f2e"/>
			<stop offset="1" stop-color="#2a2160"/>
		</linearGradient>
		<linearGradient :id="`${id}-ground`" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#b9bdc8"/>
			<stop offset="1" stop-color="#7d8293"/>
		</linearGradient>
		<clipPath :id="`${id}-clip`">
			<rect x="0" y="0" width="600" height="220" rx="28"/>
		</clipPath>
	</defs>
	<g :clip-path="`url(#${id}-clip)`">
		<rect x="0" y="0" width="600" height="220" :fill="`url(#${id}-sky)`"/>
		<!-- 星 -->
		<g fill="#fff">
			<circle v-for="(s, i) in STARS" :key="i" :cx="s[0]" :cy="s[1]" :r="s[2]" :opacity="s[3]"/>
		</g>
		<!-- 遠くの赤い星（火星） -->
		<circle cx="562" cy="34" r="15" fill="#c46a3c" stroke="#141a46" stroke-width="3"/>
		<path d="M552 31 q7 -5 15 0" fill="none" stroke="#e8a27a" stroke-width="3" stroke-linecap="round" opacity="0.7"/>
		<!-- 地形と着地点 -->
		<path d="M0 182 L40 168 L78 176 L112 156 L150 166 L190 160 L190 172 L260 172 L260 160 L300 150 L344 168 L386 158 L430 176 L480 162 L530 172 L600 158 L600 220 L0 220 Z" :fill="`url(#${id}-ground)`" stroke="#141a46" stroke-width="4" stroke-linejoin="round"/>
		<ellipse cx="96" cy="190" rx="14" ry="4" fill="#6f7486" opacity="0.8"/>
		<ellipse cx="420" cy="196" rx="18" ry="5" fill="#6f7486" opacity="0.8"/>
		<line x1="190" y1="172" x2="260" y2="172" stroke="#ffd93d" stroke-width="6"/>
		<path d="M190 172 v-12 M260 172 v-12" stroke="#ffd93d" stroke-width="3"/>
		<!-- 船（少し傾けて、炎を出して降りてくる） -->
		<g transform="translate(225 118) rotate(-8) scale(4.2)">
			<path d="M-1.1 -1.2 Q-0.6 3 0 6 Q0.6 3 1.1 -1.2 Z" fill="#ffb627"/>
			<path d="M-0.5 -1.2 L0 3 L0.5 -1.2 Z" fill="#fff1b8"/>
			<path d="M-2.2 -2.4 L-4 0 M2.2 -2.4 L4 0 M-4.6 0 H-3.3 M3.3 0 H4.6" fill="none" stroke="#141a46" stroke-width="1.1" stroke-linecap="round"/>
			<path d="M-0.8 -2.3 H0.8 L1.2 -1.2 H-1.2 Z" fill="#7a7f95" stroke="#141a46" stroke-width="0.6" stroke-linejoin="round"/>
			<path d="M-2.6 -2.2 H2.6 L3 -3.7 L2.1 -5.3 H-2.1 L-3 -3.7 Z" fill="#f3f3f8" stroke="#141a46" stroke-width="0.7" stroke-linejoin="round"/>
			<circle cx="0" cy="-3.8" r="0.85" fill="#3fd0ff" stroke="#141a46" stroke-width="0.5"/>
			<path d="M1.2 -5.3 L1.7 -6.3" stroke="#141a46" stroke-width="0.5"/>
			<circle cx="1.7" cy="-6.3" r="0.35" fill="#ffb627"/>
		</g>
		<!-- 題名 -->
		<g :class="$style.title" transform="rotate(-3 420 110)">
			<text x="426" y="118" text-anchor="middle" textLength="300" lengthAdjust="spacingAndGlyphs" fill="#0b0f2e" stroke="#0b0f2e" stroke-width="14" stroke-linejoin="round">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy">{{ l.ch }}</tspan>
			</text>
			<text x="420" y="110" text-anchor="middle" textLength="300" lengthAdjust="spacingAndGlyphs" stroke="#0b0f2e" stroke-width="12" stroke-linejoin="round" paint-order="stroke">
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

const id = `mk-mech-lander-logo-${genId()}`;

/** 背景の星（x, y, 半径, 濃さ）。決まった並び */
const STARS: [number, number, number, number][] = [
	[28, 22, 1.6, 0.9], [84, 50, 1.2, 0.7], [150, 28, 1.8, 0.9], [214, 60, 1.1, 0.6], [286, 22, 1.5, 0.8],
	[352, 44, 1.2, 0.7], [470, 20, 1.6, 0.9], [500, 86, 1.1, 0.6], [44, 120, 1.3, 0.7], [140, 104, 1, 0.5],
	[580, 120, 1.4, 0.7], [320, 128, 1.1, 0.6], [404, 30, 1.1, 0.6],
];

const COLORS = ['#ffd93d', '#ffb627', '#ff6b6b', '#b48cff', '#3fd0ff', '#6fd35c'];
const BOUNCE = 4;

/** 字ごとに上下へ少しずらして色を変える */
const letters = [...'MECH LANDER'].map((ch, i) => {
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
	font-size: 52px;
	font-weight: 900;
	letter-spacing: 1px;
}
</style>
