<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<div class="_panel" :class="$style.link">
				<MkA to="/bubble-game">
					<img src="/client-assets/drop-and-fusion/logo.png" style="display: block; max-width: 100%; max-height: 200px; margin: auto;"/>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/reversi">
					<img src="/client-assets/reversi/logo.png" style="display: block; max-width: 100%; max-height: 200px; margin: auto;"/>
				</MkA>
			</div>
			<!-- Mech-Misskey: グライダーの滑空のゲーム（ロゴは画像のファイルを足さず SVG の部品で） -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-glider" :class="$style.glider" :aria-label="i18n.ts._mech._glider.title">
					<MkMechGliderLogo :class="$style.gliderLogo"/>
				</MkA>
			</div>
			<!-- Mech-Misskey: モデルロケットのゲーム（ロゴは SVG の部品で） -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-rocket" :class="$style.glider" :aria-label="i18n.ts._mech._modelRocket.title">
					<MkMechModelRocketLogo :class="$style.gliderLogo"/>
				</MkA>
			</div>
			<!-- Mech-Misskey: 軌道に乗せるゲーム（ロゴは SVG の部品で）。パズルは MECH PUZZLE（/mech-puzzle）にまとめた -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-orbit" :class="$style.glider" :aria-label="i18n.ts._mech._orbitGame.title">
					<MkMechOrbitLogo :class="$style.gliderLogo" :label="i18n.ts._mech._orbitGame.title"/>
				</MkA>
			</div>
			<!-- Mech-Misskey: 着陸のゲーム（ロゴは SVG の部品で）。パズルは MECH PUZZLE（/mech-puzzle）にまとめた -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-lander" :class="$style.glider" :aria-label="i18n.ts._mech._landerGame.title">
					<MkMechLanderLogo :class="$style.gliderLogo" :label="i18n.ts._mech._landerGame.title"/>
				</MkA>
			</div>
			<!-- Mech-Misskey: ギア比で加速を競うゲーム（ロゴは SVG の部品で）。パズルは MECH PUZZLE（/mech-puzzle）にまとめた -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-drag" :class="$style.glider" :aria-label="i18n.ts._mech._drag._game.title">
					<MkMechDragLogo :class="$style.gliderLogo" :label="i18n.ts._mech._drag._game.title"/>
				</MkA>
			</div>
			<!-- Mech-Misskey: パズルをまとめたページ（歯車・軌道・積層・橋。2026-12-16 のユーザーの決定で、橋の入口もこれに含めた） -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-puzzle" :class="$style.glider" :aria-label="i18n.ts._mech._lab.puzzleHubTitle">
					<MkMechPuzzleLogo :class="$style.gliderLogo" :label="i18n.ts._mech._lab.puzzleHubTitle"/>
				</MkA>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import MkMechDragLogo from '@/components/MkMechDragLogo.vue';
import MkMechGliderLogo from '@/components/MkMechGliderLogo.vue';
import MkMechLanderLogo from '@/components/MkMechLanderLogo.vue';
import MkMechModelRocketLogo from '@/components/MkMechModelRocketLogo.vue';
import MkMechOrbitLogo from '@/components/MkMechOrbitLogo.vue';
import MkMechPuzzleLogo from '@/components/MkMechPuzzleLogo.vue';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';

definePage(() => ({
	title: 'Misskey Games',
	icon: 'ti ti-device-gamepad',
}));
</script>

<style module>
.link:focus-within {
	outline: 2px solid var(--MI_THEME-focus);
	outline-offset: -2px;
}

.glider {
	display: block;
}

.gliderLogo {
	/* ほかのゲームのロゴ（絵の部分が幅 370px・高さ 180px ほど）と見た目の大きさをそろえる */
	max-width: 380px;
	padding: 30px 0;
}
</style>
