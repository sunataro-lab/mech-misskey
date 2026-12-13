<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 軌道に乗せるゲーム（/mech-orbit）のロゴ（Mech-Misskey で追加）。画像のファイルを足さないよう SVG で描く -->
<template>
<svg :class="$style.logo" viewBox="0 0 600 220" role="img" :aria-label="label ?? 'Mech Orbit'">
	<defs>
		<linearGradient :id="`${id}-sky`" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#141a46"/>
			<stop offset="1" stop-color="#3a2d7a"/>
		</linearGradient>
		<radialGradient :id="`${id}-planet`" cx="0.35" cy="0.3">
			<stop offset="0" stop-color="#9fe7b0"/>
			<stop offset="1" stop-color="#2f9a6a"/>
		</radialGradient>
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
		<!-- 小さな星と大気 -->
		<circle cx="120" cy="160" r="86" fill="#7fd6ff" opacity="0.25"/>
		<circle cx="120" cy="160" r="74" :fill="`url(#${id}-planet)`" stroke="#141a46" stroke-width="4"/>
		<path d="M70 130 q20 -10 40 0 t36 4" fill="none" stroke="#e9fff0" stroke-width="5" stroke-linecap="round" opacity="0.6"/>
		<!-- 軌道 -->
		<ellipse cx="120" cy="160" rx="160" ry="112" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="3 12" stroke-linecap="round" opacity="0.8"/>
		<!-- ロケット（軌道の上、進む向きへ） -->
		<g transform="translate(262 90) rotate(62)">
			<path d="M0 -26 C10 -14 10 10 8 16 L-8 16 C-10 10 -10 -14 0 -26 Z" fill="#f3f3f8" stroke="#141a46" stroke-width="3" stroke-linejoin="round"/>
			<circle cx="0" cy="-6" r="4" fill="#3fd0ff" stroke="#141a46" stroke-width="2"/>
			<path d="M-8 8 L-15 20 L-7 17 Z M8 8 L15 20 L7 17 Z" fill="#ff4f8b" stroke="#141a46" stroke-width="2.5" stroke-linejoin="round"/>
			<path d="M-5 17 Q0 34 5 17 Z" fill="#ffb627"/>
		</g>
		<!-- 題名 -->
		<g :class="$style.title" transform="rotate(-4 370 150)">
			<text x="386" y="166" text-anchor="middle" textLength="380" lengthAdjust="spacingAndGlyphs" fill="#0b0f2e" stroke="#0b0f2e" stroke-width="14" stroke-linejoin="round">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy">{{ l.ch }}</tspan>
			</text>
			<text x="380" y="158" text-anchor="middle" textLength="380" lengthAdjust="spacingAndGlyphs" stroke="#0b0f2e" stroke-width="12" stroke-linejoin="round" paint-order="stroke">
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

const id = `mk-mech-orbit-logo-${genId()}`;

/** 背景の星（x, y, 半径, 濃さ）。決まった並び */
const STARS: [number, number, number, number][] = [
	[30, 24, 1.6, 0.9], [96, 40, 1.2, 0.7], [210, 20, 1.8, 0.9], [300, 46, 1.1, 0.6], [360, 18, 1.5, 0.8],
	[430, 38, 1.2, 0.7], [520, 26, 1.8, 0.9], [570, 70, 1.1, 0.6], [250, 70, 1.3, 0.7], [470, 80, 1, 0.5],
	[560, 196, 1.4, 0.7], [330, 206, 1.1, 0.6], [30, 90, 1.1, 0.6],
];

const COLORS = ['#3fd0ff', '#b48cff', '#ff6b6b', '#ffb627', '#ffd93d', '#6fd35c'];
const BOUNCE = 5;

const letters = [...'MECH ORBIT'].map((ch, i) => {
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
	font-size: 60px;
	font-weight: 900;
	letter-spacing: 1px;
}
</style>
