<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工房（/mech-lab）とゲーム（/mech-games）のページに並べる、入口のカード（Mech-Misskey で追加） -->
<template>
<MkA :to="to" class="_panel" :class="$style.root">
	<div :class="$style.icon"><i :class="icon"></i></div>
	<div>
		<div :class="$style.title">{{ title }}</div>
		<div :class="$style.description">{{ description }}</div>
	</div>
</MkA>
</template>

<script lang="ts" setup>
defineProps<{
	to: string;
	/** Tabler Icons のクラス（ti ti-…） */
	icon: string;
	title: string;
	description: string;
}>();
</script>

<style module lang="scss">
.root {
	display: flex;
	gap: 14px;
	align-items: center;
	padding: 16px;

	&:hover {
		text-decoration: none;
		background: var(--MI_THEME-panelHighlight);
	}
}

.icon {
	flex-shrink: 0;
	display: grid;
	place-items: center;
	width: 52px;
	height: 52px;
	border-radius: 14px;
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	font-size: 26px;
}

.title {
	font-weight: bold;
}

.description {
	margin-top: 2px;
	font-size: 0.9em;
	opacity: 0.8;
}
</style>
