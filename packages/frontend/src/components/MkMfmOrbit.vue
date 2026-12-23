<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[orbit r1=6678 r2=42164]: 円軌道・楕円軌道と、ホーマン遷移の Δv と所要時間（Mech-Misskey で追加。mech.7） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="orbit" :pendingHeight="input != null ? 330 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="input != null && view.scale > 0">
		<svg :class="$style.scene" :viewBox="`${-S} ${-S} ${2 * S} ${2 * S}`" role="img" :aria-label="i18n.ts._mech._orbit.scene">
			<circle :class="$style.body" cx="0" cy="0" :r="Math.max(1.5, body.R * view.scale)"/>
			<template v-if="view.h != null">
				<circle :class="$style.orbit" cx="0" cy="0" :r="r1 * view.scale"/>
				<circle :class="$style.orbit" cx="0" cy="0" :r="r2 * view.scale"/>
				<path :class="$style.transfer" :d="view.transfer"/>
				<circle :class="$style.burn" :cx="r1 * view.scale" cy="0" r="3"/>
				<circle :class="$style.burn" :cx="-r2 * view.scale" cy="0" r="3"/>
			</template>
			<template v-else-if="view.el != null">
				<ellipse :class="$style.orbit" :cx="-(view.el.a - rp) * view.scale" cy="0" :rx="view.el.a * view.scale" :ry="view.el.a * Math.sqrt(1 - view.el.e ** 2) * view.scale"/>
				<circle :class="$style.burn" :cx="rp * view.scale" cy="0" r="3"/>
			</template>
		</svg>
		<MkMfmKnob v-model="r2" :label="input.kind === 'hohmann' ? 'r₂' : 'rₐ'" :min="knobMin" :max="knobMax" unit="km"/>
		<span :class="$style.info">
			<template v-if="view.h != null">
				<span><b>Δv₁ = {{ fmt(view.h.dv1) }} km/s</b>{{ i18n.ts._mech._punct.sep }}<b>Δv₂ = {{ fmt(view.h.dv2) }} km/s</b>{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._orbit.total }} {{ fmt(view.h.dv1 + view.h.dv2) }} km/s{{ i18n.ts._mech._punct.close }}</span>
				<span>{{ i18n.ts._mech._orbit.tof }}: {{ duration(view.h.tof) }}</span>
				<span>v₁ = {{ fmt(view.h.v1) }} km/s{{ i18n.ts._mech._punct.sep }}v₂ = {{ fmt(view.h.v2) }} km/s{{ i18n.ts._mech._punct.sep }}e = {{ fmt(view.h.e) }}</span>
			</template>
			<template v-else-if="view.el != null">
				<span>{{ i18n.ts._mech._orbit.period }}: <b>{{ duration(view.el.period) }}</b>{{ i18n.ts._mech._punct.sep }}e = {{ fmt(view.el.e) }}</span>
				<span>v_p = {{ fmt(view.el.vp) }} km/s{{ i18n.ts._mech._punct.sep }}v_a = {{ fmt(view.el.va) }} km/s</span>
			</template>
			<span :class="$style.note">{{ i18n.ts._mech._orbit.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { BODIES, ORBIT_MAX_R, ellipse, hohmann, parseOrbit } from '@/utility/aerospace.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（r1= r2= か h1= h2=、rp= ra= か hp= ha=、body=） */
	source: string;
}>();

/** 描く範囲（viewBox の半分） */
const S = 100;

const seen = ref(false);
const input = parseOrbit(props.source);
const body = BODIES[input?.body ?? 'earth'];
const r1 = input == null ? 0 : input.kind === 'hohmann' ? input.r1 : 0;
const rp = input == null ? 0 : input.kind === 'ellipse' ? input.rp : 0;
// つまみは外側の半径（ホーマン遷移なら r2、楕円なら遠点）
const outer = input == null ? body.R * 2 : input.kind === 'hohmann' ? input.r2 : input.ra;
const knobMin = Math.min(outer, input?.kind === 'ellipse' ? rp : body.R * 1.02);
const knobMax = Math.min(ORBIT_MAX_R, Math.max(outer * 2, (input?.kind === 'hohmann' ? input.r1 : rp) * 2));
const r2 = ref(outer);

function duration(s: number): string {
	if (s < 2 * 3600) return `${fmt(s / 60)} min`;
	if (s < 3 * 86400) return `${fmt(s / 3600)} h`;
	return `${fmt(s / 86400)} d`;
}

const view = computed(() => {
	const none = { title: '', scale: 0, h: null, el: null, transfer: '' };
	if (input == null) return { ...none, error: i18n.ts._mech._orbit.invalid };
	const name = i18n.ts._mech._orbit[input.body];
	if (input.kind === 'hohmann') {
		const h = hohmann(body.mu, r1, r2.value);
		const scale = (S - 6) / Math.max(r1, r2.value);
		// 遷移の楕円の半周（r1 の点から、反対側の r2 の点まで）
		const a = h.a * scale;
		const b = Math.sqrt(r1 * r2.value) * scale;
		const transfer = `M ${r1 * scale} 0 A ${a} ${b} 0 0 0 ${-r2.value * scale} 0`;
		return { error: null, title: i18n.tsx._mech._orbit.titleHohmann({ body: name }), scale, h, el: null, transfer };
	}
	const ra = Math.max(rp, r2.value);
	const el = ellipse(body.mu, rp, ra);
	const scale = (S - 6) / ra;
	return { error: null, title: i18n.tsx._mech._orbit.titleEllipse({ body: name }), scale, h: null, el, transfer: '' };
});
</script>

<style module lang="scss">
.scene {
	display: block;
	width: 100%;
	max-width: 260px;
	margin: 0 auto;
}

.body {
	fill: var(--MI_THEME-accent);
	opacity: 0.6;
}

.orbit {
	fill: none;
	stroke: var(--MI_THEME-fg);
	stroke-width: 0.8;
	opacity: 0.6;
}

.transfer {
	fill: none;
	stroke: var(--MI_THEME-accent);
	stroke-width: 1.5;
	stroke-dasharray: 4 3;
}

.burn {
	fill: var(--MI_THEME-error);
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
