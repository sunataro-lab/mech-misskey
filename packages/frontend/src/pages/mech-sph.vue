<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 粒子法の工房（バードストライク。Mech-Misskey で追加。mech.9）。計算は「計算する」を押してから画面の Web Worker だけで行い、サーバーには送らない（共有はノートに *.mechsph.json を添えて） -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 1100px;">
		<div :class="$style.layout">
			<div class="_panel" :class="[$style.panel, $style.main]">
				<div :class="$style.note">{{ i18n.ts._mech._sphLab.intro }}</div>
				<div ref="boxEl" :class="$style.box">
					<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="i18n.ts._mech._sphLab.scene"></canvas>
				</div>
				<div :class="$style.legend">
					<span :class="[$style.swatch, $style.birdBar]"></span>
					<span>{{ i18n.ts._mech._sphLab.birdColor }}</span>
					<span :class="[$style.swatch, $style.plateBar]"></span>
					<span>{{ i18n.ts._mech._sphLab.plateColor }}</span>
				</div>
				<MkMfmPlot v-if="plot != null" v-bind="plot.axes" :series="plot.series" :hlines="plot.hlines" xLabel="t·v/L" yLabel="p / Ps" :ariaLabel="i18n.ts._mech._sphLab.plot"/>
				<div :class="$style.info">
					<span v-if="snapshot != null">t = {{ fmt(snapshot.t * 1000, 3) }} ms</span>
					<span v-if="result != null">{{ i18n.ts._mech._sphLab.peak }}: <b>{{ fmt(result.peak / 1e6, 3) }} MPa</b>（P_H の {{ fmt(result.peak / result.pH, 2) }} 倍、t = {{ fmt(result.peakT * 1e6, 3) }} µs）</span>
					<span v-if="result != null && result.steady != null">{{ i18n.ts._mech._sphLab.steady }}: <b>{{ fmt(result.steady / 1e6, 3) }} MPa</b>（P_s の {{ fmt(result.steady / result.pS, 2) }} 倍）</span>
					<span v-if="result != null">{{ i18n.ts._mech._sphLab.defl }}: <b>{{ fmt(result.defl * 1000, 3) }} mm</b></span>
					<span v-if="snapshot != null">{{ i18n.ts._mech._sphLab.yielded }}: <b>{{ fmt(snapshot.yielded * 100, 3) }} %</b></span>
					<span v-if="stateText != null" :class="state === 'diverged' || state === 'failed' ? $style.ng : undefined">{{ stateText }}</span>
				</div>
				<div :class="$style.row">
					<MkButton v-if="state !== 'running'" primary :disabled="planned.ok !== true" @click="start"><i class="ti ti-player-play"></i> {{ i18n.ts._mech._sphLab.run }}</MkButton>
					<MkButton v-else danger @click="stop"><i class="ti ti-player-stop"></i> {{ i18n.ts._mech._sphLab.stop }}</MkButton>
				</div>
				<div :class="$style.note">{{ i18n.ts._mech._sphLab.note }}</div>
			</div>

			<div :class="$style.side">
				<!-- 鳥 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle"><i class="ti ti-feather"></i> {{ i18n.ts._mech._sphLab.bird }}</div>
					<div :class="$style.row">
						<MkInput v-for="f in BIRD_FIELDS" :key="f.key" v-model="draft[f.key]" type="number" small :class="$style.num" :disabled="state === 'running'">
							<template #label>{{ i18n.ts._mech._sphLab.fields[f.key] }}</template>
							<template v-if="f.unit !== ''" #suffix>{{ f.unit }}</template>
						</MkInput>
					</div>
				</div>
				<!-- 板 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle"><i class="ti ti-rectangle"></i> {{ i18n.ts._mech._sphLab.plate }}</div>
					<div :class="$style.row">
						<MkInput v-for="f in PLATE_FIELDS" :key="f.key" v-model="draft[f.key]" type="number" small :class="$style.num" :disabled="state === 'running'">
							<template #label>{{ i18n.ts._mech._sphLab.fields[f.key] }}</template>
							<template v-if="f.unit !== ''" #suffix>{{ f.unit }}</template>
						</MkInput>
					</div>
					<div :class="$style.note">{{ i18n.ts._mech._sphLab.plateNote }}</div>
				</div>
				<!-- 粒子と見込み -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle"><i class="ti ti-grain"></i> {{ i18n.ts._mech._sphLab.particles }}</div>
					<div :class="$style.row">
						<MkInput v-model="draft.res" type="number" small :class="$style.num" :disabled="state === 'running'">
							<template #label>{{ i18n.ts._mech._sphLab.fields.res }}</template>
						</MkInput>
						<MkButton small :disabled="state === 'running'" @click="resetDefaults"><i class="ti ti-restore"></i> {{ i18n.ts._mech._sphLab.defaults }}</MkButton>
					</div>
					<div v-if="planned.ok" :class="$style.note">
						{{ i18n.tsx._mech._sphLab.planLine({ n: planned.plan.nBird + planned.plan.nPlate + planned.plan.nClamp, steps: planned.plan.steps, dx: fmt(planned.plan.dx, 3) }) }}<br>
						P_H = ρ₀·Us·v = {{ fmt(planned.plan.pH / 1e6, 3) }} MPa（Us = {{ fmt(planned.plan.us, 4) }} m/s）、P_s = ½ρ₀v² = {{ fmt(planned.plan.pS / 1e6, 3) }} MPa
					</div>
					<div v-else :class="$style.error">{{ i18n.ts._mech._sphLab.problems[planned.code] }}</div>
				</div>

				<!-- 保存と共有 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle"><i class="ti ti-device-floppy"></i> {{ i18n.ts._mech._caeEditor.file }}</div>
					<div :class="$style.row">
						<MkButton small :disabled="!planned.ok" @click="saveFile"><i class="ti ti-download"></i> {{ i18n.ts._mech._caeEditor.save }}</MkButton>
						<MkButton small :disabled="state === 'running'" @click="openFile"><i class="ti ti-upload"></i> {{ i18n.ts._mech._caeEditor.open }}</MkButton>
						<MkButton v-if="$i != null" small :disabled="state === 'running'" @click="loadDrive"><i class="ti ti-cloud"></i> {{ i18n.ts._mech._caeEditor.openDrive }}</MkButton>
						<MkButton v-if="$i != null" small primary :disabled="sharing || !planned.ok" @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._caeEditor.share }}</MkButton>
					</div>
					<input ref="fileEl" type="file" :accept="`${SPH_FILE_SUFFIX},application/json`" style="display: none;" @change="onFileChosen"/>
					<div :class="$style.note">{{ i18n.ts._mech._sphLab.fileNote }}</div>
				</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { BIRD_DEFAULTS, birdToFile, planBird, validateSphFile } from '@/utility/sph-bird.js';
import { MAT_BIRD, MAT_CLAMP } from '@/utility/sph-solid.js';
import type { BirdInfo, BirdInput, BirdSnapshot } from '@/utility/sph-bird.js';
import { SPH_FILE_BYTES, SPH_FILE_SUFFIX, SPH_HANDOFF_KEY } from '@/utility/sph-file.js';
import { startBird } from '@/utility/sph-client.js';
import type { SphEnd, SphJob } from '@/utility/sph-client.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { fetchWithLimit } from '@/utility/stl.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** handoff なら、添付の帯が sessionStorage に置いた条件を読む（読むだけで、計算は押してから） */
	open?: string;
}>();

type Key = keyof BirdInput;
const BIRD_FIELDS: { key: Key; unit: string }[] = [
	{ key: 'D', unit: 'mm' }, { key: 'L', unit: 'mm' }, { key: 'v', unit: 'm/s' }, { key: 'rhoB', unit: 'kg/m³' }, { key: 'cB', unit: 'm/s' },
];
const PLATE_FIELDS: { key: Key; unit: string }[] = [
	{ key: 't', unit: 'mm' }, { key: 'span', unit: 'mm' }, { key: 'E', unit: 'MPa' }, { key: 'nu', unit: '' }, { key: 'rhoP', unit: 'kg/m³' }, { key: 'sy', unit: 'MPa' },
];

function initial(): BirdInput {
	if (props.open === 'handoff') {
		try {
			const raw = window.sessionStorage.getItem(SPH_HANDOFF_KEY);
			window.sessionStorage.removeItem(SPH_HANDOFF_KEY);
			const a = raw != null && raw.length <= SPH_FILE_BYTES ? validateSphFile(JSON.parse(raw)) : null;
			if (a != null) return a;
		} catch {
			// 読めなければ既定の条件
		}
	}
	return { ...BIRD_DEFAULTS };
}

const draft = ref<BirdInput>(initial());
const input = computed((): BirdInput => {
	const a = {} as BirdInput;
	for (const k of Object.keys(BIRD_DEFAULTS) as Key[]) a[k] = Number(draft.value[k]);
	return a;
});
const planned = computed(() => planBird(input.value));

function resetDefaults(): void {
	draft.value = { ...BIRD_DEFAULTS };
}

//#region 計算

type State = 'idle' | 'running' | SphEnd;
const state = ref<State>('idle');
const info = shallowRef<BirdInfo | null>(null);
const snapshot = shallowRef<BirdSnapshot | null>(null);
let job: SphJob | null = null;

function start(): void {
	if (!planned.value.ok || state.value === 'running') return;
	stop();
	info.value = null;
	snapshot.value = null;
	state.value = 'running';
	const j = startBird(input.value, {
		onInfo: (i, s) => {
			info.value = i;
			snapshot.value = s;
		},
		onFrame: s => {
			snapshot.value = s;
		},
	});
	job = j;
	j.promise.then(end => {
		if (job !== j) return;
		job = null;
		state.value = end;
	});
}

function stop(): void {
	job?.cancel();
}

const stateText = computed((): string | null => {
	switch (state.value) {
		case 'idle':
		case 'running':
			return null;
		case 'end': return i18n.ts._mech._sph.ended;
		case 'diverged': return i18n.ts._mech._sph.diverged;
		case 'timeout': return i18n.ts._mech._sphLab.timeout;
		case 'replaced': return i18n.ts._mech._sph.replaced;
		case 'cancelled': return i18n.ts._mech._sph.cancelled;
		case 'invalid':
		case 'failed':
			return i18n.ts._mech._sph.failed;
	}
});

const result = computed(() => {
	const s = snapshot.value;
	const i = info.value;
	if (s == null || i == null) return null;
	const h = s.history;
	if (h.t.length === 0) return null;
	// 鳥の長さの 1/4〜1/2 が潰れたころの真ん中の圧力の平均（よどみの圧力と比べる）
	const tv = (i.plan.tEnd / 1.25);
	let sum = 0; let n = 0;
	for (let k = 0; k < h.t.length; k++) {
		if (h.t[k] > 0.25 * tv && h.t[k] < 0.5 * tv) { sum += h.pc[k]; n++; }
	}
	const done = h.t[h.t.length - 1] >= 0.5 * tv;
	return {
		peak: h.peakPc, peakT: h.peakT, defl: h.maxDefl,
		steady: done && n > 0 ? sum / n : null,
		pH: i.plan.pH, pS: i.plan.pS,
	};
});

const plot = computed(() => {
	const s = snapshot.value;
	const i = info.value;
	if (s == null || i == null) return null;
	const tv = i.plan.tEnd / 1.25;
	const pS = i.plan.pS;
	const h = s.history;
	const pc: [number, number][] = h.t.map((t, k) => [t / tv, h.pc[k] / pS]);
	const pa: [number, number][] = h.t.map((t, k) => [t / tv, h.pAvg[k] / pS]);
	const ratio = i.plan.pH / pS;
	const axes = axesOf([pc, pa, [[0, 0], [0, ratio]]], { xRange: [0, 1.25] });
	return { axes, series: [{ points: pa, muted: true }, { points: pc }], hlines: [1, ratio] };
});

onUnmounted(() => {
	// ページを離れたら止める
	stop();
});

//#endregion

//#region 描く

const boxEl = useTemplateRef('boxEl');
const canvasEl = useTemplateRef('canvasEl');
let raf: number | null = null;
let resizeObserver: ResizeObserver | null = null;

function birdColor(v: number): string {
	const s = Math.max(0, Math.min(1, v));
	// 鳥の圧力（P_H に対して）: 水色から紫へ
	return `hsl(${Math.round(195 + 85 * s)}, 80%, ${Math.round(60 - 15 * s)}%)`;
}

function plateColor(v: number): string {
	const s = Math.max(0, Math.min(1, v));
	// 板の相当応力（降伏応力に対して）: 緑から赤へ。降伏したところは赤
	return `hsl(${Math.round(120 * (1 - s))}, 75%, 45%)`;
}

function draw(): void {
	raf = null;
	const canvas = canvasEl.value;
	const box = boxEl.value;
	const i = info.value;
	if (canvas == null || box == null) return;
	const ctx = canvas.getContext('2d');
	if (ctx == null) return;
	// まだ計算していなければ、決めた条件の見込みの大きさだけ取っておく
	if (i == null) {
		canvas.style.width = '100%';
		canvas.style.height = '0px';
		return;
	}
	const { x0, x1, y0, y1 } = i.view;
	const worldW = x1 - x0;
	const worldH = y1 - y0;
	const boxW = Math.max(1, box.clientWidth);
	let scale = boxW / worldW;
	const maxH = 420;
	if (worldH * scale > maxH) scale = maxH / worldH;
	const cssW = Math.max(1, Math.round(worldW * scale));
	const cssH = Math.max(1, Math.round(worldH * scale));
	const dpr = Math.min(3, window.devicePixelRatio || 1);
	if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
		canvas.width = Math.round(cssW * dpr);
		canvas.height = Math.round(cssH * dpr);
	}
	canvas.style.width = `${cssW}px`;
	canvas.style.height = `${cssH}px`;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, cssW, cssH);
	const s = snapshot.value;
	if (s == null) return;
	const r = Math.max(0.8, i.plan.dx / 1000 * scale * 0.5);
	const muted = getComputedStyle(canvas).getPropertyValue('--MI_THEME-divider').trim() || '#888';
	for (let k = 0; k < s.mat.length; k++) {
		const m = s.mat[k];
		ctx.fillStyle = m === MAT_BIRD ? birdColor(s.val[k]) : m === MAT_CLAMP ? muted : plateColor(s.val[k]);
		ctx.fillRect((s.pos[k * 2] - x0) * scale - r, (y1 - s.pos[k * 2 + 1]) * scale - r, 2 * r, 2 * r);
	}
}

function schedule(): void {
	if (raf == null) raf = window.requestAnimationFrame(draw);
}

watch([info, snapshot], schedule);

onMounted(() => {
	schedule();
	if (typeof ResizeObserver !== 'undefined' && boxEl.value != null) {
		resizeObserver = new ResizeObserver(schedule);
		resizeObserver.observe(boxEl.value);
	}
});

onUnmounted(() => {
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
	resizeObserver?.disconnect();
	resizeObserver = null;
});

//#endregion

//#region 保存と共有

function saveFile(): void {
	if (!planned.value.ok) return;
	const blob = new Blob([JSON.stringify(birdToFile(input.value), null, '\t')], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = window.document.createElement('a');
	a.href = url;
	a.download = `birdstrike${SPH_FILE_SUFFIX}`;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileEl = useTemplateRef('fileEl');

function openFile(): void {
	fileEl.value?.click();
}

async function onFileChosen(ev: Event): Promise<void> {
	const el = ev.target as HTMLInputElement;
	const file = el.files?.[0];
	el.value = '';
	if (file == null) return;
	if (file.size > SPH_FILE_BYTES) {
		os.alert({ type: 'error', text: i18n.ts._mech._sphFile.loadFailed });
		return;
	}
	loadText(await file.text());
}

async function loadDrive(): Promise<void> {
	const files = await chooseDriveFile({ multiple: false });
	const f = files.at(0);
	if (f == null) return;
	if (f.size > SPH_FILE_BYTES) {
		os.alert({ type: 'error', text: i18n.ts._mech._sphFile.loadFailed });
		return;
	}
	try {
		const buf = await fetchWithLimit(f.url, SPH_FILE_BYTES);
		loadText(new TextDecoder().decode(buf));
	} catch {
		os.alert({ type: 'error', text: i18n.ts._mech._sphFile.loadFailed });
	}
}

function loadText(text: string): void {
	let next: BirdInput | null = null;
	try {
		next = validateSphFile(JSON.parse(text));
	} catch {
		next = null;
	}
	if (next == null) {
		os.alert({ type: 'error', text: i18n.ts._mech._sphFile.loadFailed });
		return;
	}
	// 読むだけで、計算は押してから
	draft.value = next;
}

const sharing = ref(false);

async function share(): Promise<void> {
	if (!planned.value.ok) return;
	sharing.value = true;
	try {
		const blob = new Blob([JSON.stringify(birdToFile(input.value))], { type: 'application/json' });
		const file = await uploadFile(blob, { name: `birdstrike${SPH_FILE_SUFFIX}` }).filePromise;
		os.post({ initialText: `${i18n.ts._mech._sphLab.shareText}\n#MechSPH`, initialFiles: [file], instant: true });
	} catch {
		// 取りやめたとき・上げられなかったとき（アップロードの側で知らせる）
	} finally {
		sharing.value = false;
	}
}

//#endregion

definePage(() => ({
	title: i18n.ts._mech._sphLab.title,
	icon: 'ti ti-feather',
}));
</script>

<style lang="scss" module>
.layout {
	display: grid;
	grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
	gap: 12px;
	align-items: start;

	@media (max-width: 860px) {
		grid-template-columns: minmax(0, 1fr);
	}
}

.side {
	display: flex;
	flex-direction: column;
	gap: 12px;
}

.panel {
	padding: 12px 14px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.main {
	position: sticky;
	top: calc(var(--MI-stickyTop, 0px) + 8px);

	@media (max-width: 860px) {
		position: static;
	}
}

.subtitle {
	font-weight: bold;
}

.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.num {
	width: 9em;
}

.box {
	display: flex;
	justify-content: center;
	width: 100%;
}

.canvas {
	display: block;
	max-width: 100%;
}

.legend {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
	font-size: 80%;
	opacity: 0.85;
}

.swatch {
	display: inline-block;
	width: 48px;
	height: 8px;
	border-radius: 2px;
}

.birdBar {
	background: linear-gradient(to right, hsl(195, 80%, 60%), hsl(280, 80%, 45%));
}

.plateBar {
	background: linear-gradient(to right, hsl(120, 75%, 45%), hsl(60, 75%, 45%), hsl(0, 75%, 45%));
}

.info {
	display: flex;
	flex-direction: column;
	gap: 2px;
	font-size: 90%;
}

.note {
	font-size: 85%;
	opacity: 0.8;
}

.error,
.ng {
	color: var(--MI_THEME-error);
	font-size: 85%;
}
</style>
