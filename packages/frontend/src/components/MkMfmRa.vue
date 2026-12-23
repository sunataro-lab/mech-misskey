<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[ra 1.6]: 表面性状の図示記号（JIS B 0031 / ISO 1302）を描く（Mech-Misskey で追加） -->
<template>
<span v-if="params == null" :class="$style.error">
	<i class="ti ti-alert-triangle"></i> {{ source }} <span :class="$style.reason">{{ i18n.ts._mech._ra.invalid }}</span>
</span>
<span v-else :class="$style.root" :title="title">
	<svg :class="$style.svg" :viewBox="`0 0 ${geo.width} ${geo.height}`" :style="{ width: `${geo.width / geo.height * 2.4}em` }" role="img" :aria-label="title">
		<path :class="$style.line" :d="geo.symbol"/>
		<circle v-if="params.process === 'noremove'" :class="$style.line" :cx="geo.ax" :cy="geo.circleY" :r="geo.circleR"/>
		<text v-if="label !== ''" :class="$style.text" :x="geo.textX" :y="geo.textY">{{ label }}</text>
	</svg>
	<span v-if="oldJis != null" :class="$style.hint" :title="i18n.ts._mech._ra.oldJis">{{ oldJis }}</span>
</span>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { inRaSeries, oldJisFinish, parseRa } from '@/utility/drawing-symbols.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（Ra 1.6 / Rz 6.3 any / noremove） */
	source: string;
}>();

const params = computed(() => parseRa(props.source));
const label = computed(() => params.value == null || params.value.value === '' ? '' : `${params.value.param} ${params.value.value}`);
const oldJis = computed(() => params.value == null ? null : oldJisFinish(params.value));

const title = computed(() => {
	const p = params.value;
	if (p == null) return '';
	const t = i18n.ts._mech._ra;
	const process = p.process === 'remove' ? t.remove : p.process === 'any' ? t.any : t.noremove;
	const parts = [label.value !== '' ? `${label.value} µm` : null, process, inRaSeries(p) ? null : t.notInSeries].filter(x => x != null);
	return parts.join(' / ');
});

// 記号の形（短い脚の高さ h、長い脚は 2h、どちらも表面から 60°）
const H = 8;
const FONT = 7;
const geo = computed(() => {
	const k = 1 / Math.sqrt(3);
	const ax = H * k + 1;
	const base = 2 * H + 2;
	const longX = ax + 2 * H * k;
	// 文字は長い脚の右、延ばした水平線の下（脚の斜めの線に重ねない）
	const textX = longX + 1;
	const textW = label.value.length * FONT * 0.6;
	const lineEnd = label.value !== '' ? Math.max(longX + 2, textX + textW + 0.5) : longX;
	let symbol = `M ${ax - H * k} ${base - H} L ${ax} ${base} L ${longX} ${base - 2 * H}`;
	if (label.value !== '') symbol += ` H ${lineEnd}`;
	// 除去加工を要する: 短い脚の先から水平の線で閉じる
	if (params.value?.process === 'remove') symbol += ` M ${ax - H * k} ${base - H} H ${ax + H * k}`;
	return {
		ax,
		width: lineEnd + 1,
		height: base + 1,
		symbol,
		circleY: base - 2 * H / 3,
		circleR: H / 3,
		textX,
		textY: base - 2 * H + FONT + 0.5,
	};
});
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	align-items: flex-end;
	gap: 0.2em;
	margin: 0 2px;
	vertical-align: middle;
}

.svg {
	height: 2.4em;
	overflow: visible;
}

.line {
	fill: none;
	stroke: currentColor;
	stroke-width: 0.6;
	stroke-linejoin: round;
	stroke-linecap: round;
}

.text {
	fill: currentColor;
	font-size: 7px;
	font-family: sans-serif;
}

.hint {
	font-size: 75%;
	opacity: 0.6;
	letter-spacing: -0.1em;
}

.error {
	opacity: 0.8;
}

.reason {
	font-size: 75%;
	opacity: 0.8;
}
</style>
