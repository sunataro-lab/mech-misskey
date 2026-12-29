<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の CAE のモデル（*.mechcae.json）を、その場で解いたり編集ページで開いたりする帯（Mech-Misskey で追加。mech.5）。押すまでファイルは読まない -->
<template>
<div ref="rootEl" :class="$style.root">
	<button v-if="hide" class="_button" :class="$style.sensitive" type="button" @keydown.enter.stop @click="reveal">
		<span style="font-size: 1.6em;"><i class="ti ti-alert-triangle"></i></span>
		<b>{{ i18n.ts.sensitive }}</b>
		<span>{{ i18n.ts.clickToShow }}</span>
	</button>
	<template v-else>
		<div :class="$style.bar">
			<span :class="$style.icon"><i class="ti ti-chart-dots-3"></i></span>
			<b :class="$style.name" :title="media.name">{{ media.name }}</b>
			<span :class="$style.size">{{ bytes(media.size, 1) }}</span>
			<span :class="$style.spacer"></span>
			<button v-if="state !== 'ready' && !tooLarge" class="_button" :class="$style.action" type="button" :disabled="state === 'loading'" @keydown.enter.stop @click.stop="open">
				<i class="ti ti-eye"></i> {{ i18n.ts._mech._caeFile.view }}
			</button>
			<template v-else-if="state === 'ready'">
				<button class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="openEditor">
					<i class="ti ti-edit"></i> {{ i18n.ts._mech._cae.openEditor }}
				</button>
				<button class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="close">
					<i class="ti ti-x"></i> {{ i18n.ts._mech._caeFile.close }}
				</button>
			</template>
			<a :class="$style.action" :href="media.url" :title="media.name" :download="media.name" @keydown.enter.stop @click.stop>
				<i class="ti ti-download"></i>
			</a>
		</div>
		<div v-if="tooLarge" :class="$style.note">{{ i18n.tsx._mech._caeFile.tooLarge({ max: bytes(CAE_LIMITS.fileBytes) }) }}</div>
		<div v-if="state === 'loading'" :class="$style.note"><MkLoading :em="true"/></div>
		<div v-if="state === 'error'" :class="$style.note"><i class="ti ti-alert-triangle"></i> {{ newer ? i18n.ts._mech._caeFile.newer : i18n.ts._mech._caeFile.loadFailed }}</div>
		<div v-if="state === 'ready' && model != null" :class="$style.stage" @click.stop>
			<div :class="$style.tabs" role="group" :aria-label="i18n.ts._mech._viewSwitch">
				<button v-for="a in ANALYSES" :key="a" class="_button" :class="[$style.tab, analysis === a ? $style.on : null]" type="button" :aria-pressed="analysis === a" @keydown.enter.stop @click="analysis = a">{{ i18n.ts._mech._cae.analysis[a] }}</button>
			</div>
			<MkCaePanel :model="model" :analysis="analysis" :ariaLabel="media.name"/>
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import MkCaePanel from '@/components/MkCaePanel.vue';
import { CAE_HANDOFF_KEY, CAE_LIMITS, finalizeModel, isNewerCaeModel, validateCaeModel } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import { CAE_ANALYSES, analysisProblem } from '@/utility/cae-presets.js';
import type { CaeAnalysis } from '@/utility/cae-presets.js';
import { fetchWithLimit } from '@/utility/stl.js';
import { shouldHideFileByDefault, canRevealFile } from '@/utility/sensitive-file.js';
import { holdBandFocus } from '@/utility/media-band-focus.js';
import { useRouter } from '@/router.js';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';

const props = defineProps<{
	media: Misskey.entities.DriveFile;
}>();

const router = useRouter();
const hide = ref(shouldHideFileByDefault(props.media));
const rootEl = useTemplateRef('rootEl');
const tooLarge = computed(() => props.media.size > CAE_LIMITS.fileBytes);
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
/** 新しい版で作られたファイルか（壊れたファイルと分けて知らせる。2026.12.0-mech.8） */
const newer = ref(false);
const model = shallowRef<CaeModel | null>(null);
const analysis = ref<CaeAnalysis>('static');
// 熱の条件が付いたモデルだけ、熱伝導のタブを出す（mech.6）。モデルの中身に合わない計算のタブは出さない（2026.12.0-mech.8）
const ANALYSES = computed((): CaeAnalysis[] => {
	const m = model.value;
	if (m == null) return [];
	// 応力解析は、使えない条件があっても出す（理由が分かるように）
	return CAE_ANALYSES.filter(a => a === 'static' || ((a !== 'heat' || m.heat != null) && analysisProblem(m, a) == null));
});
let abort: AbortController | null = null;

async function reveal() {
	const focusBand = holdBandFocus(rootEl.value);
	if (!(await canRevealFile(props.media))) return;
	hide.value = false;
	focusBand();
}

async function open() {
	if (tooLarge.value) return;
	state.value = 'loading';
	newer.value = false;
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const buf = await fetchWithLimit(props.media.url, CAE_LIMITS.fileBytes, signal);
		if (signal.aborted) return;
		const json: unknown = JSON.parse(new TextDecoder().decode(buf));
		newer.value = isNewerCaeModel(json);
		const m = validateCaeModel(json);
		if (m == null) throw new Error('invalid model');
		model.value = m;
		state.value = 'ready';
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMediaCae]', err);
		state.value = 'error';
	} finally {
		abort = null;
	}
}

function close() {
	abort?.abort();
	abort = null;
	model.value = null;
	state.value = 'idle';
}

function openEditor() {
	if (model.value == null) return;
	try {
		window.sessionStorage.setItem(CAE_HANDOFF_KEY, JSON.stringify(finalizeModel(model.value)));
	} catch {
		return;
	}
	router.push('/mech-cae', { query: { open: 'handoff' } });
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

.bar {
	display: flex;
	align-items: center;
	gap: 8px;
	font-size: 12px;
	padding: 8px 12px;
	white-space: nowrap;
}

.icon {
	font-size: 1.6em;
}

.name {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}

.size {
	opacity: 0.7;
}

.spacer {
	flex: 1;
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

.tabs {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	margin-bottom: 4px;
}

.tab {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.on {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
}
</style>
