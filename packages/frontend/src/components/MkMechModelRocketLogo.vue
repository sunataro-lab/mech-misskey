<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モデルロケットのゲーム（/mech-rocket）のロゴ（Mech-Misskey で追加）。画像のファイルを足さないよう SVG で描く -->
<template>
<svg :class="$style.logo" viewBox="0 0 600 220" role="img" aria-label="Mech Rocket">
	<defs>
		<linearGradient :id="`${id}-sky`" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#3fa9ff"/>
			<stop offset="1" stop-color="#d6f3ff"/>
		</linearGradient>
		<clipPath :id="`${id}-clip`">
			<rect x="0" y="0" width="600" height="220" rx="28"/>
		</clipPath>
	</defs>
	<g :clip-path="`url(#${id}-clip)`">
		<rect x="0" y="0" width="600" height="220" :fill="`url(#${id}-sky)`"/>
		<g fill="#fff" opacity="0.85">
			<path d="M30 74 a16 16 0 0 1 20 -18 a22 22 0 0 1 40 4 a15 15 0 0 1 4 29 h-54 a14 14 0 0 1 -10 -15 Z"/>
			<path d="M470 46 a13 13 0 0 1 16 -14 a18 18 0 0 1 32 3 a12 12 0 0 1 3 24 h-43 a11 11 0 0 1 -8 -13 Z"/>
		</g>
		<path d="M0 190 Q140 168 300 184 T600 178 V220 H0 Z" fill="#6fd35c" stroke="#2f9a3a" stroke-width="4"/>
		<!-- 煙と機体 -->
		<g fill="#fff" stroke="#25306b" stroke-width="3">
			<circle cx="66" cy="196" r="15"/>
			<circle cx="92" cy="202" r="18"/>
			<circle cx="120" cy="196" r="14"/>
		</g>
		<path d="M92 188 Q98 160 108 138" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round"/>
		<g transform="translate(112 126) rotate(14)" stroke="#25306b" stroke-width="3.5" stroke-linejoin="round">
			<path d="M-7 0 Q0 30 7 0 Z" fill="#ffb627"/>
			<path d="M-9 -24 L-26 -6 V8 L-9 0 Z M9 -24 L26 -6 V8 L9 0 Z" fill="#ff6b6b"/>
			<rect x="-9" y="-68" width="18" height="68" fill="#f7f7fb"/>
			<path d="M-9 -68 Q-8 -92 0 -106 Q8 -92 9 -68 Z" fill="#ffd93d"/>
			<path d="M0 0 V-24" fill="none"/>
		</g>
		<!-- 題名 -->
		<g :class="$style.title" transform="rotate(-3 380 110)">
			<text x="384" y="124" text-anchor="middle" textLength="370" lengthAdjust="spacingAndGlyphs" fill="#25306b" stroke="#25306b" stroke-width="14" stroke-linejoin="round">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy">{{ l.ch }}</tspan>
			</text>
			<text x="378" y="116" text-anchor="middle" textLength="370" lengthAdjust="spacingAndGlyphs" stroke="#25306b" stroke-width="12" stroke-linejoin="round" paint-order="stroke">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy" :fill="l.color">{{ l.ch }}</tspan>
			</text>
		</g>
	</g>
</svg>
</template>

<script lang="ts" setup>
import { genId } from '@/utility/id.js';

const id = `mk-mech-model-rocket-logo-${genId()}`;

const COLORS = ['#ffd93d', '#ffb627', '#ff8f8f', '#c7a6ff', '#7fe3ff', '#8fe57d'];
const BOUNCE = 4;

/** 字ごとに上下へ少しずらして色を変える */
const letters = [...'MECH ROCKET'].map((ch, i) => {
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
