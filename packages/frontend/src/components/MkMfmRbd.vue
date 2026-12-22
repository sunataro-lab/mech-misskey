<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[rbd series(0.95,parallel(0.9,0.9),kofn(2,3,0.98))]: 直列・並列・k-out-of-n・待機冗長を入れ子に書いた系の信頼度と、ブロック図（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="rbd" :pendingHeight="pendingHeight" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._rbd.title : ''">
	<template v-if="parsed != null && view.layout != null">
		<div :class="$style.frame" :style="{ maxHeight: `${MAX_FRAME_HEIGHT}px` }">
			<svg :class="$style.scene" :style="sceneStyle" :viewBox="`${-PAD * S} ${-PAD * S} ${(view.layout.w + 2 * PAD) * S} ${(view.layout.h + 2 * PAD) * S}`" role="img" :aria-label="i18n.tsx._mech._rbd.sceneLabel({ n: parsed.blocks, R: fmt(view.R, 4) })">
				<line v-for="(l, i) in view.layout.lines" :key="`l${i}`" :class="$style.wire" :x1="l[0] * S" :y1="l[1] * S" :x2="l[2] * S" :y2="l[3] * S"/>
				<g v-for="(b, i) in view.layout.boxes" :key="`b${i}`">
					<rect :class="$style.box" :x="b.x * S" :y="b.y * S" :width="b.w * S" :height="b.h * S" :rx="0.08 * S"/>
					<text :class="$style.label" :x="(b.x + b.w / 2) * S" :y="(b.y + b.h * 0.42) * S">{{ boxLabel(b) }}</text>
					<text :class="$style.value" :x="(b.x + b.w / 2) * S" :y="(b.y + b.h * 0.8) * S">R {{ fmt(b.R, 3) }}</text>
				</g>
			</svg>
		</div>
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
/** 図の 1 単位の画面での大きさの下限 [px]。字が 8 px を下回らないよう、これより狭い枠では横に送る */
const MIN_UNIT = 32;
/** 図の枠の高さの上限 [px]。並列が多くて高いときは枠の中で縦に送る */
const MAX_FRAME_HEIGHT = 360;
/** 座標の倍率。字の大きさを 1 より大きい普通の値で書くため（1 単位 = 100） */
const S = 100;
const PAD = 0.1;

const seen = ref(false);
const parsed = parseRbd(props.source);

function boxLabel(b: RbdBox): string {
	switch (b.node.kind) {
		case 'block': return i18n.ts._mech._rbd.block;
		case 'kofn': return `${b.node.k}/${b.node.n}${i18n.ts._mech._punct.open}R ${fmt(b.node.R, 3)}${i18n.ts._mech._punct.close}`;
		case 'standby': return i18n.tsx._mech._rbd.standby({ n: b.node.n, lt: fmt(b.node.lt, 3) });
	}
}

// 形だけの並べ方は軽い（ブロック 24 個まで）ので、見る前に大きさを決めて場所取りの高さに使う
const size = parsed != null ? layoutRbd(parsed.root) : null;
/** カードの中の幅のおおよそ [px]（カードは 22em、本文 14 px のとき） */
const CARD_INNER_WIDTH = 270;
const pendingHeight = size != null ? (() => {
	const unit = Math.min(UNIT, Math.max(MIN_UNIT, CARD_INNER_WIDTH / (size.w + 2 * PAD)));
	return Math.round(Math.min(MAX_FRAME_HEIGHT, (size.h + 2 * PAD) * unit) + 64);
})() : undefined;

const sceneStyle = computed(() => {
	const w = (size?.w ?? 1) + 2 * PAD;
	return { minWidth: `${w * MIN_UNIT}px`, maxWidth: `${w * UNIT}px` };
});

const view = computed(() => {
	if (parsed == null) return { error: i18n.ts._mech._rbd.invalid, layout: null, R: 0 };
	if (!seen.value) return { error: null, layout: null, R: 0 };
	return { error: null, layout: size, R: rbdR(parsed.root) };
});
</script>

<style module lang="scss">
.frame {
	overflow: auto;
}

.scene {
	display: block;
	width: 100%;
	height: auto;
}

.wire {
	stroke: var(--MI_THEME-fg);
	stroke-width: 3;
	opacity: 0.6;
}

.box {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-accent);
	stroke-width: 4;
}

.label,
.value {
	fill: var(--MI_THEME-fg);
	text-anchor: middle;
	font-size: 26px;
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
