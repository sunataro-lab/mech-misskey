<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 3 次元 CAE の結果の見方（色で見る量・変形の倍率・断面）と、数と注意（Mech-Misskey で追加） -->
<template>
<div :class="$style.root">
	<div :class="$style.row" role="group" :aria-label="i18n.ts._mech._viewSwitch">
		<button class="_button" :class="[$style.chip, !shown ? $style.active : null]" type="button" :aria-pressed="!shown" data-act="setup" @click="shown = false">{{ i18n.ts._mech._cae3._result.setup }}</button>
		<button v-for="q in CAE3_QUANTITIES" :key="q" class="_button" :class="[$style.chip, shown && quantity === q ? $style.active : null]" type="button" :aria-pressed="shown && quantity === q" :data-quantity="q" @click="quantity = q; shown = true">{{ i18n.ts._mech._cae3._result.quantity[q] }}</button>
	</div>
	<template v-if="shown">
		<div :class="$style.row">
			<span :class="$style.label">{{ i18n.ts._mech._cae3._result.scale }}</span>
			<button v-for="s in SCALES" :key="s" class="_button" :class="[$style.chip, scale === s && !cut ? $style.active : null]" type="button" :aria-pressed="scale === s && !cut" :disabled="cut" @click="scale = s">{{ scaleName(s) }}</button>
		</div>
		<div :class="$style.row">
			<MkSwitch v-model="cut">{{ i18n.ts._mech._cae3._result.cut }}</MkSwitch>
			<template v-if="cut">
				<span role="group" :class="$style.row" :aria-label="i18n.ts._mech._cae3._result.cutAxis">
					<button v-for="(name, i) in AXES" :key="name" class="_button" :class="[$style.chip, cutAxis === i ? $style.active : null]" type="button" :aria-pressed="cutAxis === i" @click="cutAxis = i">{{ name }}</button>
				</span>
				<button class="_button" :class="$style.chip" type="button" @click="cutFlip = !cutFlip"><i class="ti ti-arrows-exchange"></i> {{ i18n.ts._mech._cae3._result.cutFlip }}</button>
			</template>
		</div>
		<template v-if="cut">
			<label :class="$style.slider">
				<span>{{ i18n.tsx._mech._cae3._result.cutAt({ axis: AXES[cutAxis], at: fmt(cutMm, 3) }) }}<template v-if="cutMax != null">{{ i18n.ts._mech._punct.sep }}{{ i18n.tsx._mech._cae3._result.cutMax({ value: `${fmt(cutMax, 3)} ${UNITS[quantity]}` }) }}</template></span>
				<input v-model.number="cutAt" type="range" min="0.01" max="0.99" step="0.01"/>
			</label>
			<div :class="$style.note">{{ i18n.ts._mech._cae3._result.cutNote }}</div>
		</template>
	</template>

	<div v-if="partial" :class="$style.note" role="status">{{ i18n.ts._mech._cae3._result.partial }}</div>
	<div v-else-if="result.stop != null" :class="$style.warn" role="status"><i class="ti ti-alert-triangle"></i> {{ cae3StopText(result.stop) }}</div>
	<div v-if="result.reduced != null" :class="$style.warn"><i class="ti ti-info-circle"></i> {{ i18n.tsx._mech._cae3._result.reduced({ asked: number(asked), used: number(result.reduced) }) }}</div>
	<div v-if="s.imbalance > IMBALANCE_LIMIT" :class="$style.warn" role="alert"><i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._cae3._result.imbalance({ p: fmt(100 * s.imbalance, 2) }) }}</div>

	<dl :class="$style.values">
		<div v-for="q in CAE3_QUANTITIES" :key="q">
			<dt>{{ i18n.ts._mech._cae3._result.max[q] }}</dt>
			<dd><b>{{ fmt(s.max[q].value, 3) }} {{ UNITS[q] }}</b> <span :class="$style.sub">{{ pointText(s.max[q].at) }} mm</span></dd>
		</div>
	</dl>
	<div>{{ i18n.ts._mech._cae3._result.estimate }}</div>
	<div :class="$style.note">{{ i18n.ts._mech._cae3._result.peakNote }}</div>
	<dl :class="$style.values">
		<div>
			<dt>{{ i18n.ts._mech._cae3._result.load }}</dt>
			<dd>{{ pointText(s.load, s.applied) }} N</dd>
		</div>
		<div>
			<dt>{{ i18n.ts._mech._cae3._result.reaction }}</dt>
			<dd>{{ pointText(reaction, s.applied) }} N</dd>
		</div>
		<div>
			<dt>{{ i18n.ts._mech._cae3._result.balance }}</dt>
			<dd>{{ fmt(100 * s.imbalance, 2) }} %</dd>
		</div>
	</dl>

	<div v-if="result.coarse != null && result.coarse.cells > CAE3_LIMITS.coarseClose * s.cells" :class="$style.warn"><i class="ti ti-info-circle"></i> {{ i18n.tsx._mech._cae3._result.noCompare({ coarse: number(result.coarse.cells), fine: number(s.cells) }) }}</div>
	<template v-else-if="result.coarse != null">
		<div :class="$style.scroll">
			<table :class="$style.table">
				<caption>{{ i18n.tsx._mech._cae3._result.compare({ coarse: number(result.coarse.cells), fine: number(s.cells) }) }}</caption>
				<thead>
					<tr><th scope="col"></th><th scope="col">{{ i18n.ts._mech._cae3._result.coarse }}</th><th scope="col">{{ i18n.ts._mech._cae3._result.fine }}</th><th scope="col">{{ i18n.ts._mech._cae3._result.change }}</th></tr>
				</thead>
				<tbody>
					<tr v-for="q in CAE3_QUANTITIES" :key="q">
						<th scope="row">{{ i18n.ts._mech._cae3._result.max[q] }}</th>
						<td>{{ fmt(result.coarse[q], 3) }}</td>
						<td>{{ fmt(s.max[q].value, 3) }}</td>
						<td>{{ fmt(100 * result.coarse.change[q], 2) }} %</td>
					</tr>
				</tbody>
			</table>
		</div>
		<div :class="$style.note">{{ i18n.ts._mech._cae3._result.compareNote }}</div>
	</template>
	<div v-if="s.weak" :class="$style.warn"><i class="ti ti-info-circle"></i> {{ i18n.ts._mech._cae3._result.weak }}</div>
	<div v-if="s.singular != null" :class="$style.warn"><i class="ti ti-info-circle"></i> {{ s.singular === 'sharp' ? i18n.ts._mech._cae3._result.sharp : i18n.ts._mech._cae3._result.edge }}</div>
	<div v-if="s.thin != null" :class="$style.warn"><i class="ti ti-info-circle"></i> {{ i18n.tsx._mech._cae3._result.thin({ at: pointText(s.thin.at) }) }}</div>
	<div v-if="s.gap != null" :class="$style.warn"><i class="ti ti-info-circle"></i> {{ i18n.tsx._mech._cae3._result.gap({ at: pointText(s.gap.at) }) }}</div>
	<div :class="$style.note">{{ i18n.tsx._mech._cae3._result.mesh({ cells: number(s.cells), nodes: number(s.nodes), size: fmt(Math.max(...s.size), 3) }) }}</div>
	<div :class="$style.note">{{ i18n.ts._mech._cae3._result.note }}</div>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { CAE3_QUANTITIES } from '@/utility/cae3/model.js';
import type { Cae3Quantity } from '@/utility/cae3/model.js';
import type { Cae3Success } from '@/utility/cae3/run.js';
import type { Vec3 } from '@/utility/cae3/shape.js';
import { cae3StopText, pointText } from '@/utility/cae3/text.js';
import { fmt } from '@/utility/mech-expr.js';
import number from '@/filters/number.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	result: Cae3Success;
	/** 解いたときに頼んだ、要素の数のめやす */
	asked: number;
	/** 細かい格子を計算している途中の、粗い格子の結果 */
	partial: boolean;
	/** 自動で決めた変形の倍率 */
	autoScale: number;
	/** 断面の位置 [mm] と、断面の最大の値 */
	cutMm: number;
	cutMax: number | null;
}>();

/** 結果の色を見せるか（false なら、形と条件） */
const shown = defineModel<boolean>('shown', { required: true });
const quantity = defineModel<Cae3Quantity>('quantity', { required: true });
/** 変形の見せ方。none = 変形の前、real = そのまま、auto = 見やすい倍率 */
const scale = defineModel<'none' | 'real' | 'auto'>('scale', { required: true });
const cut = defineModel<boolean>('cut', { required: true });
/** 断面に垂直な軸（0・1・2 = x・y・z） */
const cutAxis = defineModel<number>('cutAxis', { required: true });
/** 断面の位置（形の端から端までを 0〜1） */
const cutAt = defineModel<number>('cutAt', { required: true });
/** 手前と奥の、どちらを取り除くか */
const cutFlip = defineModel<boolean>('cutFlip', { required: true });

const SCALES = ['none', 'real', 'auto'] as const;
const AXES = ['x', 'y', 'z'] as const;
const UNITS: Record<Cae3Quantity, string> = { mises: 'MPa', principal: 'MPa', disp: 'mm' };
/** 反力と荷重の差がこれを超えたら注意を出す */
const IMBALANCE_LIMIT = 1e-3;

const s = computed(() => props.result.solution);
const reaction = computed(() => [0, 1, 2].map(d => s.value.reactions.reduce((sum, r) => sum + r[d], 0)) as Vec3);

function scaleName(k: typeof SCALES[number]): string {
	return k === 'auto' ? i18n.tsx._mech._cae3._result.scaleAuto({ n: fmt(props.autoScale, 2) }) : k === 'real' ? i18n.ts._mech._cae3._result.scaleReal : i18n.ts._mech._cae3._result.scaleNone;
}
</script>

<style lang="scss" module>
.root {
	display: flex;
	flex-direction: column;
	gap: 8px;
	font-size: 90%;
}

.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.label {
	opacity: 0.8;
}

.chip {
	padding: 5px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;

	&:disabled {
		opacity: 0.5;
	}
}

.active {
	background: var(--MI_THEME-accentedBg);
	border-color: var(--MI_THEME-accent);
}

.slider {
	display: flex;
	flex-direction: column;
	gap: 4px;

	> input {
		width: 100%;
		accent-color: var(--MI_THEME-accent);
	}
}

.note {
	font-size: 90%;
	opacity: 0.75;
}

.warn {
	padding: 6px 10px;
	border-radius: 6px;
	background: var(--MI_THEME-infoWarnBg);
	color: var(--MI_THEME-infoWarnFg);
}

.values {
	display: flex;
	flex-direction: column;
	gap: 4px;
	margin: 0;

	> div {
		display: flex;
		flex-wrap: wrap;
		gap: 0 10px;
	}

	dt {
		min-width: 11em;
		opacity: 0.8;
	}

	dd {
		margin: 0;
	}
}

.sub {
	opacity: 0.7;
}

.scroll {
	overflow-x: auto;
}

.table {
	border-collapse: collapse;

	caption {
		text-align: left;
		opacity: 0.8;
		padding-bottom: 4px;
	}

	th,
	td {
		padding: 3px 10px 3px 0;
		border-bottom: solid 1px var(--MI_THEME-divider);
		text-align: right;
		font-weight: normal;
	}

	th:first-child {
		text-align: left;
	}
}
</style>
