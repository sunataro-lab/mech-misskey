<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[gear m2 z20 z40]: インボリュート平歯車の図と寸法。2 枚なら押すとかみ合って回る（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="$style.root" @click.stop>
	<span v-if="!seen" :class="$style.pending"></span>
	<span v-else-if="result == null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._gear.invalid }}
		<code :class="$style.source">{{ source }}</code>
	</span>
	<template v-else>
		<span :class="$style.title">m = {{ formatMm(result.params.module) }}, α = {{ formatMm(result.params.pressureAngle) }}°<template v-for="(g, i) in result.gears" :key="i">, z{{ result.gears.length > 1 ? i + 1 : '' }} = {{ g.z }}<template v-if="g.x !== 0"> (x = {{ g.x }})</template></template></span>
		<svg :class="$style.svg" :viewBox="view.box" role="img" :aria-label="ariaLabel">
			<g v-for="(g, i) in drawn" :key="i" :transform="`translate(${g.cx} 0)`">
				<circle :class="$style.pitch" :r="g.pitchR" vector-effect="non-scaling-stroke"/>
				<path :class="[$style.gear, i === 1 ? $style.gear2 : null]" :d="g.path" :transform="`rotate(${g.deg})`" vector-effect="non-scaling-stroke"/>
				<circle :class="$style.hub" :r="g.hubR" vector-effect="non-scaling-stroke"/>
				<line :class="$style.center" :x1="-g.hubR * 1.6" :x2="g.hubR * 1.6" y1="0" y2="0" vector-effect="non-scaling-stroke"/>
				<line :class="$style.center" x1="0" x2="0" :y1="-g.hubR * 1.6" :y2="g.hubR * 1.6" vector-effect="non-scaling-stroke"/>
			</g>
		</svg>
		<span :class="$style.table" :style="{ gridTemplateColumns: `1fr ${'auto '.repeat(result.gears.length)}` }">
			<span></span>
			<span v-for="(g, i) in result.gears" :key="`h${i}`" :class="$style.head">z{{ result.gears.length > 1 ? i + 1 : '' }} = {{ g.z }}</span>
			<template v-for="row in rows" :key="row.label">
				<span :class="$style.label">{{ row.label }}</span>
				<span v-for="(v, i) in row.values" :key="i" :class="$style.num">{{ v }}</span>
			</template>
		</span>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._gear.pitch }}: {{ formatMm(result.pitch) }} mm</span>
			<template v-if="result.pair != null">
				<span>{{ i18n.ts._mech._gear.centerDistance }}: {{ formatMm(result.pair.a) }} mm</span>
				<span>{{ i18n.ts._mech._gear.ratio }}: {{ formatMm(result.pair.ratio) }}</span>
				<span>{{ i18n.ts._mech._gear.contactRatio }}: {{ result.pair.contactRatio.toFixed(2) }}</span>
				<span>{{ i18n.ts._mech._gear.clearance }}: {{ formatMm(result.pair.clearance[0]) }} / {{ formatMm(result.pair.clearance[1]) }} mm</span>
				<span v-if="Math.abs(result.pair.operatingAngle - result.params.pressureAngle) > 1e-6">{{ i18n.ts._mech._gear.operatingAngle }}: {{ result.pair.operatingAngle.toFixed(2) }}°</span>
			</template>
			<span v-for="(w, i) in warnings" :key="`w${i}`" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ w }}</span>
		</span>
		<button v-if="result.pair != null" :class="$style.button" type="button" @keydown.enter.stop @click="toggle">
			<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i> {{ playing ? i18n.ts._mech._gear.pause : i18n.ts._mech._gear.play }}
		</button>
	</template>
</span>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue';
import { formatMm, gearDims, gearOutlinePath, parseGear } from '@/utility/gear.js';
import { useSeenOnce } from '@/utility/mech-seen.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（m2 z20 z40 pa=20 x=0.3,-0.3） */
	source: string;
}>();

const result = computed(() => {
	const params = parseGear(props.source);
	return params == null ? null : gearDims(params);
});

const ariaLabel = computed(() => result.value == null ? '' : `m${result.value.params.module} ${result.value.gears.map(g => `z${g.z}`).join(' ')}`);

// 回す角度（歯車 1 の、反時計回り [rad]）
const angle = ref(0);
const playing = ref(false);
const visible = ref(false);
// 回し続けるのは 2 分まで（止め忘れても電池を使い続けないように）
const MAX_PLAY_MS = 120_000;
let raf: number | null = null;
let last: number | null = null;
let playedMs = 0;

function frame(now: number) {
	raf = null;
	const r = result.value;
	if (r == null || !playing.value || !visible.value) {
		last = null;
		return;
	}
	if (last != null) {
		// タブが裏にいた間の分は飛ばす
		const dt = Math.min(now - last, 50);
		playedMs += dt;
		// 1 秒に 2 歯ずつ進める
		angle.value = (angle.value + dt / 1000 * 2 * (2 * Math.PI / r.gears[0].z)) % (2 * Math.PI * r.gears[1 % r.gears.length].z);
		if (playedMs >= MAX_PLAY_MS) {
			playing.value = false;
			last = null;
			return;
		}
	}
	last = now;
	raf = window.requestAnimationFrame(frame);
}

function schedule() {
	if (raf == null && playing.value && visible.value) {
		last = null;
		raf = window.requestAnimationFrame(frame);
	}
}

// 押して始めるので、動きを減らす設定でも回す（リンク機構・風洞と同じ扱い）
function toggle() {
	if (playing.value) {
		playing.value = false;
		if (raf != null) window.cancelAnimationFrame(raf);
		raf = null;
		return;
	}
	playedMs = 0;
	playing.value = true;
	schedule();
}

const rootEl = useTemplateRef('rootEl');
/** 見えてから歯形を計算する */
const seen = useSeenOnce(rootEl);
let observer: IntersectionObserver | null = null;
onMounted(() => {
	if (rootEl.value == null) return;
	// 画面の外にあるときは止める
	observer = new IntersectionObserver((entries) => {
		visible.value = entries.some(entry => entry.isIntersecting);
		schedule();
	});
	observer.observe(rootEl.value);
});

onUnmounted(() => {
	observer?.disconnect();
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
});

// 歯形は 1 回だけ作り、回すのは transform でする（毎フレーム作り直さない）
const shapes = computed(() => {
	const r = result.value;
	if (r == null) return [];
	const { module: m, pressureAngle: pa } = r.params;
	return r.gears.map(g => gearOutlinePath(g.z, m, pa, g.x, 0));
});

const drawn = computed(() => {
	const r = result.value;
	if (r == null) return [];
	const [g1, g2] = r.gears;
	const m = r.params.module;
	const hub = (g: typeof g1) => Math.max(g.df / 2 * 0.18, m * 0.6);
	// 歯形の rotation [rad]（反時計回り）は、y が下向きの SVG では rotate(−角度) になる
	const deg = (rad: number) => -rad * 180 / Math.PI;
	if (r.pair == null) {
		return [{ cx: 0, pitchR: g1.d / 2, hubR: hub(g1), path: shapes.value[0], deg: deg(Math.PI / 2 + angle.value) }];
	}
	const a = r.pair.a;
	// 歯車 1 の歯を中心線（+x の向き）に、歯車 2 の歯溝を −x の向きに置くとかみ合う
	const rot2 = Math.PI + Math.PI / g2.z - angle.value * g1.z / g2.z;
	return [
		{ cx: 0, pitchR: a * g1.z / (g1.z + g2.z), hubR: hub(g1), path: shapes.value[0], deg: deg(angle.value) },
		{ cx: a, pitchR: a * g2.z / (g1.z + g2.z), hubR: hub(g2), path: shapes.value[1], deg: deg(rot2) },
	];
});

const view = computed(() => {
	const r = result.value;
	if (r == null) return { box: '0 0 1 1' };
	const ra = r.gears.map(g => g.da / 2);
	const pad = r.params.module * 1.5;
	const left = -ra[0] - pad;
	const right = (r.pair?.a ?? 0) + (ra[1] ?? ra[0]) + pad;
	const half = Math.max(...ra) + pad;
	return { box: `${left} ${-half} ${right - left} ${half * 2}` };
});

const rows = computed(() => {
	const r = result.value;
	if (r == null) return [];
	const t = i18n.ts._mech._gear;
	const mm = (v: number) => `${formatMm(v)}`;
	return [
		{ label: `${t.pitchDiameter} d`, values: r.gears.map(g => mm(g.d)) },
		{ label: `${t.tipDiameter} da`, values: r.gears.map(g => mm(g.da)) },
		{ label: `${t.rootDiameter} df`, values: r.gears.map(g => mm(g.df)) },
		{ label: `${t.baseDiameter} db`, values: r.gears.map(g => mm(g.db)) },
		{ label: `${t.thickness} s`, values: r.gears.map(g => mm(g.s)) },
	];
});

const warnings = computed(() => {
	const r = result.value;
	if (r == null) return [];
	const t = i18n.tsx._mech._gear;
	const alpha = r.params.pressureAngle * Math.PI / 180;
	const list: string[] = [];
	for (const g of r.gears) {
		if (g.sa <= 0) list.push(t.pointed({ z: g.z }));
		else if (g.undercut) list.push(t.undercut({ z: g.z, min: (2 * (1 - g.x) / Math.sin(alpha) ** 2).toFixed(1) }));
	}
	if (r.noMesh) list.push(i18n.ts._mech._gear.noMesh);
	if (r.pair != null && r.pair.contactRatio < 1) list.push(i18n.ts._mech._gear.lowContact);
	// 頂げきが負なら歯先が相手の歯底に当たる。その組でのかみ合い率は歯先を短くする前の値
	if (r.pair != null && Math.min(...r.pair.clearance) < 0) list.push(i18n.ts._mech._gear.negativeClearance);
	return list;
});
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-direction: column;
	gap: 4px;
	vertical-align: middle;
	width: 22em;
	max-width: calc(100% - 26px);
	margin: 4px 2px;
	padding: 6px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
}

.title {
	font-size: 85%;
	font-family: monospace;
}

.svg {
	width: 100%;
	max-height: 16em;
	height: auto;
}

.gear {
	fill: color(from var(--MI_THEME-accent) srgb r g b / 0.2);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.2;
	stroke-linejoin: round;
}

.gear2 {
	fill: color(from var(--MI_THEME-fg) srgb r g b / 0.1);
	stroke: var(--MI_THEME-fg);
}

.pitch {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-dasharray: 4 3;
	opacity: 0.4;
}

.hub {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	opacity: 0.8;
}

.center {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.6;
	opacity: 0.5;
}

.table {
	display: grid;
	gap: 0 1em;
	font-size: 80%;
}

.head {
	text-align: right;
	font-family: monospace;
	opacity: 0.7;
}

.label {
	opacity: 0.85;
}

.num {
	text-align: right;
	font-variant-numeric: tabular-nums;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.85;
}

.warn {
	color: var(--MI_THEME-warn);
}

.button {
	align-self: flex-start;
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	color: var(--MI_THEME-fg);
	font-size: 80%;
	cursor: pointer;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.pending {
	display: block;
	min-height: 400px;
}

.error {
	font-size: 90%;
	opacity: 0.8;
}

.source {
	margin-left: 0.5em;
	font-size: 90%;
}
</style>
