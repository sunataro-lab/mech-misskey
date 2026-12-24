<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[pzmap (s+1)/(s^2+2s+10)]: 伝達関数の極（×）と零点（○）を複素平面に並べる（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="$style.root">
	<span v-if="!seen" :class="$style.pending"></span>
	<span v-else-if="view.error != null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i> {{ view.error }}
		<code :class="$style.source">{{ source }}</code>
	</span>
	<template v-else-if="view.result != null">
		<span :class="$style.title">G(s) = {{ view.tfText }}</span>
		<MkMfmComplexPlane
			:bounds="view.result.bounds"
			:series="[]"
			:markers="view.markers"
			:shadeLeft="true"
			:ariaLabel="`${i18n.ts._mech._pzmap.poles} / ${i18n.ts._mech._pzmap.zeros}: G(s) = ${view.tfText}`"
		/>
		<span :class="$style.legend">{{ i18n.ts._mech._pzmap.legend }}</span>
		<span :class="$style.info">
			<span :class="$style.head">{{ i18n.ts._mech._pzmap.poles }}</span>
			<span v-for="(e, i) in view.result.poleGroups" :key="`p${i}`" :class="$style.entry">
				<span :class="$style.num">{{ formatRoot(e) }}</span>
				<span v-if="e.count > (e.im === 0 ? 1 : 2)" :class="$style.sub">{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._pzmap.multiple({ n: e.im === 0 ? e.count : e.count / 2 }) }}{{ i18n.ts._mech._punct.close }}</span>
				<span v-if="e.zeta != null && e.wn != null" :class="$style.sub">ζ = {{ formatNumber(e.zeta) }}, ωn = {{ formatNumber(e.wn) }} rad/s</span>
			</span>
			<span v-if="view.result.poleGroups.length === 0" :class="$style.sub">{{ i18n.ts._mech._control.none }}</span>
			<span :class="$style.head">{{ i18n.ts._mech._pzmap.zeros }}</span>
			<span v-for="(e, i) in view.result.zeroGroups" :key="`z${i}`" :class="$style.entry">
				<span :class="$style.num">{{ formatRoot(e) }}</span>
				<span v-if="e.count > (e.im === 0 ? 1 : 2)" :class="$style.sub">{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._pzmap.multiple({ n: e.im === 0 ? e.count : e.count / 2 }) }}{{ i18n.ts._mech._punct.close }}</span>
			</span>
			<span v-if="view.result.zeroGroups.length === 0" :class="$style.sub">{{ i18n.ts._mech._control.none }}</span>
			<span :class="view.result.stability === 'stable' ? $style.ok : view.result.stability === 'marginal' ? $style.warn : $style.ng">
				{{ view.result.stability === 'stable' ? i18n.ts._mech._pzmap.stable : view.result.stability === 'marginal' ? i18n.ts._mech._pzmap.marginal : view.result.poleGroups.some(g => g.side === 'right') ? i18n.ts._mech._pzmap.unstable : i18n.ts._mech._pzmap.unstableAxis }}
			</span>
		</span>
	</template>
</span>
</template>

<script lang="ts" setup>
import { computed, useTemplateRef } from 'vue';
import type { Complex } from '@/utility/control.js';
import type { PzResult } from '@/utility/control-complex.js';
import MkMfmComplexPlane from '@/components/MkMfmComplexPlane.vue';
import { formatNumber, parseTransferFunction } from '@/utility/control.js';
import { formatRoot, poleZero } from '@/utility/control-complex.js';
import { controlErrorMessage, formatTf } from '@/utility/control-view.js';
import { useSeenOnce } from '@/utility/mech-seen.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（伝達関数の式） */
	source: string;
}>();

// 見えてから計算する（タイムラインに並んでも、画面の外のものは解かない）
const rootEl = useTemplateRef('rootEl');
const seen = useSeenOnce(rootEl);

const view = computed<{ error: string | null; tfText: string; result: PzResult | null; markers: { p: Complex; shape: 'x' | 'o' }[] }>(() => {
	try {
		const tf = parseTransferFunction(props.source.trim());
		const result = poleZero(tf);
		const markers = [
			...result.zeros.map(p => ({ p, shape: 'o' as const })),
			...result.poles.map(p => ({ p, shape: 'x' as const })),
		];
		return { error: null, tfText: formatTf(tf), result, markers };
	} catch (err) {
		return { error: controlErrorMessage(err), tfText: '', result: null, markers: [] };
	}
});
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-direction: column;
	gap: 2px;
	vertical-align: middle;
	width: 22em;
	max-width: calc(100% - 26px);
	margin: 4px 2px;
	padding: 6px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
}

.title {
	font-size: 85%;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.legend {
	font-size: 75%;
	opacity: 0.7;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.9;
}

.head {
	margin-top: 2px;
	font-weight: bold;
	opacity: 0.8;
}

.entry {
	display: flex;
	flex-wrap: wrap;
	gap: 0 0.6em;
	padding-left: 0.8em;
}

.num {
	font-family: monospace;
}

.sub {
	opacity: 0.75;
}

.ok {
	color: var(--MI_THEME-success);
}

.ng {
	color: var(--MI_THEME-error);
}

.warn {
	color: var(--MI_THEME-warn);
}

.pending {
	display: block;
	min-height: 330px;
}

.error {
	font-size: 90%;
	opacity: 0.8;
}

.source {
	margin-left: 0.5em;
	font-size: 90%;
}
</style>
