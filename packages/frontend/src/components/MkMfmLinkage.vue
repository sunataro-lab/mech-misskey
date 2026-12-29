<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[linkage ground=100 crank=40 coupler=120 rocker=80]: 4 節リンク機構を動かして見せる（Mech-Misskey で追加） -->
<template>
<span ref="rootEl" :class="$style.root">
	<span v-if="params == null || range == null" :class="$style.error">
		<i class="ti ti-alert-triangle"></i>
		{{ params == null ? i18n.ts._mech._linkage.invalid : i18n.ts._mech._linkage.unassemblable }}
		<code :class="$style.source">{{ source }}</code>
	</span>
	<template v-else>
		<svg
			:class="$style.svg"
			:viewBox="viewBox"
			role="img"
			:aria-label="`${kindLabel} (${lengthsLabel})`"
			@click.stop="toggle"
		>
			<!-- 固定節と、原動節の端が通る円 -->
			<line :class="$style.ground" :x1="pose.o2[0]" :y1="-pose.o2[1]" :x2="pose.o4[0]" :y2="-pose.o4[1]"/>
			<circle v-if="range.full" :class="$style.guide" :cx="0" :cy="0" :r="params.crank"/>
			<path v-if="tracePath" :class="$style.trace" :d="tracePath"/>
			<!-- 支点 -->
			<path v-for="(o, i) in [pose.o2, pose.o4]" :key="i" :class="$style.pivot" :d="pivotPath(o)"/>
			<!-- 節 -->
			<polygon v-if="pose.p" :class="$style.couplerPlate" :points="`${pose.a[0]},${-pose.a[1]} ${pose.b[0]},${-pose.b[1]} ${pose.p[0]},${-pose.p[1]}`"/>
			<line :class="[$style.link, $style.crank]" :x1="pose.o2[0]" :y1="-pose.o2[1]" :x2="pose.a[0]" :y2="-pose.a[1]"/>
			<line :class="$style.link" :x1="pose.a[0]" :y1="-pose.a[1]" :x2="pose.b[0]" :y2="-pose.b[1]"/>
			<line :class="$style.link" :x1="pose.o4[0]" :y1="-pose.o4[1]" :x2="pose.b[0]" :y2="-pose.b[1]"/>
			<!-- 対偶 -->
			<circle v-for="(j, i) in [pose.o2, pose.o4, pose.a, pose.b]" :key="`j${i}`" :class="$style.joint" :cx="j[0]" :cy="-j[1]" :r="jointRadius"/>
			<circle v-if="pose.p" :class="$style.point" :cx="pose.p[0]" :cy="-pose.p[1]" :r="jointRadius * 0.9"/>
		</svg>
		<span :class="$style.footer">
			<button class="_button" :class="$style.toggle" type="button" :aria-label="playing ? i18n.ts._mech._linkage.pause : i18n.ts._mech._linkage.play" @keydown.enter.stop @click.stop="toggle">
				<i :class="playing ? 'ti ti-player-pause' : 'ti ti-player-play'"></i>
			</button>
			<span :class="$style.kind">{{ kindLabel }}</span>
		</span>
	</template>
</span>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { LinkageParams } from '@@/js/mfm-extra.js';
import type { LinkageMotion, Point } from '@/utility/linkage.js';
import { advanceMotion, boundsOf, classifyLinkage, crankRange, initialMotion, sampleCycle, solveNearby } from '@/utility/linkage.js';
import { useMechStill } from '@/utility/mech-still.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

const props = defineProps<{
	/** 読めなかったときは null（書いたままの文字とエラーを出す） */
	params: LinkageParams | null;
	/** 関数の中身の原文 */
	source: string;
}>();

// 原動節の角速度（4 秒で 1 回転）
const OMEGA = (2 * Math.PI) / 4;

const rootEl = useTemplateRef('rootEl');

const range = computed(() => props.params == null ? null : crankRange(props.params));
const kind = computed(() => props.params == null ? null : classifyLinkage(props.params));
const kindLabel = computed(() => kind.value == null ? '' : i18n.ts._mech._linkage[kind.value]);
const lengthsLabel = computed(() => {
	const p = props.params;
	if (p == null) return '';
	return `ground=${p.ground} crank=${p.crank} coupler=${p.coupler} rocker=${p.rocker}`;
});

// 一巡りの姿勢。描く範囲と、中間節の上の点の軌跡に使う
const cycle = computed(() => (props.params == null || range.value == null) ? [] : sampleCycle(props.params, range.value));

// 描く範囲。scale は大きいほうの辺の長さで、支点や対偶の大きさの基準にする
const frame = computed(() => {
	if (cycle.value.length === 0) return { scale: 1, viewBox: '0 0 1 1' };
	const [minX, minY, maxX, maxY] = boundsOf(cycle.value);
	const scale = Math.max(maxX - minX, maxY - minY, 1e-6);
	const margin = scale * 0.08;
	// 支点の三角（y = 0 から下へ scale × 0.063）が切れないように、下端を下げる
	const bottom = Math.min(minY, -scale * 0.07);
	return {
		scale,
		viewBox: `${minX - margin} ${-maxY - margin} ${maxX - minX + margin * 2} ${maxY - bottom + margin * 2}`,
	};
});
const scale = computed(() => frame.value.scale);
const viewBox = computed(() => frame.value.viewBox);
const jointRadius = computed(() => scale.value * 0.018);

const tracePath = computed(() => {
	if (props.params?.point == null) return null;
	const pts = cycle.value.map(pose => pose.p).filter((p): p is Point => p != null);
	if (pts.length < 2) return null;
	return 'M' + pts.map(([x, y]) => `${x.toFixed(3)},${(-y).toFixed(3)}`).join(' L');
});

function pivotPath([x, y]: Point): string {
	const s = scale.value * 0.045;
	const cy = -y;
	return `M${x},${cy} L${x - s},${cy + s * 1.4} L${x + s},${cy + s * 1.4} Z`;
}

const motion = shallowRef<LinkageMotion>({ theta: 0, direction: 1, branch: 1 });
watch(range, (r) => {
	if (r != null) motion.value = initialMotion(r);
}, { immediate: true });

const pose = computed(() => {
	const fallback = { o2: [0, 0] as Point, o4: [0, 0] as Point, a: [0, 0] as Point, b: [0, 0] as Point, p: null };
	if (props.params == null) return fallback;
	return solveNearby(props.params, motion.value.theta, motion.value.branch) ?? fallback;
});

// 動かすかどうか。アニメーションを減らす設定と、OS の動きを減らす設定のときは止めて出す（押せば動く）
const reduceMotion = !prefer.s.animation || !prefer.s.animatedMfm || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const playing = ref(!reduceMotion && useMechStill() == null);
const visible = ref(false);

let rafId: number | null = null;
let last: number | null = null;

function step(now: number) {
	rafId = null;
	if (!playing.value || !visible.value || range.value == null) {
		last = null;
		return;
	}
	if (last != null) {
		// タブが裏にいた間の分は飛ばす（戻ったときに一気に回らないように）
		const dt = Math.min((now - last) / 1000, 0.1);
		motion.value = advanceMotion(range.value, motion.value, OMEGA * dt);
	}
	last = now;
	rafId = window.requestAnimationFrame(step);
}

function schedule() {
	if (rafId == null && playing.value && visible.value) {
		last = null;
		rafId = window.requestAnimationFrame(step);
	}
}

function toggle() {
	playing.value = !playing.value;
	schedule();
}

// 画面の外にあるときは止める
let observer: IntersectionObserver | null = null;
onMounted(() => {
	if (rootEl.value == null) return;
	observer = new IntersectionObserver((entries) => {
		visible.value = entries.some(entry => entry.isIntersecting);
		schedule();
	});
	observer.observe(rootEl.value);
});

onUnmounted(() => {
	observer?.disconnect();
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
});
</script>

<style module lang="scss">
.root {
	display: inline-flex;
	flex-direction: column;
	align-items: center;
	vertical-align: middle;
	max-width: calc(100% - 26px);
	margin: 4px 2px;
	padding: 6px 10px 4px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 8px;
}

.svg {
	width: 16em;
	max-width: 100%;
	height: auto;
	cursor: pointer;
	overflow: visible;
}

.ground {
	stroke: var(--MI_THEME-divider);
	stroke-width: 1;
	stroke-dasharray: 4 3;
	vector-effect: non-scaling-stroke;
}

.guide {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 0.8;
	stroke-dasharray: 2 3;
	vector-effect: non-scaling-stroke;
}

.trace {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1;
	stroke-dasharray: 3 2;
	opacity: 0.6;
	vector-effect: non-scaling-stroke;
}

.pivot {
	fill: color(from var(--MI_THEME-fg) srgb r g b / 0.15);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
	stroke-linejoin: round;
	vector-effect: non-scaling-stroke;
}

.link {
	stroke: var(--MI_THEME-fg);
	stroke-width: 3;
	stroke-linecap: round;
	vector-effect: non-scaling-stroke;
}

.crank {
	stroke: var(--MI_THEME-accent);
}

.couplerPlate {
	fill: color(from var(--MI_THEME-accent) srgb r g b / 0.15);
	stroke: none;
}

.joint {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
	vector-effect: non-scaling-stroke;
}

.point {
	fill: var(--MI_THEME-accent);
}

.footer {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 85%;
}

.toggle {
	padding: 2px 4px;
	border-radius: 4px;
	background: var(--MI_THEME-buttonBg);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.kind {
	opacity: 0.8;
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
