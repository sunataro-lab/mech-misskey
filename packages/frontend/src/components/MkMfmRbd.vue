<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[rbd series(0.95,parallel(0.9,0.9),kofn(2,3,0.98))]: 直列・並列・k-out-of-n・待機冗長を入れ子に書いた系の信頼度と、ブロック図（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="rbd" :pendingHeight="parsed != null ? 200 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._rbd.title : ''">
	<template v-if="parsed != null && view.layout != null">
		<svg :class="$style.scene" :style="{ maxWidth: `${view.layout.w * UNIT}px` }" :viewBox="`${-PAD} ${-PAD} ${view.layout.w + 2 * PAD} ${view.layout.h + 2 * PAD}`" role="img" :aria-label="i18n.tsx._mech._rbd.sceneLabel({ n: parsed.blocks, R: fmt(view.R, 4) })">
			<line v-for="(l, i) in view.layout.lines" :key="`l${i}`" :class="$style.wire" :x1="l[0]" :y1="l[1]" :x2="l[2]" :y2="l[3]"/>
			<g v-for="(b, i) in view.layout.boxes" :key="`b${i}`">
				<rect :class="$style.box" :x="b.x" :y="b.y" :width="b.w" :height="b.h" rx="0.08"/>
				<text :class="$style.label" :x="b.x + b.w / 2" :y="b.y + b.h * 0.42">{{ boxLabel(b) }}</text>
				<text :class="$style.value" :x="b.x + b.w / 2" :y="b.y + b.h * 0.8">R {{ fmt(b.R, 3) }}</text>
			</g>
		</svg>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._rbd.system }} R = {{ fmt(view.R, 6) }}</b></span>
			<span>{{ i18n.tsx._mech._rbd.count({ n: parsed.blocks }) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._rbd.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { layoutRbd, parseRbd, rbdR } from '@/utility/reliability.js';
import type { RbdBox } from '@/utility/reliability.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（series( … )・parallel( … )・kofn(k,n,R)・standby(n,λt)・信頼度の数） */
	source: string;
}>();

/** 図の 1 単位の画面での大きさ [px]（これより大きくは描かない） */
const UNIT = 48;
const PAD = 0.1;

const seen = ref(false);
const parsed = parseRbd(props.source);

function boxLabel(b: RbdBox): string {
	switch (b.node.kind) {
		case 'block': return i18n.ts._mech._rbd.block;
		case 'kofn': return `${b.node.k}/${b.node.n}（R ${fmt(b.node.R, 3)}）`;
		case 'standby': return i18n.tsx._mech._rbd.standby({ n: b.node.n, lt: fmt(b.node.lt, 3) });
	}
}

const view = computed(() => {
	if (parsed == null) return { error: i18n.ts._mech._rbd.invalid, layout: null, R: 0 };
	if (!seen.value) return { error: null, layout: null, R: 0 };
	return { error: null, layout: layoutRbd(parsed.root), R: rbdR(parsed.root) };
});
</script>

<style module lang="scss">
.scene {
	display: block;
	width: 100%;
	height: auto;
}

.wire {
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.03;
	opacity: 0.6;
}

.box {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-accent);
	stroke-width: 0.04;
}

.label,
.value {
	fill: var(--MI_THEME-fg);
	text-anchor: middle;
	font-size: 0.26px;
}

.value {
	font-family: monospace;
	opacity: 0.8;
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
