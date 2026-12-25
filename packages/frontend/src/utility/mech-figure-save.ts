/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 図の「PNG で保存」と、画像にできないときの知らせの文（Mech-Misskey で追加。mech.16）。描く側は押してから読み込む

import type { FigureImageError } from '@/utility/mech-figure-image.js';
import type { FigureUnsupportedReason } from '@/utility/mech-figure-list.js';
import { collectFigures } from '@/utility/mech-figure-list.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

/** その種類の図を画像にできない理由の文 */
export function figureReasonText(reason: FigureUnsupportedReason): string {
	switch (reason) {
		case 'run': return i18n.ts._mech._figure.reasonRun;
		case 'clock': return i18n.ts._mech._figure.reasonClock;
		case 'math': return i18n.ts._mech._figure.reasonMath;
	}
}

/** 描いてみて画像にできなかったときの文 */
export function figureErrorText(error: FigureImageError): string {
	switch (error) {
		case 'timeout': return i18n.ts._mech._figure.errorTimeout;
		case 'tooLarge': return i18n.ts._mech._figure.errorTooLarge;
		case 'unsupported':
		case 'failed': return i18n.ts._mech._figure.errorFailed;
	}
}

/** 文が、画像にできる図 1 つだけか */
export function isSavableFigure(source: string): boolean {
	const figures = collectFigures(source);
	return figures.length === 1 && figures[0].supported && figures[0].source === source.trim();
}

/** 図を PNG にして、端末に保存する */
export async function saveFigureAsPng(source: string): Promise<void> {
	const { renderFigureImage } = await import('@/utility/mech-figure-image.js');
	const image = await renderFigureImage(source);
	if ('error' in image) {
		await os.alert({ type: 'error', text: figureErrorText(image.error) });
		return;
	}
	const url = URL.createObjectURL(image.blob);
	const a = window.document.createElement('a');
	a.href = url;
	a.download = `${collectFigures(source)[0].name}.png`;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
