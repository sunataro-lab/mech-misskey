<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[arm6 x=0.5 y=0.2 z=0.6 pitch=90]: 球面の手首を持つ 6 軸アームの逆運動学（解は 8 つまで）。目標を変えると選んだ解へ動く（Mech-Misskey で追加。mech.12） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="arm6" :pendingHeight="input != null ? 550 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._arm6.title : ''">
	<template v-if="input != null && view.ok">
		<span ref="sceneEl" :class="$style.scene">
			<MkMech3dView :frame="frame" :lines="lines" :points="points" :ariaLabel="i18n.ts._mech._arm6.viewLabel"/>
		</span>
		<span :class="$style.buttons">
			<span :class="$style.group" role="group" :aria-label="i18n.ts._mech._arm6.solutionSwitch">
				<button class="_button" :class="[$style.button, branch.shoulder === 1 ? $style.active : null]" type="button" :aria-pressed="branch.shoulder === 1" @keydown.enter.stop @click="flip('shoulder')">{{ i18n.ts._mech._arm6.flipShoulder }}</button>
				<button class="_button" :class="[$style.button, branch.elbow === 1 ? $style.active : null]" type="button" :aria-pressed="branch.elbow === 1" @keydown.enter.stop @click="flip('elbow')">{{ i18n.ts._mech._arm6.flipElbow }}</button>
				<button class="_button" :class="[$style.button, branch.wrist === 1 ? $style.active : null]" type="button" :aria-pressed="branch.wrist === 1" @keydown.enter.stop @click="flip('wrist')">{{ i18n.ts._mech._arm6.flipWrist }}</button>
			</span>
			<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="resetTarget">
				<i class="ti ti-refresh"></i> {{ i18n.ts._mech._play.reset }}
			</button>
		</span>
		<span :class="$style.knobs">
			<MkMfmKnob v-model="target.x" label="x" :min="ranges.x[0]" :max="ranges.x[1]" unit="m"/>
			<MkMfmKnob v-model="target.y" label="y" :min="ranges.y[0]" :max="ranges.y[1]" unit="m"/>
			<MkMfmKnob v-model="target.z" label="z" :min="ranges.z[0]" :max="ranges.z[1]" unit="m"/>
			<MkMfmKnob v-model="target.yaw" :label="i18n.ts._mech._arm6.yaw" :min="-180" :max="180" :step="1" unit="°"/>
			<MkMfmKnob v-model="target.pitch" :label="i18n.ts._mech._arm6.pitch" :min="-90" :max="90" :step="1" unit="°"/>
			<MkMfmKnob v-model="target.roll" :label="i18n.ts._mech._arm6.roll" :min="-180" :max="180" :step="1" unit="°"/>
		</span>
		<span :class="$style.info">
			<span v-if="view.res.kind === 'ok' && solutionIndex != null"><b>{{ i18n.tsx._mech._arm6.solution({ n: solutionIndex + 1, count: view.res.solutions.length }) }}</b></span>
			<span v-else-if="view.res.kind === 'ok'" :class="$style.warn">{{ i18n.ts._mech._arm6.noSolution }}</span>
			<span>{{ angles }}</span>
			<span v-if="view.res.kind === 'out'" :class="$style.warn">{{ view.res.tooFar ? i18n.ts._mech._arm6.tooFar : i18n.ts._mech._arm6.tooNear }}</span>
			<span v-for="w in warnings" :key="w" :class="$style.warn">{{ w }}</span>
			<span :class="$style.note">{{ i18n.tsx._mech._arm6.dims({ d1: fmt(input.d1, 3), a2: fmt(input.a2, 3), a3: fmt(input.a3, 3), d4: fmt(input.d4, 3), d6: fmt(input.d6, 3) }) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._arm6.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, reactive, ref, useTemplateRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { eulerZYX, foldDeg, forearm, forwardArm6, inverseArm6, lerpPose6, NEAR_SINGULAR, parseArm6, singularity, solutionIndexOf } from '@/utility/arm6.js';
import type { Arm6Branch, Arm6Input, Arm6Pose, Arm6Result, Mat3 } from '@/utility/arm6.js';
import type { Vec3, View3dLine, View3dPoint } from '@/utility/mech-view3d.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { fmt } from '@/utility/mech-expr.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';

const MkMech3dView = defineAsyncComponent(() => import('@/components/MkMech3dView.vue'));

const props = defineProps<{
	/** 関数の中身の原文（d1= a2= a3= d4= d6= x= y= z= yaw= pitch= roll=） */
	source: string;
}>();

/** 動きにかける時間 [s] */
const MOVE_TIME = 0.8;

const seen = ref(false);
const input: Arm6Input | null = parseArm6(props.source);

// yaw・roll は ±360 まで書けるが、スライダーは −180〜180。書いた値をスライダーの範囲に畳んでおく
// （範囲の外の値をスライダーに渡すと、動かした瞬間に端へ跳ぶため。回転は 360° ごとに同じなので向きは変わらない）
function initialTarget() {
	return { x: input?.x ?? 0, y: input?.y ?? 0, z: input?.z ?? 0, yaw: foldDeg(input?.yaw ?? 0), pitch: input?.pitch ?? 0, roll: foldDeg(input?.roll ?? 0) };
}

const target = reactive(initialTarget());
const branch = reactive<Arm6Branch>({ shoulder: 0, elbow: 0, wrist: 0 });

/** 腕の届く半径（手先まで） */
const reach = input != null ? input.a2 + forearm(input) + input.d6 : 1;

/** スライダーの範囲（届く範囲より少し広く。書いた値も入るように） */
function span(c: number, v: number): [number, number] {
	const r = 1.1 * reach;
	return [Math.min(c - r, v), Math.max(c + r, v)];
}

const ranges = input != null
	? { x: span(0, input.x), y: span(0, input.y), z: span(input.d1, input.z) }
	: { x: [0, 1] as [number, number], y: [0, 1] as [number, number], z: [0, 1] as [number, number] };

/** 図の縮尺を決める点（届く範囲の箱。動いても縮尺が変わらない） */
const frame: Vec3[] = input != null
	? [[-reach, -reach, 0], [reach, reach, input.d1 + reach], [0, 0, Math.min(0, input.d1 - reach)]]
	: [];

const reduceMotion = !prefer.s.animation || !prefer.s.animatedMfm || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function targetRotation(): Mat3 {
	return eulerZYX(target.yaw, target.pitch, target.roll);
}

function solve(): Arm6Result | null {
	if (input == null) return null;
	return inverseArm6(input, [target.x, target.y, target.z], targetRotation());
}

const view = computed((): { ok: false; error: string | null } | { ok: true; error: null; res: Arm6Result } => {
	if (input == null) return { ok: false, error: i18n.ts._mech._arm6.invalid };
	if (!seen.value) return { ok: false, error: null };
	const res = solve();
	return res == null ? { ok: false, error: i18n.ts._mech._arm6.invalid } : { ok: true, error: null, res };
});

function solutionOf(res: Arm6Result | null): { pose: Arm6Pose; index: number } | null {
	const i = solutionIndexOf(res, branch);
	return i == null || res == null || res.kind !== 'ok' ? null : { pose: res.solutions[i].pose, index: i };
}

/** 選んだ枝の解の番号。無いときは null（「解 1／n」と出さず、解が無いと出す） */
const solutionIndex = computed(() => {
	const v = view.value;
	return v.ok ? solutionOf(v.res)?.index ?? null : null;
});

// 逆運動学は見えてから解く（初めて見えたときに、選んだ解の姿勢へすぐ移す）
const pose = ref<Arm6Pose>([0, Math.PI / 2, 0, 0, 0, 0]);
let from: Arm6Pose = pose.value;
let to: Arm6Pose = pose.value;
let k = 1;
const stopSeen = watch(seen, (v) => {
	if (!v) return;
	pose.value = solutionOf(solve())?.pose ?? pose.value;
	stopSeen();
});

const sceneEl = useTemplateRef('sceneEl');
const { pause, play } = usePlayLoop(sceneEl, (dt) => {
	k = Math.min(1, k + dt / MOVE_TIME);
	const e = k * k * (3 - 2 * k);
	pose.value = lerpPose6(from, to, e);
	return k < 1;
});

/** 選んだ解へ動かす（届かないときは動かさない）。動きを減らす設定ではすぐ移る */
function moveTo() {
	const v = view.value;
	if (!v.ok) return;
	const s = solutionOf(v.res);
	if (s == null) return;
	if (reduceMotion) {
		pause();
		pose.value = s.pose;
		k = 1;
		return;
	}
	from = pose.value;
	to = s.pose;
	k = 0;
	play();
}

watch(() => [target.x, target.y, target.z, target.yaw, target.pitch, target.roll], moveTo);

function flip(key: keyof Arm6Branch) {
	branch[key] = branch[key] === 0 ? 1 : 0;
	moveTo();
}

function resetTarget() {
	pause();
	Object.assign(target, initialTarget());
	Object.assign(branch, { shoulder: 0, elbow: 0, wrist: 0 });
	pose.value = solutionOf(solve())?.pose ?? pose.value;
	k = 1;
}

function deg(a: number): string {
	return fmt(a * 180 / Math.PI, 4);
}

const angles = computed(() => pose.value.map((a, i) => `θ${i + 1} = ${deg(a)}°`).join(i18n.ts._mech._arm6.angleSeparator));

/** 小さい座標軸（x' と z'）を点 p に R の向きで */
function axisLines(p: Vec3, R: Mat3, len: number, approach: View3dLine['cls']): View3dLine[] {
	const tip = (c: number): Vec3 => [p[0] + len * R[0][c], p[1] + len * R[1][c], p[2] + len * R[2][c]];
	return [
		{ pts: [p, tip(0)], cls: 'c0', width: 1.5 },
		{ pts: [p, tip(2)], cls: approach, width: 2 },
	];
}

const lines = computed((): View3dLine[] => {
	if (input == null) return [];
	const f = forwardArm6(input, pose.value);
	const len = 0.25 * reach;
	const ground: Vec3[] = [[-0.3 * reach, -0.3 * reach, 0], [0.3 * reach, -0.3 * reach, 0], [0.3 * reach, 0.3 * reach, 0], [-0.3 * reach, 0.3 * reach, 0], [-0.3 * reach, -0.3 * reach, 0]];
	return [
		{ pts: ground, cls: 'muted' },
		{ pts: f.points, cls: 'c1', width: 5 },
		...axisLines(f.p, f.R, len, 'c2'),
		...axisLines([target.x, target.y, target.z], targetRotation(), len, 'c3'),
	];
});

const points = computed((): View3dPoint[] => {
	if (input == null) return [];
	const f = forwardArm6(input, pose.value);
	return [{ p: [0, 0, 0], kind: 'fix' }, ...f.points.slice(1, 5).map(p => ({ p, kind: 'node' as const }))];
});

const warnings = computed(() => {
	if (input == null) return [];
	const s = singularity(input, pose.value);
	const t = i18n.ts._mech._arm6;
	const out: string[] = [];
	if (s.shoulder < NEAR_SINGULAR) out.push(t.singularShoulder);
	if (Math.abs(s.elbow) < NEAR_SINGULAR) out.push(t.singularElbow);
	if (Math.abs(s.wrist) < NEAR_SINGULAR) out.push(t.singularWrist);
	return out;
});
</script>

<style module lang="scss">
.scene {
	display: block;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	margin-top: 2px;
}

// 折り返しは「初めから」のボタンと同じ並びのまま
.group {
	display: contents;
}

.button {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover:not(:disabled) {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.active {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
}

.knobs {
	display: flex;
	flex-direction: column;
	gap: 1px;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 85%;
}

.warn {
	font-size: 90%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 90%;
	opacity: 0.7;
}
</style>
