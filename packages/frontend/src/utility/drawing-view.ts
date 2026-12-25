/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の図面の canvas を、動かす・拡大する・全体を見る（Mech-Misskey で追加。mech.16）。DXF と Gerber で共通。
// ページのスクロールをじゃましないよう、ホイールは図を選んでいる（フォーカスがある）ときか Ctrl・⌘ を押しているときだけ、
// 1 本指の縦の動きは拡大しているときだけ図に使う

import type { Bounds } from '@/utility/drawing-file.js';

/** 図面の (x, y) は、画面の (ox + x·scale, oy − y·scale) に描く。画面の座標は CSS px */
export type DrawingTransform = { scale: number; ox: number; oy: number; width: number; height: number };

/** 全体を見るときの、まわりの余白 [px] */
export const DRAWING_PADDING = 16;
/** 全体の大きさを 1 としたときの、いちばん小さい表示 */
export const DRAWING_MIN_ZOOM = 0.5;
/** ボタンとキー 1 回の拡大 */
export const DRAWING_ZOOM_STEP = 1.5;

/** 外形が収まる縮尺と位置 */
export function fitTransform(b: Bounds, width: number, height: number): DrawingTransform {
	const w = b.maxX - b.minX;
	const h = b.maxY - b.minY;
	const iw = Math.max(1, width - DRAWING_PADDING * 2);
	const ih = Math.max(1, height - DRAWING_PADDING * 2);
	let scale = Math.min(w > 0 ? iw / w : Infinity, h > 0 ? ih / h : Infinity);
	// 点 1 つだけの図
	if (!Number.isFinite(scale)) scale = 1;
	return { scale, ox: width / 2 - (b.minX + b.maxX) / 2 * scale, oy: height / 2 + (b.minY + b.maxY) / 2 * scale, width, height };
}

/** 画面の点 (px, py) を動かさずに、縮尺を scale にする */
export function zoomTransform(t: DrawingTransform, scale: number, px: number, py: number): DrawingTransform {
	const k = scale / t.scale;
	return { ...t, scale, ox: px + (t.ox - px) * k, oy: py + (t.oy - py) * k };
}

/** 図が画面の外へ出きらないよう、外形と画面が margin より多く重なる位置に戻す */
export function clampTransform(t: DrawingTransform, b: Bounds, margin = 40): DrawingTransform {
	const mx = Math.min(margin, t.width / 2);
	const my = Math.min(margin, t.height / 2);
	const left = t.ox + b.minX * t.scale;
	const right = t.ox + b.maxX * t.scale;
	const top = t.oy - b.maxY * t.scale;
	const bottom = t.oy - b.minY * t.scale;
	const dx = right < mx ? mx - right : left > t.width - mx ? t.width - mx - left : 0;
	const dy = bottom < my ? my - bottom : top > t.height - my ? t.height - my - top : 0;
	return { ...t, ox: t.ox + dx, oy: t.oy + dy };
}

export type DrawingView = {
	fit(): void;
	zoom(factor: number): void;
	/** 外形を変える（レイヤーの表示を切り替えたとき）。いまの見え方は変えない */
	setBounds(b: Bounds): void;
	redraw(): void;
	/** キーの操作。使ったキーなら true */
	key(ev: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean;
	dispose(): void;
};

export type DrawingViewOptions = {
	bounds: Bounds;
	/** 全体の大きさを 1 としたときの、いちばん大きい表示 */
	maxZoom: number;
	paint: (ctx: CanvasRenderingContext2D, t: DrawingTransform) => void;
	/** 全体が収まる大きさより拡大しているかが変わった */
	onZoomedChange?: (zoomed: boolean) => void;
};

/** 描くのにこれより掛かる図は、動かしている間は前の絵をずらして見せ、止まってから描き直す [ms] */
const SLOW_PAINT_MS = 24;
const SETTLE_MS = 120;

export function createDrawingView(canvas: HTMLCanvasElement, container: HTMLElement, opts: DrawingViewOptions): DrawingView {
	const ctx = canvas.getContext('2d');
	if (ctx == null) throw new Error('canvas 2d is not available');
	let bounds = opts.bounds;
	let fitted = fitTransform(bounds, Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));
	let view = fitted;
	let isFit = true;
	let raf = 0;
	let settle = 0;
	let slow = false;
	let disposed = false;
	/** 最後に全部を描いた絵と、そのときの見え方 */
	let snapshot: HTMLCanvasElement | null = null;
	let painted = view;

	const dpr = () => Math.min(window.devicePixelRatio || 1, 2);

	const paintFull = () => {
		const ratio = dpr();
		const w = Math.max(1, Math.round(view.width * ratio));
		const h = Math.max(1, Math.round(view.height * ratio));
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, w, h);
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		const t0 = performance.now();
		ctx.save();
		opts.paint(ctx, view);
		ctx.restore();
		// 描く命令は後でまとめて実行されるので、写し取って終わらせる
		snapshot ??= window.document.createElement('canvas');
		snapshot.width = w;
		snapshot.height = h;
		snapshot.getContext('2d')?.drawImage(canvas, 0, 0);
		slow = performance.now() - t0 > SLOW_PAINT_MS;
		painted = view;
	};

	const paintMoved = () => {
		if (snapshot == null) return;
		const k = view.scale / painted.scale;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		const ratio = canvas.width / view.width;
		ctx.setTransform(k, 0, 0, k, (view.ox - painted.ox * k) * ratio, (view.oy - painted.oy * k) * ratio);
		ctx.drawImage(snapshot, 0, 0);
	};

	const request = (moving: boolean) => {
		if (disposed) return;
		window.clearTimeout(settle);
		if (moving && slow) settle = window.setTimeout(() => request(false), SETTLE_MS);
		if (raf !== 0) window.cancelAnimationFrame(raf);
		raf = window.requestAnimationFrame(() => {
			raf = 0;
			if (moving && slow) paintMoved();
			else paintFull();
		});
	};

	let zoomed = false;
	const setFit = (v: boolean) => {
		isFit = v;
		const next = view.scale > fitted.scale * 1.01;
		if (next === zoomed) return;
		zoomed = next;
		opts.onZoomedChange?.(next);
	};

	const move = (next: DrawingTransform) => {
		view = clampTransform(next, bounds);
		setFit(false);
		request(true);
	};

	const zoomAt = (factor: number, px: number, py: number) => {
		const scale = Math.min(fitted.scale * opts.maxZoom, Math.max(fitted.scale * DRAWING_MIN_ZOOM, view.scale * factor));
		if (scale !== view.scale) move(zoomTransform(view, scale, px, py));
	};

	const fit = () => {
		view = fitted;
		setFit(true);
		request(false);
	};

	// ---- 指とマウス ----

	const pointers = new Map<number, { x: number; y: number }>();
	const local = (ev: PointerEvent | WheelEvent) => {
		const r = canvas.getBoundingClientRect();
		return { x: ev.clientX - r.left, y: ev.clientY - r.top };
	};

	const onDown = (ev: PointerEvent) => {
		if (ev.pointerType === 'mouse' && ev.button !== 0 && ev.button !== 1) return;
		if (pointers.size >= 2) return;
		pointers.set(ev.pointerId, local(ev));
		canvas.setPointerCapture(ev.pointerId);
	};

	const onMove = (ev: PointerEvent) => {
		const old = pointers.get(ev.pointerId);
		if (old == null) return;
		const p = local(ev);
		if (p.x === old.x && p.y === old.y) return;
		if (pointers.size === 1) {
			move({ ...view, ox: view.ox + p.x - old.x, oy: view.oy + p.y - old.y });
		} else {
			const other = [...pointers].find(([id]) => id !== ev.pointerId)?.[1];
			if (other == null) return;
			const before = Math.hypot(old.x - other.x, old.y - other.y);
			const after = Math.hypot(p.x - other.x, p.y - other.y);
			// 2 本の指の真ん中の動きで動かし、間隔の比で拡大する
			view = { ...view, ox: view.ox + (p.x - old.x) / 2, oy: view.oy + (p.y - old.y) / 2 };
			if (before > 4 && after > 4) zoomAt(after / before, (p.x + other.x) / 2, (p.y + other.y) / 2);
			move(view);
		}
		pointers.set(ev.pointerId, p);
	};

	const onUp = (ev: PointerEvent) => {
		pointers.delete(ev.pointerId);
	};

	const onWheel = (ev: WheelEvent) => {
		if (!ev.ctrlKey && !ev.metaKey && window.document.activeElement !== canvas) return;
		ev.preventDefault();
		const p = local(ev);
		const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
		// タッチパッドの 2 本指の拡大は、ctrlKey の付いた小さな動きで届く
		const speed = ev.ctrlKey ? 0.01 : 0.0015;
		zoomAt(Math.exp(-Math.max(-300, Math.min(300, ev.deltaY * unit)) * speed), p.x, p.y);
	};

	/** 2 本指は、ページのスクロールや拡大ではなく図に使う */
	const onTouch = (ev: TouchEvent) => {
		if (ev.touches.length >= 2 && ev.cancelable) ev.preventDefault();
	};

	const onDouble = () => fit();

	canvas.addEventListener('pointerdown', onDown);
	canvas.addEventListener('pointermove', onMove);
	canvas.addEventListener('pointerup', onUp);
	canvas.addEventListener('pointercancel', onUp);
	canvas.addEventListener('dblclick', onDouble);
	canvas.addEventListener('wheel', onWheel, { passive: false });
	canvas.addEventListener('touchstart', onTouch, { passive: false });
	canvas.addEventListener('touchmove', onTouch, { passive: false });

	const observer = new ResizeObserver(() => {
		const w = container.clientWidth;
		const h = container.clientHeight;
		// 隠れている間（大きさ 0）は、戻ったときに描き直す
		if (w === 0 || h === 0 || (w === view.width && h === view.height && snapshot != null)) return;
		const zoom = view.scale / fitted.scale;
		const cx = (view.width / 2 - view.ox) / view.scale;
		const cy = (view.oy - view.height / 2) / view.scale;
		fitted = fitTransform(bounds, w, h);
		const scale = fitted.scale * zoom;
		view = isFit ? fitted : { scale, ox: w / 2 - cx * scale, oy: h / 2 + cy * scale, width: w, height: h };
		request(false);
	});
	observer.observe(container);
	paintFull();

	return {
		fit,
		zoom: (factor) => zoomAt(factor, view.width / 2, view.height / 2),
		setBounds(b) {
			bounds = b;
			fitted = fitTransform(b, view.width, view.height);
			setFit(false);
			request(false);
		},
		redraw: () => request(false),
		key(ev) {
			if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
			const d = Math.min(view.width, view.height) / 8;
			switch (ev.key) {
				case 'ArrowLeft': move({ ...view, ox: view.ox + d }); return true;
				case 'ArrowRight': move({ ...view, ox: view.ox - d }); return true;
				case 'ArrowUp': move({ ...view, oy: view.oy + d }); return true;
				case 'ArrowDown': move({ ...view, oy: view.oy - d }); return true;
				case '+': case ';': case '=': zoomAt(DRAWING_ZOOM_STEP, view.width / 2, view.height / 2); return true;
				case '-': zoomAt(1 / DRAWING_ZOOM_STEP, view.width / 2, view.height / 2); return true;
				case '0': case 'Home': fit(); return true;
				default: return false;
			}
		},
		dispose() {
			disposed = true;
			window.clearTimeout(settle);
			if (raf !== 0) window.cancelAnimationFrame(raf);
			observer.disconnect();
			canvas.removeEventListener('pointerdown', onDown);
			canvas.removeEventListener('pointermove', onMove);
			canvas.removeEventListener('pointerup', onUp);
			canvas.removeEventListener('pointercancel', onUp);
			canvas.removeEventListener('dblclick', onDouble);
			canvas.removeEventListener('wheel', onWheel);
			canvas.removeEventListener('touchstart', onTouch);
			canvas.removeEventListener('touchmove', onTouch);
			snapshot = null;
		},
	};
}

// ---- 色 ----

export type Rgb = [number, number, number];

/** 相対輝度（WCAG 2） */
function luminance(c: Rgb): number {
	const [r, g, b] = c.map(v => {
		const s = v / 255;
		return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Rgb, b: Rgb): number {
	const la = luminance(a);
	const lb = luminance(b);
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** 背景と見分けにくい色は、文字の色へ少しずつ寄せて、比が min 以上になるようにする */
export function readableColor(color: Rgb, bg: Rgb, fg: Rgb, min = 3): Rgb {
	for (let i = 0; i < 10; i++) {
		const k = i / 10;
		const c = color.map((v, j) => Math.round(v + (fg[j] - v) * k)) as Rgb;
		if (contrastRatio(c, bg) >= min) return c;
	}
	return fg;
}

/** CSS の色を順に重ねて塗った結果の色 */
export function blendCssColors(...colors: string[]): Rgb {
	const c = window.document.createElement('canvas');
	c.width = 1;
	c.height = 1;
	const ctx = c.getContext('2d', { willReadFrequently: true });
	if (ctx == null) return [128, 128, 128];
	for (const color of colors) {
		ctx.fillStyle = color;
		ctx.fillRect(0, 0, 1, 1);
	}
	const d = ctx.getImageData(0, 0, 1, 1).data;
	return [d[0], d[1], d[2]];
}
