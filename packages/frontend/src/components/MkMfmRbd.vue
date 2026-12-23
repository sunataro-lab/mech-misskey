<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[rbd series(0.95,parallel(0.9,0.9),kofn(2,3,0.98))]: 直列・並列・k-out-of-n・待機冗長を入れ子に書いた系の信頼度と、ブロック図（Mech-Misskey で追加。mech.10） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="rbd" :pendingHeight="pendingHeight" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._rbd.title : ''">
	<template v-if="parsed != null && view.layout != null">
		<!-- 枠の中で送る大きい図は、キーボードでも送れるように焦点を受ける（矢印キーはノートの間の移動に使わせない） -->
		<div
			:class="$style.frame"
			:style="{ maxHeight: `${MAX_FRAME_HEIGHT}px` }"
			:tabindex="scrollable ? 0 : undefined"
			:role="scrollable ? 'region' : undefined"
			:aria-label="scrollable ? i18n.ts._mech._rbd.diagram : undefined"
			@keydown.enter.stop
			@keydown.up.stop
			@keydown.down.stop
			@keydown.left.stop
			@keydown.right.stop
		>
			<svg :class="$style.scene" :style="sceneStyle" :viewBox="`${-PAD * S} ${-PAD * S} ${(view.layout.w + 2 * PAD) * S} ${(view.layout.h + 2 * PAD) * S}`" role="img" :aria-label="i18n.tsx._mech._rbd.sceneLabel({ n: parsed.blocks, R: view.Rtext })">
				<line v-for="(l, i) in view.layout.lines" :key="`l${i}`" :class="$style.wire" :x1="l[0] * S" :y1="l[1] * S" :x2="l[2] * S" :y2="l[3] * S"/>
				<g v-for="(b, i) in view.layout.boxes" :key="`b${i}`">
					<rect :class="$style.box" :x="b.x * S" :y="b.y * S" :width="b.w * S" :height="b.h * S" :rx="0.08 * S"/>
					<text :class="$style.label" :style="fitText(boxLabel(b), b)" :x="(b.x + b.w / 2) * S" :y="(b.y + b.h * 0.42) * S">{{ boxLabel(b) }}</text>
					<text :class="$style.value" :style="fitText(boxValue(b), b)" :x="(b.x + b.w / 2) * S" :y="(b.y + b.h * 0.8) * S">{{ boxValue(b) }}</text>
				</g>
			</svg>
		</div>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._rbd.system }} R = {{ view.Rtext }}</b></span>
			<span>{{ i18n.tsx._mech._rbd.count({ n: parsed.blocks }) }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._rbd.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import { formatReliability, layoutRbd, parseRbd, rbdQ, rbdR } from '@/utility/reliability.js';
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
		case 'kofn': return `${b.node.k}/${b.node.n}${i18n.ts._mech._punct.open}R ${formatReliability(b.node.R, 1 - b.node.R, 3, 2)}${i18n.ts._mech._punct.close}`;
		case 'standby': return i18n.tsx._mech._rbd.standby({ n: b.node.n, lt: fmt(b.node.lt, 3) });
	}
}

function boxValue(b: RbdBox): string {
	return `R ${formatReliability(b.R, rbdQ(b.node), 3, 2)}`;
}

/** 箱の字の大きさ（座標の単位）と、箱の縁からの余白 */
const FONT = 26;
const BOX_MARGIN = 8;

/** 桁の多い値を書いた箱では、字が枠からはみ出さないように小さくする（幅は半角 0.6 em・全角 1 em の見積もり） */
function fitText(text: string, b: RbdBox): { fontSize: string } | undefined {
	const em = [...text].reduce((s, c) => s + (c.charCodeAt(0) < 0x2e80 ? 0.6 : 1), 0);
	const max = (b.w * S - 2 * BOX_MARGIN) / em;
	return max < FONT ? { fontSize: `${max.toFixed(1)}px` } : undefined;
}

// 形だけの並べ方は軽い（ブロック 24 個まで）ので、見る前に大きさを決めて場所取りの高さに使う
const size = parsed != null ? layoutRbd(parsed.root) : null;
/** カードの中の幅のおおよそ [px]（カードは 22em、本文 14 px のとき） */
const CARD_INNER_WIDTH = 270;
const pendingHeight = size != null ? (() => {
	const unit = Math.min(UNIT, Math.max(MIN_UNIT, CARD_INNER_WIDTH / (size.w + 2 * PAD)));
	return Math.round(Math.min(MAX_FRAME_HEIGHT, (size.h + 2 * PAD) * unit) + 64);
})() : undefined;

/** 図が枠より大きく、枠の中で送ることになるか（幅はカードの中の幅のおおよそで見る） */
const scrollable = size != null && (
	(size.w + 2 * PAD) * MIN_UNIT > CARD_INNER_WIDTH ||
	(size.h + 2 * PAD) * Math.min(UNIT, Math.max(MIN_UNIT, CARD_INNER_WIDTH / (size.w + 2 * PAD))) > MAX_FRAME_HEIGHT
);

const sceneStyle = computed(() => {
	const w = (size?.w ?? 1) + 2 * PAD;
	return { minWidth: `${w * MIN_UNIT}px`, maxWidth: `${w * UNIT}px` };
});

const view = computed(() => {
	if (parsed == null) return { error: i18n.ts._mech._rbd.invalid, layout: null, Rtext: '' };
	if (!seen.value) return { error: null, layout: null, Rtext: '' };
	return { error: null, layout: size, Rtext: formatReliability(rbdR(parsed.root), rbdQ(parsed.root), 6) };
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
