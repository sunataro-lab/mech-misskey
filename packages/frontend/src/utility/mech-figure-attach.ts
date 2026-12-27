/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 本文の図を画像にして、投稿に添付する（Mech-Misskey で追加。2026.12.0-mech.9）。画面は MkMechFigureAttachDialog.vue

import type * as Misskey from 'misskey-js';
import { lang } from '@@/js/config.js';
import type { CollectedFigure } from '@/utility/mech-figure-list.js';
import { collectFigures } from '@/utility/mech-figure-list.js';
import { buildFigureAlt, figureFileName, isAltOf, parseFigureAlt } from '@/utility/mech-figure-alt.js';
import { uploadFile } from '@/utility/drive.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';

/** 1 回に付けられる枚数 */
export const FIGURES_PER_ATTACH = 8;
/** 1 つのノートに付けられるファイルの数 */
export const FILES_PER_NOTE = 16;

/** いま付けられる枚数 */
export function attachableCount(attached: number): number {
	return Math.max(0, Math.min(FIGURES_PER_ATTACH, FILES_PER_NOTE - attached));
}

/** 図の名前（工房のページと同じ） */
export function figureTitle(name: string): string {
	return (i18n.ts._mech._lab.mfm as Record<string, string | undefined>)[name] ?? name;
}

/** 本文と CW の図。同じ文は 1 つにまとめる */
export function noteFigures(text: string, cw: string | null): CollectedFigure[] {
	const figures = new Map<string, CollectedFigure>();
	for (const t of [cw ?? '', text]) {
		for (const f of collectFigures(t)) {
			if (!figures.has(f.source)) figures.set(f.source, f);
		}
	}
	return [...figures.values()];
}

/** その図の画像が、もう付いているか */
export function isFigureAttached(source: string, files: readonly Misskey.entities.DriveFile[]): boolean {
	return files.some(f => {
		const alt = parseFigureAlt(f.comment);
		return alt != null && isAltOf(alt, source);
	});
}

/** 描いた画像をドライブに上げる。アップローダーを通すと縮小と透かしがかかるので、直接上げる */
export function uploadFigure(figure: CollectedFigure, blob: Blob, onProgress?: (ratio: number) => void): ReturnType<typeof uploadFile> {
	return uploadFile(blob, {
		name: figureFileName(figure.name),
		folderId: prefer.s.uploadFolder,
		caption: buildFigureAlt(figureTitle(figure.name), figure.source, lang.startsWith('ja') ? 'ja' : 'en'),
		onProgress: ctx => onProgress?.(ctx.total > 0 ? ctx.loaded / ctx.total : 0),
	});
}

/** 前と後ろから見て、同じ文字が続く長さの合計 */
function likeness(a: string, b: string): number {
	const max = Math.min(a.length, b.length);
	let head = 0;
	while (head < max && a[head] === b[head]) head++;
	let tail = 0;
	while (tail < max - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
	return head + tail;
}

export type StaleFigure<T> = { file: T; name: string; source: string };

/**
 * 古くなった画像を、いまの本文のどの図で作り直すか。まだ画像の付いていない同じ名前の図のうち、文のいちばん近いものを選ぶ。
 * 当てはまる図が無いもの（本文から消した図）は gone に入れる
 */
export function planRedo<T>(stale: readonly StaleFigure<T>[], figures: readonly CollectedFigure[], attached: (source: string) => boolean): { redo: { file: T; figure: CollectedFigure }[]; gone: T[] } {
	const rest = figures.filter(f => f.supported && !attached(f.source));
	const redo: { file: T; figure: CollectedFigure }[] = [];
	const gone: T[] = [];
	for (const s of stale) {
		let best = -1;
		let score = -1;
		for (const [i, f] of rest.entries()) {
			if (f.name !== s.name) continue;
			const n = likeness(s.source, f.source);
			if (n > score) {
				best = i;
				score = n;
			}
		}
		if (best < 0) gone.push(s.file);
		else redo.push({ file: s.file, figure: rest.splice(best, 1)[0] });
	}
	return { redo, gone };
}
