<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- タイムラインの上のひとことの一覧（Mech-Misskey で追加）。自分とフォロー中の人を横 1 列に並べる。読んでいる所がずれないよう、いちばん上にいるときに出す -->
<template>
<div ref="root">
	<section v-if="placed && (showMine || followingHitokotos.length > 0)" :class="$style.section" :aria-label="i18n.ts._mech._hitokoto.title">
		<ul :class="$style.list" @wheel="onWheel">
			<li v-if="showMine" :class="$style.item">
				<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="openHitokotoEditor(myHitokoto)">
					<MkAvatar :class="$style.avatar" :user="$i" noHitokoto/>
					<span :class="[$style.bubble, $style.mine]">
						<span v-if="myHitokoto != null" :class="$style.text"><Mfm :text="myHitokoto.text" :plain="true" :author="$i"/></span>
						<span v-else :class="$style.text"><i class="ti ti-pencil" aria-hidden="true"></i> {{ i18n.ts._mech._hitokoto.write }}</span>
					</span>
					<span v-if="myHitokoto != null" :class="$style.srOnly">{{ i18n.ts.edit }}</span>
				</button>
			</li>
			<li v-for="item in followingHitokotos" :key="item.user.id" :class="$style.item">
				<button class="_button" :class="$style.button" type="button" aria-haspopup="menu" @keydown.enter.stop @click="openMenu(item, $event)">
					<MkAvatar :class="$style.avatar" :user="item.user" noHitokoto/>
					<span :class="$style.bubble">
						<MkUserName :class="$style.name" :user="item.user" :nowrap="true"/>
						<span :class="$style.text"><Mfm :text="item.text" :plain="true" :author="item.user"/></span>
					</span>
				</button>
			</li>
		</ul>
	</section>
</div>
</template>

<script lang="ts" setup>
import { computed, onActivated, onMounted, onUnmounted, ref, useTemplateRef } from 'vue';
import { onScrollTop } from '@@/js/scroll.js';
import { userPage } from '@@/js/user.js';
import type { MenuItem } from '@/types/menu.js';
import type { HitokotoItem } from '@/utility/mech-hitokoto.js';
import XHitokoto from '@/components/MkMechHitokoto.vue';
import { followingHitokotos, myHitokoto } from '@/utility/mech-hitokoto.js';
import { openHitokotoEditor } from '@/utility/mech-hitokoto-dialogs.js';
import { i18n } from '@/i18n.js';
import { ensureSignin } from '@/i.js';
import * as os from '@/os.js';

const $i = ensureSignin();

/** 自分の分か、書く入口を出すか */
const showMine = computed(() => myHitokoto.value != null || $i.movedTo == null);

function openMenu(item: HitokotoItem, ev: PointerEvent): void {
	const menu: MenuItem[] = [{
		type: 'component',
		component: XHitokoto,
		props: { user: item.user, hitokoto: item, hideActions: true },
	}, { type: 'divider' }, {
		type: 'link',
		icon: 'ti ti-user',
		text: i18n.ts.profile,
		to: userPage(item.user),
	}];
	os.popupMenu(menu, ev.currentTarget ?? ev.target);
}

// ホイールで横に動かす。端まで来たら、ページのほうを動かす
function onWheel(ev: WheelEvent): void {
	if (ev.deltaY === 0 || ev.deltaX !== 0) return;
	const list = ev.currentTarget as HTMLElement;
	const before = list.scrollLeft;
	list.scrollBy({ left: ev.deltaY, behavior: 'instant' });
	if (list.scrollLeft === before) return;
	ev.preventDefault();
	ev.stopPropagation();
}

// 下へ読み進めているときに上に差し込むと読んでいる所がずれるので、上に戻るまで待つ
const root = useTemplateRef('root');
const placed = ref(false);
let removeListener: (() => void) | null = null;

function placeAtTop(): void {
	removeListener?.();
	removeListener = null;
	if (placed.value || root.value == null || !root.value.isConnected) return;
	removeListener = onScrollTop(root.value, visible => {
		if (visible) placed.value = true;
	}, 1, true);
}

onMounted(placeAtTop);
onActivated(placeAtTop);
onUnmounted(() => removeListener?.());
</script>

<style lang="scss" module>
.section {
	margin-bottom: var(--MI-margin);
}

.list {
	display: flex;
	gap: 8px;
	// 猫耳とアイコンの飾りは、アイコンの大きさの半分まで外に出る。切れないように内側を空け、その分を外側の余白から取る
	margin: calc(var(--MI-margin) * -1);
	padding: 19px;
	overflow-x: auto;
	overflow-y: hidden;
	scrollbar-width: none;
	list-style: none;
}

.item {
	flex-shrink: 0;
	max-width: min(260px, 80%);
}

.button {
	position: relative;
	display: flex;
	align-items: center;
	gap: 6px;
	width: 100%;
	border-radius: 16px;
	text-align: left;

	&:focus-visible {
		outline: solid 2px var(--MI_THEME-focus);
	}
}

.avatar {
	flex-shrink: 0;
	width: 38px;
	height: 38px;
	pointer-events: none;
}

.bubble {
	display: flex;
	flex-direction: column;
	justify-content: center;
	min-width: 0;
	min-height: 38px;
	padding: 4px 12px;
	box-sizing: border-box;
	background: var(--MI_THEME-panel);
	border-radius: 4px 16px 16px;
	font-size: 0.85em;
	line-height: 1.35;
}

.button:hover > .bubble {
	background: var(--MI_THEME-panelHighlight);
}

.mine {
	background: color-mix(in srgb, var(--MI_THEME-accent), var(--MI_THEME-panel) 85%);
}

.name {
	overflow: hidden;
	text-overflow: ellipsis;
	font-size: 0.9em;
	opacity: 0.75;
}

.text {
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}

.srOnly {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}
</style>
