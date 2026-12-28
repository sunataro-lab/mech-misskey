<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 力学の砂場（/mech-dynamics。Mech-Misskey で追加）の、選んだ物体のグラフ（2 本まで）とエネルギーの内訳 -->
<template>
<div class="_gaps_s">
	<div :class="$style.title" role="heading" aria-level="2">{{ i18n.ts._mech._dyn.graph }}</div>
	<div :class="$style.selects">
		<div v-for="(l, i) in lines" :key="i" :class="$style.pair">
			<MkSelect v-model="l.body" small :items="bodyItems" :class="$style.select">
				<template #label>{{ i18n.tsx._mech._dyn.graphBody({ n: i + 1 }) }}</template>
			</MkSelect>
			<MkSelect v-model="l.quantity" small :items="i === 0 ? quantityItems : optionalItems" :class="$style.select">
				<template #label>{{ i18n.tsx._mech._dyn.graphQuantity({ n: i + 1 }) }}</template>
			</MkSelect>
		</div>
	</div>
	<div v-for="p in plots" :key="p.key">
		<div :class="$style.legend">
			<span v-for="s in p.names" :key="s.dash">
				<svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" :class="$style.legendLine" :stroke-dasharray="s.dash === 0 ? undefined : '7 4'"/></svg>
				{{ s.text }}
			</span>
		</div>
		<MkMfmPlot v-bind="p.axes" :series="p.series" xLabel="t [s]" :yLabel="p.unit" :ariaLabel="p.label"/>
	</div>
	<div v-if="recorder == null" :class="$style.note">{{ i18n.ts._mech._dyn.graphHint }}</div>
	<div v-else :class="$style.row">
		<MkButton small rounded :disabled="targets.length === 0" @click="saveCsv"><i class="ti ti-table-export"></i> {{ i18n.ts._mech._dyn.csv }}</MkButton>
		<span v-if="full" :class="$style.note">{{ i18n.tsx._mech._dyn.recordFull({ s: DYN_RECORD_SECONDS }) }}</span>
	</div>

	<div v-if="energy != null" :class="$style.energy">
		<div :class="$style.title" role="heading" aria-level="2">{{ i18n.ts._mech._dyn.energy }}</div>
		<div v-for="e in energyRows" :key="e.key" :class="$style.energyRow">
			<span>{{ e.label }}</span>
			<span :class="$style.track" aria-hidden="true"><span :class="[$style.bar, e.key === 'total' ? $style.barTotal : null]" :style="{ left: `${e.left}%`, width: `${e.width}%` }"></span><span v-if="zero > 0" :class="$style.zero" :style="{ left: `${zero}%` }"></span></span>
			<span :class="$style.energyValue">{{ e.text }}</span>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, reactive, ref, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkSelect from '@/components/MkSelect.vue';
import { DYN_QUANTITIES, DYN_RECORD_SECONDS, DYN_UNITS } from '@/utility/dyn-play.js';
import type { DynQuantity, DynRecorder } from '@/utility/dyn-play.js';
import type { DynDoc } from '@/utility/dyn-model.js';
import type { DynEnergy } from '@/utility/dyn-solver.js';
import { dynItemName } from '@/utility/dyn-text.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	doc: DynDoc;
	recorder: DynRecorder | null;
	energy: DynEnergy | null;
	/** 記録が増えた合図（記録そのものは画面の変化を起こさない） */
	tick: number;
	/** 選んだ物体（無ければ、最初の動く物体） */
	target: string | null;
}>();

/** body が空なら、選んだ物体 */
const lines = reactive<{ body: string; quantity: DynQuantity | 'none' }[]>([{ body: '', quantity: 'x' }, { body: '', quantity: 'none' }]);

const bodyItems = computed(() => [
	{ value: '', label: i18n.ts._mech._dyn.selectedBody },
	...props.doc.bodies.filter(b => !b.fixed).map(b => ({ value: b.id, label: dynItemName(props.doc, { kind: 'body', id: b.id }) })),
]);
const quantityItems = DYN_QUANTITIES.map(q => ({ value: q, label: i18n.ts._mech._dyn.quantity[q] }));
const optionalItems = [{ value: 'none' as const, label: i18n.ts.none }, ...quantityItems];

// 消えた物体を指したままにしない
watch(() => props.doc, doc => {
	for (const l of lines) if (l.body !== '' && !doc.bodies.some(b => b.id === l.body && !b.fixed)) l.body = '';
});

const targets = computed(() => lines.flatMap(l => {
	const id = l.body !== '' ? l.body : props.target;
	const index = props.doc.bodies.findIndex(b => b.id === id);
	return l.quantity === 'none' || index < 0 ? [] : [{ index, quantity: l.quantity, name: dynItemName(props.doc, { kind: 'body', id: props.doc.bodies[index].id }) }];
}));

const plots = computed(() => {
	void props.tick;
	const rec = props.recorder;
	if (rec == null) return [];
	const t = targets.value;
	// 同じ量なら 1 つのグラフに重ね、違う量なら単位が違うので分ける
	const groups = t.length === 2 && t[0].quantity === t[1].quantity ? [t] : t.map(x => [x]);
	const end = (rec.count - 1) / 60;
	const xEnd = [5, 10, 20, 40].find(v => end <= v) ?? DYN_RECORD_SECONDS;
	return groups.map((g, i) => {
		const points = g.map(x => rec.series(x.index, x.quantity));
		const names = g.map((x, dash) => ({ dash, text: `${x.name} ${i18n.ts._mech._dyn.quantity[x.quantity]}` }));
		return {
			key: i,
			axes: axesOf(points, { xRange: [0, xEnd] }),
			series: points.map((p, style) => ({ points: p, style })),
			unit: DYN_UNITS[g[0].quantity],
			names,
			label: names.map(n => n.text).join(', '),
		};
	});
});

const full = computed(() => props.tick >= 0 && (props.recorder?.full ?? false));

function saveCsv(): void {
	const rec = props.recorder;
	if (rec == null) return;
	for (const index of new Set(targets.value.map(t => t.index))) {
		const url = URL.createObjectURL(new Blob([rec.csv(index)], { type: 'text/csv' }));
		const a = window.document.createElement('a');
		a.href = url;
		a.download = `dynamics-${index + 1}.csv`;
		a.click();
		window.setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
}

//#region エネルギー

const ENERGY_KEYS = ['kinetic', 'potential', 'spring', 'total'] as const;
/** 帯の目盛り。再生のあいだ、これまでの最大に合わせておく（毎回合わせると、増えたか減ったか分からない） */
const scale = ref({ lo: 0, hi: 0 });
watch(() => props.recorder, () => {
	scale.value = { lo: 0, hi: 0 };
}, { flush: 'sync' });
watch(() => props.energy, e => {
	if (e == null) return;
	const v = ENERGY_KEYS.map(k => e[k]).filter(Number.isFinite);
	const lo = Math.min(scale.value.lo, ...v);
	const hi = Math.max(scale.value.hi, ...v);
	if (lo !== scale.value.lo || hi !== scale.value.hi) scale.value = { lo, hi };
}, { immediate: true, flush: 'sync' });

const span = computed(() => scale.value.hi - scale.value.lo || 1);
/** 0 の位置 [%]（位置エネルギーは負にもなる） */
const zero = computed(() => -scale.value.lo / span.value * 100);
const energyRows = computed(() => ENERGY_KEYS.map(key => {
	const v = props.energy?.[key] ?? 0;
	const w = Math.min(100, Math.abs(v) / span.value * 100);
	return { key, label: i18n.ts._mech._dyn._energy[key], text: `${fmt(v, 4)} J`, width: Number.isFinite(w) ? w : 0, left: v < 0 ? zero.value - w : zero.value };
}));

//#endregion
</script>

<style lang="scss" module>
.title {
	font-weight: bold;
}

.selects {
	display: flex;
	flex-wrap: wrap;
	gap: 8px 16px;
}

.pair {
	display: flex;
	flex: 1 1 260px;
	gap: 6px;
}

.select {
	flex: 1 1 0;
	min-width: 0;
}

.legend {
	display: flex;
	flex-wrap: wrap;
	gap: 4px 14px;
	font-size: 0.85em;
}

.legendLine {
	stroke: var(--MI_THEME-accent);
	stroke-width: 2;
}

.row {
	display: flex;
	flex-wrap: wrap;
	gap: 8px 12px;
	align-items: center;
}

.note {
	font-size: 0.85em;
	opacity: 0.8;
}

.energy {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding-top: 6px;
}

.energyRow {
	display: grid;
	grid-template-columns: 6.5em minmax(0, 1fr) 7em;
	gap: 8px;
	align-items: center;
	font-size: 0.9em;
}

.track {
	position: relative;
	height: 10px;
	border-radius: 5px;
	overflow: clip;
	background: var(--MI_THEME-buttonBg);
}

.bar {
	position: absolute;
	top: 0;
	bottom: 0;
	background: var(--MI_THEME-accent);
}

.barTotal {
	background: color-mix(in srgb, var(--MI_THEME-fg) 70%, var(--MI_THEME-panel));
}

.zero {
	position: absolute;
	top: 0;
	bottom: 0;
	width: 1px;
	background: var(--MI_THEME-fg);
}

.energyValue {
	text-align: right;
	font-variant-numeric: tabular-nums;
}
</style>
