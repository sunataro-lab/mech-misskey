<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ステップ応答の数値（$[step] と $[pid] で使う。Mech-Misskey で追加） -->
<template>
<span :class="$style.info">
	<span :class="result.stability === 'stable' ? $style.ok : result.stability === 'marginal' ? $style.warn : $style.ng">{{ result.stability === 'stable' ? i18n.ts._mech._control.stable : result.stability === 'marginal' ? i18n.ts._mech._control.marginal : i18n.ts._mech._control.unstable }}</span>
	<template v-if="result.stable && result.finalValue != null">
		<span>{{ i18n.ts._mech._control.finalValue }}: {{ formatNumber(result.finalValue) }}</span>
		<span>{{ i18n.ts._mech._control.riseTime }}: {{ formatWithUnit(result.riseTime, ' s') }}</span>
		<span>{{ i18n.ts._mech._control.overshoot }}: {{ formatWithUnit(result.overshoot, '%') }}</span>
		<span>{{ i18n.ts._mech._control.settlingTime }}: {{ result.settlingTime == null ? i18n.ts._mech._control.notSettled : formatWithUnit(result.settlingTime, ' s') }}</span>
	</template>
	<span v-if="result.diverged">{{ i18n.ts._mech._control.diverged }}</span>
</span>
</template>

<script lang="ts" setup>
import type { StepResult } from '@/utility/control.js';
import { formatNumber } from '@/utility/control.js';
import { formatWithUnit } from '@/utility/control-view.js';
import { i18n } from '@/i18n.js';

defineProps<{
	result: StepResult;
}>();
</script>

<style module lang="scss">
.info {
	display: flex;
	flex-wrap: wrap;
	column-gap: 10px;
	font-size: 80%;
	opacity: 0.85;
}

.ok {
	color: var(--MI_THEME-success);
}

.ng {
	color: var(--MI_THEME-error);
}

.warn {
	color: var(--MI_THEME-warn);
}
</style>
