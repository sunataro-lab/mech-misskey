<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 描いて試すページ（Mech-Misskey で追加）。描いた形の強度試験。計算は押してから画面の Web Worker だけで行い、サーバーには送らない -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<MkMechSketchStrength/>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import MkMechSketchStrength from '@/components/MkMechSketchStrength.vue';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

definePage(() => ({
	title: i18n.ts._mech._sketch.title,
	icon: 'ti ti-scribble',
}));
</script>
