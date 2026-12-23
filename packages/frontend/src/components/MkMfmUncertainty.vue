<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[uncertainty R=V/I V=5±0.01 I=0.1±0.001]: 不確かさの伝播（GUM の 1 次の式）で合成標準不確かさと寄与を出す（Mech-Misskey で追加。mech.5） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="uncertainty" :pendingHeight="110" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.r != null && view.p != null">
		<span :class="$style.result">{{ view.p.output }} = {{ fmt(view.r.value) }} ± {{ fmt(view.r.expanded, 2) }}<span :class="$style.k">{{ i18n.ts._mech._punct.open }}k = {{ fmt(view.p.k) }}{{ i18n.ts._mech._punct.close }}</span></span>
		<span :class="$style.info">
			<span>u<sub>c</sub> = {{ fmt(view.r.uc, 3) }}<template v-if="view.r.relative != null">{{ i18n.ts._mech._punct.open }}{{ fmt(view.r.relative * 100, 3) }} %{{ i18n.ts._mech._punct.close }}</template></span>
		</span>
		<span :class="$style.bars">
			<span v-for="c in view.r.contributions" :key="c.name" :class="$style.row">
				<span :class="$style.name">{{ c.name }}</span>
				<span :class="$style.track"><span :class="$style.bar" :style="{ width: `${c.share * 100}%` }"></span></span>
				<span :class="$style.share">{{ fmt(c.share * 100, 3) }} %</span>
			</span>
		</span>
		<span :class="$style.note">{{ i18n.ts._mech._uncertainty.note }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { UncertaintyError, combineUncertainty, parseUncertainty } from '@/utility/uncertainty.js';
import type { UncertaintyParams, UncertaintyResult } from '@/utility/uncertainty.js';
import { ExprError, fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（出力=式 入力=値±不確かさ … k=2） */
	source: string;
}>();

/** 画面に近づいてから計算する */
const seen = ref(false);

const view = computed((): { error: string | null; title: string; p: UncertaintyParams | null; r: UncertaintyResult | null } => {
	const p = parseUncertainty(props.source);
	if (p == null) return { error: i18n.ts._mech._uncertainty.invalid, title: '', p: null, r: null };
	try {
		const r = combineUncertainty(p);
		return { error: null, title: `${p.output} = ${p.expr}`, p, r };
	} catch (err) {
		if (err instanceof ExprError) return { error: i18n.ts._mech._uncertainty.invalidExpr, title: '', p: null, r: null };
		if (err instanceof UncertaintyError) return { error: i18n.ts._mech._uncertainty.edge, title: '', p: null, r: null };
		// 思わぬ失敗でもノートの表示を壊さない（原文を出す）
		return { error: i18n.ts._mech._uncertainty.invalid, title: '', p: null, r: null };
	}
});
</script>

<style module lang="scss">
.result {
	font-family: monospace;
	font-size: 110%;
}

.k {
	font-size: 80%;
	opacity: 0.7;
}

.info {
	font-size: 80%;
	font-family: monospace;
}

.bars {
	display: flex;
	flex-direction: column;
	gap: 2px;
	font-size: 80%;
}

.row {
	display: flex;
	align-items: center;
	gap: 6px;
}

.name {
	min-width: 3em;
	font-family: monospace;
}

.track {
	flex: 1;
	height: 0.7em;
	border-radius: 999px;
	background: var(--MI_THEME-divider);
	overflow: hidden;
}

.bar {
	display: block;
	height: 100%;
	background: var(--MI_THEME-accent);
}

.share {
	min-width: 4em;
	text-align: right;
	font-family: monospace;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
