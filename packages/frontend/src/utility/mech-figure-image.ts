/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 独自の MFM の図を PNG にする（Mech-Misskey で追加。mech.16）。
// 画面の外に箱を作り、明るいテーマの色と静止画モードで図を描いてから、canvas に写して書き出す。
// 計算と描画は見ている人のブラウザだけで行い、外へは何も送らない

import { createApp, h, nextTick } from 'vue';
import type { App, Component } from 'vue';
import baseLightTheme from '@@/themes/_light.json5';
import lightTheme from '@@/themes/l-light.json5';
import { compile } from '@@/js/theme.js';
import type { CompiledTheme } from '@@/js/theme.js';
import Mfm from '@/components/global/MkMfm.js';
import { renderElementToCanvas } from '@/utility/mech-dom-canvas.js';
import { FIGURE_MAX_HEIGHT, FIGURE_MAX_WIDTH } from '@/utility/mech-figure-alt.js';
import { collectFigures } from '@/utility/mech-figure-list.js';
import { MECH_STILL_KEY, createMechStill, hasUnloadedComponent, hideStillControls } from '@/utility/mech-still.js';
import { encodeIndexedPng, toIndexed } from '@/utility/png-palette.js';
import type { Rgb } from '@/utility/png-palette.js';

export { collectFigures } from '@/utility/mech-figure-list.js';
export type { CollectedFigure, FigureUnsupportedReason } from '@/utility/mech-figure-list.js';
export { renderElementToCanvas } from '@/utility/mech-dom-canvas.js';

/** 1 枚の大きさの上限 [バイト] */
export const FIGURE_MAX_BYTES = 500_000;
/** 1 枚の画素の上限。高さがこれを超えると、サーバーが縮めて配る */
export { FIGURE_MAX_HEIGHT, FIGURE_MAX_WIDTH };
/** 図を描く箱の幅 [CSS px] */
export const FIGURE_BOX_WIDTH = 480;
const FIGURE_SCALE = 2;
/** 500 KB に収まらないときに縮める割合（2 倍 → 1.5 倍） */
const FIGURE_SHRINK = 0.75;
/** 画面より小さい画素になると字が読めないので、作らない */
const FIGURE_MIN_SCALE = 1;
const FIGURE_PADDING = 8;
const FIGURE_TIMEOUT_MS = 10_000;
const POLL_MS = 16;

export type FigureImageError = 'timeout' | 'tooLarge' | 'unsupported' | 'failed';

/** そのまま（full）か、256 色か */
export type PngMode = 'full' | 'palette';

export type FigureImage = {
	blob: Blob;
	width: number;
	height: number;
	/** 500 KB に収めるために選んだ形 */
	mode: PngMode;
	/** 1 CSS px を何画素にしたか */
	scale: number;
};

class FigureError extends Error {
	constructor(public code: FigureImageError) {
		super(code);
	}
}

//#region PNG

export type PngLimits = {
	/** 省略すると 500,000 バイト */
	maxBytes?: number;
	/** 256 色にするとき、必ず残す色（0xRRGGBB）。画素の多い色は書かなくても残る */
	keepColors?: readonly Rgb[];
};

function toPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
	return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

/**
 * canvas を、大きさの上限に収まる PNG にする。そのままの PNG → 256 色の PNG の順に試し、どちらも超えたら tooLarge。
 * 画素の数は変えない（縮めるのと分けるのは呼ぶ側で行う）
 */
export async function encodeFigurePng(canvas: HTMLCanvasElement, limits: PngLimits = {}): Promise<{ blob: Blob; width: number; height: number; mode: PngMode } | { error: 'tooLarge' | 'failed' }> {
	const { maxBytes = FIGURE_MAX_BYTES, keepColors = [] } = limits;
	const { width, height } = canvas;
	try {
		const full = await toPngBlob(canvas);
		// 種類が違うのは、大きすぎる canvas などで書き出せなかったとき
		if (full == null || full.type !== 'image/png') return { error: 'failed' };
		if (full.size <= maxBytes) return { blob: full, width, height, mode: 'full' };
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (ctx == null) return { error: 'failed' };
		const { data } = ctx.getImageData(0, 0, width, height);
		const bytes = encodeIndexedPng(toIndexed(data, width, height, [0xffffff, ...keepColors]));
		if (bytes.length > maxBytes) return { error: 'tooLarge' };
		return { blob: new Blob([bytes], { type: 'image/png' }), width, height, mode: 'palette' };
	} catch {
		return { error: 'failed' };
	}
}

//#endregion

//#region 画面の外の箱

let compiledLight: CompiledTheme | null = null;

/** 初めから入っている明るいテーマの色。利用者のテーマによらず、いつも同じ絵にする */
function lightColors(): CompiledTheme {
	compiledLight ??= compile({ ...lightTheme, props: { ...baseLightTheme.props, ...lightTheme.props } });
	return compiledLight;
}

function rgbOf(color: string): Rgb | null {
	const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(color);
	if (m == null || (m.at(4) != null && Number(m[4]) < 1)) return null;
	return (Number(m[1]) << 16) | (Number(m[2]) << 8) | Number(m[3]);
}

/** 図でよく使うテーマの色（256 色にするときに残す） */
export function figureKeepColors(): Rgb[] {
	const colors = lightColors();
	return ['panel', 'fg', 'accent', 'error', 'warn', 'success', 'divider'].map(k => rgbOf(colors[k] ?? '')).filter(c => c != null);
}

function createBox(width: number): HTMLElement {
	const box = window.document.createElement('div');
	box.inert = true;
	box.setAttribute('aria-hidden', 'true');
	for (const [key, value] of Object.entries(lightColors())) box.style.setProperty(`--MI_THEME-${key}`, value);
	Object.assign(box.style, {
		position: 'fixed',
		top: '0',
		left: '-10000px',
		width: `${width}px`,
		pointerEvents: 'none',
		colorScheme: 'light',
		color: 'var(--MI_THEME-fg)',
		background: 'var(--MI_THEME-panel)',
		// 字の大きさの設定によらず、いつも同じ絵にする
		fontSize: '14px',
		lineHeight: '1.35',
		textAlign: 'left',
	});
	return box;
}

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => window.setTimeout(resolve, ms));
}

/** 横に送る所（広い表）が全部見えるまで、図の幅を広げる */
export async function expandScrollers(el: HTMLElement, box: HTMLElement): Promise<void> {
	for (let i = 0; i < 3; i++) {
		let missing = 0;
		for (const e of el.querySelectorAll<HTMLElement>('*')) {
			if (e.scrollWidth <= e.clientWidth || e instanceof SVGElement) continue;
			const { overflowX } = window.getComputedStyle(e);
			if (overflowX === 'auto' || overflowX === 'scroll') missing = Math.max(missing, e.scrollWidth - e.clientWidth);
		}
		if (missing === 0) return;
		const width = Math.ceil(el.getBoundingClientRect().width + missing);
		el.style.boxSizing = 'border-box';
		el.style.width = `${width}px`;
		el.style.maxWidth = 'none';
		box.style.width = `${Math.max(box.getBoundingClientRect().width, width + 40)}px`;
		await nextTick();
	}
}

export type StillOptions = {
	signal?: AbortSignal;
	/** 箱の幅 [CSS px]。省略すると 480 */
	width?: number;
	/** 打ち切るまでの時間 [ms]。省略すると 10 秒 */
	timeout?: number;
	/** 箱は別の Vue のアプリになる。全体に登録した部品やディレクティブを使うものは、ここで登録する */
	install?: (app: App) => void;
};

let queue: Promise<unknown> = Promise.resolve();

/** 1 度に 1 つずつ行う（重い計算と大きな canvas を重ねない） */
function inOrder<T>(run: () => Promise<T>): Promise<T> {
	const next = queue.then(run, run);
	queue = next.catch(() => undefined);
	return next;
}

/**
 * 部品を画面の外の箱に描き、描き終わったら use に渡す。use が終わったら片付ける。
 * 箱は明るいテーマの色で、中の独自の MFM は静止画モードになり、スライダーと操作のボタンは消える。
 * 時間切れ・失敗・中止は error で返す（中止かどうかは signal.aborted で分かる）
 */
export function withStillComponent<T>(component: Component, props: Record<string, unknown>, options: StillOptions, use: (el: HTMLElement, signal: AbortSignal) => Promise<T>): Promise<T | { error: FigureImageError }> {
	return inOrder(async () => {
		if (options.signal?.aborted) return { error: 'failed' };
		const controller = new AbortController();
		let reason: FigureImageError = 'failed';
		const stop = () => controller.abort();
		options.signal?.addEventListener('abort', stop, { once: true });
		const timer = window.setTimeout(() => {
			reason = 'timeout';
			stop();
		}, options.timeout ?? FIGURE_TIMEOUT_MS);

		const box = createBox(options.width ?? FIGURE_BOX_WIDTH);
		const gate = createMechStill(FIGURE_SCALE);
		const app = createApp({ render: () => h(component, props) });
		app.provide(MECH_STILL_KEY, gate.still);
		options.install?.(app);
		app.config.errorHandler = (err) => {
			console.error(err);
			gate.still.fail();
		};
		window.document.body.append(box);
		const { signal } = controller;
		// 途中で止まったまま返ってこない処理があっても、時間切れで先へ進む
		const stopped = new Promise<never>((_, reject) => {
			signal.addEventListener('abort', () => reject(new FigureError(reason)), { once: true });
		});
		stopped.catch(() => undefined);
		try {
			const work = async () => {
				app.mount(box);
				await nextTick();
				while (!gate.isIdle() || hasUnloadedComponent(box) || box.firstElementChild == null) {
					if (gate.isFailed()) throw new FigureError('failed');
					signal.throwIfAborted();
					await sleep(POLL_MS);
				}
				await nextTick();
				if (gate.isFailed()) throw new FigureError('failed');
				hideStillControls(box);
				return await use(box, signal);
			};
			return await Promise.race([work(), stopped]);
		} catch (err) {
			if (err instanceof FigureError) return { error: err.code };
			if (signal.aborted) return { error: reason };
			console.error(err);
			return { error: 'failed' };
		} finally {
			window.clearTimeout(timer);
			options.signal?.removeEventListener('abort', stop);
			// 時間切れのあとに残った処理も止める
			controller.abort();
			app.unmount();
			box.remove();
		}
	});
}

//#endregion

/**
 * 図の MFM を 1 つ、PNG にする。source は $[名前 中身] の 1 つだけ。
 * 2 倍の画素で描き、500 KB を超えたら 256 色に、それでも超えたら 1.5 倍の 256 色にする。
 * 書き方の間違いでエラーの出ている図は failed にする
 */
export async function renderFigureImage(source: string, options: { signal?: AbortSignal; width?: number; maxBytes?: number } = {}): Promise<FigureImage | { error: FigureImageError }> {
	const figures = collectFigures(source);
	if (figures.length !== 1 || !figures[0].supported || figures[0].source !== source.trim()) return { error: 'unsupported' };

	return await withStillComponent(Mfm, { text: figures[0].source }, options, async (box, signal): Promise<FigureImage> => {
		// 部品が原文のまま出した（読めない番号など）か、エラーの表示（警告の印と原文のコード）なら、画像にしない
		const figure = box.querySelector<HTMLElement>(':scope > * > *');
		if (figure == null || (box.textContent ?? '').trimStart().startsWith('$[')) throw new FigureError('failed');
		if (figure.querySelector('.ti-alert-triangle ~ code') != null) throw new FigureError('failed');

		await expandScrollers(figure, box);
		const rect = figure.getBoundingClientRect();
		const width = rect.width + FIGURE_PADDING * 2;
		const height = rect.height + FIGURE_PADDING * 2;
		const scale = Math.min(FIGURE_SCALE, FIGURE_MAX_WIDTH / width, FIGURE_MAX_HEIGHT / height);
		if (scale < FIGURE_MIN_SCALE) throw new FigureError('tooLarge');

		for (const s of [scale, scale * FIGURE_SHRINK]) {
			const canvas = await renderElementToCanvas(figure, { scale: s, padding: FIGURE_PADDING, background: '#ffffff', signal });
			const png = await encodeFigurePng(canvas, { maxBytes: options.maxBytes, keepColors: figureKeepColors() });
			// 大きな canvas の場所を、回収を待たずに空ける
			canvas.width = 0;
			if (!('error' in png)) return { ...png, scale: s };
			if (png.error === 'failed') throw new FigureError('failed');
		}
		throw new FigureError('tooLarge');
	});
}
