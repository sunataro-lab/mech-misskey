<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の数式を KaTeX で描く（Mech-Misskey で追加。MkMath.vue から遅延読み込みされる） -->
<template>
<div v-if="display" ref="el" :class="$style.display" class="_selectable"></div>
<span v-else ref="el" :class="$style.inline"></span>
</template>

<script lang="ts" setup>
import { onMounted, useTemplateRef, watch } from 'vue';
import katex from 'katex';
import 'katex/dist/katex.min.css';

const props = defineProps<{
	formula: string;
	display: boolean;
}>();

const el = useTemplateRef('el');

function render() {
	if (el.value == null) return;
	try {
		katex.render(props.formula, el.value, {
			displayMode: props.display,
			output: 'htmlAndMathml',
			// 誤りは例外にせず、式の原文を赤字で出す
			throwOnError: false,
			// \href・\url・\includegraphics・\html… は使わせない
			trust: false,
			strict: 'ignore',
			// \rule{500em}{500em} などで画面を埋めさせない
			maxSize: 10,
			maxExpand: 1000,
			// ノードごとに新しくする（\gdef が他のノートに漏れないように）
			macros: {},
		});
	} catch {
		// throwOnError: false でも、設定の誤りなどでは投げうる。原文に戻す
		el.value.textContent = props.formula;
	}
}

onMounted(render);
watch(() => [props.formula, props.display], render, { flush: 'post' });
</script>

<style module lang="scss">
.display {
	display: block;
	max-width: 100%;
	overflow-x: auto;
	overflow-y: hidden;

	// KaTeX の .katex-display の上下の余白を詰める
	:global(.katex-display) {
		margin: .5em 0;
	}
}

// 文中の長い式は、ノートの幅からはみ出さずにその場で横に送れるようにする（mech.5 の D。mech.1 の要修正）
.inline {
	display: inline-block;
	max-width: 100%;
	overflow-x: auto;
	overflow-y: hidden;
	vertical-align: middle;
}
</style>
