<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 投稿フォームの設定の足し（Mech-Misskey で追加。mech.11）。本家の設定のページには、この部品を 1 行で置く -->
<template>
<MkSwitch v-model="captionPrompt">
	<template #label>{{ i18n.ts._mech._captionPrompt.setting }}</template>
	<template #caption>{{ i18n.ts._mech._captionPrompt.settingCaption }}</template>
</MkSwitch>
<MkSwitch v-model="catchup">
	<template #label>{{ i18n.ts._mech._catchup.setting }}</template>
	<template #caption>{{ i18n.ts._mech._catchup.settingCaption }}</template>
</MkSwitch>
</template>

<script lang="ts" setup>
import { ref, watch } from 'vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { captionPromptEnabled, setCaptionPromptEnabled } from '@/utility/mech-caption-prompt.js';
import { catchupEnabled, setCatchupEnabled } from '@/utility/mech-catchup.js';
import { i18n } from '@/i18n.js';

const captionPrompt = ref(captionPromptEnabled());
watch(captionPrompt, v => setCaptionPromptEnabled(v));

const catchup = ref(catchupEnabled());
watch(catchup, v => setCatchupEnabled(v));
</script>
