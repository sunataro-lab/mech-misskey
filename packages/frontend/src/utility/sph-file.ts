/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 粒子法の条件のファイル（*.mechsph.json、Mech-Misskey で追加。mech.9）の名前と大きさの上限。
// ノートの添付の一覧から読むので、計算の部品を持ち込まないよう分けてある（中身を確かめるのは sph-impact.ts の validateSphFile）

export const SPH_FILE_SUFFIX = '.mechsph.json';
/** ファイルの大きさの上限 [byte] */
export const SPH_FILE_BYTES = 64 * 1024;
/** sessionStorage で工房に条件を渡すときの鍵（添付の帯から開くとき） */
export const SPH_HANDOFF_KEY = 'mechSphHandoff';

/** 添付が条件のファイルか（名前の末尾で決める。種類は JSON・テキスト・不明のどれか） */
export function isSphFile(file: { type: string; name: string }): boolean {
	const type = file.type.toLowerCase();
	if (type !== 'application/json' && type !== 'text/plain' && type !== 'application/octet-stream' && type !== '') return false;
	return file.name.toLowerCase().endsWith(SPH_FILE_SUFFIX);
}
