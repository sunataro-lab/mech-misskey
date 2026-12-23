<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 格子法の工房（2 次元の流れ。格子ボルツマン法 D2Q9・MRT。Mech-Misskey で追加。2026.12.0-mech.6）。計算は「流す」を押してから画面の Web Worker だけで行い、サーバーには送らない。共有は $[cfd …] の文をコピーして -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 1100px;">
		<div :class="$style.layout">
			<div class="_panel" :class="[$style.panel, $style.main]">
				<div :class="$style.row" role="group" :aria-label="i18n.ts._mech._cfdLab.kind">
					<MkButton v-for="k in CFD_KINDS" :key="k" small :primary="kind === k" :aria-pressed="kind === k" :disabled="running" @click="setKind(k)"><i :class="KIND_ICONS[k]"></i> {{ i18n.ts._mech._cfdLab.kinds[k] }}</MkButton>
				</div>
				<div :class="$style.note">{{ i18n.ts._mech._cfdLab.intro }}</div>
				<div :class="$style.note">
					{{ i18n.ts._mech._cfdLab.caveat }}
					<button class="_textButton" type="button" :aria-expanded="openNotes" :aria-label="i18n.tsx._mech._cfdLab.detailsOf({ name: i18n.ts._mech._cfdLab.limits })" @click="openNotes = !openNotes"><i :class="openNotes ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i> {{ i18n.ts.details }}</button>
				</div>
				<template v-if="openNotes">
					<div :class="$style.note">{{ i18n.ts._mech._cfdLab.method }}</div>
					<div :class="$style.note">{{ i18n.ts._mech._cfdLab.notes[kind] }}</div>
					<div :class="$style.note">{{ i18n.ts._mech._cfdLab.statsNote }}</div>
				</template>
				<!-- 画面の外に出たら止めるので、見ている入れ物を useCfdRun に渡す -->
				<div ref="boxEl" :class="$style.box">
					<MkCfdView v-if="info != null && snapshot != null" :info="info" :snapshot="snapshot" :show="show" :streamlines="streamlines" :particles="!reduceMotion && particles" :running="running" :maxHeight="420" :ariaLabel="sceneLabel"/>
				</div>
				<div :class="$style.row">
					<MkSelect v-model="show" :items="SHOW_ITEMS" small>
						<template #label>{{ i18n.ts._mech._cfdLab.show }}</template>
					</MkSelect>
					<MkSwitch v-model="streamlines">{{ i18n.ts._mech._cfdLab.streamlines }}</MkSwitch>
					<MkSwitch v-if="!reduceMotion" v-model="particles">{{ i18n.ts._mech._cfdLab.particles }}</MkSwitch>
				</div>
				<template v-if="plot != null">
					<MkMfmPlot v-bind="plot.axes" :series="plot.series" :hlines="plot.hlines" :bands="plot.bands" :xLabel="plot.xLabel" :yLabel="plot.yLabel" :ariaLabel="plot.label"/>
					<div :class="$style.note">{{ plot.legend }}</div>
				</template>
				<div :class="$style.info">
					<span v-if="snapshot != null && info != null">t* = {{ fmt(snapshot.t, 4) }} / {{ fmt(info.tEnd, 4) }}</span>
					<template v-if="flowResult != null">
						<!-- 最小・最大は流し始めの音の波が残って振れに見えるので出さない。C_L だけ振れの半分（振幅）を出す -->
						<span v-if="flowResult.cd != null">{{ i18n.tsx._mech._cfdLab.coefMean2({ name: i18n.ts._mech._cfdLab.cd, mean: fmt(flowResult.cd.mean, 4) }) }}</span>
						<span v-if="flowResult.cl != null">{{ i18n.tsx._mech._cfdLab.clAmp({ name: i18n.ts._mech._cfdLab.cl, mean: fmt(flowResult.cl.mean, 3), amp: fmt((flowResult.cl.max - flowResult.cl.min) / 2, 3) }) }}</span>
						<template v-if="flowResult.isCylinder && flowResult.hasData">
							<span v-if="flowResult.st != null">{{ i18n.tsx._mech._cfdLab.stLine({ st: fmt(flowResult.st.st, 3), n: flowResult.st.periods }) }}</span>
							<span v-else>{{ i18n.ts._mech._cfdLab.stNone }}</span>
						</template>
					</template>
					<template v-if="cavityResult != null">
						<span v-if="cavityResult.err != null">{{ i18n.tsx._mech._cfdLab.ghiaLine({ e: fmt(cavityResult.err, 3) }) }}</span>
						<span v-else-if="!cavityResult.hasTable">{{ i18n.ts._mech._cfdLab.ghiaNone }}</span>
					</template>
					<!-- 読み上げで知らせる入れ物は常に置き、中の文だけを出し入れする -->
					<span role="status" :class="state === 'diverged' || state === 'failed' || state === 'invalid' ? $style.ng : undefined"><template v-if="stateText != null">{{ stateText }}</template></span>
				</div>
				<div :class="$style.row">
					<MkButton v-if="!running" primary :disabled="input == null || state === 'unsupported'" @click="run"><i class="ti ti-player-play"></i> {{ i18n.ts._mech._sph.run }}</MkButton>
					<MkButton v-else danger @click="stop"><i class="ti ti-player-stop"></i> {{ i18n.ts._mech._sph.stop }}</MkButton>
				</div>
			</div>

			<div :class="$style.side">
				<!-- 条件 -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-adjustments"></i> {{ i18n.ts._mech._cfdLab.conditions }}</div>
					<div :class="$style.row">
						<template v-if="kind === 'naca'">
							<MkInput v-model="codeDraft" type="text" inputmode="numeric" :spellcheck="false" small :class="$style.num" :disabled="running">
								<template #label>{{ i18n.ts._mech._cfdLab.fields.code }}</template>
							</MkInput>
							<MkInput v-model="aoaDraft" type="number" small :class="$style.num" :disabled="running">
								<template #label>{{ i18n.ts._mech._cfdLab.fields.aoa }}</template>
								<template #suffix>°</template>
							</MkInput>
						</template>
						<MkInput v-model="reDraft" type="number" small :class="$style.num" :disabled="running">
							<template #label>{{ i18n.ts._mech._cfdLab.fields.re }}</template>
						</MkInput>
						<MkInput v-model="resDraft" type="number" small :class="$style.num" :disabled="running">
							<template #label>{{ i18n.ts._mech._cfdLab.fields.res[kind] }}</template>
						</MkInput>
						<MkInput v-model="tDraft" type="text" inputmode="decimal" :placeholder="String(CFD_RANGES[kind].tDefault)" small :class="$style.num" :disabled="running">
							<template #label>{{ i18n.ts._mech._cfdLab.fields.t }}</template>
						</MkInput>
					</div>
					<div :class="$style.note">{{ i18n.ts._mech._cfdLab.tCaption }}</div>
					<div :class="$style.note">{{ rangesText }}</div>
					<div :class="$style.row">
						<MkButton small :disabled="running" @click="resetDefaults"><i class="ti ti-restore"></i> {{ i18n.ts.resetToDefaultValue }}</MkButton>
					</div>
					<div v-if="planLines != null" :class="$style.note">
						<template v-for="(l, k) in planLines" :key="k">{{ l }}<br></template>
					</div>
					<div v-else :class="$style.error">{{ problemText }}</div>
				</div>

				<!-- 共有とエクスポート -->
				<div class="_panel" :class="$style.panel">
					<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-share"></i> {{ i18n.ts._mech._cfdLab.share }}</div>
					<div :class="$style.note">{{ i18n.ts._mech._cfdLab.shareNote }}</div>
					<div :class="$style.mfmRow">
						<code :class="$style.code">{{ mfmText ?? '—' }}</code>
						<MkButton small :disabled="mfmText == null" @click="copyMfm"><i class="ti ti-copy"></i> {{ i18n.ts.copy }}</MkButton>
					</div>
					<div :class="$style.row">
						<MkButton small :disabled="!canCsv" @click="saveCsv"><i class="ti ti-download"></i> {{ info?.kind === 'cavity' ? i18n.ts._mech._cfdLab.csvCenterline : i18n.ts._mech._cfdLab.csvHistory }}</MkButton>
					</div>
					<div :class="$style.note">{{ i18n.ts._mech._cfdLab.csvNote }}</div>
				</div>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue';
import MkButton from '@/components/MkButton.vue';
import MkCfdView from '@/components/MkCfdView.vue';
import MkInput from '@/components/MkInput.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { CFD_AOA_RANGE, CFD_KINDS, CFD_MAX_SOURCE, CFD_RANGES, CFD_THICKNESS_RANGE, cfdSource, nacaShape, parseCfd, planCfd } from '@/utility/cfd-cases.js';
import type { CfdInput, CfdKind } from '@/utility/cfd-cases.js';
import { GHIA_U, appendHistory, cavityCenterline, coefStats, emptyHistory, ghiaError, historyCsv, strouhal } from '@/utility/cfd-analysis.js';
import type { CfdHistory } from '@/utility/cfd-analysis.js';
import { useCfdRun } from '@/utility/cfd-run.js';
import { sphStateText } from '@/utility/sph-text.js';
import { axesOf } from '@/utility/mech-plot.js';
import { fmt } from '@/utility/mech-expr.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { prefer } from '@/preferences.js';
import { definePage } from '@/page.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** MFM の $[cfd] の中身（そこから開いたとき）。読むだけで、計算は押してから */
	mfm?: string;
}>();

type Range = readonly [number, number];

const KIND_ICONS: Record<CfdKind, string> = {
	cavity: 'ti ti-box',
	cylinder: 'ti ti-circle',
	naca: 'ti ti-plane-tilt',
};

/** 題材を選び直したときの Re・翼の番号・迎角（MFM の見本と同じ） */
const PRESETS: Record<CfdKind, { re: number; code: string; aoa: number }> = {
	cavity: { re: 100, code: '0012', aoa: 0 },
	cylinder: { re: 100, code: '0012', aoa: 0 },
	naca: { re: 500, code: '0012', aoa: 5 },
};

/** ?mfm= が読めればそれ、読めなければ既定（円柱 Re 100） */
function initial(): CfdInput {
	const m = props.mfm;
	if (m != null && m.length <= CFD_MAX_SOURCE) {
		const p = parseCfd(m);
		if (p != null) return p;
	}
	return parseCfd('cylinder re=100')!;
}

const first = initial();
const kind = ref<CfdKind>(first.kind);
const reDraft = ref<number>(first.re);
const resDraft = ref<number>(first.res);
/** 空欄なら t= を書かない（既定を計算の量の上限に収まるよう縮める） */
const tDraft = ref<string>(first.tGiven ? String(first.tEnd) : '');
const codeDraft = ref<string>(first.kind === 'naca' ? first.code : PRESETS.naca.code);
const aoaDraft = ref<number>(first.kind === 'naca' ? first.aoa : PRESETS.naca.aoa);

const openNotes = ref(false);

function setKind(k: CfdKind): void {
	if (running.value || kind.value === k) return;
	kind.value = k;
	resetDefaults();
}

function resetDefaults(): void {
	const k = kind.value;
	const p = PRESETS[k];
	reDraft.value = p.re;
	resDraft.value = CFD_RANGES[k].resDefault;
	tDraft.value = '';
	codeDraft.value = p.code;
	aoaDraft.value = p.aoa;
}

function num(v: number | string | null | undefined): number {
	if (v == null) return NaN;
	if (typeof v === 'string') return v.trim() === '' ? NaN : Number(v);
	return v;
}

/** 欄のままの入力（範囲は確かめていない） */
const draftInput = computed((): CfdInput => {
	const k = kind.value;
	const tText = tDraft.value.trim();
	const tGiven = tText !== '';
	return {
		kind: k,
		re: num(reDraft.value),
		res: num(resDraft.value),
		tEnd: tGiven ? num(tText) : CFD_RANGES[k].tDefault,
		code: k === 'naca' ? codeDraft.value.trim() : '',
		aoa: k === 'naca' ? num(aoaDraft.value) : 0,
		tGiven,
	};
});

// MFM の文に戻してから読み直す（ノートの $[cfd] と同じ確かめを通す）
const parsed = computed(() => parseCfd(cfdSource(draftInput.value)));
const planned = computed(() => parsed.value != null ? planCfd(parsed.value) : null);
/** 流せる入力（読めて、格子と計算の量が上限に収まる）。流せなければ null */
const input = computed((): CfdInput | null => parsed.value != null && planned.value?.ok === true ? parsed.value : null);

function outOf(v: number, r: Range): boolean {
	return !(v >= r[0] && v <= r[1]);
}

const problemText = computed((): string => {
	if (input.value != null) return '';
	const d = draftInput.value;
	const r = CFD_RANGES[d.kind];
	const L = i18n.ts._mech._cfdLab;
	if (d.kind === 'naca') {
		if (nacaShape(d.code) == null) return i18n.tsx._mech._cfdLab.codeInvalid({ min: CFD_THICKNESS_RANGE[0], max: CFD_THICKNESS_RANGE[1] });
		if (outOf(d.aoa, CFD_AOA_RANGE)) return i18n.tsx._mech._cfdLab.rangeOf({ name: L.fields.aoa, min: CFD_AOA_RANGE[0], max: CFD_AOA_RANGE[1] });
	}
	if (outOf(d.re, r.re)) return i18n.tsx._mech._cfdLab.rangeOf({ name: L.fields.re, min: r.re[0], max: r.re[1] });
	if (!Number.isInteger(d.res) || outOf(d.res, r.res)) return i18n.tsx._mech._cfdLab.intRangeOf({ name: L.fields.res[d.kind], min: r.res[0], max: r.res[1] });
	if (d.tGiven && outOf(d.tEnd, r.t)) return i18n.tsx._mech._cfdLab.rangeOf({ name: L.fields.t, min: r.t[0], max: r.t[1] });
	const p = planned.value;
	if (p != null && !p.ok) return L.problems[p.code];
	return i18n.ts._mech._sph.failed;
});

const rangesText = computed((): string => {
	const k = kind.value;
	const r = CFD_RANGES[k];
	const base = i18n.tsx._mech._cfdLab.ranges({ re0: r.re[0], re1: r.re[1], res0: r.res[0], res1: r.res[1], t0: r.t[0], t1: r.t[1] });
	return k === 'naca' ? `${base}${i18n.tsx._mech._cfdLab.rangesAoa({ a0: CFD_AOA_RANGE[0], a1: CFD_AOA_RANGE[1] })}` : base;
});

const planLines = computed((): string[] | null => {
	const p = planned.value;
	const d = parsed.value;
	if (p == null || !p.ok || d == null) return null;
	const pl = p.plan;
	const def = CFD_RANGES[d.kind].tDefault;
	return [
		i18n.tsx._mech._cfdLab.planGrid({ nx: pl.nx, ny: pl.ny, steps: pl.steps, tau: fmt(pl.tau, 4) }),
		!d.tGiven && pl.tEnd < def
			? i18n.tsx._mech._cfdLab.planEndShort({ t: fmt(pl.tEnd, 4), def })
			: i18n.tsx._mech._cfdLab.planEnd({ t: fmt(pl.tEnd, 4) }),
	];
});

//#region 計算

const boxEl = useTemplateRef('boxEl');
/** 力の係数の記録（様子には前の様子からの差だけが付いてくるので、ここでつなぐ） */
const history = shallowRef<CfdHistory>(emptyHistory());

const { info, snapshot, state, prepare, start, stop } = useCfdRun(boxEl, () => input.value, s => {
	if (s.hist.t.length > 0) history.value = appendHistory(history.value, s.hist);
});

const running = computed(() => state.value === 'running');
const stateText = computed(() => {
	const text = sphStateText(state.value);
	// 翼は迎角が大きく τ が 0.5 に近いと発散しやすいので、変える引数を添える
	return state.value === 'diverged' && (info.value?.kind ?? kind.value) === 'naca' ? i18n.tsx._mech._cfd.divergedAirfoil({ text: text ?? '' }) : text;
});

function run(): void {
	if (input.value == null || running.value || state.value === 'unsupported') return;
	history.value = emptyHistory();
	start();
}

// 入力が変わったら、初めの形を描き直す（流体は解かない）。流している間は欄を変えられない
const sourceKey = computed(() => input.value != null ? cfdSource(input.value) : null);
watch(sourceKey, () => {
	history.value = emptyHistory();
	prepare();
});
prepare();

//#endregion

//#region 結果

const flowResult = computed(() => {
	const i = info.value;
	if (i == null || i.kind === 'cavity') return null;
	const h = history.value;
	return {
		isCylinder: i.kind === 'cylinder',
		hasData: h.t.length > 0,
		cd: coefStats(h, 'cd'),
		cl: coefStats(h, 'cl'),
		st: i.kind === 'cylinder' ? strouhal(h) : null,
	};
});

function ghiaTable(re: number): readonly [number, number][] | null {
	return Object.hasOwn(GHIA_U, re) ? GHIA_U[re] : null;
}

/** キャビティの縦の中心線 [y/L, u/U] */
const centerline = computed(() => {
	const i = info.value;
	const s = snapshot.value;
	if (i == null || s == null || i.kind !== 'cavity') return null;
	return cavityCenterline(i, s);
});

const cavityResult = computed(() => {
	const i = info.value;
	const s = snapshot.value;
	const line = centerline.value;
	if (i == null || s == null || line == null) return null;
	const hasTable = ghiaTable(i.re) != null;
	return { hasTable, err: hasTable && s.step > 0 ? ghiaError(i.re, line) : null };
});

/** 力の係数の線を描く点の数の上限（多ければ間引く。MkMfmCfd.vue と同じ） */
const PLOT_MAX_POINTS = 1000;

/** 点が多ければ一定の間隔で間引く（最後の点は残す。MkMfmCfd.vue の thin と同じ） */
function thin(t: number[], v: number[]): [number, number][] {
	const stride = Math.max(1, Math.ceil(t.length / PLOT_MAX_POINTS));
	const out: [number, number][] = [];
	for (let k = 0; k < t.length; k += stride) out.push([t[k], v[k]]);
	if (t.length > 0 && (t.length - 1) % stride !== 0) out.push([t[t.length - 1], v[v.length - 1]]);
	return out;
}

type Plot = {
	axes: ReturnType<typeof axesOf>;
	series: { points: [number, number][]; muted?: boolean; style?: number; dots?: boolean }[];
	hlines: number[];
	bands: { from: number; to: number; label?: string }[];
	xLabel: string;
	yLabel: string;
	label: string;
	legend: string;
};

const plot = computed((): Plot | null => {
	const i = info.value;
	if (i == null) return null;
	const L = i18n.ts._mech._cfdLab;
	if (i.kind === 'cavity') {
		const line = centerline.value;
		if (line == null) return null;
		const sim = line.map(([y, u]): [number, number] => [u, y]);
		const table = ghiaTable(i.re);
		const ref = table != null ? table.map(([y, u]): [number, number] => [u, y]) : [];
		const axes = axesOf([sim, ref]);
		return {
			axes,
			series: ref.length > 0 ? [{ points: ref, dots: true, muted: true }, { points: sim }] : [{ points: sim }],
			hlines: [],
			bands: [],
			xLabel: 'u/U',
			yLabel: 'y/L',
			label: ref.length > 0 ? i18n.tsx._mech._cfdLab.plotWithLegend({ plot: L.plotCavity, legend: L.legendCavity }) : L.plotCavity,
			legend: ref.length > 0 ? L.legendCavity : '',
		};
	}
	const h = history.value;
	if (h.t.length < 2) return null;
	const cd = thin(h.t, h.cd);
	const cl = thin(h.t, h.cl);
	const tLast = h.t[h.t.length - 1];
	// 流し始めの大きな値（音の波）で縦の範囲が潰れないよう、初めの 2 割は縦の範囲に入れない（線は描き、範囲の外は切れる）
	const from = tLast >= 5 ? tLast * 0.2 : 0;
	const axes = axesOf([cd.filter(p => p[0] >= from), cl.filter(p => p[0] >= from)], { zero: true, xRange: [0, i.tEnd] });
	const bands = flowResult.value?.cd != null ? [{ from: tLast * 0.5, to: tLast, label: L.avgBand }] : [];
	return {
		axes,
		series: [{ points: cd }, { points: cl, style: 1 }],
		hlines: [0],
		bands,
		xLabel: 't*',
		yLabel: 'C_D, C_L',
		label: i18n.tsx._mech._cfdLab.plotWithLegend({ plot: L.plotCoef, legend: L.legendCoef }),
		legend: L.legendCoef,
	};
});

//#endregion

//#region 表示の切り替え（描くときだけ。計算と MFM には入らない）

const reduceMotion = !prefer.s.animation || !prefer.s.animatedMfm || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const show = ref<'vort' | 'speed'>('vort');
const SHOW_ITEMS = [
	{ value: 'vort' as const, label: i18n.ts._mech._cfdLab.showKinds.vort },
	{ value: 'speed' as const, label: i18n.ts._mech._cfdLab.showKinds.speed },
];
const streamlines = ref(false);
/** 流れに乗る粒子。動きを減らす設定なら切り替えも置かず、MkCfdView にも渡さない */
const particles = ref(!reduceMotion);

const sceneLabel = computed(() => i18n.tsx._mech._cfdLab.scene({
	kind: i18n.ts._mech._cfdLab.kinds[info.value?.kind ?? kind.value],
	value: i18n.ts._mech._cfdLab.showKinds[show.value],
}));

//#endregion

//#region 共有とエクスポート

const mfmText = computed(() => input.value != null ? `$[cfd ${cfdSource(input.value)}]` : null);

function copyMfm(): void {
	if (mfmText.value != null) copyToClipboard(mfmText.value);
}

const canCsv = computed(() => {
	const i = info.value;
	const s = snapshot.value;
	if (running.value || i == null || s == null) return false;
	return i.kind === 'cavity' ? s.step > 0 : history.value.t.length > 0;
});

/** キャビティの中心線の CSV（y/L, u/U） */
function centerlineCsv(line: readonly [number, number][]): string {
	const rows = ['y,u'];
	for (const [y, u] of line) rows.push(`${y.toFixed(5)},${u.toPrecision(6)}`);
	return rows.join('\n') + '\n';
}

function downloadCsv(text: string, name: string): void {
	const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
	const a = window.document.createElement('a');
	a.href = url;
	a.download = name;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function saveCsv(): void {
	const i = info.value;
	if (i == null || !canCsv.value) return;
	const name = `mech-cfd-${i.kind}-re${i.re}.csv`;
	if (i.kind === 'cavity') {
		const line = centerline.value;
		if (line != null) downloadCsv(centerlineCsv(line), name);
	} else {
		downloadCsv(historyCsv(history.value), name);
	}
}

//#endregion

definePage(() => ({
	title: i18n.ts._mech._cfdLab.title,
	icon: 'ti ti-wind',
}));
</script>

<style lang="scss" module>
.layout {
	display: grid;
	grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
	gap: 12px;
	align-items: start;

	@media (max-width: 860px) {
		grid-template-columns: minmax(0, 1fr);
	}
}

.side {
	display: flex;
	flex-direction: column;
	gap: 12px;
}

.panel {
	padding: 12px 14px;
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.main {
	position: sticky;
	top: calc(var(--MI-stickyTop, 0px) + 8px);

	@media (max-width: 860px) {
		position: static;
	}
}

.subtitle {
	font-weight: bold;
}

.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
}

.num {
	width: 9em;
}

.box {
	display: flex;
	justify-content: center;
	width: 100%;
}

.info {
	display: flex;
	flex-direction: column;
	gap: 2px;
	font-size: 90%;
}

.mfmRow {
	display: flex;
	align-items: center;
	gap: 6px;
}

.code {
	flex: 1;
	min-width: 0;
	padding: 4px 6px;
	border-radius: 4px;
	background: var(--MI_THEME-bg);
	font-size: 85%;
	overflow-wrap: anywhere;
}

.note {
	font-size: 85%;
	opacity: 0.8;
}

.error {
	color: var(--MI_THEME-error);
	font-size: 85%;
}

.ng {
	color: var(--MI_THEME-warn);
	font-size: 85%;
}
</style>
