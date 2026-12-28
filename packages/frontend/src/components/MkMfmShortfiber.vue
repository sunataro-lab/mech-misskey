<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[shortfiber Vf=0.3 l=3 d=0.007 a11=0.7 fiber=cf matrix=ep]: 不連続繊維の長さと向きのばらつきから、面内の弾性率と向きごとの弾性率を出す（Mech-Misskey で追加） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="shortfiber" :pendingHeight="input != null ? 800 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<svg :class="$style.polar" :viewBox="`0 0 ${S} ${S}`" role="img" :aria-label="i18n.ts._mech._shortfiber.polar">
			<circle v-for="k in 4" :key="k" :class="$style.grid" :cx="C" :cy="C" :r="RMAX * k / 4"/>
			<line :class="$style.grid" :x1="C - RMAX" :x2="C + RMAX" :y1="C" :y2="C"/>
			<line :class="$style.grid" :x1="C" :x2="C" :y1="C - RMAX" :y2="C + RMAX"/>
			<circle :class="[$style.line, $style.muted]" :cx="C" :cy="C" :r="view.randomRadius"/>
			<path :class="$style.line" :d="view.path"/>
			<text :class="$style.tick" :x="C + RMAX" :y="C - 3" text-anchor="end">x</text>
			<text :class="$style.tick" :x="C + 3" :y="C - RMAX + 7">y</text>
			<text :class="$style.tick" :x="C + 2" :y="C - RMAX / 2 - 2">{{ fmt(view.scale / 2000, 3) }}</text>
		</svg>
		<span :class="$style.note">{{ i18n.ts._mech._shortfiber.polarNote }}</span>
		<svg :class="$style.sketch" :viewBox="`0 0 ${BW} ${BH}`" role="img" :aria-label="i18n.tsx._mech._shortfiber.sketch({ a: fmt(a11, 3) })">
			<defs>
				<clipPath :id="clipId"><rect x="0" y="0" :width="BW" :height="BH" rx="4"/></clipPath>
			</defs>
			<g :clip-path="`url(#${clipId})`">
				<path :class="$style.fibers" :d="view.fibers"/>
			</g>
			<rect :class="$style.frame" x="0.5" y="0.5" :width="BW - 1" :height="BH - 1" rx="4"/>
		</svg>
		<span :class="$style.note">{{ i18n.ts._mech._shortfiber.sketchNote }}</span>
		<MkMfmKnob v-model="a11" label="a11" :name="i18n.ts._mech._shortfiber.a11" :min="0" :max="1" :step="0.01"/>
		<MkMfmKnob v-model="l" label="l" :name="i18n.ts._mech._shortfiber.length" :min="input.d" :max="lMax" unit="mm"/>
		<span :class="$style.info">
			<span><b>Ex = {{ fmt(view.r.Ex / 1000) }} GPa</b>{{ i18n.ts._mech._punct.sep }}<b>Ey = {{ fmt(view.r.Ey / 1000) }} GPa</b></span>
			<span>Gxy = {{ fmt(view.r.Gxy / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}νxy = {{ fmt(view.r.nuxy) }}{{ i18n.ts._mech._punct.sep }}E(45°) = {{ fmt(view.e45 / 1000) }} GPa</span>
			<span>{{ i18n.tsx._mech._shortfiber.random({ e: fmt(view.r.Erandom / 1000) }) }}</span>
			<span>{{ i18n.tsx._mech._shortfiber.compare({ e: fmt(view.r.Eck / 1000), l: fmt(view.r.etaL), o: fmt(view.r.eta0) }) }}</span>
			<span>{{ i18n.tsx._mech._shortfiber.aligned({ ratio: fmt(l / input.d) }) }}: E11 = {{ fmt(view.r.ply.E1 / 1000) }}{{ i18n.ts._mech._punct.sep }}E22 = {{ fmt(view.r.ply.E2 / 1000) }}{{ i18n.ts._mech._punct.sep }}G12 = {{ fmt(view.r.ply.G12 / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}ν12 = {{ fmt(view.r.ply.nu12) }}</span>
			<span>{{ i18n.tsx._mech._shortfiber.spread({ k: view.kappa }) }}{{ i18n.ts._mech._punct.sep }}⟨cos 2θ⟩ = {{ fmt(view.r.orientation.c2, 3) }}{{ i18n.ts._mech._punct.sep }}⟨cos 4θ⟩ = {{ fmt(view.r.orientation.c4, 3) }}</span>
			<span>{{ i18n.ts._mech._mixrule.fiber }}: Ef1 = {{ fmt(input.fiber.E1 / 1000) }}{{ i18n.ts._mech._punct.sep }}Ef2 = {{ fmt(input.fiber.E2 / 1000) }}{{ i18n.ts._mech._punct.sep }}Gf12 = {{ fmt(input.fiber.G12 / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}νf12 = {{ fmt(input.fiber.nu12) }}</span>
			<span>{{ i18n.ts._mech._mixrule.matrix }}: Em = {{ fmt(input.matrix.E / 1000) }} GPa{{ i18n.ts._mech._punct.sep }}νm = {{ fmt(input.matrix.nu) }}</span>
		</span>
		<span :class="$style.note">{{ i18n.ts._mech._shortfiber.noteAssume }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._shortfiber.noteCompare }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { fmt } from '@/utility/mech-expr.js';
import { fiberSeeds, modulusAt, orientationQuantiles, parseShortFiber, solveShortFiber } from '@/utility/short-fiber.js';
import type { ShortFiberResult } from '@/utility/short-fiber.js';
import { genId } from '@/utility/id.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（Vf= l= d= a11= fiber= matrix= Ef1= Ef2= Gf12= nuf12= Em= num=） */
	source: string;
}>();

// 極座標の図の大きさ（viewBox の単位）。中心と、いちばん大きい値の半径
const S = 180;
const C = S / 2;
const RMAX = 82;
// 繊維の絵の大きさと、描く長さ
const BW = 300;
const BH = 90;
const FIBER = 28;

const clipId = `mk-mfm-shortfiber-${genId()}`;
const seen = ref(false);
const input = parseShortFiber(props.source);
const a11 = ref(input?.a11 ?? 0.7);
const l = ref(input?.l ?? 3);
/** 長さのスライダーの上の端。l/d が 200 ほどまでは必ず動かせる */
const lMax = input != null ? Math.max(2 * input.l, 200 * input.d) : 1;

function polarPath(r: ShortFiberResult, scale: number): string {
	// 値は φ と φ + 180° で同じなので、半分を計算して写す
	const half = Array.from({ length: 90 }, (_, i) => ({ phi: 2 * i, v: modulusAt(r, 2 * i) }));
	const points = [0, 180].flatMap(turn => half.map(({ phi, v }) => {
		const t = (phi + turn) * Math.PI / 180;
		const rad = v / scale * RMAX;
		return `${(C + rad * Math.cos(t)).toFixed(2)},${(C - rad * Math.sin(t)).toFixed(2)}`;
	}));
	return `M${points.join('L')}Z`;
}

function fiberPath(a: number): string {
	const seeds = fiberSeeds();
	const angles = orientationQuantiles(a, seeds.map(s => s.u));
	return seeds.map((s, i) => {
		const t = angles[i] * Math.PI / 180;
		const dx = FIBER / 2 * Math.cos(t);
		const dy = FIBER / 2 * Math.sin(t);
		return `M${(s.x * BW - dx).toFixed(1)},${(s.y * BH + dy).toFixed(1)}L${(s.x * BW + dx).toFixed(1)},${(s.y * BH - dy).toFixed(1)}`;
	}).join('');
}

const view = computed(() => {
	const none = { title: '', r: null, path: '', randomRadius: 0, scale: 1, fibers: '', e45: 0, kappa: '' };
	if (input == null) return { ...none, error: i18n.ts._mech._shortfiber.invalid };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const r = solveShortFiber({ ...input, a11: a11.value, l: l.value });
	if (r == null) return { ...none, error: i18n.ts._mech._shortfiber.invalid };
	const all = Array.from({ length: 91 }, (_, i) => modulusAt(r, 2 * i));
	const scale = Math.max(...all, r.Erandom);
	return {
		error: null,
		title: i18n.tsx._mech._shortfiber.title({ fiber: input.fiber.name, matrix: input.matrix.name, vf: fmt(input.Vf) }),
		r,
		path: polarPath(r, scale),
		randomRadius: r.Erandom / scale * RMAX,
		scale,
		fibers: fiberPath(a11.value),
		e45: modulusAt(r, 45),
		kappa: Number.isFinite(r.orientation.kappa) ? fmt(r.orientation.kappa, 3) : '∞',
	};
});
</script>

<style module lang="scss">
.polar {
	display: block;
	width: 100%;
	max-width: 240px;
	margin: 0 auto;
}

.sketch {
	display: block;
	width: 100%;
	height: auto;
}

.grid {
	fill: none;
	stroke: currentColor;
	stroke-width: 0.4;
	opacity: 0.25;
}

.line {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.4;
}

.muted {
	opacity: 0.4;
}

.tick {
	font-size: 7px;
	fill: currentColor;
	opacity: 0.7;
}

.fibers {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.2;
	stroke-linecap: round;
}

.frame {
	fill: none;
	stroke: var(--MI_THEME-divider);
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
