<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 蒸気機関の日（Mech-Misskey で追加）。4 月 1 日だけ、タイムラインの上に出す機関車と圧力計の帯 -->
<template>
<section class="_panel" :class="$style.root" :aria-label="i18n.ts._mech._steam.title">
	<div :class="[$style.body, { [$style.moving]: animated }]">
		<svg :class="$style.engine" viewBox="0 0 200 92" aria-hidden="true">
			<g :class="$style.smoke">
				<circle cx="43" cy="18" r="5"/>
				<circle cx="43" cy="18" r="5"/>
				<circle cx="43" cy="18" r="5"/>
			</g>
			<!-- 煙突・ボイラー・運転室 -->
			<path :class="$style.iron" d="M36 42 L38 24 H35 V20 H51 V24 H48 L50 42 Z"/>
			<rect :class="$style.iron" x="26" y="38" width="96" height="28" rx="12"/>
			<path :class="$style.iron" d="M78 38 V30 a7 7 0 0 1 14 0 V38 Z"/>
			<path :class="$style.iron" d="M116 66 V22 H112 V17 H168 V22 H164 V66 Z"/>
			<rect :class="$style.brass" x="58" y="38" width="3" height="28"/>
			<rect :class="$style.brass" x="98" y="38" width="3" height="28"/>
			<!-- 火室の窓 -->
			<rect :class="$style.hole" x="123" y="40" width="30" height="21" rx="3"/>
			<g :class="$style.fire" :style="{ transform: `scaleY(${fireScale})`, opacity: pressure <= 0 ? 0 : 1 }">
				<path fill="#e8590c" d="M126 60 C126 50 131 52 131 43 C136 48 137 52 138 47 C141 50 142 53 144 48 C149 53 150 56 150 60 Z"/>
				<path fill="#ffc83d" d="M131 60 C131 54 134 55 135 50 C138 53 139 56 141 52 C145 55 145 58 145 60 Z"/>
			</g>
			<!-- 台枠と車輪 -->
			<rect :class="$style.frame" x="18" y="66" width="152" height="6"/>
			<path :class="$style.frame" d="M18 72 L8 84 H24 Z"/>
			<g v-for="x in [48, 82, 116]" :key="x" :class="$style.wheel" :style="{ transformOrigin: `${x}px 74px` }">
				<circle :class="$style.tire" :cx="x" cy="74" r="13"/>
				<path :class="$style.spokes" :d="`M${x - 12} 74 H${x + 12} M${x} 62 V86 M${x - 8.5} 65.5 L${x + 8.5} 82.5 M${x - 8.5} 82.5 L${x + 8.5} 65.5`"/>
			</g>
			<circle :class="$style.tire" cx="150" cy="79" r="8"/>
			<path :class="$style.rail" d="M2 88 H198"/>
		</svg>
		<div :class="$style.gaugeBox" role="meter" :aria-label="i18n.ts._mech._steam.pressure" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="percent" :aria-valuetext="`${percent}%`">
			<svg :class="$style.gauge" viewBox="0 0 84 84" aria-hidden="true">
				<circle :class="$style.gaugeFace" cx="42" cy="42" r="38"/>
				<path :class="$style.gaugeLow" d="M18.7 65.3 A33 33 0 0 1 9.4 36.8"/>
				<path :class="$style.gaugeScale" d="M9.4 36.8 A33 33 0 1 1 65.3 65.3"/>
				<path v-for="t in 11" :key="t" :class="$style.gaugeTick" d="M42 12 V17" :transform="`rotate(${-135 + (t - 1) * 27} 42 42)`"/>
				<g :class="$style.needle" :style="{ transform: `rotate(${needle}deg)` }">
					<path :class="$style.needleBody" d="M40 46 L42 16 L44 46 Z"/>
				</g>
				<circle :class="$style.needleBody" cx="42" cy="42" r="4"/>
			</svg>
		</div>
		<div :class="$style.main">
			<div :class="$style.title" role="heading" aria-level="2">{{ i18n.ts._mech._steam.title }}</div>
			<div :class="$style.text">{{ steamHalted ? i18n.ts._mech._steam.halted : i18n.ts._mech._steam.running }}</div>
			<div v-if="steamHalted && postedWhileHalted" :class="$style.text">{{ i18n.ts._mech._steam.posted }}</div>
			<div :class="$style.buttons">
				<MkButton small rounded :primary="steamHalted" type="button" @keydown.enter.stop @click="shovel"><i class="ti ti-flame"></i> {{ i18n.ts._mech._steam.shovel }}</MkButton>
				<button class="_textButton" :class="$style.off" type="button" @keydown.enter.stop @click="emit('off')">{{ i18n.ts._mech._steam.turnOff }}</button>
			</div>
		</div>
	</div>
	<!-- 圧力の変化は読み上げず、止まったときと、止まっている間に投稿したときだけ知らせる -->
	<div :class="$style.live" role="status">{{ announcement }}</div>
</section>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useInterval } from '@@/js/use-interval.js';
import { shovelCoal, startSteam, steamHalted, steamPressure, stopSteam, tickSteam } from '@/utility/mech-steam.js';
import { useGlobalEvent } from '@/events.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import MkButton from '@/components/MkButton.vue';

const emit = defineEmits<{
	(ev: 'off'): void;
}>();

const pressure = computed(() => steamPressure.value);
const percent = computed(() => Math.round(pressure.value * 100));
const needle = computed(() => -135 + 270 * pressure.value);
const fireScale = computed(() => 0.35 + 0.65 * pressure.value);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const animated = computed(() => prefer.s.animation && !reduceMotion && !steamHalted.value);

const postedWhileHalted = ref(false);

const announcement = computed(() => !steamHalted.value ? '' : postedWhileHalted.value ? i18n.ts._mech._steam.posted : i18n.ts._mech._steam.halted);

function shovel(): void {
	shovelCoal();
}

// 止まっている間の自分の投稿は、ほかの新着と一緒に溜まる
useGlobalEvent('notePosted', () => {
	if (steamHalted.value) postedWhileHalted.value = true;
});
watch(steamHalted, halted => {
	if (!halted) postedWhileHalted.value = false;
});

onMounted(() => startSteam());
onUnmounted(stopSteam);
useInterval(() => tickSteam(), 1000, { immediate: false, afterMounted: true });
</script>

<style lang="scss" module>
.root {
	position: relative;
	container-type: inline-size;
	margin-bottom: var(--MI-margin);
	padding: 12px 16px;
}

.body {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px 14px;
}

.engine {
	flex: 0 1 180px;
	width: 180px;
	min-width: 120px;
}

.iron {
	fill: #3f4650;
}

.brass {
	fill: #c9a24a;
}

.hole {
	fill: #16130f;
}

.frame {
	fill: #a5322b;
}

.tire {
	fill: none;
	stroke: #7b838f;
	stroke-width: 3;
}

.spokes {
	fill: none;
	stroke: #7b838f;
	stroke-width: 1.5;
}

.rail {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 2;
}

.fire {
	transform-origin: 138px 60px;
}

.smoke {
	fill: var(--MI_THEME-fg);
	opacity: 0;
}

.moving {
	.fire {
		transition: transform 1s linear, opacity 0.3s;
	}

	.needle {
		transition: transform 0.6s ease-out;
	}

	.wheel {
		animation: spin 2.4s linear infinite reverse;
	}

	.smoke {
		opacity: 1;
	}

	.smoke circle {
		animation: puff 2.7s linear infinite;

		&:nth-child(2) { animation-delay: -0.9s; }
		&:nth-child(3) { animation-delay: -1.8s; }
	}
}

@keyframes spin {
	to { transform: rotate(360deg); }
}

@keyframes puff {
	from { transform: translate(0, 0); opacity: 0.3; }
	to { transform: translate(34px, -14px); opacity: 0; }
}

.gaugeBox {
	flex: 0 0 72px;
}

.gauge {
	display: block;
	width: 72px;
	height: 72px;
}

.gaugeFace {
	fill: var(--MI_THEME-bg);
	stroke: #c9a24a;
	stroke-width: 4;
}

.gaugeScale {
	fill: none;
	stroke: var(--MI_THEME-divider);
	stroke-width: 3;
}

.gaugeLow {
	fill: none;
	stroke: var(--MI_THEME-error);
	stroke-width: 3;
}

.gaugeTick {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
}

.needle {
	transform-origin: 42px 42px;
}

.needleBody {
	fill: var(--MI_THEME-fg);
}

.main {
	flex: 1 1 200px;
	min-width: 0;
}

.title {
	font-weight: bold;
}

.text {
	font-size: 0.9em;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px 14px;
	margin-top: 8px;
}

.off {
	padding: 8px 0;
	font-size: 0.9em;
}

.live {
	position: absolute;
	overflow: hidden;
	width: 1px;
	height: 1px;
	clip-path: inset(50%);
	white-space: nowrap;
}

@container (max-width: 340px) {
	.engine {
		flex-basis: 130px;
		width: 130px;
	}
}
</style>
