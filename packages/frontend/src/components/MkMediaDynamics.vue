<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の力学の砂場のファイル（*.mechdyn.json）を、その場で再生したり、砂場に複製したりする帯（Mech-Misskey で追加）。押すまでファイルは読まない -->
<template>
<div ref="rootEl" :class="$style.root">
	<button v-if="hide" class="_button" :class="$style.sensitive" type="button" @keydown.enter.stop @click="reveal">
		<span style="font-size: 1.6em;"><i class="ti ti-alert-triangle"></i></span>
		<b>{{ i18n.ts.sensitive }}</b>
		<span>{{ i18n.ts.clickToShow }}</span>
	</button>
	<template v-else>
		<div :class="$style.bar">
			<div :class="$style.label">
				<span :class="$style.icon"><i class="ti ti-atom"></i></span>
				<b :class="$style.name" :title="media.name">{{ media.name }}</b>
				<span :class="$style.size">{{ bytes(media.size, 1) }}</span>
			</div>
			<div :class="$style.actions">
				<button v-if="state !== 'ready' && !tooLarge" ref="viewEl" class="_button" :class="$style.action" type="button" :disabled="state === 'loading'" @keydown.enter.stop @click.stop="open">
					<i class="ti ti-eye"></i> {{ i18n.ts._mech._dyn._file.view }}
				</button>
				<template v-else-if="state === 'ready'">
					<button class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="openSandbox">
						<i class="ti ti-tools"></i> {{ i18n.ts._mech._dyn._file.openSandbox }}
					</button>
					<button ref="closeEl" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="close">
						<i class="ti ti-x"></i> {{ i18n.ts._mech._caeFile.close }}
					</button>
				</template>
				<a :class="$style.action" :href="media.url" :title="media.name" :download="media.name" @keydown.enter.stop @click.stop>
					<i class="ti ti-download"></i>
				</a>
			</div>
		</div>
		<div v-if="tooLarge" :class="$style.note">{{ i18n.tsx._mech._caeFile.tooLarge({ max: bytes(DYN_FILE_BYTES) }) }}</div>
		<div v-if="state === 'loading'" :class="$style.note"><MkLoading :em="true"/></div>
		<div v-if="state === 'error'" :class="$style.note"><i class="ti ti-alert-triangle"></i> {{ reason }}</div>
		<div v-if="state === 'ready' && doc != null" :class="$style.stage" @click.stop>
			<MkMechDynamicsView :doc="doc"/>
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, nextTick, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import { DYN_FILE_BYTES, DYN_HANDOFF_KEY, parseDyn, serializeDyn } from '@/utility/dyn-file.js';
import type { DynDoc } from '@/utility/dyn-model.js';
import { dynReadErrorText } from '@/utility/dyn-text.js';
import { fetchWithLimit } from '@/utility/stl.js';
import { shouldHideFileByDefault, canRevealFile } from '@/utility/sensitive-file.js';
import { holdBandFocus } from '@/utility/media-band-focus.js';
import { useRouter } from '@/router.js';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';

// 計算と図の部品は、開いたときに読む
const MkMechDynamicsView = defineAsyncComponent(() => import('@/components/MkMechDynamicsView.vue'));

const props = defineProps<{
	media: Misskey.entities.DriveFile;
}>();

const router = useRouter();
const hide = ref(shouldHideFileByDefault(props.media));
const rootEl = useTemplateRef('rootEl');
const tooLarge = computed(() => props.media.size > DYN_FILE_BYTES);
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
/** 読めなかった理由 */
const reason = ref('');
const doc = shallowRef<DynDoc | null>(null);
const viewEl = useTemplateRef('viewEl');
const closeEl = useTemplateRef('closeEl');
let abort: AbortController | null = null;

async function reveal() {
	const focusBand = holdBandFocus(rootEl.value);
	if (!(await canRevealFile(props.media))) return;
	hide.value = false;
	focusBand();
}

/** 押したボタンが消えたあと、代わりのボタンへフォーカスを移す。その間にほかの所へ移っていれば、そのままにする */
async function moveFocus() {
	await nextTick();
	const active = window.document.activeElement;
	if (active == null || active === window.document.body || active === viewEl.value) (closeEl.value ?? viewEl.value)?.focus({ preventScroll: true });
}

async function open() {
	if (tooLarge.value) return;
	// 読んでいる間はボタンが無効になり、フォーカスが外れるので、先に見ておく
	const focused = viewEl.value != null && window.document.activeElement === viewEl.value;
	state.value = 'loading';
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const buf = await fetchWithLimit(props.media.url, DYN_FILE_BYTES, signal);
		if (signal.aborted) return;
		const r = parseDyn(new TextDecoder().decode(buf));
		if (!r.ok) {
			reason.value = dynReadErrorText(r);
			state.value = 'error';
			return;
		}
		doc.value = r.doc;
		state.value = 'ready';
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMediaDynamics]', err);
		reason.value = i18n.ts._mech._dyn._file.loadFailed;
		state.value = 'error';
	} finally {
		abort = null;
		if (focused && !signal.aborted) moveFocus();
	}
}

function close() {
	abort?.abort();
	abort = null;
	const focused = closeEl.value != null && window.document.activeElement === closeEl.value;
	doc.value = null;
	state.value = 'idle';
	if (focused) moveFocus();
}

function openSandbox() {
	if (doc.value == null) return;
	try {
		window.sessionStorage.setItem(DYN_HANDOFF_KEY, serializeDyn(doc.value));
	} catch {
		return;
	}
	router.push('/mech-dynamics', { query: { open: 'handoff' } });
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

.label {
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

.stage {
	padding: 0 12px 10px;
}
</style>
