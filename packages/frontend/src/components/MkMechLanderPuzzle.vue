<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 着陸のパズル（/mech-lander?puzzle=…。Mech-Misskey で追加）。噴射の計画を区間ごとに入れて「飛ばす」で結果を見る。計算は画面だけで、共有はノートで（ログインしているときだけ） -->
<template>
<div class="_gaps">
	<div class="_panel" :class="$style.panel">
		<div :class="$style.head">
			<div>
				<div :class="$style.title" role="heading" aria-level="2"><i class="ti ti-rocket"></i> {{ index + 1 }}. {{ text.title }}</div>
				<div :class="$style.desc">{{ text.desc }}</div>
				<div :class="$style.small">{{ i18n.ts._mech._landerPuzzle.commonNote }}</div>
			</div>
			<div :class="$style.nav">
				<MkButton small rounded type="button" :disabled="index <= 0" :aria-label="i18n.ts._mech._landerPuzzle.prev" @keydown.enter.stop @click="goto(index - 1)"><i class="ti ti-chevron-left"></i></MkButton>
				<span>{{ index + 1 }} / {{ LANDER_PUZZLES.length }}</span>
				<MkButton small rounded type="button" :disabled="index >= LANDER_PUZZLES.length - 1" :aria-label="i18n.ts._mech._landerPuzzle.next" @keydown.enter.stop @click="goto(index + 1)"><i class="ti ti-chevron-right"></i></MkButton>
			</div>
		</div>
	</div>

	<div class="_panel" :class="$style.panel">
		<div :class="$style.subtitle">{{ i18n.ts._mech._landerPuzzle.start }}</div>
		<dl :class="$style.facts">
			<div><dt>{{ i18n.ts._mech._landerPuzzle.body }}</dt><dd>{{ i18n.tsx._mech._landerPuzzle.bodyGravity({ body: bodyName, g: gravity.toFixed(2) }) }}</dd></div>
			<div><dt>{{ i18n.ts._mech._landerPuzzle.height }}</dt><dd>{{ num(puzzle.start.height) }} m</dd></div>
			<div><dt>{{ i18n.ts._mech._landerPuzzle.vSpeed }}</dt><dd>{{ vText(puzzle.start.vy) }}</dd></div>
			<div><dt>{{ i18n.ts._mech._landerPuzzle.hSpeed }}</dt><dd>{{ hText(puzzle.start.vx) }}</dd></div>
			<div><dt>{{ i18n.ts._mech._landerPuzzle.padDistance }}</dt><dd>{{ padText }}</dd></div>
			<div><dt>{{ i18n.ts._mech._landerPuzzle.padWidth }}</dt><dd>{{ num(padWidth) }} m</dd></div>
			<div><dt>{{ i18n.ts._mech._landerPuzzle.fuel }}</dt><dd>{{ num(puzzle.fuel) }} kg</dd></div>
			<div v-if="puzzle.maxThrottle != null"><dt>{{ i18n.ts._mech._landerPuzzle.maxThrottle }}</dt><dd>{{ puzzle.maxThrottle }}%</dd></div>
		</dl>
		<div :class="$style.small">{{ landerText }}</div>
		<div :class="$style.small">{{ limitsText }}</div>
	</div>

	<div :class="$style.stage">
		<svg :class="$style.svg" :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`" role="img" :aria-label="sceneLabel">
			<polygon :points="terrainPoints" :class="$style.ground"/>
			<line :x1="sx(-padWidth / 2)" :y1="sy(0)" :x2="sx(padWidth / 2)" :y2="sy(0)" :class="$style.pad"/>
			<g v-for="l in segLines" :key="`h${l.n}`">
				<line :x1="PAD_L" :y1="l.y" :x2="VIEW_W - PAD_R" :y2="l.y" :class="$style.segLine"/>
				<text :x="VIEW_W - PAD_R - 2" :y="l.y - 2" text-anchor="end" :class="$style.segLabel">{{ l.n }}</text>
			</g>
			<polyline v-if="pathPoints !== ''" :points="pathPoints" :class="$style.path"/>
			<path :d="shipPath" :class="$style.ship"/>
			<template v-if="endMark != null">
				<circle v-if="endMark.kind === 'landed'" :cx="endMark.x" :cy="endMark.y" r="4" :class="$style.landedMark"/>
				<path v-else :d="`M${endMark.x - 4} ${endMark.y - 4} L${endMark.x + 4} ${endMark.y + 4} M${endMark.x - 4} ${endMark.y + 4} L${endMark.x + 4} ${endMark.y - 4}`" :class="$style.crashMark"/>
			</template>
			<text :x="PAD_L + 2" :y="PAD_T + 9" :class="$style.axisLabel">{{ num(Math.round(view.yMax)) }} m</text>
			<text :x="PAD_L + 2" :y="VIEW_H - PAD_B - 3" :class="$style.axisLabel">{{ i18n.tsx._mech._landerPuzzle.span({ w: num(Math.round(view.xMax - view.xMin)) }) }}</text>
		</svg>
	</div>
	<div :class="$style.note">{{ i18n.ts._mech._landerPuzzle.figNote }}</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div v-for="(seg, i) in plan" :key="`${puzzle.key}-${i}`" :class="$style.segment">
			<div :class="$style.subtitle">{{ i18n.tsx._mech._landerPuzzle.segment({ n: (i + 1).toString() }) }}</div>
			<div :class="$style.segInputs">
				<MkInput v-model="seg.height" type="number" :min="LANDER_PUZZLE_INPUT.height.min" :max="LANDER_PUZZLE_INPUT.height.max" :step="1">
					<template #label>{{ i18n.ts._mech._landerPuzzle.segHeight }}</template>
					<template #suffix>m</template>
				</MkInput>
				<MkInput v-model="seg.throttle" type="number" :min="LANDER_PUZZLE_INPUT.throttle.min" :max="maxThrottle" :step="1">
					<template #label>{{ i18n.ts._mech._landerPuzzle.throttle }}</template>
					<template #suffix>%</template>
				</MkInput>
				<MkInput v-model="seg.angle" type="number" :min="LANDER_PUZZLE_INPUT.angle.min" :max="LANDER_PUZZLE_INPUT.angle.max" :step="1">
					<template #label>{{ i18n.ts._mech._landerPuzzle.angle }}</template>
					<template #suffix>°</template>
				</MkInput>
			</div>
		</div>
		<!-- aria-live は常にある要素に付ける（v-if の要素に付けると、現れたときに読み上げられないことがある） -->
		<div class="_gaps_s" aria-live="polite">
			<div :class="$style.note">{{ i18n.ts._mech._landerPuzzle.segHint }}</div>
			<div v-if="problem != null" :class="$style.bad"><i class="ti ti-alert-triangle"></i> {{ problem }}</div>
		</div>
		<div :class="$style.buttons">
			<MkButton primary rounded type="button" :disabled="problem != null" @keydown.enter.stop @click="fly"><i class="ti ti-rocket"></i> {{ i18n.ts._mech._landerPuzzle.fly }}</MkButton>
		</div>

		<div aria-live="polite">
			<!-- 同じ結果が続いても読み上げられるよう、飛ばすたびに作り直す -->
			<div v-if="result != null" :key="flights" :class="$style.result">
				<div v-if="result.landed" :class="$style.good"><i class="ti ti-circle-check"></i> {{ i18n.ts._mech._landerPuzzle.landed }}</div>
				<div v-else :class="$style.bad"><i class="ti ti-alert-triangle"></i> {{ outcomeText }}</div>
				<template v-if="result.touchdown != null">
					<div :class="{ [$style.bad]: touch.vy > LANDING.vy }">{{ i18n.ts._mech._landerPuzzle.touchVy }}: <b>{{ touch.vy.toFixed(2) }} m/s</b>{{ i18n.tsx._mech._landerPuzzle.limitNote({ max: `${LANDING.vy} m/s` }) }}</div>
					<div :class="{ [$style.bad]: touch.vx > LANDING.vx }">{{ i18n.ts._mech._landerPuzzle.touchVx }}: <b>{{ touch.vx.toFixed(2) }} m/s</b>{{ i18n.tsx._mech._landerPuzzle.limitNote({ max: `${LANDING.vx} m/s` }) }}</div>
					<div :class="{ [$style.bad]: touch.tilt > tiltLimitDeg }">{{ i18n.ts._mech._landerPuzzle.touchTilt }}: <b>{{ touch.tilt.toFixed(1) }}°</b>{{ i18n.tsx._mech._landerPuzzle.limitNote({ max: `${tiltLimitDeg}°` }) }}</div>
				</template>
				<div>{{ i18n.ts._mech._landerPuzzle.fuelUsed }}: <b>{{ result.fuelUsed.toFixed(1) }} kg</b>{{ i18n.tsx._mech._landerPuzzle.parNote({ par: `${par} kg` }) }}</div>
				<div>{{ i18n.ts._mech._landerPuzzle.time }}: {{ result.time.toFixed(1) }} s</div>
				<div v-if="result.cutAt != null">{{ i18n.tsx._mech._landerPuzzle.cut({ t: result.cutAt.toFixed(1) }) }}</div>
				<div v-if="star" :class="$style.good">★ {{ i18n.ts._mech._landerPuzzle.starred }}</div>
				<div v-else-if="result.landed" :class="$style.good">{{ i18n.tsx._mech._landerPuzzle.solvedHint({ par: par.toString() }) }}</div>
			</div>
			<div v-else :class="$style.note">{{ i18n.ts._mech._landerPuzzle.notFlown }}</div>
		</div>

		<div :class="$style.buttons">
			<MkButton rounded type="button" @keydown.enter.stop @click="resetInputs"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._landerPuzzle.reset }}</MkButton>
			<MkButton v-if="result?.landed && index < LANDER_PUZZLES.length - 1" primary rounded type="button" @keydown.enter.stop @click="goto(index + 1)">{{ i18n.ts._mech._landerPuzzle.next }}</MkButton>
			<MkButton v-if="result?.landed && $i != null" rounded type="button" @keydown.enter.stop @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._landerPuzzle.share }}</MkButton>
		</div>
		<div :class="$style.note">{{ i18n.tsx._mech._landerPuzzle.note({ dt: LANDER_GAME.dt.toString() }) }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import { LANDER, LANDER_BODIES, LANDER_GAME, LANDING, groundHeight } from '@/utility/lander-game.js';
import {
	LANDER_PUZZLES, LANDER_PUZZLE_INPUT, LANDER_PUZZLE_MAX_TIME, emptyPlan, flyLanderPuzzle, landerPuzzlePar, landerPuzzleStar, puzzleWorld, validPlan,
} from '@/utility/lander-puzzles.js';
import type { LanderPlanSegment, LanderPuzzleResult } from '@/utility/lander-puzzles.js';
import { miLocalStorage } from '@/local-storage.js';
import { useRouter } from '@/router.js';
import { prefer } from '@/preferences.js';
import number from '@/filters/number.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	index: number;
}>();

const SOLVED_KEY = 'miux:mechLanderPuzzle';
const STAR_KEY = 'miux:mechLanderPuzzleStar';
const DEG = Math.PI / 180;

const router = useRouter();

const puzzle = computed(() => LANDER_PUZZLES[Math.min(Math.max(0, Math.trunc(props.index) || 0), LANDER_PUZZLES.length - 1)]);
const world = computed(() => puzzleWorld(puzzle.value));
const padWidth = computed(() => world.value.pad.x1 - world.value.pad.x0);
const gravity = computed(() => LANDER_BODIES[puzzle.value.body].g);
const maxThrottle = computed(() => puzzle.value.maxThrottle ?? LANDER_PUZZLE_INPUT.throttle.max);
const par = computed(() => landerPuzzlePar(puzzle.value));
const tiltLimitDeg = Math.round(LANDING.tilt / DEG);

type PlanInput = { height: number | null; throttle: number | null; angle: number | null };
const plan = ref<PlanInput[]>([]);
const result = shallowRef<LanderPuzzleResult | null>(null);
/** 飛ばした回数 */
const flights = ref(0);

function resetInputs() {
	plan.value = emptyPlan(puzzle.value).map(s => ({ ...s }));
	clearResult();
}

const num = (v: number) => number(v);

//#region 入力の確かめ（validPlan と同じ決まりで、だめな理由を出す）

// _landerPuzzle の文は入れ子（問題ごとの文）を持つので、変数に取らず鍵を 1 つずつ引く（変数に取ると本番ビルドの文言の埋め込みで止まる）
const problem = computed<string | null>(() => {
	const I = LANDER_PUZZLE_INPUT;
	let prev = Infinity;
	for (let k = 0; k < plan.value.length; k++) {
		const s = plan.value[k];
		const n = (k + 1).toString();
		if (![s.height, s.throttle, s.angle].every(v => typeof v === 'number' && Number.isFinite(v))) return i18n.tsx._mech._landerPuzzle.invalidEmpty({ n });
		const height = s.height as number;
		if (height < I.height.min || height > I.height.max) return i18n.tsx._mech._landerPuzzle.invalidHeight({ n, min: I.height.min.toString(), max: I.height.max.toString() });
		if (height > prev) return i18n.tsx._mech._landerPuzzle.invalidOrder({ n });
		const throttle = s.throttle as number;
		if (throttle < I.throttle.min || throttle > maxThrottle.value) return i18n.tsx._mech._landerPuzzle.invalidThrottle({ n, min: I.throttle.min.toString(), max: maxThrottle.value.toString() });
		const angle = s.angle as number;
		if (angle < I.angle.min || angle > I.angle.max) return i18n.tsx._mech._landerPuzzle.invalidAngle({ n, min: I.angle.min.toString(), max: I.angle.max.toString() });
		prev = height;
	}
	if (!validPlan(puzzle.value, planNumbers())) return i18n.ts._mech._landerPuzzle.inputError;
	return null;
});

function planNumbers(): LanderPlanSegment[] {
	return plan.value.map(s => ({ height: s.height ?? NaN, throttle: s.throttle ?? NaN, angle: s.angle ?? NaN }));
}

//#endregion

//#region 飛ばす・結果

function fly() {
	if (problem.value != null) return;
	const r = flyLanderPuzzle(puzzle.value, planNumbers());
	result.value = r;
	flights.value++;
	if (r.landed) remember(SOLVED_KEY);
	if (landerPuzzleStar(puzzle.value, r)) remember(STAR_KEY);
	startAnim();
}

function clearResult() {
	stopAnim();
	result.value = null;
}

const star = computed(() => result.value != null && landerPuzzleStar(puzzle.value, result.value));

const touch = computed(() => {
	const t = result.value?.touchdown;
	return t == null ? { vy: 0, vx: 0, tilt: 0 } : { vy: Math.max(0, -t.vy), vx: Math.abs(t.vx), tilt: Math.abs(t.angle) / DEG };
});

const outcomeText = computed(() => {
	const r = result.value;
	const t = i18n.ts._mech._landerPuzzle;
	if (r == null) return '';
	if (r.failure === 'input') return t.inputError;
	if (r.failure === 'timeout') return i18n.tsx._mech._landerPuzzle.timeout({ max: LANDER_PUZZLE_MAX_TIME.toString() });
	switch (r.reason) {
		case 'tooFast': return t.reasonTooFast;
		case 'sideways': return t.reasonSideways;
		case 'tilt': return t.reasonTilt;
		case 'offPad': return t.reasonOffPad;
		case 'terrain': return t.reasonTerrain;
		case 'side': return t.reasonSide;
		case 'top': return t.reasonTop;
		default: return t.reasonInvalid;
	}
});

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

//#endregion

//#region 文言

type PuzzleText = { title: string; desc: string };
// i18n.ts.… の部分木の扱いは MkMechOrbitPuzzle.vue の text と同じ（組み立てのときの locale-inliner の注意を参照）
const text = computed<PuzzleText>(() => {
	const all = i18n.ts._mech._landerPuzzle as unknown as Record<string, PuzzleText | undefined>;
	return all[puzzle.value.key] ?? { title: puzzle.value.key, desc: '' };
});
const bodyName = computed(() => i18n.ts._mech._orbit[puzzle.value.body]);

function vText(vy: number): string {
	if (vy < 0) return i18n.tsx._mech._landerPuzzle.down({ v: num(-vy) });
	if (vy > 0) return i18n.tsx._mech._landerPuzzle.up({ v: num(vy) });
	return '0 m/s';
}

function hText(vx: number): string {
	if (vx > 0) return i18n.tsx._mech._landerPuzzle.right({ v: num(vx) });
	if (vx < 0) return i18n.tsx._mech._landerPuzzle.left({ v: num(-vx) });
	return '0 m/s';
}

// offset は船から見た着地点の逆向き（船の x − 着地点の真ん中）
const padText = computed(() => {
	const o = puzzle.value.start.offset;
	if (o < 0) return i18n.tsx._mech._landerPuzzle.padRight({ d: num(-o) });
	if (o > 0) return i18n.tsx._mech._landerPuzzle.padLeft({ d: num(o) });
	return i18n.ts._mech._landerPuzzle.padBelow;
});

const landerText = computed(() => i18n.tsx._mech._landerPuzzle.lander({
	dry: num(LANDER.dry),
	thrust: num(LANDER.thrust),
	isp: LANDER.isp.toString(),
	rate: Math.round(LANDER.turnRate / DEG).toString(),
}));
const limitsText = computed(() => i18n.tsx._mech._landerPuzzle.limits({
	vy: LANDING.vy.toString(),
	vx: LANDING.vx.toString(),
	tilt: tiltLimitDeg.toString(),
}));

const sceneLabel = computed(() => i18n.tsx._mech._landerPuzzle.figLabel({ title: text.value.title }));

//#endregion

//#region 図（座標は着地点の真ん中を原点にした m。縦と横の縮尺は別）

const VIEW_W = 400;
const VIEW_H = 260;
const PAD_L = 8;
const PAD_R = 8;
const PAD_T = 8;
const PAD_B = 8;

const view = computed(() => {
	const w = world.value;
	const cx = w.padCenter;
	const py = w.pad.y;
	const xs = [puzzle.value.start.offset, -padWidth.value / 2, padWidth.value / 2];
	const ys = [puzzle.value.start.height, 0];
	for (const [x, y] of result.value?.path ?? []) {
		if (Number.isFinite(x) && Number.isFinite(y)) {
			xs.push(x - cx);
			ys.push(y - py);
		}
	}
	let xMin = Math.min(...xs);
	let xMax = Math.max(...xs);
	const minSpan = 300;
	if (xMax - xMin < minSpan) {
		const mid = (xMin + xMax) / 2;
		xMin = mid - minSpan / 2;
		xMax = mid + minSpan / 2;
	}
	const mx = (xMax - xMin) * 0.08;
	xMin -= mx;
	xMax += mx;
	// 見えている範囲の地面の低い所まで入れる
	for (let i = 0; i <= 40; i++) ys.push(groundHeight(w.terrain, cx + xMin + (xMax - xMin) * i / 40) - py);
	let yMin = Math.min(...ys);
	let yMax = Math.max(...ys);
	const my = Math.max(10, (yMax - yMin) * 0.06);
	yMin -= my;
	yMax += my;
	return { xMin, xMax, yMin, yMax };
});

function sx(x: number): number {
	const v = view.value;
	return PAD_L + (x - v.xMin) / (v.xMax - v.xMin) * (VIEW_W - PAD_L - PAD_R);
}

function sy(y: number): number {
	const v = view.value;
	return VIEW_H - PAD_B - (y - v.yMin) / (v.yMax - v.yMin) * (VIEW_H - PAD_T - PAD_B);
}

const f1 = (v: number) => v.toFixed(1);

const terrainPoints = computed(() => {
	const w = world.value;
	const v = view.value;
	const cx = w.padCenter;
	const xs: number[] = [v.xMin];
	const dx = w.terrain.dx;
	for (let i = Math.ceil((cx + v.xMin) / dx); i * dx < cx + v.xMax; i++) xs.push(i * dx - cx);
	xs.push(v.xMax);
	const pts = xs.map(x => `${f1(sx(x))},${f1(sy(groundHeight(w.terrain, cx + x) - w.pad.y))}`);
	return [`${f1(sx(v.xMin))},${VIEW_H}`, ...pts, `${f1(sx(v.xMax))},${VIEW_H}`].join(' ');
});

const segLines = computed(() => {
	const v = view.value;
	const out: { n: number; y: number }[] = [];
	plan.value.forEach((s, i) => {
		const h = s.height;
		if (typeof h === 'number' && Number.isFinite(h) && h > v.yMin && h < v.yMax) out.push({ n: i + 1, y: sy(h) });
	});
	return out;
});

const shipPath = computed(() => {
	const x = sx(puzzle.value.start.offset);
	const y = sy(puzzle.value.start.height);
	return `M${f1(x)} ${f1(y - 7)} L${f1(x - 5)} ${f1(y + 3)} L${f1(x + 5)} ${f1(y + 3)} Z`;
});

/** 描き進めた軌跡の点の数（動きを減らす設定なら一度に全部） */
const drawn = ref(0);

const pathPoints = computed(() => {
	const r = result.value;
	if (r == null) return '';
	const w = world.value;
	return r.path.slice(0, Math.max(1, drawn.value))
		.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
		.map(([x, y]) => `${f1(sx(x - w.padCenter))},${f1(sy(y - w.pad.y))}`)
		.join(' ');
});

const endMark = computed<{ kind: 'landed' | 'crashed'; x: number; y: number } | null>(() => {
	const r = result.value;
	if (r == null || r.failure != null || drawn.value < r.path.length) return null;
	if (r.status !== 'landed' && r.status !== 'crashed') return null;
	const last = r.path[r.path.length - 1];
	if (last == null || !Number.isFinite(last[0]) || !Number.isFinite(last[1])) return null;
	const w = world.value;
	return { kind: r.status, x: sx(last[0] - w.padCenter), y: sy(last[1] - w.pad.y) };
});

const ANIM_SECONDS = 2.5;
let rafId: number | null = null;
let startedAt: number | null = null;

function animate(): boolean {
	return prefer.s.animation && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function loop(now: number) {
	const r = result.value;
	if (r == null) {
		rafId = null;
		return;
	}
	if (startedAt == null) startedAt = now;
	const k = Math.min(1, (now - startedAt) / 1000 / ANIM_SECONDS);
	drawn.value = Math.max(1, Math.ceil(k * r.path.length));
	if (k >= 1) {
		rafId = null;
		return;
	}
	rafId = window.requestAnimationFrame(loop);
}

function startAnim() {
	stopAnim();
	const r = result.value;
	if (r == null) return;
	if (!animate()) {
		drawn.value = r.path.length;
		return;
	}
	drawn.value = 1;
	startedAt = null;
	rafId = window.requestAnimationFrame(loop);
}

function stopAnim() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	startedAt = null;
	drawn.value = 0;
}

onUnmounted(stopAnim);

//#endregion

function goto(i: number) {
	const p = LANDER_PUZZLES[i];
	if (p != null) router.pushByPath(`/mech-lander?puzzle=${p.key}`);
}

function share() {
	const r = result.value;
	if (r == null || !r.landed) return;
	const t = i18n.tsx._mech._landerPuzzle.shareText({
		n: (props.index + 1).toString(),
		title: text.value.title,
		fuel: r.fuelUsed.toFixed(1),
		star: star.value ? ' ★' : '',
	});
	os.post({ initialText: `${t}\n#MechLanderPuzzle`, instant: true });
}

// 下の 2 つは、drawn などの宣言より後に置く（immediate で resetInputs → stopAnim がすぐ走るため）
watch(() => props.index, resetInputs, { immediate: true });
// 計画を変えたら、前の結果は消す（入力と図が食い違わないように）
watch(plan, clearResult, { deep: true });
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

.subtitle {
	font-weight: bold;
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

.facts {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
	gap: 4px 12px;
	margin: 8px 0 0;
	font-variant-numeric: tabular-nums;

	> div {
		display: flex;
		gap: 6px;
	}

	dt {
		opacity: 0.75;
	}

	dd {
		margin: 0;
		font-weight: bold;
	}
}

.stage {
	border-radius: 16px;
	overflow: hidden;
	background: var(--MI_THEME-bg);
	border: solid 1px var(--MI_THEME-divider);
}

.svg {
	display: block;
	width: 100%;
	max-height: 420px;
}

.ground {
	fill: var(--MI_THEME-fg);
	fill-opacity: 0.15;
	stroke: var(--MI_THEME-fg);
	stroke-opacity: 0.5;
	stroke-width: 1;
}

.pad {
	stroke: var(--MI_THEME-success);
	stroke-width: 4;
	stroke-linecap: round;
}

.segLine {
	stroke: var(--MI_THEME-fg);
	stroke-opacity: 0.4;
	stroke-width: 0.8;
	stroke-dasharray: 4 3;
}

.segLabel,
.axisLabel {
	fill: var(--MI_THEME-fg);
	fill-opacity: 0.7;
	font-size: 9px;
}

.path {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.6;
	stroke-linejoin: round;
}

.ship {
	fill: var(--MI_THEME-fg);
	fill-opacity: 0.85;
}

.landedMark {
	fill: var(--MI_THEME-success);
}

.crashMark {
	fill: none;
	stroke: var(--MI_THEME-error);
	stroke-width: 2;
}

.segment {
	display: grid;
	gap: 4px;
}

.segInputs {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
	gap: 8px;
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
