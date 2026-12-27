/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 図面のプレビュー（MkMediaDrawing.vue）の文（Mech-Misskey で追加。mech.16）

import type { Bounds } from '@/utility/drawing-file.js';
import type { DxfDrawing } from '@/utility/dxf-geom.js';
import type { PaintResult } from '@/utility/drawing-paint.js';
import type { GerberDrawing, GerberStop } from '@/utility/gerber.js';
import { DRAWING_TIME_LIMIT_MS, DrawingBinaryError, DrawingTimeoutError } from '@/utility/drawing-file.js';
import { DXF_MAX_DEGREE, DXF_MAX_ENTITIES, DXF_MAX_ITEMS, DXF_MAX_LAYERS, DxfError } from '@/utility/dxf.js';
import { DXF_MAX_DEPTH, DXF_MAX_GROUPS, DXF_MAX_INSERTS } from '@/utility/dxf-geom.js';
import { GERBER_MAX_COMMAND, GERBER_MAX_DEPTH, GERBER_MAX_ITEMS, GERBER_MAX_REPEATS, GERBER_MAX_SWITCHES } from '@/utility/gerber.js';
import { MACRO_MAX_DEPTH } from '@/utility/gerber-shape.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';
import number from '@/filters/number.js';

/** 開けなかった理由。図面の読み取りの誤りでなければ null */
export function drawingErrorText(err: unknown): string | null {
	if (err instanceof DrawingBinaryError) return i18n.ts._mech._drawing.binary;
	if (err instanceof DrawingTimeoutError) return i18n.tsx._mech._drawing.timedOut({ s: DRAWING_TIME_LIMIT_MS / 1000 });
	if (!(err instanceof DxfError)) return null;
	switch (err.code) {
		case 'syntax': return i18n.tsx._mech._drawing.dxfSyntax({ line: err.line ?? 1 });
		case 'coord': return err.line != null ? i18n.tsx._mech._drawing.dxfCoord({ line: err.line }) : i18n.ts._mech._drawing.dxfCoordPlaced;
		case 'entities': return i18n.tsx._mech._drawing.dxfEntities({ max: number(DXF_MAX_ENTITIES) });
		case 'inserts': return i18n.tsx._mech._drawing.dxfInserts({ max: number(DXF_MAX_INSERTS) });
		case 'items': return i18n.tsx._mech._drawing.dxfItems({ max: number(DXF_MAX_ITEMS) });
		case 'layers': return i18n.tsx._mech._drawing.dxfLayers({ max: number(DXF_MAX_LAYERS) });
		case 'groups': return i18n.tsx._mech._drawing.dxfGroups({ max: number(DXF_MAX_GROUPS) });
		case 'depth': return i18n.tsx._mech._drawing.dxfDepth({ max: DXF_MAX_DEPTH });
		case 'degree': return i18n.tsx._mech._drawing.dxfDegree({ line: err.line ?? 1, max: DXF_MAX_DEGREE });
		default: return i18n.ts._mech._drawing.dxfEmpty;
	}
}

function gerberReason(s: GerberStop): string {
	switch (s.reason) {
		case 'unsupported': return i18n.tsx._mech._drawing.reasonUnsupported({ code: s.code });
		case 'syntax': return i18n.tsx._mech._drawing.reasonSyntax({ code: s.code });
		case 'format': return i18n.ts._mech._drawing.reasonFormat;
		case 'aperture': return i18n.ts._mech._drawing.reasonAperture;
		case 'macro': return i18n.ts._mech._drawing.reasonMacro;
		case 'macroDepth': return i18n.tsx._mech._drawing.reasonMacroDepth({ max: MACRO_MAX_DEPTH });
		case 'macroHeavy': return i18n.ts._mech._drawing.reasonMacroHeavy;
		case 'coord': return i18n.ts._mech._drawing.reasonCoord;
		case 'items': return i18n.tsx._mech._drawing.reasonItems({ max: number(GERBER_MAX_ITEMS) });
		case 'repeats': return i18n.tsx._mech._drawing.reasonRepeats({ max: number(GERBER_MAX_REPEATS) });
		case 'depth': return i18n.tsx._mech._drawing.reasonDepth({ max: GERBER_MAX_DEPTH });
		case 'switches': return i18n.tsx._mech._drawing.reasonSwitches({ max: number(GERBER_MAX_SWITCHES) });
		case 'long': return i18n.tsx._mech._drawing.reasonLong({ max: number(GERBER_MAX_COMMAND) });
		default: return i18n.tsx._mech._drawing.reasonTime({ s: DRAWING_TIME_LIMIT_MS / 1000 });
	}
}

/** 何も描けなかった Gerber の理由 */
export function gerberNothingText(d: GerberDrawing): string {
	return d.stop != null
		? i18n.tsx._mech._drawing.gerberNothingStopped({ line: number(d.stop.line), reason: gerberReason(d.stop) })
		: i18n.ts._mech._drawing.gerberNothing;
}

export function sizeText(b: Bounds, unit: string | null): string {
	const size = { w: fmt(b.maxX - b.minX, 5), h: fmt(b.maxY - b.minY, 5) };
	return unit != null ? i18n.tsx._mech._drawing.size({ ...size, unit }) : i18n.tsx._mech._drawing.sizeUnitless(size);
}

export type DrawingNote = { text: string; warn: boolean };

/** 図の下に出す文（外形の寸法のほか） */
export function dxfNotes(d: DxfDrawing): DrawingNote[] {
	const out: DrawingNote[] = [];
	const warn = (text: string) => out.push({ text, warn: true });
	const info = (text: string) => out.push({ text, warn: false });
	if (d.incomplete) warn(i18n.ts._mech._drawing.dxfIncomplete);
	if (d.broken > 0) warn(i18n.tsx._mech._drawing.dxfBroken({ n: number(d.broken) }));
	if (d.missingBlocks > 0) warn(i18n.tsx._mech._drawing.dxfMissingBlocks({ n: number(d.missingBlocks) }));
	if (d.bareDimensions > 0) info(i18n.tsx._mech._drawing.dxfBareDimensions({ n: number(d.bareDimensions) }));
	if (d.undrawn.length > 0) {
		const list = d.undrawn.slice(0, 8).map(([type, n]) => i18n.tsx._mech._drawing.dxfUndrawnItem({ type, n: number(n) }));
		if (d.undrawn.length > 8) list.push('…');
		info(i18n.tsx._mech._drawing.dxfUndrawn({ list: list.join(', ') }));
	}
	info(i18n.ts._mech._drawing.dxfNote);
	return out;
}

/** 描いた結果の知らせ。ふつうは空 */
export function paintedNotes(r: PaintResult): DrawingNote[] {
	const out: DrawingNote[] = [];
	if (!r.complete) out.push({ text: i18n.tsx._mech._drawing.paintStopped({ s: DRAWING_TIME_LIMIT_MS / 1000 }), warn: true });
	if (r.skipped > 0) out.push({ text: i18n.tsx._mech._drawing.paintSkipped({ n: number(r.skipped) }), warn: true });
	return out;
}

export function gerberNotes(d: GerberDrawing): DrawingNote[] {
	const out: DrawingNote[] = [];
	if (d.stop != null) out.push({ text: i18n.tsx._mech._drawing.gerberStopped({ line: number(d.stop.line), reason: gerberReason(d.stop) }), warn: true });
	if (d.incomplete) out.push({ text: i18n.ts._mech._drawing.gerberIncomplete, warn: true });
	out.push({ text: i18n.tsx._mech._drawing.gerberCount({ n: number(d.items), a: number(d.apertures) }), warn: false });
	if (d.approximated > 0) out.push({ text: i18n.tsx._mech._drawing.gerberApproximated({ n: number(d.approximated) }), warn: false });
	out.push({ text: i18n.ts._mech._drawing.gerberNote, warn: false });
	return out;
}
