<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 2 次元 CAE の「解く」ボタンと結果（MFM の $[cae] と編集ページで共有。Mech-Misskey で追加。mech.5。熱伝導は mech.6、読み取り・安全率・CSV・熱応力の連成は mech.11）。計算はボタンを押したときだけ、Web Worker で -->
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
		:element="elementError"
		:highlight="highlight ?? null"
		:probe="probeNode"
		:ariaLabel="ariaLabel"
		@pick="p => emit('pick', p)"
		@probe="n => probeNode = n"
		@stopped="playing = false"
	/>
	<div :class="$style.buttons">
		<button v-if="!running" class="_button" :class="[$style.button, $style.primary]" type="button" :disabled="geometry !== 'ok' || problem != null" @keydown.enter.stop @click="run(false)">
			<i class="ti ti-calculator"></i> {{ result == null ? i18n.ts._mech._cae.solve : i18n.ts._mech._cae.solveAgain }}
		</button>
		<button v-else class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="cancel">
			<i class="ti ti-player-stop"></i> {{ i18n.ts._mech._cae.cancel }}
		</button>
		<template v-if="result?.ok && result.analysis === 'static'">
			<!-- 自動の細分化（2026.12.0-mech.8）。熱伝導の温度を使っている間は、メッシュが変わると合わないので出さない。
				計算中も消さない（隣のボタンがずれて押し間違える。disabled にすると焦点が外れる） -->
			<button v-if="temperature == null" class="_button" :class="[$style.button, running || refined ? $style.busy : null]" type="button" :aria-disabled="running || refined" @keydown.enter.stop @click="running || refined || run(true)"><i class="ti ti-grid-dots"></i> {{ i18n.ts._mech._cae.refine }}</button>
			<span :class="$style.toggles" role="group" :aria-label="i18n.ts._mech._viewSwitch">
				<button v-for="q in quantities" :key="q" class="_button" :class="[$style.button, show === q ? $style.active : null]" type="button" :aria-pressed="show === q" @keydown.enter.stop @click="show = q">{{ quantityLabel(q) }}</button>
			</span>
		</template>
		<template v-if="result?.ok && result.analysis === 'modal'">
			<span :class="$style.toggles" role="group" :aria-label="i18n.ts._mech._viewSwitch">
				<button v-for="(m, i) in result.modes" :key="i" class="_button" :class="[$style.button, modeIndex === i ? $style.active : null]" type="button" :aria-pressed="modeIndex === i" @keydown.enter.stop @click="modeIndex = i; playing = false">f{{ i + 1 }}</button>
			</span>
			<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="playing = !playing">
				<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ playing ? i18n.ts._mech._cae.stop : i18n.ts._mech._cae.play }}
			</button>
		</template>
		<template v-if="buckling != null && buckling.modes.length > 0">
			<span :class="$style.toggles" role="group" :aria-label="i18n.ts._mech._viewSwitch">
				<button v-for="(m, i) in buckling.modes" :key="i" class="_button" :class="[$style.button, modeIndex === i ? $style.active : null]" type="button" :aria-pressed="modeIndex === i" @keydown.enter.stop @click="modeIndex = i; playing = false">λ{{ i + 1 }}</button>
			</span>
			<button class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="playing = !playing">
				<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ playing ? i18n.ts._mech._cae.stop : i18n.ts._mech._cae.playBuckling }}
			</button>
		</template>
		<template v-if="heatResult != null">
			<span :class="$style.toggles" role="group" :aria-label="i18n.ts._mech._viewSwitch">
				<button v-for="q in HEAT_QUANTITIES" :key="q" class="_button" :class="[$style.button, show === q ? $style.active : null]" type="button" :aria-pressed="show === q" @keydown.enter.stop @click="show = q">{{ i18n.ts._mech._cae.quantity[q] }}</button>
			</span>
			<button v-if="heatResult.frames != null" class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="toggleHeatPlay">
				<i :class="heatPlaying ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ heatPlaying ? i18n.ts._mech._cae.stop : i18n.ts._mech._cae.playHeat }}
			</button>
		</template>
		<label :class="$style.check"><input v-model="showMesh" type="checkbox"/> {{ i18n.ts._mech._cae.showMesh }}</label>
		<button v-if="csvReady" class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="downloadCsv"><i class="ti ti-download"></i> {{ i18n.ts._mech._cae.csv }}</button>
		<button v-if="canCouple && heatResult != null" class="_button" :class="$style.button" type="button" @keydown.enter.stop @click="couple"><i class="ti ti-temperature"></i> {{ i18n.ts._mech._cae.couple }}</button>
	</div>
	<div v-if="probeLines != null" :class="$style.probe" aria-live="polite">
		<span v-for="(l, i) in probeLines" :key="i">{{ l }}</span>
		<span :class="$style.probeNote">{{ i18n.ts._mech._cae.probeNote }}</span>
	</div>
	<div v-else-if="probeHint" :class="$style.note">{{ i18n.ts._mech._cae.probeHint }}</div>
	<div v-if="show === 'safety' && result?.ok && result.analysis === 'static'" :class="$style.note">{{ i18n.ts._mech._cae.safetyNote }}</div>
	<div v-if="heatResult != null && heatResult.frames == null" :class="$style.info"><span><i class="ti ti-info-circle"></i> {{ i18n.ts._mech._cae.heatSteadyHint }}</span></div>
	<div v-if="heatResult?.frames != null" :class="$style.time">
		<input v-model.number="frameIndex" type="range" min="0" :max="heatResult.frames.length - 1" step="1" :aria-label="i18n.ts._mech._cae.heatTimeLabel" @input="stopHeatPlay"/>
		<span>{{ i18n.tsx._mech._cae.heatTime({ t: fmt(heatResult.frames[frameIndex]?.t ?? 0, 3) }) }}</span>
	</div>
	<progress v-if="running" :class="$style.progress" :value="progress" max="1"></progress>
	<!-- 読み上げで知らせる入れ物は常に置き、中の文だけを出し入れする -->
	<div :class="$style.note" role="status"><template v-if="waiting">{{ i18n.ts._mech._cae.waiting }}</template><template v-else-if="!running && adapt?.stop != null">{{ i18n.ts._mech._cae.adaptStop[adapt.stop] }}</template></div>
	<div v-if="geometry !== 'ok'" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._cae.geometry[geometry] }}</div>
	<div v-else-if="problem != null" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._cae.errors[problem] }}</div>
	<div v-else-if="result != null && !result.ok" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ errorText(result.code) }}</div>
	<div v-else-if="refineError != null" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ errorText(refineError) }}</div>
	<div v-else-if="buckling != null && buckling.modes.length > 0 && buckling.modes[0].factor < 1" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._cae.bucklingNow }}</div>
	<div v-if="result?.ok" :class="$style.info">
		<span v-if="adapt == null">{{ i18n.tsx._mech._cae.meshInfo({ nodes: result.mesh.xy.length / 2, elements: result.mesh.tri.length / 6, size: fmt(result.mesh.size, 3) }) }}</span>
		<span v-else>{{ i18n.tsx._mech._cae.meshInfoRefined({ nodes: result.mesh.xy.length / 2, elements: result.mesh.tri.length / 6 }) }}</span>
		<template v-if="result.analysis === 'static'">
			<template v-if="model.ortho != null && result.field.maxStrength != null">
				<span>{{ i18n.ts._mech._cae.maxStrength }}: <b>{{ fmt(result.field.maxStrength, 3) }}</b></span>
				<span>{{ i18n.ts._mech._cae.strengthFactor }}: {{ result.field.maxStrength > 0 ? fmt(1 / result.field.maxStrength, 3) : '∞' }}</span>
			</template>
			<span v-else>{{ i18n.ts._mech._cae.maxMises }}: <b>{{ fmt(result.field.maxMises) }} MPa</b>{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._cae.safety }} {{ result.field.maxMises > 0 ? fmt(model.material.sy / result.field.maxMises, 3) : '∞' }}{{ i18n.ts._mech._punct.sep }}σy = {{ fmt(model.material.sy) }} MPa{{ i18n.ts._mech._punct.close }}</span>
			<span v-if="maxAt != null">{{ maxAt }}</span>
			<span>{{ i18n.ts._mech._cae.maxDisp }}: {{ fmt(result.field.maxDisp) }} mm</span>
			<span v-if="axisym">{{ i18n.ts._mech._cae.reactionAxial }}: Rz = {{ fmt(result.field.reaction[1]) }} N</span>
			<span v-else>{{ i18n.ts._mech._cae.reaction }}: Rx = {{ fmt(result.field.reaction[0]) }}, Ry = {{ fmt(result.field.reaction[1]) }} N</span>
			<span>{{ i18n.tsx._mech._cae.errorInfo({ eta: fmt(result.error.eta * 100, 2) }) }}</span>
			<details v-if="adapt != null">
				<summary @keydown.enter.stop>{{ i18n.ts._mech._cae.adaptLog }}</summary>
				<div v-for="(a, i) in adapt.rounds" :key="i">{{ i === 0 ? i18n.ts._mech._cae.adaptFirst : a.bore ? i18n.ts._mech._cae.adaptBore : i18n.tsx._mech._cae.adaptRound({ i }) }}: {{ i18n.tsx._mech._cae.adaptValues({ nodes: a.nodes, eta: fmt(a.eta * 100, 2) }) }}{{ i18n.ts._mech._punct.sep }}{{ adaptPeak(a.peak) }}</div>
			</details>
		</template>
		<template v-if="result.analysis === 'buckling'">
			<span v-for="(m, i) in result.buckling.modes" :key="i">{{ i18n.tsx._mech._cae.bucklingFactor({ i: i + 1, factor: fmt(m.factor) }) }}<template v-if="!m.converged">{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._cae.notConverged }}{{ i18n.ts._mech._punct.close }}</template></span>
			<span v-for="(l, i) in bucklingLines" :key="`l${i}`">{{ l }}</span>
		</template>
		<template v-if="result.analysis === 'modal'">
			<span v-for="(m, i) in result.modes" :key="i">f{{ i + 1 }} = {{ fmt(m.freq) }} Hz<template v-if="!m.converged">{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._cae.notConverged }}{{ i18n.ts._mech._punct.close }}</template></span>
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
	<div v-if="thinBore" :class="$style.note"><i class="ti ti-info-circle"></i> {{ analysis === 'heat' ? i18n.ts._mech._cae.thinBoreHeat : i18n.ts._mech._cae.thinBore }}</div>
	<div v-if="nearIncompressible" :class="$style.note"><i class="ti ti-info-circle"></i> {{ i18n.ts._mech._cae.poissonNote }}</div>
	<div v-if="peakRising" :class="$style.note"><i class="ti ti-info-circle"></i> {{ i18n.ts._mech._cae.risingNote }}</div>
	<div v-if="adapt != null && adapt.sharp.length > 0" :class="$style.note"><i class="ti ti-info-circle"></i> {{ i18n.tsx._mech._cae.sharpNote({ points: sharpPoints }) }}</div>
	<div v-if="temperature != null && result?.ok && result.analysis === 'static'" :class="$style.note">{{ i18n.ts._mech._cae.errors.refineTemp }}</div>
	<div v-if="show === 'error' && result?.ok && result.analysis === 'static'" :class="$style.note">{{ i18n.ts._mech._cae.errorNote }}</div>
	<div v-if="overYield" :class="$style.note"><i class="ti ti-info-circle"></i> {{ i18n.ts._mech._cae.overYield }}</div>
	<div v-if="bodyText != null" :class="$style.info"><span>{{ bodyText }}</span></div>
	<div v-if="loadNote != null" :class="$style.note">{{ loadNote }}</div>
	<div v-if="axisym && problem == null" :class="$style.note">{{ analysis === 'heat' ? i18n.ts._mech._cae.noteAxisymHeat : i18n.ts._mech._cae.noteAxisym }}</div>
	<div :class="$style.note">{{ analysis === 'heat' && axisym ? i18n.ts._mech._cae.noteHeatSolid : analysis === 'heat' ? i18n.ts._mech._cae.noteHeat : analysis === 'topology' ? i18n.ts._mech._cae.noteTopology : analysis === 'modal' ? i18n.ts._mech._cae.noteModal : analysis === 'buckling' ? i18n.ts._mech._cae.noteBuckling : analysisProblem(model, 'buckling') != null ? i18n.ts._mech._cae.noteStaticAxisym : i18n.ts._mech._cae.noteStatic }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onDeactivated, onUnmounted, ref, shallowRef, watch } from 'vue';
import MkCaeView from '@/components/MkCaeView.vue';
import { checkGeometry, hasBody, hasPressure, isAxisym } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import type { CaeMode } from '@/utility/cae-fem.js';
import { boreTooCoarse } from '@/utility/cae-mesh.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import { HEAT_QUANTITIES, analysisProblem } from '@/utility/cae-presets.js';
import type { CaeAnalysis, CaeQuantity } from '@/utility/cae-presets.js';
import type { CaeErrorCode, CaeRequest, CaeResult } from '@/utility/cae-run.js';
import { caeCsv, meshFingerprint, safetyFactor, splitDisp } from '@/utility/cae-export.js';
import type { CaeCsvColumn } from '@/utility/cae-export.js';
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
	/**
	 * 静解析で、一様な ΔT の代わりに使う節点ごとの温度の変化 [K]（mech.11。編集ページだけ）。
	 * fingerprint は熱伝導を解いたときのメッシュの印（作り直したメッシュと違えば解かない）
	 */
	temperature?: { dT: Float64Array; fingerprint: string } | null;
	/** 熱伝導の結果に「この温度で熱応力を解く」を出す（編集ページだけ） */
	canCouple?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'pick', p: { x: number; y: number }): void;
	/** 見ている温度（非定常は見ている時刻の値）を、熱応力に使う（mech.11） */
	(ev: 'couple', t: { T: Float64Array; time: number | null; fingerprint: string }): void;
}>();

/** 軸対称のモデルか（2026.12.0-mech.8） */
const axisym = computed(() => isAxisym(props.model));

// 直交異方性の材料（mech.8）では、ミーゼスの代わりに Tsai-Wu の強度比を出す。安全率は mech.11
const quantities = computed((): CaeQuantity[] => [props.model.ortho != null ? 'strength' : 'mises', 'safety', 'sx', 'sy', ...(axisym.value ? ['st' as const] : []), 'txy', 'disp', 'error']);

/** 軸対称では、σx・σy・τxy の欄に σr・σz・τrz が入る */
function quantityLabel(q: CaeQuantity): string {
	if (axisym.value && (q === 'sx' || q === 'sy' || q === 'txy')) return i18n.ts._mech._cae.quantityAxisym[q];
	return i18n.ts._mech._cae.quantity[q];
}

function defaultShow(a: CaeAnalysis, model: CaeModel, want?: CaeQuantity): CaeQuantity {
	const isHeat = a === 'heat';
	const ortho = model.ortho != null;
	if (want != null && (HEAT_QUANTITIES as readonly string[]).includes(want) === isHeat) {
		if (want === 'mises' && ortho) return 'strength';
		if (want === 'strength' && !ortho) return 'mises';
		if (want === 'st' && !isAxisym(model)) return ortho ? 'strength' : 'mises';
		return want;
	}
	if (isHeat) return 'temp';
	return ortho ? 'strength' : 'mises';
}

const show = ref<CaeQuantity>(defaultShow(props.analysis, props.model, props.initialShow));
const showMesh = ref(false);
const running = ref(false);
const progress = ref(0);
/** ほかの計算が終わるのを待っている（2026.12.0-mech.8） */
const waiting = ref(false);
const result = shallowRef<CaeResult | null>(null);
/** 自動の細分化が、1 回も解けずに終わった理由（前の結果は残す。2026.12.0-mech.8） */
const refineError = ref<CaeErrorCode | null>(null);
const liveMesh = shallowRef<CaeMesh | null>(null);
const liveDensity = shallowRef<Float64Array | null>(null);
const modeIndex = ref(0);
const playing = ref(false);
/** 読み取りの点（節点の番号。mech.11） */
const probeNode = ref<number | null>(null);
let job: CaeJob | null = null;

const geometry = computed(() => checkGeometry(props.model));
/** モデルの中身がこの計算に合わない理由（2026.12.0-mech.8） */
const problem = computed(() => analysisProblem(props.model, props.analysis));
/** 体積力と圧力の値（図の印には大きさが無いので、文字で出す。2026.12.0-mech.8） */
const bodyText = computed(() => {
	const m = props.model;
	// トポロジー最適化は、体積力があると断るので圧力だけに、座屈は圧力と回転を断るので加速度だけになる
	if (props.analysis === 'modal' || props.analysis === 'heat') return null;
	const parts: string[] = [];
	const b = m.body;
	const rpm = b != null ? fmt(b.omega * 60 / (2 * Math.PI)) : '';
	if (b != null && axisym.value) {
		// 軸対称では、軸の向きの加速度と、軸のまわりの回転だけ
		if (b.ay !== 0) parts.push(i18n.tsx._mech._cae.bodyAccelAxial({ a: fmt(b.ay) }));
		if (b.omega !== 0) parts.push(i18n.tsx._mech._cae.bodySpinAxis({ n: rpm }));
	} else if (b != null) {
		if (b.ax !== 0 || b.ay !== 0) parts.push(i18n.tsx._mech._cae.bodyAccel({ ax: fmt(b.ax), ay: fmt(b.ay) }));
		if (b.omega !== 0) parts.push(i18n.tsx._mech._cae.bodySpin({ n: rpm, x: fmt(b.cx), y: fmt(b.cy) }));
	}
	const ps = [...new Set((m.pressures ?? []).filter(q => q.p !== 0).map(q => fmt(q.p)))];
	if (ps.length > 0) parts.push(i18n.tsx._mech._cae.bodyPressure({ p: ps.slice(0, 4).join(', ') + (ps.length > 4 ? ', …' : '') }));
	return parts.length === 0 ? null : parts.join(i18n.ts._mech._punct.sep);
});
/** 体積力・圧力を使ったモデルでの注記（2026.12.0-mech.8） */
const loadNote = computed(() => {
	const m = props.model;
	if (props.analysis === 'modal') return (m.body?.omega ?? 0) !== 0 ? i18n.ts._mech._cae.noteModalSpin : null;
	if ((props.analysis !== 'static' && props.analysis !== 'topology') || (!hasBody(m) && !hasPressure(m))) return null;
	return i18n.ts._mech._cae.noteBody;
});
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
	if (props.analysis === 'heat' && code === 'unstable') return i18n.ts._mech._cae.errors.heatSingular;
	// 軸対称で要るのは、軸の向きを止める支えだけ
	if (axisym.value && code === 'unstable') return i18n.ts._mech._cae.errors.axisymUnstable;
	return i18n.ts._mech._cae.errors[code];
}

const selectedMode = computed((): CaeMode | null => {
	const r = result.value;
	if (r == null || !r.ok) return null;
	if (r.analysis === 'modal') return r.modes[modeIndex.value] ?? null;
	if (r.analysis === 'buckling') {
		// 座屈の形も、固有振動のモードと同じ描き方にする
		const m = r.buckling.modes[modeIndex.value];
		return m == null ? null : { freq: 0, shape: m.shape, converged: m.converged };
	}
	return null;
});

//#region 誤差の目安・自動の細分化・座屈（2026.12.0-mech.8）

/** 1 回細かくして最大の応力がこの倍率より上がったら、注意を出す（なめらかな切欠きや直交異方性の穴の縁でも、1.08 ほどまで上がることがある） */
const RISING = 1.05;

/** 要素ごとの誤差の目安 [%] */
const elementError = computed(() => {
	const r = result.value;
	return r?.ok && r.analysis === 'static' ? r.error.element.map(v => v * 100) : null;
});
const adapt = computed(() => (result.value?.ok && result.value.analysis === 'static' ? result.value.adapt ?? null : null));
/** 鋭い入り隅の座標（多いときは初めの 3 つ） */
const sharpPoints = computed(() => {
	const at = (adapt.value?.sharp ?? []).flatMap(i => (i < props.model.outline.length ? [props.model.outline[i]] : []));
	return at.slice(0, 3).map(([x, y]) => `(${fmt(x)}, ${fmt(y)})`).join(', ') + (at.length > 3 ? ', …' : '');
});
/**
 * 最大の応力が、最後の回でも上がり続けているか（支えの角や 1 点の荷重では、細かくするほど大きくなる）。
 * そういう所に最大があるときだけ出す。鋭い入り隅は sharpNote で足りる。途中と、1 回だけ細かくして止めたときは、まだ分からないので出さない
 */
const peakRising = computed(() => {
	const a = adapt.value;
	if (a == null || a.stop == null || a.singular !== 'edge') return false;
	// 中心の穴の面に節点を回して解き直したものは、同じ所を細かくしたとは限らないので比べない
	const r = a.rounds.filter(q => !q.bore);
	if (r.length < ((a.stop === 'cancelled' || a.stop === 'timeout') ? 3 : 2)) return false;
	return r[r.length - 1].peak > r[r.length - 2].peak * RISING;
});
/** 自動の細分化を終えた結果か。もう一度押しても同じ計算になるので、ボタンを休ませる（時間切れ・中止のあとは押せる） */
const refined = computed(() => {
	const stop = adapt.value?.stop;
	return stop != null && stop !== 'cancelled' && stop !== 'timeout';
});
/** 軸対称の中心の穴の半径に比べて、メッシュが粗いか */
const thinBore = computed(() => {
	const r = result.value;
	return r?.ok === true && axisym.value && boreTooCoarse(props.model, r.mesh);
});

/** 応力の粗さを知らせるポアソン比。10 MPa の圧力を受ける厚肉円筒の σr のずれは、0.3 で 0.07 MPa、0.45 で 0.2 MPa、0.49 で 0.9 MPa */
const NU_NOTE = 0.45;
/** 体積がほとんど変わらない材料を、平面ひずみか軸対称で解いたか（平面応力では、厚さの向きに縮めるので粗くならない） */
const nearIncompressible = computed(() => {
	const r = result.value;
	return r?.ok === true && r.analysis === 'static' && props.model.plane !== 'stress' && props.model.material.nu >= NU_NOTE;
});

function adaptPeak(peak: number): string {
	return props.model.ortho != null ? `1/R = ${fmt(peak, 3)}` : `σ_Mises = ${fmt(peak)} MPa`;
}

const buckling = computed(() => (result.value?.ok && result.value.analysis === 'buckling' ? result.value.buckling : null));
const bucklingLines = computed((): string[] => {
	const b = buckling.value;
	if (b == null) return [];
	const lines: string[] = [];
	if (b.stressFree) lines.push(i18n.ts._mech._cae.bucklingStressFree);
	else if (!b.complete) lines.push(b.safeUpTo > 0 ? i18n.tsx._mech._cae.bucklingIncomplete({ s: fmt(b.safeUpTo, 3) }) : i18n.ts._mech._cae.bucklingUnknown);
	else if (b.modes.length === 0) lines.push(i18n.tsx._mech._cae.bucklingNone({ s: fmt(b.safeUpTo, 3) }));
	if (b.negative != null) lines.push(i18n.tsx._mech._cae.bucklingNegative({ factor: fmt(b.negative) }) + (b.negativeConverged ? '' : `${i18n.ts._mech._punct.open}${i18n.ts._mech._cae.notConverged}${i18n.ts._mech._punct.close}`));
	// 降伏と比べるのは、要素の中で平均した応力（支えの角の特異な値で決まらないように）。直交異方性では比べない
	if (props.model.ortho == null && b.maxElementMises > 1e-6 * props.model.material.sy) {
		const y = props.model.material.sy / b.maxElementMises;
		lines.push(b.modes.length > 0 && y < b.modes[0].factor ? i18n.tsx._mech._cae.bucklingYieldFirst({ factor: fmt(y, 3) }) : i18n.tsx._mech._cae.bucklingYield({ factor: fmt(y, 3) }));
	}
	return lines;
});
//#endregion

function clear(): void {
	job?.cancel();
	job = null;
	running.value = false;
	waiting.value = false;
	result.value = null;
	refineError.value = null;
	liveMesh.value = null;
	liveDensity.value = null;
	playing.value = false;
	modeIndex.value = 0;
	stopHeatPlay();
	frameIndex.value = 0;
	probeNode.value = null;
}

// 形や条件が変わったら、古い結果は捨てる（熱応力に使う温度の分布が替わったときも。mech.11）
watch(() => [props.model, props.analysis, props.volFrac, props.temperature], clear, { deep: true });
// 解析の種類が替わったら、その種類で出せる量にする
watch(() => [props.analysis, props.model.ortho != null, axisym.value] as const, ([a]) => {
	show.value = defaultShow(a, props.model, show.value);
});

/** 細分化した a が、同じ細分化の b より節点が少ないか（節点が少なくても、誤差の目安が小さければ粗いとはみなさない） */
function coarser(a: CaeResult, b: CaeResult): boolean {
	return a.ok && b.ok && a.analysis === 'static' && b.analysis === 'static' && b.adapt != null && a.mesh.xy.length < b.mesh.xy.length && a.error.eta >= b.error.eta;
}

async function run(refine: boolean): Promise<void> {
	// 自動の細分化では、初めの途中の結果が出るまで、前の結果を残す（待っている間や、すぐ止めたときに空にならないように）
	const before = refine && result.value?.ok ? result.value : null;
	const probe = probeNode.value;
	clear();
	if (before != null) {
		result.value = before;
		probeNode.value = probe;
	}
	running.value = true;
	progress.value = 0;
	const req: CaeRequest = { analysis: props.analysis, model: props.model, modes: 4, volFrac: props.volFrac ?? 0.5 };
	// 熱応力の連成（mech.11）は静解析だけ。Worker へは素の配列で送る
	if (props.analysis === 'static' && props.temperature != null) req.temp = { dT: Array.from(props.temperature.dT), fingerprint: props.temperature.fingerprint };
	if (refine) req.refine = true;
	const current = startCae(req, (p) => {
		progress.value = p.p;
		waiting.value = p.waiting === true;
		if (p.mesh != null) liveMesh.value = p.mesh;
		if (p.density != null) liveDensity.value = p.density;
		// 自動の細分化の途中の結果。節点の番号が変わるので、読み取りの点は消す
		if (p.partial != null) {
			// 途中で止めた細分化をやり直すときは、前より粗い結果で上書きしない
			if (before != null && result.value === before && coarser(p.partial, before)) return;
			probeNode.value = null;
			result.value = p.partial;
		}
	});
	job = current;
	const r = await current.promise;
	// 途中で別の計算に替わっていたら捨てる
	if (job !== current) return;
	job = null;
	running.value = false;
	waiting.value = false;
	if (before != null && result.value === before && (!r.ok || coarser(r, before))) {
		if (!r.ok && r.code !== 'cancelled') refineError.value = r.code;
		return;
	}
	if (refine) probeNode.value = null;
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

//#region 読み取り・CSV・熱応力の連成（mech.11）

const staticField = computed(() => (result.value?.ok && result.value.analysis === 'static' ? result.value.field : null));
/** 最大のミーゼス応力（直交異方性では強度比）が出た節点の場所と、値の作り方 */
const maxAt = computed(() => {
	const f = staticField.value;
	if (f == null || !result.value?.ok) return null;
	const ortho = props.model.ortho != null && f.maxStrength != null;
	if (!((ortho ? f.maxStrength! : f.maxMises) > 0)) return null;
	const n = ortho ? f.maxStrengthNode! : f.maxMisesNode;
	const xy = result.value.mesh.xy;
	return i18n.tsx._mech._cae.maxAt({ x: fmt(xy[n * 2]), y: fmt(xy[n * 2 + 1]) });
});
/** 線形の弾性の範囲を越えているか（等方の材料だけ。直交異方性は強度比で分かる） */
const overYield = computed(() => staticField.value != null && props.model.ortho == null && staticField.value.maxMises > props.model.material.sy);
/** 静解析の結果に使った温度の変化（解いたときのもの。解いたあとで替わると結果は捨てる） */
const usedTemp = computed(() => (staticField.value != null && props.temperature != null && props.temperature.dT.length === staticField.value.mises.length ? props.temperature.dT : null));

const probeHint = computed(() => staticField.value != null || heatResult.value != null);

const probeLines = computed((): string[] | null => {
	const n = probeNode.value;
	const r = result.value;
	if (n == null || r == null || !r.ok || n < 0 || n >= r.mesh.xy.length / 2) return null;
	const at = i18n.tsx._mech._cae.probeAt({ x: fmt(r.mesh.xy[n * 2], 4), y: fmt(r.mesh.xy[n * 2 + 1], 4) });
	if (r.analysis === 'static') {
		const f = r.field;
		const sf = safetyFactor(props.model, f)[n];
		const sfText = Number.isFinite(sf) ? fmt(sf, 3) : '∞';
		const lines = [
			at,
			...(f.st != null ? [
				`ur = ${fmt(f.u[n * 2], 4)}, uz = ${fmt(f.u[n * 2 + 1], 4)} mm`,
				`σr = ${fmt(f.sx[n], 4)}, σz = ${fmt(f.sy[n], 4)}, σθ = ${fmt(f.st[n], 4)}, τrz = ${fmt(f.txy[n], 4)} MPa`,
			] : [
				`ux = ${fmt(f.u[n * 2], 4)}, uy = ${fmt(f.u[n * 2 + 1], 4)} mm`,
				`σx = ${fmt(f.sx[n], 4)}, σy = ${fmt(f.sy[n], 4)}, τxy = ${fmt(f.txy[n], 4)} MPa`,
			]),
			props.model.ortho != null && f.strength != null
				? `Tsai-Wu 1/R = ${fmt(f.strength[n], 3)}, ${i18n.ts._mech._cae.quantity.safety} R = ${sfText}`
				: `σ_Mises = ${fmt(f.mises[n], 4)} MPa, ${i18n.ts._mech._cae.quantity.safety} = ${sfText}`,
		];
		const t = usedTemp.value;
		if (t != null) lines.push(`ΔT = ${fmt(t[n], 4)} K`);
		return lines;
	}
	if (r.analysis === 'heat') {
		const h = r.heat;
		const fr = h.frames?.[Math.min(frameIndex.value, h.frames.length - 1)] ?? null;
		const lines = [at, `T = ${fmt((fr?.T ?? h.T)[n], 4)} °C`, `|q| = ${fmt((fr?.q ?? h.qmag)[n], 4)} W/m²`];
		if (fr != null) lines.push(i18n.tsx._mech._cae.heatTime({ t: fmt(fr.t, 3) }));
		return lines;
	}
	return null;
});

const csvReady = computed(() => staticField.value != null || heatResult.value != null);

/** 節点ごとの結果を CSV にして保存する（静解析は変位・応力・安全率、熱伝導は見ている時刻の温度と熱流束） */
function downloadCsv(): void {
	const r = result.value;
	if (r == null || !r.ok) return;
	let cols: CaeCsvColumn[];
	let name: string;
	if (r.analysis === 'static') {
		const f = r.field;
		const { ux, uy } = splitDisp(f.u);
		// 軸対称では、画面と同じ r・z の名前にする（列の並びは同じ）
		const names = axisym.value ? ['ur_mm', 'uz_mm', 'sr_MPa', 'sz_MPa', 'trz_MPa'] : ['ux_mm', 'uy_mm', 'sx_MPa', 'sy_MPa', 'txy_MPa'];
		cols = [
			...[ux, uy, f.sx, f.sy, f.txy].map((values, i) => ({ name: names[i], values })),
			{ name: 'mises_MPa', values: f.mises },
		];
		if (props.model.ortho != null && f.strength != null) cols.push({ name: 'tsaiwu_inv_R', values: f.strength });
		cols.push({ name: 'safety', values: safetyFactor(props.model, f) });
		const t = usedTemp.value;
		if (t != null) cols.push({ name: 'dT_K', values: t });
		// 軸対称の周方向の応力。前からの列の並びを変えないよう、いちばん後ろに足す
		if (f.st != null) cols.push({ name: 'stheta_MPa', values: f.st });
		name = 'mech-cae-static.csv';
	} else if (r.analysis === 'heat') {
		const h = r.heat;
		const fr = h.frames?.[Math.min(frameIndex.value, h.frames.length - 1)] ?? null;
		cols = fr != null
			? [{ name: 'T_C', values: fr.T }, { name: 'q_W_m2', values: fr.q }]
			: [{ name: 'T_C', values: h.T }, { name: axisym.value ? 'qr_W_m2' : 'qx_W_m2', values: h.qx }, { name: axisym.value ? 'qz_W_m2' : 'qy_W_m2', values: h.qy }, { name: 'q_W_m2', values: h.qmag }];
		name = fr != null ? `mech-cae-heat-t${Number(fr.t.toPrecision(4))}s.csv` : 'mech-cae-heat.csv';
	} else {
		return;
	}
	const text = caeCsv(r.mesh, cols);
	if (text == null) return;
	const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
	const a = window.document.createElement('a');
	a.href = url;
	a.download = name;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 見ている温度を熱応力に使う（編集ページが静解析に切り替える） */
function couple(): void {
	const r = result.value;
	if (r == null || !r.ok || r.analysis !== 'heat') return;
	const h = r.heat;
	const fr = h.frames?.[Math.min(frameIndex.value, h.frames.length - 1)] ?? null;
	emit('couple', { T: Float64Array.from(fr?.T ?? h.T), time: fr?.t ?? null, fingerprint: meshFingerprint(r.mesh, props.model) });
}
//#endregion

// 別のページに移って画面から外れたら、計算と動きを止める（出ている結果は残す）
onDeactivated(() => {
	stopHeatPlay();
	playing.value = false;
	job?.cancel();
});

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

	&:disabled,
	&.busy {
		opacity: 0.5;
	}
}

.toggles {
	display: inline-flex;
	flex-wrap: wrap;
	gap: 2px;
}

.primary {
	border-color: var(--MI_THEME-accent);
}

.active {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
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

.probe {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
	padding: 4px 6px;
	border-left: solid 2px var(--MI_THEME-accent);
}

.probeNote {
	font-size: 90%;
	opacity: 0.7;
}
</style>
