<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工房（Mech-Misskey で追加）: 機械の遊び場（砂場・パズル・グライダー・軌道）と、ノートで使える製図・計算の MFM の入口（mech.7 で MFM を分野ごとにまとめ、絞り込み・写すボタン・組み立て器を足した） -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div class="_gaps">
			<div :class="$style.hero">
				<div :class="$style.heroTitle"><i class="ti ti-tools"></i> {{ i18n.ts._mech._lab.title }}</div>
				<div :class="$style.heroDesc">{{ i18n.ts._mech._lab.description }}</div>
			</div>

			<div :class="$style.cards">
				<MkA to="/mech-sandbox" class="_panel" :class="$style.card">
					<div :class="$style.cardIcon"><i class="ti ti-settings"></i></div>
					<div>
						<div :class="$style.cardTitle">{{ i18n.ts._mech._sandbox.title }}</div>
						<div :class="$style.cardDesc">{{ i18n.ts._mech._lab.sandboxDesc }}</div>
					</div>
				</MkA>
				<MkA to="/mech-cae" class="_panel" :class="$style.card">
					<div :class="$style.cardIcon"><i class="ti ti-chart-dots-3"></i></div>
					<div>
						<div :class="$style.cardTitle">{{ i18n.ts._mech._caeEditor.title }}</div>
						<div :class="$style.cardDesc">{{ i18n.ts._mech._lab.caeDesc }}</div>
					</div>
				</MkA>
				<MkA to="/mech-sph" class="_panel" :class="$style.card">
					<div :class="$style.cardIcon"><i class="ti ti-feather"></i></div>
					<div>
						<div :class="$style.cardTitle">{{ i18n.ts._mech._sphLab.title }}</div>
						<div :class="$style.cardDesc">{{ i18n.ts._mech._lab.sphDesc }}</div>
					</div>
				</MkA>
				<MkA to="/mech-glider" class="_panel" :class="$style.card">
					<div :class="$style.cardIcon"><i class="ti ti-plane-tilt"></i></div>
					<div>
						<div :class="$style.cardTitle">{{ i18n.ts._mech._glider.title }}</div>
						<div :class="$style.cardDesc">{{ i18n.ts._mech._lab.gliderDesc }}</div>
					</div>
				</MkA>
				<MkA to="/mech-orbit" class="_panel" :class="$style.card">
					<div :class="$style.cardIcon"><i class="ti ti-rocket"></i></div>
					<div>
						<div :class="$style.cardTitle">{{ i18n.ts._mech._orbitGame.title }}</div>
						<div :class="$style.cardDesc">{{ i18n.ts._mech._lab.orbitDesc }}</div>
					</div>
				</MkA>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle"><i class="ti ti-puzzle"></i> {{ i18n.ts._mech._gearPuzzle.title }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.puzzleDesc }}</div>
				<div :class="$style.puzzles">
					<MkA v-for="(p, i) in GEAR_PUZZLES" :key="p.key" :to="`/mech-sandbox?puzzle=${p.key}`" :class="$style.puzzle">
						<span :class="$style.puzzleNo">{{ i + 1 }}</span>
						<span>{{ puzzleTitle(p.key) }}</span>
						<span v-if="starKeys.includes(p.key)" :class="$style.starDone" :title="i18n.ts._mech._lab.starred">★</span>
						<i v-else-if="solvedKeys.includes(p.key)" class="ti ti-circle-check" :class="$style.done" :aria-label="i18n.ts._mech._lab.done"></i>
					</MkA>
				</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle"><i class="ti ti-planet"></i> {{ i18n.ts._mech._orbitPuzzle.title }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.orbitPuzzleDesc }}</div>
				<div :class="$style.puzzles">
					<MkA v-for="(p, i) in ORBIT_PUZZLES" :key="p.key" :to="`/mech-orbit?puzzle=${p.key}`" :class="$style.puzzle">
						<span :class="$style.puzzleNo">{{ i + 1 }}</span>
						<span>{{ orbitPuzzleTitle(p.key) }}</span>
						<span v-if="orbitStarKeys.includes(p.key)" :class="$style.starDone" :title="i18n.ts._mech._lab.starred">★</span>
						<i v-else-if="orbitSolvedKeys.includes(p.key)" class="ti ti-circle-check" :class="$style.done" :aria-label="i18n.ts._mech._lab.done"></i>
					</MkA>
				</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle"><i class="ti ti-stack-2"></i> {{ i18n.ts._mech._laminatePuzzle.title }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.laminatePuzzleDesc }}</div>
				<div :class="$style.puzzles">
					<MkA v-for="(p, i) in LAMINATE_PUZZLES" :key="p.key" :to="`/mech-laminate?puzzle=${p.key}`" :class="$style.puzzle">
						<span :class="$style.puzzleNo">{{ i + 1 }}</span>
						<span>{{ laminatePuzzleTitle(p.key) }}</span>
						<span v-if="laminateStarKeys.includes(p.key)" :class="$style.starDone" :title="i18n.ts._mech._lab.starred">★</span>
						<i v-else-if="laminateSolvedKeys.includes(p.key)" class="ti ti-circle-check" :class="$style.done" :aria-label="i18n.ts._mech._lab.done"></i>
					</MkA>
				</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle"><i class="ti ti-building-bridge"></i> {{ i18n.ts._mech._bridgePuzzle.title }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.bridgePuzzleDesc }}</div>
				<div :class="$style.puzzles">
					<MkA v-for="(p, i) in BRIDGE_PUZZLES" :key="p.key" :to="`/mech-bridge?puzzle=${p.key}`" :class="$style.puzzle">
						<span :class="$style.puzzleNo">{{ i + 1 }}</span>
						<span>{{ bridgePuzzleTitle(p.key) }}</span>
						<span v-if="bridgeStarKeys.includes(p.key)" :class="$style.starDone" :title="i18n.ts._mech._lab.starred">★</span>
						<i v-else-if="bridgeSolvedKeys.includes(p.key)" class="ti ti-circle-check" :class="$style.done" :aria-label="i18n.ts._mech._lab.done"></i>
					</MkA>
				</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle"><i class="ti ti-math-function"></i> {{ i18n.ts._mech._lab.mfmTitle }}</div>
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
				<div :class="$style.subtitle"><i class="ti ti-math"></i> {{ i18n.ts._mech._lab.mathTitle }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.mathDesc }}</div>
				<div v-for="m in MATH_EXAMPLES" :key="m.name" :class="$style.mfm">
					<div :class="$style.mfmName">{{ i18n.ts._mech._lab.math[m.name] }}</div>
					<pre :class="[$style.code, $style.codeBlock]">{{ m.example }}</pre>
					<div :class="$style.mfmBody"><Mfm :text="m.example"/></div>
				</div>
				<div :class="[$style.note, $style.mathNote]">{{ i18n.ts._mech._lab.mathNote }}</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import MkInput from '@/components/MkInput.vue';
import MkMechMfmBuilder from '@/components/MkMechMfmBuilder.vue';
import { GEAR_PUZZLES } from '@/utility/gear-puzzles.js';
import { ORBIT_PUZZLES } from '@/utility/orbit-puzzles.js';
import { LAMINATE_PUZZLES } from '@/utility/laminate-puzzles.js';
import { BRIDGE_PUZZLES } from '@/utility/bridge-puzzles.js';
import { MFM_CATALOG, MFM_FIELDS, filterCatalog } from '@/utility/mech-mfm-catalog.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { miLocalStorage } from '@/local-storage.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

/** 数式の書き方の見本（使い方のページと同じ書き方） */
const MATH_EXAMPLES = [
	{ name: 'inline', example: 'E = $\\frac{1}{2}mv^2$, \\(F = ma\\)' },
	{ name: 'display', example: '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$' },
	{ name: 'env', example: '\\begin{align}\nF &= ma \\\\\n\\tau &= I\\alpha \\tag{A}\n\\end{align}' },
	{ name: 'dollar', example: '\\$5' },
] as const;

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

function loadKeys(key: 'miux:mechGearPuzzle' | 'miux:mechGearPuzzleStar' | 'miux:mechOrbitPuzzle' | 'miux:mechOrbitPuzzleStar' | 'miux:mechLaminatePuzzle' | 'miux:mechLaminatePuzzleStar' | 'miux:mechBridgePuzzle' | 'miux:mechBridgePuzzleStar'): string[] {
	try {
		const v = JSON.parse(miLocalStorage.getItem(key) ?? '[]');
		return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
	} catch {
		return [];
	}
}

const solvedKeys = ref(loadKeys('miux:mechGearPuzzle'));
const starKeys = ref(loadKeys('miux:mechGearPuzzleStar'));
const orbitSolvedKeys = ref(loadKeys('miux:mechOrbitPuzzle'));
const orbitStarKeys = ref(loadKeys('miux:mechOrbitPuzzleStar'));
const laminateSolvedKeys = ref(loadKeys('miux:mechLaminatePuzzle'));
const laminateStarKeys = ref(loadKeys('miux:mechLaminatePuzzleStar'));
const bridgeSolvedKeys = ref(loadKeys('miux:mechBridgePuzzle'));
const bridgeStarKeys = ref(loadKeys('miux:mechBridgePuzzleStar'));

function puzzleTitle(key: string): string {
	return (i18n.ts._mech._gearPuzzle as unknown as Record<string, { title: string } | undefined>)[key]?.title ?? key;
}

function orbitPuzzleTitle(key: string): string {
	return (i18n.ts._mech._orbitPuzzle as unknown as Record<string, { title: string } | undefined>)[key]?.title ?? key;
}

function laminatePuzzleTitle(key: string): string {
	return (i18n.ts._mech._laminatePuzzle as unknown as Record<string, { title: string } | undefined>)[key]?.title ?? key;
}

function bridgePuzzleTitle(key: string): string {
	return (i18n.ts._mech._bridgePuzzle as unknown as Record<string, { title: string } | undefined>)[key]?.title ?? key;
}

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

.card {
	display: flex;
	gap: 14px;
	align-items: center;
	padding: 16px;

	&:hover {
		text-decoration: none;
		background: var(--MI_THEME-panelHighlight);
	}
}

.cardIcon {
	flex-shrink: 0;
	display: grid;
	place-items: center;
	width: 52px;
	height: 52px;
	border-radius: 14px;
	background: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
	font-size: 26px;
}

.cardTitle {
	font-weight: bold;
}

.cardDesc {
	margin-top: 2px;
	font-size: 0.9em;
	opacity: 0.8;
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

.puzzles {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
	gap: 8px;
	margin-top: 12px;
}

.puzzle {
	display: flex;
	gap: 8px;
	align-items: center;
	padding: 10px 12px;
	border-radius: 10px;
	background: var(--MI_THEME-buttonBg);

	&:hover {
		text-decoration: none;
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.puzzleNo {
	display: grid;
	place-items: center;
	width: 1.6em;
	height: 1.6em;
	border-radius: 50%;
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
	font-size: 0.85em;
	font-weight: bold;
}

.starDone {
	margin-left: auto;
	color: #e09a00;
	font-weight: bold;
}

.done {
	margin-left: auto;
	color: #2fb36b;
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
</style>
