<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 力学の砂場（/mech-dynamics。Mech-Misskey で追加）で、選んだものの値を直す欄。直した形を edit で返すだけで、持つのはページ -->
<template>
<div class="_gaps_s">
	<div :class="$style.title" role="heading" aria-level="2">{{ dynItemName(doc, selected) }}</div>

	<MkSwitch v-if="body != null" :modelValue="body.fixed" :disabled="disabled" @update:modelValue="v => emit('edit', setBodyFixed(doc, selected.id, v), '')">{{ i18n.ts._mech._dyn.fixed }}</MkSwitch>
	<div v-if="body != null" :class="$style.colors" role="group" :aria-label="i18n.ts._mech._dyn.color">
		<button
			v-for="(c, i) in DYN_COLORS" :key="c" class="_button" :class="[$style.color, body.color === i ? $style.colorOn : null]" type="button"
			:style="{ background: c }" :disabled="disabled" :aria-label="`${i18n.ts._mech._dyn.color} ${i + 1}`" :aria-pressed="body.color === i"
			@click="emit('edit', setBodyColor(doc, selected.id, i), '')"
		></button>
	</div>

	<MkSwitch v-if="pin != null" :modelValue="pin.motor != null" :disabled="disabled" @update:modelValue="v => apply(setPinMotor(doc, selected.id, v ? { rpm: 60, T: 100 } : null), 'motor')">{{ i18n.ts._mech._dyn.motor }}</MkSwitch>
	<MkSwitch v-if="force != null" :modelValue="force.follow" :disabled="disabled" @update:modelValue="v => emit('edit', setForceFollow(doc, selected.id, v), '')">{{ i18n.ts._mech._dyn.follow }}</MkSwitch>

	<div v-if="fields.length > 0" :class="$style.fields">
		<!-- 選ぶものを変えたら、欄を作り直す（前のものに打ちかけた値が残らないように） -->
		<MkInput
			v-for="f in fields" :key="`${selected.kind}:${selected.id}:${f.key}`" :modelValue="f.value" type="number" step="any" small :min="f.min" :max="f.max" :disabled="disabled" :class="$style.field"
			@update:modelValue="v => onInput(f, v)"
		>
			<template #label>{{ f.label }}</template>
			<template v-if="f.unit !== ''" #suffix>{{ f.unit }}</template>
		</MkInput>
	</div>
	<div v-if="problem !== ''" :class="$style.problem" role="alert"><i class="ti ti-alert-triangle"></i> {{ problem }}</div>

	<div v-if="link != null" :class="$style.row">
		<span :class="$style.note">{{ i18n.tsx._mech._dyn.lengthNow({ length: fmt(linkLength(doc, link), 4) }) }}</span>
		<MkButton v-if="spring != null" small rounded :disabled="disabled" @click="apply(relaxSpring(doc, selected.id), 'relax')">{{ i18n.ts._mech._dyn.relax }}</MkButton>
	</div>
	<div v-if="mount !== ''" :class="$style.note">{{ mount }}</div>
	<div :class="$style.row">
		<MkButton danger small rounded :disabled="disabled" @click="emit('remove')"><i class="ti ti-trash"></i> {{ i18n.ts.delete }}</MkButton>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { angleOf, linkLength, relaxSpring, rotateBody, setBodyColor, setBodyFixed, setBodyPosition, setBodySize, setBodyValue, setForce, setForceFollow, setPinMotor, setSpringValue, toRpm } from '@/utility/dyn-edit.js';
import type { DynEdit, DynRef } from '@/utility/dyn-edit.js';
import { DYN_COLORS } from '@/utility/dyn-draw.js';
import { DYN_LIMITS } from '@/utility/dyn-model.js';
import type { DynAnchor, DynDoc } from '@/utility/dyn-model.js';
import { dynEditText, dynItemName } from '@/utility/dyn-text.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	doc: DynDoc;
	selected: DynRef;
	/** 再生の途中は直せない */
	disabled?: boolean;
}>();

const emit = defineEmits<{
	/** key が同じ続きの変更は、元に戻す 1 回にまとめる（空ならまとめない） */
	(ev: 'edit', doc: DynDoc, key: string): void;
	(ev: 'remove'): void;
}>();

const by = <T extends { id: string }>(kind: DynRef['kind'], list: readonly T[]) => props.selected.kind === kind ? list.find(i => i.id === props.selected.id) ?? null : null;
const body = computed(() => by('body', props.doc.bodies));
const spring = computed(() => by('spring', props.doc.springs));
const rod = computed(() => by('rod', props.doc.rods));
const pin = computed(() => by('pin', props.doc.pins));
const force = computed(() => by('force', props.doc.forces));
const link = computed(() => spring.value ?? rod.value);

type Field = { key: string; label: string; unit: string; min: number; max: number; value: number; set: (v: number) => DynEdit };

/** 画面に出す値（計算の端数の 30.000000000000004 などを見せない） */
const shown = (v: number) => Number(v.toPrecision(8));

const fields = computed((): Field[] => {
	const L = DYN_LIMITS;
	const { doc, selected: { id } } = props;
	const out: Field[] = [];
	const add = (key: string, label: string, unit: string, min: number, max: number, value: number, set: Field['set']) => out.push({ key, label, unit, min, max, value: shown(value), set });
	const b = body.value;
	if (b != null) {
		const s = b.shape;
		if (s.kind === 'circle') add('r', i18n.ts._mech._dyn.radius, 'm', ...L.size, s.r, v => setBodySize(doc, id, 'r', v));
		if (s.kind === 'box') {
			add('bw', i18n.ts._mech._dyn.width, 'm', ...L.size, s.w, v => setBodySize(doc, id, 'w', v));
			add('bh', i18n.ts._mech._dyn.height, 'm', ...L.size, s.h, v => setBodySize(doc, id, 'h', v));
		}
		add('x', 'x', 'm', -L.coord, L.coord, b.x, v => setBodyPosition(doc, id, v, b.y));
		add('y', 'y', 'm', -L.coord, L.coord, b.y, v => setBodyPosition(doc, id, b.x, v));
		add('angle', i18n.ts._mech._dyn.angle, '°', -180, 180, angleOf(b), v => rotateBody(doc, id, v));
		if (!b.fixed) {
			add('m', i18n.ts._mech._dyn.mass, 'kg', ...L.mass, b.m, v => setBodyValue(doc, id, 'm', v));
			add('vx', i18n.ts._mech._dyn.vx, 'm/s', -L.speed, L.speed, b.vx, v => setBodyValue(doc, id, 'vx', v));
			add('vy', i18n.ts._mech._dyn.vy, 'm/s', -L.speed, L.speed, b.vy, v => setBodyValue(doc, id, 'vy', v));
			add('w', i18n.ts._mech._dyn.spin, 'rad/s', -L.spin, L.spin, b.w, v => setBodyValue(doc, id, 'w', v));
		}
		add('mu', i18n.ts._mech._dyn.friction, '', 0, L.mu, b.mu, v => setBodyValue(doc, id, 'mu', v));
		add('e', i18n.ts._mech._dyn.restitution, '', 0, 1, b.e, v => setBodyValue(doc, id, 'e', v));
	}
	const s = spring.value;
	if (s != null) {
		add('k', i18n.ts._mech._dyn.stiffness, 'N/m', 0, L.k, s.k, v => setSpringValue(doc, id, 'k', v));
		add('c', i18n.ts._mech._dyn.damping, 'N·s/m', 0, L.c, s.c, v => setSpringValue(doc, id, 'c', v));
		add('L0', i18n.ts._mech._dyn.naturalLength, 'm', ...L.length, s.L0, v => setSpringValue(doc, id, 'L0', v));
	}
	const motor = pin.value?.motor;
	if (motor != null) {
		const max = Math.floor(toRpm(L.motorSpeed));
		add('rpm', i18n.ts._mech._dyn.motorSpeed, 'rpm', -max, max, toRpm(motor.w), v => setPinMotor(doc, id, { rpm: v, T: motor.T }));
		add('T', i18n.ts._mech._dyn.motorTorque, 'N·m', 0, L.torque, motor.T, v => setPinMotor(doc, id, { rpm: toRpm(motor.w), T: v }));
	}
	const f = force.value;
	if (f != null) {
		const size = Math.hypot(f.fx, f.fy);
		const deg = angleOf({ c: f.fx, s: f.fy });
		add('size', i18n.ts._mech._dyn.forceSize, 'N', 0, L.force, size, v => setForce(doc, id, v, deg));
		add('dir', i18n.ts._mech._dyn.angle, '°', -180, 180, deg, v => setForce(doc, id, size, v));
	}
	return out;
});

const anchorText = (a: DynAnchor) => a.body == null ? i18n.ts._mech._dyn.ground : dynItemName(props.doc, { kind: 'body', id: a.body });
/** 何と何をつないでいるか */
const mount = computed(() => {
	const l = link.value ?? pin.value;
	if (l != null) return i18n.tsx._mech._dyn.connects({ a: anchorText(l.a), b: anchorText(l.b) });
	return force.value == null ? '' : i18n.tsx._mech._dyn.actsOn({ name: dynItemName(props.doc, { kind: 'body', id: force.value.body }) });
});

const problem = ref('');
watch(() => props.selected, () => {
	problem.value = '';
});

function apply(r: DynEdit, key: string): void {
	problem.value = r.ok ? '' : dynEditText(r.reason);
	if (r.ok) emit('edit', r.doc, `${props.selected.id}:${key}`);
}

function onInput(f: Field, v: number): void {
	// 消して打ち直している途中と、外で値が変わって欄が書き直されたとき
	if (!Number.isFinite(v) || v === f.value) return;
	if (v < f.min || v > f.max) {
		problem.value = i18n.tsx._mech._dyn.rangeOf({ name: f.label, min: f.min, max: f.max });
		return;
	}
	apply(f.set(v), f.key);
}
</script>

<style lang="scss" module>
.title {
	font-weight: bold;
}

.fields {
	display: flex;
	flex-wrap: wrap;
	gap: 10px;
	align-items: flex-end;
}

.field {
	width: 9.5em;
}

.colors {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.color {
	width: 26px;
	height: 26px;
	border-radius: 50%;

	&:disabled {
		opacity: 0.5;
	}
}

.colorOn {
	outline: solid 2px var(--MI_THEME-fg);
	outline-offset: 2px;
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

.problem {
	font-size: 0.9em;
	color: var(--MI_THEME-error);
}
</style>
