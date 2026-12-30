<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- プロフィールのアイコンの横に出すひとこと（Mech-Misskey で追加）。この人の分だけを読む -->
<template>
<div v-if="hitokoto != null || canWrite" :class="$style.root">
	<XHitokoto v-if="hitokoto != null" :user="user" :hitokoto="hitokoto" :tail="tail"/>
	<button v-else class="_textButton" type="button" @click="openHitokotoEditor(null)"><i class="ti ti-message-circle-plus" aria-hidden="true"></i> {{ i18n.ts._mech._hitokoto.write }}</button>
</div>
</template>

<script lang="ts" setup>
import { computed, onUnmounted, shallowRef, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import type { Hitokoto } from '@/utility/mech-hitokoto.js';
import XHitokoto from '@/components/MkMechHitokoto.vue';
import { fetchHitokoto, getHitokoto, hitokotoRevision, isHitokotoAvailable } from '@/utility/mech-hitokoto.js';
import { openHitokotoEditor } from '@/utility/mech-hitokoto-dialogs.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';

const props = defineProps<{
	user: Misskey.entities.UserLite;
	tail?: 'left' | 'none';
}>();

const hitokoto = shallowRef<Hitokoto | null>(null);
const canWrite = computed(() => $i != null && props.user.id === $i.id && $i.movedTo == null && isHitokotoAvailable.value);

let generation = 0;
let expiryTimer: number | null = null;

function set(value: Hitokoto | null): void {
	if (expiryTimer != null) window.clearTimeout(expiryTimer);
	expiryTimer = null;
	const rest = value == null ? 0 : value.expiresAt - Date.now();
	hitokoto.value = rest > 0 ? value : null;
	// 24 時間を過ぎたら、開いたままの画面からも消す
	if (rest > 0) expiryTimer = window.setTimeout(() => set(hitokoto.value), rest);
}

watch([() => props.user.id, hitokotoRevision], async () => {
	const current = ++generation;
	// 読み終わるまでは、一覧にある分を出す
	set(getHitokoto(props.user.id));
	const fetched = await fetchHitokoto(props.user.id);
	if (current === generation) set(fetched);
}, { immediate: true });

onUnmounted(() => {
	generation++;
	set(null);
});
</script>

<style lang="scss" module>
.root {
	font-size: 0.9em;
}
</style>
