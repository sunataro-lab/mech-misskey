<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の 3 次元 CAE の条件（*.mechcae3.json）の中身を見て、解析のページで開く帯（Mech-Misskey で追加）。押すまでファイルは読まない -->
<template>
<div ref="rootEl" :class="$style.root">
	<button v-if="hide" class="_button" :class="$style.sensitive" type="button" @keydown.enter.stop @click="reveal">
		<span style="font-size: 1.6em;"><i class="ti ti-alert-triangle"></i></span>
		<b>{{ i18n.ts.sensitive }}</b>
		<span>{{ i18n.ts.clickToShow }}</span>
	</button>
	<template v-else>
		<div :class="$style.bar">
			<div :class="$style.file">
				<span :class="$style.icon"><i class="ti ti-chart-dots-3"></i></span>
				<b :class="$style.name" :title="media.name">{{ media.name }}</b>
				<span :class="$style.size">{{ bytes(media.size, 1) }}</span>
			</div>
			<div :class="$style.actions">
				<button v-if="(state === 'idle' || state === 'error') && !tooLarge" ref="toggleEl" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="open">
					<i class="ti ti-eye"></i> {{ i18n.ts._mech._cae3._file.viewModel }}
				</button>
				<button v-else-if="state === 'ready' || state === 'loading'" ref="toggleEl" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="close">
					<i class="ti ti-x"></i> {{ i18n.ts._mech._caeFile.close }}
				</button>
				<a :class="$style.action" :href="media.url" :title="media.name" :aria-label="i18n.ts.download" :download="media.name" @keydown.enter.stop @click.stop>
					<i class="ti ti-download"></i>
				</a>
			</div>
		</div>
		<div v-if="tooLarge" :class="$style.note">{{ modelErrorText('tooLarge') }}</div>
		<div v-if="state === 'loading'" :class="$style.note"><MkLoading :em="true"/></div>
		<div v-if="state === 'error'" :class="$style.note" role="alert"><i class="ti ti-alert-triangle"></i> {{ errorText }}</div>
		<div v-if="state === 'ready' && model != null" :class="$style.info" @click.stop>
			<div>STL: {{ model.stl.name }}{{ i18n.ts._mech._punct.sep }}{{ bytes(model.stl.bytes, 1) }}</div>
			<div>{{ i18n.ts._mech._cae3.unit }}: {{ i18n.ts._mech._cae3.units[model.unit] }}{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._cae3.material }}: {{ model.material.name }}</div>
			<div>{{ i18n.tsx._mech._cae3._file.counts({ supports: model.supports.length, loads: model.loads.length + (model.gravity != null ? 1 : 0) }) }}</div>
			<div v-if="stls.length === 0" :class="$style.warn"><i class="ti ti-info-circle"></i> {{ i18n.ts._mech._cae3._file.noStlHere }}</div>
			<div>
				<MkButton small primary inline :disabled="leaving" @keydown.enter.stop @click="analyze"><i class="ti ti-calculator"></i> {{ i18n.ts._mech._cae3._file.analyze }}</MkButton>
			</div>
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import type * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import { cae3FileRef, putCae3Handoff } from '@/utility/cae3/handoff.js';
import type { Cae3FileRef } from '@/utility/cae3/handoff.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { parseCae3File } from '@/utility/cae3/model.js';
import type { Cae3Model } from '@/utility/cae3/model.js';
import { modelErrorText } from '@/utility/cae3/text.js';
import { fetchWithLimit, isStlFile } from '@/utility/stl.js';
import { shouldHideFileByDefault, canRevealFile } from '@/utility/sensitive-file.js';
import { holdBandFocus } from '@/utility/media-band-focus.js';
import { useRouter } from '@/router.js';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';

const props = defineProps<{
	media: Misskey.entities.DriveFile;
	/** 同じノートに付いているファイル */
	files?: Misskey.entities.DriveFile[];
}>();

const router = useRouter();
const hide = ref(shouldHideFileByDefault(props.media));
const rootEl = useTemplateRef('rootEl');
const toggleEl = useTemplateRef('toggleEl');
const tooLarge = computed(() => props.media.size > CAE3_LIMITS.fileBytes);
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const errorText = ref('');
const model = shallowRef<Cae3Model | null>(null);
const leaving = ref(false);
/** 条件の STL と大きさの合う、同じノートの STL。中身が同じかは、開いたページで SHA-256 で確かめる */
const stls = computed(() => (props.files ?? []).filter(f => isStlFile(f) && f.size === model.value?.stl.bytes));
let abort: AbortController | null = null;

async function reveal() {
	const focusBand = holdBandFocus(rootEl.value);
	if (!(await canRevealFile(props.media))) return;
	hide.value = false;
	focusBand();
}

/** 状態を変える。「見る」と「閉じる」のボタンが入れ替わるときは、フォーカスを代わりのボタンへ移す */
function setState(next: typeof state.value) {
	const focused = toggleEl.value != null && window.document.activeElement === toggleEl.value;
	state.value = next;
	if (focused) nextTick(() => toggleEl.value?.focus({ preventScroll: true }));
}

async function open() {
	if (tooLarge.value) return;
	setState('loading');
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const r = parseCae3File(await fetchWithLimit(props.media.url, CAE3_LIMITS.fileBytes, signal));
		if (signal.aborted) return;
		if (r.ok) {
			model.value = r.model;
			setState('ready');
		} else {
			errorText.value = modelErrorText(r.code);
			setState('error');
		}
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMediaCae3]', err);
		errorText.value = i18n.ts._mech._model.loadFailed;
		setState('error');
	} finally {
		if (abort?.signal === signal) abort = null;
	}
}

function close() {
	abort?.abort();
	abort = null;
	model.value = null;
	setState('idle');
}

async function analyze() {
	const m = model.value;
	if (m == null || leaving.value) return;
	leaving.value = true;
	const list: Cae3FileRef[] = [];
	// 閲覧注意の STL は、覆いを外すときと同じ確かめをしてから渡す
	for (const f of stls.value) if (!f.isSensitive || await canRevealFile(f)) list.push(cae3FileRef(f));
	leaving.value = false;
	if (model.value !== m) return;
	putCae3Handoff({ model: m, stls: list });
	router.push('/mech-cae3', { query: { open: 'handoff' } });
}

onUnmounted(() => {
	close();
});
</script>

<style lang="scss" module>
.root {
	width: 100%;
	border-radius: 4px;
	margin-top: 4px;
	overflow: clip;
}

.sensitive {
	display: flex;
	width: 100%;
	align-items: center;
	gap: 4px;
	font-size: 12px;
	padding: 8px 12px;
	white-space: nowrap;
	background: #111;
	color: #fff;
	cursor: pointer;
}

/* 狭いときは、ボタンを次の行に送る（名前が消えたり、ボタンが欠けたりしないように） */
.bar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 8px;
	font-size: 12px;
	padding: 8px 12px;
	white-space: nowrap;
}

.file {
	display: flex;
	flex: 1 1 130px;
	align-items: center;
	gap: 8px;
	min-width: 0;
}

.actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	align-items: center;
	gap: 4px 8px;
	margin-left: auto;
}

.icon {
	flex-shrink: 0;
	font-size: 1.6em;
}

.name {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}

.size {
	flex-shrink: 0;
	opacity: 0.7;
}

.action {
	flex-shrink: 0;
	padding: 4px 8px;
	border-radius: 6px;
	color: var(--MI_THEME-accent);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
		text-decoration: none;
	}
}

.note {
	font-size: 12px;
	padding: 0 12px 8px;
	opacity: 0.8;
	white-space: normal;
}

.info {
	display: flex;
	flex-direction: column;
	gap: 4px;
	font-size: 12px;
	padding: 0 12px 10px;
	white-space: normal;
	overflow-wrap: anywhere;
}

.warn {
	color: var(--MI_THEME-warn);
}
</style>
