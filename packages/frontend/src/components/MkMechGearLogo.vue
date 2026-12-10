<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 歯車のパズル（/mech-sandbox?puzzle=…）のロゴ（Mech-Misskey で追加）。画像のファイルを足さないよう SVG で描く -->
<template>
<svg :class="$style.logo" viewBox="0 0 600 220" role="img" :aria-label="label">
	<defs>
		<linearGradient :id="`${id}-bg`" x1="0" y1="0" x2="1" y2="1">
			<stop offset="0" stop-color="#2b3a67"/>
			<stop offset="1" stop-color="#151d38"/>
		</linearGradient>
		<clipPath :id="`${id}-clip`">
			<rect x="0" y="0" width="600" height="220" rx="28"/>
		</clipPath>
	</defs>
	<g :clip-path="`url(#${id}-clip)`">
		<rect x="0" y="0" width="600" height="220" :fill="`url(#${id}-bg)`"/>
		<!-- 方眼 -->
		<g stroke="#ffffff" stroke-opacity="0.07" stroke-width="1">
			<line v-for="i in 29" :key="`v${i}`" :x1="i * 20" y1="0" :x2="i * 20" y2="220"/>
			<line v-for="i in 10" :key="`h${i}`" x1="0" :y1="i * 20" x2="600" :y2="i * 20"/>
		</g>
		<!-- かみ合う 2 枚（m 4・z 20 と z 12。中心距離 64） -->
		<g transform="translate(118 112)">
			<path :d="big" fill="#ffb627" stroke="#7a4a00" stroke-width="1.5"/>
			<circle r="10" fill="#151d38"/>
		</g>
		<g transform="translate(182 112)">
			<path :d="small" fill="#4dc3ff" stroke="#0b4a6b" stroke-width="1.5"/>
			<circle r="7" fill="#151d38"/>
		</g>
		<text x="380" y="104" text-anchor="middle" font-size="54" font-weight="900" fill="#ffffff" letter-spacing="2">GEAR</text>
		<text x="380" y="160" text-anchor="middle" font-size="54" font-weight="900" fill="#ffb627" letter-spacing="2">PUZZLE</text>
	</g>
</svg>
</template>

<script lang="ts" setup>
import { useId } from 'vue';
import { gearOutlinePath } from '@/utility/gear.js';

defineProps<{
	label?: string;
}>();

const id = useId();
// 大きい方は歯が右（相手の向き）、小さい方は歯溝が左に来るよう、小さい方を半ピッチずらす
const big = gearOutlinePath(20, 4, 20, 0, 0, 6);
const small = gearOutlinePath(12, 4, 20, 0, Math.PI + Math.PI / 12, 6);
</script>

<style module>
.logo {
	display: block;
	width: 100%;
	height: auto;
	margin: auto;
}
</style>
