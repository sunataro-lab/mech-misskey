<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[epolar (0/±45/90)s mat=cfrp]: 積層板の等価弾性率 Ex・Gxy が向きでどう変わるかを、極座標の図で描く（Mech-Misskey で追加。mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="epolar" :pendingHeight="input != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.ex != null">
		<svg :class="$style.svg" :viewBox="`0 0 ${S} ${S}`" role="img" :aria-label="i18n.ts._mech._epolar.polar">
			<circle v-for="k in 4" :key="k" :class="$style.grid" :cx="C" :cy="C" :r="RMAX * k / 4"/>
			<line :class="$style.grid" :x1="C - RMAX" :x2="C + RMAX" :y1="C" :y2="C"/>
			<line :class="$style.grid" :x1="C" :x2="C" :y1="C - RMAX" :y2="C + RMAX"/>
			<path :class="[$style.line, $style.muted]" :d="view.gPath"/>
			<path :class="$style.line" :d="view.exPath"/>
			<line :class="$style.ray" :x1="C" :y1="C" :x2="view.ray[0]" :y2="view.ray[1]"/>
			<circle :class="$style.marker" :cx="view.ray[0]" :cy="view.ray[1]" r="2.5"/>
			<text :class="$style.tick" :x="C + RMAX" :y="C - 3" text-anchor="end">x</text>
			<text :class="$style.tick" :x="C + 3" :y="C - RMAX + 7">y</text>
			<text :class="$style.tick" :x="C + 2" :y="C - RMAX / 2 - 2">{{ fmt(view.scale / 2000) }}</text>
		</svg>
		<MkMfmKnob v-model="phi" :label="i18n.ts._mech._epolar.phi" :min="0" :max="180" :step="1" unit="°"/>
		<span :class="$style.info">
			<span><b>Ex({{ phi }}°) = {{ fmt(view.at.Ex / 1000) }} GPa</b>{{ i18n.ts._mech._punct.sep }}Gxy({{ phi }}°) = {{ fmt(view.at.Gxy / 1000) }} GPa</span>
			<span>{{ i18n.ts._mech._epolar.range }}: Ex = {{ fmt(view.min / 1000) }}{{ i18n.ts._mech._punct.range }}{{ fmt(view.max / 1000) }} GPa</span>
			<span>{{ input.matName }}{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._epolar.plies({ n: input.lam.angles.length }) }}{{ i18n.ts._mech._punct.close }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._epolar.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { parseEpolar, rotatedModuli } from '@/utility/composite.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（積層の書き方 1 語と mat= t= E1= …） */
	source: string;
}>();

// 描く大きさ（viewBox の単位）。中心と、いちばん大きい値の半径
const S = 180;
const C = S / 2;
const RMAX = 82;

const seen = ref(false);
const input = parseEpolar(props.source);
const phi = ref(0);

// 向きごとの値は φ と φ + 180° で同じなので、0〜178° を 2° ずつ計算して残りの半分は写す（見えてから 1 回だけ）
const table = computed(() => {
	if (input == null) return null;
	const rows: { phi: number; Ex: number; Gxy: number }[] = [];
	for (let d = 0; d < 180; d += 2) {
		const m = rotatedModuli(input.lam, d);
		if (m == null || !Number.isFinite(m.Ex) || !Number.isFinite(m.Gxy)) return null;
		rows.push({ phi: d, ...m });
	}
	return rows;
});

function pathOf(rows: { phi: number; v: number }[], scale: number): string {
	const pts: string[] = [];
	for (const half of [0, 180]) {
		for (const r of rows) {
			const t = (r.phi + half) * Math.PI / 180;
			const rad = r.v / scale * RMAX;
			pts.push(`${(C + rad * Math.cos(t)).toFixed(2)},${(C - rad * Math.sin(t)).toFixed(2)}`);
		}
	}
	return `M${pts.join('L')}Z`;
}

const view = computed(() => {
	const none = { title: '', ex: null, exPath: '', gPath: '', ray: [C, C], at: { Ex: 0, Gxy: 0 }, min: 0, max: 0, scale: 1 };
	const rows = table.value;
	if (input == null || rows == null) return { ...none, error: i18n.ts._mech._epolar.invalid };
	const at = rotatedModuli(input.lam, phi.value);
	if (at == null) return { ...none, error: i18n.ts._mech._epolar.invalid };
	const exs = rows.map(r => r.Ex);
	const scale = Math.max(...exs, ...rows.map(r => r.Gxy));
	const t = phi.value * Math.PI / 180;
	const rad = at.Ex / scale * RMAX;
	return {
		error: null,
		title: i18n.tsx._mech._epolar.title({ layup: input.layup }),
		ex: exs,
		exPath: pathOf(rows.map(r => ({ phi: r.phi, v: r.Ex })), scale),
		gPath: pathOf(rows.map(r => ({ phi: r.phi, v: r.Gxy })), scale),
		ray: [C + rad * Math.cos(t), C - rad * Math.sin(t)],
		at,
		min: Math.min(...exs),
		max: Math.max(...exs),
		scale,
	};
});
</script>

<style module lang="scss">
.svg {
	display: block;
	width: 100%;
	max-width: 240px;
	margin: 0 auto;
}

.grid {
	fill: none;
	stroke: currentColor;
	stroke-width: 0.4;
	opacity: 0.25;
}

.line {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.4;
}

.muted {
	opacity: 0.4;
}

.ray {
	stroke: currentColor;
	stroke-width: 0.8;
	stroke-dasharray: 2 2;
	opacity: 0.6;
}

.marker {
	fill: var(--MI_THEME-accent);
}

.tick {
	font-size: 7px;
	fill: currentColor;
	opacity: 0.7;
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
