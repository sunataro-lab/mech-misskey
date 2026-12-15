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
			<!-- Mech-Misskey: 歯車のパズル（砂場の課題。ロゴは SVG の部品で） -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-sandbox?puzzle=half" :class="$style.glider" :aria-label="i18n.ts._mech._gearPuzzle.title">
					<MkMechGearLogo :class="$style.gliderLogo" :label="i18n.ts._mech._gearPuzzle.title"/>
				</MkA>
			</div>
			<!-- Mech-Misskey: 軌道に乗せるゲームと、ホーマン遷移のパズル（ロゴは SVG の部品で） -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-orbit" :class="$style.glider" :aria-label="i18n.ts._mech._orbitGame.title">
					<MkMechOrbitLogo :class="$style.gliderLogo" :label="i18n.ts._mech._orbitGame.title"/>
				</MkA>
			</div>
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-orbit?puzzle=first" :class="$style.glider" :aria-label="i18n.ts._mech._orbitPuzzle.title">
					<MkMechOrbitLogo :class="$style.gliderLogo" :label="i18n.ts._mech._orbitPuzzle.title"/>
				</MkA>
			</div>
			<!-- Mech-Misskey: 積層の設計パズル（ロゴは SVG の部品で） -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-laminate?puzzle=pull" :class="$style.glider" :aria-label="i18n.ts._mech._laminatePuzzle.title">
					<MkMechLaminateLogo :class="$style.gliderLogo" :label="i18n.ts._mech._laminatePuzzle.title"/>
				</MkA>
			</div>
			<!-- Mech-Misskey: 橋を架けるゲーム（ロゴは SVG の部品で） -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-bridge?puzzle=first" :class="$style.glider" :aria-label="i18n.ts._mech._bridgePuzzle.title">
					<MkMechBridgeLogo :class="$style.gliderLogo" :label="i18n.ts._mech._bridgePuzzle.title"/>
				</MkA>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import MkMechGliderLogo from '@/components/MkMechGliderLogo.vue';
import MkMechGearLogo from '@/components/MkMechGearLogo.vue';
import MkMechOrbitLogo from '@/components/MkMechOrbitLogo.vue';
import MkMechLaminateLogo from '@/components/MkMechLaminateLogo.vue';
import MkMechBridgeLogo from '@/components/MkMechBridgeLogo.vue';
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
