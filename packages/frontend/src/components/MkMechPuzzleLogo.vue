<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- パズルをまとめたページ（/mech-puzzle）のロゴ（Mech-Misskey で追加）。画像のファイルを足さないよう SVG で描く。4 つのピースは歯車・軌道・積層・橋のパズル -->
<template>
<svg :class="$style.logo" viewBox="0 0 600 220" role="img" :aria-label="label ?? 'Mech Puzzle'">
	<defs>
		<linearGradient :id="`${id}-bg`" x1="0" y1="0" x2="1" y2="1">
			<stop offset="0" stop-color="#14324a"/>
			<stop offset="1" stop-color="#1f5a5a"/>
		</linearGradient>
		<clipPath :id="`${id}-clip`">
			<rect x="0" y="0" width="600" height="220" rx="28"/>
		</clipPath>
	</defs>
	<g :clip-path="`url(#${id}-clip)`">
		<rect x="0" y="0" width="600" height="220" :fill="`url(#${id}-bg)`"/>
		<!-- 背景の方眼 -->
		<g stroke="#fff" stroke-width="1" opacity="0.08">
			<line v-for="x in GRID_X" :key="`x${x}`" :x1="x" y1="0" :x2="x" y2="220"/>
			<line v-for="y in GRID_Y" :key="`y${y}`" x1="0" :y1="y" x2="600" :y2="y"/>
		</g>
		<!-- 4 つのピース（左上から歯車・軌道・積層・橋） -->
		<g v-for="p in PIECES" :key="p.key" :transform="`translate(${p.x} ${p.y}) rotate(${p.r} 40 40)`">
			<path :d="PIECE_PATH" :fill="p.color" stroke="#0b1d2b" stroke-width="4" stroke-linejoin="round"/>
			<!-- 歯車 -->
			<g v-if="p.key === 'gear'" fill="none" stroke="#0b1d2b" stroke-width="4">
				<circle cx="40" cy="40" r="17" stroke-width="7" stroke-dasharray="6 5.4"/>
				<circle cx="40" cy="40" r="12"/>
				<circle cx="40" cy="40" r="4" fill="#0b1d2b"/>
			</g>
			<!-- 軌道 -->
			<g v-else-if="p.key === 'orbit'" fill="none" stroke="#0b1d2b" stroke-width="3.5">
				<circle cx="40" cy="40" r="10" fill="#0b1d2b"/>
				<ellipse cx="40" cy="40" rx="26" ry="12" transform="rotate(-20 40 40)" stroke-dasharray="3 5" stroke-linecap="round"/>
				<circle cx="63" cy="32" r="4" fill="#fff"/>
			</g>
			<!-- 積層 -->
			<g v-else-if="p.key === 'laminate'" stroke="#0b1d2b" stroke-width="3">
				<rect x="16" y="22" width="48" height="9" fill="#fff"/>
				<rect x="16" y="31" width="48" height="9" fill="#ffd93d"/>
				<rect x="16" y="40" width="48" height="9" fill="#ffd93d"/>
				<rect x="16" y="49" width="48" height="9" fill="#fff"/>
				<path d="M22 22 L30 31 M34 22 L42 31 M46 22 L54 31 M22 58 L30 49 M34 58 L42 49 M46 58 L54 49" fill="none" stroke-width="2"/>
			</g>
			<!-- 橋 -->
			<g v-else fill="none" stroke="#0b1d2b" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">
				<path d="M12 54 L68 54"/>
				<path d="M12 54 L26 34 L40 54 L54 34 L68 54 M26 34 L54 34"/>
			</g>
		</g>
		<!-- 題名 -->
		<g :class="$style.title" transform="rotate(-4 400 130)">
			<text x="406" y="146" text-anchor="middle" textLength="340" lengthAdjust="spacingAndGlyphs" fill="#0b1d2b" stroke="#0b1d2b" stroke-width="14" stroke-linejoin="round">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy">{{ l.ch }}</tspan>
			</text>
			<text x="400" y="138" text-anchor="middle" textLength="340" lengthAdjust="spacingAndGlyphs" stroke="#0b1d2b" stroke-width="12" stroke-linejoin="round" paint-order="stroke">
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

const id = `mk-mech-puzzle-logo-${genId()}`;

const GRID_X = Array.from({ length: 20 }, (_, i) => i * 30 + 15);
const GRID_Y = Array.from({ length: 8 }, (_, i) => i * 30 + 5);

/** ジグソーのピース（80 × 80 の四角に、右と下に出っぱり、左と上にへこみ） */
const PIECE_PATH = 'M0 0 L30 0 C30 -10 50 -10 50 0 L80 0 L80 30 C92 30 92 50 80 50 L80 80 L50 80 C50 92 30 92 30 80 L0 80 L0 50 C10 50 10 30 0 30 Z';

const PIECES = [
	{ key: 'gear', x: 26, y: 22, r: -6, color: '#ffb627' },
	{ key: 'orbit', x: 122, y: 30, r: 5, color: '#3fd0ff' },
	{ key: 'laminate', x: 30, y: 118, r: 4, color: '#b48cff' },
	{ key: 'bridge', x: 126, y: 120, r: -5, color: '#6fd35c' },
] as const;

const COLORS = ['#3fd0ff', '#b48cff', '#ff6b6b', '#ffb627', '#ffd93d', '#6fd35c'];
const BOUNCE = 5;

const letters = [...'MECH PUZZLE'].map((ch, i) => {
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
	font-size: 54px;
	font-weight: 900;
	letter-spacing: 1px;
}
</style>
