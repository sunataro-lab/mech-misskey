<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[balance planes=0,300 mass=0.2,100,0,50;0.1,80,120,250 rc=100 n=3000]: 回転体の静つり合い・動つり合い（2 面の修正おもり）（Mech-Misskey で追加。mech.6） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="balance" :pendingHeight="parsedOk ? 300 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.r != null && view.b != null">
		<svg :class="$style.scene" :viewBox="`0 0 ${W} ${SCENE_H}`" role="img" :aria-label="i18n.ts._mech._balance.scene">
			<circle :class="$style.disc" :cx="CX" :cy="CY" :r="RADIUS"/>
			<line :class="$style.axis" :x1="CX - RADIUS - 6" :x2="CX + RADIUS + 6" :y1="CY" :y2="CY"/>
			<line :class="$style.axis" :x1="CX" :x2="CX" :y1="CY - RADIUS - 6" :y2="CY + RADIUS + 6"/>
			<text :class="$style.tick" :x="CX + RADIUS + 8" :y="CY + 3">0°</text>
			<text :class="$style.tick" :x="CX - 6" :y="CY - RADIUS - 8">90°</text>
			<line v-for="(v, i) in view.vectors" :key="i" :class="$style[v.kind]" :x1="CX" :y1="CY" :x2="CX + v.x" :y2="CY - v.y"/>
			<circle v-for="(v, i) in view.vectors" :key="`h${i}`" :class="$style[`${v.kind}Head`]" :cx="CX + v.x" :cy="CY - v.y" r="3"/>
		</svg>
		<span :class="$style.info">
			<span>{{ i18n.ts._mech._balance.static }}: U = {{ fmt(view.r.U) }} kg·mm{{ i18n.ts._mech._punct.open }}{{ fmt(view.r.Uangle) }}°{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._balance.single }}: <b>{{ fmt(view.r.single.m * 1000) }} g @ {{ fmt(view.r.single.angle) }}°</b></span>
			<span>{{ i18n.ts._mech._balance.planeA }}{{ i18n.ts._mech._punct.open }}z = {{ fmt(view.b.zA) }}{{ i18n.ts._mech._punct.close }}: <b>{{ fmt(view.r.planeA.m * 1000) }} g @ {{ fmt(view.r.planeA.angle) }}°</b></span>
			<span>{{ i18n.ts._mech._balance.planeB }}{{ i18n.ts._mech._punct.open }}z = {{ fmt(view.b.zB) }}{{ i18n.ts._mech._punct.close }}: <b>{{ fmt(view.r.planeB.m * 1000) }} g @ {{ fmt(view.r.planeB.angle) }}°</b></span>
			<span>{{ i18n.ts._mech._balance.couple }}: {{ fmt(view.r.couple) }} kg·mm²</span>
			<span v-if="view.b.n > 0">{{ i18n.tsx._mech._balance.force({ n: fmt(view.b.n) }) }}: {{ fmt(view.r.force) }} N</span>
			<span :class="$style.note">{{ i18n.tsx._mech._balance.legend({ rc: fmt(view.b.rc) }) }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { parseBalance, solveBalance } from '@/utility/vibration.js';
import type { Balance, BalanceResult } from '@/utility/vibration.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（planes=zA,zB mass=質量,半径,角度,位置;… rc= n=） */
	source: string;
}>();

const W = 300;
const SCENE_H = 160;
const CX = W / 2;
const CY = SCENE_H / 2;
const RADIUS = 60;

const seen = ref(false);
const parsedOk = computed(() => parseBalance(props.source) != null);

type Vec = { kind: 'mass' | 'corrA' | 'corrB'; x: number; y: number };

const view = computed((): { error: string | null; title: string; b: Balance | null; r: BalanceResult | null; vectors: Vec[] } => {
	const bad = { error: i18n.ts._mech._balance.invalid, title: '', b: null, r: null, vectors: [] };
	const b = parseBalance(props.source);
	if (b == null) return bad;
	let r: BalanceResult;
	try {
		r = solveBalance(b);
	} catch {
		return bad;
	}
	if (![r.U, r.planeA.m, r.planeB.m].every(Number.isFinite)) return bad;
	// 矢印の長さは m·r に比例させ、いちばん大きいものを円の半径にそろえる
	const raw: { kind: Vec['kind']; mr: number; deg: number }[] = [
		...b.masses.map(p => ({ kind: 'mass' as const, mr: p.m * p.r, deg: p.th })),
		{ kind: 'corrA', mr: r.planeA.m * b.rc, deg: r.planeA.angle },
		{ kind: 'corrB', mr: r.planeB.m * b.rc, deg: r.planeB.angle },
	];
	const max = Math.max(...raw.map(v => v.mr), 1e-12);
	const vectors = raw.map(v => ({ kind: v.kind, x: RADIUS * v.mr / max * Math.cos(v.deg * Math.PI / 180), y: RADIUS * v.mr / max * Math.sin(v.deg * Math.PI / 180) }));
	return { error: null, title: i18n.tsx._mech._balance.title({ n: b.masses.length }), b, r, vectors };
});
</script>

<style module lang="scss">
.scene {
	width: 100%;
	height: auto;
}

.disc {
	fill: color(from var(--MI_THEME-fg) srgb r g b / 0.06);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
}

.axis {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.5;
	opacity: 0.3;
}

.tick {
	fill: var(--MI_THEME-fg);
	font-size: 8px;
	opacity: 0.6;
}

.mass {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
	opacity: 0.6;
}

.massHead {
	fill: var(--MI_THEME-fg);
	opacity: 0.6;
}

.corrA {
	stroke: var(--MI_THEME-accent);
	stroke-width: 2;
}

.corrAHead {
	fill: var(--MI_THEME-accent);
}

.corrB {
	stroke: var(--MI_THEME-warn);
	stroke-width: 2;
}

.corrBHead {
	fill: var(--MI_THEME-warn);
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
