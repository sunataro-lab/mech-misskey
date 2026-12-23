/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** 値の小数の桁に合わせたステップ（0.25 なら 0.01、整数なら 1。1.5e-7 のような指数の書き方も読む）。Mech-Misskey で追加 */
export function stepOfValue(v: number): number {
	const m = /^-?\d+(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(v.toString());
	if (m == null) return 1;
	const digits = Math.max(0, (m[1]?.length ?? 0) - Number(m[2] ?? 0));
	return Number(`1e-${digits}`);
}
