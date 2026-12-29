<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div v-if="meta" :class="$style.root">
	<template v-if="sceneFailed">
		<MkFeaturedPhotos :class="$style.bg"/>
		<div :class="$style.bgShade"></div>
	</template>
	<div :class="$style.logoWrapper">
		<div :class="$style.poweredBy">Powered by</div>
		<img :src="misskeysvg" :class="$style.misskey"/>
	</div>
	<div :class="$style.contents">
		<MkVisitorDashboard/>
	</div>
	<!-- 停止のボタンが Tab で最初にならないように、カードの後に置く -->
	<MkMechEntrance v-if="!sceneFailed" @fail="sceneFailed = true"/>
	<div v-if="instances && instances.length > 0" :class="$style.federation">
		<MkMarqueeText :duration="40">
			<MkA v-for="instance in instances" :key="instance.id" :class="$style.federationInstance" :to="`/instance-info/${instance.host}`" behavior="window">
				<!--<MkInstanceCardMini :instance="instance"/>-->
				<img v-if="instance.iconUrl" :class="$style.federationInstanceIcon" :src="getInstanceIcon(instance)" alt=""/>
				<span class="_monospace">{{ instance.host }}</span>
			</MkA>
		</MkMarqueeText>
	</div>
</div>
</template>

<script lang="ts" setup>
import { defineAsyncComponent, onErrorCaptured, ref } from 'vue';
import * as Misskey from 'misskey-js';
import MkMarqueeText from '@/components/MkMarqueeText.vue';
import MkFeaturedPhotos from '@/components/MkFeaturedPhotos.vue';
import misskeysvg from '/client-assets/misskey.svg';
import { misskeyApiGet } from '@/utility/misskey-api.js';
import MkVisitorDashboard from '@/components/MkVisitorDashboard.vue';
import { getProxiedImageUrl } from '@/utility/media-proxy.js';
import { instance as meta } from '@/instance.js';

// welcome.timeline.vue と welcome.timeline.note.vue は使っていないが、本家の変更を取り込みやすいように残している（Mech-Misskey）

// 歯車の場面（Mech-Misskey で追加）。読み込めなかったときと、途中で例外が出たときだけ、背景の画像を出す
const sceneFailed = ref(false);
const MkMechEntrance = defineAsyncComponent({
	loader: () => import('@/components/MkMechEntrance.vue'),
	suspensible: false, // 届くのを待たずに、登録のカードを出す
	onError: (_err, _retry, fail) => {
		sceneFailed.value = true;
		fail();
	},
});

onErrorCaptured((err, target) => {
	for (let i = target?.$ ?? null; i != null; i = i.parent) {
		if (i.type !== MkMechEntrance) continue;
		console.error(err);
		sceneFailed.value = true;
		return false;
	}
	return true; // 場面の外（カードなど）の例外は、いつもどおりに扱う
});

const instances = ref<Misskey.entities.FederationInstance[]>();

function getInstanceIcon(instance: Misskey.entities.FederationInstance): string {
	if (!instance.iconUrl) {
		return '';
	}

	return getProxiedImageUrl(instance.iconUrl, 'preview');
}

misskeyApiGet('federation/instances', {
	sort: '+pubSub',
	limit: 20,
	blocked: false,
}).then(_instances => {
	instances.value = _instances;
});
</script>

<style lang="scss" module>
.root {
	position: relative; // 歯車の帯（狭い画面）を、カードと一緒にスクロールさせる
	isolation: isolate; // 場面（z-index: -1）を、この地の色より手前に出す
	height: 100cqh;
	overflow: auto;
	overscroll-behavior: contain;
	background: #142a62; // 空が出るまでの間も、白いロゴを読めるようにする
}

.bg {
	position: fixed;
	top: 0;
	right: 0;
	width: 100vw;
	height: 100vh;
	// 固定レイヤがホイール操作を奪い、コンテンツ列以外の上でページをスクロールできなくなるのを防ぐ (issue #17680)
	pointer-events: none;
}

.bgShade {
	position: fixed;
	inset: 0;
	background: linear-gradient(180deg, rgb(0 0 0 / 0.6) 0, rgb(0 0 0 / 0.6) 100px, transparent 240px); // 白いロゴを読めるようにする
	pointer-events: none;
}

.logoWrapper {
	position: fixed;
	top: 36px;
	left: 36px;
	flex: auto;
	color: #fff;
	user-select: none;
	pointer-events: none;
}

.poweredBy {
	margin-bottom: 2px;
}

.misskey {
	width: 120px;

	@media (max-width: 450px) {
		width: 100px;
	}
}

.contents {
	position: relative;
	width: min(430px, calc(100% - 32px));
	margin-left: 128px;
	padding: 100px 0 100px 0;

	@media (max-width: 1200px) {
		margin: auto;
	}
}

.federation {
	position: fixed;
	bottom: 16px;
	left: 0;
	right: 0;
	margin: auto;
	background: color(from var(--MI_THEME-panel) srgb r g b / 0.5);
	-webkit-backdrop-filter: var(--MI-blur, blur(15px));
	backdrop-filter: var(--MI-blur, blur(15px));
	border-radius: 999px;
	overflow: clip;
	width: 800px;
	padding: 8px 0;

	@media (max-width: 900px) {
		display: none;
	}
}

.federationInstance {
	display: inline-flex;
	align-items: center;
	vertical-align: bottom;
	padding: 6px 12px 6px 6px;
	margin: 0 10px 0 0;
	background: var(--MI_THEME-panel);
	border-radius: 999px;
}

.federationInstanceIcon {
	display: inline-block;
	width: 20px;
	height: 20px;
	margin-right: 5px;
	border-radius: 999px;
}
</style>
