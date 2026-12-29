<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[groundtrack alt=420 i=51.6]: 衛星の地上軌跡（2 体問題 + J2 の永年変化）を正距円筒図法の世界地図に描く（Mech-Misskey で追加。mech.13） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="groundtrack" wide :pendingHeight="input != null ? 400 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._groundtrack.title : ''">
	<template v-if="input != null && view.res != null">
		<svg :class="$style.svg" viewBox="0 0 360 180" role="img" :aria-label="i18n.tsx._mech._groundtrack.mapLabel({ orbits: input.orbits })">
			<rect :class="$style.ocean" x="0" y="0" width="360" height="180"/>
			<path :class="$style.grid" :d="GRID_PATH"/>
			<path :class="$style.axis" d="M0 90H360M180 0V180"/>
			<path v-if="coast != null" :class="$style.coast" :d="coast.path"/>
			<path :class="$style.track" :d="trackPath"/>
			<circle :class="$style.start" :cx="view.res.start[0] + 180" :cy="90 - view.res.start[1]" r="3"/>
		</svg>
		<span :class="$style.info">
			<span>{{ i18n.tsx._mech._groundtrack.elements({ a: fmt(input.a, 5), e: fmt(input.e, 3), i: fmt(input.i, 4), raan: fmt(input.raan, 4), argp: fmt(input.argp, 4), M0: fmt(input.M0, 4) }) }}</span>
			<span>{{ i18n.tsx._mech._groundtrack.altitudes({ hp: fmt(view.res.perigeeAlt, 4), ha: fmt(view.res.apogeeAlt, 4) }) }}</span>
			<span><b>{{ i18n.tsx._mech._groundtrack.period({ T: fmt(view.res.rates.T / 60, 5), TN: fmt(view.res.rates.TN / 60, 5) }) }}</b></span>
			<span><b>{{ shiftText }}</b></span>
			<span>{{ i18n.tsx._mech._groundtrack.rates({ raan: fmt(perDay(view.res.rates.raanDot), 4), argp: fmt(perDay(view.res.rates.argpDot), 4) }) }}</span>
			<span v-if="view.res.sunSync != null">{{ i18n.tsx._mech._groundtrack.sunSync({ i: fmt(view.res.sunSync, 4) }) }}</span>
			<span v-if="input.date != null && view.res.gmst0 != null">{{ i18n.tsx._mech._groundtrack.start({ date: utcText(input.date), gmst: fmt(view.res.gmst0, 5) }) }}</span>
			<span v-else :class="$style.note">{{ i18n.ts._mech._groundtrack.startZero }}</span>
			<span v-if="!input.j2" :class="$style.note">{{ i18n.ts._mech._groundtrack.j2Off }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._groundtrack.legend }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._groundtrack.periodNote }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._groundtrack.note }}</span>
			<span v-if="coast != null && coast.source !== ''" :class="$style.note">{{ i18n.tsx._mech._groundtrack.coastSource({ source: coast.source }) }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts">
/** 海岸線の数の上限（読み込んだファイルが大きすぎるときは描かない） */
const COAST_MAX_NUMBERS = 200000;

type Coast = { path: string; source: string };

/** 地図の座標（x = 経度 + 180、y = 90 − 緯度）にした線 */
function linePath(flat: ArrayLike<number>, digits: number): string {
	let d = '';
	for (let k = 0; k + 1 < flat.length; k += 2) {
		const x = (flat[k] + 180).toFixed(digits);
		const y = (90 - flat[k + 1]).toFixed(digits);
		d += `${k === 0 ? 'M' : 'L'}${x} ${y}`;
	}
	return d;
}

function coastOf(data: unknown): Coast | null {
	if (data == null || typeof data !== 'object') return null;
	const d = data as { source?: unknown; lines?: unknown };
	if (!Array.isArray(d.lines)) return null;
	let count = 0;
	let path = '';
	for (const line of d.lines) {
		if (!Array.isArray(line) || line.length < 4) continue;
		count += line.length;
		if (count > COAST_MAX_NUMBERS) return null;
		if (!line.every(v => typeof v === 'number' && Number.isFinite(v))) continue;
		path += linePath(line as number[], 1);
	}
	if (path === '') return null;
	return { path, source: typeof d.source === 'string' ? d.source : '' };
}

// 海岸線のファイルを読んで path にするのは、部品がいくつ並んでも 1 回だけ。
// 読み込みに失敗したら覚えず、次の部品でやり直す（形が合わないときの null は覚える）
let coastPromise: Promise<Coast | null> | null = null;

function loadCoast(): Promise<Coast | null> {
	if (coastPromise == null) {
		const p = import('@/utility/coastline-110m.json').then(
			mod => {
				// 形の確かめで投げても、拒否された Promise を覚えたまま残さない
				try {
					return coastOf((mod as { default?: unknown }).default ?? mod);
				} catch {
					return null;
				}
			},
			() => {
				if (coastPromise === p) coastPromise = null;
				return null;
			},
		);
		coastPromise = p;
	}
	return coastPromise;
}
</script>

<script lang="ts" setup>
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { GROUNDTRACK_MAX_A, GROUNDTRACK_MAX_E, GROUNDTRACK_MAX_LENGTH, GROUNDTRACK_MIN_PERIGEE, GT_RE, GroundtrackError, computeGroundtrack, parseGroundtrack } from '@/utility/groundtrack.js';
import type { GroundtrackInput, GroundtrackResult } from '@/utility/groundtrack.js';
import { fmt } from '@/utility/mech-expr.js';
import { useMechStill } from '@/utility/mech-still.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（a= か alt=、e= i= raan= argp= M0= orbits= j2= date=） */
	source: string;
}>();

/** 緯度経度の格子（30° ごと。赤道と本初子午線は別に描く） */
const GRID_PATH = (() => {
	let d = '';
	for (let lon = 30; lon < 360; lon += 30) if (lon !== 180) d += `M${lon} 0V180`;
	for (let lat = 30; lat < 180; lat += 30) if (lat !== 90) d += `M0 ${lat}H360`;
	return d;
})();

const seen = ref(false);

// 読むのは 1 回だけ（計算は見えてから）
let input: GroundtrackInput | null = null;
let parseError: string | null = null;
try {
	input = parseGroundtrack(props.source);
} catch (err) {
	parseError = errorText(err);
}

function errorText(err: unknown): string {
	const t = i18n.ts._mech._groundtrack;
	const tsx = i18n.tsx._mech._groundtrack;
	if (!(err instanceof GroundtrackError)) return t.invalid;
	switch (err.code) {
		case 'tooLong': return tsx.tooLong({ max: GROUNDTRACK_MAX_LENGTH });
		case 'unknown': return tsx.unknown({ name: err.detail });
		case 'duplicate': return tsx.duplicate({ name: err.detail });
		case 'conflict': return t.conflict;
		case 'value': return tsx.value({ name: err.detail });
		case 'eccentricity': return tsx.eccentricity({ max: GROUNDTRACK_MAX_E });
		case 'perigee': return tsx.perigee({ min: GROUNDTRACK_MIN_PERIGEE });
		case 'tooLarge': return tsx.tooLarge({ max: GROUNDTRACK_MAX_A });
		case 'date': return t.date;
		default: return t.invalid;
	}
}

const view = computed((): { error: string | null; res: GroundtrackResult | null } => {
	if (input == null) return { error: parseError ?? i18n.ts._mech._groundtrack.invalid, res: null };
	if (!seen.value) return { error: null, res: null };
	return { error: null, res: computeGroundtrack(input) };
});

const trackPath = computed(() => view.value.res?.segments.map(seg => linePath(seg, 2)).join('') ?? '');

/** 1 周ごとのずれ（西を正にして −90 以上 270 未満に畳んだ値で、西・東・ほぼ 0 を出し分ける） */
const shiftText = computed(() => {
	const res = view.value.res;
	if (res == null) return '';
	const w = res.shiftWest;
	if (Math.abs(w) < 0.005) return i18n.ts._mech._groundtrack.shiftNone;
	const deg = Math.abs(w);
	const args = { deg: fmt(deg, 4), km: fmt(deg * Math.PI / 180 * GT_RE, 4) };
	return w > 0 ? i18n.tsx._mech._groundtrack.shiftWest(args) : i18n.tsx._mech._groundtrack.shiftEast(args);
});

/** [rad/s] を [°/日] に */
function perDay(v: number): number {
	return v * 180 / Math.PI * 86400;
}

/** UTC の日時（「UTC」は文言の側で付ける） */
function utcText(ms: number): string {
	return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
}

// 海岸線は見えてから別のファイルを読む（読むのと path を作るのはモジュールで 1 回だけ）。読めなければ格子だけ描く
const coast = shallowRef<Coast | null>(null);
// 静止画では、海岸線が入るまで待ってもらう
const still = useMechStill();
const release = input != null ? still?.hold() : undefined;

const stopSeen = watch(seen, async (v) => {
	if (!v || input == null) return;
	stopSeen();
	coast.value = await loadCoast();
	if (coast.value == null) still?.fail();
	if (release != null) nextTick(release);
});
</script>

<style module lang="scss">
.svg {
	display: block;
	width: 100%;
	height: auto;
	margin: 2px 0;
}

.ocean {
	fill: color(from var(--MI_THEME-fg) srgb r g b / 0.04);
	stroke: var(--MI_THEME-divider);
	stroke-width: 1;
	vector-effect: non-scaling-stroke;
}

.grid {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.5;
	vector-effect: non-scaling-stroke;
}

.axis {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 1;
	vector-effect: non-scaling-stroke;
}

.coast {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-linejoin: round;
	opacity: 0.45;
	vector-effect: non-scaling-stroke;
}

.track {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.6;
	stroke-linejoin: round;
	stroke-linecap: round;
	vector-effect: non-scaling-stroke;
}

.start {
	fill: var(--MI_THEME-accent);
	stroke: var(--MI_THEME-bg);
	stroke-width: 1;
	vector-effect: non-scaling-stroke;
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
