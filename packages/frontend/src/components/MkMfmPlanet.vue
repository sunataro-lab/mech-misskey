<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[planet Zs=24 Zr=72 N=3 fix=ring in=sun n=1000]: 遊星歯車の速度比と回転数（押して回す）（Mech-Misskey で追加。mech.11） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="planet" :pendingHeight="input != null ? 520 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._planet.title : ''">
	<template v-if="input != null && view.sp != null">
		<svg ref="sceneEl" :class="$style.scene" :viewBox="`0 0 ${W} ${W}`" role="img" :aria-label="i18n.tsx._mech._planet.sceneLabel({ n: input.N })">
			<circle :class="[$style.gear, input.fix === 'ring' ? $style.fixed : undefined]" :cx="C" :cy="C" :r="k * input.Zr / 2"/>
			<line :class="$style.mark" :x1="C" :y1="C" :x2="C + k * input.Zr / 2 * Math.cos(angles.ring)" :y2="C - k * input.Zr / 2 * Math.sin(angles.ring)"/>
			<line v-for="i in input.N" :key="`c${i}`" :class="[$style.carrier, input.fix === 'carrier' ? $style.fixed : undefined]" :x1="C" :y1="C" :x2="planetCenter(i - 1)[0]" :y2="planetCenter(i - 1)[1]"/>
			<g v-for="i in input.N" :key="`p${i}`">
				<circle :class="$style.planet" :cx="planetCenter(i - 1)[0]" :cy="planetCenter(i - 1)[1]" :r="k * input.Zp / 2"/>
				<line :class="$style.mark" :x1="planetCenter(i - 1)[0]" :y1="planetCenter(i - 1)[1]" :x2="planetCenter(i - 1)[0] + k * input.Zp / 2 * Math.cos(angles.planet)" :y2="planetCenter(i - 1)[1] - k * input.Zp / 2 * Math.sin(angles.planet)"/>
			</g>
			<circle :class="[$style.sun, input.fix === 'sun' ? $style.fixed : undefined]" :cx="C" :cy="C" :r="k * input.Zs / 2"/>
			<line :class="$style.mark" :x1="C" :y1="C" :x2="C + k * input.Zs / 2 * Math.cos(angles.sun)" :y2="C - k * input.Zs / 2 * Math.sin(angles.sun)"/>
		</svg>
		<MkMfmPlayBar :playing="playing" :disabled="elapsed >= MAX_TIME" @toggle="toggle" @reset="reset"/>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._planet.ratio }} i = {{ fmt(view.ratio, 4) }}{{ i18n.ts._mech._punct.open }}{{ member(input.inp) }} → {{ member(view.out) }}{{ i18n.ts._mech._punct.sep }}{{ member(input.fix) }} {{ i18n.ts._mech._planet.fixed }}{{ i18n.ts._mech._punct.close }}</b></span>
			<span>{{ member('sun') }} {{ fmt(view.sp.sun) }}{{ i18n.ts._mech._punct.sep }}{{ member('ring') }} {{ fmt(view.sp.ring) }}{{ i18n.ts._mech._punct.sep }}{{ member('carrier') }} {{ fmt(view.sp.carrier) }} rpm</span>
			<span>{{ member('planet') }} {{ fmt(view.sp.planet) }} rpm{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._planet.relative }} {{ fmt(view.sp.planetRel) }} rpm{{ i18n.ts._mech._punct.close }}</span>
			<span v-if="!view.checks.coaxial" :class="$style.warn">{{ i18n.tsx._mech._planet.notCoaxial({ zr: input.Zs + 2 * input.Zp }) }}</span>
			<span v-if="!view.checks.assembly" :class="$style.warn">{{ i18n.ts._mech._planet.notAssembly }}</span>
			<span v-if="!view.checks.adjacency" :class="$style.warn">{{ i18n.ts._mech._planet.notAdjacent }}</span>
		</span>
		<table :class="$style.table">
			<thead>
				<tr><th>{{ i18n.ts._mech._planet.fixed }}</th><th>{{ i18n.ts._mech._planet.input }}</th><th>{{ i18n.ts._mech._planet.output }}</th><th>i</th></tr>
			</thead>
			<tbody>
				<tr v-for="row in view.table" :key="`${row.fix}-${row.inp}`" :class="row.fix === input.fix && row.inp === input.inp ? $style.current : undefined">
					<td>{{ member(row.fix) }}</td><td>{{ member(row.inp) }}</td><td>{{ member(row.out) }}</td><td>{{ fmt(1 / row.ratio, 4) }}</td>
				</tr>
			</tbody>
		</table>
		<span :class="$style.note">{{ i18n.ts._mech._planet.legend }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref, useTemplateRef } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlayBar from '@/components/MkMfmPlayBar.vue';
import { outputMember, parsePlanet, planetChecks, planetRatio, planetSpeeds, planetTable } from '@/utility/planet.js';
import type { PlanetMember } from '@/utility/planet.js';
import { usePlayLoop } from '@/utility/mech-anim.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（Zs= Zr= Zp= N= fix= in= n=） */
	source: string;
}>();

const W = 260;
const C = W / 2;
/** いちばん速い部材を 1 秒に何回転で見せるか（本当の回転数より遅く見せる） */
const SHOW_REV = 0.25;
const MAX_TIME = 60;

const seen = ref(false);
const input = parsePlanet(props.source);
const elapsed = ref(0);
const angles = ref({ sun: 0, ring: 0, carrier: 0, planet: 0 });

/** 歯数 1 あたりの図の長さ（内歯車が収まるように） */
const k = input != null ? (W / 2 - 6) / Math.max(input.Zr / 2, (input.Zs + 2 * input.Zp) / 2) : 1;

const view = computed(() => {
	if (input == null) return { error: i18n.ts._mech._planet.invalid, sp: null };
	if (!seen.value) return { error: null, sp: null };
	const sp = planetSpeeds(input.Zs, input.Zr, input.Zp, input.fix, input.inp, input.n);
	return {
		error: null,
		sp,
		out: outputMember(input.fix, input.inp),
		// 入力 ÷ 出力。回転数 n に依らない（n = 0 でも出す）
		ratio: 1 / planetRatio(input.Zs, input.Zr, input.fix, input.inp),
		checks: planetChecks(input.Zs, input.Zr, input.Zp, input.N),
		table: planetTable(input.Zs, input.Zr),
	};
});

function member(m: PlanetMember | 'planet'): string {
	return i18n.ts._mech._planet._member[m];
}

function planetCenter(i: number): [number, number] {
	if (input == null) return [C, C];
	const a = angles.value.carrier + 2 * Math.PI * i / input.N;
	const r = k * (input.Zs + input.Zp) / 2;
	return [C + r * Math.cos(a), C - r * Math.sin(a)];
}

const sceneEl = useTemplateRef('sceneEl');
const { playing, toggle, pause } = usePlayLoop(sceneEl, (dt) => {
	const sp = view.value.sp;
	if (sp == null) return false;
	const fastest = Math.max(Math.abs(sp.sun), Math.abs(sp.ring), Math.abs(sp.carrier), Math.abs(sp.planet));
	if (fastest === 0) return false;
	// 回転数の比はそのままに、見せる速さだけ落とす
	const f = 2 * Math.PI * SHOW_REV / fastest * dt;
	const a = angles.value;
	angles.value = {
		sun: (a.sun + sp.sun * f) % (2 * Math.PI),
		ring: (a.ring + sp.ring * f) % (2 * Math.PI),
		carrier: (a.carrier + sp.carrier * f) % (2 * Math.PI),
		planet: (a.planet + sp.planet * f) % (2 * Math.PI),
	};
	elapsed.value += dt;
	return elapsed.value < MAX_TIME;
});

function reset() {
	pause();
	angles.value = { sun: 0, ring: 0, carrier: 0, planet: 0 };
	elapsed.value = 0;
}
</script>

<style module lang="scss">
.scene {
	width: 100%;
	max-width: 320px;
	height: auto;
	display: block;
	margin: 0 auto;
}

.gear {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 2;
	opacity: 0.7;
}

.sun {
	fill: color-mix(in srgb, var(--MI_THEME-accent) 25%, transparent);
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.5;
}

.planet {
	fill: color-mix(in srgb, var(--MI_THEME-fg) 8%, transparent);
	stroke: var(--MI_THEME-fg);
	stroke-width: 1.5;
}

.carrier {
	stroke: var(--MI_THEME-fg);
	stroke-width: 4;
	stroke-linecap: round;
	opacity: 0.35;
}

.fixed {
	stroke-dasharray: 2 2;
}

.mark {
	stroke: var(--MI_THEME-fg);
	stroke-width: 1;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.table {
	font-size: 80%;
	border-collapse: collapse;
	margin-top: 4px;

	th, td {
		padding: 1px 8px;
		text-align: right;
	}

	th:not(:last-child), td:not(:last-child) {
		text-align: left;
	}
}

.current {
	font-weight: bold;
}

.note {
	font-size: 80%;
	opacity: 0.7;
}

.warn {
	color: var(--MI_THEME-warn);
}
</style>
