<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 2 次元の格子法の CFD の結果の図（Mech-Misskey で追加。2026.12.0-mech.6）。渦度か速さで格子を塗り、流線と流れに乗る粒子を重ねる。MFM の <span> の中にも置くので、要素は span だけにして形は CSS で作る -->
<template>
<span ref="boxEl" :class="$style.box">
	<canvas ref="canvasEl" :class="$style.canvas" role="img" :aria-label="ariaLabel ?? legendLabel"></canvas>
	<span :class="$style.legend">
		<span :class="$style.legendLabel">{{ legendLabel }}</span>
		<span :class="$style.scale">
			<span :class="$style.bar" :style="{ background: barBackground }"></span>
			<span :class="$style.ticks">
				<span v-for="tk in ticks" :key="tk">{{ tk }}</span>
			</span>
		</span>
	</span>
</span>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, useTemplateRef, watch } from 'vue';
import type { CfdInfo, CfdSnapshot } from '@/utility/cfd-cases.js';
import { speed, vorticity } from '@/utility/cfd-analysis.js';
import {
	DIVERGING_MID,
	SOLID_COLOR,
	SPEED_RANGE,
	VORT_RANGE,
	createParticles,
	divergingGradient,
	paintField,
	parseCssColor,
	sequentialGradient,
	stepParticles,
	streamlines as traceStreamlines,
} from '@/utility/cfd-draw.js';
import type { CfdParticles, Rgb } from '@/utility/cfd-draw.js';
import { prefer } from '@/preferences.js';
import { themeManager } from '@/theme.js';
import { i18n } from '@/i18n.js';

const props = withDefaults(defineProps<{
	info: CfdInfo;
	snapshot: CfdSnapshot | null;
	/** 塗る量: vort は渦度 ωL/U（発散型の色、0 が中間の色、±range で振り切る）、speed は速さ |u|/U（0〜range の順序型の色） */
	show: 'vort' | 'speed';
	/** 流線を重ねる */
	streamlines?: boolean;
	/** 入口（キャビティはふたの下）から粒子を流して重ねる。動かせるとき（計算中で、動きを減らす設定でない）だけ描く。止まった点は流れていないように見えるので、流す前・終わったあと・動きを減らす設定では描かない */
	particles?: boolean;
	/** 計算中か（粒子を描いて動かすかどうか） */
	running?: boolean;
	/** 描く高さの上限 [px]（既定 240） */
	maxHeight?: number;
	ariaLabel?: string;
}>(), {
	streamlines: false,
	particles: false,
	running: false,
	maxHeight: 240,
	ariaLabel: undefined,
});

const reduceMotion = !prefer.s.animation || !prefer.s.animatedMfm || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 凡例の中間の色（渦度 0）。描く色と同じテーマの色 */
const MID_CSS = 'var(--MI_THEME-panel)';

const boxEl = useTemplateRef('boxEl');
const canvasEl = useTemplateRef('canvasEl');

const legendLabel = computed(() => props.show === 'vort' ? i18n.ts._mech._cfd.vortLegend : i18n.ts._mech._cfd.speedLegend);
const barBackground = computed(() => props.show === 'vort' ? divergingGradient(MID_CSS) : sequentialGradient());
const ticks = computed(() => props.show === 'vort'
	? [`\u2212${VORT_RANGE}`, '0', `+${VORT_RANGE}`]
	: ['0', String(SPEED_RANGE)]);

// ---- 描くための状態（Vue の反応の外に置く） ----

/** 1 格子 1 画素の場の絵と、それを拡大して流線・輪郭を重ねた下絵（大きさは表の canvas と同じ） */
let fieldCanvas: HTMLCanvasElement | null = null;
let baseCanvas: HTMLCanvasElement | null = null;
let baseDirty = true;
/** 場と流線の計算の控え（snapshot が変わったときだけ計算し直す） */
let fieldKey: { info: CfdInfo; snap: CfdSnapshot | null; show: 'vort' | 'speed' } | null = null;
let lineKey: { info: CfdInfo; snap: CfdSnapshot } | null = null;
let lines: number[][] = [];
let parts: CfdParticles | null = null;
let partsInfo: CfdInfo | null = null;
/** 線と粒子の色（下絵を作るときにテーマから読んで控え、粒子を動かす毎フレームではスタイルを読まない） */
let fgColor = '#888';
/** 速さで塗るときに線と粒子の下に敷く縁の色（パネルの色。文字の色と必ず見分けられる） */
let haloColor = '#fff';

let raf: number | null = null;
let lastTime: number | null = null;
let resizeObserver: ResizeObserver | null = null;

/** 描く大きさ [CSS px] */
let cssW = 1;
let cssH = 1;
let dpr = 1;

function animating(): boolean {
	return props.particles && props.running && !reduceMotion && props.snapshot != null;
}

/** CSS の色をテーマから読み、[r, g, b] にする（読めなければ fallback） */
function themeRgb(ctx: CanvasRenderingContext2D, el: Element, name: string, fallback: Rgb): Rgb {
	const raw = getComputedStyle(el).getPropertyValue(name).trim();
	if (raw === '') return fallback;
	// fillStyle に入れると #rrggbb か rgba() に正規化される
	ctx.fillStyle = '#000000';
	ctx.fillStyle = raw;
	const c = parseCssColor(String(ctx.fillStyle));
	if (c == null) return fallback;
	if (c[3] >= 1) return [c[0], c[1], c[2]];
	// 半透明なら既定の中間の色に重ねる
	return [
		Math.round(c[0] * c[3] + fallback[0] * (1 - c[3])),
		Math.round(c[1] * c[3] + fallback[1] * (1 - c[3])),
		Math.round(c[2] * c[3] + fallback[2] * (1 - c[3])),
	];
}

function layout(): boolean {
	const canvas = canvasEl.value;
	const box = boxEl.value;
	// 画面から外れている間（ほかのページに移って残っているとき）はテーマの色も幅も読めないので描かない。戻ると ResizeObserver が描き直す
	if (canvas == null || box == null || !canvas.isConnected) return false;
	const { nx, ny } = props.info;
	const boxW = Math.max(1, box.clientWidth);
	let scale = boxW / nx;
	if (ny * scale > props.maxHeight) scale = props.maxHeight / ny;
	const w = Math.max(1, Math.round(nx * scale));
	const h = Math.max(1, Math.round(ny * scale));
	const d = Math.min(3, window.devicePixelRatio || 1);
	if (w !== cssW || h !== cssH || d !== dpr || canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) {
		cssW = w;
		cssH = h;
		dpr = d;
		canvas.width = Math.round(w * d);
		canvas.height = Math.round(h * d);
		canvas.style.width = `${w}px`;
		canvas.style.height = `${h}px`;
		baseDirty = true;
	}
	return true;
}

/** 格子の座標 → 描く座標 [CSS px]（格子の中心が画素の中心） */
function toPx(gx: number, gy: number): [number, number] {
	const { nx, ny } = props.info;
	return [(gx + 0.5) * cssW / nx, (ny - 0.5 - gy) * cssH / ny];
}

function buildBase(): void {
	const canvas = canvasEl.value;
	if (canvas == null) return;
	const info = props.info;
	const snap = props.snapshot;
	const { nx, ny } = info;
	fgColor = getComputedStyle(canvas).getPropertyValue('--MI_THEME-fg').trim() || '#888';
	const fg = fgColor;

	if (baseCanvas == null) baseCanvas = window.document.createElement('canvas');
	if (baseCanvas.width !== canvas.width || baseCanvas.height !== canvas.height) {
		baseCanvas.width = canvas.width;
		baseCanvas.height = canvas.height;
	}
	const ctx = baseCanvas.getContext('2d');
	if (ctx == null) return;
	haloColor = `rgb(${themeRgb(ctx, canvas, '--MI_THEME-panel', DIVERGING_MID).join(',')})`;

	// 場の絵（snapshot・show・info が変わったときだけ塗り直す）
	if (fieldCanvas == null) fieldCanvas = window.document.createElement('canvas');
	const fresh = fieldKey == null || fieldKey.info !== info || fieldKey.snap !== snap || fieldKey.show !== props.show;
	if (fresh || fieldCanvas.width !== nx || fieldCanvas.height !== ny) {
		if (fieldCanvas.width !== nx || fieldCanvas.height !== ny) {
			fieldCanvas.width = nx;
			fieldCanvas.height = ny;
		}
		const fctx = fieldCanvas.getContext('2d');
		if (fctx == null) return;
		const mid = themeRgb(fctx, canvas, '--MI_THEME-panel', DIVERGING_MID);
		const field = snap == null ? null : props.show === 'vort' ? vorticity(info, snap) : speed(snap);
		const img = fctx.createImageData(nx, ny);
		paintField(info, field, props.show, img.data, mid);
		fctx.putImageData(img, 0, 0);
		fieldKey = { info, snap, show: props.show };
	}

	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, baseCanvas.width, baseCanvas.height);
	ctx.imageSmoothingEnabled = true;
	ctx.drawImage(fieldCanvas, 0, 0, baseCanvas.width, baseCanvas.height);
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

	// 流線（snapshot ごとに 1 回だけ計算する）
	if (props.streamlines && snap != null) {
		if (lineKey == null || lineKey.info !== info || lineKey.snap !== snap) {
			lines = traceStreamlines(info, snap);
			lineKey = { info, snap };
		}
		ctx.save();
		ctx.lineJoin = 'round';
		ctx.beginPath();
		for (const ln of lines) {
			const [x0, y0] = toPx(ln[0], ln[1]);
			ctx.moveTo(x0, y0);
			for (let i = 2; i + 1 < ln.length; i += 2) {
				const [x, y] = toPx(ln[i], ln[i + 1]);
				ctx.lineTo(x, y);
			}
		}
		// 速さの色は暗い紫から明るい黄まで変わり、文字の色だけではどこかで紛れるので、縁を先に引く
		if (props.show === 'speed') {
			ctx.strokeStyle = haloColor;
			ctx.globalAlpha = 0.75;
			ctx.lineWidth = 2.4;
			ctx.stroke();
		}
		ctx.strokeStyle = fg;
		ctx.globalAlpha = props.show === 'speed' ? 0.9 : 0.45;
		ctx.lineWidth = 0.8;
		ctx.stroke();
		ctx.restore();
	}

	// 描いた絵（格子の階段の上に、描いたとおりの線と形を重ねる）
	if (info.shapes != null) {
		ctx.save();
		ctx.strokeStyle = `rgb(${SOLID_COLOR.join(',')})`;
		ctx.fillStyle = ctx.strokeStyle;
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		for (const { radius, points } of info.shapes) {
			ctx.beginPath();
			points.forEach(([gx, gy], i) => {
				const [x, y] = toPx(gx, gy);
				if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
			});
			if (radius === 0) {
				ctx.closePath();
				ctx.fill();
			} else {
				// 1 点だけの線も、丸い点として描かれるように閉じる
				if (points.length === 1) ctx.closePath();
				ctx.lineWidth = 2 * radius * cssW / nx;
				ctx.stroke();
			}
		}
		ctx.restore();
	}

	// 物体の輪郭（なめらかな形を見せる）
	const outline = info.outline;
	if (outline != null && outline.length >= 6) {
		ctx.save();
		ctx.strokeStyle = fg;
		ctx.globalAlpha = 0.8;
		ctx.lineWidth = 1;
		ctx.beginPath();
		const [x0, y0] = toPx(outline[0], outline[1]);
		ctx.moveTo(x0, y0);
		for (let i = 2; i + 1 < outline.length; i += 2) {
			const [x, y] = toPx(outline[i], outline[i + 1]);
			ctx.lineTo(x, y);
		}
		ctx.closePath();
		ctx.stroke();
		ctx.restore();
	}
	baseDirty = false;
}

function frame(now: number): void {
	raf = null;
	if (!layout()) return;
	const canvas = canvasEl.value;
	if (canvas == null) return;
	if (baseDirty) buildBase();
	const ctx = canvas.getContext('2d');
	if (ctx == null || baseCanvas == null) return;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	ctx.drawImage(baseCanvas, 0, 0);

	const snap = props.snapshot;
	const anim = animating();
	if (anim && snap != null) {
		if (parts == null || partsInfo !== props.info) {
			parts = createParticles(props.info);
			partsInfo = props.info;
		}
		if (lastTime != null) {
			// 1 フレームの進み: 代表の速さで、長い辺を 4 秒で渡る程度。間が空いたときは 50 ms で打ち切る
			const sec = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
			const dt = sec * Math.max(props.info.nx, props.info.ny) / 4;
			stepParticles(props.info, snap, parts, dt);
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const r = 1.1;
		ctx.beginPath();
		for (let k = 0; k < parts.count; k++) {
			const [x, y] = toPx(parts.x[k], parts.y[k]);
			ctx.moveTo(x + r, y);
			ctx.arc(x, y, r, 0, Math.PI * 2);
		}
		ctx.globalAlpha = 0.85;
		if (props.show === 'speed') {
			ctx.strokeStyle = haloColor;
			ctx.lineWidth = 1.6;
			ctx.stroke();
		}
		ctx.fillStyle = fgColor;
		ctx.fill();
		ctx.globalAlpha = 1;
	}
	if (anim) {
		lastTime = now;
		raf = window.requestAnimationFrame(frame);
	} else {
		lastTime = null;
	}
}

function schedule(): void {
	if (raf == null) raf = window.requestAnimationFrame(frame);
}

function redrawAll(): void {
	baseDirty = true;
	schedule();
}

watch(() => [props.info, props.snapshot, props.show, props.streamlines, props.maxHeight], redrawAll);
watch(() => props.info, () => {
	parts = null;
	partsInfo = null;
});
watch(() => [props.particles, props.running], schedule);

/** テーマが変わったら、色を読み直して塗り直す（渦度の中間の色もテーマの色） */
function themeChanged(): void {
	fieldKey = null;
	redrawAll();
}

themeManager.on('themeChanged', themeChanged);

onMounted(() => {
	schedule();
	if (typeof ResizeObserver !== 'undefined' && boxEl.value != null) {
		resizeObserver = new ResizeObserver(redrawAll);
		resizeObserver.observe(boxEl.value);
	}
});

onUnmounted(() => {
	themeManager.off('themeChanged', themeChanged);
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
	resizeObserver?.disconnect();
	resizeObserver = null;
	fieldCanvas = null;
	baseCanvas = null;
	parts = null;
	lines = [];
});
</script>

<style module lang="scss">
.box {
	display: flex;
	flex-direction: column;
	align-items: center;
	width: 100%;
}

.canvas {
	display: block;
	max-width: 100%;
}

.legend {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 4px 8px;
	margin-top: 4px;
	font-size: 75%;
	opacity: 0.85;
}

.legendLabel {
	white-space: nowrap;
}

.scale {
	display: inline-flex;
	flex-direction: column;
	width: 120px;
}

.bar {
	display: block;
	height: 8px;
	border-radius: 2px;
	border: solid 1px var(--MI_THEME-divider);
}

.ticks {
	display: flex;
	justify-content: space-between;
	font-variant-numeric: tabular-nums;
	line-height: 1.3;
}
</style>
