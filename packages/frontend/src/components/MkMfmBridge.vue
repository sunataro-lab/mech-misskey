<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[bridge quarter V=5 K=2.1 e=1000]: ひずみゲージのホイートストンブリッジの出力を、厳密な式と線形の近似で出す（Mech-Misskey で追加。mech.5） -->
<template>
<MkMfmMechCard :source="source" name="bridge" :error="view.error" :title="view.title">
	<template v-if="view.p != null">
		<svg :class="$style.svg" viewBox="0 0 160 110" role="img" :aria-label="view.title">
			<!-- ひし形のブリッジ。上が +V、下が 0、左右が出力 -->
			<g v-for="(arm, i) in ARM_LINES" :key="i">
				<line :class="view.arms[i] === 0 ? $style.fixed : $style.gauge" :x1="arm[0]" :y1="arm[1]" :x2="arm[2]" :y2="arm[3]"/>
				<text :class="$style.label" :x="arm[4]" :y="arm[5]" text-anchor="middle">R{{ i + 1 }}{{ view.arms[i] > 0 ? ' +ε' : view.arms[i] < 0 ? ' −ε' : '' }}</text>
			</g>
			<circle v-for="(pt, i) in CORNERS" :key="`c${i}`" :class="$style.dot" :cx="pt[0]" :cy="pt[1]" r="2.5"/>
			<text :class="$style.label" x="80" y="8" text-anchor="middle">+{{ fmt(view.p.voltage) }} V</text>
			<text :class="$style.label" x="80" y="108" text-anchor="middle">0 V</text>
			<text :class="$style.label" x="8" y="58">e−</text>
			<text :class="$style.label" x="140" y="58">e+</text>
		</svg>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._bridge.output }}: <b>{{ fmt(view.exact) }} mV</b></span>
			<span>{{ i18n.ts._mech._bridge.linear }}: {{ fmt(view.linear) }} mV{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._bridge.error }} {{ fmt(view.err, 3) }} %{{ i18n.ts._mech._punct.close }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._bridge.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { ARMS, bridgeLinear, bridgeOutput, nonlinearity, parseBridge } from '@/utility/strain-bridge.js';
import type { BridgeParams } from '@/utility/strain-bridge.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（quarter|half|full V= K= e=） */
	source: string;
}>();

// 上 (80,15)、右 (140,55)、下 (80,95)、左 (20,55)。R1: 上〜右、R2: 右〜下、R3: 下〜左、R4: 左〜上
const CORNERS: [number, number][] = [[80, 15], [140, 55], [80, 95], [20, 55]];
const ARM_LINES: [number, number, number, number, number, number][] = [
	[80, 15, 140, 55, 122, 28],
	[140, 55, 80, 95, 122, 88],
	[80, 95, 20, 55, 38, 88],
	[20, 55, 80, 15, 38, 28],
];

const view = computed((): { error: string | null; title: string; p: BridgeParams | null; arms: number[]; exact: number; linear: number; err: number } => {
	const p = parseBridge(props.source);
	if (p == null) return { error: i18n.ts._mech._bridge.invalid, title: '', p: null, arms: [], exact: 0, linear: 0, err: 0 };
	return {
		error: null,
		title: i18n.tsx._mech._bridge.title({ kind: i18n.ts._mech._bridge.kinds[p.kind], gf: fmt(p.gf), e: fmt(p.strain) }),
		p,
		arms: ARMS[p.kind],
		exact: bridgeOutput(p.kind, p.voltage, p.gf, p.strain),
		linear: bridgeLinear(p.kind, p.voltage, p.gf, p.strain),
		err: nonlinearity(p),
	};
});
</script>

<style module lang="scss">
.svg {
	width: 100%;
	max-width: 14em;
	align-self: center;
}

.gauge {
	stroke: var(--MI_THEME-accent);
	stroke-width: 3;
}

.fixed {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
	opacity: 0.6;
}

.dot {
	fill: var(--MI_THEME-fg);
}

.label {
	fill: var(--MI_THEME-fg);
	font-size: 9px;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-family: initial;
	opacity: 0.7;
}
</style>
