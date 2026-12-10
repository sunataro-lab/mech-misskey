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
			<!-- Mech-Misskey: グライダーの滑空のゲーム（ロゴの画像は無いので、翼型の絵と題名で） -->
			<div class="_panel" :class="$style.link">
				<MkA to="/mech-glider" :class="$style.glider">
					<MkMfmNaca code="2412"/>
					<span :class="$style.gliderTitle"><i class="ti ti-plane-tilt"></i> {{ i18n.ts._mech._glider.title }}</span>
				</MkA>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import MkMfmNaca from '@/components/MkMfmNaca.vue';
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
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 4px;
	padding: 16px;
	font-size: 1.4em;
}

.gliderTitle {
	font-weight: bold;
	font-size: 0.8em;
}
</style>
