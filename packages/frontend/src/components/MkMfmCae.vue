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
		<MkA :class="$style.link" :to="`/mech-cae?mfm=${encodeURIComponent(source)}`" @keydown.enter.stop><i class="ti ti-edit"></i> {{ i18n.ts._mech._cae.openEditor }}</MkA>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkCaePanel from '@/components/MkCaePanel.vue';
import { parseCaeMfm } from '@/utility/cae-presets.js';
import type { PresetLoadUnit } from '@/utility/cae-presets.js';
import { CAE_MATERIAL_EDITED, CAE_MATERIALS, assertNever, isAxisym } from '@/utility/cae-model.js';
import type { CaeMaterial } from '@/utility/cae-model.js';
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
	const mat = materialLabel(p.model.material);
	const heat = p.model.heat;
	// 軸対称では板の厚さを使わない（2026.12.0-mech.8）
	const thickness = isAxisym(p.model) ? '' : `, t = ${fmt(p.model.thickness)} mm`;
	if (p.analysis === 'heat' && heat != null) {
		// 熱の解析は荷重の代わりに、熱の性質と時間（定常か）を出す
		const time = heat.time == null ? i18n.ts._mech._cae.steady : `${fmt(heat.time)} s`;
		return `${dims} mm, ${mat}, k = ${fmt(heat.k)} W/(m·K)${thickness}, ${time}`;
	}
	return `${dims} mm, ${loadName(p.loadUnit)} ${fmt(p.load)} ${p.loadUnit}, ${mat}${thickness}`;
});

function loadName(unit: PresetLoadUnit): string {
	switch (unit) {
		case 'N': return i18n.ts._mech._cae.load;
		case 'min⁻¹': return i18n.ts._mech._cae.loadRpm;
		case 'MPa': return i18n.ts._mech._cae.loadPin;
		default: return assertNever(unit);
	}
}

/**
 * 自分で定数を入れた材料（名前の末尾が *）は、読む人がもとの材料の結果と取り違えないよう、
 * もとの材料から変えた定数を添える（もとの材料が分からなければ全部）
 */
function materialLabel(m: CaeMaterial): string {
	if (!m.name.endsWith(CAE_MATERIAL_EDITED)) return m.name;
	const baseName = m.name.slice(0, -CAE_MATERIAL_EDITED.length);
	const base = Object.values(CAE_MATERIALS).find(b => b.name === baseName);
	const parts: string[] = [];
	if (base == null || m.E !== base.E) parts.push(`E = ${fmt(m.E)} MPa`);
	if (base == null || m.nu !== base.nu) parts.push(`ν = ${fmt(m.nu)}`);
	if (base == null || m.rho !== base.rho) parts.push(`ρ = ${fmt(m.rho)} kg/m³`);
	if (base == null || m.alpha !== base.alpha) parts.push(`α = ${fmt(m.alpha)} 1/K`);
	if (base == null || m.sy !== base.sy) parts.push(`σy = ${fmt(m.sy)} MPa`);
	return parts.length === 0 ? m.name : `${m.name} (${parts.join(', ')})`;
}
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
