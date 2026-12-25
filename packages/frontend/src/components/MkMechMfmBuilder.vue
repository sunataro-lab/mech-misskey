<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工房の MFM の組み立て器（Mech-Misskey で追加）。数の引数だけの MFM は値ごとの欄で、式や組を取る MFM は見本の文字を直す欄で組み立てる -->
<template>
<div class="_gaps_s">
	<div v-if="form != null" :class="$style.fields">
		<MkInput v-for="(k, i) in form.keys" :key="k.key" v-model="values[i]" type="number" :class="$style.field" :step="stepOfValue(k.value)">
			<template #label><code>{{ k.key }}</code></template>
		</MkInput>
	</div>
	<MkTextarea v-else v-model="raw" code>
		<template #label>{{ i18n.ts._mech._lab.builderEdit }}</template>
		<template #caption>
			<span v-if="overLength > 0" :class="$style.over">{{ i18n.tsx._mech._lab.builderTooLong({ max: BUILDER_MAX_LENGTH.toString(), n: overLength.toString() }) }}</span>
			<template v-else>{{ i18n.tsx._mech._lab.builderEditHint({ max: BUILDER_MAX_LENGTH.toString() }) }}</template>
		</template>
	</MkTextarea>
	<div :class="$style.codeRow">
		<code :class="$style.code">{{ text }}</code>
	</div>
	<div :class="$style.preview">
		<Mfm :key="shown" :text="shown"/>
	</div>
	<div :class="$style.buttons">
		<MkButton small rounded @click="copyToClipboard(text)"><i class="ti ti-copy"></i> {{ i18n.ts._mech._lab.copy }}</MkButton>
		<MkButton v-if="savable" small rounded :wait="saving" @click="savePng"><i class="ti ti-photo-down"></i> {{ i18n.ts._mech._figure.savePng }}</MkButton>
		<MkButton v-if="$i != null" small rounded @click="note"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._lab.builderNote }}</MkButton>
		<MkButton small rounded @click="reset"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._lab.builderReset }}</MkButton>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import MkInput from '@/components/MkInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkButton from '@/components/MkButton.vue';
import { builderForm, buildMfm } from '@/utility/mech-mfm-catalog.js';
import type { MfmCatalogEntry } from '@/utility/mech-mfm-catalog.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { isSavableFigure, saveFigureAsPng } from '@/utility/mech-figure-save.js';
import { stepOfValue } from '@/utility/number-step.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

/** 見本の文字を直す欄の長さの上限（これを超えた分は使わない） */
const BUILDER_MAX_LENGTH = 500;

const props = defineProps<{
	entry: MfmCatalogEntry;
}>();

const form = builderForm(props.entry);
const values = ref<(number | null)[]>(form?.keys.map(k => k.value) ?? []);
const raw = ref<string | null>(props.entry.example);

/** 上限を超えて使わなかった字の数 */
const overLength = computed(() => Math.max(0, (raw.value ?? '').length - BUILDER_MAX_LENGTH));

const text = computed(() => {
	if (form == null) return (raw.value ?? '').slice(0, BUILDER_MAX_LENGTH);
	// 空や数でない欄は見本の値のまま（描けない文字を作らない）
	return buildMfm(props.entry.name, {
		word: form.word,
		keys: form.keys.map((k, i) => {
			const v = values.value[i];
			return { key: k.key, value: typeof v === 'number' && Number.isFinite(v) ? v : k.value };
		}),
	});
});

// 描くのは入力が 300 ms 止まってから（1 文字ごとに MFM を作り直して計算し直さない）
const PREVIEW_DELAY = 300;
const shown = ref(text.value);
let timer: number | null = null;
watch(text, (t) => {
	if (timer != null) window.clearTimeout(timer);
	timer = window.setTimeout(() => {
		timer = null;
		shown.value = t;
	}, PREVIEW_DELAY);
});
onUnmounted(() => {
	if (timer != null) window.clearTimeout(timer);
});

/** いま描いている図を画像にできるか */
const savable = computed(() => isSavableFigure(shown.value));
const saving = ref(false);

async function savePng() {
	if (saving.value) return;
	saving.value = true;
	try {
		await saveFigureAsPng(shown.value);
	} finally {
		saving.value = false;
	}
}

function reset() {
	values.value = form?.keys.map(k => k.value) ?? [];
	raw.value = props.entry.example;
}

function note() {
	os.post({ initialText: text.value, instant: true });
}
</script>

<style module lang="scss">
.fields {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
	gap: 8px;
}

.field {
	min-width: 0;
}

.over {
	color: var(--MI_THEME-warn);
}

.codeRow {
	overflow-x: auto;
}

.code {
	font-size: 85%;
	white-space: pre-wrap;
	word-break: break-all;
}

.preview {
	overflow-x: auto;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}
</style>
