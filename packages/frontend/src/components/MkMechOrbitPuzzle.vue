<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ホーマン遷移のパズル（/mech-orbit?puzzle=…。Mech-Misskey で追加）。計算は画面だけで、共有はノートで（ログインしているときだけ） -->
<template>
<div class="_gaps">
	<div class="_panel" :class="$style.panel">
		<div :class="$style.head">
			<div>
				<div :class="$style.title" role="heading" aria-level="2"><i class="ti ti-planet"></i> {{ index + 1 }}. {{ text.title }}</div>
				<div :class="$style.desc">{{ text.description }}</div>
				<div :class="$style.small">{{ goalText }}</div>
			</div>
			<div :class="$style.nav">
				<MkButton small rounded :disabled="index <= 0" :aria-label="i18n.ts._mech._orbitPuzzle.prev" @click="goto(index - 1)"><i class="ti ti-chevron-left"></i></MkButton>
				<span>{{ index + 1 }} / {{ ORBIT_PUZZLES.length }}</span>
				<MkButton small rounded :disabled="index >= ORBIT_PUZZLES.length - 1" :aria-label="i18n.ts._mech._orbitPuzzle.next" @click="goto(index + 1)"><i class="ti ti-chevron-right"></i></MkButton>
			</div>
		</div>
	</div>

	<div :class="$style.stage">
		<svg :class="$style.svg" viewBox="-100 -100 200 200" role="img" :aria-label="sceneLabel">
			<circle cx="0" cy="0" :r="bodyR" :class="$style.planet"/>
			<circle cx="0" cy="0" :r="safeR" :class="$style.safe"/>
			<path :d="startPath" :class="$style.start"/>
			<path :d="targetPath" :class="$style.target"/>
			<path v-for="(d, i) in legPaths" :key="i" :d="d" :class="$style.leg"/>
			<g v-for="(b, i) in burnPoints" :key="`b${i}`">
				<circle :cx="b.x" :cy="b.y" r="2.6" :class="$style.burn"/>
				<text :x="b.x + 3.5" :y="b.y - 3" :class="$style.burnLabel">{{ i + 1 }}</text>
			</g>
			<circle v-if="satPoint != null" :cx="satPoint.x" :cy="satPoint.y" r="3" :class="$style.sat"/>
		</svg>
	</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<MkInput v-if="puzzle.phase != null" v-model="wait" type="number" :min="0" :max="PUZZLE_INPUT.maxWait" :step="0.1">
			<template #label>{{ i18n.ts._mech._orbitPuzzle.wait }}</template>
			<template #suffix>{{ i18n.ts._mech._orbitPuzzle.minutes }}</template>
			<template #caption>{{ i18n.ts._mech._orbitPuzzle.waitHint }}</template>
		</MkInput>
		<template v-for="(_, i) in dvs" :key="`${puzzle.key}-${i}`">
			<MkInput v-model="dvs[i]" type="number" :min="-PUZZLE_INPUT.maxDv" :max="PUZZLE_INPUT.maxDv" :step="0.1">
				<template #label>{{ i18n.tsx._mech._orbitPuzzle.burn({ n: (i + 1).toString() }) }}</template>
				<template #suffix>m/s</template>
				<template v-if="i === 0" #caption>{{ i18n.ts._mech._orbitPuzzle.burnHint }}</template>
			</MkInput>
			<!-- 手がかり: その噴射の点での今の速さと、反対の端を目標の高さにする速さ。前の噴射で失敗したときも行は残し、値を「—」にする（下が上下に動かないように） -->
			<div :class="$style.guide">
				<span>{{ i18n.ts._mech._orbitPuzzle.speedNow }}: <b>{{ result.guides[i] != null ? `${fmt1(result.guides[i].vNow)} m/s` : '—' }}</b></span>
				<span>{{ i18n.ts._mech._orbitPuzzle.speedNeed }}: <b>{{ result.guides[i] != null ? `${fmt1(result.guides[i].vNeed)} m/s` : '—' }}</b></span>
				<span>{{ i18n.tsx._mech._orbitPuzzle.burnAlt({ h: result.guides[i] != null ? fmtAlt(result.guides[i].r) : '—' }) }}</span>
			</div>
		</template>
		<div :class="$style.note">{{ i18n.ts._mech._orbitPuzzle.guideNote }}</div>
		<div :class="$style.result">
			<div>{{ i18n.ts._mech._orbitPuzzle.total }}: <b>{{ fmt1(result.totalDv) }} m/s</b>{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._orbitPuzzle.par }} {{ par }} m/s{{ i18n.ts._mech._punct.close }}</div>
			<div v-if="result.failure == null">{{ i18n.ts._mech._orbitPuzzle.final }}: {{ fmtAlt(finalOrbit.rp) }} × {{ fmtAlt(finalOrbit.ra) }} km</div>
			<div v-if="result.phaseError != null">{{ i18n.ts._mech._orbitPuzzle.phaseError }}: {{ result.phaseError.toFixed(1) }}°</div>
			<div v-if="result.failure != null" :class="$style.bad"><i class="ti ti-alert-triangle"></i> {{ failureText }}</div>
			<div v-else-if="star" :class="$style.good">★ {{ i18n.ts._mech._orbitPuzzle.starred }}</div>
			<div v-else-if="result.solved" :class="$style.good"><i class="ti ti-circle-check"></i> {{ i18n.tsx._mech._orbitPuzzle.solvedHint({ par: par.toString() }) }}</div>
		</div>
		<div :class="$style.buttons">
			<MkButton rounded @click="resetInputs"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._orbitPuzzle.reset }}</MkButton>
			<MkButton v-if="result.solved && index < ORBIT_PUZZLES.length - 1" primary rounded @click="goto(index + 1)">{{ i18n.ts._mech._orbitPuzzle.next }}</MkButton>
			<MkButton v-if="result.solved && $i != null" rounded @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._orbitPuzzle.share }}</MkButton>
		</div>
		<div :class="$style.note">{{ i18n.ts._mech._orbitPuzzle.note }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import { ORBIT_PUZZLES, PUZZLE_BODIES, PUZZLE_INPUT, flyPuzzle, puzzlePar, puzzleStar } from '@/utility/orbit-puzzles.js';
import { miLocalStorage } from '@/local-storage.js';
import { useRouter } from '@/router.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	index: number;
}>();

const SOLVED_KEY = 'miux:mechOrbitPuzzle';
const STAR_KEY = 'miux:mechOrbitPuzzleStar';

const router = useRouter();

const puzzle = computed(() => ORBIT_PUZZLES[props.index]);
const body = computed(() => PUZZLE_BODIES[puzzle.value.body]);
const par = computed(() => puzzlePar(puzzle.value));

const dvs = ref<(number | null)[]>([]);
const wait = ref<number | null>(0);

function resetInputs() {
	dvs.value = Array.from({ length: puzzle.value.burns }, () => 0);
	wait.value = 0;
}

watch(() => props.index, resetInputs, { immediate: true });

const result = computed(() => flyPuzzle(puzzle.value, dvs.value.map(v => v ?? 0), wait.value ?? 0));
const star = computed(() => puzzleStar(puzzle.value, result.value));
const finalOrbit = computed(() => result.value.legs.at(-1) ?? result.value.initial);

function remember(key: typeof SOLVED_KEY | typeof STAR_KEY) {
	let keys: string[] = [];
	try {
		const v = JSON.parse(miLocalStorage.getItem(key) ?? '[]');
		if (Array.isArray(v)) keys = v.filter((k): k is string => typeof k === 'string');
	} catch {
		// 読めなければ空から
	}
	if (keys.includes(puzzle.value.key)) return;
	try {
		miLocalStorage.setItem(key, JSON.stringify([...keys, puzzle.value.key]));
	} catch {
		// 容量が足りなければ残せないが、結果は出す
	}
}

watch([() => result.value.solved, star], ([solved, starred]) => {
	if (solved) remember(SOLVED_KEY);
	if (starred) remember(STAR_KEY);
});

type PuzzleText = { title: string; description: string };
// 組み立てのときに i18n.ts.… の部分木は {"title":…} の塊に置き換わる。矢印関数の本体の先頭に来ると構文の誤りになる
// （2026-12-15 に開発環境で起きた）。圧縮で ()=>X[k] にまとめられるので、ここでは防げず、frontend-builder の
// locale-inliner の側で括弧を付けて直した
const text = computed<PuzzleText>(() => {
	const all = i18n.ts._mech._orbitPuzzle as unknown as Record<string, PuzzleText | undefined>;
	return all[puzzle.value.key] ?? { title: puzzle.value.key, description: '' };
});
const bodyName = computed(() => puzzle.value.body === 'small' ? i18n.ts._mech._orbitPuzzle.small : i18n.ts._mech._orbit[puzzle.value.body]);
const goalText = computed(() => i18n.tsx._mech._orbitPuzzle.goal({
	body: bodyName.value,
	from: orbitText(puzzle.value.start),
	to: orbitText(puzzle.value.target),
}));

function orbitText(o: { hp: number; ha: number }): string {
	return o.hp === o.ha ? i18n.tsx._mech._orbitPuzzle.circle({ h: o.hp.toString() }) : i18n.tsx._mech._orbitPuzzle.ellipseText({ hp: o.hp.toString(), ha: o.ha.toString() });
}

const failureText = computed(() => {
	switch (result.value.failure) {
		case 'crash': return i18n.ts._mech._orbitPuzzle.crash;
		case 'escape': return i18n.ts._mech._orbitPuzzle.escape;
		case 'tooFar': return i18n.ts._mech._orbitPuzzle.tooFar;
		case 'retrograde': return i18n.ts._mech._orbitPuzzle.retrograde;
		default: return i18n.ts._mech._orbitPuzzle.inputError;
	}
});

const fmt1 = (v: number) => v.toFixed(1);
const fmtAlt = (r: number) => Math.round(r - body.value.R).toString();

//#region 図（SVG の座標 ±100。上を 0°、反時計回り）

const scaleR = computed(() => {
	const rs = [body.value.R + puzzle.value.start.ha, body.value.R + puzzle.value.target.ha];
	for (const l of result.value.legs) rs.push(Math.min(l.ra, body.value.R + puzzle.value.maxAlt));
	return 92 / Math.max(...rs);
});
const bodyR = computed(() => body.value.R * scaleR.value);
const safeR = computed(() => (body.value.R + body.value.safe) * scaleR.value);

function point(r: number, angle: number): { x: number; y: number } {
	const k = scaleR.value;
	return { x: -Math.sin(angle) * r * k, y: -Math.cos(angle) * r * k };
}

/** 近点・遠点と近点の向きの楕円の、向き a0 から a1 までの弧 */
function arc(rp: number, ra: number, periAngle: number, a0: number, a1: number): string {
	const a = (rp + ra) / 2;
	const e = (ra - rp) / (ra + rp);
	const n = 96;
	const pts: string[] = [];
	for (let i = 0; i <= n; i++) {
		const ang = a0 + (a1 - a0) * i / n;
		const nu = ang - periAngle;
		const r = a * (1 - e * e) / (1 + e * Math.cos(nu));
		const p = point(Math.min(r, ra * 1.0001), ang);
		pts.push(`${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`);
	}
	return pts.join(' ');
}

const startPath = computed(() => {
	const s = puzzle.value.start;
	return arc(body.value.R + s.hp, body.value.R + s.ha, 0, 0, Math.PI * 2);
});
const targetPath = computed(() => {
	const t = puzzle.value.target;
	// 楕円の目標は、始めの点を近点にして描く
	return arc(body.value.R + t.hp, body.value.R + t.ha, 0, 0, Math.PI * 2);
});

const legPaths = computed(() => {
	const legs = result.value.legs;
	return legs.map((l, i) => {
		const peri = Math.abs(l.burnAt - l.rp) < 1e-6 * l.rp ? l.angle : l.angle + Math.PI;
		const last = i === legs.length - 1;
		const ra = Math.min(l.ra, (body.value.R + puzzle.value.maxAlt) * 1.2);
		return arc(l.rp, ra, peri, l.angle, l.angle + (last ? Math.PI * 2 : Math.PI));
	});
});

const burnPoints = computed(() => result.value.legs.map(l => point(l.burnAt, l.angle)));
const satPoint = computed(() => {
	const t = result.value.arrival.targetAngle;
	if (t == null || result.value.failure != null) return null;
	return point(body.value.R + puzzle.value.target.hp, t);
});

const sceneLabel = computed(() => `${text.value.title}: ${goalText.value}`);

//#endregion

function goto(i: number) {
	const p = ORBIT_PUZZLES[i];
	if (p != null) router.pushByPath(`/mech-orbit?puzzle=${p.key}`);
}

function share() {
	const t = i18n.tsx._mech._orbitPuzzle.shareText({
		n: (props.index + 1).toString(),
		title: text.value.title,
		dv: fmt1(result.value.totalDv),
		star: star.value ? ' ★' : '',
	});
	os.post({ initialText: `${t}\n#MechOrbitPuzzle`, instant: true });
}
</script>

<style module lang="scss">
.guide {
	display: flex;
	flex-wrap: wrap;
	gap: 0 12px;
	margin-top: -6px;
	font-size: 85%;
	opacity: 0.85;
}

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
	background: #0b0f2e;
	border: solid 4px #141a46;
}

.svg {
	display: block;
	width: 100%;
	max-height: 420px;
}

.planet {
	fill: #3fae74;
	stroke: #1f6b47;
	stroke-width: 0.8;
}

.safe {
	fill: none;
	stroke: rgba(127, 214, 255, 0.35);
	stroke-width: 0.6;
}

.start {
	fill: none;
	stroke: rgba(255, 255, 255, 0.45);
	stroke-width: 0.8;
}

.target {
	fill: none;
	stroke: #ffd93d;
	stroke-width: 0.9;
	stroke-dasharray: 2 2;
}

.leg {
	fill: none;
	stroke: #ff4f8b;
	stroke-width: 1.1;
}

.burn {
	fill: #ffb627;
	stroke: #141a46;
	stroke-width: 0.6;
}

.burnLabel {
	fill: #fff;
	font-size: 6px;
	font-weight: bold;
}

.sat {
	fill: #3fd0ff;
	stroke: #fff;
	stroke-width: 0.6;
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
