<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 3 次元 CAE の、面を選ぶ欄と、付けた固定・荷重の一覧（Mech-Misskey で追加）。図を押さなくても、面の一覧から選べる -->
<template>
<div ref="rootEl" :class="$style.root" tabindex="-1">
	<label :class="$style.slider">
		<span>{{ i18n.tsx._mech._cae3.angle({ a: angle }) }}</span>
		<input :value="angle" type="range" min="1" :max="CAE3_LIMITS.angleMax" step="1" data-act="angle" @input="dragAngle" @change="endAngle"/>
	</label>
	<div :class="$style.note">{{ i18n.ts._mech._cae3.angleNote }}</div>
	<MkSelect v-model="selected" v-field-name="{ name: `${i18n.ts._mech._cae3.faceList}: ${selectedLabel}` }" :items="items" small>
		<template #label>{{ i18n.ts._mech._cae3.faceList }}</template>
		<template v-if="list.total > list.faces.length" #caption>{{ i18n.tsx._mech._cae3.faceListMore({ total: number(list.total), n: list.faces.length }) }}</template>
	</MkSelect>

	<div v-if="conditions.length === 0" :class="$style.note">{{ i18n.ts._mech._cae3.noConditions }}</div>
	<ul v-else :class="$style.list" :aria-label="i18n.ts._mech._cae3.conditions">
		<li v-for="c in conditions" :key="c.id" :class="$style.item">
			<div :class="$style.head">
				<span :class="[$style.swatch, c.kind === 'load' ? $style.load : null]" aria-hidden="true"></span>
				<div :class="$style.text">
					<b>{{ conditionName(c) }}</b>
					<div :class="[$style.face, infoOf(c).tris.length === 0 ? $style.error : null]">{{ faceText(infoOf(c)) }}</div>
				</div>
				<button class="_button" :class="$style.icon" type="button" :title="i18n.ts._mech._cae3.showFace" :aria-label="i18n.tsx._mech._cae3.showFaceOf({ name: conditionName(c) })" @click="show(c)"><i class="ti ti-eye"></i></button>
				<button class="_button" :class="$style.icon" type="button" :title="i18n.ts.remove" :aria-label="i18n.tsx._mech._cae3.removeOf({ name: conditionName(c) })" data-act="remove" @click="remove(c)"><i class="ti ti-trash"></i></button>
			</div>
			<div v-if="c.kind === 'load'" :class="$style.row" role="group" :aria-label="`${conditionName(c)}: ${faceText(infoOf(c))}`">
				<template v-if="c.load.kind === 'force'">
					<MkInput v-for="(axis, i) in AXES" :key="axis" v-field-name="{ name: forceFieldName(axis), invalid: errors[`${c.id}.${axis}`] != null }" :modelValue="c.load.f[i]" type="number" step="any" small :class="$style.num" @update:modelValue="v => setForce(c, i, v)">
						<template #label>F{{ axis }}</template>
						<template #suffix>N</template>
					</MkInput>
				</template>
				<MkInput v-else v-field-name="{ name: i18n.ts._mech._cae3.pressureField, invalid: errors[`${c.id}.p`] != null }" :modelValue="c.load.p" type="number" step="any" small :class="$style.num" @update:modelValue="v => setPressure(c, v)">
					<template #label>{{ i18n.ts._mech._cae3.pressure }}</template>
					<template #suffix>MPa</template>
				</MkInput>
			</div>
			<template v-for="key in ['x', 'y', 'z', 'p']" :key="key">
				<div v-if="errors[`${c.id}.${key}`] != null" :class="$style.error" role="alert">{{ errors[`${c.id}.${key}`] }}</div>
			</template>
		</li>
	</ul>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef, watch } from 'vue';
import MkInput from '@/components/MkInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import { vFieldName } from '@/utility/cae3/field-name.js';
import { faceInfo, listFaces } from '@/utility/cae3/faces.js';
import type { Cae3Condition, Cae3FaceInfo } from '@/utility/cae3/faces.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { selectFace } from '@/utility/cae3/shape.js';
import type { Cae3Face, Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';
import { conditionName, faceText, forceFieldName, rangeText, readNumber } from '@/utility/cae3/text.js';
import number from '@/filters/number.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	shape: Cae3Shape;
	neighbors: Int32Array;
	conditions: readonly Cae3Condition[];
	/** 条件の面（id ごと） */
	infos: ReadonlyMap<number, Cae3FaceInfo>;
	picked: Cae3Face | null;
	/** 欄の値をはねた理由。鍵は「条件の id.欄」（欄は、力なら x・y・z、圧力なら p） */
	errors: Readonly<Record<string, string>>;
}>();

const emit = defineEmits<{
	(ev: 'pick', face: Cae3Face | null): void;
	(ev: 'update', c: Cae3Condition): void;
	(ev: 'remove', id: number): void;
	/** 欄の値をはねた理由。直ったら null */
	(ev: 'error', key: string, text: string | null): void;
}>();

/** 面を広げる角度 [°] */
const angle = defineModel<number>('angle', { required: true });

const AXES = ['x', 'y', 'z'] as const;
const EMPTY: Cae3FaceInfo = { tris: new Int32Array(0), area: 0, center: [0, 0, 0], normal: null };

const rootEl = useTemplateRef('rootEl');
/** 一覧を作る角度。スライダーを動かしている間は変えず、離したときに合わせる */
const listAngle = ref(angle.value);
let dragging = false;
watch(angle, a => {
	if (!dragging) listAngle.value = a;
});

function dragAngle(ev: Event): void {
	dragging = true;
	angle.value = Number((ev.target as HTMLInputElement).value);
}

function endAngle(): void {
	dragging = false;
	listAngle.value = angle.value;
}

const list = computed(() => listFaces(props.shape, props.neighbors, listAngle.value));
/** 図で押した面。一覧に無い小さな面なら、一覧の始めに足す */
const pickedItem = computed(() => {
	const p = props.picked;
	if (p == null) return null;
	const t = props.shape.fromOrigin[p.tri] ?? -1;
	const listed = list.value.faces.find(f => f.info.tris.includes(t));
	return listed != null ? { value: String(listed.tri), extra: null } : { value: String(p.tri), extra: faceText(faceInfo(props.shape, selectFace(props.shape, props.neighbors, p))) };
});
const items = computed(() => [
	{ value: '', label: i18n.ts._mech._cae3.nothingPicked },
	...(pickedItem.value?.extra != null ? [{ value: pickedItem.value.value, label: pickedItem.value.extra }] : []),
	...list.value.faces.map((f, i) => ({ value: String(f.tri), label: `${i + 1}. ${faceText(f.info)}` })),
]);

const selected = computed<string>({
	get: () => pickedItem.value?.value ?? '',
	set: v => emit('pick', v === '' ? null : { tri: Number(v), angle: angle.value }),
});

const selectedLabel = computed(() => items.value.find(i => i.value === selected.value)?.label ?? '');

function infoOf(c: Cae3Condition): Cae3FaceInfo {
	return props.infos.get(c.id) ?? EMPTY;
}

function show(c: Cae3Condition): void {
	const face = c.kind === 'support' ? c.support.face : c.load.face;
	angle.value = face.angle;
	emit('pick', { ...face });
}

function remove(c: Cae3Condition): void {
	emit('remove', c.id);
	// 押したボタンが消えるので、フォーカスを一覧の側に残す
	rootEl.value?.focus({ preventScroll: true });
}

function setForce(c: Cae3Condition, axis: number, v: unknown): void {
	if (c.kind !== 'load' || c.load.kind !== 'force') return;
	const n = readNumber(v, -CAE3_LIMITS.force, CAE3_LIMITS.force);
	emit('error', `${c.id}.${AXES[axis]}`, n == null ? rangeText(`F${AXES[axis]}`, -CAE3_LIMITS.force, CAE3_LIMITS.force, 'N') : null);
	if (n != null && n !== c.load.f[axis]) emit('update', { ...c, load: { ...c.load, f: c.load.f.map((x, i) => (i === axis ? n : x)) as Vec3 } });
}

function setPressure(c: Cae3Condition, v: unknown): void {
	if (c.kind !== 'load' || c.load.kind !== 'pressure') return;
	const n = readNumber(v, -CAE3_LIMITS.pressure, CAE3_LIMITS.pressure);
	emit('error', `${c.id}.p`, n == null ? rangeText(i18n.ts._mech._cae3.pressure, -CAE3_LIMITS.pressure, CAE3_LIMITS.pressure, 'MPa') : null);
	if (n != null && n !== c.load.p) emit('update', { ...c, load: { ...c.load, p: n } });
}

defineExpose({
	focus: () => rootEl.value?.focus({ preventScroll: true }),
});
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 8px;
	outline: none;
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

.list {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.item {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding: 8px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
}

.head {
	display: flex;
	align-items: center;
	gap: 8px;
}

.swatch {
	flex-shrink: 0;
	width: 14px;
	height: 14px;
	border-radius: 4px;
	background: var(--MI_THEME-fg);
}

.load {
	background: var(--MI_THEME-accent);
}

.text {
	flex: 1;
	min-width: 0;
	font-size: 90%;
}

.face {
	font-size: 90%;
	overflow-wrap: anywhere;
}

.icon {
	flex-shrink: 0;
	width: 32px;
	height: 32px;
	border-radius: 6px;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.row {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.num {
	width: 8.5em;
}

.error {
	font-size: 85%;
	color: var(--MI_THEME-error);
}
</style>
