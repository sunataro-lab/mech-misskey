<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工房（Mech-Misskey で追加）: 機械の遊び場（砂場・CAE・粒子法・CFD・ゲーム）と、ノートで使える製図・計算の MFM の入口（mech.7 で MFM を分野ごとにまとめ、絞り込み・写すボタン・組み立て器を足した） -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<div :class="$style.hero">
				<div :class="$style.heroTitle"><i class="ti ti-tools"></i> {{ i18n.ts._mech._lab.title }}</div>
				<div :class="$style.heroDesc">{{ i18n.ts._mech._lab.description }}</div>
			</div>

			<div v-if="today" class="_panel" :class="$style.panel">
				<div :class="$style.mfmRow">
					<div :class="[$style.subtitle, $style.todayHead]" role="heading" aria-level="2"><i class="ti ti-calendar-star"></i> {{ i18n.ts._mech._lab.todayTitle }}<span :class="$style.todayName">{{ mfmName(today.name) }}</span></div>
					<button v-tooltip="i18n.ts._mech._lab.copy" class="_button" :class="$style.copy" :aria-label="i18n.ts._mech._lab.copy" @click="copyToClipboard(today.example)"><i class="ti ti-copy"></i></button>
				</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.todayDesc }}</div>
				<code :class="[$style.code, $style.todayCode]">{{ today.example }}</code>
				<div :class="$style.mfmBody"><Mfm :text="today.example"/></div>
			</div>

			<div :class="$style.cards">
				<!-- 年末のふりかえり。12 月と 1 月だけ、ログインしているときに出す -->
				<MkMechLinkCard v-if="showRecap" to="/mech-recap" icon="ti ti-calendar-stats" :title="i18n.tsx._mech._recap.title({ year: recapYear(undefined, now).toString() })" :description="i18n.ts._mech._recap.description"/>
				<MkMechLinkCard to="/mech-sandbox" icon="ti ti-settings" :title="i18n.ts._mech._sandbox.title" :description="i18n.ts._mech._lab.sandboxDesc"/>
				<MkMechLinkCard to="/mech-dynamics" icon="ti ti-atom" :title="i18n.ts._mech._dyn.title" :description="i18n.ts._mech._lab.dynamicsDesc"/>
				<MkMechLinkCard to="/mech-notebook" icon="ti ti-notebook" :title="i18n.ts._mech._notebook.title" :description="i18n.ts._mech._lab.notebookDesc"/>
				<MkMechLinkCard v-if="$i" to="/mech-mokumoku" icon="ti ti-coffee" :title="i18n.ts._mech._mokumoku.title" :description="i18n.ts._mech._lab.mokumokuDesc"/>
				<MkMechLinkCard to="/mech-live" icon="ti ti-broadcast" :title="i18n.ts._mech._live.title" :description="i18n.ts._mech._live.description"/>
				<MkMechLinkCard to="/mech-cae" icon="ti ti-chart-dots-3" :title="i18n.ts._mech._caeEditor.title" :description="i18n.ts._mech._lab.caeDesc"/>
				<MkMechLinkCard to="/mech-cae3" icon="ti ti-cube-3d-sphere" :title="i18n.ts._mech._cae3.title" :description="i18n.ts._mech._lab.cae3Desc"/>
				<MkMechLinkCard to="/mech-sph" icon="ti ti-feather" :title="i18n.ts._mech._sphLab.title" :description="i18n.ts._mech._lab.sphDesc"/>
				<MkMechLinkCard to="/mech-cfd" icon="ti ti-wind" :title="i18n.ts._mech._cfdLab.title" :description="i18n.ts._mech._lab.cfdDesc"/>
				<MkMechLinkCard to="/mech-sketch" icon="ti ti-scribble" :title="i18n.ts._mech._sketch.title" :description="i18n.ts._mech._lab.sketchDesc"/>
				<!-- ゲームとパズルは /mech-games にまとめた -->
				<MkMechLinkCard to="/mech-games" icon="ti ti-device-gamepad" :title="i18n.ts._mech._lab.gameHubTitle" :description="i18n.ts._mech._lab.gameHubDesc"/>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-math-function"></i> {{ i18n.ts._mech._lab.mfmTitle }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.mfmDesc }}</div>
				<MkInput v-model="query" type="search" :class="$style.search" :placeholder="i18n.ts._mech._lab.filter">
					<template #prefix><i class="ti ti-search"></i></template>
				</MkInput>
				<div v-for="g in groups" :key="g.field" :class="$style.group">
					<button class="_button" :class="$style.groupTitle" :aria-expanded="isOpen(g.field)" @click="toggleField(g.field)">
						<i :class="[$style.groupChevron, isOpen(g.field) ? 'ti ti-chevron-down' : 'ti ti-chevron-right']"></i>
						{{ i18n.ts._mech._lab.field[g.field] }}<span :class="$style.groupCount">{{ g.entries.length }}</span>
					</button>
					<div v-for="m in isOpen(g.field) ? g.entries : []" :key="m.name" :class="$style.mfm">
						<div :class="$style.mfmRow">
							<button class="_button" :class="$style.mfmHead" :aria-expanded="expanded === m.name" @click="expanded = expanded === m.name ? null : m.name">
								<span :class="$style.mfmName">{{ mfmName(m.name) }}</span>
								<i :class="[$style.mfmChevron, expanded === m.name ? 'ti ti-chevron-up' : 'ti ti-chevron-down']"></i>
								<code :class="$style.code">{{ m.example }}</code>
							</button>
							<button v-tooltip="i18n.ts._mech._lab.copy" class="_button" :class="$style.copy" :aria-label="i18n.ts._mech._lab.copy" @click="copyToClipboard(m.example)"><i class="ti ti-copy"></i></button>
						</div>
						<div v-if="expanded === m.name" :class="$style.mfmBody">
							<MkMechMfmBuilder :entry="m"/>
						</div>
					</div>
				</div>
				<div v-if="groups.length === 0" :class="$style.note">{{ i18n.ts._mech._lab.noMatch }}</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-math"></i> {{ i18n.ts._mech._lab.mathTitle }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.mathDesc }}</div>
				<div v-for="m in MATH_EXAMPLES" :key="m.name" :class="$style.mfm">
					<div :class="$style.mfmName">{{ i18n.ts._mech._lab.math[m.name] }}</div>
					<pre :class="[$style.code, $style.codeBlock]">{{ m.example }}</pre>
					<div :class="$style.mfmBody"><Mfm :text="m.example"/></div>
				</div>
				<div :class="[$style.note, $style.mathNote]">{{ i18n.ts._mech._lab.mathNote }}</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.mfmRow">
					<div :class="$style.tty">
						<div :class="$style.note"><i class="ti ti-terminal-2"></i> {{ i18n.ts._mech._lab.ttyDesc }}</div>
						<code :class="[$style.code, $style.todayCode]">{{ TTY_COMMAND }}</code>
					</div>
					<button v-tooltip="i18n.ts._mech._lab.copy" class="_button" :class="$style.copy" :aria-label="i18n.ts._mech._lab.copy" @click="copyToClipboard(TTY_COMMAND)"><i class="ti ti-copy"></i></button>
				</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { url } from '@@/js/config.js';
import MkInput from '@/components/MkInput.vue';
import MkMechLinkCard from '@/components/MkMechLinkCard.vue';
import MkMechMfmBuilder from '@/components/MkMechMfmBuilder.vue';
import { MFM_CATALOG, MFM_FIELDS, filterCatalog, todaysSample } from '@/utility/mech-mfm-catalog.js';
import { isRecapSeason, recapYear } from '@/utility/mech-recap.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { definePage } from '@/page.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';

/** 数式の書き方の見本（使い方のページと同じ書き方） */
const MATH_EXAMPLES = [
	{ name: 'inline', example: 'E = $\\frac{1}{2}mv^2$, \\(F = ma\\)' },
	{ name: 'display', example: '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$' },
	{ name: 'env', example: '\\begin{align}\nF &= ma \\\\\n\\tau &= I\\alpha \\tag{A}\n\\end{align}' },
	{ name: 'dollar', example: '\\$5' },
] as const;

/** ターミナルで読む文字の画面の開き方 */
const TTY_COMMAND = `curl ${url}/tty`;

/** 今日のサンプル（開いたときの日付で決める。開いたまま日付が変わっても替えない） */
const now = new Date();
const today = todaysSample(now);
const showRecap = $i != null && isRecapSeason(now);

const expanded = ref<string | null>(null);
const query = ref('');
/**
 * 開いている分野（はじめは全部閉じる。2026-12-15 のユーザーの決定）。絞り込みの言葉があるときは、当たった分野を開いて見せ、
 * そのあいだに閉じたものだけを closedInSearch に覚える（言葉が変わったら全部開き直す）
 */
const openFields = ref<Set<string>>(new Set());
const closedInSearch = ref<Set<string>>(new Set());
watch(query, () => { closedInSearch.value = new Set(); });

function isOpen(field: string): boolean {
	return query.value.trim() !== '' ? !closedInSearch.value.has(field) : openFields.value.has(field);
}

function toggleField(field: string): void {
	const searching = query.value.trim() !== '';
	const set = new Set(searching ? closedInSearch.value : openFields.value);
	if (set.has(field)) set.delete(field); else set.add(field);
	if (searching) closedInSearch.value = set; else openFields.value = set;
}

/** 分野ごとにまとめた見本（絞り込みの言葉に当たるものだけ。空の分野は出さない） */
const groups = computed(() => {
	const hits = filterCatalog(MFM_CATALOG, query.value, e => `${mfmName(e.name)} ${i18n.ts._mech._lab.field[e.field]}`);
	return MFM_FIELDS.map(field => ({ field, entries: hits.filter(e => e.field === field) })).filter(g => g.entries.length > 0);
});

function mfmName(name: string): string {
	return (i18n.ts._mech._lab.mfm as Record<string, string | undefined>)[name] ?? name;
}

definePage(() => ({
	title: i18n.ts._mech._lab.title,
	icon: 'ti ti-tools',
}));
</script>

<style module lang="scss">
.hero {
	text-align: center;
	padding: 16px 0 4px;
}

.heroTitle {
	font-size: 1.6em;
	font-weight: bold;
}

.heroDesc {
	margin-top: 8px;
	opacity: 0.85;
}

.cards {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
	gap: var(--MI-margin);
}

.panel {
	padding: 16px;
}

.subtitle {
	font-weight: bold;
}

.note {
	margin-top: 4px;
	font-size: 0.9em;
	opacity: 0.8;
}

.search {
	margin-top: 12px;
}

.group {
	margin-top: 16px;
}

.groupTitle {
	display: flex;
	align-items: center;
	gap: 0.4em;
	width: 100%;
	text-align: left;
	font-weight: bold;
	font-size: 0.95em;
	padding: 4px 0 2px;
	border-bottom: solid 2px var(--MI_THEME-accentedBg);
}

.groupChevron {
	opacity: 0.7;
}

.todayHead {
	flex: 1;
}

.todayName {
	margin-left: 0.6em;
	font-weight: normal;
	opacity: 0.8;
}

.todayCode {
	display: block;
	margin-top: 8px;
}

.groupCount {
	margin-left: 0.5em;
	font-weight: normal;
	font-size: 0.85em;
	opacity: 0.6;
}

.mfmRow {
	display: flex;
	gap: 8px;
	align-items: flex-start;
}

.copy {
	flex-shrink: 0;
	padding: 4px 6px;
	border-radius: 6px;
	opacity: 0.7;

	&:hover {
		opacity: 1;
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.mfm {
	margin-top: 8px;
	border-top: solid 0.5px var(--MI_THEME-divider);
	padding-top: 8px;
}

/* 1 行目に名前と矢印、2 行目に見本（狭い画面で名前が縦に潰れないよう） */
.mfmHead {
	display: grid;
	grid-template-columns: 1fr auto;
	gap: 4px 12px;
	align-items: center;
	flex: 1;
	min-width: 0;
	text-align: left;
}

.mfmChevron {
	grid-column: 2;
	grid-row: 1;
}

.code {
	justify-self: start;
	grid-column: 1 / -1;
	max-width: 100%;
	overflow-wrap: anywhere;
	font-size: 0.9em;
	padding: 2px 6px;
	border-radius: 4px;
	background: var(--MI_THEME-bg);
}

.mfmName {
	flex: 1;
	font-size: 0.9em;
	opacity: 0.8;
}

.mfmBody {
	margin-top: 8px;
}

.codeBlock {
	display: block;
	margin: 4px 0 0;
	white-space: pre-wrap;
	font-family: var(--MI-monospace, monospace);
}

.mathNote {
	margin-top: 12px;
}

.tty {
	flex: 1;
	min-width: 0;
}
</style>
