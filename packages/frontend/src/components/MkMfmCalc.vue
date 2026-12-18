<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[calc F=12 kN; len=2.5 m; F*len to=kN·m]: 単位つきの電卓。行ごとに値と単位を出す（Mech-Misskey で追加。mech.12） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="calc" :pendingHeight="pendingHeight" :error="seen ? view.error : null">
	<template v-if="view.r != null">
		<span :class="$style.rows">
			<span v-for="(l, i) in view.r.lines" :key="i" :class="[$style.row, i === view.r.lines.length - 1 ? $style.last : null]">
				<span :class="$style.left">{{ l.name ?? l.expr }}</span>
				<span :class="$style.right">= {{ l.value }}<template v-if="l.unit !== ''">&nbsp;{{ l.unit }}</template></span>
			</span>
		</span>
		<span v-for="(n, i) in view.notes" :key="i" :class="[$style.note, n.warn ? $style.warn : null]">
			<i v-if="n.warn" class="ti ti-alert-triangle"></i> {{ n.text }}
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { CALC_MAX_LENGTH, CALC_MAX_LINES, CalcError, runCalc } from '@/utility/mech-calc.js';
import type { CalcResult } from '@/utility/mech-calc.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（; か改行で区切った式。名前=式 は代入、to= で結果の単位） */
	source: string;
}>();

// 見えてから計算する。場所取りの高さは行の数から見積もる（長い原文は数えない）
const seen = ref(false);
const pendingHeight = computed(() => {
	if (props.source.length > CALC_MAX_LENGTH) return undefined;
	const n = Math.min(CALC_MAX_LINES, props.source.split(/[;\n]/).length);
	return 16 + n * 22;
});

function message(err: CalcError): string {
	const c = i18n.ts._mech._calc;
	const t = i18n.tsx._mech._calc;
	let text: string;
	switch (err.code) {
		case 'tooLong': text = t.tooLong({ max: CALC_MAX_LENGTH, lines: CALC_MAX_LINES }); break;
		case 'unknownName': text = t.unknownName({ name: err.detail }); break;
		case 'unknownUnit': text = t.unknownUnit({ unit: err.detail }); break;
		case 'reserved': text = t.reserved({ name: err.detail }); break;
		case 'dimAdd': text = t.dimAdd({ dims: err.detail }); break;
		case 'dimFunc': text = t.dimFunc({ name: err.detail }); break;
		case 'dimPow': text = c.dimPow; break;
		case 'dimTo': text = t.dimTo({ dims: err.detail }); break;
		case 'range': text = c.range; break;
		default: text = c.syntax; break;
	}
	return err.line > 0 ? `${t.line({ n: err.line })}: ${text}` : text;
}

const view = computed((): { error: string | null; r: CalcResult | null; notes: { text: string; warn: boolean }[] } => {
	if (!seen.value) return { error: null, r: null, notes: [] };
	try {
		const r = runCalc(props.source);
		const c = i18n.ts._mech._calc;
		const notes: { text: string; warn: boolean }[] = [];
		if (r.hzAngle) notes.push({ text: c.hzAngle, warn: true });
		else if (r.flags.angle) notes.push({ text: c.angle, warn: false });
		if (r.flags.hz && !r.hzAngle) notes.push({ text: c.hz, warn: false });
		if (r.flags.tempOffset) notes.push({ text: c.temperature, warn: false });
		return { error: null, r, notes };
	} catch (err) {
		if (err instanceof CalcError) return { error: message(err), r: null, notes: [] };
		// 思わぬ失敗でもノートの表示を壊さない（原文を出す）
		return { error: i18n.ts._mech._calc.syntax, r: null, notes: [] };
	}
});
</script>

<style module lang="scss">
.rows {
	display: grid;
	grid-template-columns: minmax(0, auto) minmax(0, 1fr);
	gap: 1px 0.6em;
	font-family: monospace;
	font-size: 90%;
}

.row {
	display: contents;
}

.left {
	opacity: 0.75;
	overflow-wrap: anywhere;
}

.right {
	font-variant-numeric: tabular-nums;
	overflow-wrap: anywhere;
}

.last .right {
	font-weight: bold;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}

.warn {
	color: var(--MI_THEME-warn);
	opacity: 1;
}
</style>
