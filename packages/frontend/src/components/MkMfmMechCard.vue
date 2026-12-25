<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- mech.5 の MFM（はり・モール円・トラス・座屈・FFT・不確かさ・ブリッジ・CAE）の共通の枠。読めないときは原文とエラーを出す（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="[$style.root, wide ? $style.wide : null]" @click.stop>
	<span v-if="error != null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i> {{ error }}
		<code :class="$style.source">{{ name != null ? `$[${name} ${source}]` : source }}</code>
	</span>
	<span v-else-if="seen === false" :class="$style.pending" :style="pendingHeight != null ? { minHeight: `${pendingHeight}px` } : undefined"></span>
	<template v-else>
		<span v-if="title" :class="$style.title">{{ title }}</span>
		<slot></slot>
	</template>
</span>
</template>

<script lang="ts" setup>
import { useTemplateRef, watch } from 'vue';
import { useSeenOnce } from '@/utility/mech-seen.js';

defineProps<{
	/** 関数の中身の原文（エラーのときに出す） */
	source: string;
	/** MFM の名前。渡すと、エラーのときに $[名前 原文] の形で出す */
	name?: string;
	error: string | null;
	title?: string;
	/** 図が大きいもの（CAE など）は幅を広く取る */
	wide?: boolean;
	/** 見えるまでの場所取りの高さ（px）。描いたあとの高さに近いほど、差し替わったときに周りが動かない */
	pendingHeight?: number;
}>();

/**
 * 見えてから計算する（mech.5 の D）。v-model:seen を渡すと、画面に近づくまで false のままにし、
 * 近づいたら true にする（一度 true にしたら戻さない）。false のあいだは中身の代わりに場所だけ取る
 */
const seen = defineModel<boolean>('seen');

const rootEl = useTemplateRef('rootEl');
const near = useSeenOnce(rootEl);
watch(near, (v) => {
	if (v && seen.value === false) seen.value = true;
}, { immediate: true });
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-direction: column;
	gap: 3px;
	vertical-align: middle;
	width: 22em;
	// 余白・枠・margin の分（26px）を引く。引かないと、狭い画面で親の幅から右にはみ出して切れる（$[…] のカードの部品で共通）
	max-width: calc(100% - 26px);
	margin: 4px 2px;
	padding: 6px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
	font-size: 95%;
}

.wide {
	width: 30em;
}

.title {
	font-size: 85%;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.pending {
	display: block;
	min-height: 140px;
}

.error {
	font-size: 90%;
	opacity: 0.8;
}

.source {
	margin-left: 0.5em;
	font-size: 90%;
	overflow-wrap: anywhere;
}
</style>
