<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 本文を直したために古くなった図の画像の知らせ（Mech-Misskey で追加。2026.12.0-mech.9）。投稿欄の添付の下に出す -->
<template>
<div :class="$style.root" role="status">
	<i class="ti ti-alert-triangle"></i>
	<div :class="$style.body">
		<div>{{ i18n.tsx._mech._figureAttach.staleNote({ n: files.length }) }}</div>
		<div :class="$style.files">
			<MkDriveFileThumbnail v-for="file in files" :key="file.id" :class="$style.thumbnail" :file="file" fit="contain" :title="file.comment ?? file.name"/>
		</div>
	</div>
	<MkButton small rounded @click="emit('redo')">{{ i18n.ts._mech._figureAttach.redo }}</MkButton>
</div>
</template>

<script lang="ts" setup>
import type * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkDriveFileThumbnail from '@/components/MkDriveFileThumbnail.vue';
import { i18n } from '@/i18n.js';

defineProps<{
	files: Misskey.entities.DriveFile[];
}>();

const emit = defineEmits<{
	(ev: 'redo'): void;
}>();
</script>

<style lang="scss" module>
.root {
	display: flex;
	align-items: center;
	gap: 10px;
	margin: 8px 16px;
	padding: 10px 12px;
	border-radius: var(--MI-radius);
	font-size: 90%;
	background: var(--MI_THEME-infoWarnBg);
	color: var(--MI_THEME-infoWarnFg);
}

.body {
	flex: 1;
	min-width: 0;
}

.files {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-top: 6px;
}

.thumbnail {
	width: 48px;
	height: 36px;
	border-radius: 4px;
	overflow: clip;
}
</style>
