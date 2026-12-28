<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="instance">
	<XSetup v-if="instance.requireSetup"/>
	<XEntranceClassic v-else-if="(instance.clientOptions.entrancePageStyle ?? 'classic') === 'classic'"/>
	<XEntranceSimple v-else/>
</div>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { instanceName } from '@@/js/config.js';
import XEntranceClassic from './welcome.entrance.classic.vue';
import XEntranceSimple from './welcome.entrance.simple.vue';
import { definePage } from '@/page.js';
import { instance as cachedInstance, fetchInstance } from '@/instance.js';

// サーバーを作ったときに 1 回だけ使う
const XSetup = defineAsyncComponent(() => import('./welcome.setup.vue'));

// HTML に埋め込まれた meta (またはそのキャッシュ) があれば取得を待たずに描画する。
// キャッシュが古い場合は fetchInstance() が取得し直す
const instance = ref<Misskey.entities.MetaDetailed | null>(Object.keys(cachedInstance).length > 0 ? cachedInstance : null);

fetchInstance().then((res) => {
	instance.value = res;
});

const headerActions = computed(() => []);

const headerTabs = computed(() => []);

definePage(() => ({
	title: instanceName,
	icon: null,
}));
</script>
