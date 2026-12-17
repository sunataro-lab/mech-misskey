<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!--
チュートリアルの最後の手前に足す 1 枚（Mech-Misskey で追加。mech.11 の画面の改善 B1）。
本家の MkTutorialDialog.vue には、この部品の呼び出しと番号の付け替えだけを置く。サーバーの URL や名前は書かない（instance.name と相対パス）
-->
<template>
<div class="_gaps">
	<div style="text-align: center; padding: 0 16px;">{{ i18n.tsx._mech._tutorial.description({ name: instance.name ?? host }) }}</div>
	<div v-if="example !== ''" class="_gaps_s">
		<div>{{ i18n.ts._mech._tutorial.mfm }}</div>
		<code :class="$style.code">{{ example }}</code>
		<div class="_panel" :class="$style.preview"><Mfm :text="example"/></div>
	</div>
	<I18n :src="i18n.ts._mech._tutorial.lab" tag="div">
		<template #link>
			<a href="/mech-lab" target="_blank" class="_link">{{ i18n.ts._mech._lab.title }}</a>
		</template>
	</I18n>
	<div>{{ i18n.ts._mech._tutorial.hashtag }}</div>
</div>
</template>

<script lang="ts" setup>
import { host } from '@@/js/config.js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';
import { instance } from '@/instance.js';
import { i18n } from '@/i18n.js';

// はりの図（目録のサンプルをそのまま使う。目録から消えたら出さない）
const example = MFM_CATALOG.find(e => e.name === 'beam')?.example ?? '';
</script>

<style lang="scss" module>
.code {
	display: block;
	padding: 6px 10px;
	border-radius: 6px;
	background: var(--MI_THEME-bg);
	font-family: var(--MI-monospace, monospace);
	font-size: 0.9em;
	overflow-wrap: anywhere;
}

.preview {
	padding: 12px;
	overflow-x: auto;
}
</style>
