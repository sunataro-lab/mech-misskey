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
				<MkMechSketchFlow v-if="tab === 'flow'" :link="link" @leaveLink="leaveLink"/>
				<MkMechSketchStrength v-else/>
			</KeepAlive>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onActivated, ref, watch } from 'vue';
import MkMechSketchFlow from '@/components/MkMechSketchFlow.vue';
import MkMechSketchStrength from '@/components/MkMechSketchStrength.vue';
import MkTab from '@/components/MkTab.vue';
import { definePage } from '@/page.js';
import { mainRouter, useRouter } from '@/router.js';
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

const router = useRouter();
/** 開いているリンクの絵。直したら外す */
const link = ref(props.s);

/** 直したあとに読み込み直すと、リンクの絵に戻ってしまうので、アドレスから絵を外す。ページを作り直さないように、ルーターは通さない */
function leaveLink() {
	link.value = undefined;
	// ウィンドウで開いているときのアドレスは、下のページのもの
	if (router === mainRouter && window.location.pathname === '/mech-sketch') window.history.replaceState(window.history.state, '', '/mech-sketch');
}

// 同じページのまま、別の絵のリンクを開いたとき
watch(() => props.s, v => {
	link.value = v;
	if (v != null) tab.value = 'flow';
});

// 直したあとに残っていたページへ、同じリンクから開き直したとき
onActivated(() => {
	if (props.s != null && link.value == null) {
		link.value = props.s;
		tab.value = 'flow';
	}
});

definePage(() => ({
	title: i18n.ts._mech._sketch.title,
	icon: 'ti ti-scribble',
}));
</script>
