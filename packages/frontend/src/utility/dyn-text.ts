/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場（Mech-Misskey で追加）の、部品の名前と知らせの文

import { i18n } from '@/i18n.js';
import { DYN_FILE_BYTES } from '@/utility/dyn-file.js';
import type { DynReadResult } from '@/utility/dyn-file.js';
import { findBody } from '@/utility/dyn-edit.js';
import type { DynEditProblem, DynRef } from '@/utility/dyn-edit.js';
import type { DynDoc } from '@/utility/dyn-model.js';
import type { DynProblem, DynStatus } from '@/utility/dyn-solver.js';
import { DYN_FILE_SUFFIX } from '@/utility/preview-kind.js';
import bytes from '@/filters/bytes.js';

/** 「円 3」のような名前。番号は、置いた順 */
export function dynItemName(doc: DynDoc, ref: DynRef): string {
	const n = (list: readonly { id: string }[]) => (list.findIndex(i => i.id === ref.id) + 1).toString();
	switch (ref.kind) {
		case 'body': {
			const kind = findBody(doc, ref.id)?.shape.kind ?? 'poly';
			return `${i18n.ts._mech._dyn.kind[kind]} ${n(doc.bodies)}`;
		}
		case 'spring': return `${i18n.ts._mech._dyn.kind.spring} ${n(doc.springs)}`;
		case 'rod': return `${i18n.ts._mech._dyn.kind.rod} ${n(doc.rods)}`;
		case 'pin': return `${i18n.ts._mech._dyn.kind.pin} ${n(doc.pins)}`;
		case 'force': return `${i18n.ts._mech._dyn.kind.force} ${n(doc.forces)}`;
	}
}

/** 始められない理由が指すもの */
export function dynProblemRef(doc: DynDoc, p: DynProblem): DynRef {
	if (doc.bodies.some(b => b.id === p.id)) return { kind: 'body', id: p.id };
	if (doc.springs.some(s => s.id === p.id)) return { kind: 'spring', id: p.id };
	if (doc.rods.some(r => r.id === p.id)) return { kind: 'rod', id: p.id };
	return { kind: 'pin', id: p.id };
}

export function dynProblemText(doc: DynDoc, p: DynProblem): string {
	return `${dynItemName(doc, dynProblemRef(doc, p))}: ${i18n.ts._mech._dyn.problem[p.kind]}`;
}

export function dynStatusText(status: DynStatus): string {
	return status === 'ok' ? '' : i18n.ts._mech._dyn.status[status];
}

export function dynEditText(reason: DynEditProblem): string {
	return i18n.ts._mech._dyn.edit[reason];
}

export function dynReadErrorText(r: Extract<DynReadResult, { ok: false }>): string {
	switch (r.reason) {
		case 'version': return i18n.ts._mech._caeFile.newer;
		case 'limit': return i18n.tsx._mech._dyn._file.overLimit({ max: bytes(DYN_FILE_BYTES) });
		case 'broken': return i18n.ts._mech._dyn._file.loadFailed;
	}
}

/** ファイルの名前。題から作り、ファイル名に使えない文字は除く */
export function dynFileName(title: string): string {
	const base = title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
	const short = Array.from(base).slice(0, 40).join('').replace(/^[.\s]+/, '').trim();
	return `${short === '' ? 'dynamics' : short}${DYN_FILE_SUFFIX}`;
}
