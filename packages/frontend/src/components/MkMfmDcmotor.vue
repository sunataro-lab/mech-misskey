<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[dcmotor V=12 R=1 L=0.5 Kt=0.01 J=0.01 b=0.1 TL=0]: 直流モーターのトルク-回転数の直線・出力・効率と、電流と回転数の立ち上がり（Mech-Misskey で追加。mech.14） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="dcmotor" :pendingHeight="parsed.kind === 'ok' ? 560 : undefined" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.input != null && view.result != null">
		<span :class="$style.tf">ω(s)/V(s) = {{ formatNumber(view.input.Kt) }} / ({{ formatPoly(view.result.den, 's') }})</span>
		<template v-if="view.curvePlot != null">
			<MkMfmPlot
				v-bind="view.curvePlot"
				:xLabel="i18n.ts._mech._dcmotor.torqueAxis"
				:yLabel="i18n.ts._mech._dcmotor.curveAxis"
				:ariaLabel="i18n.ts._mech._dcmotor.figCurve"
			/>
			<span :class="$style.note">{{ i18n.ts._mech._dcmotor.legendCurve }}</span>
		</template>
		<span :class="$style.info">
			<span><b>{{ i18n.ts._mech._dcmotor.noLoad }}</b>: {{ speedText(view.result.noLoad.omega) }}{{ i18n.ts._mech._punct.sep }}i = {{ formatNumber(view.result.noLoad.current) }} A</span>
			<span><b>{{ i18n.ts._mech._dcmotor.stall }}</b>: T = {{ formatNumber(view.result.stall.torque) }} N·m{{ i18n.ts._mech._punct.sep }}i = {{ formatNumber(view.result.stall.current) }} A</span>
			<span><b>{{ i18n.ts._mech._dcmotor.maxPower }}</b>: {{ pointText(view.result.maxPower) }}</span>
			<span v-if="view.result.maxEff != null"><b>{{ i18n.ts._mech._dcmotor.maxEff }}</b>: {{ pointText(view.result.maxEff) }}</span>
			<span v-else :class="$style.sub">{{ i18n.ts._mech._dcmotor.maxEffNone }}</span>
			<template v-if="view.result.load != null">
				<span v-if="view.result.load.running"><b>{{ i18n.tsx._mech._dcmotor.load({ tl: formatNumber(view.input.TL) }) }}</b>: {{ pointText(view.result.load.point) }}</span>
				<span v-else :class="$style.warn">
					<i class="ti ti-alert-triangle"></i> {{ i18n.tsx._mech._dcmotor.noRun({ tl: formatNumber(view.input.TL), ts: formatNumber(view.result.stall.torque) }) }}
					<template v-if="view.result.load.point.omega < 0">{{ i18n.tsx._mech._dcmotor.reverse({ w: formatNumber(view.result.load.point.omega) }) }}</template>
				</span>
			</template>
			<span>{{ i18n.ts._mech._dcmotor.tauE }} = {{ formatNumber(view.result.tauE) }} s{{ i18n.ts._mech._punct.sep }}{{ i18n.ts._mech._dcmotor.tauM }} = {{ formatNumber(view.result.tauM) }} s</span>
			<span>{{ i18n.ts._mech._dcmotor.poles }}: <span :class="$style.num">{{ view.result.poles.map(poleText).join(', ') }}</span></span>
		</span>
		<template v-if="view.timePlot != null && view.result.transient != null">
			<MkMfmPlot
				v-bind="view.timePlot.plot"
				:xLabel="i18n.ts._mech._control.time"
				:yLabel="i18n.ts._mech._dcmotor.timeAxis"
				:ariaLabel="i18n.ts._mech._dcmotor.figTime"
			/>
			<span :class="$style.note">{{ i18n.tsx._mech._dcmotor.legendTime({ w: formatNumber(view.timePlot.wMax), i: formatNumber(view.timePlot.iMax) }) }}</span>
			<span v-if="!view.result.transient.settled" :class="$style.note">{{ i18n.ts._mech._control.notSettled }}</span>
		</template>
		<span v-else-if="view.result.transientNone != null" :class="$style.warn">
			<i class="ti ti-alert-triangle"></i> {{ view.result.transientNone === 'stiff' ? i18n.ts._mech._dcmotor.stiff : i18n.ts._mech._dcmotor.failed }}
		</span>
		<span :class="$style.note">{{ i18n.ts._mech._dcmotor.noteModel }}</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMfmPlot from '@/components/MkMfmPlot.vue';
import { DCMOTOR_MAX_LENGTH, DCMOTOR_RANGES, DCMOTOR_UNITS, parseDcmotor, solveDcmotor, toRpm } from '@/utility/dcmotor.js';
import type { DcmotorErrorCode, DcmotorInput, DcmotorKey, DcmotorPoint, DcmotorResult } from '@/utility/dcmotor.js';
import type { Tick } from '@/utility/control-plot.js';
import { formatNumber, formatPoly } from '@/utility/control.js';
import { niceRange, niceTicks } from '@/utility/control-plot.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（V=・R=・L=・Kt=・J=・b=・TL=） */
	source: string;
}>();

const seen = ref(false);

type Plot = {
	xRange: [number, number];
	yRange: [number, number];
	xTicks: Tick[];
	yTicks: Tick[];
	series: { points: [number, number][]; muted?: boolean; style?: number }[];
	hlines?: number[];
	markers?: [number, number][];
};

// 読むのは軽いので先に（場所取りの高さを決めるため）。解くのは見えてから
const parsed = computed(() => parseDcmotor(props.source));

function errorText(code: DcmotorErrorCode, key?: string): string {
	const t = i18n.tsx._mech._dcmotor;
	switch (code) {
		case 'tooLong': return t.tooLong({ max: DCMOTOR_MAX_LENGTH });
		case 'option': return t.option({ key: key ?? '' });
		case 'range': {
			if (key == null || !Object.hasOwn(DCMOTOR_RANGES, key)) return i18n.ts._mech._dcmotor.invalid;
			const k = key as DcmotorKey;
			const s: { min: number; max: number; open?: boolean } = DCMOTOR_RANGES[k];
			return (s.open === true ? t.rangeOpen : t.range)({ key: k, min: String(s.min), max: String(s.max), unit: DCMOTOR_UNITS[k] });
		}
		default: return i18n.ts._mech._dcmotor.invalid;
	}
}

function speedText(omega: number): string {
	return `ω = ${formatNumber(omega)} rad/s${i18n.ts._mech._punct.open}${formatNumber(toRpm(omega))} rpm${i18n.ts._mech._punct.close}`;
}

function pointText(p: DcmotorPoint): string {
	const eta = p.efficiency != null ? `${i18n.ts._mech._punct.sep}η = ${(p.efficiency * 100).toFixed(1)}%` : '';
	return `${speedText(p.omega)}${i18n.ts._mech._punct.sep}T = ${formatNumber(p.torque)} N·m${i18n.ts._mech._punct.sep}i = ${formatNumber(p.current)} A${i18n.ts._mech._punct.sep}P = ${formatNumber(p.power)} W${eta}`;
}

function poleText(p: { re: number; im: number }): string {
	if (p.im === 0) return formatNumber(p.re);
	return `${formatNumber(p.re)} ${p.im < 0 ? '−' : '+'} ${formatNumber(Math.abs(p.im))}j`;
}

function inputText(i: DcmotorInput): string {
	const keys: DcmotorKey[] = ['V', 'R', 'L', 'Kt', 'J', 'b'];
	if (i.TL > 0) keys.push('TL');
	return keys.map(k => `${k} = ${formatNumber(i[k])} ${DCMOTOR_UNITS[k]}`).join(', ');
}

/**
 * トルクを横軸に、回転数・出力・効率を縦軸に（maxon のデータシートの図と同じ向き）。
 * 縦軸は 3 つとも 0〜1 に正規化する（回転数は無負荷回転数で、出力は最大出力で割る。効率はそのまま）
 */
function curvePlotOf(r: DcmotorResult): Plot {
	const ts = r.stall.torque;
	const w0 = r.noLoad.omega;
	const pm = r.maxPower.power;
	const speed: [number, number][] = r.curve.map((p): [number, number] => [p.torque, p.omega / w0]);
	const power: [number, number][] = r.curve.map((p): [number, number] => [p.torque, p.power / pm]);
	const eff: [number, number][] = r.curve.filter(p => p.efficiency != null).map((p): [number, number] => [p.torque, p.efficiency as number]);
	const markers: [number, number][] = [[r.maxPower.torque, 1]];
	if (r.maxEff != null && r.maxEff.efficiency != null) markers.push([r.maxEff.torque, r.maxEff.efficiency]);
	if (r.load != null && r.load.running) markers.push([r.load.point.torque, r.load.point.omega / w0]);
	return {
		xRange: [0, ts],
		yRange: [0, 1.05],
		xTicks: niceTicks(0, ts, 4),
		yTicks: niceTicks(0, 1, 4),
		series: [
			{ points: speed, style: 0 },
			{ points: power, style: 1 },
			{ points: eff, style: 2 },
		],
		markers,
	};
}

/** 電流と回転数を、それぞれの大きさの最大で割って重ねる */
function timePlotOf(r: DcmotorResult): { plot: Plot; wMax: number; iMax: number } | null {
	const tr = r.transient;
	if (tr == null) return null;
	const wMax = Math.max(...tr.omega.map(Math.abs));
	const iMax = Math.max(...tr.current.map(Math.abs));
	const norm = (v: number, m: number) => (m > 0 ? v / m : 0);
	const w: [number, number][] = tr.t.map((t, k): [number, number] => [t, norm(tr.omega[k], wMax)]);
	const i: [number, number][] = tr.t.map((t, k): [number, number] => [t, norm(tr.current[k], iMax)]);
	const ys = [...w, ...i].map(p => p[1]);
	const yRange = niceRange(Math.min(0, ...ys), Math.max(1, ...ys));
	return {
		plot: {
			xRange: [0, tr.tEnd],
			yRange,
			xTicks: niceTicks(0, tr.tEnd, 4),
			yTicks: niceTicks(yRange[0], yRange[1], 4),
			series: [
				{ points: w, style: 0 },
				{ points: i, style: 1 },
			],
			hlines: [0],
		},
		wMax,
		iMax,
	};
}

const view = computed<{ error: string | null; title: string; input: DcmotorInput | null; result: DcmotorResult | null; curvePlot: Plot | null; timePlot: { plot: Plot; wMax: number; iMax: number } | null }>(() => {
	const none = { title: '', input: null, result: null, curvePlot: null, timePlot: null };
	const p = parsed.value;
	if (p.kind === 'error') return { ...none, error: errorText(p.code, p.key) };
	// 計算は見えてから
	if (!seen.value) return { ...none, error: null };
	const result = solveDcmotor(p.input);
	if (result == null) return { ...none, error: i18n.ts._mech._dcmotor.invalid };
	return {
		error: null,
		title: inputText(p.input),
		input: p.input,
		result,
		curvePlot: curvePlotOf(result),
		timePlot: timePlotOf(result),
	};
});
</script>

<style module lang="scss">
.tf {
	font-size: 85%;
	font-family: monospace;
	overflow-wrap: anywhere;
}

.info {
	display: flex;
	flex-direction: column;
	font-size: 80%;
	opacity: 0.9;
	overflow-wrap: anywhere;
}

.num {
	font-family: monospace;
}

.sub {
	opacity: 0.75;
}

.warn {
	font-size: 85%;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 75%;
	opacity: 0.7;
}
</style>
