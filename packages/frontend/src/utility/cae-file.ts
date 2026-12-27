/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// CAE のモデルのファイル（*.mechcae.json）の見分け（Mech-Misskey で追加）。
// ノートの添付の一覧がいつも読むので、計算の部品を持ち込まないよう cae-model.ts から分けてある

export const CAE_FILE_SUFFIX = '.mechcae.json';

/** 添付が CAE のモデルのファイルか（名前の末尾で決める。種類は JSON・テキスト・不明のどれか） */
export function isCaeFile(file: { type: string; name: string }): boolean {
	const type = file.type.toLowerCase();
	if (type !== 'application/json' && type !== 'text/plain' && type !== 'application/octet-stream' && type !== '') return false;
	return file.name.toLowerCase().endsWith(CAE_FILE_SUFFIX);
}
