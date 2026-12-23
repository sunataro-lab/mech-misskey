<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[poiseuille H=1 nu=1 dpdx=-10]: 2 枚の板のあいだの流れを SPH で解き、速さの分布の育ち方を級数の解と比べる（Mech-Misskey で追加。mech.9） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="poiseuille" :pendingHeight="input != null ? 440 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<span v-if="input != null && view.error == null" ref="bodyEl" :class="$style.body">
		<MkMfmSphView v-if="info != null" :info="info" :snapshot="snapshot" :colorMax="Math.abs(umax) * 1.05" :tileX="4" :maxHeight="160" :unitScale="1000" unit="mm/s" :ariaLabel="i18n.ts._mech._poiseuille.scene"/>
		<span :class="$style.buttons">
			<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="state === 'running' ? stop() : start()">
				<i :class="state === 'running' ? 'ti ti-player-stop' : 'ti ti-player-play'"></i> {{ state === 'running' ? i18n.ts._mech._sph.stop : state === 'idle' ? i18n.ts._mech._sph.run : i18n.ts._mech._sph.rerun }}
			</button>
		</span>
		<MkMfmPlot v-bind="view.axes" :series="view.series" :markers="view.markers" xLabel="u mm/s" yLabel="y mm" :ariaLabel="i18n.ts._mech._poiseuille.plot"/>
		<span :class="$style.info">
			<span>t = {{ fmt(time, 3) }} s / {{ fmt(tEnd, 3) }} s</span>
			<span>{{ i18n.ts._mech._poiseuille.umax }}: {{ fmt(umax * 1000) }} mm/s{{ i18n.ts._mech._punct.sep }}Re = {{ fmt(re, 3) }}</span>
			<span v-if="view.err != null">{{ i18n.ts._mech._poiseuille.error }}: <b>{{ fmt(view.err * 100, 2) }} %</b></span>
			<span v-if="stateText != null" :class="state === 'diverged' || state === 'failed' ? $style.ng : undefined">{{ stateText }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._poiseuille.note }}</span>
		</span>
	</span>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmSphView from '@/components/MkMfmSphView.vue';
import { parsePoiseuille, planPoiseuille, poiseuilleU, poiseuilleUmax } from '@/utility/sph-cases.js';
import { useSphRun } from '@/utility/sph-run.js';
import { sphStateText } from '@/utility/sph-text.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（H= nu= dpdx= rho=） */
	source: string;
}>();

const seen = ref(false);
const input = parsePoiseuille(props.source);
const plan = input != null ? planPoiseuille(input) : null;
const L = input != null ? input.H / 1000 : 1;
const nu = input != null ? input.nu / 1e6 : 1;
const F = input != null ? -input.dpdx / input.rho : 0;
const umax = input != null ? poiseuilleUmax(input) : 0;
const re = Math.abs(umax) * L / nu;
const tEnd = plan?.ok ? plan.plan.tEnd : 0;

const bodyEl = useTemplateRef('bodyEl');
const { info, snapshot, state, prepare, start, stop } = useSphRun(bodyEl, input != null && plan?.ok ? { kind: 'poiseuille', input } : null);

watch(seen, (v) => {
	if (v && plan?.ok) prepare();
}, { immediate: true });

const time = computed(() => snapshot.value?.t ?? 0);
const stateText = computed(() => sphStateText(state.value));

/** 定常の放物線（動かない） */
const steady: [number, number][] = [];
if (input != null) {
	for (let k = 0; k <= 40; k++) {
		const y = L * k / 40;
		steady.push([poiseuilleU(y, Infinity, F, nu, L) * 1000, y * 1000]);
	}
}

const view = computed(() => {
	const none = { title: '', axes: axesOf([[[0, 0], [1, 1]]]), series: [], markers: [] as [number, number][], err: null as number | null };
	if (input == null) return { ...none, error: i18n.ts._mech._poiseuille.invalid };
	if (plan == null || !plan.ok) return { ...none, error: plan?.ok === false ? i18n.ts._mech._sph[plan.code] : i18n.ts._mech._poiseuille.invalid };
	const title = i18n.tsx._mech._poiseuille.title({ H: fmt(input.H), nu: fmt(input.nu) });
	const series: { points: [number, number][]; muted?: boolean }[] = [{ points: steady, muted: true }];
	const markers: [number, number][] = [];
	const snap = snapshot.value;
	const rows = info.value?.rowsY ?? [];
	let err: number | null = null;
	if (snap != null && snap.t > 0) {
		const now: [number, number][] = [];
		for (let k = 0; k <= 40; k++) {
			const y = L * k / 40;
			now.push([poiseuilleU(y, snap.t, F, nu, L) * 1000, y * 1000]);
		}
		series.push({ points: now });
		err = 0;
		rows.forEach((y, k) => {
			const u = snap.data[k];
			markers.push([u * 1000, y * 1000]);
			err = Math.max(err ?? 0, Math.abs(u - poiseuilleU(y, snap.t, F, nu, L)) / Math.abs(umax));
		});
	}
	return { error: null, title, axes: axesOf([steady, [[0, 0], [0, L * 1000]]]), series, markers, err };
});
</script>

<style module lang="scss">
.body {
	display: flex;
	flex-direction: column;
	gap: 3px;
}

.buttons {
	display: flex;
	gap: 4px;
}

.button {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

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
	color: var(--MI_THEME-error);
}
</style>
