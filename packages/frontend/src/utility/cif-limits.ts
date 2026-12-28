/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 結晶構造（CIF）の表示の上限と、断る理由（Mech-Misskey で追加）。帯の部品がいつも読むので、読み取りの処理は置かない

export const CIF_MAX_BYTES = 2 * 1024 * 1024;
/** ファイルに書かれた原子の数 */
export const CIF_MAX_SITES = 2000;
/** 対称操作の数（いちばん多い空間群で 192） */
export const CIF_MAX_SYMOPS = 200;
/** 重なりを除いたあとの原子の数（繰り返しと、端に重ねて描く分を含む） */
export const CIF_MAX_ATOMS = 5000;
export const CIF_MAX_BONDS = 20000;
/** 繰り返しの数（1 つの向き） */
export const CIF_REPEATS = [1, 2, 3] as const;
export type CifRepeat = typeof CIF_REPEATS[number];

/**
 * 断る理由。
 * notCif CIF の形ではない / broken 途中で切れているか形が崩れている / noAtoms 原子が無い / noFract 分率座標が無い（タンパク質など） /
 * cell 格子定数が無いか範囲の外 / symop 対称操作を読めない（detail に書かれていた文字） / limit 上限を超えた
 */
export type CifReason = 'notCif' | 'broken' | 'noAtoms' | 'noFract' | 'cell' | 'symop' | 'limit';
export type CifLimit = 'bytes' | 'sites' | 'symops' | 'atoms' | 'bonds';

export class CifError extends Error {
	constructor(
		public readonly reason: CifReason,
		public readonly detail = '',
		/** 超えた上限と、その値（reason が limit のとき） */
		public readonly limit: CifLimit | null = null,
		public readonly max = 0,
	) {
		super(`${reason}: ${detail}`);
	}
}

export function overCifLimit(limit: CifLimit, max: number): CifError {
	return new CifError('limit', limit, limit, max);
}
