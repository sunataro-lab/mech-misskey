<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 数式の入力パレット（Mech-Misskey で追加。2026.12.0-mech.9） -->
<template>
<MkModalWindow
	ref="dialog"
	:width="560"
	:height="640"
	:withOkButton="true"
	:okButtonDisabled="'problem' in written"
	@ok="ok"
	@close="dialog?.close()"
	@esc="dialog?.close()"
	@closed="emit('closed')"
>
	<template #header>{{ current != null ? i18n.ts._mech._formula.titleEdit : i18n.ts._mech._formula.title }}</template>
	<div class="_spacer" style="--MI_SPACER-min: 16px; --MI_SPACER-max: 24px;">
		<div class="_gaps_s">
			<div ref="inputArea" :class="$style.input">
				<MkTextarea v-model="tex" autofocus :spellcheck="false" autocomplete="off">
					<template #label>{{ i18n.ts._mech._formula.tex }}</template>
				</MkTextarea>
			</div>
			<div role="status">
				<div v-if="problemText != null" :class="$style.problem"><i class="ti ti-alert-triangle"></i> {{ problemText }}</div>
				<div v-else-if="syntaxError != null" :class="$style.problem"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._formula.syntax }}<br><code :class="$style.detail">{{ syntaxError }}</code></div>
			</div>
			<div class="_panel" :class="$style.preview">
				<span v-if="shown === ''" :class="$style.empty">{{ i18n.ts.preview }}</span>
				<MkMath v-else :formula="shown" :display="display"/>
			</div>
			<div :class="$style.modes" role="group" :aria-label="i18n.ts._mech._formula.place">
				<button class="_button" :class="[$style.tab, { [$style.active]: !display }]" type="button" :aria-pressed="!display" @click="display = false">{{ i18n.ts._mech._lab.math.inline }}</button>
				<button class="_button" :class="[$style.tab, { [$style.active]: display }]" type="button" :aria-pressed="display" @click="display = true">{{ i18n.ts._mech._lab.math.display }}</button>
				<span :class="$style.spacer"></span>
				<button class="_button" :class="$style.tab" type="button" :disabled="!hasHole" @mousedown.prevent @click="nextHole"><i class="ti ti-arrow-right"></i> {{ i18n.ts._mech._formula.nextHole }}</button>
			</div>
			<div :class="$style.palette">
				<div :class="$style.groups" role="group" :aria-label="i18n.ts._mech._formula.palette">
					<button v-for="g in FORMULA_GROUPS" :key="g.key" class="_button" :class="[$style.tab, { [$style.active]: group === g.key }]" type="button" :aria-pressed="group === g.key" @mousedown.prevent @click="group = g.key">{{ i18n.ts._mech._formula.group[g.key] }}</button>
				</div>
				<div :class="[$style.pieces, { [$style.wide]: group === 'matrix' }]">
					<button
						v-for="piece in pieces"
						:key="piece.tex"
						class="_button"
						:class="$style.piece"
						type="button"
						:title="pieceName(piece)"
						:aria-label="pieceName(piece)"
						@mousedown.prevent
						@click="insert(piece.tex, $event)"
					>
						<span aria-hidden="true"><MkMath :formula="piece.label ?? piece.tex" :display="false"/></span>
					</button>
				</div>
			</div>
		</div>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import type { FormulaGroupKey, FormulaPiece, FormulaRange, FormulaWrite } from '@/utility/mech-formula.js';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import MkMath from '@/components/MkMath.vue';
import { FORMULA_GROUPS, FORMULA_MAX, HOLE, MATH_PER_NOTE, findHole, insertPiece, texError, writeFormula } from '@/utility/mech-formula.js';
import { isTouchUsing } from '@/utility/touch.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 本文の、式を入れる場所より前と後ろ */
	before: string;
	after: string;
	/** 直す式。新しく入れるときは null */
	current: FormulaRange | null;
	/** 本文で選んでいた文。式の書きかけとして開く */
	initial: string | null;
}>();

const emit = defineEmits<{
	(ev: 'done', written: FormulaWrite): void;
	(ev: 'closed'): void;
}>();

const dialog = useTemplateRef('dialog');
const inputArea = useTemplateRef('inputArea');

const tex = ref(props.current?.tex ?? props.initial?.trim() ?? '');
const display = ref(props.current?.display ?? tex.value.includes('\n'));
const group = ref<FormulaGroupKey>('shape');
const pieces = computed(() => FORMULA_GROUPS.find(g => g.key === group.value)?.pieces ?? []);
const hasHole = computed(() => tex.value.includes(HOLE));

const written = computed(() => writeFormula(tex.value, display.value, props.before, props.after, props.current?.open));

const problemText = computed(() => {
	if (!('problem' in written.value)) return null;
	switch (written.value.problem) {
		case 'empty': return null;
		case 'tooLong': return i18n.tsx._mech._formula.tooLong({ max: FORMULA_MAX, n: tex.value.trim().length });
		case 'tooMany': return i18n.tsx._mech._formula.tooMany({ max: MATH_PER_NOTE });
		case 'dollar': return i18n.ts._mech._formula.dollar;
		case 'newline': return i18n.ts._mech._formula.newline;
		case 'place': return i18n.ts._mech._formula.wrongPlace;
	}
	return null;
});

function pieceName(piece: FormulaPiece): string {
	return piece.name != null ? i18n.ts._mech._formula.piece[piece.name] : (piece.label ?? piece.tex);
}

//#region 表示と誤り（打つのが止まってから）

const PREVIEW_DELAY = 200;
const shown = ref(tex.value.trim());
const syntaxError = ref<string | null>(null);
let timer: number | null = null;
let checks = 0;

async function check() {
	const n = ++checks;
	const formula = tex.value.trim();
	shown.value = formula;
	const error = formula === '' || formula.length > FORMULA_MAX ? null : await texError(formula, display.value);
	if (n === checks) syntaxError.value = error;
}

watch([tex, display], () => {
	if (timer != null) window.clearTimeout(timer);
	timer = window.setTimeout(() => {
		timer = null;
		void check();
	}, PREVIEW_DELAY);
});

//#endregion

//#region TeX の欄

function textarea(): HTMLTextAreaElement | null {
	return inputArea.value?.querySelector('textarea') ?? null;
}

function insert(piece: string, ev: MouseEvent) {
	const el = textarea();
	if (el == null) return;
	const { selectionStart: start, selectionEnd: end, value } = el;
	const edit = insertPiece(value, start, end, piece);
	// タッチの画面では、キーボードを出していなければ出さないままにする
	if (!isTouchUsing || ev.detail === 0) el.focus();
	const body = edit.value.slice(start, edit.value.length - (value.length - end));
	// 打った文字と同じように入れて、「元に戻す」が効くようにする
	if (window.document.activeElement !== el || !window.document.execCommand('insertText', false, body)) {
		el.value = edit.value;
		el.dispatchEvent(new Event('input', { bubbles: true }));
	}
	el.setSelectionRange(edit.start, edit.end);
}

function nextHole() {
	const el = textarea();
	if (el == null) return;
	const hole = findHole(el.value, el.selectionEnd);
	if (hole == null) return;
	el.focus();
	el.setSelectionRange(hole.start, hole.end);
}

//#endregion

function ok() {
	if ('problem' in written.value) return;
	emit('done', written.value);
	dialog.value?.close();
}

onMounted(() => {
	if (tex.value !== '') void check();
	// 埋める場所が残っていれば、そこから続ける
	nextTick(() => {
		const el = textarea();
		if (el == null) return;
		const hole = findHole(el.value, 0);
		el.setSelectionRange(hole?.start ?? el.value.length, hole?.end ?? el.value.length);
	});
});

onUnmounted(() => {
	if (timer != null) window.clearTimeout(timer);
	checks++;
});
</script>

<style lang="scss" module>
.input textarea {
	min-height: 84px;
	font-family: Consolas, Monaco, Andale Mono, Ubuntu Mono, monospace;
}

.problem {
	font-size: 85%;
	color: var(--MI_THEME-warn);
	overflow-wrap: anywhere;
}

.detail {
	font-family: Consolas, Monaco, Andale Mono, Ubuntu Mono, monospace;
}

.preview {
	display: flex;
	align-items: center;
	justify-content: safe center;
	min-height: 72px;
	max-height: 200px;
	padding: 8px 16px;
	box-sizing: border-box;
	overflow: auto;
	font-size: 110%;
}

.empty {
	opacity: 0.5;
}

.modes,
.groups {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.tab {
	padding: 6px 12px;
	border-radius: 999px;
	font-size: 90%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		background: none;
	}

	&.active {
		color: var(--MI_THEME-accent);
		background: var(--MI_THEME-accentedBg);
	}
}

.palette {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.pieces {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
	gap: 6px;
}

.wide {
	grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
}

.piece {
	display: flex;
	align-items: center;
	justify-content: center;
	min-height: 48px;
	padding: 4px;
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	overflow: clip;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.spacer {
	flex: 1;
}
</style>
