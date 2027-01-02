<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 描いて試すページ（Mech-Misskey で追加）。描いた形の強度試験と、描いた絵のまわりの流れの 2 つのタブ。?s=… は共有された風洞の絵。計算は押してから画面の Web Worker だけで行い、サーバーには送らない -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<MkTab v-model="tab" :tabs="tabs"/>
			<!-- タブを替えても、描いた絵を残す -->
			<KeepAlive>
				<MkMechSketchFlow v-if="tab === 'flow'" :link="s"/>
				<MkMechSketchStrength v-else/>
			</KeepAlive>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import MkMechSketchFlow from '@/components/MkMechSketchFlow.vue';
import MkMechSketchStrength from '@/components/MkMechSketchStrength.vue';
import MkTab from '@/components/MkTab.vue';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 共有された風洞の絵（utility/sketch-link.ts の文字） */
	s?: string;
}>();

type Tab = 'strength' | 'flow';

const tab = ref<Tab>(props.s != null ? 'flow' : 'strength');
const tabs = computed(() => [
	{ key: 'strength' as const, icon: 'ti ti-chart-dots-3', label: i18n.ts._mech._sketch.tabStrength },
	{ key: 'flow' as const, icon: 'ti ti-wind', label: i18n.ts._mech._sketch.tabFlow },
]);

watch(() => props.s, v => {
	if (v != null) tab.value = 'flow';
});

definePage(() => ({
	title: i18n.ts._mech._sketch.title,
	icon: 'ti ti-scribble',
}));
</script>
