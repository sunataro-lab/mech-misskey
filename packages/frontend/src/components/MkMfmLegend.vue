<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkMfmPlot の系列の見分け（線の形と名前）。$[shaft] $[plot] $[csv] で使う（Mech-Misskey で追加。mech.11） -->
<template>
<span :class="$style.root">
	<span v-for="(item, i) in items" :key="i" :class="$style.item">
		<svg :class="$style.mark" viewBox="0 0 18 6" aria-hidden="true">
			<template v-if="item.dots">
				<circle v-if="(item.style ?? 0) < 2" :class="[$style.dot, (item.style ?? 0) === 1 ? $style.fill : null]" cx="9" cy="3" r="1.8"/>
				<rect v-else :class="[$style.dot, (item.style ?? 0) === 3 ? $style.fill : null]" x="7.4" y="1.4" width="3.2" height="3.2"/>
			</template>
			<line v-else :class="[$style.line, item.muted ? $style.muted : null]" x1="1" y1="3" x2="17" y2="3" :stroke-dasharray="SERIES_DASH[item.style ?? 0]"/>
		</svg>
		<span :class="$style.label">{{ item.label }}</span>
	</span>
</span>
</template>

<script lang="ts" setup>
import { SERIES_DASH } from '@/utility/control-plot.js';

defineProps<{
	items: { label: string; style?: number; dots?: boolean; muted?: boolean }[];
}>();
</script>

<style module lang="scss">
.root {
	display: flex;
	flex-wrap: wrap;
	gap: 2px 10px;
}

.item {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-width: 0;
}

.mark {
	flex-shrink: 0;
	width: 22px;
	height: 8px;
}

.label {
	overflow-wrap: anywhere;
}

.line {
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.4;
}

.muted {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	opacity: 0.5;
}

.dot {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-accent);
	stroke-width: 0.9;
}

.fill {
	fill: var(--MI_THEME-accent);
}
</style>
