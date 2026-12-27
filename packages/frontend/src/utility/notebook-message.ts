/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの誤りと上限の知らせの文（Mech-Misskey で追加。2026.12.0-mech.9）

import { i18n } from '@/i18n.js';
import bytes from '@/filters/bytes.js';
import { NOTEBOOK_LIMITS } from '@/utility/notebook-file.js';
import type { NotebookProblem, NotebookReadResult } from '@/utility/notebook-file.js';
import type { NotebookError } from '@/utility/notebook-eval.js';

export function notebookErrorText(err: NotebookError, kind: 'calc' | 'plot' | 'figure'): string {
	const name = err.detail;
	switch (err.code) {
		case 'syntax': return i18n.ts._mech._notebook._error.syntax;
		// 数の後ろの単位が長すぎるときは、上限が入っている
		case 'tooLong': return name !== '' ? i18n.tsx._mech._notebook._error.unitLong({ max: name }) : kind === 'figure'
			? i18n.tsx._mech._notebook._error.figureLong({ max: NOTEBOOK_LIMITS.figureLength })
			: i18n.tsx._mech._notebook._error.tooLong({ max: NOTEBOOK_LIMITS.lineLength });
		case 'unknownName': return i18n.tsx._mech._calc.unknownName({ name });
		case 'unknownUnit': return i18n.tsx._mech._calc.unknownUnit({ unit: name });
		case 'reserved': return i18n.tsx._mech._notebook._error.reserved({ name });
		case 'dimAdd': return i18n.tsx._mech._calc.dimAdd({ dims: name });
		case 'dimFunc': return i18n.tsx._mech._calc.dimFunc({ name });
		case 'dimPow': return i18n.ts._mech._calc.dimPow;
		case 'dimTo': return i18n.tsx._mech._notebook._error.dimTo({ dims: name });
		case 'range': return i18n.ts._mech._calc.range;
		case 'notYet': return i18n.tsx._mech._notebook._error.notYet({ name });
		case 'upstream': return i18n.tsx._mech._notebook._error.upstream({ name });
		case 'duplicate': return i18n.tsx._mech._notebook._error.duplicate({ name });
		case 'unitVar': return i18n.tsx._mech._notebook._error.unitVar({ name });
		case 'overLimit': return i18n.tsx._mech._notebook._error.overLimit({ max: name });
		case 'plotEmpty': return i18n.ts._mech._notebook._error.plotEmpty;
		case 'axisName': return name === '' ? i18n.ts._mech._notebook._error.axisNameEmpty : i18n.tsx._mech._notebook._error.axisName({ name });
		case 'axisUsed': return i18n.tsx._mech._notebook._error.axisUsed({ name });
		case 'axisRange': return name === 'y' ? i18n.ts._mech._notebook._error.axisRangeY : i18n.ts._mech._notebook._error.axisRangeX;
		case 'plotDim': return i18n.tsx._mech._notebook._error.plotDim({ dims: name });
		case 'figureShape': return i18n.tsx._mech._notebook._error.figureShape({ example: '$[beam cantilever L={L:m} P=1]' });
		case 'figureNested': return i18n.ts._mech._notebook._error.figureNested;
		case 'figureUnknown': return i18n.tsx._mech._notebook._error.figureUnknown({ name });
		case 'figureHole': return i18n.tsx._mech._notebook._error.figureHole({ hole: name });
		case 'figureJoined': return i18n.tsx._mech._notebook._error.figureJoined({ hole: name });
		case 'figureSign': return i18n.tsx._mech._notebook._error.figureSign({ hole: name });
		case 'figureRange': return i18n.tsx._mech._notebook._error.figureRange({ name });
	}
}

export function notebookProblemText({ code, n, max }: NotebookProblem): string {
	switch (code) {
		case 'bytes': return i18n.tsx._mech._notebook._problem.bytes({ max: bytes(max) });
		case 'title': return i18n.tsx._mech._notebook._problem.title({ max, n });
		case 'cells': return i18n.tsx._mech._notebook._problem.cells({ max, n });
		case 'textLength': return i18n.tsx._mech._notebook._problem.textLength({ max, n });
		case 'math': return i18n.tsx._mech._notebook._problem.math({ max, n });
		case 'calcLines': return i18n.tsx._mech._notebook._problem.calcLines({ max, n });
		case 'lineLength': return i18n.tsx._mech._notebook._problem.lineLength({ max, n });
		case 'plots': return i18n.tsx._mech._notebook._problem.plots({ max, n });
		case 'plotExprs': return i18n.tsx._mech._notebook._problem.plotExprs({ max, n });
		case 'figures': return i18n.tsx._mech._notebook._problem.figures({ max, n });
		case 'figureLength': return i18n.tsx._mech._notebook._problem.figureLength({ max, n });
		case 'axisField': return i18n.tsx._mech._notebook._problem.axisField({ max, n });
	}
}

/** 読めなかったファイルの理由 */
export function notebookReadErrorText(r: Exclude<NotebookReadResult, { ok: true }>): string {
	switch (r.reason) {
		case 'newer': return i18n.ts._mech._caeFile.newer;
		case 'limit': return notebookProblemText(r.problem);
		case 'broken': return i18n.ts._mech._notebook._file.loadFailed;
	}
}
