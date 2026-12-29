<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 添付の .csv を表とグラフで見る（Mech-Misskey で追加。mech.16）。最初は帯だけで、押したときにファイルを読む。本文に書く表のグラフは MkMfmCsv.vue -->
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
				<span :class="$style.icon"><i class="ti ti-table"></i></span>
				<b :class="$style.name" :title="media.name">{{ media.name }}</b>
				<span :class="$style.size">{{ bytes(media.size, 1) }}</span>
			</div>
			<div :class="$style.actions">
				<button v-if="(state === 'idle' || state === 'error') && !tooLarge" ref="toggleEl" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="open">
					<i class="ti ti-eye"></i> {{ i18n.ts.preview }}
				</button>
				<button v-else-if="state === 'ready' || state === 'loading'" ref="toggleEl" class="_button" :class="$style.action" type="button" @keydown.enter.stop @click.stop="close">
					<i class="ti ti-x"></i> {{ i18n.ts._mech._model.close }}
				</button>
				<a :class="$style.action" :href="media.url" :title="media.name" :download="media.name" @keydown.enter.stop @click.stop>
					<i class="ti ti-download"></i>
				</a>
			</div>
		</div>
		<div v-if="tooLarge && state === 'idle'" :class="$style.note">
			{{ i18n.tsx._mech._csvFile.tooLarge({ max: bytes(CSV_FILE_MAX_BYTES) }) }}
		</div>
		<div v-if="state === 'error'" :class="$style.note" role="alert">
			<i class="ti ti-alert-triangle"></i> {{ errorText }}
		</div>
		<div v-if="state === 'loading'" :class="$style.loading">
			<MkLoading :em="true"/>
			<span>{{ progress == null ? i18n.ts._mech._model.loading : i18n.tsx._mech._csvFile.reading({ p: Math.floor(progress * 100) }) }}</span>
		</div>
		<div v-if="state === 'ready' && table != null" :class="$style.body" @click.stop>
			<template v-if="numeric.length > 0">
				<!-- 選択の Enter で、ノートの折りたたみを動かさない -->
				<div :class="$style.controls" @keydown.enter.stop>
					<MkSelect v-model="xKey" :items="xItems" small :class="$style.select">
						<template #label>{{ i18n.ts._mech._csvFile.xAxis }}</template>
					</MkSelect>
					<div :class="$style.columns">
						<div :id="yLabelId" :class="$style.label">{{ i18n.tsx._mech._csvFile.yAxis({ max: CSV_FILE_MAX_SERIES }) }}</div>
						<div role="group" :aria-labelledby="yLabelId" :class="$style.chips">
							<button
								v-for="j in numeric"
								:key="j"
								class="_button"
								:class="[$style.chip, yColumns.includes(j) ? $style.chipOn : null]"
								type="button"
								:disabled="!yColumns.includes(j) && yColumns.length >= CSV_FILE_MAX_SERIES"
								:aria-pressed="yColumns.includes(j)"
								@click.stop="toggleY(j)"
							>
								{{ columnName(j) }}
							</button>
						</div>
					</div>
				</div>
				<div v-if="plot != null" :class="$style.plot">
					<MkMfmPlot :xRange="plot.x.range" :yRange="plot.y.range" :xTicks="plot.x.ticks" :yTicks="plot.y.ticks" :series="series" :ariaLabel="i18n.tsx._mech._csvFile.plot({ x: xName, y: yColumns.map(columnName).join(', ') })"/>
					<div :class="$style.legend">
						<MkMfmLegend :items="legend"/>
						<span :class="$style.xName">{{ xName }} <i class="ti ti-arrow-right"></i></span>
					</div>
				</div>
				<div v-else :class="$style.note">{{ i18n.ts._mech._csvFile.noPoints }}</div>
			</template>
			<div :class="$style.tableBox" tabindex="0" role="region" :aria-label="i18n.tsx._mech._csvFile.table({ name: media.name })" @keydown="onTableKey">
				<table :class="$style.table">
					<thead v-if="header">
						<tr>
							<th></th>
							<th v-for="j in columnList" :key="j" scope="col" :title="shown(0, j)">{{ shown(0, j) }}</th>
						</tr>
					</thead>
					<tbody>
						<tr v-for="i in bodyRows" :key="i">
							<th scope="row">{{ header ? i : i + 1 }}</th>
							<td v-for="j in columnList" :key="j" :class="Number.isFinite(table.values[j][i]) ? $style.numeric : null" :title="shown(i, j)">{{ shown(i, j) }}</td>
						</tr>
					</tbody>
				</table>
			</div>
			<div :class="$style.info">
				<MkSwitch v-if="table.rows > 1" v-model="header" :class="$style.switch">{{ i18n.ts._mech._csvFile.header }}</MkSwitch>
				<div v-for="(text, i) in notes" :key="i">{{ text }}</div>
			</div>
		</div>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onDeactivated, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import type { CsvTable } from '@/utility/csv-file.js';
import MkMfmLegend from '@/components/MkMfmLegend.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';
import number from '@/filters/number.js';
import { genId } from '@/utility/id.js';
import { shouldHideFileByDefault, canRevealFile } from '@/utility/sensitive-file.js';
import { holdBandFocus } from '@/utility/media-band-focus.js';
import { StlTooLargeError, fetchWithLimit } from '@/utility/stl.js';
import { CSV_FILE_MAX_BYTES } from '@/utility/preview-kind.js';
import { FileSlicer } from '@/utility/preview-slicer.js';
import {
	CSV_FILE_MAX_COLUMNS, CSV_FILE_MAX_POINTS, CSV_FILE_MAX_ROWS, CSV_FILE_MAX_SERIES, CSV_FILE_SHOWN_CELL, CSV_FILE_TABLE_ROWS,
	CsvBinaryError, csvPlot, decodeCsv, numericColumns, readCsv, shownCell, suggestColumns,
} from '@/utility/csv-file.js';

const props = defineProps<{
	media: Misskey.entities.DriveFile;
}>();

const yLabelId = `mk-media-csv-${genId()}`;
const hide = ref(shouldHideFileByDefault(props.media));
const rootEl = useTemplateRef('rootEl');
const tooLarge = computed(() => props.media.size > CSV_FILE_MAX_BYTES);

const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const errorText = ref('');
/** 読み取りの進み具合（0〜1）。ファイルを取っている間は null */
const progress = ref<number | null>(null);
const table = shallowRef<CsvTable | null>(null);
const encoding = ref<'utf-8' | 'shift_jis'>('utf-8');

const header = ref(false);
/** 横軸の列。-1 は行の番号 */
const xKey = ref(-1);
const yColumns = ref<number[]>([]);

const toggleEl = useTemplateRef('toggleEl');

let abort: AbortController | null = null;

/** 状態を変える。「見る」と「閉じる」のボタンが入れ替わるときは、フォーカスを代わりのボタンへ移す */
function setState(next: typeof state.value) {
	const focused = toggleEl.value != null && window.document.activeElement === toggleEl.value;
	state.value = next;
	if (focused) nextTick(() => toggleEl.value?.focus({ preventScroll: true }));
}

async function reveal() {
	const focusBand = holdBandFocus(rootEl.value);
	if (!(await canRevealFile(props.media))) return;
	hide.value = false;
	focusBand();
}

class EmptyTableError extends Error {}

async function open() {
	if (tooLarge.value) return;
	setState('loading');
	progress.value = null;
	abort = new AbortController();
	const signal = abort.signal;
	try {
		const buffer = await fetchWithLimit(props.media.url, CSV_FILE_MAX_BYTES, signal);
		if (signal.aborted) return;
		progress.value = 0;
		const decoded = decodeCsv(buffer);
		const t = await readCsv(decoded.text, new FileSlicer({ signal, onProgress: p => { progress.value = p; } }));
		if (signal.aborted) return;
		if (t.rows === 0) throw new EmptyTableError('no rows');
		encoding.value = decoded.encoding;
		table.value = t;
		header.value = t.header;
		const { x, y } = suggestColumns(t, t.header);
		xKey.value = x ?? -1;
		yColumns.value = y;
		setState('ready');
	} catch (err) {
		if (signal.aborted) return;
		console.warn('[MkMediaCsv]', err);
		errorText.value = err instanceof StlTooLargeError
			? i18n.tsx._mech._csvFile.tooLarge({ max: bytes(CSV_FILE_MAX_BYTES) })
			: err instanceof CsvBinaryError
				? i18n.ts._mech._csvFile.binary
				: err instanceof EmptyTableError
					? i18n.ts._mech._csvFile.empty
					: i18n.ts._mech._model.loadFailed;
		table.value = null;
		setState('error');
	} finally {
		// 閉じてすぐ開き直したときは、新しい読み取りの AbortController を消さない
		if (abort?.signal === signal) abort = null;
	}
}

function close() {
	abort?.abort();
	abort = null;
	table.value = null;
	setState('idle');
}

onDeactivated(() => {
	if (state.value === 'loading') close();
});

onUnmounted(() => {
	close();
});

// ---- 表 ----

const columnList = computed(() => Array.from({ length: table.value?.columns ?? 0 }, (_, j) => j));
/** 表に出す行（head の添字） */
const bodyRows = computed(() => {
	const from = header.value ? 1 : 0;
	const n = Math.min(CSV_FILE_TABLE_ROWS, (table.value?.head.length ?? 0) - from);
	return Array.from({ length: Math.max(0, n) }, (_, i) => i + from);
});

function shown(i: number, j: number): string {
	return shownCell(table.value?.head[i]?.[j] ?? '');
}

/** 表を動かすキーが、前後のノートへの移動などに使われないようにする */
function onTableKey(ev: KeyboardEvent) {
	if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
	if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Enter'].includes(ev.key)) ev.stopPropagation();
}

// ---- グラフ ----

const numeric = computed(() => table.value == null ? [] : numericColumns(table.value, header.value));

watch(numeric, (list) => {
	if (!list.includes(xKey.value)) xKey.value = -1;
	yColumns.value = yColumns.value.filter(j => list.includes(j));
});

function columnName(j: number): string {
	const name = header.value ? table.value?.head[0][j]?.trim() : '';
	return name != null && name !== '' ? short(name) : i18n.tsx._mech._csvFile.column({ n: j + 1 });
}

function short(name: string): string {
	const chars = Array.from(name);
	return chars.length > 24 ? `${chars.slice(0, 23).join('')}…` : name;
}

const xItems = computed(() => [
	{ value: -1, label: i18n.ts._mech._csvFile.rowNumber },
	...numeric.value.map(j => ({ value: j, label: columnName(j) })),
]);
const xName = computed(() => xKey.value < 0 ? i18n.ts._mech._csvFile.rowNumber : columnName(xKey.value));

function toggleY(j: number) {
	if (yColumns.value.includes(j)) {
		yColumns.value = yColumns.value.filter(k => k !== j);
	} else if (yColumns.value.length < CSV_FILE_MAX_SERIES) {
		yColumns.value = [...yColumns.value, j];
	}
}

const plot = computed(() => table.value == null ? null : csvPlot(table.value, header.value, xKey.value < 0 ? null : xKey.value, yColumns.value));
const series = computed(() => (plot.value?.series ?? []).map((points, i) => ({ points, style: i, dots: points.length === 1 })));
const legend = computed(() => yColumns.value.map((j, i) => ({ label: columnName(j), style: i, dots: series.value[i]?.dots })));

// ---- 表の下の文 ----

const notes = computed(() => {
	const t = table.value;
	if (t == null) return [];
	const p = plot.value;
	const rows = t.rows - (header.value ? 1 : 0);
	const out = [i18n.tsx._mech._csvFile.size({ r: number(rows), c: number(t.columns) })];
	if (encoding.value === 'shift_jis') out.push(i18n.ts._mech._csvFile.sjis);
	const commas = new Set(t.commas.filter(c => c != null));
	if (commas.size > 1) out.push(i18n.ts._mech._csvFile.commaMixed);
	else if (commas.has('decimal')) out.push(i18n.ts._mech._csvFile.commaDecimal);
	else if (commas.has('group')) out.push(i18n.ts._mech._csvFile.commaGroup);
	if (numeric.value.length === 0) out.push(i18n.ts._mech._csvFile.noNumbers);
	if (p != null && p.x.offset !== 0) out.push(i18n.tsx._mech._csvFile.offset({ name: xName.value, v: offsetText(p.x.offset) }));
	if (p != null && p.y.offset !== 0) out.push(i18n.tsx._mech._csvFile.offset({ name: i18n.ts._mech._csvFile.yAxisShort, v: offsetText(p.y.offset) }));
	if (p?.decimated) out.push(i18n.tsx._mech._csvFile.decimated({ max: number(CSV_FILE_MAX_POINTS) }));
	if (p != null && p.missing > 0) out.push(i18n.tsx._mech._csvFile.missing({ n: number(p.missing) }));
	if (rows > CSV_FILE_TABLE_ROWS) out.push(i18n.tsx._mech._csvFile.tableRows({ max: CSV_FILE_TABLE_ROWS }));
	if (t.rowsCut) out.push(i18n.tsx._mech._csvFile.rowsCut({ max: number(CSV_FILE_MAX_ROWS) }));
	if (t.timedOut) out.push(i18n.tsx._mech._csvFile.timedOut({ n: number(t.rows) }));
	if (t.columnsCut) out.push(i18n.tsx._mech._csvFile.columnsCut({ max: CSV_FILE_MAX_COLUMNS }));
	if (t.head.some(row => row.some(c => c.length > CSV_FILE_SHOWN_CELL))) out.push(i18n.tsx._mech._csvFile.cellsCut({ max: number(CSV_FILE_SHOWN_CELL) }));
	if (t.unclosed) out.push(i18n.ts._mech._csvFile.unclosed);
	return out;
});

function offsetText(v: number): string {
	return String(Number(v.toPrecision(12)));
}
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

.loading {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 4px;
	padding: 12px;
	font-size: 12px;
	opacity: 0.8;
}

.body {
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding: 4px 12px 8px;
	font-size: 12px;
	white-space: normal;
}

.controls {
	display: flex;
	flex-wrap: wrap;
	gap: 8px 16px;
}

.select {
	flex: 0 1 180px;
	min-width: 140px;
}

.columns {
	flex: 1 1 200px;
	min-width: 0;
}

.label {
	font-size: 0.85em;
	padding: 0 0 8px;
	opacity: 0.85;
}

.chips {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	max-height: 96px;
	overflow-y: auto;
}

.chip {
	padding: 4px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 999px;
	overflow-wrap: anywhere;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:disabled {
		opacity: 0.4;
	}
}

.chipOn {
	border-color: var(--MI_THEME-accent);
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
}

.plot {
	width: 100%;
}

.legend {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	gap: 2px 10px;
	margin-top: 2px;
}

.xName {
	margin-left: auto;
	opacity: 0.7;
	overflow-wrap: anywhere;
}

.tableBox {
	max-height: 260px;
	overflow: auto;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-accent);
		outline-offset: -2px;
	}
}

.table {
	border-collapse: separate;
	border-spacing: 0;
	font-size: 12px;

	th, td {
		max-width: 240px;
		padding: 3px 8px;
		border-bottom: solid 1px var(--MI_THEME-divider);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		text-align: left;
	}

	thead th {
		position: sticky;
		top: 0;
		background: var(--MI_THEME-panel);
	}

	tbody th {
		font-weight: normal;
		text-align: right;
		// opacity だと、動かないように固定した見出しの上に重なる
		color: color(from var(--MI_THEME-fg) srgb r g b / 0.6);
	}
}

.table td.numeric {
	text-align: right;
	font-variant-numeric: tabular-nums;
}

.info {
	display: flex;
	flex-direction: column;
	gap: 2px;

	> div {
		opacity: 0.8;
	}
}

.switch {
	margin-bottom: 4px;
}
</style>
