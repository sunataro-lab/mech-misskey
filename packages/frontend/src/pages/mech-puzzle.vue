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

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-puzzle"></i> {{ i18n.ts._mech._gearPuzzle.title }}</div>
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
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-planet"></i> {{ i18n.ts._mech._orbitPuzzle.title }}</div>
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
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-stack-2"></i> {{ i18n.ts._mech._laminatePuzzle.title }}</div>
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
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-building-bridge"></i> {{ i18n.ts._mech._bridgePuzzle.title }}</div>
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
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-rocket"></i> {{ i18n.ts._mech._landerPuzzle.title }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.landerPuzzleDesc }}</div>
				<div :class="$style.puzzles">
					<MkA v-for="(p, i) in LANDER_PUZZLES" :key="p.key" :to="`/mech-lander?puzzle=${p.key}`" :class="$style.puzzle">
						<span :class="$style.puzzleNo">{{ i + 1 }}</span>
						<span>{{ landerPuzzleTitle(p.key) }}</span>
						<span v-if="landerStarKeys.includes(p.key)" :class="$style.starDone" :title="i18n.ts._mech._lab.starred">★</span>
						<i v-else-if="landerSolvedKeys.includes(p.key)" class="ti ti-circle-check" :class="$style.done" :aria-label="i18n.ts._mech._lab.done"></i>
					</MkA>
				</div>
			</div>

			<div class="_panel" :class="$style.panel">
				<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-manual-gearbox"></i> {{ i18n.ts._mech._drag._puzzle.title }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.dragPuzzleDesc }}</div>
				<div :class="$style.puzzles">
					<MkA v-for="(p, i) in DRAG_PUZZLES" :key="p.key" :to="`/mech-drag?puzzle=${p.key}`" :class="$style.puzzle">
						<span :class="$style.puzzleNo">{{ i + 1 }}</span>
						<span>{{ dragPuzzleTitle(p.key) }}</span>
						<span v-if="dragStarKeys.includes(p.key)" :class="$style.starDone" :title="i18n.ts._mech._lab.starred">★</span>
						<i v-else-if="dragSolvedKeys.includes(p.key)" class="ti ti-circle-check" :class="$style.done" :aria-label="i18n.ts._mech._lab.done"></i>
					</MkA>
				</div>
			</div>

		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { onActivated, ref } from 'vue';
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

function loadKeys(key: 'miux:mechGearPuzzle' | 'miux:mechGearPuzzleStar' | 'miux:mechOrbitPuzzle' | 'miux:mechOrbitPuzzleStar' | 'miux:mechLaminatePuzzle' | 'miux:mechLaminatePuzzleStar' | 'miux:mechBridgePuzzle' | 'miux:mechBridgePuzzleStar' | 'miux:mechLanderPuzzle' | 'miux:mechLanderPuzzleStar' | 'miux:mechDragPuzzle' | 'miux:mechDragPuzzleStar'): string[] {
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
const landerSolvedKeys = ref(loadKeys('miux:mechLanderPuzzle'));
const landerStarKeys = ref(loadKeys('miux:mechLanderPuzzleStar'));
const dragSolvedKeys = ref(loadKeys('miux:mechDragPuzzle'));
const dragStarKeys = ref(loadKeys('miux:mechDragPuzzleStar'));

// 課題を解いて戻ってきたとき（KeepAlive でページが残っている）にも、解いた印と ★ を読み直す
onActivated(() => {
	solvedKeys.value = loadKeys('miux:mechGearPuzzle');
	starKeys.value = loadKeys('miux:mechGearPuzzleStar');
	orbitSolvedKeys.value = loadKeys('miux:mechOrbitPuzzle');
	orbitStarKeys.value = loadKeys('miux:mechOrbitPuzzleStar');
	laminateSolvedKeys.value = loadKeys('miux:mechLaminatePuzzle');
	laminateStarKeys.value = loadKeys('miux:mechLaminatePuzzleStar');
	bridgeSolvedKeys.value = loadKeys('miux:mechBridgePuzzle');
	bridgeStarKeys.value = loadKeys('miux:mechBridgePuzzleStar');
	landerSolvedKeys.value = loadKeys('miux:mechLanderPuzzle');
	landerStarKeys.value = loadKeys('miux:mechLanderPuzzleStar');
	dragSolvedKeys.value = loadKeys('miux:mechDragPuzzle');
	dragStarKeys.value = loadKeys('miux:mechDragPuzzleStar');
});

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

function landerPuzzleTitle(key: string): string {
	return (i18n.ts._mech._landerPuzzle as unknown as Record<string, { title: string } | undefined>)[key]?.title ?? key;
}

function dragPuzzleTitle(key: string): string {
	return (i18n.ts._mech._drag._puzzles as unknown as Record<string, { title: string } | undefined>)[key]?.title ?? key;
}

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
