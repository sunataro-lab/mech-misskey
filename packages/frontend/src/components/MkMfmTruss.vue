<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[truss warren panels=4 span=12 h=3 P=10]: 平面トラスを棒要素の有限要素法で解き、引張・圧縮を色で描く（Mech-Misskey で追加。mech.5） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="truss" :pendingHeight="parsedOk ? 280 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.m != null && view.r != null">
		<svg :class="$style.svg" :viewBox="box.view" role="img" :aria-label="view.title">
			<!-- 変形の後（点線。変位を誇張） -->
			<line
				v-for="([a, b], i) in view.m.members"
				:key="`d${i}`"
				:class="$style.deformed"
				:x1="dx(a)" :y1="dy(a)" :x2="dx(b)" :y2="dy(b)"
				vector-effect="non-scaling-stroke"
			/>
			<line
				v-for="([a, b], i) in view.m.members"
				:key="`m${i}`"
				:class="[$style.member, kindOf(view.r.forces[i]) === 'tension' ? $style.tension : kindOf(view.r.forces[i]) === 'compression' ? $style.compression : $style.zero]"
				:stroke-width="1 + 3 * Math.abs(view.r.forces[i]) / maxForce"
				:x1="X(view.m.nodes[a][0])" :y1="Y(view.m.nodes[a][1])" :x2="X(view.m.nodes[b][0])" :y2="Y(view.m.nodes[b][1])"
				vector-effect="non-scaling-stroke"
			/>
			<template v-if="view.m.members.length <= 24">
				<text
					v-for="([a, b], i) in view.m.members"
					:key="`t${i}`"
					:class="$style.force"
					:x="(X(view.m.nodes[a][0]) + X(view.m.nodes[b][0])) / 2"
					:y="(Y(view.m.nodes[a][1]) + Y(view.m.nodes[b][1])) / 2"
					:font-size="box.font"
					text-anchor="middle"
				>{{ fmt(view.r.forces[i], 3) }}</text>
			</template>
			<circle v-for="(nd, i) in view.m.nodes" :key="`n${i}`" :class="$style.node" :cx="X(nd[0])" :cy="Y(nd[1])" :r="box.node"/>
			<!-- 支え -->
			<polygon
				v-for="(s, i) in view.m.supports"
				:key="`s${i}`"
				:class="s.fix === 'xy' ? $style.pin : $style.roller"
				:points="tri(view.m.nodes[s.node])"
				vector-effect="non-scaling-stroke"
			/>
			<!-- 荷重 -->
			<g v-for="(l, i) in view.m.loads" :key="`l${i}`" :class="$style.load">
				<line :x1="X(view.m.nodes[l.node][0]) - arrow(l).ux" :y1="Y(view.m.nodes[l.node][1]) - arrow(l).uy" :x2="X(view.m.nodes[l.node][0])" :y2="Y(view.m.nodes[l.node][1])" vector-effect="non-scaling-stroke"/>
			</g>
		</svg>
		<span :class="$style.legend"><span :class="$style.tensionText">■ {{ i18n.ts._mech._truss.tension }}</span> <span :class="$style.compressionText">■ {{ i18n.ts._mech._truss.compression }}</span>{{ i18n.ts._mech._punct.open }}kN{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._truss.dashed }}{{ i18n.ts._mech._punct.close }}</span>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._truss.maxTension }}: {{ fmt(Math.max(0, ...view.r.forces)) }} kN</span>
			<span>{{ i18n.ts._mech._truss.maxCompression }}: {{ fmt(Math.min(0, ...view.r.forces)) }} kN</span>
			<span>{{ i18n.ts._mech._truss.maxDisplacement }}: {{ fmt(view.r.maxDisplacement) }} mm{{ i18n.ts._mech._punct.open }}EA = {{ fmt(view.m.ea) }} kN{{ i18n.ts._mech._punct.close }}</span>
			<span v-for="re in view.r.reactions" :key="`r${re.node}`">{{ i18n.tsx._mech._truss.reaction({ n: re.node + 1 }) }}: Rx = {{ fmt(re.rx) }}, Ry = {{ fmt(re.ry) }} kN</span>
			<span :class="$style.note">{{ view.r.degree === 0 ? i18n.ts._mech._truss.determinate : i18n.tsx._mech._truss.indeterminate({ n: view.r.degree }) }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { TrussUnstableError, parseTruss, solveTruss } from '@/utility/truss.js';
import type { TrussModel, TrussResult } from '@/utility/truss.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（n=0,0;4,0;2,3 m=1-2,2-3,3-1 pin=1 roll=2 load=3,0,-10） */
	source: string;
}>();

// 見えてから計算する（画面に近づくまで view を読まない）
const seen = ref(false);
// 引数を読めるか（軽い）。読めないものは見えたとたん 1 行のエラーに縮むので、高い場所取りにしない
const parsedOk = computed(() => parseTruss(props.source) != null);

const view = computed((): { error: string | null; title: string; m: TrussModel | null; r: TrussResult | null } => {
	const m = parseTruss(props.source);
	if (m == null) return { error: i18n.ts._mech._truss.invalid, title: '', m: null, r: null };
	try {
		const r = solveTruss(m);
		return { error: null, title: i18n.tsx._mech._truss.title({ nodes: m.nodes.length, members: m.members.length }), m, r };
	} catch (err) {
		if (err instanceof TrussUnstableError) return { error: i18n.ts._mech._truss.unstable, title: '', m: null, r: null };
		// 思わぬ失敗でもノートの表示を壊さない（原文を出す）
		return { error: i18n.ts._mech._truss.invalid, title: '', m: null, r: null };
	}
});

// 図の枠（y は上向きを正にして描く）
const box = computed(() => {
	const m = view.value.m;
	if (m == null) return { view: '0 0 1 1', minX: 0, maxY: 0, size: 1, font: 1, node: 1, scale: 0 };
	const xs = m.nodes.map(n => n[0]);
	const ys = m.nodes.map(n => n[1]);
	const minX = Math.min(...xs);
	const maxX = Math.max(...xs);
	const minY = Math.min(...ys);
	const maxY = Math.max(...ys);
	const size = Math.max(maxX - minX, maxY - minY, 1e-6);
	const pad = size * 0.12;
	const r = view.value.r;
	// 変位の誇張: いちばん大きい変位が大きさの 5% に見えるように（変位は mm、座標は m）
	const scale = r != null && r.maxDisplacement > 0 ? 0.05 * size / (r.maxDisplacement / 1000) : 0;
	return {
		view: `${minX - pad} ${-maxY - pad} ${maxX - minX + 2 * pad} ${Math.max(maxY - minY, size * 0.25) + 2 * pad}`,
		minX,
		maxY,
		size,
		font: size * 0.045,
		node: size * 0.012,
		scale,
	};
});

const maxForce = computed(() => Math.max(1e-12, ...(view.value.r?.forces.map(Math.abs) ?? [1])));

function X(x: number): number {
	return x;
}

function Y(y: number): number {
	return -y;
}

function dx(i: number): number {
	const m = view.value.m!;
	return X(m.nodes[i][0] + box.value.scale * view.value.r!.displacements[i][0] / 1000);
}

function dy(i: number): number {
	const m = view.value.m!;
	return Y(m.nodes[i][1] + box.value.scale * view.value.r!.displacements[i][1] / 1000);
}

function kindOf(f: number): 'tension' | 'compression' | 'zero' {
	const tol = maxForce.value * 1e-6;
	return f > tol ? 'tension' : f < -tol ? 'compression' : 'zero';
}

function tri([x, y]: [number, number]): string {
	const s = box.value.size * 0.03;
	return `${X(x)},${Y(y)} ${X(x) - s},${Y(y) + s * 1.6} ${X(x) + s},${Y(y) + s * 1.6}`;
}

function arrow(l: { fx: number; fy: number }): { ux: number; uy: number } {
	const len = Math.hypot(l.fx, l.fy) || 1;
	const L = box.value.size * 0.12;
	return { ux: l.fx / len * L, uy: -l.fy / len * L };
}
</script>

<style module lang="scss">
.svg {
	width: 100%;
	max-height: 16em;
	height: auto;
}

.member {
	stroke-linecap: round;
}

.tension {
	stroke: var(--MI_THEME-error);
}

.compression {
	stroke: var(--MI_THEME-accent);
}

.zero {
	stroke: var(--MI_THEME-fg);
	opacity: 0.4;
}

.deformed {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	stroke-dasharray: 3 2;
	opacity: 0.5;
}

.force {
	fill: var(--MI_THEME-fg);
	paint-order: stroke;
	stroke: var(--MI_THEME-panel);
	stroke-width: 0.6%;
}

.node {
	fill: var(--MI_THEME-fg);
}

.pin {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.2;
}

.roller {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.2;
	stroke-dasharray: 2 1;
}

.load {
	stroke: var(--MI_THEME-warn);
	stroke-width: 2;
}

.legend {
	font-size: 75%;
	opacity: 0.85;
}

.tensionText {
	color: var(--MI_THEME-error);
}

.compressionText {
	color: var(--MI_THEME-accent);
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-family: initial;
	opacity: 0.7;
}
</style>
