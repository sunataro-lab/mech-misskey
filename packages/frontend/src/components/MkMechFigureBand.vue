<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 本文の図から作った画像の帯（Mech-Misskey で追加。2026.12.0-mech.9）。同じ図が本文に出ているので、画像は押すまで小さく出す -->
<template>
<div :class="{ [$style.opened]: opened }">
	<button class="_button" :class="$style.bar" type="button" :aria-expanded="opened" @keydown.enter.stop @click.stop="opened = !opened">
		<i class="ti ti-photo" :class="$style.icon"></i>
		<span :class="$style.body">
			<span>{{ i18n.tsx._mech._figureAttach.band({ n: files.length }) }}</span>
			<!-- 図と関係のない画像が、開くまで分からないことのないように出しておく -->
			<span v-if="!opened" :class="$style.thumbnails">
				<span v-for="file in files" :key="file.id" :class="$style.thumbnail">
					<i v-if="shouldHideFileByDefault(file)" class="ti ti-eye-off"></i>
					<img v-else :class="$style.image" :src="file.thumbnailUrl ?? file.url" alt="" loading="lazy" decoding="async">
				</span>
			</span>
		</span>
		<i :class="opened ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i>
	</button>
	<MkMediaList v-if="opened" :mediaList="files" :user="user" :raw="raw"/>
</div>
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import type * as Misskey from 'misskey-js';
import MkMediaList from '@/components/MkMediaList.vue';
import { shouldHideFileByDefault } from '@/utility/sensitive-file.js';
import { i18n } from '@/i18n.js';

defineProps<{
	files: Misskey.entities.DriveFile[];
	user?: Misskey.entities.User | null;
	raw?: boolean;
}>();

const opened = ref(false);
</script>

<style lang="scss" module>
// 下にほかの添付が続いても、くっつかないようにする
.opened {
	margin-bottom: 8px;
}

.bar {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	margin-top: 4px;
	padding: 8px 12px;
	border-radius: 4px;
	font-size: 12px;
	text-align: left;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.icon {
	font-size: 1.6em;
}

.body {
	display: flex;
	flex: 1;
	flex-direction: column;
	gap: 6px;
	min-width: 0;
}

.thumbnails {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.thumbnail {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 88px;
	height: 66px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 4px;
	overflow: clip;
	font-size: 1.6em;
}

.image {
	width: 100%;
	height: 100%;
	object-fit: contain;
	// 図の画像の地は、どのテーマでも白
	background: #fff;
}
</style>
