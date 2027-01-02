<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 機体・エンジン・ランチャーの値を決める欄（/mech-rocket。Mech-Misskey で追加） -->
<template>
<div class="_gaps">
	<div v-for="s in SECTIONS" :key="s.key" class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i :class="s.icon"></i> {{ i18n.ts._mech._modelRocket._section[s.key] }}</div>

		<div v-if="s.key === 'nose'" :class="$style.chips" role="group" :aria-label="i18n.ts._mech._modelRocket.noseShape">
			<button
				v-for="v in NOSE_SHAPES" :key="v"
				class="_button" type="button" :class="[$style.chip, design.nose === v ? $style.chipOn : null]" :disabled="disabled" :aria-pressed="design.nose === v"
				@keydown.enter.stop @click="set({ nose: v })"
			>{{ i18n.ts._mech._modelRocket._nose[v] }}</button>
		</div>
		<div v-if="s.key === 'fins'" :class="$style.chips" role="group" :aria-label="i18n.ts._mech._modelRocket.finCount">
			<button
				v-for="v in FIN_COUNTS" :key="v"
				class="_button" type="button" :class="[$style.chip, design.finCount === v ? $style.chipOn : null]" :disabled="disabled" :aria-pressed="design.finCount === v"
				@keydown.enter.stop @click="set({ finCount: v })"
			>{{ i18n.tsx._mech._modelRocket.finCountValue({ n: v }) }}</button>
		</div>
		<template v-if="s.key === 'engine'">
			<div :class="$style.chips" role="group" :aria-label="i18n.ts._mech._modelRocket.engineClass">
				<button
					v-for="v in ENGINE_CLASSES" :key="v"
					class="_button" type="button" :class="[$style.chip, design.engine === v ? $style.chipOn : null]" :disabled="disabled" :aria-pressed="design.engine === v"
					@keydown.enter.stop @click="set({ engine: v })"
				>{{ v }}</button>
			</div>
			<div :class="$style.note">{{ engineText }}</div>
		</template>

		<MkRange
			v-for="k in s.params" :key="k"
			:modelValue="design[k]" :min="ROCKET_PARAMS[k].min" :max="ROCKET_PARAMS[k].max" :step="ROCKET_PARAMS[k].step" :disabled="disabled" :textConverter="v => formatRocketParam(k, v)" continuousUpdate
			@update:modelValue="v => set({ [k]: v }, k)" @dragEnded="emit('settle')"
		>
			<template #label>{{ i18n.ts._mech._modelRocket._param[k] }}: <b :class="$style.value">{{ formatRocketParam(k, design[k]) }}</b></template>
			<template #prefix><button class="_button" :class="$style.nudge" type="button" :disabled="disabled || design[k] <= ROCKET_PARAMS[k].min" :aria-label="`${i18n.ts._mech._modelRocket._param[k]} −`" @keydown.enter.stop @click="set({ [k]: design[k] - ROCKET_PARAMS[k].step }, k)"><i class="ti ti-minus"></i></button></template>
			<template #suffix><button class="_button" :class="$style.nudge" type="button" :disabled="disabled || design[k] >= ROCKET_PARAMS[k].max" :aria-label="`${i18n.ts._mech._modelRocket._param[k]} +`" @keydown.enter.stop @click="set({ [k]: design[k] + ROCKET_PARAMS[k].step }, k)"><i class="ti ti-plus"></i></button></template>
			<template v-if="k === 'ballast' || k === 'delay' || k === 'finSpan'" #caption>{{ i18n.ts._mech._modelRocket._paramNote[k] }}</template>
		</MkRange>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-wind"></i> {{ i18n.ts._mech._modelRocket.drag }}</div>
		<MkSwitch :modelValue="design.cd == null" :disabled="disabled" @update:modelValue="v => set({ cd: v ? null : estimate })">
			<template #label>{{ i18n.ts._mech._modelRocket.cdAuto }}</template>
			<template #caption>{{ i18n.ts._mech._modelRocket.cdAutoNote }}</template>
		</MkSwitch>
		<MkRange
			v-if="design.cd != null"
			:modelValue="design.cd" :min="CD_RANGE.min" :max="CD_RANGE.max" :step="CD_RANGE.step" :disabled="disabled" :textConverter="v => v.toFixed(2)" continuousUpdate
			@update:modelValue="v => set({ cd: v }, 'cd')" @dragEnded="emit('settle')"
		>
			<template #label>{{ i18n.ts._mech._modelRocket.cd }}: <b :class="$style.value">{{ design.cd.toFixed(2) }}</b></template>
			<template #prefix><button class="_button" :class="$style.nudge" type="button" :disabled="disabled || design.cd <= CD_RANGE.min" :aria-label="`${i18n.ts._mech._modelRocket.cd} −`" @keydown.enter.stop @click="set({ cd: design.cd! - CD_RANGE.step }, 'cd')"><i class="ti ti-minus"></i></button></template>
			<template #suffix><button class="_button" :class="$style.nudge" type="button" :disabled="disabled || design.cd >= CD_RANGE.max" :aria-label="`${i18n.ts._mech._modelRocket.cd} +`" @keydown.enter.stop @click="set({ cd: design.cd! + CD_RANGE.step }, 'cd')"><i class="ti ti-plus"></i></button></template>
		</MkRange>
		<dl v-if="build != null" :class="$style.facts">
			<div><dt>{{ i18n.ts._mech._modelRocket.cdEstimate }}</dt><dd>{{ build.cdEstimate.toFixed(2) }}</dd></div>
			<div v-for="k in DRAG_KEYS" :key="k"><dt>{{ i18n.ts._mech._modelRocket._drag[k] }}</dt><dd>{{ build.dragParts[k].toFixed(2) }}</dd></div>
		</dl>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { RocketBuild, RocketDesign, RocketParamKey } from '@/utility/model-rocket.js';
import MkRange from '@/components/MkRange.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { CD_RANGE, ENGINES, ENGINE_CLASSES, FIN_COUNTS, NOSE_SHAPES, ROCKET_PARAMS, formatRocketParam, snapValue } from '@/utility/model-rocket.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	design: RocketDesign;
	/** 作れない形なら null */
	build: RocketBuild | null;
	disabled?: boolean;
}>();

const emit = defineEmits<{
	/** key が同じで続く変更は、元に戻す 1 回分にまとめてよい（空ならまとめない） */
	(ev: 'change', design: RocketDesign, key: string): void;
	/** スライダーを離した */
	(ev: 'settle'): void;
}>();

const SECTIONS: { key: 'nose' | 'fins' | 'engine'; icon: string; params: RocketParamKey[] }[] = [
	{ key: 'engine', icon: 'ti ti-flame', params: ['delay', 'tilt'] },
	{ key: 'fins', icon: 'ti ti-triangle', params: ['finRoot', 'finTip', 'finSpan', 'finSweep'] },
	{ key: 'nose', icon: 'ti ti-rocket', params: ['noseLength', 'diameter', 'bodyLength', 'ballast'] },
];
const DRAG_KEYS = ['friction', 'base', 'fins', 'nose', 'lug'] as const;

const estimate = computed(() => snapValue(props.build?.cdEstimate ?? CD_RANGE.min, CD_RANGE));

const engineText = computed(() => {
	const e = ENGINES[props.design.engine];
	return i18n.tsx._mech._modelRocket.engineFacts({ i: e.impulse.toFixed(1), f: e.meanThrust.toFixed(1), p: e.peakThrust.toFixed(0), t: e.burnTime.toFixed(2), m: (e.propellant * 1000).toFixed(1) });
});

function set(p: Partial<RocketDesign>, key = '') {
	emit('change', { ...props.design, ...p }, key);
}
</script>

<style module lang="scss">
.panel {
	padding: 16px;
	border-radius: 16px;
}

.subtitle {
	font-weight: bold;
}

.chips {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.chip {
	padding: 6px 16px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);

	&:disabled {
		opacity: 0.6;
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.chipOn {
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	font-weight: bold;
}

.value {
	font-variant-numeric: tabular-nums;
}

.nudge {
	display: grid;
	place-items: center;
	width: 32px;
	height: 32px;
	border-radius: 999px;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.4;
	}
}

.facts {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr));
	gap: 8px 20px;
	margin: 0;
	font-variant-numeric: tabular-nums;

	dt {
		font-size: 85%;
		opacity: 0.8;
	}

	dd {
		margin: 0;
		font-weight: bold;
	}
}

.note {
	font-size: 85%;
	opacity: 0.75;
	font-variant-numeric: tabular-nums;
}
</style>
