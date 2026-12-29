<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- パズルをまとめたページ（Mech-Misskey で追加。2026-12-16 のユーザーの決定で Mech Lab. から移した）。/games には MECH ORBIT の次にロゴで置く -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 900px;">
		<div class="_gaps">
			<MkMechPuzzleLogo :label="i18n.ts._mech._lab.puzzleHubTitle"/>
			<div :class="$style.lead">{{ i18n.ts._mech._lab.puzzleHubDesc }}</div>

			<div v-for="(k, i) in KINDS" :key="k.to" class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i :class="k.icon"></i> {{ k.title }}</div>
				<div :class="$style.note">{{ k.description }}</div>
				<div :class="$style.puzzles">
					<MkA v-for="(p, n) in k.puzzles" :key="p.key" :to="`${k.to}?puzzle=${p.key}`" :class="$style.puzzle">
						<span :class="$style.puzzleNo">{{ n + 1 }}</span>
						<span>{{ k.texts[p.key]?.title ?? p.key }}</span>
						<span v-if="records[i].stars.includes(p.key)" :class="$style.starDone" :title="i18n.ts._mech._lab.starred">★</span>
						<i v-else-if="records[i].solved.includes(p.key)" class="ti ti-circle-check" :class="$style.done" :aria-label="i18n.ts._mech._lab.done"></i>
					</MkA>
				</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { onActivated, onDeactivated, shallowRef } from 'vue';
import MkMechPuzzleLogo from '@/components/MkMechPuzzleLogo.vue';
import { GEAR_PUZZLES } from '@/utility/gear-puzzles.js';
import { ORBIT_PUZZLES } from '@/utility/orbit-puzzles.js';
import { LAMINATE_PUZZLES } from '@/utility/laminate-puzzles.js';
import { BRIDGE_PUZZLES } from '@/utility/bridge-puzzles.js';
import { LANDER_PUZZLES } from '@/utility/lander-puzzles.js';
import { DRAG_PUZZLES } from '@/utility/drag-puzzles.js';
import { miLocalStorage } from '@/local-storage.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

type PuzzleTexts = Record<string, { title: string } | undefined>;

type PuzzleKind = {
	/** 解くページ */
	to: string;
	icon: string;
	title: string;
	description: string;
	puzzles: readonly { key: string }[];
	/** 問題ごとの文 */
	texts: PuzzleTexts;
	/** 端末に残した、解いた問題の鍵の保存先。★ を取ったものは、末尾に Star を付けたところ */
	storageKey: `miux:mech${string}Puzzle`;
};

const KINDS: PuzzleKind[] = [
	{
		to: '/mech-sandbox',
		icon: 'ti ti-puzzle',
		title: i18n.ts._mech._gearPuzzle.title,
		description: i18n.ts._mech._lab.puzzleDesc,
		puzzles: GEAR_PUZZLES,
		texts: i18n.ts._mech._gearPuzzle as unknown as PuzzleTexts,
		storageKey: 'miux:mechGearPuzzle',
	},
	{
		to: '/mech-orbit',
		icon: 'ti ti-planet',
		title: i18n.ts._mech._orbitPuzzle.title,
		description: i18n.ts._mech._lab.orbitPuzzleDesc,
		puzzles: ORBIT_PUZZLES,
		texts: i18n.ts._mech._orbitPuzzle as unknown as PuzzleTexts,
		storageKey: 'miux:mechOrbitPuzzle',
	},
	{
		to: '/mech-laminate',
		icon: 'ti ti-stack-2',
		title: i18n.ts._mech._laminatePuzzle.title,
		description: i18n.ts._mech._lab.laminatePuzzleDesc,
		puzzles: LAMINATE_PUZZLES,
		texts: i18n.ts._mech._laminatePuzzle as unknown as PuzzleTexts,
		storageKey: 'miux:mechLaminatePuzzle',
	},
	{
		to: '/mech-bridge',
		icon: 'ti ti-building-bridge',
		title: i18n.ts._mech._bridgePuzzle.title,
		description: i18n.ts._mech._lab.bridgePuzzleDesc,
		puzzles: BRIDGE_PUZZLES,
		texts: i18n.ts._mech._bridgePuzzle as unknown as PuzzleTexts,
		storageKey: 'miux:mechBridgePuzzle',
	},
	{
		to: '/mech-lander',
		icon: 'ti ti-rocket',
		title: i18n.ts._mech._landerPuzzle.title,
		description: i18n.ts._mech._lab.landerPuzzleDesc,
		puzzles: LANDER_PUZZLES,
		texts: i18n.ts._mech._landerPuzzle as unknown as PuzzleTexts,
		storageKey: 'miux:mechLanderPuzzle',
	},
	{
		to: '/mech-drag',
		icon: 'ti ti-manual-gearbox',
		title: i18n.ts._mech._drag._puzzle.title,
		description: i18n.ts._mech._lab.dragPuzzleDesc,
		puzzles: DRAG_PUZZLES,
		texts: i18n.ts._mech._drag._puzzles as unknown as PuzzleTexts,
		storageKey: 'miux:mechDragPuzzle',
	},
];

function loadKeys(key: `miux:${string}`): string[] {
	try {
		const v = JSON.parse(miLocalStorage.getItem(key) ?? '[]');
		return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
	} catch {
		return [];
	}
}

function loadRecords() {
	return KINDS.map(k => ({ solved: loadKeys(k.storageKey), stars: loadKeys(`${k.storageKey}Star`) }));
}

const records = shallowRef(loadRecords());

// 課題を解いて戻ってきたとき（KeepAlive でページが残っている）にも、解いた印と ★ を読み直す。
// 初めて開いたときにも onActivated は呼ばれるが、もう読んであるので、一度隠れたあとだけにする
let hidden = false;

onDeactivated(() => {
	hidden = true;
});

onActivated(() => {
	if (hidden) records.value = loadRecords();
	hidden = false;
});

definePage(() => ({
	title: i18n.ts._mech._lab.puzzleHubTitle,
	icon: 'ti ti-puzzle',
}));
</script>

<style module lang="scss">
.lead {
	text-align: center;
	opacity: 0.85;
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
	color: color-mix(in srgb, #e09a00 75%, var(--MI_THEME-fg));
	font-weight: bold;
}

.done {
	margin-left: auto;
	color: color-mix(in srgb, #2fb36b 65%, var(--MI_THEME-fg));
}
</style>
