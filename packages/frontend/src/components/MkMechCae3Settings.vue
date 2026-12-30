<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 3 次元 CAE の材料・重力・細かさの欄（Mech-Misskey で追加）。材料は 2 次元の CAE と同じ等方の表 -->
<template>
<div :class="$style.root">
	<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-atom"></i> {{ i18n.ts._mech._cae3.material }}</div>
	<div :class="$style.row">
		<button v-for="(m, key) in CAE_MATERIALS" :key="key" class="_button" :class="[$style.chip, preset === key ? $style.active : null]" type="button" :aria-pressed="preset === key" @click="setMaterial(m)">{{ m.name }}</button>
		<button class="_button" :class="[$style.chip, custom || preset == null ? $style.active : null]" type="button" :aria-expanded="custom" data-act="custom" @click="toggleCustom"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._caeEditor.materialCustom }}</button>
	</div>
	<div :class="$style.note">{{ material.name }}: E = {{ fmt(material.E) }} MPa, ν = {{ fmt(material.nu) }}, ρ = {{ fmt(material.rho) }} kg/m³</div>
	<template v-if="custom">
		<div :key="fieldKey" :class="$style.row">
			<MkInput v-for="f in FIELDS" :key="f.key" v-field-name="{ name: fieldName(i18n.ts._mech._caeEditor.materialKeys[f.key], f.unit), invalid: errors[f.key] != null }" :modelValue="material[f.key]" type="number" step="any" small :class="$style.num" @update:modelValue="v => setConstant(f, v)">
				<template #label>{{ i18n.ts._mech._caeEditor.materialKeys[f.key] }}</template>
				<template v-if="f.unit !== ''" #suffix>{{ f.unit }}</template>
			</MkInput>
		</div>
		<div v-for="f in FIELDS.filter(x => errors[x.key] != null)" :key="f.key" :class="$style.error" role="alert">{{ errors[f.key] }}</div>
	</template>

	<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-arrow-big-down-lines"></i> {{ i18n.ts._mech._cae3.gravity }}</div>
	<div :class="$style.row">
		<button class="_button" :class="[$style.chip, isDown ? $style.active : null]" type="button" :aria-pressed="isDown" data-act="gravity" @click="toggleGravity">{{ i18n.ts._mech._cae3.gravityDown }}</button>
	</div>
	<div :key="`g${gravityKey}`" :class="$style.row">
		<MkInput v-for="(axis, i) in AXES" :key="axis" v-field-name="{ name: fieldName(i18n.tsx._mech._cae3.accel({ axis }), 'm/s²'), invalid: errors[axis] != null }" :modelValue="gravity?.[i] ?? 0" type="number" step="any" small :class="$style.num" @update:modelValue="v => setGravity(i, v)">
			<template #label>{{ i18n.tsx._mech._cae3.accel({ axis }) }}</template>
			<template #suffix>m/s²</template>
		</MkInput>
	</div>
	<div v-for="axis in AXES.filter(x => errors[x] != null)" :key="axis" :class="$style.error" role="alert">{{ errors[axis] }}</div>
	<div :class="$style.note">{{ i18n.ts._mech._cae3.gravityNote }}</div>

	<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-grid-dots"></i> {{ i18n.ts._mech._cae3.fineness }}</div>
	<label :class="$style.slider">
		<span>{{ i18n.tsx._mech._cae3.cells({ n: number(shownCells) }) }}</span>
		<input :value="cells" type="range" :min="CAE3_LIMITS.cellsMin" :max="CAE3_LIMITS.cellsMax" step="100" data-act="cells" @input="ev => shownCells = Number((ev.target as HTMLInputElement).value)" @change="cells = shownCells"/>
	</label>
	<div :class="$style.note">{{ i18n.tsx._mech._cae3.cellsNote({ s: CAE3_LIMITS.timeout / 1000 }) }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import MkInput from '@/components/MkInput.vue';
import { CAE_MATERIALS, CAE_MATERIAL_RANGE, markMaterialEdited } from '@/utility/cae-model.js';
import type { CaeMaterial } from '@/utility/cae-model.js';
import { vFieldName } from '@/utility/cae3/field-name.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import type { Vec3 } from '@/utility/cae3/shape.js';
import { fieldName, rangeText, readNumber } from '@/utility/cae3/text.js';
import { fmt } from '@/utility/mech-expr.js';
import number from '@/filters/number.js';
import { i18n } from '@/i18n.js';

defineProps<{
	/** 欄の値をはねた理由。鍵は、材料なら E・nu・rho、加速度なら x・y・z */
	errors: Readonly<Record<string, string>>;
}>();

const emit = defineEmits<{
	/** 欄の値をはねた理由。直ったら null */
	(ev: 'error', key: string, text: string | null): void;
}>();

const material = defineModel<CaeMaterial>('material', { required: true });
/** 重力などの加速度 [m/s²]。無ければ null */
const gravity = defineModel<Vec3 | null>('gravity', { required: true });
/** 要素の数のめやす */
const cells = defineModel<number>('cells', { required: true });

const AXES = ['x', 'y', 'z'] as const;
const STANDARD_GRAVITY = 9.80665;
type Field = { key: 'E' | 'nu' | 'rho'; unit: string };
const FIELDS: Field[] = [{ key: 'E', unit: 'MPa' }, { key: 'nu', unit: '' }, { key: 'rho', unit: 'kg/m³' }];

const custom = ref(false);
/** 欄だけを作り直すための番号（はねた値が欄に残ったまま、理由だけが消えないように） */
const fieldKey = ref(0);
const gravityKey = ref(0);
/** スライダーを動かしている間の値 */
const shownCells = ref(cells.value);
watch(cells, v => { shownCells.value = v; });

/** 選んでいる材料の鍵。名前が同じでも、値が違えば当てはまらない */
const preset = computed(() => Object.entries(CAE_MATERIALS).find(([, m]) => m.name === material.value.name && FIELDS.every(f => m[f.key] === material.value[f.key]))?.[0] ?? null);

function resetFields(): void {
	for (const f of FIELDS) emit('error', f.key, null);
	fieldKey.value++;
}

function setMaterial(m: CaeMaterial): void {
	material.value = { ...m };
	resetFields();
}

function toggleCustom(): void {
	custom.value = !custom.value;
	// 閉じると、はねた値も消える
	resetFields();
}

function setConstant({ key, unit }: Field, v: unknown): void {
	const [lo, hi] = key === 'E' ? [0.01, CAE_MATERIAL_RANGE.E[1]] : CAE_MATERIAL_RANGE[key];
	const n = readNumber(v, lo, hi);
	emit('error', key, n == null ? rangeText(i18n.ts._mech._caeEditor.materialKeys[key], lo, hi, unit) : null);
	if (n == null || n === material.value[key]) return;
	const next = { ...material.value, [key]: n, name: markMaterialEdited(material.value.name) };
	// 降伏応力は、この解析では使わない。ファイルの決まり（ヤング率より小さい）だけを満たしておく
	material.value = { ...next, sy: Math.min(next.sy, next.E / 2) };
}

const isDown = computed(() => {
	const g = gravity.value;
	return g != null && g[0] === 0 && g[1] === 0 && g[2] === -STANDARD_GRAVITY;
});

function toggleGravity(): void {
	gravity.value = isDown.value ? null : [0, 0, -STANDARD_GRAVITY];
	for (const axis of AXES) emit('error', axis, null);
	gravityKey.value++;
}

function setGravity(axis: number, v: unknown): void {
	const n = readNumber(v, -CAE3_LIMITS.accel, CAE3_LIMITS.accel);
	emit('error', AXES[axis], n == null ? rangeText(i18n.tsx._mech._cae3.accel({ axis: AXES[axis] }), -CAE3_LIMITS.accel, CAE3_LIMITS.accel, 'm/s²') : null);
	const old = gravity.value ?? [0, 0, 0];
	if (n == null || n === old[axis]) return;
	const next = old.map((x, i) => (i === axis ? n : x)) as Vec3;
	gravity.value = next.every(x => x === 0) ? null : next;
}
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.subtitle {
	font-weight: bold;

	&:not(:first-child) {
		margin-top: 8px;
	}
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
	font-size: 85%;
}

.active {
	background: var(--MI_THEME-accentedBg);
	border-color: var(--MI_THEME-accent);
}

.num {
	width: 9em;
}

.slider {
	display: flex;
	flex-direction: column;
	gap: 4px;
	font-size: 85%;

	> input {
		width: 100%;
		accent-color: var(--MI_THEME-accent);
	}
}

.note {
	font-size: 80%;
	opacity: 0.75;
}

.error {
	font-size: 85%;
	color: var(--MI_THEME-error);
}
</style>
