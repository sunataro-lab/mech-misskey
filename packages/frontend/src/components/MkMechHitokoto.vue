<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ひとことの吹き出し（Mech-Misskey で追加）。絵文字のほかは、書いたままの文字で出す -->
<template>
<MkFukidashi :tail="tail" :class="$style.root" accented>
	<div :class="[$style.text, { _selectable: !hideActions }]"><Mfm :text="hitokoto.text" :plain="true" :author="user"/></div>
	<div :class="$style.footer">
		<span v-if="hitokoto.visibility === 'followers'"><i class="ti ti-lock" aria-hidden="true"></i> {{ i18n.ts._mech._hitokoto.followersOnly }}</span>
		<MkTime :time="hitokoto.writtenAt"/>
		<template v-if="!hideActions">
			<button v-if="isMe" class="_textButton" type="button" @click="openHitokotoEditor(hitokoto)">{{ i18n.ts.edit }}</button>
		</template>
	</div>
</MkFukidashi>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type * as Misskey from 'misskey-js';
import type { Hitokoto } from '@/utility/mech-hitokoto.js';
import MkFukidashi from '@/components/MkFukidashi.vue';
import { openHitokotoEditor } from '@/utility/mech-hitokoto-dialogs.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';

const props = withDefaults(defineProps<{
	user: Misskey.entities.UserLite;
	hitokoto: Hitokoto;
	tail?: 'left' | 'none';
	/** ボタンを出さない */
	hideActions?: boolean;
}>(), {
	tail: 'none',
	hideActions: false,
});

const isMe = computed(() => $i != null && props.user.id === $i.id);
</script>

<style lang="scss" module>
.root {
	--fukidashi-radius: 16px;
	max-width: 100%;
	text-align: left;
}

.text {
	overflow: clip;
	overflow-wrap: anywhere;
	line-height: 1.5;
}

.footer {
	display: flex;
	flex-wrap: wrap;
	gap: 2px 10px;
	margin-top: 2px;
	font-size: 0.8em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}
</style>
