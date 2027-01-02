<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- モデルロケットを設計して打ち上げるゲーム（Mech-Misskey で追加）。?r=… は共有された設計。計算は画面だけで、サーバーには記録を送らない（記録はノートで共有する） -->
<!-- ほかのゲームと同じく、上の見出しの帯は出さない（ロゴが題名を兼ねる） -->
<template>
<div class="_spacer" style="--MI_SPACER-w: 800px;">
	<div class="_gaps">
		<MkMechModelRocketLogo/>
		<MkMechModelRocketGame :link="link" @leaveLink="leaveLink"/>
	</div>
</div>
</template>

<script lang="ts" setup>
import { onActivated, ref, watch } from 'vue';
import MkMechModelRocketGame from '@/components/MkMechModelRocketGame.vue';
import MkMechModelRocketLogo from '@/components/MkMechModelRocketLogo.vue';
import { definePage } from '@/page.js';
import { mainRouter, useRouter } from '@/router.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 共有された設計（utility/model-rocket-link.ts の文字） */
	r?: string;
}>();

const router = useRouter();
/** 開いているリンクの設計。直したら外す */
const link = ref(props.r);

/** 直したあとに読み込み直すと、リンクの機体に戻ってしまうので、アドレスから設計を外す。ページを作り直さないように、ルーターは通さない */
function leaveLink() {
	link.value = undefined;
	// ウィンドウで開いているときのアドレスは、下のページのもの
	if (router === mainRouter && window.location.pathname === '/mech-rocket') window.history.replaceState(window.history.state, '', '/mech-rocket');
}

// 同じページのまま、別の設計のリンクを開いたとき
watch(() => props.r, (v) => {
	link.value = v;
});

// 直したあとに残っていたページへ、同じリンクから開き直したとき
onActivated(() => {
	if (props.r != null && link.value == null) link.value = props.r;
});

definePage(() => ({
	title: i18n.ts._mech._modelRocket.title,
	icon: 'ti ti-arrow-big-up-lines',
}));
</script>
