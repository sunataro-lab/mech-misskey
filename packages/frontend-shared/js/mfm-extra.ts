/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM の関数（$[naca …] / $[countdown …]）の中身の読み取り。
// 連合向けの HTML（packages/backend/src/core/MfmService.ts）にも同じ規則の写しがある。直すときは両方を直す。

import * as mfm from 'mfm-js';

/** 関数の中身を文字列に戻す（`$[countdown 2026-12-10T12:00:00Z]` → `2026-12-10T12:00:00Z`） */
export function fnChildText(token: mfm.MfmFn): string {
	return mfm.toString(token.children).trim();
}

/**
 * NACA 4 桁の番号（`2412` など）。読めなければ null。
 * 1 桁目 = 最大キャンバー（翼弦の %）、2 桁目 = その位置（翼弦の 1/10）、3〜4 桁目 = 最大厚み（翼弦の %）。
 */
export function parseNacaCode(text: string): string | null {
	const code = text.replace(/^NACA\s*/i, '');
	if (!/^[0-9]{4}$/.test(code)) return null;
	const m = Number(code[0]);
	const p = Number(code[1]);
	const t = Number(code.slice(2));
	// キャンバーがあるのに位置が 0 は式が成り立たない。厚み 0 は形にならない
	if (m > 0 && p === 0) return null;
	if (t === 0) return null;
	return code;
}

// 時差つきの ISO 8601（秒・小数秒は省略可。日付と時刻の間は T か空白）
const ISO_WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/i;

/**
 * カウントダウンの目標の時刻（UNIX 時刻のミリ秒）。読めなければ null。
 * 受けるのは、時差つきの ISO 8601（`2026-12-10T12:00:00Z`、`2026-12-10T21:00+09:00`）か、UNIX 時刻の秒。
 * 時差の無い日時は、読む人の時間帯で意味が変わるので受けない。
 */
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
