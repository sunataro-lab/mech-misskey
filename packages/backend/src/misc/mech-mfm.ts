/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM の関数（$[naca …] / $[countdown …]）の中身の読み取り。
// packages/frontend-shared/js/mfm-extra.ts と同じ規則の写し。直すときは両方を直す。

import * as mfm from 'mfm-js';

export function fnChildText(node: mfm.MfmFn): string {
	return mfm.toString(node.children).trim();
}

/** NACA 4 桁の番号（`2412` など）。読めなければ null */
export function parseNacaCode(text: string): string | null {
	const code = text.replace(/^NACA\s*/i, '');
	if (!/^[0-9]{4}$/.test(code)) return null;
	const m = Number(code[0]);
	const p = Number(code[1]);
	const t = Number(code.slice(2));
	if (m > 0 && p === 0) return null;
	if (t === 0) return null;
	return code;
}

const ISO_WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/i;

/** カウントダウンの目標の時刻（UNIX 時刻のミリ秒）。時差つきの ISO 8601 か UNIX 時刻の秒。読めなければ null */
export function parseCountdownTime(text: string): number | null {
	if (/^[0-9]{1,12}$/.test(text)) {
		return Number(text) * 1000;
	}
	const match = ISO_WITH_OFFSET.exec(text);
	if (match == null) return null;
	const [, year, month, day, hour, minute] = match;
	// 省略できる組（秒・小数秒）は undefined になりうる
	const second = match.at(6);
	const fraction = match.at(7);
	const offset = match[8].toUpperCase();
	if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31) return null;
	if (Number(hour) > 23 || Number(minute) > 59 || Number(second ?? 0) > 59) return null;
	const time = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second ?? '00'}${fraction != null ? `.${fraction}` : ''}${offset}`);
	return Number.isNaN(time) ? null : time;
}
