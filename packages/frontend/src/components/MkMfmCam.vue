<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[cam cycloid h=20 rise=120 top=60 fall=120 rb=40 rr=10]: 板カムとローラー従節の変位線図・圧力角・形（押して回す）（Mech-Misskey で追加。mech.11） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="cam" :pendingHeight="input != null ? 520 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.r != null">
		<svg ref="sceneEl" :class="$style.scene" :viewBox="`0 0 ${W} ${SCENE_H}`" role="img" :aria-label="i18n.ts._mech._cam.sceneLabel">
			<path :class="$style.cam" :d="camPath"/>
			<circle :class="$style.hub" :cx="CX" :cy="CY" r="3"/>
			<line :class="$style.stem" :x1="follower[0]" :x2="follower[0]" :y1="follower[1] - scale * input.rr" :y2="4"/>
			<circle v-if="input.rr > 0" :class="$style.roller" :cx="follower[0]" :cy="follower[1]" :r="scale * input.rr"/>
			<circle v-else :class="$style.hub" :cx="follower[0]" :cy="follower[1]" r="2"/>
		</svg>
		<MkMfmPlayBar :playing="playing" :disabled="elapsed >= MAX_TIME" @toggle="toggle" @reset="reset"/>
		<MkMfmPlot :xRange="[0, 360]" :yRange="[0, input.h * 1.1]" :xTicks="X_TICKS" :yTicks="view.sTicks" :series="[{ points: view.s }]" :markers="[[angle, motion.s]]" xLabel="θ °" yLabel="s mm" :ariaLabel="i18n.ts._mech._cam.plotS"/>
		<MkMfmPlot :xRange="[0, 360]" :yRange="[-1.1, 1.1]" :xTicks="X_TICKS" :yTicks="Y_TICKS" :series="[{ points: view.v, muted: true }, { points: view.a }]" xLabel="θ °" :yLabel="i18n.ts._mech._cam.normalized" :ariaLabel="i18n.ts._mech._cam.plotVA"/>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._cam.pressureAngle }} {{ fmt(view.r.phiMax, 3) }}°{{ i18n.ts._mech._punct.open }}θ = {{ fmt(view.r.phiMaxAt, 3) }}°{{ i18n.ts._mech._punct.close }}</b></span>
			<span v-if="input.rpm == null">v<sub>max</sub> = {{ fmt(view.r.vMax) }} mm/rad{{ i18n.ts._mech._punct.sep }}a<sub>max</sub> = <template v-if="view.r.infiniteAccel">∞</template><template v-else>{{ fmt(view.r.aMax) }}</template> mm/rad²</span>
			<span v-else>v<sub>max</sub> = {{ fmt(view.r.vMax * omega / 1000) }} m/s{{ i18n.ts._mech._punct.sep }}a<sub>max</sub> = <template v-if="view.r.infiniteAccel">∞</template><template v-else>{{ fmt(view.r.aMax * omega * omega / 1000) }}</template> m/s²{{ i18n.ts._mech._punct.open }}{{ fmt(input.rpm) }} rpm{{ i18n.ts._mech._punct.close }}</span>
			<span>{{ i18n.ts._mech._cam.rhoMin }} {{ view.r.rhoMin == null ? '—' : fmt(view.r.rhoMin, 3) }} mm</span>
			<span v-if="view.r.phiMax > 30" :class="$style.warn">{{ i18n.ts._mech._cam.steep }}</span>
			<span v-if="view.r.undercut" :class="$style.warn">{{ i18n.ts._mech._cam.undercut }}</span>
			<span v-if="view.r.infiniteAccel" :class="$style.warn">{{ i18n.ts._mech._cam.infiniteAccel }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._cam.legend }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkMfmPlayBar from '@/components/MkMfmPlayBar.vue';
import { camMotion, parseCam, rpmToOmega, solveCam } from '@/utility/cam.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { niceTicks } from '@/utility/control-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（曲線の名前、h= rise= top= fall= rb= rr= e= rpm=） */
	source: string;
}>();

const W = 300;
const SCENE_H = 220;
const CX = 150;
/** 描く間隔（1 回転の点を間引く） */
const DRAW_STEP = 4;
/** 回す速さ [°/s] */
const SPIN = 60;
const MAX_TIME = 60;
const X_TICKS = [0, 90, 180, 270, 360].map(v => ({ v, label: String(v) }));
const Y_TICKS = [-1, 0, 1].map(v => ({ v, label: String(v) }));

const seen = ref(false);
const input = parseCam(props.source);
const angle = ref(0);
const elapsed = ref(0);

const view = computed(() => {
	const none = { r: null, title: '', s: [] as [number, number][], v: [] as [number, number][], a: [] as [number, number][], sTicks: [] as { v: number; label: string }[] };
	if (input == null) return { ...none, error: i18n.ts._mech._cam.invalid };
	if (!seen.value) return { ...none, error: null };
	const r = solveCam(input);
	if (!Number.isFinite(r.extent) || !Number.isFinite(r.phiMax)) return { ...none, error: i18n.ts._mech._cam.invalid };
	const vm = r.vMax > 0 ? r.vMax : 1;
	const am = r.aMax > 0 ? r.aMax : 1;
	return {
		error: null,
		r,
		title: i18n.ts._mech._cam._curve[input.curve],
		s: r.points.map(p => [p.deg, p.s] as [number, number]),
		v: r.points.map(p => [p.deg, p.v / vm] as [number, number]),
		a: r.points.map(p => [p.deg, p.a / am] as [number, number]),
		sTicks: niceTicks(0, input.h * 1.1, 4),
	};
});

const omega = computed(() => input?.rpm != null ? rpmToOmega(input.rpm) : 0);

/** 図の倍率と中心の高さ（従節が上に抜ける分を空ける） */
const scale = computed(() => {
	const r = view.value.r;
	if (input == null || r == null) return 1;
	return Math.min((W / 2 - 8) / r.extent, (SCENE_H - 12) / (2 * r.extent + input.h + input.rr));
});
const CY = computed(() => SCENE_H - 6 - scale.value * (view.value.r?.extent ?? 0));

const motion = computed(() => input == null ? { s: 0, v: 0, a: 0 } : camMotion(input, angle.value * Math.PI / 180));

/** カムを θ だけ反時計回りに回した形 */
const camPath = computed(() => {
	const r = view.value.r;
	if (r == null) return '';
	const t = angle.value * Math.PI / 180;
	const ct = Math.cos(t);
	const st = Math.sin(t);
	const k = scale.value;
	const cy = CY.value;
	let d = '';
	for (let i = 0; i < r.points.length; i += DRAW_STEP) {
		const [x, y] = r.points[i].surface;
		const wx = x * ct - y * st;
		const wy = x * st + y * ct;
		d += `${i === 0 ? 'M' : 'L'}${(CX + k * wx).toFixed(1)},${(cy - k * wy).toFixed(1)}`;
	}
	return d + 'Z';
});

/** ローラーの中心（従節は y の向きに動き、偏心 e は x の向き） */
const follower = computed<[number, number]>(() => {
	const r = view.value.r;
	if (input == null || r == null) return [CX, CY.value];
	const d = Math.sqrt((input.rb + input.rr) ** 2 - input.e ** 2);
	return [CX + scale.value * input.e, CY.value - scale.value * (d + motion.value.s)];
});

const sceneEl = useTemplateRef('sceneEl');
const { playing, toggle, pause } = usePlayLoop(sceneEl, (dt) => {
	angle.value = (angle.value + SPIN * dt) % 360;
	elapsed.value += dt;
	return elapsed.value < MAX_TIME;
});

function reset() {
	pause();
	angle.value = 0;
	elapsed.value = 0;
}
</script>

<style module lang="scss">
.scene {
	width: 100%;
	height: auto;
}

.cam {
	fill: color-mix(in srgb, var(--MI_THEME-accent) 15%, transparent);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.5;
}

.hub {
	fill: var(--MI_THEME-fg);
}

.stem {
	stroke: var(--MI_THEME-fg);
	stroke-width: 3;
	opacity: 0.6;
}

.roller {
	fill: var(--MI_THEME-panel);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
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

.warn {
	color: var(--MI_THEME-warn);
}
</style>
