<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[countdown 2026-12-10T12:00:00Z]: 目標の時刻までを T−/T+ で数える（Mech-Misskey で追加）。.sand=1h で砂時計の絵を付ける（mech.9） -->
<template>
<span :class="[$style.root, { [$style.passed]: passed }]" :title="absolute">
	<MkMfmHourglass v-if="sand != null" :class="$style.glass" :time="time" :sand="sand" :now="now" :animate="animate"/>
	<i v-else class="ti ti-hourglass" :class="$style.icon"></i>
	<time :datetime="iso" :class="$style.count">{{ label }}</time>
</span>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { useInterval } from '@@/js/use-interval.js';
import { formatCountdown } from '@/utility/countdown.js';
import MkMfmHourglass from '@/components/MkMfmHourglass.vue';

const props = withDefaults(defineProps<{
	/** 目標の時刻（UNIX 時刻のミリ秒） */
	time: number;
	/** 砂時計の長さ [ms]（`.sand=1h`。無ければ今までの表示） */
	sand?: number;
	/** 砂を落として動かすか（1 つのノートで 2 つまで。ほかは止めた絵） */
	animate?: boolean;
}>(), {
	sand: undefined,
	animate: false,
});

const now = ref(Date.now());

// 1 秒ごと。タブが見えていないときは止まる
useInterval(() => {
	now.value = Date.now();
}, 1000, {
	immediate: true,
	afterMounted: true,
});

const label = computed(() => formatCountdown(props.time - now.value));
const passed = computed(() => now.value >= props.time);
const iso = computed(() => new Date(props.time).toISOString());
const absolute = computed(() => dateTimeFormat.format(props.time));
</script>

<style module lang="scss">
.root {
	display: inline-block;
	font-size: 90%;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 999px;
	padding: 4px 10px 4px 6px;
}

.passed {
	opacity: 0.7;
}

.icon {
	margin-right: 0.25em;
}

.glass {
	margin: -2px 0.3em -2px 0;
}

.count {
	font-variant-numeric: tabular-nums;
}
</style>
