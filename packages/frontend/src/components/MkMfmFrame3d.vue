<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[frame3d tower P=20]: 立体の骨組み（3D のはり要素）の変位・断面力・応力。回して見られる（Mech-Misskey で追加。mech.12） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="frame3d" :pendingHeight="model != null ? 450 : undefined" :error="seen ? view.error : null" :title="seen ? i18n.ts._mech._frame3d.title : ''">
	<template v-if="model != null && view.res != null">
		<span :class="$style.modes" role="group" :aria-label="i18n.ts._mech._viewSwitch">
			<button v-if="hasStress" class="_button" :class="[$style.modeButton, mode === 'stress' ? $style.active : null]" type="button" :aria-pressed="mode === 'stress'" @keydown.enter.stop @click="mode = 'stress'">{{ i18n.ts._mech._frame3d.modeStress }}</button>
			<button class="_button" :class="[$style.modeButton, mode === 'axial' ? $style.active : null]" type="button" :aria-pressed="mode === 'axial'" @keydown.enter.stop @click="mode = 'axial'">{{ i18n.ts._mech._frame3d.modeAxial }}</button>
			<button class="_button" :class="[$style.modeButton, mode === 'bending' ? $style.active : null]" type="button" :aria-pressed="mode === 'bending'" @keydown.enter.stop @click="mode = 'bending'">{{ i18n.ts._mech._frame3d.modeBending }}</button>
		</span>
		<MkMech3dView :frame="model.nodes" :lines="lines" :points="points" :arrows="arrows" :ariaLabel="ariaLabel"/>
		<span :class="$style.note">{{ mode === 'axial' ? i18n.ts._mech._frame3d.legendAxial : i18n.ts._mech._frame3d.legendBins }}</span>
		<MkMfmKnob v-model="scaleRatio" :label="i18n.ts._mech._frame3d.scale" :min="0" :max="2" :step="0.05" unit="×"/>
		<span :class="$style.info">
			<span><b>{{ i18n.tsx._mech._frame3d.maxDisp({ d: fmt(view.res.maxDisp, 3), node: view.res.maxDispNode + 1 }) }}</b></span>
			<span v-if="view.sigma != null">{{ i18n.tsx._mech._frame3d.maxSigma({ s: fmt(view.sigma.v, 3), member: view.sigma.name }) }}</span>
			<span v-if="view.tau != null">{{ i18n.tsx._mech._frame3d.maxTau({ t: fmt(view.tau.v, 3), member: view.tau.name }) }}</span>
			<span>{{ i18n.tsx._mech._frame3d.maxForces({ n: fmt(view.maxN, 3), m: fmt(view.maxM, 3), t: fmt(view.maxT, 3) }) }}</span>
			<span>{{ i18n.tsx._mech._frame3d.scaleInfo({ k: fmt(scaleRatio * view.auto, 3) }) }}</span>
		</span>
		<table :class="$style.table">
			<caption :class="$style.caption">{{ i18n.ts._mech._frame3d.reactions }}</caption>
			<thead>
				<tr><th scope="col">{{ i18n.ts._mech._frame3d.nodeHeader }}</th><th scope="col">Rx</th><th scope="col">Ry</th><th scope="col">Rz</th><th scope="col">|M|</th></tr>
			</thead>
			<tbody>
				<tr v-for="r in view.reactions" :key="r.node">
					<th scope="row">{{ r.node }}</th>
					<td>{{ fmt(r.r[0], 3) }}</td>
					<td>{{ fmt(r.r[1], 3) }}</td>
					<td>{{ fmt(r.r[2], 3) }}</td>
					<td>{{ r.m }}</td>
				</tr>
			</tbody>
		</table>
		<span v-if="view.moreReactions > 0" :class="$style.note">{{ i18n.tsx._mech._frame3d.reactionsMore({ n: view.moreReactions }) }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._frame3d.units }}</span>
		<span v-if="!hasStress" :class="$style.note">{{ i18n.ts._mech._frame3d.propsNote }}</span>
		<span :class="$style.note">{{ i18n.ts._mech._frame3d.note }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmKnob from '@/components/MkMfmKnob.vue';
import { autoScale, deformedShape, FRAME3D_MAX_LENGTH, FRAME3D_MAX_MEMBERS, FRAME3D_MAX_NODES, Frame3dError, modelSize, parseFrame3d, solveFrame3d } from '@/utility/frame3d.js';
import type { Frame3dModel, Frame3dResult, Vec3 } from '@/utility/frame3d.js';
import type { View3dArrow, View3dLine, View3dPoint } from '@/utility/mech-view3d.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const MkMech3dView = defineAsyncComponent(() => import('@/components/MkMech3dView.vue'));

const props = defineProps<{
	/** 関数の中身の原文（nodes= members= fix= pin= load= か、portal・tower・cantilever と E= sec= など） */
	source: string;
}>();

/** 反力の表に出す支点の数 */
const REACTION_ROWS = 6;

const seen = ref(false);
const scaleRatio = ref(1);

// 読むのは 1 回だけ（解くのは見えてから）
let model: Frame3dModel | null = null;
let parseError: string | null = null;
try {
	model = parseFrame3d(props.source);
} catch (err) {
	parseError = errorText(err);
}

const hasStress = model != null && model.section.kind !== 'props';
const mode = ref<'stress' | 'axial' | 'bending'>(hasStress ? 'stress' : 'bending');

function errorText(err: unknown): string {
	const t = i18n.ts._mech._frame3d;
	const tsx = i18n.tsx._mech._frame3d;
	if (!(err instanceof Frame3dError)) return t.invalid;
	switch (err.code) {
		case 'syntax': return err.detail !== '' ? tsx.syntax({ name: err.detail }) : t.invalid;
		case 'tooLong': return tsx.tooLong({ max: FRAME3D_MAX_LENGTH });
		case 'tooManyNodes': return tsx.tooManyNodes({ max: FRAME3D_MAX_NODES });
		case 'tooManyMembers': return tsx.tooManyMembers({ max: FRAME3D_MAX_MEMBERS });
		case 'section': return t.section;
		case 'material': return t.material;
		case 'member': return tsx.member({ name: err.detail });
		case 'noSupport': return t.noSupport;
		case 'noLoad': return t.noLoad;
		case 'mechanism': return t.mechanism;
		default: return t.invalid;
	}
}

// 解くのは見えてから 1 回だけ（表示の切り替えや倍率では解き直さない）
const solved = computed<{ res: Frame3dResult } | { error: string } | null>(() => {
	if (model == null || !seen.value) return null;
	try {
		return { res: solveFrame3d(model) };
	} catch (err) {
		return { error: errorText(err) };
	}
});

function memberName(k: number): string {
	if (model == null) return '';
	const [a, b] = model.members[k];
	return `${a + 1}-${b + 1}`;
}

/** 最大の値とその部材 */
function argMax(values: (number | null)[]): { v: number; name: string } | null {
	let best = -1;
	let v = -Infinity;
	values.forEach((x, i) => {
		if (x != null && x > v) { v = x; best = i; }
	});
	return best < 0 ? null : { v, name: memberName(best) };
}

const view = computed(() => {
	const none = { res: null as Frame3dResult | null, sigma: null, tau: null, maxN: 0, maxM: 0, maxT: 0, auto: 1, reactions: [] as { node: number; r: number[]; m: string }[], moreReactions: 0 };
	if (model == null) return { ...none, error: parseError ?? i18n.ts._mech._frame3d.invalid };
	const s = solved.value;
	if (s == null) return { ...none, error: null };
	if ('error' in s) return { ...none, error: s.error };
	const res = s.res;
	const fix = new Set(model.supports.filter(x => x.kind === 'fix').map(x => x.node));
	// 丸めの残り（いちばん大きい反力の 1e-9 倍まで）は 0 と出す
	const cut = (from: number, to: number) => 1e-9 * Math.max(...res.reactions.flatMap(r => r.r.slice(from, to).map(Math.abs)));
	const cutF = cut(0, 3);
	const cutM = Math.max(cut(3, 6), cutF * modelSize(model));
	const chop = (v: number, eps: number) => Math.abs(v) <= eps ? 0 : v;
	const reactions = res.reactions.slice(0, REACTION_ROWS).map(r => ({
		node: r.node + 1,
		r: r.r.slice(0, 3).map(v => chop(v, cutF)),
		m: fix.has(r.node) ? fmt(chop(Math.hypot(r.r[3], r.r[4], r.r[5]), cutM), 3) : '—',
	}));
	return {
		error: null,
		res,
		sigma: argMax(res.members.map(m => m.sigma)),
		tau: argMax(res.members.map(m => m.tau)),
		maxN: Math.max(...res.members.map(m => Math.abs(m.N))),
		maxM: Math.max(...res.members.map(m => m.Mmax)),
		maxT: Math.max(...res.members.map(m => Math.abs(m.T))),
		auto: autoScale(model, res),
		reactions,
		moreReactions: Math.max(0, res.reactions.length - REACTION_ROWS),
	};
});

/** 最大に対する割合で 4 つの色に分ける */
function bin(v: number, max: number): View3dLine['cls'] {
	const r = max > 0 ? v / max : 0;
	return r < 0.25 ? 'c0' : r < 0.5 ? 'c1' : r < 0.75 ? 'c2' : 'c3';
}

const lines = computed((): View3dLine[] => {
	const res = view.value.res;
	if (model == null || res == null) return [];
	const m = model;
	const original: View3dLine[] = m.members.map(([a, b]) => ({ pts: [m.nodes[a], m.nodes[b]], cls: 'muted' }));
	const shape = deformedShape(m, res, scaleRatio.value * view.value.auto);
	const members = res.members;
	let cls: View3dLine['cls'][];
	let width: (number | undefined)[] = members.map(() => undefined);
	if (mode.value === 'axial') {
		const maxN = Math.max(...members.map(x => Math.abs(x.N)));
		cls = members.map(x => x.N >= 0 ? 'tension' : 'compression');
		width = members.map(x => 1 + 3 * (maxN > 0 ? Math.abs(x.N) / maxN : 0));
	} else if (mode.value === 'stress') {
		const maxS = Math.max(...members.map(x => x.sigma ?? 0));
		cls = members.map(x => bin(x.sigma ?? 0, maxS));
	} else {
		const maxM = Math.max(...members.map(x => x.Mmax));
		cls = members.map(x => bin(x.Mmax, maxM));
	}
	return [...original, ...shape.map((pts, k) => ({ pts, cls: cls[k], width: width[k] }))];
});

const points = computed((): View3dPoint[] => {
	if (model == null) return [];
	const kind = new Map(model.supports.map(s => [s.node, s.kind]));
	return model.nodes.map((p, i) => ({ p, kind: kind.get(i) ?? 'node' }));
});

const arrows = computed((): View3dArrow[] => {
	if (model == null) return [];
	const m = model;
	return m.loads.flatMap((l) => {
		const n = Math.hypot(l.f[0], l.f[1], l.f[2]);
		if (!(n > 0)) return [];
		const d: Vec3 = [l.f[0] / n, l.f[1] / n, l.f[2] / n];
		return [{ p: m.nodes[l.node], d }];
	});
});

const ariaLabel = model != null ? i18n.tsx._mech._frame3d.view({ nodes: model.nodes.length, members: model.members.length }) : '';
</script>

<style module lang="scss">
.modes {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-bottom: 2px;
}

.modeButton {
	padding: 2px 10px;
	border: solid 1px var(--MI_THEME-divider);
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	font-size: 80%;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}
}

.active {
	border-color: var(--MI_THEME-accent);
	color: var(--MI_THEME-accent);
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 85%;
}

.table {
	font-size: 75%;
	font-family: monospace;
	border-collapse: collapse;

	th, td {
		padding: 0 6px;
		text-align: right;
	}

	thead th {
		border-bottom: solid 1px var(--MI_THEME-divider);
	}
}

.caption {
	text-align: left;
	font-family: initial;
	opacity: 0.8;
}

.note {
	font-size: 80%;
	opacity: 0.7;
}
</style>
