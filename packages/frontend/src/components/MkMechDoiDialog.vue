<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- DOI から文献の書誌を調べて、本文に入れる画面（Mech-Misskey で追加。2026.12.0-mech.9）。問い合わせるのは押したときだけ -->
<template>
<MkModalWindow
	ref="dialog"
	:width="520"
	:height="640"
	@close="close"
	@esc="close"
	@closed="emit('closed')"
>
	<template #header>{{ i18n.ts._mech._postTools.doi }}</template>
	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<div class="_gaps">
			<div class="_gaps_s">
				<MkInput v-model="input" autofocus :spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="10.1000/xyz123" :readonly="asking" @enter="onEnter">
					<template #label>DOI</template>
					<template #caption>
						<span v-if="input.trim() !== '' && doi == null" :class="$style.problem">{{ i18n.ts._mech._doi.invalid }}</span>
						<template v-else>{{ i18n.ts._mech._doi.inputHint }}</template>
					</template>
				</MkInput>
				<div class="_buttons">
					<MkButton v-if="asking" rounded @click="pressStop"><i class="ti ti-player-stop"></i> {{ i18n.ts._mech._figureAttach.stop }}</MkButton>
					<MkButton v-else-if="canAsk && !confirming" :primary="!editing" rounded :disabled="doi == null" @click="search"><i class="ti ti-search"></i> {{ i18n.ts._mech._doi.search }}</MkButton>
					<MkButton v-if="!editing && !asking" rounded @click="writeByHand"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._doi.byHand }}</MkButton>
				</div>
			</div>

			<div v-if="confirming" ref="confirmArea" class="_panel" :class="$style.confirm" role="group" tabindex="-1">
				<div>{{ i18n.tsx._mech._doi.consent({ hosts: doiHosts().join(i18n.ts._mech._punct.sep) }) }}</div>
				<ul :class="$style.sent">
					<li>DOI</li>
					<li>{{ i18n.ts._mech._doi.sentIp }}</li>
					<li>{{ i18n.ts._mech._doi.sentBrowser }}</li>
					<li>{{ i18n.tsx._mech._doi.sentOrigin({ host }) }}</li>
				</ul>
				<div :class="$style.sub">{{ i18n.ts._mech._doi.notSent }}</div>
				<div class="_buttons">
					<MkButton primary rounded @click="agree">{{ i18n.ts._mech._doi.ask }}</MkButton>
					<MkButton rounded @click="confirming = false">{{ i18n.ts.cancel }}</MkButton>
				</div>
			</div>

			<div role="status">
				<MkLoading v-if="asking" :em="true"/>
				<MkInfo v-else-if="error != null" warn>{{ errorText(error) }} {{ i18n.ts._mech._doi.fallback }}</MkInfo>
			</div>

			<template v-if="editing">
				<div class="_gaps_s">
					<MkInput v-model="reference.authors"><template #label>{{ i18n.ts._mech._doi.authors }}</template></MkInput>
					<MkInput v-model="reference.title"><template #label>{{ i18n.ts._mech._doi.title }}</template></MkInput>
					<MkInput v-model="reference.journal"><template #label>{{ i18n.ts._mech._doi.journal }}</template></MkInput>
					<div :class="$style.numbers">
						<MkInput v-model="reference.volume"><template #label>{{ i18n.ts._mech._doi.volume }}</template></MkInput>
						<MkInput v-model="reference.issue"><template #label>{{ i18n.ts._mech._doi.issue }}</template></MkInput>
						<MkInput v-model="reference.pages"><template #label>{{ i18n.ts._mech._doi.pages }}</template></MkInput>
						<MkInput v-model="reference.year"><template #label>{{ i18n.ts._mech._doi.year }}</template></MkInput>
					</div>
				</div>
				<div v-if="result !== ''">
					<div :class="$style.label">{{ i18n.ts.preview }}</div>
					<div class="_panel _selectable" :class="$style.preview">{{ previewText }}</div>
				</div>
			</template>
		</div>
	</div>
	<template #footer>
		<div :class="$style.footer">
			<MkButton primary rounded :disabled="!insertable" @click="ok"><i class="ti ti-check"></i> {{ linkOnly ? i18n.ts._mech._doi.insertLink : i18n.ts._mech._postTools.insert }}</MkButton>
		</div>
	</template>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import { host } from '@@/js/config.js';
import type { DoiError, Reference } from '@/utility/doi.js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkInput from '@/components/MkInput.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import { DOI_SOURCES, EMPTY_REFERENCE, doiHosts, doiUrl, formatReference, hasDoiConsent, lookupDoi, parseDoi, plainSafe, referenceMfm, saveDoiConsent } from '@/utility/doi.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 本文で選んでいた文。DOI なら、はじめから入れておく */
	initial: string;
}>();

const emit = defineEmits<{
	(ev: 'done', mfm: string): void;
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');
const confirmArea = useTemplateRef('confirmArea');

const canAsk = DOI_SOURCES.length > 0;
const input = ref(parseDoi(props.initial) != null ? props.initial.trim() : '');
const doi = computed(() => parseDoi(input.value));
const confirming = ref(false);
const asking = ref(false);
const error = ref<DoiError | null>(null);
/** 書誌の欄を出しているか */
const editing = ref(!canAsk);
const reference = ref<Reference>({ ...EMPTY_REFERENCE });
/** いまの書誌を調べた DOI。手で書いたものは null */
let found: string | null = null;
let abort: AbortController | null = null;
/** 調べるボタンの二重押しの 2 回目が、同じ場所に出る「中止」に当たらないようにする時間 [ms] */
const STOP_GUARD = 500;
let askedAt = 0;

const result = computed(() => referenceMfm(reference.value, doi.value));
const previewText = computed(() => {
	const text = plainSafe(formatReference(reference.value));
	return doi.value == null ? referenceMfm(reference.value, null).replace(/<\/?plain>/g, '') : `${text} doi: ${doiUrl(doi.value)}`.trim();
});
const linkOnly = computed(() => doi.value != null && Object.values(reference.value).every(v => v.trim() === ''));
const insertable = computed(() => !asking.value && result.value !== '' && (input.value.trim() === '' || doi.value != null));

function errorText(code: DoiError): string {
	switch (code) {
		case 'notFound': return i18n.ts._mech._doi.notFound;
		case 'wait': return i18n.ts._mech._doi.wait;
		case 'timeout': return i18n.ts._mech._doi.timeout;
		case 'tooLarge': return i18n.ts._mech._doi.tooLarge;
		case 'unreadable': return i18n.ts._mech._doi.unreadable;
		case 'busy': return i18n.ts._mech._doi.busy;
		case 'unreachable':
		case 'aborted': return i18n.ts._mech._doi.unreachable;
	}
}

// 別の DOI に変えたら、前の DOI の書誌を残さない（文とリンクが食い違う）
watch(doi, (now) => {
	confirming.value = false;
	error.value = null;
	if (found != null && now !== found) {
		found = null;
		reference.value = { ...EMPTY_REFERENCE };
		editing.value = !canAsk;
	}
});

function search() {
	if (doi.value == null || asking.value || !canAsk) return;
	if (hasDoiConsent()) {
		void ask(doi.value);
		return;
	}
	confirming.value = true;
	nextTick(() => {
		// ボタンには移さない。DOI の欄で押した Enter のまま、確認を通り抜けないようにする
		confirmArea.value?.focus({ preventScroll: true });
		confirmArea.value?.scrollIntoView({ block: 'nearest' });
	});
}

function onEnter(ev: KeyboardEvent) {
	ev.preventDefault();
	search();
}

function agree() {
	if (doi.value == null) return;
	saveDoiConsent();
	confirming.value = false;
	void ask(doi.value);
}

async function ask(target: string) {
	error.value = null;
	asking.value = true;
	askedAt = performance.now();
	const controller = abort = new AbortController();
	const answer = await lookupDoi(target, { others: i18n.ts._mech._doi.others, signal: controller.signal });
	if (abort !== controller) return;
	abort = null;
	asking.value = false;
	if ('error' in answer) {
		if (answer.error === 'aborted') return;
		error.value = answer.error;
		editing.value = true;
		return;
	}
	found = target;
	reference.value = answer.reference;
	editing.value = true;
}

function pressStop() {
	if (performance.now() - askedAt >= STOP_GUARD) stop();
}

function stop() {
	abort?.abort();
}

function writeByHand() {
	confirming.value = false;
	editing.value = true;
}

function ok() {
	if (!insertable.value) return;
	emit('done', result.value);
	dialog.value?.close();
}

function close() {
	stop();
	dialog.value?.close();
}

onUnmounted(() => {
	stop();
	abort = null;
});
</script>

<style lang="scss" module>
.problem {
	color: var(--MI_THEME-warn);
}

.confirm {
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 14px 16px;
	border-radius: 8px;
	font-size: 90%;
}

.sent {
	margin: 0;
	padding-left: 1.4em;
}

.sub {
	opacity: 0.8;
}

.numbers {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(66px, 1fr));
	gap: 10px;
}

.label {
	font-size: 85%;
	padding-bottom: 8px;
}

.preview {
	padding: 12px 14px;
	border-radius: 8px;
	font-size: 90%;
	overflow-wrap: anywhere;
}

.footer {
	display: flex;
	justify-content: flex-end;
}
</style>
