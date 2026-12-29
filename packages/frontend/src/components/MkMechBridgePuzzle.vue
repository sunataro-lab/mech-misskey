<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 橋を架けるゲーム（/mech-bridge?puzzle=…。Mech-Misskey で追加）。計算は画面だけで、「車を走らせる」を押すまで解かない。作りかけは端末に残す -->
<template>
<div class="_gaps">
	<div class="_panel" :class="$style.panel">
		<div :class="$style.head">
			<div>
				<div :class="$style.title" role="heading" aria-level="2"><i class="ti ti-building-bridge"></i> {{ index + 1 }}. {{ text.title }}</div>
				<div :class="$style.desc">{{ text.description }}</div>
				<div :class="$style.small">{{ vehicleText }}</div>
			</div>
			<div :class="$style.nav">
				<MkButton small rounded :disabled="index <= 0" :aria-label="i18n.ts._mech._bridgePuzzle.prev" @click="goto(index - 1)"><i class="ti ti-chevron-left"></i></MkButton>
				<span>{{ index + 1 }} / {{ BRIDGE_PUZZLES.length }}</span>
				<MkButton small rounded :disabled="index >= BRIDGE_PUZZLES.length - 1" :aria-label="i18n.ts._mech._bridgePuzzle.next" @click="goto(index + 1)"><i class="ti ti-chevron-right"></i></MkButton>
			</div>
		</div>
	</div>

	<div ref="stageEl" :class="$style.stage" @scroll.passive="updateMoreRight">
		<svg
			ref="svgEl"
			:class="$style.svg"
			:style="svgSize"
			:viewBox="viewBox"
			role="application"
			tabindex="0"
			:aria-label="sceneLabel"
			:aria-describedby="kbdHelpId"
			@keydown="onKeydown"
			@blur="onBlur"
			@pointerdown="onPointerDown"
			@pointerup="onPointerUp"
			@pointercancel="tap = null"
			@pointermove="onPointerMove"
			@pointerleave="hover = null"
		>
			<!-- 水と岸と支え（絵だけ） -->
			<rect :x="toX(puzzle.area.x0)" :y="toY(groundBottom + 0.9)" :width="(puzzle.area.x1 - puzzle.area.x0) * S" :height="0.9 * S" :class="$style.water"/>
			<path :d="banksPath" :class="$style.bank"/>
			<g v-for="(s, i) in supports" :key="`s${i}`">
				<rect v-if="s.kind === 'pier'" :x="toX(s.x - 0.6)" :y="toY(s.y)" :width="1.2 * S" :height="(s.y - groundBottom) * S" :class="$style.bank"/>
				<line v-else :x1="toX(s.x)" :y1="toY(0)" :x2="toX(s.x)" :y2="toY(s.y)" :class="$style.tower"/>
			</g>
			<!-- 入れない所 -->
			<rect v-for="(z, i) in puzzle.zones" :key="`z${i}`" :x="toX(z.x0)" :y="toY(z.y1)" :width="(z.x1 - z.x0) * S" :height="(z.y1 - z.y0) * S" :class="$style.zone"/>
			<!-- 格子 -->
			<circle v-for="g in gridPoints" :key="g.k" :cx="toX(g.x)" :cy="toY(g.y)" r="1.6" :class="$style.grid"/>
			<!-- 部材（壊れた部材は真ん中で 2 つに分けて描く） -->
			<g v-for="m in drawnMembers" :key="`m${m.e}`">
				<line
					v-for="(seg, k) in m.segs"
					:key="k"
					:x1="toX(seg[0][0])"
					:y1="toY(seg[0][1])"
					:x2="toX(seg[1][0])"
					:y2="toY(seg[1][1])"
					:stroke="m.color"
					:stroke-width="m.width"
					stroke-linecap="round"
					:class="[m.bad && $style.badMember, m.worst && $style.worstMember]"
				/>
			</g>
			<!-- 置きかけの線 -->
			<line v-if="ghost != null" :x1="toX(ghost[0][0])" :y1="toY(ghost[0][1])" :x2="toX(ghost[1][0])" :y2="toY(ghost[1][1])" :stroke-width="MATERIAL_STYLE[material].width" :class="$style.ghost"/>
			<!-- 節点 -->
			<circle v-for="n in drawnNodes" :key="`n${n.i}`" :cx="toX(n.p[0])" :cy="toY(n.p[1])" :r="n.anchor ? 5 : 3.5" :class="[$style.node, n.bad && $style.badNode]"/>
			<!-- 支点 -->
			<path v-for="(a, i) in puzzle.anchors" :key="`a${i}`" :d="anchorPath(a)" :class="$style.anchor"/>
			<!-- 置き始めの点 -->
			<circle v-if="pending != null" :cx="toX(pending[0])" :cy="toY(pending[1])" r="7" :class="$style.pending"/>
			<!-- キーボードで動かす十字 -->
			<path v-if="cursor != null" ref="cursorEl" :d="`M${toX(cursor[0]) - 9} ${toY(cursor[1])} h18 M${toX(cursor[0])} ${toY(cursor[1]) - 9} v18`" :class="$style.cursor"/>
			<!-- 車 -->
			<g v-if="car != null" :transform="`translate(0 ${car.drop * S})`">
				<rect v-for="(b, i) in car.bodies" :key="`b${i}`" :x="toX(b.x0)" :y="toY(b.y + 1.6)" :width="(b.x1 - b.x0) * S" :height="1.2 * S" rx="4" :class="$style.carBody"/>
				<circle v-for="(w, i) in car.wheels" :key="`w${i}`" :cx="toX(w[0])" :cy="toY(w[1] + 0.4)" :r="0.4 * S" :class="$style.wheel"/>
			</g>
		</svg>
	</div>
	<div :id="kbdHelpId" :class="$style.srOnly">{{ i18n.ts._mech._bridgePuzzle.kbdHelp }}</div>
	<div :class="$style.srOnly" aria-live="polite">{{ announce }}</div>
	<!-- 狭い画面で図が横に続くとき、右の岸が隠れていることを知らせる（右の端まで送ったら隠す）。
	     下の欄が上下に動かないよう、図が横に続く間は場所を取ったまま、見た目だけ隠す -->
	<div v-if="scrollable" :class="[$style.note, !moreRight && $style.hiddenNote]" :aria-hidden="!moreRight"><i class="ti ti-arrow-right"></i> {{ i18n.ts._mech._bridgePuzzle.scrollRight }}</div>

	<div class="_panel _gaps_m" :class="$style.panel">
		<div :class="$style.buttons">
			<MkButton v-for="k in BRIDGE_MATERIAL_KEYS" :key="k" rounded :primary="material === k" :aria-pressed="material === k" @click="material = k">
				<span :class="$style.swatch" :style="{ background: MATERIAL_STYLE[k].color }"></span> {{ materialName(k) }}
			</MkButton>
		</div>
		<div :class="$style.small">{{ materialHint }}</div>
		<div :class="$style.buttons">
			<MkButton rounded :primary="mode === 'build'" :aria-pressed="mode === 'build'" @click="setMode('build')"><i class="ti ti-pencil"></i> {{ i18n.ts._mech._bridgePuzzle.build }}</MkButton>
			<MkButton rounded :primary="mode === 'paint'" :aria-pressed="mode === 'paint'" @click="setMode('paint')"><i class="ti ti-brush"></i> {{ i18n.ts._mech._bridgePuzzle.paint }}</MkButton>
			<MkButton rounded :primary="mode === 'erase'" :aria-pressed="mode === 'erase'" @click="setMode('erase')"><i class="ti ti-eraser"></i> {{ i18n.ts._mech._bridgePuzzle.erase }}</MkButton>
			<MkButton rounded :disabled="history.length === 0" :aria-label="i18n.ts._mech._bridgePuzzle.undo" @click="undo"><i class="ti ti-arrow-back-up"></i></MkButton>
		</div>
		<div :class="$style.note">{{ modeHint }}</div>
		<div v-if="message !== ''" :class="$style.bad"><i class="ti ti-alert-triangle"></i> {{ message }}</div>
		<div :class="$style.result">
			<div>{{ i18n.ts._mech._bridgePuzzle.cost }}: <b>{{ costText(cost) }}</b>{{ i18n.ts._mech._punct.open }}{{ i18n.ts._mech._bridgePuzzle.par }} {{ puzzle.par }}{{ i18n.ts._mech._punct.close }}</div>
			<div :class="$style.small">{{ i18n.tsx._mech._bridgePuzzle.counts({ nodes: design.nodes.length.toString(), maxNodes: BRIDGE_LIMITS.nodes.toString(), members: design.members.length.toString(), maxMembers: BRIDGE_LIMITS.members.toString() }) }}</div>
		</div>
		<div :class="$style.buttons">
			<MkButton primary rounded :disabled="design.members.length === 0" @click="run"><i class="ti ti-truck"></i> {{ i18n.ts._mech._bridgePuzzle.run }}</MkButton>
			<MkButton v-if="result != null && result.disp != null && result.failure == null" rounded :aria-pressed="showDeform" @click="showDeform = !showDeform"><i class="ti ti-arrows-vertical"></i> {{ i18n.ts._mech._bridgePuzzle.deform }}</MkButton>
		</div>
		<div v-if="problems.length > 0" :class="$style.result">
			<div v-for="(t, i) in problemTexts" :key="i" :class="$style.bad"><i class="ti ti-alert-triangle"></i> {{ t }}</div>
		</div>
		<div v-if="result != null" :class="$style.result">
			<div v-if="result.failure != null" :class="$style.bad"><i class="ti ti-alert-triangle"></i> {{ failureText }}</div>
			<template v-else>
				<div v-if="worstText !== ''">{{ worstText }}</div>
				<div>{{ i18n.ts._mech._bridgePuzzle.maxDisp }}: <b>{{ (result.maxDisp * 1000).toFixed(1) }} mm</b><span v-if="showDeform && deformScale > 1">{{ i18n.ts._mech._punct.open }}{{ i18n.tsx._mech._bridgePuzzle.deformScale({ k: deformScale.toFixed(0) }) }}{{ i18n.ts._mech._punct.close }}</span></div>
				<div v-if="!result.pass" :class="$style.bad"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._bridgePuzzle.overloaded }}</div>
				<div v-else-if="star" :class="$style.good">★ {{ i18n.ts._mech._bridgePuzzle.starred }}</div>
				<div v-else :class="$style.good"><i class="ti ti-circle-check"></i> {{ i18n.tsx._mech._bridgePuzzle.solvedHint({ par: puzzle.par.toString() }) }}</div>
			</template>
		</div>
		<div :class="$style.buttons">
			<MkButton rounded @click="clearAll"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._bridgePuzzle.reset }}</MkButton>
			<MkButton v-if="passed && index < BRIDGE_PUZZLES.length - 1" primary rounded @click="goto(index + 1)">{{ i18n.ts._mech._bridgePuzzle.next }}</MkButton>
			<MkButton v-if="passed && $i != null" rounded @click="share"><i class="ti ti-share"></i> {{ i18n.ts._mech._bridgePuzzle.share }}</MkButton>
		</div>
		<div :class="$style.note">{{ i18n.tsx._mech._bridgePuzzle.note({ sf: BRIDGE_SF.toString() }) }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import {
	BRIDGE_LIMITS, BRIDGE_MATERIAL_KEYS, BRIDGE_MATERIALS, BRIDGE_SF,
	bridgeFromSave, bridgeToSave, checkDesign, designCost, emptyDesign, formatUse, runBridge, segmentCrossesZone,
} from '@/utility/bridge.js';
import type { BridgeDesign, BridgeMaterialKey, BridgeProblem, BridgeResult } from '@/utility/bridge.js';
import { BRIDGE_PUZZLES, bridgeStar } from '@/utility/bridge-puzzles.js';
import { miLocalStorage } from '@/local-storage.js';
import { useRouter } from '@/router.js';
import { genId } from '@/utility/id.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';

const props = defineProps<{
	index: number;
}>();

const SOLVED_KEY = 'miux:mechBridgePuzzle';
const STAR_KEY = 'miux:mechBridgePuzzleStar';
const DRAFT_PREFIX = 'miux:mechBridgeDraft:';

/** 図の 1 m の大きさ（SVG の単位） */
const S = 20;

const MATERIAL_STYLE: Record<BridgeMaterialKey, { color: string; width: number }> = {
	road: { color: '#e0b252', width: 6 },
	thin: { color: '#8fb8de', width: 3 },
	thick: { color: '#4f86c6', width: 4.5 },
	cable: { color: '#d9dde6', width: 1.6 },
};

const router = useRouter();
const svgEl = useTemplateRef<SVGSVGElement>('svgEl');
const stageEl = useTemplateRef<HTMLDivElement>('stageEl');
/** 図が横に続いていて、右にまだ隠れた所があるか */
const moreRight = ref(false);
/** 図が枠より広く、横に送れるか（このあいだは一言の場所を取ったままにする） */
const scrollable = ref(false);

function updateMoreRight() {
	const el = stageEl.value;
	scrollable.value = el != null && el.scrollWidth - el.clientWidth > 8;
	moreRight.value = el != null && el.scrollWidth - el.clientWidth - el.scrollLeft > 8;
}

let stageObserver: ResizeObserver | null = null;
onMounted(() => {
	updateMoreRight();
	if (typeof window.ResizeObserver === 'function' && stageEl.value != null) {
		stageObserver = new window.ResizeObserver(updateMoreRight);
		stageObserver.observe(stageEl.value);
	}
});
onUnmounted(() => {
	stageObserver?.disconnect();
	stageObserver = null;
});

const puzzle = computed(() => BRIDGE_PUZZLES[props.index]);

type Pt = [number, number];
type Mode = 'build' | 'paint' | 'erase';

const design = shallowRef<BridgeDesign>(emptyDesign(BRIDGE_PUZZLES[0]));
const history = ref<string[]>([]);
const material = ref<BridgeMaterialKey>('road');
const mode = ref<Mode>('build');
const pending = ref<Pt | null>(null);
const hover = ref<Pt | null>(null);
const message = ref('');
const result = shallowRef<BridgeResult | null>(null);
const problems = shallowRef<BridgeProblem[]>([]);
const showDeform = ref(true);

// 絵のコマ送りの状態。下の loadDraft（すぐに 1 回呼ぶ）が stopAnim で触るので、それより先に置く
/** 絵の時間 [s]。null なら止まった絵 */
const animT = ref<number | null>(null);
let rafId: number | null = null;
let lastNow: number | null = null;

/** 下書きを保存できないことを知らせたか（保存できるようになるまで 1 回だけ） */
let notSavedShown = false;

function draftKey(): `miux:${string}` {
	return `${DRAFT_PREFIX}${puzzle.value.key}`;
}

function loadDraft() {
	stopAnim();
	const p = puzzle.value;
	design.value = bridgeFromSave(p, miLocalStorage.getItem(draftKey())) ?? emptyDesign(p);
	history.value = [];
	pending.value = null;
	message.value = '';
	result.value = null;
	problems.value = [];
}

watch(() => props.index, loadDraft, { immediate: true });

/** 形を変える。変えたら前の結果は捨てる（押すまで解き直さない） */
function commit(next: BridgeDesign) {
	history.value.push(bridgeToSave(design.value));
	if (history.value.length > BRIDGE_LIMITS.undo) history.value.splice(0, history.value.length - BRIDGE_LIMITS.undo);
	design.value = next;
	afterChange();
}

function afterChange() {
	stopAnim();
	result.value = null;
	problems.value = [];
	try {
		miLocalStorage.setItem(draftKey(), bridgeToSave(design.value));
		notSavedShown = false;
	} catch {
		if (!notSavedShown) os.toast(i18n.ts._mech._storage.notSaved);
		notSavedShown = true;
	}
}

function undo() {
	const prev = history.value.pop();
	if (prev == null) return;
	const d = bridgeFromSave(puzzle.value, prev);
	if (d == null) return;
	design.value = d;
	pending.value = null;
	message.value = '';
	afterChange();
}

function clearAll() {
	pending.value = null;
	message.value = '';
	if (design.value.members.length === 0) return;
	commit(emptyDesign(puzzle.value));
}

function setMode(m: Mode) {
	mode.value = m;
	pending.value = null;
	message.value = '';
}

//#region 置く・消す・材料を変える

function samePt(a: Pt, b: Pt): boolean {
	return a[0] === b[0] && a[1] === b[1];
}

function insideOpen(pt: Pt, z: { x0: number; x1: number; y0: number; y1: number }): boolean {
	return pt[0] > z.x0 && pt[0] < z.x1 && pt[1] > z.y0 && pt[1] < z.y1;
}

function isAnchor(pt: Pt): boolean {
	return puzzle.value.anchors.some(a => a[0] === pt[0] && a[1] === pt[1]);
}

function placeError(pt: Pt): string | null {
	if (isAnchor(pt)) return null;
	const a = puzzle.value.area;
	if (pt[0] < a.x0 || pt[0] > a.x1 || pt[1] < a.y0 || pt[1] > a.y1) return i18n.ts._mech._bridgePuzzle.outside;
	if (puzzle.value.zones.some(z => insideOpen(pt, z))) return i18n.ts._mech._bridgePuzzle.inZone;
	return null;
}

function cloneDesign(d: BridgeDesign): BridgeDesign {
	return { nodes: d.nodes.map(n => [n[0], n[1]] as Pt), members: d.members.map(m => ({ ...m })) };
}

function nodeIndex(d: BridgeDesign, pt: Pt): number {
	const i = d.nodes.findIndex(n => samePt(n, pt));
	if (i >= 0) return i;
	d.nodes.push([pt[0], pt[1]]);
	return d.nodes.length - 1;
}

/** 部材につながっていない節点（支点を除く）を消して、番号を詰める */
function prune(d: BridgeDesign): BridgeDesign {
	const na = puzzle.value.anchors.length;
	const used = new Set<number>();
	for (const m of d.members) {
		used.add(m.a);
		used.add(m.b);
	}
	const map: number[] = [];
	const nodes: Pt[] = [];
	d.nodes.forEach((n, i) => {
		if (i < na || used.has(i)) {
			map[i] = nodes.length;
			nodes.push([n[0], n[1]]);
		}
	});
	return { nodes, members: d.members.map(m => ({ a: map[m.a], b: map[m.b], mat: m.mat })) };
}

function tapBuild(pt: Pt) {
	const err = placeError(pt);
	if (err != null) {
		message.value = err;
		return;
	}
	message.value = '';
	const a = pending.value;
	if (a == null) {
		pending.value = pt;
		return;
	}
	if (samePt(a, pt)) {
		pending.value = null;
		return;
	}
	const L = Math.hypot(pt[0] - a[0], pt[1] - a[1]);
	if (L > BRIDGE_MATERIALS[material.value].maxLen + 1e-9) {
		message.value = i18n.tsx._mech._bridgePuzzle.tooLong({ max: BRIDGE_MATERIALS[material.value].maxLen.toString() });
		return;
	}
	if (puzzle.value.zones.some(z => segmentCrossesZone(a, pt, z))) {
		message.value = i18n.ts._mech._bridgePuzzle.memberInZone;
		return;
	}
	const next = cloneDesign(design.value);
	const ia = nodeIndex(next, a);
	const ib = nodeIndex(next, pt);
	if (next.nodes.length > BRIDGE_LIMITS.nodes) {
		message.value = i18n.tsx._mech._bridgePuzzle.tooManyNodes({ n: BRIDGE_LIMITS.nodes.toString() });
		return;
	}
	const same = next.members.findIndex(m => (m.a === ia && m.b === ib) || (m.a === ib && m.b === ia));
	if (same >= 0) {
		if (next.members[same].mat === material.value) {
			message.value = i18n.ts._mech._bridgePuzzle.duplicate;
			return;
		}
		next.members[same].mat = material.value;
	} else {
		if (next.members.length >= BRIDGE_LIMITS.members) {
			message.value = i18n.tsx._mech._bridgePuzzle.tooManyMembers({ n: BRIDGE_LIMITS.members.toString() });
			return;
		}
		next.members.push({ a: ia, b: ib, mat: material.value });
	}
	commit(next);
	// 続けて引けるように、終わりの点から次を始める
	pending.value = pt;
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
	const dx = b[0] - a[0];
	const dy = b[1] - a[1];
	const len2 = dx * dx + dy * dy;
	const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
	return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** 指した所にいちばん近い部材（0.4 m 以内） */
function memberAt(p: Pt): number {
	const d = design.value;
	let best = -1;
	let bestD = 0.4;
	d.members.forEach((m, e) => {
		const dist = distToSegment(p, d.nodes[m.a], d.nodes[m.b]);
		if (dist < bestD) {
			bestD = dist;
			best = e;
		}
	});
	return best;
}

function tapErase(raw: Pt, pt: Pt) {
	const d = design.value;
	const na = puzzle.value.anchors.length;
	const ni = d.nodes.findIndex((n, i) => i >= na && samePt(n, pt) && Math.hypot(raw[0] - pt[0], raw[1] - pt[1]) < 0.35);
	if (ni >= 0) {
		const next = cloneDesign(d);
		next.members = next.members.filter(m => m.a !== ni && m.b !== ni);
		commit(prune(next));
		return;
	}
	const e = memberAt(raw);
	if (e < 0) return;
	const next = cloneDesign(d);
	next.members.splice(e, 1);
	commit(prune(next));
}

function tapPaint(raw: Pt) {
	const e = memberAt(raw);
	if (e < 0) return;
	const d = design.value;
	const m = d.members[e];
	if (m.mat === material.value) return;
	const L = Math.hypot(d.nodes[m.b][0] - d.nodes[m.a][0], d.nodes[m.b][1] - d.nodes[m.a][1]);
	if (L > BRIDGE_MATERIALS[material.value].maxLen + 1e-9) {
		message.value = i18n.tsx._mech._bridgePuzzle.tooLong({ max: BRIDGE_MATERIALS[material.value].maxLen.toString() });
		return;
	}
	message.value = '';
	const next = cloneDesign(d);
	next.members[e].mat = material.value;
	commit(next);
}

function toWorld(ev: PointerEvent): Pt | null {
	const svg = svgEl.value;
	if (svg == null) return null;
	const ctm = svg.getScreenCTM();
	if (ctm == null) return null;
	const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(ctm.inverse());
	return [p.x / S, -p.y / S];
}

function snap(p: Pt): Pt {
	return [Math.round(p[0]), Math.round(p[1])];
}

/** 押し始め（離したときに、ほとんど動いていなければ置く。ページを動かそうとして触れただけでは置かない） */
let tap: { id: number; x: number; y: number } | null = null;
/** これより動いたら、置く操作ではなくページを動かす操作とみなす [px] */
const TAP_SLOP = 8;

function onPointerDown(ev: PointerEvent) {
	if (ev.button !== 0) return;
	cursor.value = null;
	lastCursor = null;
	// 2 本目の指が来たら、置く操作ではなく拡大とみなす
	if (ev.pointerType === 'touch' && !ev.isPrimary) {
		tap = null;
		return;
	}
	tap = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
}

function onPointerUp(ev: PointerEvent) {
	const t = tap;
	tap = null;
	if (t == null || t.id !== ev.pointerId || Math.hypot(ev.clientX - t.x, ev.clientY - t.y) > TAP_SLOP) return;
	const raw = toWorld(ev);
	if (raw != null) press(raw);
}

/** 図の 1 点を押したときの処理（ポインターとキーボードの両方から） */
function press(raw: Pt) {
	if (mode.value === 'build') {
		const pt = snap(raw);
		// 選んだ点があるときに、マスの真ん中（どの格子の点からも半マスより遠い所）か置けない所を押したら、選択を外す（2026-12-16 のユーザーの要望）
		if (pending.value != null && (Math.hypot(raw[0] - pt[0], raw[1] - pt[1]) > 0.5 || placeError(pt) != null)) {
			pending.value = null;
			hover.value = null;
			message.value = '';
			return;
		}
		tapBuild(pt);
	} else if (mode.value === 'erase') tapErase(raw, snap(raw));
	else tapPaint(raw);
}

function onPointerMove(ev: PointerEvent) {
	if (tap != null && tap.id === ev.pointerId && Math.hypot(ev.clientX - tap.x, ev.clientY - tap.y) > TAP_SLOP) tap = null;
	if (ev.pointerType !== 'mouse' || pending.value == null) {
		hover.value = null;
		return;
	}
	const raw = toWorld(ev);
	hover.value = raw == null ? null : snap(raw);
}

//#region キーボード（矢印で十字を動かし、Enter・Space で押す、Delete で消す、Esc で選択を外す）

const kbdHelpId = `mk-mech-bridge-${genId()}`;
/** 十字の位置（キーボードで動かしている間だけ） */
const cursor = ref<Pt | null>(null);
/** 十字を隠したときの位置（道具を選んで戻ったとき、続きから動かせるように） */
let lastCursor: Pt | null = null;
const cursorEl = useTemplateRef<SVGPathElement>('cursorEl');
/** 読み上げの 1 行 */
const announce = ref('');

const ARROWS: Record<string, Pt> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

function onKeydown(ev: KeyboardEvent) {
	if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
	const dir = Object.hasOwn(ARROWS, ev.key) ? ARROWS[ev.key] : null;
	const isPress = ev.key === 'Enter' || ev.key === ' ';
	const isDelete = ev.key === 'Delete' || ev.key === 'Backspace';
	if (ev.key === 'Escape') {
		if (pending.value == null && cursor.value == null) return;
		pending.value = null;
		cursor.value = null;
		hover.value = null;
		message.value = '';
		announce.value = '';
	} else if (dir != null || isPress || isDelete) {
		const at = cursor.value ?? lastCursor ?? pending.value ?? [puzzle.value.anchors[0][0], puzzle.value.anchors[0][1]];
		if (dir != null) moveCursor(at, dir);
		else if (!ev.repeat) pressCursor(at, isDelete);
	} else {
		return;
	}
	ev.preventDefault();
	ev.stopPropagation();
}

function moveCursor(at: Pt, dir: Pt) {
	const a = puzzle.value.area;
	// 斜めの部材は格子の点から遠いので、材料を変える・消すときは半マスずつ動かす
	const step = mode.value === 'build' ? 1 : 0.5;
	const from: Pt = mode.value === 'build' ? snap(at) : at;
	const next: Pt = cursor.value == null ? from : [
		Math.min(a.x1, Math.max(a.x0, from[0] + dir[0] * step)),
		Math.min(a.y1, Math.max(a.y0, from[1] + dir[1] * step)),
	];
	cursor.value = lastCursor = next;
	hover.value = pending.value != null ? next : null;
	const what = isAnchor(next) ? i18n.ts._mech._bridgePuzzle.kbdAnchor : design.value.nodes.some(n => samePt(n, next)) ? i18n.ts._mech._bridgePuzzle.kbdNode : mode.value !== 'build' && memberAt(next) >= 0 ? i18n.ts._mech._bridgePuzzle.kbdMember : null;
	const pos = i18n.tsx._mech._bridgePuzzle.kbdAt({ x: next[0].toString(), y: next[1].toString() });
	announce.value = what == null ? pos : `${pos} ${what}`;
	void nextTick(() => cursorEl.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
}

function pressCursor(at: Pt, erase: boolean) {
	cursor.value = lastCursor = mode.value === 'build' && !erase ? snap(at) : at;
	const before = design.value;
	message.value = '';
	if (erase) {
		pending.value = null;
		tapErase(at, snap(at));
	} else {
		press(at);
	}
	hover.value = null;
	const diff = design.value.members.length - before.members.length;
	if (message.value !== '') announce.value = message.value;
	else if (diff > 0) announce.value = i18n.ts._mech._bridgePuzzle.kbdAdded;
	else if (diff < 0) announce.value = i18n.ts._mech._bridgePuzzle.kbdErased;
	else if (design.value !== before) announce.value = i18n.ts._mech._bridgePuzzle.kbdPainted;
	else if (mode.value === 'build' && !erase) announce.value = pending.value != null ? i18n.ts._mech._bridgePuzzle.kbdStart : i18n.ts._mech._bridgePuzzle.kbdUnselected;
	else announce.value = i18n.ts._mech._bridgePuzzle.kbdNothing;
}

watch(() => props.index, () => {
	cursor.value = null;
	lastCursor = null;
	announce.value = '';
});

function onBlur() {
	cursor.value = null;
	hover.value = null;
}

//#endregion

const ghost = computed<[Pt, Pt] | null>(() => (mode.value === 'build' && pending.value != null && hover.value != null && !samePt(pending.value, hover.value) ? [pending.value, hover.value] : null));

//#endregion

//#region 解く（押したときだけ）

function run() {
	pending.value = null;
	message.value = '';
	const r = runBridge(puzzle.value, design.value);
	if (!r.ok) {
		problems.value = r.problems;
		result.value = null;
		return;
	}
	problems.value = [];
	result.value = r.result;
	if (r.result.pass) {
		remember(SOLVED_KEY);
		if (bridgeStar(puzzle.value, true, r.result.cost)) remember(STAR_KEY);
	}
	startAnim();
}

const cost = computed(() => designCost(puzzle.value, design.value));
const passed = computed(() => result.value?.pass === true);
const star = computed(() => result.value != null && bridgeStar(puzzle.value, result.value.pass, result.value.cost));

function remember(key: typeof SOLVED_KEY | typeof STAR_KEY) {
	let keys: string[] = [];
	try {
		const v = JSON.parse(miLocalStorage.getItem(key) ?? '[]');
		if (Array.isArray(v)) keys = v.filter((k): k is string => typeof k === 'string');
	} catch {
		// 読めなければ空から
	}
	if (keys.includes(puzzle.value.key)) return;
	try {
		miLocalStorage.setItem(key, JSON.stringify([...keys, puzzle.value.key]));
	} catch {
		// 容量が足りなければ残せないが、結果は出す
	}
}

//#endregion

//#region 車が渡る絵と、崩れる絵（絵だけ。崩れ方は計算しない）

const CROSS_SECONDS = 4;
const FALL_SECONDS = 1.4;

const vehicleLen = computed(() => puzzle.value.vehicle.axles[puzzle.value.vehicle.axles.length - 1]);
const sStart = computed(() => puzzle.value.anchors[0][0] - 2);
const sEnd = computed(() => puzzle.value.anchors[1][0] + vehicleLen.value + 2);

/** 渡れなかったときに車が止まる位置（車の先頭）。車なしで持たないなら車は出さない */
const stopAt = computed<number | null>(() => {
	const r = result.value;
	if (r == null || r.pass) return null;
	if (r.failure != null) return r.failure.kind === 'tooHeavy' ? null : r.failure.at;
	return r.worst != null ? r.members[r.worst].at : null;
});

const failed = computed(() => result.value != null && !result.value.pass && !(result.value.failure?.kind === 'tooHeavy'));

function crossEndS(): number {
	if (!failed.value) return sEnd.value;
	return stopAt.value ?? sStart.value;
}

function totalSeconds(): number {
	const dist = Math.max(0, crossEndS() - sStart.value);
	const cross = failed.value && stopAt.value == null ? 0 : CROSS_SECONDS * dist / Math.max(1e-9, sEnd.value - sStart.value);
	return cross + (failed.value ? FALL_SECONDS : 0);
}

function loop(now: number) {
	if (animT.value == null) {
		rafId = null;
		return;
	}
	if (!window.document.hidden) {
		const dt = lastNow == null ? 0 : Math.min(0.05, (now - lastNow) / 1000);
		animT.value = Math.min(totalSeconds(), animT.value + dt);
	}
	lastNow = now;
	if (animT.value >= totalSeconds()) {
		rafId = null;
		return;
	}
	rafId = window.requestAnimationFrame(loop);
}

function startAnim() {
	stopAnim();
	// 押して始めるものなので、動きを減らす設定でも動かす（長くても数秒）
	animT.value = 0;
	lastNow = null;
	rafId = window.requestAnimationFrame(loop);
}

function stopAnim() {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	animT.value = null;
}

onUnmounted(stopAnim);

// ほかのページに移ったら（KeepAlive でページは残る）コマ送りを止め、戻ったら続きから
onDeactivated(() => {
	if (rafId != null) window.cancelAnimationFrame(rafId);
	rafId = null;
	lastNow = null;
});
onActivated(() => {
	if (rafId == null && animT.value != null && animT.value < totalSeconds()) rafId = window.requestAnimationFrame(loop);
});

/** 今の車の先頭の位置と、崩れ始めてからの時間 [s] */
const scene = computed<{ s: number; fall: number } | null>(() => {
	const t = animT.value;
	if (t == null || result.value == null) return null;
	const endS = crossEndS();
	const crossT = totalSeconds() - (failed.value ? FALL_SECONDS : 0);
	if (t <= crossT && crossT > 0) return { s: sStart.value + (endS - sStart.value) * (t / crossT), fall: 0 };
	return { s: endS, fall: failed.value ? t - crossT : 0 };
});

/** 崩れる絵の下がり [m]（節点ごとに少しずつずらす。下の水の高さで止める） */
function fallOf(n: number, fall: number, y: number): number {
	if (fall <= 0) return 0;
	const k = 0.7 + 0.3 * ((n * 7919) % 13) / 12;
	return Math.min(0.5 * 14 * fall ** 2 * k, Math.max(0, y - groundBottom.value));
}

//#endregion

//#region 図

// 問題が変わると図の幅も変わるので、隠れた所があるかを測り直す
watch(() => puzzle.value, () => { void nextTick(updateMoreRight); });

const groundBottom = computed(() => puzzle.value.area.y0 - 1);
const viewX0 = computed(() => puzzle.value.area.x0 - 4);
const viewX1 = computed(() => puzzle.value.area.x1 + 4);
const viewY1 = computed(() => puzzle.value.area.y1 + 2);
const viewBox = computed(() => `${viewX0.value * S} ${-viewY1.value * S} ${(viewX1.value - viewX0.value) * S} ${(viewY1.value - groundBottom.value) * S}`);
/** 格子 1 m あたりの画面の大きさの下限 [px]。狭い画面では、図を横に動かして見る（指で格子の点を狙えるように） */
const MIN_PX_PER_M = 24;
const svgSize = computed(() => ({
	minWidth: `${(viewX1.value - viewX0.value) * MIN_PX_PER_M}px`,
	maxHeight: `${Math.max(480, (viewY1.value - groundBottom.value) * MIN_PX_PER_M)}px`,
}));

function toX(x: number): number {
	return x * S;
}

function toY(y: number): number {
	return -y * S;
}

const banksPath = computed(() => {
	const a = puzzle.value.area;
	const yb = toY(groundBottom.value);
	const y0 = toY(0);
	return `M${toX(viewX0.value)} ${y0} L${toX(a.x0)} ${y0} L${toX(a.x0)} ${yb} L${toX(viewX0.value)} ${yb} Z `
		+ `M${toX(a.x1)} ${y0} L${toX(viewX1.value)} ${y0} L${toX(viewX1.value)} ${yb} L${toX(a.x1)} ${yb} Z`;
});

/** 支点の下の支え: 谷の中の支点は橋脚、岸の上の高い支点は塔（絵だけ） */
const supports = computed(() => {
	const a = puzzle.value.area;
	const out: { kind: 'pier' | 'tower'; x: number; y: number }[] = [];
	for (const [x, y] of puzzle.value.anchors) {
		if (x > a.x0 && x < a.x1) out.push({ kind: 'pier', x, y });
		else if (y > 0) out.push({ kind: 'tower', x, y });
	}
	return out;
});

const gridPoints = computed(() => {
	const a = puzzle.value.area;
	const out: { k: string; x: number; y: number }[] = [];
	for (let x = Math.ceil(a.x0); x <= a.x1; x++) {
		for (let y = Math.ceil(a.y0); y <= a.y1; y++) {
			if (puzzle.value.zones.some(z => insideOpen([x, y], z))) continue;
			out.push({ k: `${x},${y}`, x, y });
		}
	}
	return out;
});

function anchorPath(a: readonly [number, number]): string {
	const x = toX(a[0]);
	const y = toY(a[1]);
	return `M${x} ${y} L${x - 8} ${y + 12} L${x + 8} ${y + 12} Z`;
}

/** たわみを大きくして見せる倍率: いちばん動いた節点が 0.6 m に見えるように（等倍より小さくはしない） */
const deformScale = computed(() => {
	const r = result.value;
	if (r == null || r.disp == null) return 1;
	let max = 0;
	for (const u of r.disp) max = Math.max(max, Math.hypot(u[0], u[1]));
	return max > 0 ? Math.max(1, Math.min(2000, 0.6 / max)) : 1;
});

const badNodes = computed(() => {
	const s = new Set<number>();
	for (const p of problems.value) if ('node' in p) s.add(p.node);
	const f = result.value?.failure;
	if (f != null && f.kind === 'unstable' && f.node != null) s.add(f.node);
	return s;
});
const badMembers = computed(() => {
	const s = new Set<number>();
	for (const p of problems.value) if ('member' in p && p.member != null) s.add(p.member);
	return s;
});

const nodePos = computed<Pt[]>(() => {
	const d = design.value;
	const r = result.value;
	const sc = scene.value;
	const na = puzzle.value.anchors.length;
	const k = showDeform.value && r != null && r.failure == null ? deformScale.value : 0;
	return d.nodes.map((n, i) => {
		let x = n[0];
		let y = n[1];
		if (k > 0 && r != null && r.disp != null && r.disp[i] != null) {
			x += k * r.disp[i][0];
			y += k * r.disp[i][1];
		}
		if (sc != null && sc.fall > 0 && i >= na) y -= fallOf(i, sc.fall, y);
		return [x, y];
	});
});

function useColor(u: number): string {
	if (u > 1) return 'hsl(0, 85%, 58%)';
	return `hsl(${Math.round(120 * (1 - u))}, 70%, 55%)`;
}

const drawnMembers = computed(() => {
	const d = design.value;
	const r = result.value;
	const pos = nodePos.value;
	const breaking = scene.value != null && scene.value.fall > 0;
	return d.members.map((m, e) => {
		const p = pos[m.a];
		const q = pos[m.b];
		const res = r != null && r.failure == null ? r.members[e] : null;
		const over = res != null && res.use > 1;
		let segs: [Pt, Pt][] = [[p, q]];
		if (over && breaking) {
			// 壊れた部材は真ん中で切れて、両側に少し縮んで見える
			const gap = Math.min(0.4, 0.3 * (scene.value?.fall ?? 0));
			const mx = (p[0] + q[0]) / 2;
			const my = (p[1] + q[1]) / 2;
			const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
			const ux = (q[0] - p[0]) / L;
			const uy = (q[1] - p[1]) / L;
			segs = [[p, [mx - ux * gap, my - uy * gap]], [[mx + ux * gap, my + uy * gap], q]];
		}
		return {
			e,
			segs,
			color: res != null ? useColor(res.use) : MATERIAL_STYLE[m.mat].color,
			width: MATERIAL_STYLE[m.mat].width,
			bad: badMembers.value.has(e) || over,
			worst: r != null && r.worst === e && !r.pass,
		};
	});
});

const drawnNodes = computed(() => {
	const na = puzzle.value.anchors.length;
	return nodePos.value.map((p, i) => ({ i, p, anchor: i < na, bad: badNodes.value.has(i) }));
});

/** 道路の高さ（形を変える前の座標。道路の外は地面の高さ 0） */
const roadPath = computed<Pt[] | null>(() => {
	if (result.value == null) return null;
	const c = checkDesign(puzzle.value, design.value);
	return c.ok ? c.road.map(n => design.value.nodes[n]) : null;
});

function roadY(x: number): number {
	const path = roadPath.value;
	if (path == null) return 0;
	for (let k = 0; k + 1 < path.length; k++) {
		const [xa, ya] = path[k];
		const [xb, yb] = path[k + 1];
		if (x >= xa && x <= xb) return ya + (yb - ya) * (x - xa) / (xb - xa);
	}
	return 0;
}

const car = computed(() => {
	const sc = scene.value;
	if (sc == null || (failed.value && stopAt.value == null)) return null;
	const v = puzzle.value.vehicle;
	const wheels: Pt[] = v.axles.map(o => [sc.s - o, roadY(sc.s - o)]);
	// 車軸の間が 6 m より広ければ別の車として描く
	const bodies: { x0: number; x1: number; y: number }[] = [];
	let first = 0;
	for (let k = 1; k <= v.axles.length; k++) {
		if (k === v.axles.length || v.axles[k] - v.axles[k - 1] > 6) {
			const front = sc.s - v.axles[first] + 1;
			const rear = sc.s - v.axles[k - 1] - 1;
			bodies.push({ x0: rear, x1: front, y: Math.max(roadY(front - 1), roadY(rear + 1)) });
			first = k;
		}
	}
	return { wheels, bodies, drop: sc.fall > 0 ? 0.5 * 14 * sc.fall ** 2 : 0 };
});

//#endregion

//#region 文言

type PuzzleText = { title: string; description: string };
const text = computed<PuzzleText>(() => (i18n.ts._mech._bridgePuzzle as unknown as Record<string, PuzzleText | undefined>)[puzzle.value.key] ?? { title: puzzle.value.key, description: '' });

const vehicleText = computed(() => {
	const v = puzzle.value.vehicle;
	const name = (i18n.ts._mech._bridgePuzzle._vehicle as Record<string, string | undefined>)[puzzle.value.vehicleKey] ?? puzzle.value.vehicleKey;
	const total = v.loads.reduce((a, b) => a + b, 0);
	return i18n.tsx._mech._bridgePuzzle.vehicle({ name, axles: v.loads.map(l => `${l} kN`).join(' + '), total: total.toString() });
});

function materialName(k: BridgeMaterialKey): string {
	return (i18n.ts._mech._bridgePuzzle._material as Record<string, string | undefined>)[k] ?? k;
}

const materialHint = computed(() => {
	const m = BRIDGE_MATERIALS[material.value];
	const desc = (i18n.ts._mech._bridgePuzzle._materialDesc as Record<string, string | undefined>)[material.value] ?? '';
	return i18n.tsx._mech._bridgePuzzle.materialHint({ desc, cost: m.costPerM.toString(), max: m.maxLen.toString() });
});

const modeHint = computed(() => {
	switch (mode.value) {
		case 'paint': return i18n.ts._mech._bridgePuzzle.paintHint;
		case 'erase': return i18n.ts._mech._bridgePuzzle.eraseHint;
		default: return pending.value == null ? i18n.ts._mech._bridgePuzzle.buildHint : i18n.ts._mech._bridgePuzzle.buildNextHint;
	}
});

function costText(c: number): string {
	return Number.isInteger(c) ? c.toString() : c.toFixed(2);
}

function problemText(p: BridgeProblem): string {
	const t = i18n.ts._mech._bridgePuzzle._problem;
	switch (p.kind) {
		case 'tooManyNodes': return i18n.tsx._mech._bridgePuzzle.tooManyNodes({ n: BRIDGE_LIMITS.nodes.toString() });
		case 'tooManyMembers': return i18n.tsx._mech._bridgePuzzle.tooManyMembers({ n: BRIDGE_LIMITS.members.toString() });
		case 'noRoad': return t.noRoad;
		case 'roadBranch': return t.roadBranch;
		case 'roadBackward': return t.roadBackward;
		case 'roadSlope': return t.roadSlope;
		case 'roadBroken': return t.roadBroken;
		case 'tooLong': return t.tooLong;
		case 'memberInZone':
		case 'nodeInZone': return i18n.ts._mech._bridgePuzzle.inZone;
		case 'nodeOutside': return i18n.ts._mech._bridgePuzzle.outside;
		default: return t.broken;
	}
}

const problemTexts = computed(() => [...new Set(problems.value.map(problemText))].slice(0, 5));

const failureText = computed(() => {
	const f = result.value?.failure;
	const t = i18n.ts._mech._bridgePuzzle._failure;
	if (f == null) return '';
	switch (f.kind) {
		case 'unstable': return f.node != null ? t.unstable : t.unstableNoNode;
		case 'undetermined': return t.undetermined;
		default: return t.tooHeavy;
	}
});

const worstText = computed(() => {
	const r = result.value;
	if (r == null || r.worst == null) return '';
	const m = r.members[r.worst];
	const mat = design.value.members[r.worst]?.mat;
	if (mat == null) return '';
	const govern = (i18n.ts._mech._bridgePuzzle._govern as Record<string, string | undefined>)[m.govern] ?? m.govern;
	const at = m.at == null ? i18n.ts._mech._bridgePuzzle.noVehicle : i18n.tsx._mech._bridgePuzzle.vehicleAt({ x: m.at.toFixed(1) });
	return i18n.tsx._mech._bridgePuzzle.worst({ mat: materialName(mat), govern, use: formatUse(m.use), at });
});

const sceneLabel = computed(() => `${text.value.title}: ${vehicleText.value}`);

//#endregion

function goto(i: number) {
	const p = BRIDGE_PUZZLES[i];
	if (p != null) router.pushByPath(`/mech-bridge?puzzle=${p.key}`);
}

function share() {
	const r = result.value;
	if (r == null || !r.pass) return;
	const t = i18n.tsx._mech._bridgePuzzle.shareText({
		n: (props.index + 1).toString(),
		title: text.value.title,
		cost: costText(r.cost),
		par: puzzle.value.par.toString(),
		star: star.value ? ' ★' : '',
	});
	os.post({ initialText: `${t}\n#MechBridgePuzzle`, instant: true });
}
</script>

<style module lang="scss">
.panel {
	padding: 16px;
	border-radius: 16px;
}

.head {
	display: flex;
	gap: 12px;
	justify-content: space-between;
	flex-wrap: wrap;
}

.title {
	font-weight: bold;
	font-size: 110%;
}

.desc {
	margin-top: 4px;
}

.small {
	margin-top: 4px;
	font-size: 85%;
	opacity: 0.8;
}

.nav {
	display: flex;
	align-items: center;
	gap: 8px;
}

.stage {
	border-radius: 20px;
	overflow-x: auto;
	overflow-y: hidden;
	background: linear-gradient(#1d2433, #2b3550);
	border: solid 4px #2b3550;
}

.svg {
	display: block;
	width: 100%;
	touch-action: manipulation;
	user-select: none;
	cursor: crosshair;

	&:focus-visible {
		outline: solid 3px #ffd93d;
		outline-offset: -3px;
	}
}

.cursor {
	fill: none;
	stroke: #ffffff;
	stroke-width: 2.5;
	filter: drop-shadow(0 0 2px #0e1320);
}

.srOnly {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}

.water {
	fill: #2f6fa8;
	opacity: 0.8;
}

.bank {
	fill: #6b5a43;
	stroke: #3d3225;
	stroke-width: 2;
}

.tower {
	stroke: #9aa3b5;
	stroke-width: 6;
}

.zone {
	fill: rgba(255, 107, 107, 0.15);
	stroke: rgba(255, 107, 107, 0.6);
	stroke-width: 1.5;
	stroke-dasharray: 5 4;
}

.grid {
	fill: rgba(232, 236, 245, 0.35);
}

.node {
	fill: #e8ecf5;
	stroke: #0e1320;
	stroke-width: 1.5;
}

.badNode {
	fill: #ff6b6b;
}

.anchor {
	fill: #ffd93d;
	stroke: #0e1320;
	stroke-width: 1.5;
}

.pending {
	fill: none;
	stroke: #ffd93d;
	stroke-width: 2;
}

.ghost {
	stroke: #ffd93d;
	stroke-opacity: 0.6;
	stroke-dasharray: 6 4;
	stroke-linecap: round;
}

.badMember {
	stroke-dasharray: 8 4;
}

.worstMember {
	filter: drop-shadow(0 0 4px #ff6b6b);
}

.carBody {
	fill: #ff9f43;
	stroke: #0e1320;
	stroke-width: 1.5;
}

.wheel {
	fill: #1b1f2a;
	stroke: #e8ecf5;
	stroke-width: 1.5;
}

.swatch {
	display: inline-block;
	width: 10px;
	height: 10px;
	border-radius: 2px;
	vertical-align: middle;
}

.result {
	display: grid;
	gap: 4px;
	font-variant-numeric: tabular-nums;
}

.good {
	color: var(--MI_THEME-success);
	font-weight: bold;
}

.bad {
	color: var(--MI_THEME-error);
	font-weight: bold;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	justify-content: center;
}

.hiddenNote {
	visibility: hidden;
}

.note {
	font-size: 85%;
	opacity: 0.7;
}
</style>
