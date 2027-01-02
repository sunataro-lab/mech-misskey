<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 実況モード（Mech-Misskey で追加）の、字幕を流す所。どれをどのレーンに流すかは、親が utility/mech-live.ts で決めて渡す -->
<template>
<div ref="rootEl" :class="[$style.root, $style[background]]" role="region" :aria-label="i18n.ts._mech._live.stage">
	<div
		v-for="c in captions"
		:key="c.note.id"
		:ref="el => measure(c.note.id, el)"
		:class="[$style.caption, { [$style.paused]: paused }]"
		:style="{
			top: `${c.lane * layout!.laneHeight}px`,
			lineHeight: `${layout!.laneHeight}px`,
			fontSize: `${layout!.fontSize}px`,
			'--stageWidth': `${layout!.width}px`,
			animationDuration: `${c.duration}ms`,
		}"
		:data-id="c.note.id"
		@animationend.self="emit('end', c.note.id)"
		@load.capture="onLoad(c.note.id, $event)"
	>
		<bdi :class="$style.name"><MkUserName :user="c.note.user" :nowrap="true"/></bdi>
		<bdi v-if="c.nodes.length > 0" :class="$style.text"><Mfm :text="c.note.text!" :parsedNodes="c.nodes" :author="c.note.user" :emojiUrls="c.note.emojis" nyaize="respect" plain nowrap/></bdi>
		<span v-else-if="(c.note.files?.length ?? 0) > 0" :class="$style.text"><i class="ti ti-paperclip" aria-hidden="true"></i> {{ i18n.tsx.withNFiles({ n: c.note.files!.length }) }}</span>
		<span v-else-if="c.note.poll != null" :class="$style.text"><i class="ti ti-chart-arrows" aria-hidden="true"></i> {{ i18n.ts.poll }}</span>
	</div>
	<div v-if="captions.length === 0 && message != null" :class="$style.message">{{ message }}</div>
</div>
</template>

<script lang="ts" setup>
import { onActivated, onMounted, onUnmounted, useTemplateRef } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import type { Caption, LiveLayout } from '@/utility/mech-live.js';
import { i18n } from '@/i18n.js';

defineProps<{
	captions: Caption[];
	/** 親が最後の size から決めたもの。captions があるときは必ず入っている */
	layout: LiveLayout | null;
	paused: boolean;
	background: 'theme' | 'black' | 'green';
	message: string | null;
}>();

const emit = defineEmits<{
	(ev: 'size', width: number, height: number): void;
	(ev: 'measured', id: string, width: number): void;
	(ev: 'grown', id: string, width: number): void;
	(ev: 'end', id: string): void;
}>();

const rootEl = useTemplateRef('rootEl');

// 置いた直後に 1 回だけ幅を測る。この関数は描き直すたびに呼ばれる
const measured = new WeakSet<Element>();

function measure(id: string, el: Element | ComponentPublicInstance | null): void {
	if (!(el instanceof HTMLElement) || measured.has(el)) return;
	measured.add(el);
	emit('measured', id, el.offsetWidth);
}

/** カスタム絵文字は、画像が届くまで幅が決まらない */
function onLoad(id: string, ev: Event): void {
	if (ev.currentTarget instanceof HTMLElement) emit('grown', id, ev.currentTarget.offsetWidth);
}

//#region 大きさ。変わり続けている間は待つ
let observer: ResizeObserver | null = null;
let timer: number | null = null;

function sendSize(): void {
	const el = rootEl.value;
	if (el != null && el.clientWidth > 0 && el.clientHeight > 0) emit('size', el.clientWidth, el.clientHeight);
}

onMounted(() => {
	sendSize();
	observer = new ResizeObserver(() => {
		if (timer != null) window.clearTimeout(timer);
		timer = window.setTimeout(sendSize, 200);
	});
	if (rootEl.value != null) observer.observe(rootEl.value);
});
onActivated(sendSize);
onUnmounted(() => {
	observer?.disconnect();
	if (timer != null) window.clearTimeout(timer);
});
//#endregion
</script>

<style lang="scss" module>
.root {
	position: relative;
	overflow: hidden;
	contain: layout paint;
	background: var(--liveBg);
	color: var(--liveFg);
	// 背景と同じ向きの色で縁取る。ぼかすと、背景を抜いたときに残るので、ぼかさない
	text-shadow:
		0.05em 0 0 var(--liveEdge), -0.05em 0 0 var(--liveEdge),
		0 0.05em 0 var(--liveEdge), 0 -0.05em 0 var(--liveEdge),
		0.04em 0.04em 0 var(--liveEdge), -0.04em 0.04em 0 var(--liveEdge),
		0.04em -0.04em 0 var(--liveEdge), -0.04em -0.04em 0 var(--liveEdge);
}

.theme {
	--liveBg: var(--MI_THEME-bg);
	--liveFg: var(--MI_THEME-fg);
	--liveEdge: var(--MI_THEME-bg);
}

// 黒と緑は、画面を重ねる道具で背景を抜くための色なので、テーマによらず同じ
.black {
	--liveBg: #000;
	--liveFg: #fff;
	--liveEdge: #000;
}

.green {
	--liveBg: #00ff00;
	--liveFg: #fff;
	--liveEdge: #000;
}

.caption {
	position: absolute;
	left: 0;
	white-space: pre;
	will-change: transform;
	animation: flow linear both;

	&.paused {
		animation-play-state: paused;
	}

	:global(img) {
		max-width: 6em;
		object-fit: contain;
	}
}

.name {
	display: inline-block;
	max-width: 12em;
	overflow: hidden;
	text-overflow: ellipsis;
	vertical-align: top;
	margin-right: 0.6em;
	font-size: 0.75em;
}

.text {
	font-weight: bold;
}

.message {
	position: absolute;
	inset: 0;
	display: grid;
	place-items: center;
	padding: 16px;
	text-align: center;
}

@keyframes flow {
	from { transform: translateX(var(--stageWidth)); }
	to { transform: translateX(-100%); }
}
</style>
