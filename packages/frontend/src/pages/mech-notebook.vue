<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工学ノートブックの編集ページ（Mech-Misskey で追加。2026.12.0-mech.9）。計算は画面の中だけで、サーバーには送らない（共有はノートに *.mechnote.json を添えて） -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 860px;">
		<div ref="rootEl" class="_gaps">
			<div class="_panel" :class="$style.panel">
				<MkInput :modelValue="state.title" type="text" :placeholder="i18n.ts.untitled" @update:modelValue="setTitle">
					<template #label>{{ i18n.ts.title }}</template>
				</MkInput>
				<div :class="$style.bar">
					<MkButton small :disabled="undoStack.length === 0" @click="undo"><i class="ti ti-arrow-back-up"></i> {{ i18n.ts._mech._notebook.undo }}</MkButton>
					<MkButton small :disabled="redoStack.length === 0" @click="redo"><i class="ti ti-arrow-forward-up"></i> {{ i18n.ts._mech._notebook.redo }}</MkButton>
					<span :class="$style.usage">{{ i18n.tsx._mech._notebook.usage({ size: bytes(size, 1), max: bytes(NOTEBOOK_LIMITS.fileBytes), cells: state.items.length, maxCells: NOTEBOOK_LIMITS.cells }) }}</span>
				</div>
				<div v-if="problem != null" role="alert" :class="$style.error"><i class="ti ti-alert-triangle"></i> {{ problemText }}<br>{{ i18n.ts._mech._notebook._problem.blocked }}</div>
				<div v-if="kept.length > 0" role="status" :class="$style.kept">
					<div><i class="ti ti-copy"></i> {{ i18n.ts._mech._notebook.otherTab }}</div>
					<div v-for="k in kept" :key="k.id" :class="$style.bar" data-kept>
						<b :class="$style.keptTitle">{{ keptTitle(k) }}</b>
						<MkTime :time="k.at" :class="$style.note"/>
						<MkButton small :disabled="problem != null" @click="openKept(k)">{{ i18n.ts._mech._notebook._file.view }}</MkButton>
						<button v-tooltip="i18n.ts.delete" class="_button" :class="[$style.tool, $style.danger]" type="button" :aria-label="i18n.ts.delete" @click="deleteKept(k)"><i class="ti ti-trash"></i></button>
					</div>
				</div>
			</div>

			<div v-if="state.items.length === 0" :class="$style.empty">{{ i18n.ts._mech._notebook.empty }}</div>

			<section v-for="(item, i) in state.items" :key="item.id" class="_panel" :class="[$style.panel, problem?.cell === i ? $style.over : null]" :data-cell="item.id" :aria-label="i18n.tsx._mech._notebook.cellName({ n: i + 1, kind: i18n.ts._mech._notebook.kind[item.cell.kind] })">
				<div :class="$style.head">
					<span :class="$style.kind"><i :class="ICONS[item.cell.kind]"></i> {{ i18n.ts._mech._notebook.kind[item.cell.kind] }}</span>
					<button class="_button" :class="[$style.tool, editing.has(item.id) ? $style.active : null]" type="button" data-act="edit" :aria-expanded="editing.has(item.id)" @click="toggleEdit(item.id)"><i :class="editing.has(item.id) ? 'ti ti-check' : 'ti ti-pencil'"></i> {{ editing.has(item.id) ? i18n.ts.done : i18n.ts.edit }}</button>
					<button v-tooltip="i18n.ts._mech._notebook.moveUp" class="_button" :class="$style.tool" type="button" data-act="up" :disabled="i === 0" :aria-label="i18n.ts._mech._notebook.moveUp" @click="move(i, -1)"><i class="ti ti-arrow-up"></i></button>
					<button v-tooltip="i18n.ts._mech._notebook.moveDown" class="_button" :class="$style.tool" type="button" data-act="down" :disabled="i === state.items.length - 1" :aria-label="i18n.ts._mech._notebook.moveDown" @click="move(i, 1)"><i class="ti ti-arrow-down"></i></button>
					<button v-tooltip="i18n.ts._mech._notebook.addBelow" class="_button" :class="$style.tool" type="button" data-act="add" :disabled="full" :aria-label="i18n.ts._mech._notebook.addBelow" @click="ev => openAddMenu(ev, i + 1)"><i class="ti ti-plus"></i></button>
					<button v-tooltip="i18n.ts.delete" class="_button" :class="[$style.tool, $style.danger]" type="button" data-act="delete" :aria-label="i18n.ts.delete" @click="remove(i)"><i class="ti ti-trash"></i></button>
				</div>
				<MkMechNotebookEdit v-if="editing.has(item.id)" :cell="item.cell" @update="(cell, field) => setCell(item.id, cell, field)"/>
				<MkMechNotebookCell v-if="item.cell.text.trim() !== ''" :class="editing.has(item.id) ? $style.preview : null" :cell="item.cell" :result="results.get(item.id) ?? null" @input="(line, v) => setInput(item.id, line, v)"/>
				<div v-else-if="!editing.has(item.id)" :class="$style.note">{{ i18n.ts._mech._notebook.emptyCell }}</div>
			</section>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-plus"></i> {{ i18n.ts._mech._notebook.addCell }}</div>
				<div :class="$style.bar" data-add>
					<MkButton v-for="k in NOTEBOOK_CELL_KINDS" :key="k" small :disabled="!canAdd(k)" @click="add(k, state.items.length)"><i :class="ICONS[k]"></i> {{ i18n.ts._mech._notebook.kind[k] }}</MkButton>
				</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-template"></i> {{ i18n.ts._mech._notebook.samples }}</div>
				<div :class="$style.bar">
					<button v-for="s in NOTEBOOK_SAMPLES" :key="s" class="_button" :class="$style.chip" type="button" @click="replaceWith(buildNotebookSample(s))">{{ i18n.ts._mech._notebook._sample[s].title }}</button>
				</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-device-floppy"></i> {{ i18n.ts._mech._caeEditor.file }}</div>
				<div :class="$style.bar">
					<MkButton small :disabled="problem != null" @click="saveFile"><i class="ti ti-download"></i> {{ i18n.ts._mech._caeEditor.save }}</MkButton>
					<MkButton small @click="openFile"><i class="ti ti-upload"></i> {{ i18n.ts._mech._caeEditor.open }}</MkButton>
					<MkButton v-if="$i != null" small @click="loadDrive"><i class="ti ti-cloud"></i> {{ i18n.ts._mech._caeEditor.openDrive }}</MkButton>
					<MkButton v-if="$i != null" small primary :disabled="sharing || problem != null || state.items.length === 0" @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._caeEditor.share }}</MkButton>
				</div>
				<MkSwitch v-if="$i != null" v-model="withImages">
					<template #label>{{ i18n.ts._mech._notebook.withImages }}</template>
					<template #caption>{{ i18n.ts._mech._notebook.withImagesNote }}</template>
				</MkSwitch>
				<input ref="fileEl" type="file" :accept="`${NOTEBOOK_FILE_SUFFIX},application/json`" style="display: none;" @change="onFileChosen"/>
				<div :class="$style.note">{{ i18n.ts._mech._notebook.fileNote }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._notebook.savedHere }}</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkMechNotebookCell from '@/components/MkMechNotebookCell.vue';
import MkMechNotebookEdit from '@/components/MkMechNotebookEdit.vue';
import { setInputValue } from '@/utility/notebook-eval.js';
import { NOTEBOOK_CELL_KINDS, NOTEBOOK_FILE_SUFFIX, NOTEBOOK_HANDOFF_KEY, NOTEBOOK_LIMITS, emptyNotebook, isBlankNotebook, notebookFileName, notebookProblem, parseNotebook, serializeNotebook, utf8Bytes } from '@/utility/notebook-file.js';
import type { Notebook, NotebookCell, NotebookCellKind } from '@/utility/notebook-file.js';
import { notebookProblemText, notebookReadErrorText } from '@/utility/notebook-message.js';
import { NOTEBOOK_SAMPLES, buildNotebookSample } from '@/utility/notebook-samples.js';
import { NOTEBOOK_KEPT_KEY, NOTEBOOK_STORAGE_KEY, dropKept, loadNotebook, readKept, saveNotebook } from '@/utility/notebook-store.js';
import type { KeptNotebook } from '@/utility/notebook-store.js';
import { useNotebookResults } from '@/utility/notebook-view.js';
import type { NotebookItem } from '@/utility/notebook-view.js';
import { fetchWithLimit } from '@/utility/stl.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { genId } from '@/utility/id.js';
import { miLocalStorage } from '@/local-storage.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import bytes from '@/filters/bytes.js';
import * as os from '@/os.js';

const props = defineProps<{
	/** handoff なら、添付の帯が sessionStorage に置いたノートブックを読む */
	open?: string;
}>();

const ICONS: Record<NotebookCellKind, string> = {
	text: 'ti ti-align-left',
	calc: 'ti ti-calculator',
	plot: 'ti ti-chart-line',
	figure: 'ti ti-photo',
};
const UNDO_LIMIT = 50;
/** 同じ欄を続けて変えたとき、元に戻す 1 回にまとめる間 [ms] */
const MERGE_MS = 1000;
const SAVE_DELAY_MS = 500;

//#region 状態

/** 書き換えずに作り直す（元に戻すときは、前のものをそのまま使う） */
type State = {
	title: string;
	items: readonly NotebookItem[];
	/** どのノートブックの編集か。別の内容（ほかのタブの保存や、取り分けたもの）を開いたら、別の編集として付け直す */
	edit: string;
};

let lastId = 0;

function toState(book: Notebook, edit = genId()): State {
	return { title: book.title, items: book.cells.map(cell => ({ id: ++lastId, cell })), edit };
}

function toBook(s: State): Notebook {
	return { type: 'mech-notebook', version: 1, title: s.title, cells: s.items.map(i => i.cell) };
}

/**
 * 最後に読んだか書いた、端末の保存（ほかのタブが書き換えたかの見分けに使う）。
 * null にすると、いまの保存を別の編集の内容として、取り分けてから書く
 */
let saved: string | null = null;
/** それを保存した編集の印（同じ内容でも、別のタブで開いて保存していれば、そちらのもの） */
let savedBy: string | null = null;

function loadSaved(): Notebook {
	const { json: text, writer, read } = loadNotebook();
	saved = text;
	savedBy = writer;
	return read?.ok ? read.book : emptyNotebook();
}

const state = shallowRef<State>(toState(loadSaved()));
const items = computed(() => state.value.items);
const results = useNotebookResults(items);
const editing = ref(new Set<number>());

const json = computed(() => serializeNotebook(toBook(state.value)));
/** 最後に読んだか書いたときの、この画面の内容 */
let settled = json.value;
const size = computed(() => utf8Bytes(json.value));
const problem = computed(() => notebookProblem(toBook(state.value), size.value));
const problemText = computed(() => {
	const p = problem.value;
	if (p == null) return '';
	const text = notebookProblemText(p);
	return p.cell == null ? text : `${i18n.tsx._mech._notebook.cellName({ n: p.cell + 1, kind: i18n.ts._mech._notebook.kind[state.value.items[p.cell].cell.kind] })}: ${text}`;
});

const undoStack = shallowRef<readonly State[]>([]);
const redoStack = shallowRef<readonly State[]>([]);
let lastChange = { key: '', at: 0 };

/** 変える。key が前と同じ欄で、間が短ければ、元に戻す 1 回にまとめる */
function change(next: State, key = ''): void {
	const now = performance.now();
	if (key === '' || key !== lastChange.key || now - lastChange.at > MERGE_MS) undoStack.value = [...undoStack.value.slice(1 - UNDO_LIMIT), state.value];
	lastChange = { key, at: now };
	redoStack.value = [];
	state.value = next;
}

function undo(): void {
	const prev = undoStack.value.at(-1);
	if (prev == null) return;
	undoStack.value = undoStack.value.slice(0, -1);
	redoStack.value = [...redoStack.value, state.value];
	step(prev);
}

function redo(): void {
	const next = redoStack.value.at(-1);
	if (next == null) return;
	redoStack.value = redoStack.value.slice(0, -1);
	undoStack.value = [...undoStack.value, state.value];
	step(next);
}

/** 元に戻すか、やり直す。別の編集に移るなら、いまの内容は取り分けてから書く */
function step(to: State): void {
	lastChange = { key: '', at: 0 };
	if (to.edit !== state.value.edit) leaveEdit();
	state.value = to;
}

//#endregion

//#region 端末への保存

let saveTimer: number | null = null;
let notSavedShown = false;

/** 端末に保存していない内容があるか */
function isDirty(): boolean {
	return json.value !== settled;
}

/** 保存していない内容があれば（always なら無くても）、保存する。できなければ false */
function flushSave(always = false): boolean {
	if (saveTimer != null) window.clearTimeout(saveTimer);
	saveTimer = null;
	if (!(always || isDirty())) return true;
	// 上限を超えている間は、読み直せないので保存しない（前の保存が残る）
	if (problem.value != null) return false;
	try {
		saveNotebook(json.value, saved, state.value.edit, savedBy);
		savedBy = state.value.edit;
		saved = settled = json.value;
		notSavedShown = false;
		updateKept();
		return true;
	} catch {
		if (!notSavedShown) os.toast(i18n.ts._mech._notebook.notSaved);
		notSavedShown = true;
		return false;
	}
}

watch(state, () => {
	saveTimer ??= window.setTimeout(() => flushSave(), SAVE_DELAY_MS);
});

/** 別の編集に移る前に呼ぶ。いまの内容を保存し、次の保存で取り分けられるようにする（空かサンプルのままなら上書きしてよい）。保存できなければ false */
function leaveEdit(): boolean {
	if (isUntouched()) return true;
	// 別のタブがこの内容の続きを保存していれば、ここの内容は端末に無いので、書き戻してから離れる
	const ok = flushSave(miLocalStorage.getItem(NOTEBOOK_STORAGE_KEY) !== json.value);
	saved = null;
	return ok;
}

/** 別のタブが保存して、この編集とぶつかった内容 */
const kept = shallowRef<readonly KeptNotebook[]>([]);

function updateKept(): void {
	kept.value = readKept().filter(k => k.id !== state.value.edit).reverse();
}

updateKept();

/** 置き換えてよいかを聞いている数。答えるまでに画面の内容が変わると、見ていない内容を置き換えることになる */
let asking = 0;

/** 別のタブの保存に合わせる。保存していない内容があるときと、読めないときは、変えない */
function followSaved(apply: (next: State) => void): void {
	const now = miLocalStorage.getItem(NOTEBOOK_STORAGE_KEY);
	if (now == null || now === saved || asking > 0 || isDirty() || !parseNotebook(now).ok) return;
	apply(toState(loadSaved()));
	settled = json.value;
}

/** 何も変えていなければ、別のタブの保存に合わせる。変えていれば、次に保存するときに見比べる */
function followUntouched(): void {
	if (undoStack.value.length > 0 || redoStack.value.length > 0 || editing.value.size > 0) return;
	followSaved((next) => { state.value = next; });
}

/** 裏に回っているあいだに、別に開いた同じページが保存していれば、それに合わせる */
function syncSaved(): void {
	followSaved((next) => {
		change(next);
		editing.value = new Set();
	});
	// 裏に回る前に保存できていなければ、もう一度
	if (isDirty()) saveTimer ??= window.setTimeout(() => flushSave(), SAVE_DELAY_MS);
	updateKept();
}

function onStorage(ev: StorageEvent): void {
	if (ev.key === NOTEBOOK_KEPT_KEY) updateKept();
	if (ev.key === NOTEBOOK_STORAGE_KEY) followUntouched();
}

function keptTitle(k: KeptNotebook): string {
	const r = parseNotebook(k.json);
	return r.ok && r.book.title.trim() !== '' ? r.book.title : i18n.ts.untitled;
}

/** 取り分けた内容を開き、いまの内容と入れ替える */
function openKept(k: KeptNotebook): void {
	const r = parseNotebook(k.json);
	if (!r.ok) {
		os.alert({ type: 'error', text: notebookReadErrorText(r) });
		return;
	}
	const before = saved;
	notSavedShown = false;
	if (!leaveEdit()) {
		// いまの内容を保存できないので、入れ替えない
		saved = before;
		return;
	}
	editing.value = new Set();
	change(toState(r.book));
	// 保存すると、開いた方は取り分けから外れ、いままでの内容が代わりに入る
	flushSave();
	updateKept();
}

async function deleteKept(k: KeptNotebook): Promise<void> {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.tsx.deleteAreYouSure({ x: keptTitle(k) }) });
	if (canceled) return;
	dropKept(k.json);
	updateKept();
}

//#endregion

//#region セルの編集

const rootEl = useTemplateRef('rootEl');
const full = computed(() => state.value.items.length >= NOTEBOOK_LIMITS.cells);

function canAdd(kind: NotebookCellKind): boolean {
	const n = state.value.items.filter(i => i.cell.kind === kind).length;
	return !full.value && (kind !== 'plot' || n < NOTEBOOK_LIMITS.plots) && (kind !== 'figure' || n < NOTEBOOK_LIMITS.figures);
}

function newCell(kind: NotebookCellKind): NotebookCell {
	if (kind !== 'plot') return { kind, text: '' };
	return { kind, text: '', x: { name: 'x', unit: '', from: '0', to: '1' }, y: { unit: '', from: '', to: '' } };
}

/** セルのボタンに焦点を移す（押せなければ編集のボタンへ） */
function focusTool(id: number | undefined, act: string): void {
	nextTick(() => {
		const tools = id != null ? rootEl.value?.querySelector(`[data-cell="${id}"]`) : null;
		const target = tools?.querySelector<HTMLButtonElement>(`[data-act="${act}"]:not(:disabled)`)
			?? tools?.querySelector<HTMLButtonElement>('[data-act="edit"]')
			?? rootEl.value?.querySelector<HTMLButtonElement>('[data-add] button');
		target?.focus();
	});
}

function setEditing(id: number, on: boolean): void {
	const next = new Set(editing.value);
	if (on) next.add(id); else next.delete(id);
	editing.value = next;
}

function toggleEdit(id: number): void {
	setEditing(id, !editing.value.has(id));
}

function add(kind: NotebookCellKind, at: number): number | null {
	if (!canAdd(kind)) return null;
	const item = { id: ++lastId, cell: newCell(kind) };
	setEditing(item.id, true);
	change({ ...state.value, items: state.value.items.toSpliced(at, 0, item) });
	return item.id;
}

async function openAddMenu(ev: MouseEvent, at: number): Promise<void> {
	let added: number | null = null;
	await os.popupMenu(NOTEBOOK_CELL_KINDS.filter(canAdd).map(k => ({
		icon: ICONS[k],
		text: i18n.ts._mech._notebook.kind[k],
		action: () => { added = add(k, at); },
	})), ev.currentTarget ?? ev.target);
	// メニューは閉じると焦点を元のボタンに戻すので、そのあとで足したセルの欄に移す
	if (added != null) nextTick(() => rootEl.value?.querySelector<HTMLTextAreaElement>(`[data-cell="${added}"] textarea`)?.focus());
}

function move(i: number, by: -1 | 1): void {
	const list = [...state.value.items];
	const item = list.at(i);
	if (item == null || i + by < 0 || i + by >= list.length) return;
	list.splice(i, 1);
	list.splice(i + by, 0, item);
	change({ ...state.value, items: list });
	focusTool(item.id, by < 0 ? 'up' : 'down');
}

function remove(i: number): void {
	const list = state.value.items.toSpliced(i, 1);
	change({ ...state.value, items: list });
	focusTool(list.at(Math.min(i, list.length - 1))?.id, 'delete');
}

function setTitle(title: string): void {
	if (title !== state.value.title) change({ ...state.value, title }, 'title');
}

function setCell(id: number, cell: NotebookCell, field: string): void {
	const now = state.value.items.find(i => i.id === id)?.cell;
	if (now == null || (field === 'text' && now.text === cell.text)) return;
	change({ ...state.value, items: state.value.items.map(i => i.id === id ? { id, cell } : i) }, `${id}:${field}`);
}

/** 入力欄とスライダーの値を、計算の行に書き込む */
function setInput(id: number, line: number, value: number): void {
	const cell = state.value.items.find(i => i.id === id)?.cell;
	if (cell?.kind !== 'calc') return;
	setCell(id, { ...cell, text: setInputValue(cell.text, line, value) }, `line${line}`);
}

//#endregion

//#region 開く・保存・共有

/** 空か、サンプルのままか */
function isUntouched(): boolean {
	return isBlankNotebook(toBook(state.value)) || NOTEBOOK_SAMPLES.some(s => serializeNotebook(buildNotebookSample(s)) === json.value);
}

/** 置き換える。書きかけがあれば、先に聞く */
async function replaceWith(book: Notebook): Promise<void> {
	if (!isUntouched() && serializeNotebook(book) !== json.value) {
		asking++;
		const { canceled } = await os.confirm({ type: 'warning', title: i18n.ts._mech._notebook.replaceConfirm, text: i18n.ts._mech._notebook.replaceNote });
		asking--;
		if (canceled) {
			followUntouched();
			return;
		}
	}
	editing.value = new Set();
	change(toState(book, state.value.edit));
}

function loadText(text: string): void {
	const r = parseNotebook(text);
	if (r.ok) replaceWith(r.book);
	else os.alert({ type: 'error', text: notebookReadErrorText(r) });
}

/** 添付の帯から渡されたノートブックを受け取る（1 回だけ） */
function takeHandoff(): void {
	if (props.open !== 'handoff') return;
	let raw: string | null = null;
	try {
		raw = window.sessionStorage.getItem(NOTEBOOK_HANDOFF_KEY);
		window.sessionStorage.removeItem(NOTEBOOK_HANDOFF_KEY);
	} catch {
		// 使えなければ、書きかけのまま
	}
	if (raw != null) loadText(raw);
}

function saveFile(): void {
	const blob = new Blob([json.value], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = window.document.createElement('a');
	a.href = url;
	a.download = notebookFileName(state.value.title);
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileEl = useTemplateRef('fileEl');

function openFile(): void {
	fileEl.value?.click();
}

async function onFileChosen(ev: Event): Promise<void> {
	const input = ev.target as HTMLInputElement;
	const file = input.files?.[0];
	input.value = '';
	if (file == null) return;
	if (file.size > NOTEBOOK_LIMITS.fileBytes) {
		os.alert({ type: 'error', text: i18n.tsx._mech._caeFile.tooLarge({ max: bytes(NOTEBOOK_LIMITS.fileBytes) }) });
		return;
	}
	loadText(await file.text());
}

async function loadDrive(): Promise<void> {
	const files = await chooseDriveFile({ multiple: false });
	const f = files.at(0);
	if (f == null) return;
	try {
		const buf = await fetchWithLimit(f.url, NOTEBOOK_LIMITS.fileBytes);
		loadText(new TextDecoder().decode(buf));
	} catch {
		os.alert({ type: 'error', text: i18n.ts._mech._notebook._file.loadFailed });
	}
}

const withImages = ref(false);
const sharing = ref(false);
let imageAbort: AbortController | null = null;

/** 結果の画像を作る。やめるなら null */
async function makeImages(book: Notebook): Promise<Blob[] | null> {
	imageAbort = new AbortController();
	const { signal } = imageAbort;
	const { renderNotebookImages } = await import('@/utility/notebook-image.js');
	const made = await os.promiseDialog(renderNotebookImages(book, { signal }), () => {}, () => {});
	if (signal.aborted) return null;
	if (made != null && made.omitted === 0) return made.blobs;
	const { canceled } = await os.confirm({
		type: 'warning',
		text: made == null ? i18n.ts._mech._notebook.imagesFailed : i18n.tsx._mech._notebook.imagesOmitted({ n: made.omitted }),
	});
	return canceled ? null : made?.blobs ?? [];
}

/** 途中で上げられなかった共有。押し直したら、同じ内容なら続きから上げる（上がった分がドライブに 2 組できないように） */
let pendingShare: { key: string; images: Blob[]; files: Misskey.entities.DriveFile[] } | null = null;

/** 上げたファイルが、まだドライブにあるか。確かめられなければ、知らせて投げる */
async function isInDrive(file: Misskey.entities.DriveFile): Promise<boolean> {
	try {
		await misskeyApi('drive/files/show', { fileId: file.id });
		return true;
	} catch (err) {
		const { code, message } = err as Partial<Misskey.api.APIError>;
		if (code === 'NO_SUCH_FILE') return false;
		os.alert({ type: 'error', title: i18n.ts.failedToUpload, text: code == null ? i18n.ts.serverIsDead : `${message}\n${code}` });
		throw err;
	}
}

async function share(): Promise<void> {
	sharing.value = true;
	try {
		const book = toBook(state.value);
		const text = json.value;
		const title = book.title.trim() !== '' ? book.title : i18n.ts.untitled;
		const key = JSON.stringify([withImages.value, text]);
		if (pendingShare?.key !== key) {
			const made = withImages.value ? await makeImages(book) : [];
			if (made == null) return;
			pendingShare = { key, images: made, files: [] };
		}
		const { images, files } = pendingShare;
		const name = notebookFileName(book.title);
		const uploads = [
			() => uploadFile(new Blob([text], { type: 'application/json' }), { name }),
			...images.map((blob, i) => () => uploadFile(blob, {
				name: `${name.slice(0, -NOTEBOOK_FILE_SUFFIX.length)}-${i + 1}.png`,
				caption: i18n.tsx._mech._notebook.imageCaption({ title, n: i + 1, total: images.length }),
			})),
		];
		for (const [i, upload] of uploads.entries()) {
			// 前に上がった分は、そのあとドライブから消していたときだけ上げ直す
			if (i < files.length && await isInDrive(files[i])) continue;
			files[i] = await upload().filePromise;
		}
		pendingShare = null;
		os.post({ initialText: `${i18n.ts._mech._notebook.shareText}\n#MechNotebook`, initialFiles: files, instant: true });
	} catch {
		// 取りやめたとき・上げられなかったとき（アップロードの側で知らせる）
	} finally {
		sharing.value = false;
	}
}

//#endregion

function onPageHide(): void {
	flushSave();
}

onMounted(() => {
	window.addEventListener('pagehide', onPageHide);
	window.addEventListener('storage', onStorage);
	takeHandoff();
});
onActivated(() => {
	syncSaved();
	takeHandoff();
});
onDeactivated(() => {
	flushSave();
	imageAbort?.abort();
});
onBeforeUnmount(() => {
	flushSave();
	imageAbort?.abort();
	window.removeEventListener('pagehide', onPageHide);
	window.removeEventListener('storage', onStorage);
});

definePage(() => ({
	title: i18n.ts._mech._notebook.title,
	icon: 'ti ti-notebook',
}));
</script>

<style lang="scss" module>
.panel {
	padding: 12px 14px;
	display: flex;
	flex-direction: column;
	gap: 8px;
	min-width: 0;
}

.over {
	outline: solid 2px var(--MI_THEME-error);
	outline-offset: -2px;
}

.head,
.bar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.kind {
	flex: 1;
	font-size: 85%;
	opacity: 0.75;
	white-space: nowrap;
}

.tool {
	min-width: 30px;
	height: 30px;
	padding: 0 8px;
	border-radius: 6px;
	font-size: 90%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.35;
	}
}

.danger {
	color: var(--MI_THEME-error);
}

.active {
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
}

.preview {
	padding-top: 10px;
	border-top: solid 1px var(--MI_THEME-divider);
}

.usage {
	margin-left: auto;
	font-size: 80%;
	opacity: 0.75;
}

.subtitle {
	font-weight: bold;
}

.chip {
	padding: 3px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	font-size: 85%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.kept {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding-top: 8px;
	border-top: solid 1px var(--MI_THEME-divider);
	font-size: 85%;
}

.keptTitle {
	min-width: 0;
	overflow-wrap: anywhere;
}

.empty {
	padding: 24px 0;
	text-align: center;
	opacity: 0.75;
}

.note {
	font-size: 80%;
	opacity: 0.75;
}

.error {
	font-size: 85%;
	color: var(--MI_THEME-error);
}
</style>
