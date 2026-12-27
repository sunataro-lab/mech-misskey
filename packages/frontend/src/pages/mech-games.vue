<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ゲームをまとめたページ（Mech-Misskey で追加。2026.12.0-mech.8）。Mech Lab. のカードが増えたので、ゲームの入口をここに移した。ゲームを足すときは GAMES に 1 行足す -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<div :class="$style.lead">{{ i18n.ts._mech._lab.gameHubDesc }}</div>
			<div :class="$style.cards">
				<MkA v-for="g in GAMES" :key="g.to" :to="g.to" class="_panel" :class="$style.card">
					<div :class="$style.cardIcon"><i :class="g.icon"></i></div>
					<div>
						<div :class="$style.cardTitle">{{ g.title }}</div>
						<div :class="$style.cardDesc">{{ g.description }}</div>
					</div>
				</MkA>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

const GAMES = [
	{ to: '/mech-glider', icon: 'ti ti-plane-tilt', title: i18n.ts._mech._glider.title, description: i18n.ts._mech._lab.gliderDesc },
	{ to: '/mech-orbit', icon: 'ti ti-rocket', title: i18n.ts._mech._orbitGame.title, description: i18n.ts._mech._lab.orbitDesc },
	{ to: '/mech-lander', icon: 'ti ti-parachute', title: i18n.ts._mech._landerGame.title, description: i18n.ts._mech._landerGame.description },
	{ to: '/mech-drag', icon: 'ti ti-manual-gearbox', title: i18n.ts._mech._drag._game.title, description: i18n.ts._mech._lab.dragDesc },
	// パズルの一覧は /mech-puzzle にある（2026-12-16 のユーザーの決定）
	{ to: '/mech-puzzle', icon: 'ti ti-puzzle', title: i18n.ts._mech._lab.puzzleHubTitle, description: i18n.ts._mech._lab.puzzleHubDesc },
];

definePage(() => ({
	title: i18n.ts._mech._lab.gameHubTitle,
	icon: 'ti ti-device-gamepad',
}));
</script>

<style module lang="scss">
.lead {
	text-align: center;
	opacity: 0.85;
}

/* カードの見た目は Mech Lab.（mech-lab.vue）とそろえる */
.cards {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
	gap: var(--MI-margin);
}

.card {
	display: flex;
	gap: 14px;
	align-items: center;
	padding: 16px;

	&:hover {
		text-decoration: none;
		background: var(--MI_THEME-panelHighlight);
	}
}

.cardIcon {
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

.cardTitle {
	font-weight: bold;
}

.cardDesc {
	margin-top: 2px;
	font-size: 0.9em;
	opacity: 0.8;
}
</style>
