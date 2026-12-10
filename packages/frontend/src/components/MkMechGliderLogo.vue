<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- グライダーの滑空のゲーム（/mech-glider）のロゴ（Mech-Misskey で追加）。画像のファイルを足さないよう SVG で描く -->
<template>
<svg :class="$style.logo" viewBox="0 0 600 220" role="img" aria-label="Mech Glider">
	<defs>
		<linearGradient :id="`${id}-sky`" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#3fa9ff"/>
			<stop offset="1" stop-color="#bfeaff"/>
		</linearGradient>
		<radialGradient :id="`${id}-sun`">
			<stop offset="0" stop-color="#fff6a8"/>
			<stop offset="1" stop-color="#ffb627"/>
		</radialGradient>
		<clipPath :id="`${id}-clip`">
			<rect x="0" y="0" width="600" height="220" rx="28"/>
		</clipPath>
	</defs>
	<g :clip-path="`url(#${id}-clip)`">
		<rect x="0" y="0" width="600" height="220" :fill="`url(#${id}-sky)`"/>
		<!-- 太陽と光 -->
		<g transform="translate(528 52)">
			<g stroke="#ffd34d" stroke-width="6" stroke-linecap="round" opacity="0.7">
				<line v-for="i in 8" :key="i" x1="0" y1="-40" x2="0" y2="-54" :transform="`rotate(${i * 45})`"/>
			</g>
			<circle r="30" :fill="`url(#${id}-sun)`"/>
		</g>
		<!-- 雲 -->
		<g fill="#fff" opacity="0.95">
			<g transform="translate(92 48)">
				<circle cx="0" cy="8" r="16"/><circle cx="20" cy="0" r="22"/><circle cx="44" cy="8" r="16"/><rect x="0" y="8" width="44" height="16"/>
			</g>
			<g transform="translate(330 30) scale(0.75)">
				<circle cx="0" cy="8" r="16"/><circle cx="20" cy="0" r="22"/><circle cx="44" cy="8" r="16"/><rect x="0" y="8" width="44" height="16"/>
			</g>
		</g>
		<!-- 丘と地面 -->
		<path d="M0 132 Q60 104 150 120 L160 124 L160 220 L0 220 Z" fill="#4cbf4a"/>
		<path d="M0 132 Q60 104 150 120 L160 124" fill="none" stroke="#2f9a3a" stroke-width="5" stroke-linecap="round"/>
		<rect x="0" y="188" width="600" height="40" fill="#6fd35c"/>
		<line x1="0" y1="188" x2="600" y2="188" stroke="#2f9a3a" stroke-width="5"/>
		<g fill="#fff" opacity="0.6">
			<rect v-for="i in 6" :key="i" :x="140 + i * 75" y="196" width="34" height="6" rx="3"/>
		</g>
		<!-- 軌跡 -->
		<path d="M158 112 C250 40 380 46 560 178" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-dasharray="2 16" opacity="0.9"/>
		<path d="M158 112 C250 40 380 46 560 178" fill="none" stroke="#ff4f8b" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 16"/>
		<!-- 着地の旗 -->
		<g transform="translate(560 188)">
			<line x1="0" y1="0" x2="0" y2="-42" stroke="#5b3a1e" stroke-width="4" stroke-linecap="round"/>
			<path d="M0 -42 L26 -34 L0 -26 Z" fill="#ff4f8b"/>
		</g>
		<!-- グライダー（左右を反して、機首を進む向きの右に） -->
		<g transform="translate(300 60) rotate(-6) scale(-1 1)">
			<path d="M-46 0 L40 0 Q52 0 56 -6" fill="none" stroke="#25306b" stroke-width="7" stroke-linecap="round"/>
			<path d="M40 -2 L58 -26 L60 -2 Z" fill="#4d7cff" stroke="#25306b" stroke-width="3" stroke-linejoin="round"/>
			<path d="M-30 -2 C-22 -14 10 -14 28 -3 C10 4 -20 4 -30 -2 Z" fill="#ffd93d" stroke="#25306b" stroke-width="3" stroke-linejoin="round"/>
			<circle cx="-46" cy="0" r="5" fill="#ff6b6b" stroke="#25306b" stroke-width="3"/>
		</g>
		<!-- 題名（1 文字ずつ色を変えて上下に弾ませ、濃い影を落とす。字体によらず同じ幅になるよう textLength で合わせる） -->
		<g :class="$style.title" transform="rotate(-4 300 150)">
			<text x="306" y="166" text-anchor="middle" textLength="470" lengthAdjust="spacingAndGlyphs" fill="#25306b" stroke="#25306b" stroke-width="14" stroke-linejoin="round">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy">{{ l.ch }}</tspan>
			</text>
			<text x="300" y="158" text-anchor="middle" textLength="470" lengthAdjust="spacingAndGlyphs" stroke="#25306b" stroke-width="12" stroke-linejoin="round" paint-order="stroke">
				<tspan v-for="(l, i) in letters" :key="i" :dy="l.dy" :fill="l.color">{{ l.ch }}</tspan>
			</text>
		</g>
	</g>
</svg>
</template>

<script lang="ts" setup>
import { genId } from '@/utility/id.js';

const id = `mk-mech-glider-logo-${genId()}`;

const COLORS = ['#ff6b6b', '#ffb627', '#ffd93d', '#6fd35c', '#3fd0ff', '#b48cff'];
const BOUNCE = 5;

// dy は前の文字からの相対なので、上下に ±BOUNCE で交互になるよう差を取る
const letters = [...'MECH GLIDER'].map((ch, i) => {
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
	/* 丸くて太い字体を優先し、無ければ太いゴシックで（字体のファイルは足さない） */
	font-family: "Arial Rounded MT Bold", "Hiragino Maru Gothic ProN", "Hiragino Maru Gothic Pro", "M PLUS Rounded 1c", "Arial Black", "Segoe UI Black", sans-serif;
	font-size: 60px;
	font-weight: 900;
	letter-spacing: 1px;
}
</style>
