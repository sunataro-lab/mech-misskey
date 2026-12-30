<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モデレーターが、範囲によらずひとことを見て、消す所（Mech-Misskey で追加）。折りたたみの中に置き、開いたときに読む -->
<template>
<div class="_gaps_s">
	<MkLoading v-if="state === 'loading'"/>
	<MkError v-else-if="state === 'failed'" @retry="load"/>
	<div v-else-if="hitokoto == null">{{ i18n.ts._mech._hitokoto.none }}</div>
	<template v-else>
		<XHitokoto :user="user" :hitokoto="hitokoto" hideActions/>
		<div><MkButton danger inline @click="remove"><i class="ti ti-trash"></i> {{ i18n.ts._mech._hitokoto.moderatorDelete }}</MkButton></div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { onMounted, ref, shallowRef } from 'vue';
import type * as Misskey from 'misskey-js';
import type { Hitokoto } from '@/utility/mech-hitokoto.js';
import MkButton from '@/components/MkButton.vue';
import XHitokoto from '@/components/MkMechHitokoto.vue';
import { discardHitokoto, fetchHitokotoAsModerator } from '@/utility/mech-hitokoto.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const props = defineProps<{
	user: Misskey.entities.UserLite;
}>();

const state = ref<'loading' | 'loaded' | 'failed'>('loading');
const hitokoto = shallowRef<Hitokoto | null>(null);

async function load(): Promise<void> {
	state.value = 'loading';
	try {
		hitokoto.value = await fetchHitokotoAsModerator(props.user.id);
		state.value = 'loaded';
	} catch {
		state.value = 'failed';
	}
}

async function remove(): Promise<void> {
	const { canceled } = await os.confirm({
		type: 'warning',
		text: i18n.ts._mech._hitokoto.moderatorDeleteConfirm,
	});
	if (canceled) return;
	try {
		await os.promiseDialog(misskeyApi('admin/mech/hitokoto/delete', { userId: props.user.id }), null, () => {
			os.alert({ type: 'error', text: i18n.ts._mech._hitokoto.failed });
		});
	} catch {
		return;
	}
	discardHitokoto(props.user.id);
	await load();
}

onMounted(load);
</script>
