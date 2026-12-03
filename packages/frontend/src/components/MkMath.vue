<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!--
	MFM の数式（Mech-Misskey で追加）。KaTeX は使うときだけ読み込む（MkMath.core.vue）。
	読み込みの間と、長すぎる式は、式の原文を <code> で出す。
-->
<template>
<Suspense v-if="formula.length <= MAX_LENGTH">
	<template #fallback>
		<code :class="[$style.fallback, { [$style.display]: display }]">{{ formula }}</code>
	</template>
	<XMath :formula="formula" :display="display"/>
</Suspense>
<code v-else :class="[$style.fallback, { [$style.display]: display }]">{{ formula }}</code>
</template>

<script lang="ts" setup>
import { defineAsyncComponent } from 'vue';

defineProps<{
	formula: string;
	display: boolean;
}>();

// KaTeX に渡す式の長さの上限（これを超えたら原文のまま）
const MAX_LENGTH = 2000;

const XMath = defineAsyncComponent(() => import('@/components/MkMath.core.vue'));
</script>

<style module lang="scss">
.fallback {
	font-family: Consolas, Monaco, Andale Mono, Ubuntu Mono, monospace;
	overflow-wrap: anywhere;
}

.display {
	display: block;
	margin: .5em 0;
}
</style>
