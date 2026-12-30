<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- ひとことを書く画面（Mech-Misskey で追加） -->
<template>
<MkModalWindow
	ref="dialog"
	:width="450"
	:height="440"
	@close="close"
	@esc="close"
	@closed="emit('closed')"
>
	<template #header>{{ i18n.ts._mech._hitokoto.title }}</template>
	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<div class="_gaps">
			<div ref="inputArea" :class="$style.inputArea">
				<MkInput v-model="text" :class="$style.input" autofocus :placeholder="i18n.ts._mech._hitokoto.placeholder" :readonly="sending" @enter="write">
					<template #label>{{ i18n.ts._mech._hitokoto.text }}</template>
				</MkInput>
				<button v-tooltip="i18n.ts.emoji" class="_button" :class="$style.emoji" type="button" :aria-label="i18n.ts.emoji" :disabled="sending" @click="insertEmoji"><i class="ti ti-mood-happy"></i></button>
			</div>
			<div :class="$style.notes">
				<span>{{ i18n.ts._mech._hitokoto.expiresIn24Hours }}</span>
				<span :class="[$style.count, { [$style.over]: remaining < 0 }]">{{ i18n.tsx._mech._hitokoto.remaining({ n: remaining }) }}</span>
				<!-- 1 字ごとに読み上げないように、読み上げる分は別に置く -->
				<span role="status" :class="$style.srOnly">{{ announcement }}</span>
			</div>
			<MkRadios
				v-model="visibility"
				vertical
				:options="[
					{ value: 'followers', label: i18n.ts._mech._hitokoto.visibilityFollowers, disabled: sending },
					{ value: 'everyone', label: i18n.ts._mech._hitokoto.visibilityEveryone, disabled: sending || !canPublic },
				]"
			>
				<template #label>{{ i18n.ts.visibility }}</template>
				<template #caption>{{ canPublic ? i18n.ts._mech._hitokoto.visibilityCaption : i18n.ts._mech._hitokoto.cannotPublic }}</template>
			</MkRadios>
			<div role="alert">
				<MkInfo v-if="error != null" warn>{{ error }}</MkInfo>
			</div>
		</div>
	</div>
	<template #footer>
		<div class="_buttonsCenter" :class="$style.footer">
			<MkButton v-if="current != null" danger rounded :disabled="sending" @click="remove"><i class="ti ti-trash"></i> {{ i18n.ts.delete }}</MkButton>
			<MkButton primary rounded :disabled="!canWrite" @click="write"><i class="ti ti-check"></i> {{ i18n.ts._mech._hitokoto.submit }}</MkButton>
		</div>
	</template>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { Hitokoto, HitokotoVisibility } from '@/utility/mech-hitokoto.js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkInput from '@/components/MkInput.vue';
import MkButton from '@/components/MkButton.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkInfo from '@/components/MkInfo.vue';
import { deleteHitokoto, hitokotoErrorCode, writeHitokoto } from '@/utility/mech-hitokoto.js';
import { isEmptyHitokotoText, remainingHitokotoLength } from '@/utility/mech-hitokoto-text.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import { i18n } from '@/i18n.js';
import { ensureSignin } from '@/i.js';
import * as os from '@/os.js';

const $i = ensureSignin();

const props = defineProps<{
	/** いま出ている自分のひとこと。あれば書き直す */
	current: Hitokoto | null;
}>();

const emit = defineEmits<{
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');
const inputArea = useTemplateRef('inputArea');

const canPublic = $i.policies.canPublicNote;
const text = ref(props.current?.text ?? '');
const visibility = ref<HitokotoVisibility>(props.current?.visibility === 'everyone' && canPublic ? 'everyone' : 'followers');
const sending = ref(false);
const error = ref<string | null>(null);

const remaining = computed(() => remainingHitokotoLength(text.value));
const canWrite = computed(() => !sending.value && remaining.value >= 0 && !isEmptyHitokotoText(text.value));

// 読み上げは、残り 10 字以下になったときと、超えたときだけ
const announcement = ref('');
watch(() => remaining.value < 0 ? 'over' : remaining.value <= 10 ? 'near' : null, level => {
	announcement.value = level == null ? '' : i18n.tsx._mech._hitokoto.remaining({ n: remaining.value });
});

function close(): void {
	dialog.value?.close();
}

// ピッカーは開いたまま続けて選べるので、選ぶたびに入れる位置を進める
function insertEmoji(ev: PointerEvent): void {
	const input = inputArea.value?.querySelector('input');
	if (input == null) return;
	let start = input.selectionStart ?? text.value.length;
	let end = input.selectionEnd ?? start;
	emojiPicker.show((ev.currentTarget ?? ev.target) as HTMLElement, emoji => {
		text.value = text.value.slice(0, start) + emoji + text.value.slice(end);
		start += emoji.length;
		end = start;
	}, () => {
		nextTick(() => {
			input.focus();
			input.setSelectionRange(start, end);
		});
	});
}

function errorText(err: unknown): string {
	switch (hitokotoErrorCode(err)) {
		case 'CONTAINS_PROHIBITED_WORDS': return i18n.ts._mech._hitokoto.prohibited;
		case 'HITOKOTO_IS_FULL': return i18n.ts._mech._hitokoto.full;
		case 'RATE_LIMIT_EXCEEDED': return i18n.ts.cannotPerformTemporaryDescription;
		case 'HITOKOTO_DISABLED': return i18n.ts._mech._hitokoto.disabled;
		case 'YOUR_ACCOUNT_MOVED': return i18n.ts._mech._hitokoto.moved;
		default: return i18n.ts._mech._hitokoto.failed;
	}
}

async function send(action: () => Promise<void>): Promise<void> {
	if (sending.value) return;
	sending.value = true;
	error.value = null;
	try {
		await action();
		close();
	} catch (err) {
		error.value = errorText(err);
	} finally {
		sending.value = false;
	}
}

function write(): void {
	if (!canWrite.value) return;
	const requested = visibility.value;
	void send(async () => {
		const written = await writeHitokoto(text.value, requested);
		os.toast(written.visibility === requested ? i18n.ts._mech._hitokoto.written : i18n.ts._mech._hitokoto.writtenForFollowers);
	});
}

function remove(): void {
	void send(async () => {
		await deleteHitokoto();
		os.toast(i18n.ts._mech._hitokoto.deleted);
	});
}
</script>

<style lang="scss" module>
.inputArea {
	display: flex;
	align-items: end;
	gap: 8px;
}

.input {
	flex: 1;
	min-width: 0;
}

.emoji {
	flex-shrink: 0;
	width: 36px;
	height: 36px;
	border-radius: 6px;
	font-size: 1.1em;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:focus-visible {
		outline: solid 2px var(--MI_THEME-focus);
	}
}

.notes {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	gap: 4px 12px;
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}

.srOnly {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}

.count {
	margin-left: auto;
	font-variant-numeric: tabular-nums;
}

.over {
	color: var(--MI_THEME-error);
	font-weight: bold;
}

.footer {
	padding: 12px 16px;
}
</style>
