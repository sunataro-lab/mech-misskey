<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[fft sin(2*pi*50*t) fs=1000 n=1024 win=hann]: 信号を窓をかけて FFT し、振幅のスペクトルと山を出す（Mech-Misskey で追加。mech.5） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="fft" :pendingHeight="parsedOk ? 490 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.r != null && view.signalAxes != null && view.specAxes != null">
		<span :class="$style.caption">{{ i18n.ts._mech._fft.signal }}</span>
		<MkMfmPlot v-bind="view.signalAxes" :series="[{ points: view.r.signal }]" :hlines="[0]" xLabel="t s" :ariaLabel="i18n.ts._mech._fft.signal"/>
		<span :class="$style.caption">{{ view.db ? i18n.ts._mech._fft.spectrumDb : i18n.ts._mech._fft.spectrum }}</span>
		<MkMfmPlot v-bind="view.specAxes" :series="[{ points: view.r.spectrum }]" :markers="view.markers" xLabel="f Hz" :ariaLabel="i18n.ts._mech._fft.spectrum"/>
		<span :class="$style.info">
			<span v-for="(pk, i) in view.r.peaks" :key="i">{{ i18n.tsx._mech._fft.peak({ n: i + 1 }) }}: {{ fmt(pk.f) }} Hz, {{ fmt(pk.amp) }}</span>
			<span>{{ i18n.ts._mech._fft.binWidth }} Δf = fs/n = {{ fmt(view.r.df) }} Hz, {{ i18n.ts._mech._fft.mean }} = {{ fmt(view.r.mean) }}</span>
			<span v-if="view.lengthNote != null" :class="$style.note">{{ view.lengthNote }}</span>
			<span :class="$style.note">{{ i18n.ts._mech._fft.note }}</span>
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { computeFft, parseFft } from '@/utility/fft.js';
import type { FftResult } from '@/utility/fft.js';
import { axesOf } from '@/utility/mech-plot.js';
import type { PlotAxes } from '@/utility/mech-plot.js';
import { ExprError, fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（式または data=…、fs=、n=、win=、db） */
	source: string;
}>();

type View = { error: string | null; title: string; r: FftResult | null; lengthNote: string | null; db: boolean; signalAxes: PlotAxes | null; specAxes: PlotAxes | null; markers: [number, number][] };

// 見えてから計算する（画面に近づくまで view を読まない）
const seen = ref(false);
// 引数を読めるか（軽い）。読めないものは見えたとたん 1 行のエラーに縮むので、高い場所取りにしない
const parsedOk = computed(() => parseFft(props.source) != null);

const view = computed((): View => {
	const fail = (error: string): View => ({ error, title: '', r: null, lengthNote: null, db: false, signalAxes: null, specAxes: null, markers: [] });
	const p = parseFft(props.source);
	if (p == null) return fail(i18n.ts._mech._fft.invalid);
	let r: FftResult;
	try {
		r = computeFft(p);
	} catch (err) {
		if (err instanceof ExprError) return fail(i18n.ts._mech._fft.invalidExpr);
		// 思わぬ失敗でもノートの表示を壊さない（原文を出す）
		return fail(i18n.ts._mech._fft.invalid);
	}
	// 山の印はスペクトルの図の上の値に置く（dB のときも同じ点）
	const markers: [number, number][] = r.peaks.map(pk => r.spectrum[Math.round(pk.f / r.df)]);
	return {
		error: null,
		title: i18n.tsx._mech._fft.title({ n: p.n, fs: fmt(p.fs), win: p.window }),
		r,
		// data= の数と n が違うとき、切り捨てか 0 の追加をしたことを伝える
		lengthNote: p.data == null || p.data.length === p.n ? null
			: p.data.length > p.n ? i18n.tsx._mech._fft.truncated({ len: p.data.length, n: p.n })
			: i18n.tsx._mech._fft.zeroPadded({ len: p.data.length, n: p.n }),
		db: p.db,
		signalAxes: axesOf([r.signal], { zero: true }),
		specAxes: axesOf([r.spectrum], { zero: !p.db, xRange: [0, p.fs / 2] }),
		markers,
	};
});
</script>

<style module lang="scss">
.caption {
	font-size: 75%;
	opacity: 0.8;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	font-family: monospace;
}

.note {
	font-family: initial;
	opacity: 0.7;
}
</style>
