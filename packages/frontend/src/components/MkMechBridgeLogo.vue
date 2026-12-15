<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 橋を架けるゲーム（/mech-bridge）のロゴ（Mech-Misskey で追加）。画像のファイルを足さないよう SVG で描く -->
<template>
<svg :class="$style.logo" viewBox="0 0 600 220" role="img" :aria-label="label ?? 'Mech Bridge'">
	<defs>
		<linearGradient :id="`${id}-bg`" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#1d2433"/>
			<stop offset="1" stop-color="#2b3550"/>
		</linearGradient>
		<clipPath :id="`${id}-clip`">
			<rect x="0" y="0" width="600" height="220" rx="28"/>
		</clipPath>
	</defs>
	<g :clip-path="`url(#${id}-clip)`">
		<rect x="0" y="0" width="600" height="220" :fill="`url(#${id}-bg)`"/>
		<!-- 谷と水 -->
		<rect x="40" y="186" width="200" height="34" fill="#2f6fa8"/>
		<path d="M0 150 L40 150 L40 220 L0 220 Z M240 150 L280 150 L280 220 L240 220 Z" fill="#6b5a43" stroke="#3d3225" stroke-width="3"/>
		<!-- トラス（ワーレン） -->
		<g stroke-linecap="round" stroke-linejoin="round">
			<path d="M40 150 L80 110 L120 150 L160 110 L200 150 L240 110" fill="none" stroke="#4f86c6" stroke-width="7"/>
			<path d="M80 110 L240 110" fill="none" stroke="#8fb8de" stroke-width="6"/>
			<path d="M40 150 L240 150" fill="none" stroke="#e0b252" stroke-width="10"/>
			<path d="M240 110 L240 150" fill="none" stroke="#4f86c6" stroke-width="7"/>
		</g>
		<g fill="#e8ecf5" stroke="#0e1320" stroke-width="2">
			<circle v-for="(p, i) in NODES" :key="i" :cx="p[0]" :cy="p[1]" r="5"/>
		</g>
		<!-- 車 -->
		<rect x="128" y="124" width="56" height="20" rx="6" fill="#ff9f43" stroke="#0e1320" stroke-width="3"/>
		<circle cx="142" cy="146" r="6" fill="#1b1f2a" stroke="#e8ecf5" stroke-width="2"/>
		<circle cx="172" cy="146" r="6" fill="#1b1f2a" stroke="#e8ecf5" stroke-width="2"/>
		<!-- 題名 -->
		<g :class="$style.title" transform="rotate(-4 430 140)">
			<text x="436" y="148" text-anchor="middle" textLength="290" lengthAdjust="spacingAndGlyphs" fill="#0b0f2e" stroke="#0b0f2e" stroke-width="14" stroke-linejoin="round">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy">{{ l.ch }}</tspan>
			</text>
			<text x="430" y="140" text-anchor="middle" textLength="290" lengthAdjust="spacingAndGlyphs" stroke="#0b0f2e" stroke-width="12" stroke-linejoin="round" paint-order="stroke">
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

const id = `mk-mech-bridge-logo-${genId()}`;

const NODES = [[40, 150], [80, 110], [120, 150], [160, 110], [200, 150], [240, 110], [240, 150]] as const;

const COLORS = ['#ffd93d', '#3fd0ff', '#ff6b6b', '#6fd35c', '#ffb627', '#b48cff'];
const BOUNCE = 5;

const letters = [...'BRIDGE'].map((ch, i) => {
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
	font-size: 64px;
	font-weight: 900;
	letter-spacing: 1px;
}
</style>
