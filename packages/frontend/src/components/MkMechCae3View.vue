<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 3 次元 CAE の形と結果の 3D の図（Mech-Misskey で追加）。three.js は、この部品を出したときに読む -->
<template>
<div :class="$style.root">
	<div v-if="state === 'unsupported'" :class="$style.note" role="status"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._cae3._view.noWebgl }}</div>
	<div v-else-if="state === 'lost'" :class="$style.note" role="status">
		<span><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._cae3._view.lost }}</span>
		<MkButton small @click="start">{{ i18n.ts._mech._cae3._view.redraw }}</MkButton>
	</div>
	<div v-else ref="stageEl" :class="$style.stage">
		<!-- WebGL の文脈は canvas ごとに 1 回しか作れないので、描き直すときは canvas も作り直す -->
		<canvas
			:key="canvasKey"
			ref="canvasEl"
			:class="$style.canvas"
			tabindex="0"
			role="application"
			:aria-label="i18n.tsx._mech._cae3._view.label({ name: ariaLabel })"
			:aria-roledescription="i18n.ts._mech._view3d.roleDescription"
			aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + - Home"
			@keydown="onKey"
		></canvas>
		<div v-if="state === 'loading'" :class="$style.loading"><MkLoading :em="true"/></div>
		<div v-else :class="$style.tools">
			<button v-for="t in TOOLS" :key="t.icon" class="_button" :class="$style.tool" type="button" :title="t.label()" :aria-label="t.label()" @click="t.run()"><i :class="t.icon"></i></button>
		</div>
	</div>
	<div v-if="legend != null" :class="$style.legend">
		<span :class="$style.legendLabel">{{ fmt(legend.range[0], 3) }}</span>
		<span :class="$style.barWrap">
			<span :class="$style.bar" :style="{ background: CAE_GRADIENT }"></span>
			<span v-for="t in ticks" :key="t.at" :class="$style.tick" :style="{ left: `${t.at * 100}%` }">{{ t.label }}</span>
		</span>
		<span :class="$style.legendLabel">{{ fmt(legend.range[1], 3) }} {{ legend.unit }}</span>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import { CAE_GRADIENT } from '@/utility/cae-color.js';
import type { Cae3Shape, Vec3 } from '@/utility/cae3/shape.js';
import type { Cae3Colors, Cae3ResultScene, Cae3Scene, Cae3Viewer } from '@/utility/cae3/viewer.js';
import { fmt } from '@/utility/mech-expr.js';
import { rangeTicks } from '@/utility/scale-bar.js';
import { themeManager } from '@/theme.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	shape: Cae3Shape;
	/** 稜線（featureEdges の値） */
	edges: Float32Array;
	scene: Cae3Scene;
	result: Cae3ResultScene | null;
	legend: { range: [number, number]; unit: string } | null;
	/** 始めの視点。物から目へ向かう向き。null なら決まった向き */
	dir: Vec3 | null;
	/** 何の図か。回し方の説明はこの部品が付ける */
	ariaLabel: string;
}>();

const emit = defineEmits<{
	/** 面を押した。shape の三角形の番号。何も無い所なら null */
	(ev: 'pick', tri: number | null): void;
}>();

/** キー 1 回で回す角度 [rad]（10°） */
const KEY_ANGLE = Math.PI / 18;
const KEY_ZOOM = 1.2;

const TOOLS = [
	{ icon: 'ti ti-plus', label: () => i18n.ts._mech._sandbox.zoomIn, run: () => viewer?.zoom(1 / KEY_ZOOM) },
	{ icon: 'ti ti-minus', label: () => i18n.ts._mech._sandbox.zoomOut, run: () => viewer?.zoom(KEY_ZOOM) },
	{ icon: 'ti ti-chevron-up', label: () => i18n.ts._mech._view3d.tiltUp, run: () => viewer?.rotate(0, KEY_ANGLE) },
	{ icon: 'ti ti-chevron-down', label: () => i18n.ts._mech._view3d.tiltDown, run: () => viewer?.rotate(0, -KEY_ANGLE) },
	{ icon: 'ti ti-focus-centered', label: () => i18n.ts._mech._model.resetView, run: () => viewer?.reset() },
];

const stageEl = useTemplateRef('stageEl');
const canvasEl = useTemplateRef('canvasEl');
const canvasKey = ref(0);
const state = ref<'loading' | 'ready' | 'unsupported' | 'lost'>('loading');
let viewer: Cae3Viewer | null = null;
/** 描き直すときに戻す視点 */
let lastDir: Vec3 | null = props.dir;
/** 読み込んでいる間に止まったかの見分け */
let turn = 0;
let shown = false;

const ticks = computed(() => {
	const r = props.legend?.range;
	if (r == null) return [];
	// 端に近すぎる目盛りは、両端の数と重なるので出さない
	return rangeTicks(r[0], r[1]).map(v => ({ at: (v - r[0]) / (r[1] - r[0]), label: fmt(v, 3) })).filter(t => t.at > 0.1 && t.at < 0.9);
});

function themeColors(el: HTMLElement): Cae3Colors {
	const style = window.getComputedStyle(el);
	const of = (name: string) => style.getPropertyValue(`--MI_THEME-${name}`);
	return { fg: of('fg'), panel: of('panel'), support: of('fg'), load: of('accent'), pick: of('warn'), problem: of('error') };
}

function putShape(): void {
	if (viewer == null) return;
	viewer.setShape(props.shape, props.edges);
	viewer.setScene(props.scene);
	if (props.result != null) viewer.setResult(props.result);
	if (lastDir != null) viewer.look(lastDir);
}

async function start(): Promise<void> {
	stop();
	const mine = ++turn;
	state.value = 'loading';
	canvasKey.value++;
	let create: typeof import('@/utility/cae3/viewer.js').createCae3Viewer;
	try {
		create = (await import('@/utility/cae3/viewer.js')).createCae3Viewer;
	} catch (err) {
		console.warn('[MkMechCae3View]', err);
		if (mine === turn) state.value = 'lost';
		return;
	}
	await nextTick();
	if (mine !== turn || canvasEl.value == null || stageEl.value == null) return;
	try {
		viewer = create(canvasEl.value, stageEl.value, themeColors(stageEl.value), {
			pick: tri => emit('pick', tri),
			lost: () => {
				stop();
				state.value = 'lost';
			},
		});
	} catch (err) {
		console.warn('[MkMechCae3View]', err);
		state.value = 'unsupported';
		return;
	}
	putShape();
	state.value = 'ready';
}

function stop(): void {
	turn++;
	if (viewer == null) return;
	lastDir = viewer.view().dir;
	viewer.dispose();
	viewer = null;
}

watch(() => props.shape, () => {
	lastDir = props.dir;
	putShape();
});
watch(() => props.scene, s => viewer?.setScene(s));
watch(() => props.result, r => viewer?.setResult(r));

const themeChanged = () => {
	if (stageEl.value != null) viewer?.setColors(themeColors(stageEl.value));
};
themeManager.on('themeChanged', themeChanged);

function onKey(ev: KeyboardEvent): void {
	if (viewer == null || ev.ctrlKey || ev.altKey || ev.metaKey) return;
	switch (ev.key) {
		case 'ArrowLeft': viewer.rotate(-KEY_ANGLE, 0); break;
		case 'ArrowRight': viewer.rotate(KEY_ANGLE, 0); break;
		case 'ArrowUp': viewer.rotate(0, KEY_ANGLE); break;
		case 'ArrowDown': viewer.rotate(0, -KEY_ANGLE); break;
		case '+':
		case '=': viewer.zoom(1 / KEY_ZOOM); break;
		case '-': viewer.zoom(KEY_ZOOM); break;
		case 'Home': viewer.reset(); break;
		default: return;
	}
	ev.preventDefault();
	ev.stopPropagation();
}

// ページを移っている間は、数に限りのある WebGL の文脈を返す。戻ったら同じ向きで描き直す
onMounted(() => {
	shown = true;
	start();
});
onActivated(() => {
	if (shown) return;
	shown = true;
	start();
});
onDeactivated(() => {
	shown = false;
	stop();
	state.value = 'loading';
});
onUnmounted(() => {
	themeManager.off('themeChanged', themeChanged);
	stop();
});

defineExpose({
	/** いまの視点。図が出ていなければ null */
	view: (): { dir: Vec3; up: Vec3 } | null => viewer?.view() ?? null,
});
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.note {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	font-size: 85%;
}

.stage {
	position: relative;
	width: 100%;
	aspect-ratio: 4 / 3;
	max-height: min(520px, 60vh);
	border-radius: 8px;
	background: color(from var(--MI_THEME-fg) srgb r g b / 0.05);
	overflow: hidden;
}

.canvas {
	display: block;
	width: 100%;
	height: 100%;
	// 縦のスワイプはページのスクロールに残し、横のドラッグで回す（見下ろす角は右のボタンで変える）
	touch-action: pan-y;

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: -2px;
	}
}

.loading {
	position: absolute;
	inset: 0;
	display: grid;
	place-items: center;
}

.tools {
	position: absolute;
	top: 8px;
	right: 8px;
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.tool {
	width: 32px;
	height: 32px;
	border-radius: 6px;
	background: color(from var(--MI_THEME-panel) srgb r g b / 0.8);
	touch-action: manipulation;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
	}
}

.legend {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 80%;
}

.legendLabel {
	font-family: monospace;
	white-space: nowrap;
}

.barWrap {
	position: relative;
	flex: 1;
	padding-bottom: 1.3em;
}

.bar {
	display: block;
	height: 8px;
	border-radius: 4px;
}

.tick {
	position: absolute;
	top: 10px;
	transform: translateX(-50%);
	font-family: monospace;
	font-size: 90%;
	white-space: nowrap;
	opacity: 0.85;

	&::before {
		content: "";
		position: absolute;
		top: -4px;
		left: 50%;
		width: 1px;
		height: 4px;
		background: currentColor;
	}
}
</style>
