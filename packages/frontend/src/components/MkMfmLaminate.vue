<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[laminate (0/±45/90)s mat=cfrp Nx=100]: 古典積層理論で、積層板の等価弾性率と層ごとの応力を出す（Mech-Misskey で追加。mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="laminate" :pendingHeight="input != null ? 400 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.m != null">
		<MkMfmPlot v-bind="view.axes1" :series="[{ points: view.s1 }]" :hlines="[0]" xLabel="z mm" yLabel="σ1 MPa" :ariaLabel="i18n.ts._mech._laminate.s1"/>
		<MkMfmPlot v-bind="view.axes2" :series="[{ points: view.s2 }, { points: view.t12, muted: true }]" :hlines="[0]" xLabel="z mm" yLabel="σ2, τ12 MPa" :ariaLabel="i18n.ts._mech._laminate.s2"/>
		<MkMfmKnob v-model="dT" :label="i18n.ts._mech._laminate.dT" :min="dTMin" :max="dTMax" :step="1" unit="K"/>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._laminate.moduli }}: <b>Ex = {{ fmt(view.m.Ex / 1000) }} GPa</b>{{ i18n.ts._mech._punct.sep }}Ey = {{ fmt(view.m.Ey / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}Gxy = {{ fmt(view.m.Gxy / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}νxy = {{ fmt(view.m.nuxy) }}</span>
			<span>ε0 = ({{ view.eps0 }}){{ i18n.ts._mech._punct.sep }}κ = ({{ view.kappa }}) 1/mm</span>
			<span>{{ i18n.ts._mech._laminate.material }}: {{ input.matName }}{{ i18n.ts._mech._punct.open }}E1 = {{ fmt(input.lam.lamina.E1 / 1000) }}{{ i18n.ts._mech._punct.sep }}E2 = {{ fmt(input.lam.lamina.E2 / 1000) }}{{ i18n.ts._mech._punct.sep }}G12 = {{ fmt(input.lam.lamina.G12 / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}ν12 = {{ fmt(input.lam.lamina.nu12) }}{{ i18n.ts._mech._punct.sep }}t = {{ fmt(input.lam.lamina.t) }} mm{{ i18n.ts._mech._punct.close }}</span>
			<span :class="$style.note">{{ view.sym ? i18n.ts._mech._laminate.sym : i18n.ts._mech._laminate.unsym }}</span>
			<span v-if="!view.sym" :class="$style.note">{{ i18n.ts._mech._laminate.moduliNote }}</span>
			<span v-if="view.twist" :class="$style.note">{{ i18n.ts._mech._laminate.twist }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._laminate.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { abd, bendTwist, effectiveModuli, isSymmetric, parseLaminate, respond } from '@/utility/composite.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（積層の書き方 1 語と mat= t= E1= … Nx= Ny= Nxy= Mx= My= Mxy= dT=） */
	source: string;
}>();

const seen = ref(false);
const input = parseLaminate(props.source);
const dT = ref(input?.load.dT ?? 0);
// つまみの範囲は、書いた値を含むように広げる（範囲の外の値から動かしたときに ±300 へ跳ばないように）
const dTMin = Math.min(-300, Math.floor(dT.value));
const dTMax = Math.max(300, Math.ceil(dT.value));
// 積層の剛性は温度差によらないので、1 回だけ作る（見えてから）
const stiffness = computed(() => (input == null ? null : abd(input.lam)));

const view = computed(() => {
	const none = { title: '', m: null, s1: [], s2: [], t12: [], axes1: null, axes2: null, eps0: '', kappa: '', sym: true, twist: false };
	const r = stiffness.value;
	if (input == null || r == null) return { ...none, error: i18n.ts._mech._laminate.invalid };
	const res = respond(input.lam, r, { ...input.load, dT: dT.value });
	const s1: [number, number][] = [];
	const s2: [number, number][] = [];
	const t12: [number, number][] = [];
	for (const f of res.faces) {
		s1.push([f.z, f.sig12[0]]);
		s2.push([f.z, f.sig12[1]]);
		t12.push([f.z, f.sig12[2]]);
	}
	return {
		error: null,
		title: i18n.tsx._mech._laminate.title({ layup: input.layup, n: input.lam.angles.length, h: fmt(r.h) }),
		m: effectiveModuli(r),
		s1,
		s2,
		t12,
		axes1: axesOf([s1], { zero: true }),
		axes2: axesOf([s2, t12], { zero: true }),
		eps0: res.eps0.map(v => fmt(v)).join(', '),
		kappa: res.kappa.map(v => fmt(v)).join(', '),
		sym: isSymmetric(r),
		twist: bendTwist(r),
	};
});
</script>

<style module lang="scss">
.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-family: initial;
	opacity: 0.7;
}
</style>
