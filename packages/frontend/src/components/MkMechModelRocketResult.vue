<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 打ち上げの結果の値と、高度・速さの線（/mech-rocket。Mech-Misskey で追加） -->
<template>
<div class="_gaps_m">
	<dl :class="$style.facts">
		<template v-if="flight.status === 'ok'">
			<div><dt>{{ i18n.ts._mech._modelRocket.apogee }}</dt><dd>{{ i18n.tsx._mech._modelRocket.atTime({ v: `${flight.apogee.y.toFixed(1)} m`, t: flight.apogee.t.toFixed(1) }) }}</dd></div>
			<div><dt>{{ i18n.ts._mech._modelRocket.maxSpeed }}</dt><dd>{{ flight.maxSpeed.toFixed(0) }} m/s</dd></div>
			<div><dt>{{ i18n.ts._mech._modelRocket.landing }}</dt><dd>{{ flight.landing.x.toFixed(1) }} m</dd></div>
			<div><dt>{{ i18n.ts._mech._modelRocket.landingSpeed }}</dt><dd :class="flight.crashed ? $style.warn : null">{{ flight.landing.speed.toFixed(1) }} m/s</dd></div>
		</template>
		<div v-if="flight.railExit != null">
			<dt>{{ i18n.ts._mech._modelRocket.railSpeed }}</dt>
			<dd :class="slow ? $style.warn : null">{{ flight.railExit.speed.toFixed(1) }} m/s</dd>
		</div>
		<div v-if="flight.status === 'ok' && flight.ejection != null">
			<dt>{{ i18n.ts._mech._modelRocket.ejection }}</dt>
			<dd>{{ i18n.tsx._mech._modelRocket.atTime({ v: `${flight.ejection.speed.toFixed(1)} m/s`, t: flight.ejection.t.toFixed(1) }) }}</dd>
		</div>
	</dl>
	<div v-if="slow" :class="$style.warn"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._modelRocket.slowRail }}</div>
	<template v-if="flight.status === 'ok'">
		<div :class="$style.plots">
			<MkMfmPlot v-for="p in plots" :key="p.key" v-bind="p.plot" xLabel="t [s]" :yLabel="p.label" :ariaLabel="p.aria"/>
		</div>
		<div :class="$style.note">{{ i18n.ts._mech._modelRocket.plotNote }}</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { RocketBuild } from '@/utility/model-rocket.js';
import type { RocketFlight, RocketSample } from '@/utility/model-rocket-flight.js';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { niceTicks } from '@/utility/control-plot.js';
import { ROCKET_FLIGHT } from '@/utility/model-rocket-flight.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	build: RocketBuild;
	flight: RocketFlight;
}>();

const slow = computed(() => props.flight.railExit != null && props.flight.railExit.speed < ROCKET_FLIGHT.slowRail);

/** 降りるあいだは長いので、上がって開いたあとの少し先までにする */
const end = computed(() => Math.min(props.flight.landing.t, Math.max(props.flight.apogee.t, props.flight.ejection?.t ?? 0) * 1.5));

function plotOf(value: (s: RocketSample) => number, marker: [number, number] | null) {
	const points = props.flight.samples.filter(s => s.t <= end.value).map((s): [number, number] => [s.t, value(s)]);
	const top = Math.max(1, ...points.map(p => p[1])) * 1.12;
	return {
		xRange: [0, end.value] as [number, number],
		yRange: [0, top] as [number, number],
		xTicks: niceTicks(0, end.value, 6).filter(t => t.v < end.value * 0.9),
		yTicks: niceTicks(0, top, 4),
		series: [{ points, style: 0 }],
		bands: [{ from: 0, to: props.build.engine.burnTime }],
		markers: marker == null ? [] : [marker],
	};
}

const plots = computed(() => {
	const { apogee, maxSpeed } = props.flight;
	return [
		{ key: 'height', label: i18n.ts._mech._modelRocket.heightAxis, aria: i18n.tsx._mech._modelRocket.heightFig({ h: apogee.y.toFixed(0), t: apogee.t.toFixed(1) }), plot: plotOf(s => s.y, [apogee.t, apogee.y]) },
		{ key: 'speed', label: i18n.ts._mech._modelRocket.speedAxis, aria: i18n.tsx._mech._modelRocket.speedFig({ v: maxSpeed.toFixed(0) }), plot: plotOf(s => Math.hypot(s.vx, s.vy), null) },
	];
});
</script>

<style module lang="scss">
.facts {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 180px), 1fr));
	gap: 8px 20px;
	margin: 0;
	font-variant-numeric: tabular-nums;

	dt {
		font-size: 85%;
		opacity: 0.8;
	}

	dd {
		margin: 0;
		font-weight: bold;
	}
}

.plots {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
	gap: 12px;
}

.warn {
	color: color-mix(in srgb, var(--MI_THEME-warn) 75%, var(--MI_THEME-fg));
}

.note {
	font-size: 85%;
	opacity: 0.75;
}
</style>
