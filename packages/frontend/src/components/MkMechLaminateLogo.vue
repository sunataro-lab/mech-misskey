<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 積層の設計パズル（/mech-laminate）のロゴ（Mech-Misskey で追加）。画像のファイルを足さないよう SVG で描く -->
<template>
<svg :class="$style.logo" viewBox="0 0 600 220" role="img" :aria-label="label ?? 'Mech Laminate'">
	<defs>
		<linearGradient :id="`${id}-bg`" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#1d2433"/>
			<stop offset="1" stop-color="#2b3550"/>
		</linearGradient>
		<clipPath :id="`${id}-clip`">
			<rect x="0" y="0" width="600" height="220" rx="28"/>
		</clipPath>
		<pattern v-for="p in PLIES" :id="`${id}-f${p.key}`" :key="p.key" width="10" height="10" patternUnits="userSpaceOnUse" :patternTransform="`rotate(${-p.angle})`">
			<line x1="0" y1="5" x2="10" y2="5" stroke="#0e1320" stroke-opacity="0.35" stroke-width="1.6"/>
		</pattern>
	</defs>
	<g :clip-path="`url(#${id}-clip)`">
		<rect x="0" y="0" width="600" height="220" :fill="`url(#${id}-bg)`"/>
		<!-- 積んだ層（斜めから見た板を 1 枚ずつ） -->
		<g v-for="(p, i) in PLIES" :key="p.key" :transform="`translate(0 ${-i * 20})`">
			<path d="M40 170 L170 140 L260 160 L130 190 Z" :fill="p.color" stroke="#0e1320" stroke-width="3" stroke-linejoin="round"/>
			<path d="M40 170 L170 140 L260 160 L130 190 Z" :fill="`url(#${id}-f${p.key})`"/>
			<path d="M40 170 L130 190 L130 200 L40 180 Z M130 190 L260 160 L260 170 L130 200 Z" :fill="p.side" stroke="#0e1320" stroke-width="3" stroke-linejoin="round"/>
		</g>
		<!-- 題名 -->
		<g :class="$style.title" transform="rotate(-4 420 140)">
			<text x="426" y="148" text-anchor="middle" textLength="300" lengthAdjust="spacingAndGlyphs" fill="#0b0f2e" stroke="#0b0f2e" stroke-width="14" stroke-linejoin="round">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy">{{ l.ch }}</tspan>
			</text>
			<text x="420" y="140" text-anchor="middle" textLength="300" lengthAdjust="spacingAndGlyphs" stroke="#0b0f2e" stroke-width="12" stroke-linejoin="round" paint-order="stroke">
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

const id = `mk-mech-laminate-logo-${genId()}`;

/** 下から積む層（向きと色） */
const PLIES = [
	{ key: 'a', angle: 0, color: '#6fd35c', side: '#3f8f33' },
	{ key: 'b', angle: 45, color: '#3fd0ff', side: '#2a8db0' },
	{ key: 'c', angle: -45, color: '#b48cff', side: '#7a5bb5' },
	{ key: 'd', angle: 90, color: '#ffb627', side: '#b57d14' },
	{ key: 'e', angle: 0, color: '#ff6b6b', side: '#b54646' },
];

const COLORS = ['#3fd0ff', '#b48cff', '#ff6b6b', '#ffb627', '#ffd93d', '#6fd35c'];
const BOUNCE = 5;

const letters = [...'LAMINATE'].map((ch, i) => {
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
