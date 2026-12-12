<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 工房（Mech-Misskey で追加）: 機械の遊び場（砂場・パズル・グライダー）と、ノートで使える製図・計算の MFM の入口 -->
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
				<MkA to="/mech-glider" class="_panel" :class="$style.card">
					<div :class="$style.cardIcon"><i class="ti ti-plane-tilt"></i></div>
					<div>
						<div :class="$style.cardTitle">{{ i18n.ts._mech._glider.title }}</div>
						<div :class="$style.cardDesc">{{ i18n.ts._mech._lab.gliderDesc }}</div>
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
				<div :class="$style.subtitle"><i class="ti ti-math-function"></i> {{ i18n.ts._mech._lab.mfmTitle }}</div>
				<div :class="$style.note">{{ i18n.ts._mech._lab.mfmDesc }}</div>
				<div v-for="m in MFM_EXAMPLES" :key="m.name" :class="$style.mfm">
					<button class="_button" :class="$style.mfmHead" :aria-expanded="expanded === m.name" @click="expanded = expanded === m.name ? null : m.name">
						<span :class="$style.mfmName">{{ mfmName(m.name) }}</span>
						<i :class="[$style.mfmChevron, expanded === m.name ? 'ti ti-chevron-up' : 'ti ti-chevron-down']"></i>
						<code :class="$style.code">{{ m.example }}</code>
					</button>
					<div v-if="expanded === m.name" :class="$style.mfmBody">
						<Mfm :text="m.example"/>
					</div>
				</div>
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
import { ref } from 'vue';
import { GEAR_PUZZLES } from '@/utility/gear-puzzles.js';
import { miLocalStorage } from '@/local-storage.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

/** フォークで足した MFM と、そのまま描ける見本（使い方のページの例と同じもの） */
const MFM_EXAMPLES = [
	{ name: 'naca', example: '$[naca 2412]' },
	{ name: 'windtunnel', example: '$[windtunnel 0012 aoa=-4]' },
	{ name: 'linkage', example: '$[linkage 40 100 120 80 point=50,20]' },
	{ name: 'gear', example: '$[gear m2 z20 z40]' },
	{ name: 'ra', example: '$[ra 1.6]' },
	{ name: 'gdt', example: '$[gdt position dia0.05(M) A B]' },
	{ name: 'unit', example: '$[unit 10 N*m to=kgf*m,lbf*ft]' },
	{ name: 'step', example: '$[step 10/(s^2+2s+10)]' },
	{ name: 'bode', example: '$[bode 1/(s(s+1)(s+2))]' },
	{ name: 'nyquist', example: '$[nyquist 2/((s+1)(s+2)(s+3))]' },
	{ name: 'pzmap', example: '$[pzmap (s+3)/(s^2+2s+5)]' },
	{ name: 'pid', example: '$[pid 1/((s+1)(s+2)(s+3)) kp=20]' },
	{ name: 'pendulum', example: '$[pendulum kp=40 kd=8]' },
	{ name: 'beam', example: '$[beam simple L=6 w=2 P=10@3]' },
	{ name: 'mohr', example: '$[mohr sx=80 sy=-20 txy=30]' },
	{ name: 'truss', example: '$[truss warren panels=4 span=12 h=3 P=10]' },
	{ name: 'buckling', example: '$[buckling L=1000 d=20 end=pinned]' },
	{ name: 'fft', example: '$[fft sin(2*pi*50*t)+0.5*sin(2*pi*120*t) fs=1000 n=1024]' },
	{ name: 'uncertainty', example: '$[uncertainty R=V/I V=5±0.01 I=0.1±0.001]' },
	{ name: 'bridge', example: '$[bridge half V=5 K=2.1 e=500]' },
	{ name: 'cae', example: '$[cae plate-hole w=200 h=100 r=10 load=10kN]' },
	{ name: 'cycle', example: '$[cycle otto r=10]' },
	{ name: 'heat', example: '$[heat L=100 left=100 right=conv h=25 mat=al]' },
	{ name: 'fin', example: '$[fin L=50 d=5 h=25 k=200 Tb=100 Tinf=20]' },
	{ name: 'hx', example: '$[hx Th=150 Tc=20 Ch=2000 Cc=4000 UA=1500 flow=counter]' },
	{ name: 'flow', example: '$[flow cylinder U=1 R=1 G=4]' },
	{ name: 'pipe', example: '$[pipe D=50 L=10 V=2 e=0.045]' },
	{ name: 'pump', example: '$[pump H0=30 Q0=0.02 Hs=5 K=20000]' },
	{ name: 'vib', example: '$[vib m=1 k=100 zeta=0.05 F=1 w=8]' },
	{ name: 'vib2', example: '$[vib2 m1=1 k1=100 m2=0.1 k2=8 c2=0.3]' },
	{ name: 'dpend', example: '$[dpend th1=120 th2=-10 d=0.01]' },
	{ name: 'critspeed', example: '$[critspeed L=1000 d=30 disk=300,5;700,10]' },
	{ name: 'balance', example: '$[balance planes=0,300 mass=0.2,100,0,50;0.1,80,120,250 rc=100 n=3000]' },
	{ name: 'countdown', example: '$[countdown 2027-01-01T00:00:00+09:00]' },
] as const;

/** 数式の書き方の見本（使い方のページと同じ書き方） */
const MATH_EXAMPLES = [
	{ name: 'inline', example: 'E = $\\frac{1}{2}mv^2$, \\(F = ma\\)' },
	{ name: 'display', example: '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$' },
	{ name: 'env', example: '\\begin{align}\nF &= ma \\\\\n\\tau &= I\\alpha \\tag{A}\n\\end{align}' },
	{ name: 'dollar', example: '\\$5' },
] as const;

const expanded = ref<string | null>(null);

function loadKeys(key: 'miux:mechGearPuzzle' | 'miux:mechGearPuzzleStar'): string[] {
	try {
		const v = JSON.parse(miLocalStorage.getItem(key) ?? '[]');
		return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
	} catch {
		return [];
	}
}

const solvedKeys = ref(loadKeys('miux:mechGearPuzzle'));
const starKeys = ref(loadKeys('miux:mechGearPuzzleStar'));

function puzzleTitle(key: string): string {
	return (i18n.ts._mech._gearPuzzle as unknown as Record<string, { title: string } | undefined>)[key]?.title ?? key;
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
	width: 100%;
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
