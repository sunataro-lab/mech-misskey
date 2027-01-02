<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- お題を選ぶ欄と、条件の一覧（/mech-rocket。Mech-Misskey で追加） -->
<template>
<div class="_panel _gaps_m" :class="$style.panel">
	<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-target"></i> {{ i18n.ts._mech._modelRocket.missions }}</div>
	<div :class="$style.chips" role="group" :aria-label="i18n.ts._mech._modelRocket.missions">
		<button
			class="_button" type="button" :class="[$style.chip, mission == null ? $style.chipOn : null]" :disabled="disabled" :aria-pressed="mission == null"
			@keydown.enter.stop @click="emit('choose', null)"
		>{{ i18n.ts._mech._modelRocket.free }}</button>
		<button
			v-for="(m, i) in ROCKET_MISSIONS" :key="m.key"
			class="_button" type="button" :class="[$style.chip, mission === i ? $style.chipOn : null]" :disabled="disabled" :aria-pressed="mission === i"
			@keydown.enter.stop @click="emit('choose', i)"
		>
			{{ i + 1 }}. {{ i18n.ts._mech._modelRocket._mission[m.key] }}
			<span v-if="starred.includes(m.key)" :class="$style.star" role="img" :aria-label="i18n.ts._mech._modelRocket.starred">★</span>
			<i v-else-if="solved.includes(m.key)" class="ti ti-check" role="img" :aria-label="i18n.ts._mech._modelRocket.solved"></i>
		</button>
	</div>
	<template v-if="current != null">
		<ul :class="$style.rules">
			<li v-for="(r, i) in current.rules" :key="i" :class="marks == null ? null : marks.rules[i].ok ? $style.ok : $style.bad">
				<i v-if="marks != null" :class="marks.rules[i].ok ? 'ti ti-check' : 'ti ti-x'" role="img" :aria-label="marks.rules[i].ok ? i18n.ts._mech._modelRocket.ruleOk : i18n.ts._mech._modelRocket.ruleBad"></i>
				<i v-else class="ti ti-point"></i>
				{{ ruleText(r) }}
			</li>
			<li :class="$style.star">★ {{ ruleText(current.star) }}</li>
		</ul>
	</template>
	<div v-else :class="$style.note">{{ i18n.ts._mech._modelRocket.freeNote }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { MissionResult, MissionRule } from '@/utility/model-rocket-missions.js';
import { ROCKET_MISSIONS } from '@/utility/model-rocket-missions.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** ROCKET_MISSIONS の位置。null は自由に飛ばす */
	mission: number | null;
	/** 直前の打ち上げの判定（まだなら null） */
	marks: MissionResult | null;
	solved: readonly string[];
	starred: readonly string[];
	disabled?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'choose', mission: number | null): void;
}>();

const current = computed(() => props.mission == null ? null : ROCKET_MISSIONS[props.mission] ?? null);

function ruleText(r: MissionRule): string {
	switch (r.kind) {
		case 'engine': return i18n.tsx._mech._modelRocket._rule.engine({ v: r.engine });
		case 'marginMin': return i18n.tsx._mech._modelRocket._rule.marginMin({ v: r.min });
		case 'marginRange': return i18n.tsx._mech._modelRocket._rule.marginRange({ min: r.min, max: r.max });
		case 'heightMin': return i18n.tsx._mech._modelRocket._rule.heightMin({ v: r.min });
		case 'heightNear': return i18n.tsx._mech._modelRocket._rule.heightNear({ v: r.target, d: r.within });
		case 'landNear': return i18n.tsx._mech._modelRocket._rule.landNear({ v: r.target, d: r.within });
		case 'ejectMax': return i18n.tsx._mech._modelRocket._rule.ejectMax({ v: r.max });
		case 'diameterMin': return i18n.tsx._mech._modelRocket._rule.diameterMin({ v: r.min });
		case 'ballastMin': return i18n.tsx._mech._modelRocket._rule.ballastMin({ v: r.min });
		case 'tiltMin': return i18n.tsx._mech._modelRocket._rule.tiltMin({ v: r.min });
		case 'cdEstimate': return i18n.ts._mech._modelRocket._rule.cdEstimate;
		case 'safe': return i18n.ts._mech._modelRocket._rule.safe;
	}
}
</script>

<style module lang="scss">
.panel {
	padding: 16px;
	border-radius: 16px;
}

.subtitle {
	font-weight: bold;
}

.chips {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.chip {
	padding: 6px 14px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);

	&:disabled {
		opacity: 0.6;
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.chipOn {
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	font-weight: bold;
}

.rules {
	margin: 0;
	padding: 0;
	list-style: none;
}

.ok {
	color: var(--MI_THEME-success);
}

.bad {
	color: var(--MI_THEME-error);
}

.star {
	color: color-mix(in srgb, #e09a00 75%, var(--MI_THEME-fg));
}

.note {
	font-size: 85%;
	opacity: 0.75;
}
</style>
