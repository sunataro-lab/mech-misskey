<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[gdt position dia0.05 A B C]: 幾何公差の記入枠（JIS B 0021 / ISO 1101）を描く（Mech-Misskey で追加） -->
<template>
<span v-if="frame.error != null" :class="$style.error">
	<i class="ti ti-alert-triangle"></i> {{ source }} <span :class="$style.reason">{{ frame.error }}</span>
</span>
<span v-else :class="$style.root" :title="frame.title">
	<svg :class="$style.svg" :viewBox="`0 0 ${frame.width} ${CELL_H + 1}`" :style="{ width: `${frame.width / (CELL_H + 1) * 1.6}em` }" role="img" :aria-label="frame.title">
		<rect :class="$style.line" x="0.5" y="0.5" :width="frame.width - 1" :height="CELL_H"/>
		<line v-for="x in frame.dividers" :key="x" :class="$style.line" :x1="x" :x2="x" y1="0.5" :y2="CELL_H + 0.5"/>
		<g :transform="`translate(${(CELL_H - 10) / 2 + 0.5} ${(CELL_H - 10) / 2 + 0.5})`">
			<path v-for="(p, i) in frame.symbol" :key="i" :class="p.fill ? $style.fill : $style.line" :d="p.d"/>
		</g>
		<template v-for="(t, i) in frame.texts" :key="`t${i}`">
			<text :class="$style.text" :x="t.x" :y="CELL_H / 2 + FONT * 0.36 + 0.5">{{ t.text }}</text>
		</template>
		<g v-for="(m, i) in frame.modifiers" :key="`m${i}`">
			<circle :class="$style.line" :cx="m.x" :cy="CELL_H / 2 + 0.5" r="3.2"/>
			<text :class="$style.modText" :x="m.x" :y="CELL_H / 2 + 2.3" text-anchor="middle">{{ m.text }}</text>
		</g>
	</svg>
</span>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { gdtSymbol, parseGdt } from '@/utility/drawing-symbols.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（種類・公差値・データム） */
	source: string;
}>();

const CELL_H = 12;
const FONT = 8;
const CHAR_W = FONT * 0.6;
const PAD = 2;
const MOD_W = 8;

const frame = computed(() => {
	const parsed = parseGdt(props.source);
	const empty = { title: '', width: 1, dividers: [], symbol: [], texts: [], modifiers: [] };
	if ('error' in parsed) {
		const t = i18n.ts._mech._gdt;
		const error = parsed.error === 'unknownKind' ? t.unknownKind : parsed.error === 'datumNotAllowed' ? t.datumNotAllowed : parsed.error === 'datumRequired' ? t.datumRequired : t.invalid;
		return { error, ...empty };
	}
	const p = parsed.params;
	const texts: { x: number; text: string }[] = [];
	const modifiers: { x: number; text: string }[] = [];
	const dividers: number[] = [];

	// 1 つめの区画: 幾何特性の記号
	let x = CELL_H + 0.5;
	dividers.push(x);

	// 2 つめの区画: 公差値（Ø と実体の条件）
	const tolText = `${p.diameter ? 'Ø' : ''}${p.tolerance}`;
	texts.push({ x: x + PAD, text: tolText });
	x += PAD + tolText.length * CHAR_W;
	if (p.modifier != null) {
		modifiers.push({ x: x + MOD_W / 2, text: p.modifier });
		x += MOD_W;
	}
	x += PAD;

	// 3 つめから: データム
	for (const d of p.datums) {
		dividers.push(x);
		const w = d.label.length * CHAR_W + (d.modifier != null ? MOD_W : 0);
		const cell = Math.max(CELL_H, w + PAD * 2);
		const start = x + (cell - w) / 2;
		texts.push({ x: start, text: d.label });
		if (d.modifier != null) modifiers.push({ x: start + d.label.length * CHAR_W + MOD_W / 2, text: d.modifier });
		x += cell;
	}

	const mod = (m: string | null) => m == null ? '' : `(${m})`;
	const title = [
		`${i18n.ts._mech._gdt.kinds[p.kind]} ${tolText}${mod(p.modifier)}`,
		...p.datums.map(d => `${d.label}${mod(d.modifier)}`),
	].join(' | ');
	return { error: null, title, width: x + 0.5, dividers, symbol: gdtSymbol(p.kind), texts, modifiers };
});
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	margin: 0 2px;
	vertical-align: middle;
}

.svg {
	height: 1.6em;
}

.line {
	fill: none;
	stroke: currentColor;
	stroke-width: 0.7;
	stroke-linejoin: round;
}

.fill {
	fill: currentColor;
	stroke: currentColor;
	stroke-width: 0.4;
}

.text {
	fill: currentColor;
	font-size: 8px;
	font-family: sans-serif;
}

.modText {
	fill: currentColor;
	font-size: 4.5px;
	font-family: sans-serif;
}

.error {
	opacity: 0.8;
}

.reason {
	font-size: 75%;
	opacity: 0.8;
}
</style>
