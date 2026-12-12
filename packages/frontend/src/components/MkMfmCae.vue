<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[cae plate-hole w=200 h=100 r=10 load=10kN]: 決まった形の 2 次元 CAE。押したときだけ Web Worker で解く（Mech-Misskey で追加。mech.5） -->
<template>
<MkMfmMechCard :source="source" name="cae" :error="parsed == null ? i18n.ts._mech._cae.invalid : null" :title="title" wide>
	<template v-if="parsed != null">
		<span :class="$style.dims">{{ dimsText }}</span>
		<MkCaePanel :model="parsed.model" :analysis="parsed.analysis" :initialShow="parsed.show" :ariaLabel="title"/>
		<MkA :class="$style.link" :to="`/mech-cae?mfm=${encodeURIComponent(source)}`"><i class="ti ti-edit"></i> {{ i18n.ts._mech._cae.openEditor }}</MkA>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkCaePanel from '@/components/MkCaePanel.vue';
import { parseCaeMfm } from '@/utility/cae-presets.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（plate-hole w=200 h=100 r=10 load=10kN mat=al t=2 mode=modal show=sx） */
	source: string;
}>();

const parsed = computed(() => parseCaeMfm(props.source));

const title = computed(() => {
	const p = parsed.value;
	if (p == null) return '';
	return i18n.tsx._mech._cae.title({ preset: i18n.ts._mech._cae.presets[p.preset], analysis: i18n.ts._mech._cae.analysis[p.analysis] });
});

const dimsText = computed(() => {
	const p = parsed.value;
	if (p == null) return '';
	const dims = p.dims.map(([k, v]) => `${k} = ${fmt(v)}`).join(', ');
	// 自分で定数を入れた材料（名前の末尾が *）は、読む人がもとの材料の結果と取り違えないよう E と ν を添える
	const m = p.model.material;
	const mat = m.name.endsWith('*') ? `${m.name} (E = ${fmt(m.E)} MPa, ν = ${fmt(m.nu)})` : m.name;
	const heat = p.model.heat;
	if (p.analysis === 'heat' && heat != null) {
		// 熱の解析は荷重の代わりに、熱の性質と時間（定常か）を出す
		const time = heat.time == null ? i18n.ts._mech._cae.steady : `${fmt(heat.time)} s`;
		return `${dims} mm, ${mat}, k = ${fmt(heat.k)} W/(m·K), t = ${fmt(p.model.thickness)} mm, ${time}`;
	}
	return `${dims} mm, ${i18n.ts._mech._cae.load} ${fmt(p.load)} N, ${mat}, t = ${fmt(p.model.thickness)} mm`;
});
</script>

<style module lang="scss">
.dims {
	font-size: 75%;
	font-family: monospace;
	opacity: 0.85;
}

.link {
	font-size: 80%;
}
</style>
