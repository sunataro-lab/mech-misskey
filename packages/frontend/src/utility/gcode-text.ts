/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// G コードの図の下の文（Mech-Misskey で追加。mech.14）。MFM の $[gcode …]（MkMfmGcode.vue）と添付（MkMediaGcode.vue）が共有する

import { GCODE_MAX_LINE_LENGTH, gcodeClock, gcodeStopReason, gcodeSyntaxReason } from '@/utility/gcode.js';
import type { GcodeNotice, GcodeSummary } from '@/utility/gcode.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

/** 止めた命令・読めない行の理由 */
export function gcodeNoticeReason(n: GcodeNotice): string {
	const t = i18n.ts._mech._gcode;
	const tsx = i18n.tsx._mech._gcode;
	if (n.kind === 'stopped') {
		switch (gcodeStopReason(n.code)) {
			case 'cutterComp': return t.reasonCutterComp;
			case 'cycle': return t.reasonCycle;
			case 'home': return t.reasonHome;
			case 'machine': return t.reasonMachine;
			default: return t.reasonOffset;
		}
	}
	const { reason, word } = gcodeSyntaxReason(n.code);
	switch (reason) {
		case 'comment': return t.reasonComment;
		case 'expr': return t.reasonExpr;
		case 'var': return t.reasonVar;
		case 'ocall': return t.reasonOcall;
		case 'group': return word.startsWith('M') ? tsx.reasonGroupM({ word }) : tsx.reasonGroup({ word });
		case 'unsupported': return tsx.reasonUnsupported({ word });
		case 'axis': return tsx.reasonAxis({ word });
		case 'motion': return t.reasonMotion;
		case 'arc': return t.reasonArc;
		case 'range': return word === 'line' ? tsx.reasonLineLong({ max: GCODE_MAX_LINE_LENGTH }) : t.reasonRange;
		case 'number': return tsx.reasonNumber({ word });
		default: return word !== '' ? tsx.reasonWord({ word }) : t.invalid;
	}
}

/** 描くものが無いまま止めたときの文 */
export function gcodeStoppedNothingText(n: GcodeNotice): string {
	return i18n.tsx._mech._gcode.stoppedNothing({ line: n.line, reason: gcodeNoticeReason(n) });
}

/** 止めた命令か読めない行の文（無ければ null） */
export function gcodeStopText(s: GcodeSummary): string | null {
	const n = s.notices.find(x => x.kind !== 'skipped');
	if (n == null) return null;
	return n.kind === 'stopped'
		? i18n.tsx._mech._gcode.stopped({ line: n.line, code: n.code, reason: gcodeNoticeReason(n) })
		: i18n.tsx._mech._gcode.syntax({ line: n.line, reason: gcodeNoticeReason(n) });
}

/** 読み飛ばした命令の文（無ければ null） */
export function gcodeSkippedText(s: GcodeSummary): string | null {
	const list = s.notices.filter(n => n.kind === 'skipped');
	if (list.length === 0) return null;
	const items = list.map(n => i18n.tsx._mech._gcode.skippedItem({ code: n.code, line: n.line }));
	return i18n.tsx._mech._gcode.skipped({ list: items.join(', ') });
}

/** 範囲の文（無ければ null） */
export function gcodeSizeText(s: GcodeSummary): string | null {
	const b = s.extent;
	if (b == null) return null;
	const size = { x: fmt(b.max[0] - b.min[0], 4), y: fmt(b.max[1] - b.min[1], 4), z: fmt(b.max[2] - b.min[2], 4) };
	return s.hasCut ? i18n.tsx._mech._gcode.sizeCut(size) : i18n.tsx._mech._gcode.sizeRapid(size);
}

/** 加工時間の見積もりの文 */
export function gcodeTimeText(s: GcodeSummary, rapid: number): string {
	if (s.timeMin == null) return i18n.ts._mech._gcode.timeNone;
	return i18n.tsx._mech._gcode.time({ t: gcodeClock(s.timeMin), rapid: fmt(rapid, 6) });
}

/** 長さと加工時間が途中までの分のときの文（全部なら null） */
export function gcodePartialText(s: GcodeSummary): string | null {
	return s.partialLine != null ? i18n.tsx._mech._gcode.partial({ line: s.partialLine }) : null;
}

/** 3D の図の説明 */
export function gcodeViewLabel(s: GcodeSummary): string {
	return i18n.tsx._mech._gcode.view({ cut: fmt(s.cutLength, 4), rapid: fmt(s.rapidLength, 4) });
}
