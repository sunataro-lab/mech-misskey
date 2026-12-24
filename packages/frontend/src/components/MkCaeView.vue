<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 2 次元の CAE の結果の図（応力の色分け・変形・固有振動のモード・トポロジー最適化の密度・温度と熱流束（mech.6）・安全率と読み取りの点（mech.11））。$[cae] と /mech-cae で使う（Mech-Misskey で追加。mech.5） -->
<template>
<div ref="rootEl" :class="$style.root">
	<!-- 結果があるときは、矢印のキーで読み取りの点を動かせる（Esc で消す。mech.11） -->
	<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="ariaLabel" :tabindex="probeable ? 0 : undefined" :aria-keyshortcuts="probeable ? 'ArrowUp ArrowDown ArrowLeft ArrowRight Escape' : undefined" @pointerdown="pick" @keydown.enter.stop @keydown="onKey"></canvas>
	<div v-if="legend != null" :class="$style.legend">
		<span :class="$style.legendLabel">{{ legend.min }}</span>
		<!-- mech.2: 色の帯に途中の目盛りを付ける（2026-12-16 のユーザーの要望） -->
		<span :class="$style.barWrap">
			<span :class="[$style.bar, reversed ? $style.reversed : null]"></span>
			<span v-for="t in legend.ticks" :key="t.at" :class="$style.tick" :style="{ left: `${t.at * 100}%` }">{{ t.label }}</span>
		</span>
		<span :class="$style.legendLabel">{{ legend.max }} {{ legend.unit }}</span>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, useTemplateRef, watch } from 'vue';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import type { CaeField, CaeMode } from '@/utility/cae-fem.js';
import { isAxisym, signedArea } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import type { CaeQuantity } from '@/utility/cae-presets.js';
import { SAFETY_MAX, nearestNode, safetyFactor } from '@/utility/cae-export.js';
import { fmt } from '@/utility/mech-expr.js';
import { niceLength, rangeTicks } from '@/utility/scale-bar.js';

const props = defineProps<{
	model: CaeModel;
	/** 結果が無ければ、形（とメッシュ）だけを描く */
	mesh?: CaeMesh | null;
	field?: CaeField | null;
	show?: CaeQuantity;
	/** 変形の倍率（null なら自動） */
	scale?: number | null;
	/** 固有振動のモード（あれば形を描き、playing なら揺らす） */
	mode?: CaeMode | null;
	playing?: boolean;
	/** トポロジー最適化の要素の密度 */
	density?: Float64Array | null;
	showMesh?: boolean;
	/** 節点の値をそのまま色で描く（熱の解析の温度・熱流束。mech.6）。range があれば色の段をそれに合わせる */
	scalar?: { values: Float64Array; unit: string; range?: [number, number] } | null;
	/** 支えと荷重の代わりに、熱の境界の条件を描く（mech.6） */
	heatBc?: boolean;
	/** 選んでいる辺・穴（編集ページ） */
	highlight?: { kind: 'edge' | 'hole' | 'vertex'; i: number } | null;
	/** 要素ごとの値（誤差の目安など。show が error のとき、要素を 1 色で塗る。2026.12.0-mech.8） */
	element?: Float64Array | null;
	/** 読み取りの点（節点の番号。mech.11） */
	probe?: number | null;
	ariaLabel?: string;
}>();

const emit = defineEmits<{
	(ev: 'pick', p: { x: number; y: number }): void;
	(ev: 'stopped'): void;
	(ev: 'probe', node: number | null): void;
}>();

const rootEl = useTemplateRef('rootEl');
const canvasEl = useTemplateRef('canvasEl');

/** 値の色（青 → 水色 → 緑 → 黄 → 赤） */
function colorOf(t: number): string {
	const stops = [[48, 18, 200], [30, 150, 230], [60, 200, 100], [240, 210, 40], [220, 40, 30]];
	const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
	const i = Math.min(stops.length - 2, Math.floor(x));
	const f = x - i;
	const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
	return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** 要素ごとに塗る値（2026.12.0-mech.8）。あれば、節点の値の代わりに使う */
const elementValues = computed((): Float64Array | null => (props.scalar == null && props.show === 'error' ? props.element ?? null : null));

const values = computed((): Float64Array | null => {
	if (props.scalar != null) return props.scalar.values;
	const f = props.field;
	if (f == null) return null;
	switch (props.show ?? 'mises') {
		case 'mises': return f.mises;
		case 'strength': return f.strength ?? null;
		case 'sx': return f.sx;
		case 'sy': return f.sy;
		case 'txy': return f.txy;
		case 'st': return f.st ?? null;
		case 'safety': {
			// 色は 0〜SAFETY_MAX。それより大きい所（応力が 0 の所を含む）は同じ色
			const sf = safetyFactor(props.model, f);
			for (let i = 0; i < sf.length; i++) sf[i] = Math.min(SAFETY_MAX, sf[i]);
			return sf;
		}
		case 'disp': {
			const n = f.u.length / 2;
			const out = new Float64Array(n);
			for (let i = 0; i < n; i++) out[i] = Math.hypot(f.u[i * 2], f.u[i * 2 + 1]);
			return out;
		}
	}
	return null;
});

/**
 * 色の段の範囲。幅が値の大きさに比べて丸めの誤差ほどしかなければ（温度が一様なときなど）、[c, c] を返して 1 色で塗る。
 * 前は幅が 1e-12 より小さいときだけ広げていたので、100 °C ほどの一様な温度の丸めの誤差が、色の段いっぱいの模様になった（2026-12-15）
 */
function flatten(lo: number, hi: number, floor: number): [number, number] {
	const tol = 1e-9 * Math.max(floor, Math.abs(lo), Math.abs(hi));
	return hi - lo <= tol ? [(lo + hi) / 2, (lo + hi) / 2] : [lo, hi];
}

const range = computed((): [number, number] | null => {
	if (elementValues.value != null) {
		let hi = 0;
		for (const x of elementValues.value) hi = Math.max(hi, x);
		return [0, hi];
	}
	const v = values.value;
	if (v == null) return null;
	if (props.scalar?.range != null) {
		const [a, b] = props.scalar.range;
		return flatten(a, b, 1);
	}
	if (props.scalar == null && props.show === 'safety') return [0, SAFETY_MAX];
	let lo = Infinity;
	let hi = -Infinity;
	for (const x of v) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
	if (props.scalar == null && (props.show === 'mises' || props.show === 'disp' || props.show === 'strength' || props.show == null)) lo = 0;
	// 熱の量（温度・熱流束）は 0 の近くでも丸めの誤差が 1e-9 ほど出るので下限 1 を置く。応力・変位はとても小さい荷重でも濃淡を出すよう、相対だけで見る
	if (props.scalar == null && hi - lo < 1e-12) hi = lo + 1;
	return flatten(lo, hi, props.scalar != null ? 1 : 0);
});

const legend = computed(() => {
	const r = range.value;
	if (r == null) return null;
	// 端に近すぎる目盛りは、両端の数と重なるので出さない
	const ticks = rangeTicks(r[0], r[1]).map(v => ({ at: (v - r[0]) / (r[1] - r[0]), label: fmt(v, 3) })).filter(t => t.at > 0.08 && t.at < 0.92);
	return { min: fmt(r[0], 3), max: fmt(r[1], 3), unit: unit.value, ticks };
});

const unit = computed(() => props.scalar?.unit ?? (props.show === 'disp' ? 'mm' : props.show === 'error' ? '%' : props.show === 'strength' || props.show === 'safety' ? '' : 'MPa'));

/** 安全率は小さいほど危ないので、色を逆にする（小さいと赤） */
const reversed = computed(() => props.scalar == null && props.show === 'safety');

/** 読み取りの点を置けるか（色の付いた結果があるとき） */
const probeable = computed(() => props.mesh != null && (values.value != null || elementValues.value != null) && props.density == null && props.mode == null);

/** 形の大きさ（変形の倍率の自動の値に使う） */
const extent = computed(() => {
	let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
	for (const [x, y] of props.model.outline) {
		minX = Math.min(minX, x); minY = Math.min(minY, y);
		maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
	}
	return { minX, minY, maxX, maxY, size: Math.max(maxX - minX, maxY - minY) || 1 };
});

/** 軸対称のモデルか（2026.12.0-mech.8） */
const axisym = computed(() => isAxisym(props.model));

/**
 * 図に入れる範囲。軸対称では回転軸（x = 0）まで広げる。形が軸から離れすぎていて（薄い円筒など）、
 * 軸まで入れると形が小さくなりすぎるときは、形だけにする
 */
const frameBox = computed(() => {
	const { minX, minY, maxX, maxY, size } = extent.value;
	const left = axisym.value && minX <= 2 * size ? Math.min(0, minX) : minX;
	return { minX: left, minY, maxX, maxY, size: Math.max(maxX - left, maxY - minY) || 1 };
});

const autoScale = computed(() => {
	const f = props.field;
	if (f == null || f.maxDisp <= 0) return 0;
	return 0.06 * extent.value.size / f.maxDisp;
});

let phase = 0;
let raf: number | null = null;
let visible = true;
let playStart = 0;
// 揺らし続けるのは 1 分まで
const MAX_PLAY_MS = 60_000;

function cssVar(name: string, fallback: string): string {
	const el = rootEl.value;
	if (el == null) return fallback;
	const v = getComputedStyle(el).getPropertyValue(name).trim();
	return v === '' ? fallback : v;
}

/** 矢印（始点から終点へ。先は小さな三角） */
function arrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, head = 5): void {
	const len = Math.hypot(x1 - x0, y1 - y0);
	if (len === 0) return;
	const ux = (x1 - x0) / len;
	const uy = (y1 - y0) / len;
	ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
	ctx.beginPath();
	ctx.moveTo(x1, y1);
	ctx.lineTo(x1 - ux * head - uy * head / 2, y1 - uy * head + ux * head / 2);
	ctx.lineTo(x1 - ux * head + uy * head / 2, y1 - uy * head - ux * head / 2);
	ctx.closePath();
	ctx.fill();
}

/** 圧力（2026.12.0-mech.8）。縁に垂直な短い矢印を並べる。押すときは縁に向かい、引くとき（負の値）は縁から離れる */
function drawPressures(ctx: CanvasRenderingContext2D, s: number): void {
	const o = props.model.outline;
	ctx.lineWidth = 1.5;
	const at = (x: number, y: number, nx: number, ny: number, push: boolean, L = 14) => {
		// (nx, ny) は形の外を向く単位ベクトル。画面の y は下向き
		const [px, py] = toScreen(x, y);
		const qx = px + nx * L;
		const qy = py - ny * L;
		if (push) arrow(ctx, qx, qy, px, py); else arrow(ctx, px, py, qx, qy);
	};
	const orient = signedArea(o) >= 0 ? 1 : -1;
	for (const { target, p } of props.model.pressures ?? []) {
		if (target.kind === 'edge') {
			const a = o[target.i];
			const b = o[(target.i + 1) % o.length];
			const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
			if (len === 0) continue;
			const nx = orient * (b[1] - a[1]) / len;
			const ny = -orient * (b[0] - a[0]) / len;
			const [ax, ay] = toScreen(...a);
			const [bx, by] = toScreen(...b);
			const count = Math.max(1, Math.min(20, Math.round(Math.hypot(bx - ax, by - ay) / 18)));
			for (let k = 0; k < count; k++) {
				const t = (k + 0.5) / count;
				at(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, nx, ny, p > 0);
			}
		} else if (target.kind === 'hole') {
			const hole = props.model.holes[target.i];
			for (let k = 0; k < 8; k++) {
				const th = 2 * Math.PI * k / 8;
				// 穴の縁では、形の外は穴の中心の向き
				at(hole.x + hole.r * Math.cos(th), hole.y + hole.r * Math.sin(th), -Math.cos(th), -Math.sin(th), p > 0, Math.min(14, hole.r * s));
			}
		}
	}
}

/**
 * 軸対称の回転軸（2026.12.0-mech.8）。x = 0 の一点鎖線。図に入らないときは、左の端に軸の向きの矢印を描く。
 * 軸のまわりの回転があれば、軸の上の端に、軸を回る向きの矢印を添える
 */
function drawAxis(ctx: CanvasRenderingContext2D, cssW: number, cssH: number, fg: string, accent: string): void {
	const [ax] = toScreen(0, 0);
	const inside = ax >= 0 && ax <= cssW;
	const omega = props.heatBc ? 0 : props.model.body?.omega ?? 0;
	ctx.save();
	ctx.strokeStyle = fg;
	ctx.fillStyle = fg;
	ctx.lineWidth = 1;
	ctx.globalAlpha = 0.8;
	ctx.font = '11px sans-serif';
	ctx.textBaseline = 'top';
	if (inside) {
		ctx.setLineDash([12, 3, 2, 3]);
		ctx.beginPath(); ctx.moveTo(ax, 0); ctx.lineTo(ax, cssH); ctx.stroke();
		ctx.setLineDash([]);
		ctx.fillText('z', ax + (omega !== 0 ? 14 : 4), 2);
	} else {
		arrow(ctx, 22, 8, 4, 8);
		ctx.fillText('r = 0', 26, 2);
	}
	if (omega !== 0) {
		// 上から見て反時計回りが正。手前（下の半分）では左から右へ動く
		const cx = inside ? Math.max(12, ax) : 14;
		const cy = inside ? 10 : 24;
		const dir = omega > 0 ? 1 : -1;
		ctx.globalAlpha = 1;
		ctx.strokeStyle = accent;
		ctx.fillStyle = accent;
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.ellipse(cx, cy, 10, 4, 0, 0.7 * Math.PI, 2.3 * Math.PI);
		ctx.stroke();
		arrow(ctx, cx - dir * 6, cy + 4, cx + dir * 4, cy + 4, 6);
	}
	ctx.restore();
}

/** 体積力（2026.12.0-mech.8）。右上に力の向きの矢印と、回転の中心の印を描く。形の線や物差しと重なっても読めるよう、下に丸を敷く */
function drawBody(ctx: CanvasRenderingContext2D, cssW: number, accent: string): void {
	const b = props.model.body;
	if (b == null) return;
	ctx.save();
	const panel = cssVar('--MI_THEME-panel', '#fff');
	const plate = (x: number, y: number, r: number) => {
		ctx.globalAlpha = 0.85;
		ctx.fillStyle = panel;
		ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill();
		ctx.globalAlpha = 1;
		ctx.fillStyle = accent;
	};
	ctx.strokeStyle = accent;
	ctx.lineWidth = 2;
	const a = Math.hypot(b.ax, b.ay);
	if (a > 0) {
		const cx = cssW - 22;
		const cy = 22;
		plate(cx, cy, 17);
		arrow(ctx, cx - b.ax / a * 11, cy + b.ay / a * 11, cx + b.ax / a * 11, cy - b.ay / a * 11, 6);
	}
	// 軸対称の回転は、回転軸の印（drawAxis）に描く
	if (b.omega !== 0 && !axisym.value) {
		const [cx, cy] = toScreen(b.cx, b.cy);
		// 角速度が正なら反時計回り。画面は y が下向きなので、角度の符号を逆にして描く
		const dir = b.omega > 0 ? -1 : 1;
		plate(cx, cy, 15);
		const end = dir * 1.5 * Math.PI;
		ctx.beginPath();
		ctx.arc(cx, cy, 9, 0, end, dir < 0);
		ctx.stroke();
		const tx = -Math.sin(end) * dir;
		const ty = Math.cos(end) * dir;
		const ex = cx + 9 * Math.cos(end);
		const ey = cy + 9 * Math.sin(end);
		arrow(ctx, ex, ey, ex + tx * 5, ey + ty * 5, 5);
	}
	ctx.restore();
}

let toScreen: (x: number, y: number) => [number, number] = (x, y) => [x, y];
let fromScreen: (x: number, y: number) => [number, number] = (x, y) => [x, y];

function draw() {
	const canvas = canvasEl.value;
	const root = rootEl.value;
	if (canvas == null || root == null) return;
	const dpr = Math.min(2, window.devicePixelRatio || 1);
	const cssW = Math.max(120, root.clientWidth);
	const e = frameBox.value;
	const pad = 0.08 * e.size;
	const w = e.maxX - e.minX + 2 * pad;
	const h = e.maxY - e.minY + 2 * pad;
	// 細長い形でも狭い画面で低くなりすぎないよう、高さに下限を付ける
	const cssH = Math.max(120, Math.min(cssW * h / w, 420));
	const s = Math.min(cssW / w, cssH / h);
	canvas.style.height = `${cssH}px`;
	canvas.width = Math.round(cssW * dpr);
	canvas.height = Math.round(cssH * dpr);
	const ctx = canvas.getContext('2d');
	if (ctx == null) return;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, cssW, cssH);
	const ox = (cssW - w * s) / 2;
	const oy = (cssH - h * s) / 2;
	// y は上向き（画面は下向きなので反転する）
	toScreen = (x, y) => [ox + (x - e.minX + pad) * s, oy + (e.maxY + pad - y) * s];
	fromScreen = (px, py) => [(px - ox) / s + e.minX - pad, e.maxY + pad - (py - oy) / s];
	const fg = cssVar('--MI_THEME-fg', '#888');
	const accent = cssVar('--MI_THEME-accent', '#3a8');

	const mesh = props.mesh;
	// 変形（静解析の変位、またはモードの形）
	let du: Float64Array | null = null;
	let k = 0;
	if (props.mode != null && mesh != null) {
		du = props.mode.shape;
		k = 0.08 * extent.value.size * (props.playing ? Math.sin(phase) : 1);
	} else if (props.field != null) {
		du = props.field.u;
		k = props.scale ?? autoScale.value;
	}
	const pos = (n: number): [number, number] => {
		const x = mesh!.xy[n * 2] + (du != null ? k * du[n * 2] : 0);
		const y = mesh!.xy[n * 2 + 1] + (du != null ? k * du[n * 2 + 1] : 0);
		return toScreen(x, y);
	};

	if (mesh != null) {
		const ne = mesh.tri.length / 6;
		const v = values.value;
		const ev = elementValues.value;
		const r = range.value;
		// 6 節点の三角形を 4 つの小さな三角形に分けて塗る
		const sub = [[0, 3, 5], [3, 1, 4], [5, 4, 2], [3, 4, 5]];
		for (let el = 0; el < ne; el++) {
			const nodes = mesh.tri.subarray(el * 6, el * 6 + 6);
			for (const [a, b, c] of sub) {
				const pa = pos(nodes[a]); const pb = pos(nodes[b]); const pc = pos(nodes[c]);
				ctx.beginPath();
				ctx.moveTo(pa[0], pa[1]);
				ctx.lineTo(pb[0], pb[1]);
				ctx.lineTo(pc[0], pc[1]);
				ctx.closePath();
				if (props.density != null) {
					const d = Math.max(0, Math.min(1, props.density[el]));
					ctx.fillStyle = `rgba(${Math.round(30 + 200 * (1 - d))},${Math.round(30 + 200 * (1 - d))},${Math.round(40 + 200 * (1 - d))},${0.15 + 0.85 * d})`;
				} else if (ev != null && r != null) {
					ctx.fillStyle = colorOf(r[1] > 0 ? ev[el] / r[1] : 0);
				} else if (v != null && r != null) {
					// 幅が 0（一様）なら、0（熱流束が無い）はいちばん低い色、ほかは真ん中の色
					const t = r[1] > r[0] ? ((v[nodes[a]] + v[nodes[b]] + v[nodes[c]]) / 3 - r[0]) / (r[1] - r[0]) : r[0] === 0 ? 0 : 0.5;
					ctx.fillStyle = colorOf(reversed.value ? 1 - t : t);
				} else {
					ctx.fillStyle = 'rgba(128,128,128,0.18)';
				}
				ctx.fill();
				// 塗りの間の細い隙間を埋める
				ctx.strokeStyle = ctx.fillStyle;
				ctx.lineWidth = 0.5;
				ctx.stroke();
			}
			if (props.showMesh) {
				const p0 = pos(nodes[0]); const p1 = pos(nodes[1]); const p2 = pos(nodes[2]);
				const m0 = pos(nodes[3]); const m1 = pos(nodes[4]); const m2 = pos(nodes[5]);
				ctx.beginPath();
				ctx.moveTo(p0[0], p0[1]);
				ctx.lineTo(m0[0], m0[1]); ctx.lineTo(p1[0], p1[1]);
				ctx.lineTo(m1[0], m1[1]); ctx.lineTo(p2[0], p2[1]);
				ctx.lineTo(m2[0], m2[1]); ctx.closePath();
				ctx.strokeStyle = 'rgba(128,128,128,0.55)';
				ctx.lineWidth = 0.5;
				ctx.stroke();
			}
		}
	}

	// 変形の前の形（細い線）
	ctx.strokeStyle = fg;
	ctx.globalAlpha = du != null ? 0.35 : 0.9;
	ctx.lineWidth = 1;
	ctx.setLineDash(du != null ? [4, 3] : []);
	ctx.beginPath();
	props.model.outline.forEach(([x, y], i) => {
		const [px, py] = toScreen(x, y);
		if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
	});
	ctx.closePath();
	ctx.stroke();
	for (const hole of props.model.holes) {
		const [cx, cy] = toScreen(hole.x, hole.y);
		ctx.beginPath();
		ctx.arc(cx, cy, hole.r * s, 0, 2 * Math.PI);
		ctx.stroke();
	}
	ctx.setLineDash([]);
	ctx.globalAlpha = 1;
	if (axisym.value) drawAxis(ctx, cssW, cssH, fg, accent);

	// 支え（太い線）と荷重（矢印）
	const targetPath = (t: CaeModel['supports'][number]['target']) => {
		const o = props.model.outline;
		if (t.kind === 'edge') {
			const [ax, ay] = toScreen(...o[t.i]);
			const [bx, by] = toScreen(...o[(t.i + 1) % o.length]);
			ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
		} else if (t.kind === 'hole') {
			const hole = props.model.holes[t.i];
			const [cx, cy] = toScreen(hole.x, hole.y);
			ctx.beginPath(); ctx.arc(cx, cy, hole.r * s, 0, 2 * Math.PI); ctx.stroke();
		} else {
			const [cx, cy] = toScreen(...o[t.i]);
			ctx.beginPath(); ctx.arc(cx, cy, 4, 0, 2 * Math.PI); ctx.stroke();
		}
	};
	// 選んでいる所: 条件の線（熱流束・熱伝達・荷重は accent の色）と見分けられるよう、warn の色の太い半透明の帯で、条件より先に描く
	if (props.highlight != null) {
		ctx.strokeStyle = cssVar('--MI_THEME-warn', '#ec4');
		ctx.lineWidth = 10;
		ctx.lineCap = 'round';
		ctx.globalAlpha = 0.45;
		targetPath(props.highlight);
		ctx.globalAlpha = 1;
		ctx.lineCap = 'butt';
	}
	ctx.lineWidth = 3;
	ctx.strokeStyle = fg;
	const heatBcs = props.heatBc ? props.model.heat?.bcs ?? [] : null;
	if (heatBcs != null) {
		// 熱の条件: 温度を決めた所は太い実線、熱伝達は点線、熱流束は accent の色の実線
		for (const b of heatBcs) {
			ctx.strokeStyle = b.kind === 'temp' ? fg : accent;
			ctx.setLineDash(b.kind === 'conv' ? [6, 4] : []);
			targetPath(b.target);
		}
		ctx.setLineDash([]);
	}
	for (const sp of heatBcs != null ? [] : props.model.supports) targetPath(sp.target);
	ctx.strokeStyle = accent;
	ctx.fillStyle = accent;
	for (const l of heatBcs != null ? [] : props.model.loads) {
		const len = Math.hypot(l.fx, l.fy);
		if (len === 0) continue;
		const o = props.model.outline;
		let p: [number, number];
		if (l.target.kind === 'edge') {
			const a = o[l.target.i];
			const b = o[(l.target.i + 1) % o.length];
			p = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
		} else if (l.target.kind === 'hole') {
			const hole = props.model.holes[l.target.i];
			p = [hole.x, hole.y];
		} else {
			p = [o[l.target.i][0], o[l.target.i][1]];
		}
		const [px, py] = toScreen(p[0], p[1]);
		const ux = l.fx / len;
		const uy = -l.fy / len;
		const L = 28;
		// 引っ張りは外向き、押しは内向きに見えるよう、矢印の先を作用点に置かない（作用点から力の向きへ）
		const tx = px + ux * L; const ty = py + uy * L;
		ctx.lineWidth = 2;
		ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(tx, ty); ctx.stroke();
		ctx.beginPath();
		ctx.moveTo(tx, ty);
		ctx.lineTo(tx - ux * 8 - uy * 4, ty - uy * 8 + ux * 4);
		ctx.lineTo(tx - ux * 8 + uy * 4, ty - uy * 8 - ux * 4);
		ctx.closePath();
		ctx.fill();
	}
	if (heatBcs == null) {
		drawPressures(ctx, s);
	}
	// 最大の点（安全率は最小の点）
	if (props.field != null && mesh != null && props.mode == null && props.density == null && values.value != null) {
		const v = values.value;
		let best = 0;
		if (props.show === 'safety') {
			for (let n = 1; n < v.length; n++) if (v[n] < v[best]) best = n;
		} else {
			for (let n = 1; n < v.length; n++) if (Math.abs(v[n]) > Math.abs(v[best])) best = n;
		}
		const [mx, my] = pos(best);
		ctx.strokeStyle = fg;
		ctx.lineWidth = 1.5;
		ctx.beginPath(); ctx.arc(mx, my, 5, 0, 2 * Math.PI); ctx.stroke();
	}
	// 読み取りの点（十字）
	if (props.probe != null && mesh != null && props.probe >= 0 && props.probe < mesh.xy.length / 2) {
		const [px, py] = pos(props.probe);
		ctx.save();
		ctx.strokeStyle = fg;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.moveTo(px - 9, py); ctx.lineTo(px - 3, py);
		ctx.moveTo(px + 3, py); ctx.lineTo(px + 9, py);
		ctx.moveTo(px, py - 9); ctx.lineTo(px, py - 3);
		ctx.moveTo(px, py + 3); ctx.lineTo(px, py + 9);
		ctx.stroke();
		ctx.restore();
	}
	// 長さの物差し（左下。絵の横幅の 1/4 まで。mech.2、2026-12-16 のユーザーの要望）。形の座標は mm
	const bar = niceLength(cssW / 4 / s / 1000);
	if (bar != null) {
		const len = bar.m * 1000 * s;
		// 回転の中心が左下に近いとき（4 分の 1 の円板など）は、印と重ならないよう右下に置く
		const b = props.model.body;
		const spin = b != null && b.omega !== 0 && props.heatBc !== true && !axisym.value ? toScreen(b.cx, b.cy) : null;
		const x0 = spin != null && spin[0] < len + 24 && spin[1] > cssH - 40 ? cssW - 8 - len : 8;
		const y0 = cssH - 8;
		ctx.save();
		ctx.strokeStyle = fg;
		ctx.fillStyle = fg;
		ctx.lineWidth = 1.5;
		ctx.globalAlpha = 0.85;
		ctx.beginPath();
		ctx.moveTo(x0, y0 - 5); ctx.lineTo(x0, y0); ctx.lineTo(x0 + len, y0); ctx.lineTo(x0 + len, y0 - 5);
		ctx.stroke();
		ctx.font = '11px sans-serif';
		ctx.textBaseline = 'bottom';
		ctx.fillText(bar.label, x0, y0 - 6);
		ctx.restore();
	}
	if (heatBcs == null) drawBody(ctx, cssW, accent);
}

function pick(ev: PointerEvent) {
	const canvas = canvasEl.value;
	if (canvas == null) return;
	const rect = canvas.getBoundingClientRect();
	const [x, y] = fromScreen(ev.clientX - rect.left, ev.clientY - rect.top);
	emit('pick', { x, y });
	const mesh = props.mesh;
	if (mesh == null || !probeable.value) {
		emit('probe', null);
		return;
	}
	const best = nearestNode(mesh, x, y);
	if (best < 0 || Math.hypot(mesh.xy[best * 2] - x, mesh.xy[best * 2 + 1] - y) > 0.1 * extent.value.size) {
		emit('probe', null);
		return;
	}
	emit('probe', best);
}

/** 矢印のキーで読み取りの点を動かす（節点の間隔ほど。Shift で 5 倍）。Esc で消す */
function onKey(ev: KeyboardEvent) {
	const mesh = props.mesh;
	if (mesh == null || !probeable.value) return;
	if (ev.key === 'Escape') {
		if (props.probe == null) return;
		ev.preventDefault();
		ev.stopPropagation();
		emit('probe', null);
		return;
	}
	const dir = ev.key === 'ArrowLeft' ? [-1, 0] : ev.key === 'ArrowRight' ? [1, 0] : ev.key === 'ArrowUp' ? [0, 1] : ev.key === 'ArrowDown' ? [0, -1] : null;
	if (dir == null) return;
	ev.preventDefault();
	// ノートのホットキー（前後のノートへの移動）に届かないようにする
	ev.stopPropagation();
	const e = extent.value;
	const cur = props.probe;
	// 点が無ければ形の真ん中から
	const [x0, y0] = cur != null && cur >= 0 && cur < mesh.xy.length / 2 ? [mesh.xy[cur * 2], mesh.xy[cur * 2 + 1]] : [(e.minX + e.maxX) / 2, (e.minY + e.maxY) / 2];
	const step = (ev.shiftKey ? 5 : 1) * Math.max(mesh.size / 2, 1e-3 * e.size);
	// 今の点に戻らないよう、少しずつ伸ばして別の節点に届くまで進める（形の外に出たら止める）
	for (let k = 1; k <= 8; k++) {
		const x = Math.min(e.maxX, Math.max(e.minX, x0 + dir[0] * step * k));
		const y = Math.min(e.maxY, Math.max(e.minY, y0 + dir[1] * step * k));
		const n = nearestNode(mesh, x, y);
		if (n >= 0 && n !== cur) {
			emit('probe', n);
			return;
		}
	}
	if (cur == null) emit('probe', nearestNode(mesh, x0, y0));
}

function frame(now: number) {
	raf = null;
	if (!props.playing || !visible) return;
	if (now - playStart > MAX_PLAY_MS) {
		emit('stopped');
		return;
	}
	phase = (now - playStart) / 1000 * 2 * Math.PI * 0.8;
	draw();
	raf = window.requestAnimationFrame(frame);
}

function schedule() {
	if (raf == null && props.playing && visible) raf = window.requestAnimationFrame(frame);
}

watch(() => props.playing, (p) => {
	if (p) {
		playStart = performance.now();
		schedule();
	} else {
		if (raf != null) window.cancelAnimationFrame(raf);
		raf = null;
		draw();
	}
});

watch(() => [props.model, props.mesh, props.field, props.show, props.scale, props.mode, props.density, props.showMesh, props.highlight, props.scalar, props.heatBc, props.element, props.probe], () => {
	draw();
}, { deep: true });

let resize: ResizeObserver | null = null;
let observer: IntersectionObserver | null = null;
onMounted(() => {
	draw();
	if (rootEl.value == null) return;
	resize = new ResizeObserver(() => draw());
	resize.observe(rootEl.value);
	// 画面の外にあるときは揺らさない
	observer = new IntersectionObserver((entries) => {
		visible = entries.some(entry => entry.isIntersecting);
		schedule();
	});
	observer.observe(rootEl.value);
});

onUnmounted(() => {
	resize?.disconnect();
	observer?.disconnect();
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
});
</script>

<style module lang="scss">
.root {
	display: flex;
	flex-direction: column;
	gap: 2px;
	width: 100%;
}

.canvas {
	width: 100%;
	touch-action: manipulation;

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.legend {
	display: flex;
	align-items: center;
	gap: 6px;
	font-size: 80%;
}

.legendLabel {
	font-family: monospace;
	white-space: nowrap;
}

.barWrap {
	position: relative;
	flex: 1;
	padding-bottom: 1.3em;
}

.tick {
	position: absolute;
	top: 10px;
	transform: translateX(-50%);
	font-family: monospace;
	font-size: 90%;
	white-space: nowrap;
	opacity: 0.85;

	&::before {
		content: "";
		position: absolute;
		top: -4px;
		left: 50%;
		width: 1px;
		height: 4px;
		background: currentColor;
	}
}

.bar {
	display: block;
	height: 8px;
	border-radius: 4px;
	background: linear-gradient(to right, rgb(48, 18, 200), rgb(30, 150, 230), rgb(60, 200, 100), rgb(240, 210, 40), rgb(220, 40, 30));
}

.reversed {
	background: linear-gradient(to left, rgb(48, 18, 200), rgb(30, 150, 230), rgb(60, 200, 100), rgb(240, 210, 40), rgb(220, 40, 30));
}
</style>
