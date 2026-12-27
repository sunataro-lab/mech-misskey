/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の図面の canvas を、動かす・拡大する・全体を見る（Mech-Misskey で追加。mech.16）。DXF と Gerber で共通。
// ページのスクロールをじゃましないよう、ホイールは図を選んでいる（フォーカスがある）ときか Ctrl・⌘ を押しているときだけ、
// 1 本指の縦の動きは拡大しているときだけ図に使う。
// 図は、見えない canvas に少しずつ描き、描き終えてから見えている canvas に写す。描いている間は、前の絵を動かして見せる

import type { Bounds, Stepper } from '@/utility/drawing-file.js';
import type { PaintResult } from '@/utility/drawing-paint.js';
import { DrawingTimeoutError, runStepper } from '@/utility/drawing-file.js';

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
	/** 見えなくなる間、描くのを止める */
	pause(): void;
	/** 止めていた間に要るようになった分を描く */
	resume(): void;
	/** キーの操作。使ったキーなら true */
	key(ev: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean;
	dispose(): void;
};

export type DrawingViewOptions = {
	bounds: Bounds;
	/** 全体の大きさを 1 としたときの、いちばん大きい表示 */
	maxZoom: number;
	/** 図を少しずつ描く。true を受け取ったら、そこまでで終わる */
	paint: (ctx: CanvasRenderingContext2D, t: DrawingTransform) => Stepper<PaintResult>;
	/** 描くのに時間が掛かっている間の進み具合（0〜1）。終わったら null */
	onProgress?: (ratio: number | null) => void;
	/** 描き終わったか、時間の上限で止めた */
	onPainted?: (result: PaintResult) => void;
	onError?: (err: unknown) => void;
	/** 全体が収まる大きさより拡大しているかが変わった */
	onZoomedChange?: (zoomed: boolean) => void;
};

/** 描くのにこれより掛かる図は、動かしている間は前の絵をずらして見せ、止まってから描き直す [ms] */
const SLOW_PAINT_MS = 24;
const SETTLE_MS = 120;
/** これより長く描いているときに、進み具合を知らせる [ms] */
const PROGRESS_AFTER_MS = 300;
/** はじめて描くとき、途中の絵を見せる間隔 [ms] */
const PARTIAL_EVERY_MS = 100;

type Picture = { canvas: HTMLCanvasElement; view: DrawingTransform };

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
	let paused = false;
	/** 止めている間に、描き直しが要るようになった */
	let pending = false;
	/** 描き終えた絵と、そのときの見え方 */
	let front: Picture | null = null;
	/** 描いている途中の絵 */
	let back: Picture | null = null;
	/** いまの描画を止めるもの。描いていなければ null */
	let job: AbortController | null = null;

	const dpr = () => Math.min(window.devicePixelRatio || 1, 2);
	const pixels = (t: DrawingTransform, ratio: number) => [Math.max(1, Math.round(t.width * ratio)), Math.max(1, Math.round(t.height * ratio))];

	/** 絵を、いまの見え方に合わせてずらし、拡大して見せる */
	const show = (p: Picture) => {
		const [w, h] = pixels(view, dpr());
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, w, h);
		const k = view.scale / p.view.scale;
		const ratio = w / view.width;
		const zoom = k * ratio * p.view.width / p.canvas.width;
		ctx.setTransform(zoom, 0, 0, zoom, (view.ox - p.view.ox * k) * ratio, (view.oy - p.view.oy * k) * ratio);
		ctx.drawImage(p.canvas, 0, 0);
	};

	/** 描くのを止める。まだ 1 枚も描き終えていなければ、途中の絵をその代わりにする */
	const cancel = () => {
		if (job == null) return;
		job.abort();
		job = null;
		// 1 コマで描き終わる図なら、ここへ来る前に job は null になっている
		slow = true;
		if (front == null) {
			front = back;
			back = null;
		}
		opts.onProgress?.(null);
	};

	const start = () => {
		cancel();
		const controller = new AbortController();
		job = controller;
		const target = view;
		const ratio = dpr();
		const picture: Picture = { canvas: back?.canvas ?? window.document.createElement('canvas'), view: target };
		back = picture;
		// 大きさを入れると、絵も ctx の設定も初めに戻る
		[picture.canvas.width, picture.canvas.height] = pixels(target, ratio);
		const work = picture.canvas.getContext('2d', { willReadFrequently: true });
		if (work == null) throw new Error('canvas 2d is not available');
		work.setTransform(ratio, 0, 0, ratio, 0, 0);

		const t0 = performance.now();
		let shown = 0;
		const finish = (result: PaintResult) => {
			if (job !== controller) return;
			job = null;
			back = front;
			front = picture;
			slow = performance.now() - t0 > SLOW_PAINT_MS;
			show(picture);
			opts.onProgress?.(null);
			opts.onPainted?.(result);
		};
		runStepper(opts.paint(work, target), {
			signal: controller.signal,
			onProgress: (p) => {
				if (p >= 1) return;
				const t = performance.now();
				if (front != null) {
					// 画面の大きさや見え方が変わっていれば、前の絵を合わせておく
					if (shown === 0) show(front);
					shown = t;
				} else if (t - shown >= PARTIAL_EVERY_MS) {
					show(picture);
					shown = t;
				}
				if (t - t0 > PROGRESS_AFTER_MS) opts.onProgress?.(p);
			},
		}).then((result) => {
			if (result != null) finish(result);
		}, (err) => {
			if (job !== controller) return;
			if (err instanceof DrawingTimeoutError) {
				finish({ complete: false, skipped: 0 });
				return;
			}
			job = null;
			opts.onProgress?.(null);
			opts.onError?.(err);
		});
	};

	const request = (moving: boolean) => {
		if (disposed) return;
		if (paused) {
			pending = true;
			return;
		}
		window.clearTimeout(settle);
		settle = 0;
		// 重い図は、動いている間は描かず、止まってから描き直す
		const wait = moving && (slow || job != null);
		cancel();
		if (wait) {
			settle = window.setTimeout(() => {
				settle = 0;
				request(false);
			}, SETTLE_MS);
		}
		if (raf !== 0) window.cancelAnimationFrame(raf);
		raf = window.requestAnimationFrame(() => {
			raf = 0;
			if (wait && front != null) show(front);
			else start();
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
		if (w === 0 || h === 0 || (w === view.width && h === view.height)) return;
		const zoom = view.scale / fitted.scale;
		const cx = (view.width / 2 - view.ox) / view.scale;
		const cy = (view.oy - view.height / 2) / view.scale;
		fitted = fitTransform(bounds, w, h);
		const scale = fitted.scale * zoom;
		view = isFit ? fitted : { scale, ox: w / 2 - cx * scale, oy: h / 2 + cy * scale, width: w, height: h };
		request(false);
	});
	observer.observe(container);
	start();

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
		pause() {
			paused = true;
			// 描き終えていない分は、戻ったときに描き直す
			pending ||= job != null || raf !== 0 || settle !== 0;
			window.clearTimeout(settle);
			settle = 0;
			if (raf !== 0) window.cancelAnimationFrame(raf);
			raf = 0;
			cancel();
		},
		resume() {
			paused = false;
			if (!pending) return;
			pending = false;
			request(false);
		},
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
			job?.abort();
			job = null;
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
			front = null;
			back = null;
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
