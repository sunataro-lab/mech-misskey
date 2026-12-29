<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の粒子法の条件（*.mechsph.json）の帯（Mech-Misskey で追加。mech.9）。押すまでファイルは読まず、ここでは計算しない（工房で開いて、押してから計算する） -->
<template>
<div ref="rootEl" :class="$style.root">
	<button v-if="hide" class="_button" :class="$style.sensitive" type="button" @keydown.enter.stop @click="reveal">
		<span style="font-size: 1.6em;"><i class="ti ti-alert-triangle"></i></span>
		<b>{{ i18n.ts.sensitive }}</b>
		<span>{{ i18n.ts.clickToShow }}</span>
	</button>
	<template v-else>
		<div :class="$style.bar">
			<span :class="$style.icon"><i class="ti ti-feather"></i></span>
			<b :class="$style.name" :title="media.name">{{ media.name }}</b>
			<span :class="$style.size">{{ bytes(media.size, 1) }}</span>
			<span :class="$style.spacer"></span>
			<button v-if="state !== 'ready' && !tooLarge" class="_button" :class="$style.action" type="button" :disabled="state === 'loading'" @keydown.enter.stop @click.stop="open">
				<i class="ti ti-eye"></i> {{ i18n.ts._mech._sphFile.view }}
			</button>
			<template v-else-if="state === 'ready'">
				<button class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="openLab">
					<i class="ti ti-flask"></i> {{ i18n.ts._mech._sphFile.openLab }}
				</button>
				<button class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="close">
					<i class="ti ti-x"></i> {{ i18n.ts._mech._caeFile.close }}
				</button>
			</template>
			<a :class="$style.action" :href="media.url" :title="media.name" :download="media.name" @keydown.enter.stop @click.stop>
				<i class="ti ti-download"></i>
			</a>
		</div>
		<div v-if="tooLarge" :class="$style.note">{{ i18n.tsx._mech._caeFile.tooLarge({ max: bytes(SPH_FILE_BYTES) }) }}</div>
		<div v-if="state === 'loading'" :class="$style.note"><MkLoading :em="true"/></div>
		<div v-if="state === 'error'" :class="$style.note"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._sphFile.loadFailed }}</div>
		<div v-if="state === 'ready' && input != null" :class="$style.note">
			<template v-if="input.case === 'bird'">{{ i18n.tsx._mech._sphFile.summary({ D: input.bird.D, L: input.bird.L, v: input.bird.v, t: input.bird.t, span: input.bird.span }) }}</template>
			<template v-else>{{ i18n.tsx._mech._sphFile.summaryDebris({ d: input.debris.d, v: input.debris.v, tb: input.debris.tb, S: input.debris.S, tw: input.debris.tw }) }}</template>
			<br>{{ i18n.ts._mech._sphFile.hint }}
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import { SPH_FILE_BYTES, SPH_HANDOFF_KEY } from '@/utility/sph-file.js';
import { impactToFile, validateSphFile } from '@/utility/sph-impact.js';
import type { ImpactInput } from '@/utility/sph-impact.js';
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
const tooLarge = computed(() => props.media.size > SPH_FILE_BYTES);
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const input = shallowRef<ImpactInput | null>(null);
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
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const buf = await fetchWithLimit(props.media.url, SPH_FILE_BYTES, signal);
		if (signal.aborted) return;
		const a = validateSphFile(JSON.parse(new TextDecoder().decode(buf)));
		if (a == null) throw new Error('invalid sph file');
		input.value = a;
		state.value = 'ready';
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMediaSph]', err);
		state.value = 'error';
	} finally {
		abort = null;
	}
}

function close() {
	abort?.abort();
	abort = null;
	input.value = null;
	state.value = 'idle';
}

function openLab() {
	if (input.value == null) return;
	try {
		window.sessionStorage.setItem(SPH_HANDOFF_KEY, JSON.stringify(impactToFile(input.value)));
	} catch {
		return;
	}
	router.push('/mech-sph', { query: { open: 'handoff' } });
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
</style>
