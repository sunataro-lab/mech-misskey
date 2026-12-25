/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの結果を PNG にする（Mech-Misskey で追加。2026.12.0-mech.9）。画像は、まとまり（題名とセル）の間で切り分ける。
// 描くのは見ている人のブラウザだけで、外へは送らない

import MkMechNotebookStill from '@/components/MkMechNotebookStill.vue';
import { FIGURE_BOX_WIDTH, FIGURE_MAX_HEIGHT, encodeFigurePng, expandScrollers, figureKeepColors, renderElementToCanvas, withStillComponent } from '@/utility/mech-figure-image.js';
import type { Notebook } from '@/utility/notebook-file.js';

/** 画像の数の上限 */
export const NOTEBOOK_MAX_IMAGES = 4;
/** まとまりの間と、上下の余白 [CSS px] */
const GAP = 12;
const PADDING = 12;
const SCALE = 2;
/** 500 KB に収まらないときに縮める割合（2 倍 → 1.5 倍） */
const SHRINK = 0.75;
/** 画面より小さい画素になると字が読めないので、作らない */
const MIN_SCALE = 1;

export type ImagePlan = {
	/** 画像ごとの、まとまりの番号 */
	pages: number[][];
	/** 入らなかったまとまりの番号 */
	omitted: number[];
};

type PageSize = { maxHeight: number; gap: number; padding: number };

/** まとまりを並べた高さ（上下の余白を含む） */
export function pageHeight(heights: readonly number[], page: readonly number[], size: Omit<PageSize, 'maxHeight'>): number {
	return page.reduce((h, i) => h + heights[i], size.padding * 2 + size.gap * (page.length - 1));
}

/**
 * まとまりを上から順に画像へ割り振る。1 つで高さを超えるものは、それだけの画像にする（縮めても入らないものは omitted）。
 * maxPages を超えた分は omitted
 */
export function planImages(heights: readonly number[], size: PageSize & { tallest: number }, maxPages: number): ImagePlan {
	const pages: number[][] = [];
	const omitted: number[] = [];
	let page: number[] = [];
	const close = () => {
		if (page.length > 0) pages.push(page);
		page = [];
	};
	for (const [i, h] of heights.entries()) {
		if (h <= 0) continue;
		if (h + size.padding * 2 > size.tallest) {
			omitted.push(i);
			continue;
		}
		if (page.length > 0 && pageHeight(heights, [...page, i], size) > size.maxHeight) close();
		page.push(i);
	}
	close();
	const kept = pages.slice(0, maxPages);
	return { pages: kept, omitted: [...omitted, ...pages.slice(maxPages).flat()].sort((a, b) => a - b) };
}

/** 画像 1 枚を作る。tooLarge は大きさの上限を超えたもの */
export type PageEncoder<T> = (page: number[], scale: number) => Promise<T | 'tooLarge'>;

/**
 * 割り振った画像を順に作る。大きさの上限を超えたら 2 枚に分け、分けられなければ 1.5 倍に縮める。それでも超えたものは omitted
 */
export async function encodePages<T>(plan: ImagePlan, heights: readonly number[], size: PageSize, encode: PageEncoder<T>, maxPages: number): Promise<{ images: T[]; omitted: number[] }> {
	const queue = plan.pages.map(p => [...p]);
	const images: T[] = [];
	const omitted = [...plan.omitted];
	for (let page = queue.shift(); page != null; page = queue.shift()) {
		const scale = SCALE * Math.min(1, size.maxHeight / pageHeight(heights, page, size));
		const full = await encode(page, scale);
		if (full !== 'tooLarge') {
			images.push(full);
			continue;
		}
		if (page.length > 1 && images.length + queue.length + 2 <= maxPages) {
			// 高さがおよそ半分になる所で分ける
			const total = page.reduce((h, i) => h + heights[i], 0);
			let cut = 1;
			for (let h = heights[page[0]]; cut < page.length - 1 && h + heights[page[cut]] / 2 < total / 2; cut++) h += heights[page[cut]];
			queue.unshift(page.slice(0, cut), page.slice(cut));
			continue;
		}
		const small = scale * SHRINK >= MIN_SCALE ? await encode(page, scale * SHRINK) : 'tooLarge';
		if (small === 'tooLarge') omitted.push(...page);
		else images.push(small);
	}
	return { images, omitted: omitted.sort((a, b) => a - b) };
}

export type NotebookImages = {
	blobs: Blob[];
	/** 画像に入らなかったまとまりの数 */
	omitted: number;
};

/** 結果の画像を作る。作れなければ null（時間切れ・中止を含む） */
export async function renderNotebookImages(book: Notebook, options: { signal?: AbortSignal } = {}): Promise<NotebookImages | null> {
	const size: PageSize = { maxHeight: FIGURE_MAX_HEIGHT / SCALE, gap: GAP, padding: PADDING };
	const result = await withStillComponent(MkMechNotebookStill, { book }, { signal: options.signal, timeout: 20_000 }, async (box, signal) => {
		const blocks = [...box.querySelectorAll<HTMLElement>('[data-block]')];
		// 横に送る表は全部見えるまで広げ、画像の幅に合わせて縮める。広げる箱は 1 つずつ別にして、ほかのセルの幅を変えない
		const inner = blocks.at(0)?.getBoundingClientRect().width ?? 0;
		for (const el of blocks) await expandScrollers(el, window.document.createElement('div'));
		const rects = blocks.map(el => el.getBoundingClientRect());
		const fits = rects.map(r => r.width > inner ? inner / r.width : 1);
		const heights = rects.map((r, i) => r.height * fits[i]);
		const plan = planImages(heights, { ...size, tallest: size.maxHeight * SCALE / MIN_SCALE }, NOTEBOOK_MAX_IMAGES);

		return await encodePages(plan, heights, size, async (page, scale) => {
			const canvas = window.document.createElement('canvas');
			canvas.width = Math.round(FIGURE_BOX_WIDTH * scale);
			canvas.height = Math.min(FIGURE_MAX_HEIGHT, Math.ceil(pageHeight(heights, page, size) * scale));
			const ctx = canvas.getContext('2d');
			if (ctx == null) throw new Error('no 2d context');
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			let y = PADDING;
			for (const i of page) {
				const part = await renderElementToCanvas(blocks[i], { scale: scale * fits[i], background: '#ffffff', signal });
				ctx.drawImage(part, Math.round((FIGURE_BOX_WIDTH - inner) / 2 * scale), Math.round(y * scale));
				part.width = 0;
				y += heights[i] + GAP;
			}
			const png = await encodeFigurePng(canvas, { keepColors: figureKeepColors() });
			canvas.width = 0;
			if (!('error' in png)) return png.blob;
			if (png.error === 'tooLarge') return 'tooLarge';
			throw new Error('png');
		}, NOTEBOOK_MAX_IMAGES);
	});
	if ('error' in result || result.images.length === 0) return null;
	return { blobs: result.images, omitted: result.omitted.length };
}
