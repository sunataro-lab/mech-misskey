<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[chladni a=1 b=1 mode=5]: 4 辺とも自由の長方形の板の固有振動の節線（クラドニ図形）。押すと砂が節線に集まる（Mech-Misskey で追加。mech.12） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="chladni" :pendingHeight="input != null ? 400 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._chladni.title : ''">
	<template v-if="input != null && view.ok && current != null">
		<span ref="sceneEl" :class="$style.scene">
			<svg :class="$style.svg" :viewBox="`-4 -4 ${plateW + 8} ${plateH + 8}`" role="img" :aria-label="i18n.tsx._mech._chladni.plateLabel({ n: modeNo })">
				<rect :class="$style.plate" x="0" y="0" :width="plateW" :height="plateH"/>
				<path :class="[$style.nodal, sandPath !== '' ? $style.faint : null]" :d="nodalPath"/>
				<path v-if="sandPath !== ''" :class="$style.sand" :d="sandPath"/>
			</svg>
		</span>
		<span :class="$style.buttons">
			<!-- 名前は変えず、まいている間は押された状態（aria-pressed）で伝える。止めたあとに押すと続きからまく -->
			<button class="_button" :class="[$style.button, playing ? $style.active : null]" type="button" :aria-pressed="playing" @keydown.enter.stop @click="onSand">
				<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ i18n.ts._mech._chladni.sand }}
			</button>
			<button class="_button" :class="$style.button" type="button" :disabled="sandPath === ''" @keydown.enter.stop @click="clearSand">
				<i class="ti ti-refresh"></i> {{ i18n.ts._mech._play.reset }}
			</button>
		</span>
		<MkMfmKnob v-model="modeNo" :label="i18n.ts._mech._chladni.modeLabel" :min="1" :max="maxMode" :step="1"/>
		<span :class="$style.info">
			<span><b>{{ i18n.tsx._mech._chladni.mode({ n: modeNo, lam: fmt(current.lambda, 4) }) }}</b></span>
			<span v-if="hz != null">{{ i18n.tsx._mech._chladni.hz({ hz: fmt(hz, 4) }) }}</span>
			<span v-if="input.f != null" :class="$style.note">{{ i18n.tsx._mech._chladni.nearest({ f: fmt(input.f, 4) }) }}</span>
			<span :class="$style.note">{{ i18n.tsx._mech._chladni.size({ a: fmt(input.a, 4), b: fmt(input.b, 4), nu: fmt(input.nu, 3) }) }}</span>
			<span v-if="input.material != null" :class="$style.note">{{ i18n.tsx._mech._chladni.material({ E: fmt(input.material.E, 4), h: fmt(input.material.h, 4), rho: fmt(input.material.rho, 4) }) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._chladni.legend }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._chladni.sandNote }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { CHLADNI_MAX_MODE, ChladniSand, chladniGrid, chladniHz, nodalSegments, parseChladni, solveChladni } from '@/utility/chladni.js';
import type { ChladniInput, ChladniResult } from '@/utility/chladni.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { fmt } from '@/utility/mech-expr.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（a= b= nu= mode= f= E= h= rho=） */
	source: string;
}>();

/** 長い辺の描く幅と格子の点の数 */
const PLATE_SIZE = 280;
const GRID_LONG = 81;
/** 砂の粒の数と、集まるまでの段の数・1 秒あたりの段の数 */
const GRAINS = 1500;
const SAND_STEPS = 300;
const STEPS_PER_SECOND = 60;

const seen = ref(false);
const input: ChladniInput | null = parseChladni(props.source);

const plateW = input != null && input.a < input.b ? PLATE_SIZE * input.a / input.b : PLATE_SIZE;
const plateH = input != null && input.b < input.a ? PLATE_SIZE * input.b / input.a : PLATE_SIZE;
const gx = Math.max(11, Math.round(GRID_LONG * plateW / PLATE_SIZE));
const gy = Math.max(11, Math.round(GRID_LONG * plateH / PLATE_SIZE));

const reduceMotion = !prefer.s.animation || !prefer.s.animatedMfm || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// 解くのは見えてから 1 回だけ（ν と辺の比で決まり、モードを変えても解き直さない）
const view = computed((): { ok: false; error: string | null } | { ok: true; error: null; res: ChladniResult } => {
	if (input == null) return { ok: false, error: i18n.ts._mech._chladni.invalid };
	if (!seen.value) return { ok: false, error: null };
	return { ok: true, error: null, res: solveChladni(input.a, input.b, input.nu) };
});

const maxMode = computed(() => (view.value.ok ? Math.min(CHLADNI_MAX_MODE, view.value.res.modes.length) : 1));

/** f を書いたときは、いちばん近い振動数のモード */
function initialMode(): number {
	if (input == null) return 1;
	const v = view.value;
	if (input.f == null || input.material == null || !v.ok) return input.mode;
	const material = input.material;
	let best = 1;
	let bestErr = Infinity;
	v.res.modes.slice(0, CHLADNI_MAX_MODE).forEach((m, i) => {
		const err = Math.abs(Math.log(chladniHz(m.lambda, input.a, input.nu, material) / input.f!));
		if (err < bestErr) {
			bestErr = err;
			best = i + 1;
		}
	});
	return best;
}

const modeNo = ref(input?.mode ?? 1);
watch(() => view.value.ok, (ok) => {
	if (ok) modeNo.value = Math.min(initialMode(), maxMode.value);
}, { immediate: true });

const current = computed(() => (view.value.ok ? view.value.res.modes[Math.min(modeNo.value, view.value.res.modes.length) - 1] ?? null : null));

const hz = computed(() => (input?.material != null && current.value != null ? chladniHz(current.value.lambda, input.a, input.nu, input.material) : null));

const grid = computed(() => (current.value != null ? chladniGrid(current.value, gx, gy) : null));

function toX(i: number): number {
	return i / (gx - 1) * plateW;
}

function toY(j: number): number {
	return plateH - j / (gy - 1) * plateH;
}

const nodalPath = computed(() => {
	if (grid.value == null) return '';
	return nodalSegments(grid.value).map(([i0, j0, i1, j1]) => `M${toX(i0).toFixed(1)} ${toY(j0).toFixed(1)}L${toX(i1).toFixed(1)} ${toY(j1).toFixed(1)}`).join('');
});

// 砂
const sand = shallowRef<ChladniSand | null>(null);
const sandPath = ref('');
let stepsDone = 0;
let carry = 0;

function drawSand() {
	const s = sand.value;
	if (s == null) {
		sandPath.value = '';
		return;
	}
	const parts: string[] = [];
	for (let k = 0; k < s.xs.length; k++) {
		parts.push(`M${toX(s.xs[k]).toFixed(1)} ${toY(s.ys[k]).toFixed(1)}h1.2v1.2h-1.2z`);
	}
	sandPath.value = parts.join('');
}

const sceneEl = useTemplateRef('sceneEl');
const { playing, play, pause } = usePlayLoop(sceneEl, (dt) => {
	const s = sand.value;
	if (s == null) return false;
	carry += dt * STEPS_PER_SECOND;
	while (carry >= 1 && stepsDone < SAND_STEPS) {
		s.step();
		stepsDone++;
		carry -= 1;
	}
	drawSand();
	return stepsDone < SAND_STEPS;
});

function startSand(): ChladniSand | null {
	if (grid.value == null) return null;
	stepsDone = 0;
	carry = 0;
	sand.value = new ChladniSand(grid.value, GRAINS);
	return sand.value;
}

/** 砂をまく。動きを減らす設定では、集まった形をすぐに描く */
function onSand() {
	if (playing.value) {
		pause();
		return;
	}
	if (reduceMotion) {
		const s = startSand();
		if (s == null) return;
		for (let k = 0; k < SAND_STEPS; k++) s.step();
		stepsDone = SAND_STEPS;
		drawSand();
		return;
	}
	if (sand.value == null || stepsDone >= SAND_STEPS) startSand();
	drawSand();
	play();
}

function clearSand() {
	pause();
	sand.value = null;
	stepsDone = 0;
	drawSand();
}

// モードを変えたら砂を払う
watch(modeNo, clearSand);
</script>

<style module lang="scss">
.scene {
	display: block;
}

.svg {
	display: block;
	width: 100%;
	max-width: 320px;
	max-height: 18em;
	height: auto;
}

.plate {
	fill: color(from var(--MI_THEME-fg) srgb r g b / 0.08);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
}

.nodal {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 2;
	stroke-linecap: round;
}

.faint {
	opacity: 0.25;
}

.sand {
	fill: var(--MI_THEME-fg);
	opacity: 0.85;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	margin-top: 2px;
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

	&:disabled {
		opacity: 0.5;
	}
}

.active {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 85%;
}

.note {
	font-size: 90%;
	opacity: 0.7;
}
</style>
