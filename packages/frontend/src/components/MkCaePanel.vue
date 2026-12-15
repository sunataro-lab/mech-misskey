<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 2 次元 CAE の「解く」ボタンと結果（MFM の $[cae] と編集ページで共有。Mech-Misskey で追加。mech.5。熱伝導は mech.6）。計算はボタンを押したときだけ、Web Worker で -->
<template>
<div :class="$style.root">
	<MkCaeView
		:model="model"
		:mesh="mesh"
		:field="result?.ok && result.analysis === 'static' ? result.field : null"
		:show="show"
		:mode="selectedMode"
		:playing="playing"
		:density="density"
		:scalar="scalar"
		:heatBc="analysis === 'heat'"
		:showMesh="showMesh"
		:highlight="highlight ?? null"
		:ariaLabel="ariaLabel"
		@pick="p => emit('pick', p)"
		@stopped="playing = false"
	/>
	<div :class="$style.buttons">
		<button v-if="!running" class="_button" :class="[$style.button, $style.primary]" type="button" :disabled="geometry !== 'ok'" @click="run">
			<i class="ti ti-calculator"></i> {{ result == null ? i18n.ts._mech._cae.solve : i18n.ts._mech._cae.solveAgain }}
		</button>
		<button v-else class="_button" :class="$style.button" type="button" @click="cancel">
			<i class="ti ti-player-stop"></i> {{ i18n.ts._mech._cae.cancel }}
		</button>
		<template v-if="result?.ok && result.analysis === 'static'">
			<button v-for="q in quantities" :key="q" class="_button" :class="[$style.button, show === q ? $style.active : null]" type="button" @click="show = q">{{ i18n.ts._mech._cae.quantity[q] }}</button>
		</template>
		<template v-if="result?.ok && result.analysis === 'modal'">
			<button v-for="(m, i) in result.modes" :key="i" class="_button" :class="[$style.button, modeIndex === i ? $style.active : null]" type="button" @click="modeIndex = i; playing = false">f{{ i + 1 }}</button>
			<button class="_button" :class="$style.button" type="button" @click="playing = !playing">
				<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ playing ? i18n.ts._mech._cae.stop : i18n.ts._mech._cae.play }}
			</button>
		</template>
		<template v-if="heatResult != null">
			<button v-for="q in HEAT_QUANTITIES" :key="q" class="_button" :class="[$style.button, show === q ? $style.active : null]" type="button" @click="show = q">{{ i18n.ts._mech._cae.quantity[q] }}</button>
			<button v-if="heatResult.frames != null" class="_button" :class="$style.button" type="button" @click="toggleHeatPlay">
				<i :class="heatPlaying ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ heatPlaying ? i18n.ts._mech._cae.stop : i18n.ts._mech._cae.playHeat }}
			</button>
		</template>
		<label :class="$style.check"><input v-model="showMesh" type="checkbox"/> {{ i18n.ts._mech._cae.showMesh }}</label>
	</div>
	<div v-if="heatResult != null && heatResult.frames == null" :class="$style.info"><span><i class="ti ti-info-circle"></i> {{ i18n.ts._mech._cae.heatSteadyHint }}</span></div>
	<div v-if="heatResult?.frames != null" :class="$style.time">
		<input v-model.number="frameIndex" type="range" min="0" :max="heatResult.frames.length - 1" step="1" :aria-label="i18n.ts._mech._cae.heatTimeLabel" @input="stopHeatPlay"/>
		<span>{{ i18n.tsx._mech._cae.heatTime({ t: fmt(heatResult.frames[frameIndex]?.t ?? 0, 3) }) }}</span>
	</div>
	<progress v-if="running" :class="$style.progress" :value="progress" max="1"></progress>
	<div v-if="geometry !== 'ok'" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._cae.geometry[geometry] }}</div>
	<div v-else-if="result != null && !result.ok" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ errorText(result.code) }}</div>
	<div v-if="result?.ok" :class="$style.info">
		<span>{{ i18n.tsx._mech._cae.meshInfo({ nodes: result.mesh.xy.length / 2, elements: result.mesh.tri.length / 6, size: fmt(result.mesh.size, 3) }) }}</span>
		<template v-if="result.analysis === 'static'">
			<span v-if="model.ortho != null && result.field.maxStrength != null">{{ i18n.ts._mech._cae.maxStrength }}: <b>{{ fmt(result.field.maxStrength, 3) }}</b>（{{ i18n.ts._mech._cae.strengthFactor }} {{ result.field.maxStrength > 0 ? fmt(1 / result.field.maxStrength, 3) : '∞' }}）</span>
			<span v-else>{{ i18n.ts._mech._cae.maxMises }}: <b>{{ fmt(result.field.maxMises) }} MPa</b>（{{ i18n.ts._mech._cae.safety }} {{ fmt(model.material.sy / result.field.maxMises, 3) }}、σy = {{ fmt(model.material.sy) }} MPa）</span>
			<span>{{ i18n.ts._mech._cae.maxDisp }}: {{ fmt(result.field.maxDisp) }} mm</span>
			<span>{{ i18n.ts._mech._cae.reaction }}: Rx = {{ fmt(result.field.reaction[0]) }}, Ry = {{ fmt(result.field.reaction[1]) }} N</span>
		</template>
		<template v-if="result.analysis === 'modal'">
			<span v-for="(m, i) in result.modes" :key="i">f{{ i + 1 }} = {{ fmt(m.freq) }} Hz</span>
		</template>
		<template v-if="result.analysis === 'heat'">
			<span>{{ i18n.tsx._mech._cae.heatInfo({ min: fmt(result.heat.minT, 4), max: fmt(result.heat.maxT, 4), flux: fmt(result.heat.maxFlux, 3) }) }}</span>
			<template v-for="(b, i) in model.heat?.bcs ?? []" :key="i">
				<span v-if="result.heat.bcHeat[i] != null">{{ i18n.tsx._mech._cae.bcHeat({ target: i18n.tsx._mech._caeEditor.target[b.target.kind]({ n: b.target.i + 1 }), kind: i18n.ts._mech._caeEditor.heatKinds[b.kind], value: fmt(result.heat.bcHeat[i]!, 3) }) }}</span>
			</template>
		</template>
		<template v-if="result.analysis === 'topology'">
			<span>{{ i18n.tsx._mech._cae.topoInfo({ iteration: result.topo.iteration, volume: fmt(result.topo.volume * 100, 3), compliance: fmt(result.topo.compliance) }) }}</span>
		</template>
	</div>
	<div :class="$style.note">{{ analysis === 'heat' ? i18n.ts._mech._cae.noteHeat : analysis === 'topology' ? i18n.ts._mech._cae.noteTopology : analysis === 'modal' ? i18n.ts._mech._cae.noteModal : i18n.ts._mech._cae.noteStatic }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import MkCaeView from '@/components/MkCaeView.vue';
import { checkGeometry } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import { HEAT_QUANTITIES } from '@/utility/cae-presets.js';
import type { CaeAnalysis, CaeQuantity } from '@/utility/cae-presets.js';
import type { CaeErrorCode, CaeResult } from '@/utility/cae-run.js';
import { startCae } from '@/utility/cae-client.js';
import type { CaeJob } from '@/utility/cae-client.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	model: CaeModel;
	analysis: CaeAnalysis;
	initialShow?: CaeQuantity;
	/** トポロジー最適化の体積の割合 */
	volFrac?: number;
	highlight?: { kind: 'edge' | 'hole' | 'vertex'; i: number } | null;
	ariaLabel?: string;
}>();

const emit = defineEmits<{
	(ev: 'pick', p: { x: number; y: number }): void;
}>();

// 直交異方性の材料（mech.8）では、ミーゼスの代わりに Tsai-Wu の強度比を出す
const quantities = computed((): CaeQuantity[] => (props.model.ortho != null ? ['strength', 'sx', 'sy', 'txy', 'disp'] : ['mises', 'sx', 'sy', 'txy', 'disp']));

function defaultShow(a: CaeAnalysis, ortho: boolean, want?: CaeQuantity): CaeQuantity {
	const isHeat = a === 'heat';
	if (want != null && (HEAT_QUANTITIES as readonly string[]).includes(want) === isHeat) {
		if (want === 'mises' && ortho) return 'strength';
		if (want === 'strength' && !ortho) return 'mises';
		return want;
	}
	if (isHeat) return 'temp';
	return ortho ? 'strength' : 'mises';
}

const show = ref<CaeQuantity>(defaultShow(props.analysis, props.model.ortho != null, props.initialShow));
const showMesh = ref(false);
const running = ref(false);
const progress = ref(0);
const result = shallowRef<CaeResult | null>(null);
const liveMesh = shallowRef<CaeMesh | null>(null);
const liveDensity = shallowRef<Float64Array | null>(null);
const modeIndex = ref(0);
const playing = ref(false);
let job: CaeJob | null = null;

const geometry = computed(() => checkGeometry(props.model));
const mesh = computed(() => (result.value?.ok ? result.value.mesh : null) ?? liveMesh.value);
const density = computed(() => (result.value?.ok && result.value.analysis === 'topology' ? result.value.topo.density : null) ?? liveDensity.value);
const heatResult = computed(() => (result.value?.ok && result.value.analysis === 'heat' ? result.value.heat : null));
// 非定常の、いま見ている絵の番号（はじめは終わりの絵）
const frameIndex = ref(0);
const heatPlaying = ref(false);
let heatTimer: number | null = null;
const scalar = computed(() => {
	const h = heatResult.value;
	if (h == null) return null;
	const fr = h.frames?.[Math.min(frameIndex.value, h.frames.length - 1)] ?? null;
	if (show.value === 'flux') return { values: fr?.q ?? h.qmag, unit: 'W/m²' };
	return { values: fr?.T ?? h.T, unit: '°C', range: h.range };
});

function stopHeatPlay(): void {
	if (heatTimer != null) window.clearInterval(heatTimer);
	heatTimer = null;
	heatPlaying.value = false;
}

/** 時間を追って絵を替える（終わりの絵で止まる） */
function toggleHeatPlay(): void {
	const frames = heatResult.value?.frames;
	if (frames == null) return;
	if (heatPlaying.value) {
		stopHeatPlay();
		return;
	}
	if (frameIndex.value >= frames.length - 1) frameIndex.value = 0;
	heatPlaying.value = true;
	heatTimer = window.setInterval(() => {
		if (frameIndex.value >= frames.length - 1) {
			stopHeatPlay();
			return;
		}
		frameIndex.value++;
	}, 250);
}

function errorText(code: CaeErrorCode): string {
	if (props.analysis === 'heat' && code === 'noSupport') return i18n.ts._mech._cae.errors.heatNoBc;
	if (props.analysis === 'heat' && code === 'noLoad') return i18n.ts._mech._cae.errors.heatNoLoad;
	return i18n.ts._mech._cae.errors[code];
}

const selectedMode = computed(() => (result.value?.ok && result.value.analysis === 'modal' ? result.value.modes[modeIndex.value] ?? null : null));

function clear(): void {
	job?.cancel();
	job = null;
	running.value = false;
	result.value = null;
	liveMesh.value = null;
	liveDensity.value = null;
	playing.value = false;
	modeIndex.value = 0;
	stopHeatPlay();
	frameIndex.value = 0;
}

// 形や条件が変わったら、古い結果は捨てる
watch(() => [props.model, props.analysis, props.volFrac], clear, { deep: true });
// 解析の種類が替わったら、その種類で出せる量にする
watch(() => [props.analysis, props.model.ortho != null] as const, ([a, ortho]) => {
	show.value = defaultShow(a, ortho, show.value);
});

async function run(): Promise<void> {
	clear();
	running.value = true;
	progress.value = 0;
	const current = startCae({ analysis: props.analysis, model: props.model, modes: 4, volFrac: props.volFrac ?? 0.5 }, (p) => {
		progress.value = p.p;
		if (p.mesh != null) liveMesh.value = p.mesh;
		if (p.density != null) liveDensity.value = p.density;
	});
	job = current;
	const r = await current.promise;
	// 途中で別の計算に替わっていたら捨てる
	if (job !== current) return;
	job = null;
	running.value = false;
	result.value = r;
	// 固有振動は最初の、剛体でないモードを選ぶ
	if (r.ok && r.analysis === 'modal') {
		const i = r.modes.findIndex(m => m.freq > 1e-3);
		modeIndex.value = Math.max(0, i);
	}
	if (r.ok && r.analysis === 'heat' && r.heat.frames != null) frameIndex.value = r.heat.frames.length - 1;
}

function cancel(): void {
	job?.cancel();
}

onUnmounted(() => {
	stopHeatPlay();
	job?.cancel();
	job = null;
});

defineExpose({ run, result });
</script>

<style module lang="scss">
.root {
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px;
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

.primary {
	border-color: var(--MI_THEME-accent);
}

.active {
	background: var(--MI_THEME-accentedBg);
	border-color: var(--MI_THEME-accent);
}

.check {
	font-size: 80%;
	display: inline-flex;
	align-items: center;
	gap: 2px;
}

.progress {
	width: 100%;
}

.time {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 80%;
	font-family: monospace;

	> input {
		flex: 1;
	}
}

.error {
	font-size: 85%;
	color: var(--MI_THEME-error);
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
