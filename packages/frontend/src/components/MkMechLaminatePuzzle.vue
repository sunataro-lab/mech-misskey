<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 積層の設計パズル（/mech-laminate?puzzle=…。Mech-Misskey で追加）。計算は画面だけで、共有はノートで（ログインしているときだけ） -->
<template>
<div class="_gaps">
	<div class="_panel" :class="$style.panel">
		<div :class="$style.head">
			<div>
				<div :class="$style.title" role="heading" aria-level="2"><i class="ti ti-stack-2"></i> {{ index + 1 }}. {{ text.title }}</div>
				<div :class="$style.desc">{{ text.description }}</div>
				<div :class="$style.small">{{ goalText }}</div>
				<div v-for="r in rules" :key="r" :class="$style.small">{{ r }}</div>
			</div>
			<div :class="$style.nav">
				<MkButton small rounded :disabled="index <= 0" :aria-label="i18n.ts._mech._laminatePuzzle.prev" @click="goto(index - 1)"><i class="ti ti-chevron-left"></i></MkButton>
				<span>{{ index + 1 }} / {{ LAMINATE_PUZZLES.length }}</span>
				<MkButton small rounded :disabled="index >= LAMINATE_PUZZLES.length - 1" :aria-label="i18n.ts._mech._laminatePuzzle.next" @click="goto(index + 1)"><i class="ti ti-chevron-right"></i></MkButton>
			</div>
		</div>
	</div>

	<div :class="$style.stage">
		<svg :class="$style.svg" :viewBox="`0 0 ${W} ${height}`" role="img" :aria-label="sceneLabel">
			<defs>
				<pattern v-for="a in LAMINATE_PLY_ANGLES" :id="`${id}-${patternKey(a)}`" :key="a" width="8" height="8" patternUnits="userSpaceOnUse" :patternTransform="`rotate(${-a})`">
					<line x1="0" y1="4" x2="8" y2="4" :class="$style.fiber"/>
				</pattern>
			</defs>
			<text v-if="bands.length === 0" :x="W / 2" :y="height / 2" text-anchor="middle" :class="$style.emptyText">{{ i18n.ts._mech._laminatePuzzle.empty }}</text>
			<g v-for="b in bands" :key="b.i" :opacity="b.mirror ? 0.6 : 1">
				<rect :x="X0" :y="b.y" :width="BAND_W" :height="BAND_H - 2" rx="3" :class="[$style.band, !animate && $style.still]" :fill="b.color"/>
				<rect :x="X0" :y="b.y" :width="BAND_W" :height="BAND_H - 2" rx="3" :fill="`url(#${id}-${patternKey(b.angle)})`"/>
				<rect v-if="b.weakest" :x="X0 - 2" :y="b.y - 2" :width="BAND_W + 4" :height="BAND_H + 2" rx="4" :class="$style.weakest"/>
				<text :x="X0 - 8" :y="b.y + BAND_H / 2 + 4" text-anchor="end" :class="$style.plyLabel">{{ angleText(b.angle) }}</text>
				<text :x="X0 + BAND_W + 8" :y="b.y + BAND_H / 2 + 4" :class="$style.plyLabel">{{ factorText(b.factor) }}</text>
			</g>
			<g v-if="puzzle.symmetric && bands.length > 0">
				<line :x1="X0 - 4" :x2="X0 + BAND_W + 4" :y1="midY" :y2="midY" :class="$style.mid"/>
			</g>
		</svg>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.buttons">
			<MkButton v-for="a in LAMINATE_PLY_ANGLES" :key="a" rounded :disabled="full" :aria-label="i18n.tsx._mech._laminatePuzzle.add({ a: angleText(a) })" @click="add([a])">{{ angleText(a) }}</MkButton>
			<MkButton rounded :disabled="pairFull" :aria-label="i18n.ts._mech._laminatePuzzle.addPair" @click="add([45, -45])">±45°</MkButton>
			<MkButton rounded :disabled="plies.length === 0" :aria-label="i18n.ts._mech._laminatePuzzle.removeLast" @click="plies.pop()"><i class="ti ti-arrow-back-up"></i></MkButton>
		</div>
		<div :class="$style.note">{{ puzzle.symmetric ? i18n.tsx._mech._laminatePuzzle.halfHint({ n: limit.toString() }) : i18n.tsx._mech._laminatePuzzle.stackHint({ n: limit.toString() }) }}</div>
		<div :class="$style.result">
			<div v-if="verdict.label !== ''">{{ i18n.ts._mech._laminatePuzzle.layup }}: <b>{{ verdict.label }}</b></div>
			<div>{{ i18n.ts._mech._laminatePuzzle.plies }}: <b>{{ verdict.plies }}</b>{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._laminatePuzzle.par }} {{ puzzle.par }}{{ i18n.ts._mech._punct.close }}</div>
			<div v-if="verdict.factor != null">{{ i18n.ts._mech._laminatePuzzle.factor }}: <b>{{ factorText(verdict.factor) }}</b></div>
			<div v-if="verdict.weakest != null && verdict.factor != null && Number.isFinite(verdict.factor)">{{ i18n.tsx._mech._laminatePuzzle.weakest({ n: (verdict.weakest + 1).toString(), a: angleText(verdict.angles[verdict.weakest]) }) }}</div>
			<div v-if="verdict.failure != null && verdict.failure !== 'empty'" :class="$style.bad"><i class="ti ti-alert-triangle"></i> {{ failureText }}</div>
			<div v-else-if="star" :class="$style.good">★ {{ i18n.ts._mech._laminatePuzzle.starred }}</div>
			<div v-else-if="verdict.solved" :class="$style.good"><i class="ti ti-circle-check"></i> {{ i18n.tsx._mech._laminatePuzzle.solvedHint({ par: puzzle.par.toString() }) }}</div>
		</div>
		<div :class="$style.buttons">
			<MkButton rounded @click="resetInputs"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._laminatePuzzle.reset }}</MkButton>
			<MkButton v-if="verdict.solved && index < LAMINATE_PUZZLES.length - 1" primary rounded @click="goto(index + 1)">{{ i18n.ts._mech._laminatePuzzle.next }}</MkButton>
			<MkButton v-if="verdict.solved && $i != null" rounded @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._laminatePuzzle.share }}</MkButton>
		</div>
		<div :class="$style.note">{{ i18n.ts._mech._laminatePuzzle.note }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import { LAMINATE_PLY_ANGLES, LAMINATE_PUZZLES, inputLimit, judgeLaminate, puzzleStar } from '@/utility/laminate-puzzles.js';
import { LAMINA_PRESETS } from '@/utility/composite.js';
import { miLocalStorage } from '@/local-storage.js';
import { useRouter } from '@/router.js';
import { prefer } from '@/preferences.js';
import { genId } from '@/utility/id.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	index: number;
}>();

const SOLVED_KEY = 'miux:mechLaminatePuzzle';
const STAR_KEY = 'miux:mechLaminatePuzzleStar';

const router = useRouter();
const id = `mk-mech-laminate-${genId()}`;

const puzzle = computed(() => LAMINATE_PUZZLES[props.index]);
const limit = computed(() => inputLimit(puzzle.value));

const plies = ref<number[]>([]);

function resetInputs() {
	plies.value = [];
}

watch(() => props.index, resetInputs, { immediate: true });

const full = computed(() => plies.value.length >= limit.value);
const pairFull = computed(() => plies.value.length + 2 > limit.value);

function add(angles: number[]) {
	if (plies.value.length + angles.length > limit.value) return;
	plies.value.push(...angles);
}

const verdict = computed(() => judgeLaminate(puzzle.value, plies.value));
const star = computed(() => puzzleStar(puzzle.value, verdict.value));

function remember(key: typeof SOLVED_KEY | typeof STAR_KEY) {
	let keys: string[] = [];
	try {
		const v = JSON.parse(miLocalStorage.getItem(key) ?? '[]');
		if (Array.isArray(v)) keys = v.filter((k): k is string => typeof k === 'string');
	} catch {
		// 読めなければ空から
	}
	if (keys.includes(puzzle.value.key)) return;
	miLocalStorage.setItem(key, JSON.stringify([...keys, puzzle.value.key]));
}

watch([() => verdict.value.solved, star], ([solved, starred]) => {
	if (solved) remember(SOLVED_KEY);
	if (starred) remember(STAR_KEY);
});

type PuzzleText = { title: string; description: string };
const text = computed<PuzzleText>(() => (i18n.ts._mech._laminatePuzzle as unknown as Record<string, PuzzleText | undefined>)[puzzle.value.key] ?? { title: puzzle.value.key, description: '' });

const LOAD_NAMES = ['Nx', 'Ny', 'Nxy', 'Mx', 'My', 'Mxy'] as const;
const goalText = computed(() => {
	const p = puzzle.value;
	const loads = [...p.N, ...p.M]
		.map((v, i) => (v === 0 ? null : `${LOAD_NAMES[i]} = ${v} ${i < 3 ? 'N/mm' : 'N·mm/mm'}`))
		.filter((s): s is string => s != null)
		.join(', ');
	return i18n.tsx._mech._laminatePuzzle.goal({ mat: `${p.mat.toUpperCase()} (${LAMINA_PRESETS[p.mat].name})`, loads });
});
const rules = computed(() => {
	const p = puzzle.value;
	const out: string[] = [p.symmetric ? i18n.ts._mech._laminatePuzzle.symmetricRule : i18n.ts._mech._laminatePuzzle.freeRule];
	if (p.balanced) out.push(i18n.ts._mech._laminatePuzzle.balancedRule);
	return out;
});

const failureText = computed(() => {
	switch (verdict.value.failure) {
		case 'unbalanced': return i18n.ts._mech._laminatePuzzle.unbalanced;
		case 'weak': return i18n.ts._mech._laminatePuzzle.weak;
		default: return i18n.ts._mech._laminatePuzzle.inputError;
	}
});

function angleText(a: number): string {
	return a > 0 && a < 90 ? `+${a}°` : a < 0 ? `−${-a}°` : `${a}°`;
}

function factorText(f: number): string {
	if (!Number.isFinite(f)) return '∞';
	return f >= 100 ? '≥ 100' : f.toFixed(2);
}

function patternKey(a: number): string {
	return a < 0 ? `m${-a}` : `p${a}`;
}

//#region 図（下から上へ。1 層を帯 1 本で描き、倍率で色を付ける）

const W = 320;
const X0 = 70;
const BAND_W = 180;
const BAND_H = 16;
const PAD = 14;

const height = computed(() => PAD * 2 + Math.max(verdict.value.angles.length, 4) * BAND_H);
const animate = computed(() => prefer.s.animation);

function colorOf(f: number): string {
	// 1 未満は赤、1 以上は余裕が大きいほど濃い緑（2 で頭打ち）
	if (f < 1) return 'hsl(0, 75%, 58%)';
	const k = Math.min(1, f - 1);
	return `hsl(${120 + 20 * k}, ${45 + 20 * k}%, ${62 - 22 * k}%)`;
}

const bands = computed(() => {
	const v = verdict.value;
	const n = v.angles.length;
	const half = plies.value.length;
	return v.angles.map((angle, i) => {
		const factor = v.plyFactors[i] ?? Infinity;
		return {
			i,
			angle,
			factor,
			y: PAD + (n - 1 - i) * BAND_H,
			color: v.plyFactors.length > 0 ? colorOf(factor) : 'var(--MI_THEME-panel)',
			weakest: v.weakest === i && v.factor != null && v.factor < 1,
			mirror: puzzle.value.symmetric && i >= half,
		};
	});
});
const midY = computed(() => PAD + (verdict.value.angles.length / 2) * BAND_H - 1);

const sceneLabel = computed(() => `${text.value.title}: ${goalText.value} ${verdict.value.label}`);

//#endregion

function goto(i: number) {
	const p = LAMINATE_PUZZLES[i];
	if (p != null) router.pushByPath(`/mech-laminate?puzzle=${p.key}`);
}

function share() {
	const t = i18n.tsx._mech._laminatePuzzle.shareText({
		n: (props.index + 1).toString(),
		title: text.value.title,
		layup: verdict.value.label,
		plies: verdict.value.plies.toString(),
		star: star.value ? ' ★' : '',
	});
	os.post({ initialText: `${t}\n#MechLaminatePuzzle`, instant: true });
}
</script>

<style module lang="scss">
.panel {
	padding: 16px;
	border-radius: 16px;
}

.head {
	display: flex;
	gap: 12px;
	justify-content: space-between;
	flex-wrap: wrap;
}

.title {
	font-weight: bold;
	font-size: 110%;
}

.desc {
	margin-top: 4px;
}

.small {
	margin-top: 4px;
	font-size: 85%;
	opacity: 0.8;
}

.nav {
	display: flex;
	align-items: center;
	gap: 8px;
}

.stage {
	border-radius: 20px;
	overflow: hidden;
	background: #1d2433;
	border: solid 4px #2b3550;
}

.svg {
	display: block;
	width: 100%;
	max-height: 420px;
}

.band {
	stroke: #0e1320;
	stroke-width: 1;
	transition: fill 0.3s ease;

	@media (prefers-reduced-motion: reduce) {
		transition: none;
	}
}

.still {
	transition: none;
}

.fiber {
	stroke: rgba(14, 19, 32, 0.35);
	stroke-width: 1.2;
}

.weakest {
	fill: none;
	stroke: #ffd93d;
	stroke-width: 2;
	stroke-dasharray: 4 3;
}

.plyLabel {
	fill: #e8ecf5;
	font-size: 11px;
	font-variant-numeric: tabular-nums;
}

.emptyText {
	fill: #e8ecf5;
	font-size: 12px;
	opacity: 0.7;
}

.mid {
	stroke: #ffd93d;
	stroke-width: 1;
	stroke-dasharray: 3 3;
}

.result {
	display: grid;
	gap: 4px;
	font-variant-numeric: tabular-nums;
}

.good {
	color: var(--MI_THEME-success);
	font-weight: bold;
}

.bad {
	color: var(--MI_THEME-error);
	font-weight: bold;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	justify-content: center;
}

.note {
	font-size: 85%;
	opacity: 0.7;
}
</style>
