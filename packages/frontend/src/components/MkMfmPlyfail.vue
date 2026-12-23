<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[plyfail (0/90)s mat=cfrp crit=tsaiwu Nx=100 Ny=50]: 積層板の最初の層の破壊の荷重と、Nx-Ny の破壊の包絡線（Mech-Misskey で追加。mech.8） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="plyfail" :pendingHeight="input != null ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.env != null">
		<MkMfmPlot v-bind="view.axes" :series="[{ points: view.env }]" :markers="view.markers" :hlines="[0]" xLabel="Nx N/mm" yLabel="Ny N/mm" :ariaLabel="i18n.ts._mech._plyfail.envelope"/>
		<span :class="$style.info">
			<span v-if="view.state === 'ok'"><b>{{ view.first }}</b></span>
			<span v-else-if="view.state === 'already'" :class="$style.ng">{{ i18n.ts._mech._plyfail.already }}</span>
			<span v-else>{{ i18n.ts._mech._plyfail.noLoad }}</span>
			<span>{{ i18n.ts._mech._plyfail.criterion }}: {{ CRIT_NAMES[input.crit] }}{{ input.crit === 'tsaiwu' ? `${i18n.ts._mech._punct.open}f12 = ${fmt(input.f12)}${i18n.ts._mech._punct.close}` : '' }}{{ i18n.ts._mech._punct.sep }}{{ input.matName }}</span>
			<span>N = ({{ input.load.N.map(v => fmt(v)).join(', ') }}) N/mm{{ i18n.ts._mech._punct.sep }}M = ({{ input.load.M.map(v => fmt(v)).join(', ') }}) N·mm/mm{{ i18n.ts._mech._punct.sep }}ΔT = {{ fmt(input.load.dT) }} K</span>
			<span :class="$style.note">{{ i18n.ts._mech._plyfail.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { abd, failureEnvelope, firstPlyFailure, parsePlyfail } from '@/utility/composite.js';
import type { Criterion } from '@/utility/composite.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（積層の書き方 1 語と mat= … crit= f12= Nx= Ny= Nxy= Mx= My= Mxy= dT=） */
	source: string;
}>();

const CRIT_NAMES: Record<Criterion, string> = {
	maxstress: i18n.ts._mech._plyfail.maxstress,
	tsaihill: 'Tsai-Hill',
	tsaiwu: 'Tsai-Wu',
};

const seen = ref(false);
const input = parsePlyfail(props.source);

const view = computed(() => {
	const none = { title: '', env: null, axes: null, markers: [], state: 'none', first: '' };
	if (input == null) return { ...none, error: i18n.ts._mech._plyfail.invalid };
	const r = abd(input.lam);
	if (r == null) return { ...none, error: i18n.ts._mech._plyfail.invalid };
	// Nxy・M・温度差は書いた値で止めたまま、Nx-Ny の向きを 2° ずつ回して最初の層の破壊の荷重を出す
	const env = failureEnvelope(input.lam, r, input.crit, input.f12, input.load.N[2], input.load.dT, 2, input.load.M);
	const fp = firstPlyFailure(input.lam, r, input.load, input.crit, input.f12);
	const markers: [number, number][] = [];
	const [Nx, Ny] = input.load.N;
	if (Nx !== 0 || Ny !== 0) markers.push([Nx, Ny]);
	let state = 'none';
	let first = '';
	if (fp != null && fp.factor === 0) state = 'already';
	else if (fp != null && Number.isFinite(fp.factor)) {
		state = 'ok';
		const face = fp.face === 'bottom' ? i18n.ts._mech._plyfail.bottom : i18n.ts._mech._plyfail.top;
		first = i18n.tsx._mech._plyfail.first({ r: fmt(fp.factor), angle: fp.angle, ply: fp.ply + 1, face });
	}
	return {
		error: null,
		title: i18n.tsx._mech._plyfail.title({ layup: input.layup }),
		env,
		axes: axesOf([env, markers], { zero: true }),
		markers,
		state,
		first,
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

.ng {
	font-size: 85%;
	color: var(--MI_THEME-error);
}
</style>
