<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- グライダーの滑空のゲーム（Mech-Misskey で追加）。NACA 4 桁の翼で飛ばす・自分の翼で飛ばす、の 2 つのタブ。?wing=… は共有された自分の翼の設計。計算は画面だけで、サーバーには記録を送らない（記録はノートで共有する） -->
<!-- 泡のゲームと同じく、上の見出しの帯は出さない（ロゴが題名を兼ねる） -->
<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div class="_gaps">
		<MkMechGliderLogo/>
		<MkTab v-model="tab" :tabs="tabs"/>
		<!-- タブを替えても、飛んでいる途中とこれまでの記録を残す -->
		<KeepAlive>
			<MkMechWingGame v-if="tab === 'wing'" :link="link" @leaveLink="leaveLink"/>
			<MkMechGliderNaca v-else/>
		</KeepAlive>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onActivated, ref, watch } from 'vue';
import MkTab from '@/components/MkTab.vue';
import MkMechGliderLogo from '@/components/MkMechGliderLogo.vue';
import MkMechGliderNaca from '@/components/MkMechGliderNaca.vue';
import MkMechWingGame from '@/components/MkMechWingGame.vue';
import { definePage } from '@/page.js';
import { mainRouter, useRouter } from '@/router.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 共有された自分の翼の設計（utility/wing-link.ts の文字） */
	wing?: string;
}>();

const tab = ref<'naca' | 'wing'>(props.wing != null ? 'wing' : 'naca');
const tabs = computed(() => [
	{ key: 'naca' as const, icon: 'ti ti-plane-tilt', label: i18n.ts._mech._wing.tabNaca },
	{ key: 'wing' as const, icon: 'ti ti-vector-bezier-2', label: i18n.ts._mech._wing.tabWing },
]);

const router = useRouter();
/** 開いているリンクの設計。直したら外す */
const link = ref(props.wing);

/** 直したあとに読み込み直すと、リンクの翼に戻ってしまうので、アドレスから設計を外す。ページを作り直さないように、ルーターは通さない */
function leaveLink() {
	link.value = undefined;
	// ウィンドウで開いているときのアドレスは、下のページのもの
	if (router === mainRouter && window.location.pathname === '/mech-glider') window.history.replaceState(window.history.state, '', '/mech-glider');
}

// 同じページのまま、別の設計のリンクを開いたとき
watch(() => props.wing, (v) => {
	link.value = v;
	if (v != null) tab.value = 'wing';
});

// 直したあとで、残っていたページを同じリンクから開き直したとき
onActivated(() => {
	if (props.wing == null || link.value != null) return;
	link.value = props.wing;
	tab.value = 'wing';
});

definePage(() => ({
	title: i18n.ts._mech._glider.title,
	icon: 'ti ti-plane-tilt',
}));
</script>
