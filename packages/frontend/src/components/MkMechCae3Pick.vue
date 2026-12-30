<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 3 次元 CAE の、選んだ面に固定か荷重を付ける欄（Mech-Misskey で追加）。選んだ面を見てから、ボタンで付ける -->
<template>
<div ref="rootEl" :class="$style.root" tabindex="-1" role="group" :aria-label="`${i18n.ts._mech._cae3.picked}: ${faceText(info)}`">
	<div v-if="roundAngle === 'part'" :class="$style.round">{{ i18n.ts._mech._cae3.roundPart }}</div>
	<div v-else-if="roundAngle != null" :class="$style.round">
		<span>{{ i18n.tsx._mech._cae3.roundHint({ a: roundAngle }) }}</span>
		<MkButton small data-act="round" @click="selectRound(roundAngle)"><i class="ti ti-circle-dashed"></i> {{ i18n.tsx._mech._cae3.roundSelect({ a: roundAngle }) }}</MkButton>
	</div>
	<template v-if="full">
		<div :class="$style.note">{{ i18n.tsx._mech._cae3.facesFull({ max: CAE3_LIMITS.faces }) }}</div>
	</template>
	<template v-else>
		<div :class="$style.row" role="group" :aria-label="i18n.ts._mech._cae3.attachKind">
			<button v-for="k in KINDS" :key="k" class="_button" :class="[$style.chip, kind === k ? $style.active : null]" type="button" :aria-pressed="kind === k" @click="kind = k">{{ kindName(k) }}</button>
		</div>
		<div v-if="kind === 'force'" :class="$style.row">
			<MkInput v-for="(axis, i) in AXES" :key="axis" v-field-name="{ name: forceFieldName(axis), invalid: bad[axis] }" :modelValue="force[i]" type="number" step="any" small :class="$style.num" @update:modelValue="v => setForce(i, v)">
				<template #label>F{{ axis }}</template>
				<template #suffix>N</template>
			</MkInput>
		</div>
		<div v-if="kind === 'pressure'" :class="$style.row">
			<MkInput v-field-name="{ name: i18n.ts._mech._cae3.pressureField, invalid: bad.p }" :modelValue="pressure" type="number" step="any" small :class="$style.num" @update:modelValue="setPressure">
				<template #label>{{ i18n.ts._mech._cae3.pressure }}</template>
				<template #suffix>MPa</template>
			</MkInput>
		</div>
		<div v-if="reason !== ''" :class="$style.reason">{{ reason }}</div>
		<div v-if="hint !== ''" :class="$style.note">{{ hint }}</div>
	</template>
	<div :class="$style.row">
		<MkButton v-if="!full" small primary :disabled="condition == null" data-act="attach" @click="attach"><i class="ti ti-check"></i> {{ i18n.ts._mech._cae3.attach }}</MkButton>
		<MkButton small @click="emit('close')"><i class="ti ti-x"></i> {{ i18n.ts._mech._cae3.unpick }}</MkButton>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, reactive, ref, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import { vFieldName } from '@/utility/cae3/field-name.js';
import type { Cae3FaceInfo } from '@/utility/cae3/faces.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import type { Cae3Load, Cae3Support } from '@/utility/cae3/model.js';
import type { Cae3Face, Vec3 } from '@/utility/cae3/shape.js';
import { faceText, forceFieldName, rangeText, readNumber } from '@/utility/cae3/text.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	face: Cae3Face;
	info: Cae3FaceInfo;
	/** 付けられる数がもう無い */
	full: boolean;
	/** 丸い面の一部だけを選んでいるらしいとき、その全体を選べる角度 [°]。そういう角度が無ければ 'part' */
	roundAngle: number | 'part' | null;
}>();

const emit = defineEmits<{
	(ev: 'attach', c: { kind: 'support'; support: Cae3Support } | { kind: 'load'; load: Cae3Load }): void;
	(ev: 'close'): void;
	/** 面を広げる角度を変えて選び直す */
	(ev: 'widen', angle: number): void;
}>();

const rootEl = useTemplateRef('rootEl');

function selectRound(angle: number): void {
	emit('widen', angle);
	// 押したボタンが消えるので、フォーカスをこの欄に残す
	rootEl.value?.focus({ preventScroll: true });
}

const KINDS = ['all', 'normal', 'force', 'pressure'] as const;
type Kind = typeof KINDS[number];
const AXES = ['x', 'y', 'z'] as const;

const kind = ref<Kind>('all');
/** 欄の値のうち、最後に読めたもの。読めない間は欄に書き戻さず、打ちかけの文字を残す */
const force = ref<Vec3>([0, 0, 0]);
const pressure = ref(1);
/** 欄の値が、空か、数でないか、範囲の外 */
const bad = reactive({ x: false, y: false, z: false, p: false });
// 欄を出し直すと、読めたほうの値が入る
watch([kind, () => props.full], () => Object.assign(bad, { x: false, y: false, z: false, p: false }));

function setForce(axis: number, v: unknown): void {
	const n = readNumber(v, -CAE3_LIMITS.force, CAE3_LIMITS.force);
	bad[AXES[axis]] = n == null;
	if (n != null) force.value = force.value.map((x, i) => (i === axis ? n : x)) as Vec3;
}

function setPressure(v: unknown): void {
	const n = readNumber(v, -CAE3_LIMITS.pressure, CAE3_LIMITS.pressure);
	bad.p = n == null;
	if (n != null) pressure.value = n;
}

function kindName(k: Kind): string {
	if (k === 'force') return i18n.ts._mech._cae3.force;
	return k === 'pressure' ? i18n.ts._mech._cae3.pressure : i18n.ts._mech._cae3.fix[k];
}

/** 付けられない理由。無ければ空 */
const reason = computed(() => {
	if (kind.value === 'force') {
		if (AXES.some(axis => bad[axis])) return rangeText(i18n.ts._mech._cae3.force, -CAE3_LIMITS.force, CAE3_LIMITS.force, 'N');
		return force.value.every(x => x === 0) ? i18n.ts._mech._cae3.forceZero : '';
	}
	if (kind.value === 'pressure') {
		if (bad.p) return rangeText(i18n.ts._mech._cae3.pressure, -CAE3_LIMITS.pressure, CAE3_LIMITS.pressure, 'MPa');
		return pressure.value === 0 ? i18n.ts._mech._cae3.pressureZero : '';
	}
	return '';
});

/** 付けるもの。付けられなければ null */
const condition = computed((): { kind: 'support'; support: Cae3Support } | { kind: 'load'; load: Cae3Load } | null => {
	if (props.info.tris.length === 0 || reason.value !== '') return null;
	const face = { tri: props.face.tri, angle: props.face.angle };
	switch (kind.value) {
		case 'all':
		case 'normal': return { kind: 'support', support: { face, fix: kind.value } };
		case 'force': return { kind: 'load', load: { kind: 'force', face, f: force.value } };
		case 'pressure': return { kind: 'load', load: { kind: 'pressure', face, p: pressure.value } };
	}
	return null;
});

const hint = computed(() => {
	switch (kind.value) {
		case 'normal': return i18n.ts._mech._cae3.fixNormalNote;
		case 'force': return i18n.ts._mech._cae3.forceNote;
		case 'pressure': return i18n.ts._mech._cae3.pressureNote;
		case 'all': return '';
	}
	return '';
});

function attach(): void {
	if (condition.value != null) emit('attach', condition.value);
}
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding: 8px 10px;
	border: solid 2px var(--MI_THEME-warn);
	border-radius: 8px;
	font-size: 90%;
	outline: none;
}

.round {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
	padding: 6px 10px;
	border-radius: 6px;
	background: var(--MI_THEME-infoBg);
	color: var(--MI_THEME-infoFg);
}

.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.chip {
	padding: 5px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
}

.active {
	background: var(--MI_THEME-accentedBg);
	border-color: var(--MI_THEME-accent);
}

.num {
	width: 8.5em;
}

.note {
	font-size: 90%;
	opacity: 0.75;
}

.reason {
	font-size: 90%;
}
</style>
