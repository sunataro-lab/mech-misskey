/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の CSV・GLB・3MF の見分けと大きさの上限（Mech-Misskey で追加。mech.16）。
// 添付の一覧（MkMediaList.vue）がいつも読むので、ここには読み取りの芯を置かない

type FileLike = { type: string; name: string };

export const CSV_FILE_MAX_BYTES = 4 * 1024 * 1024;
export const GLB_MAX_BYTES = 32 * 1024 * 1024;
export const THREEMF_MAX_BYTES = 32 * 1024 * 1024;

function mimeOf(file: FileLike): string {
	return file.type.split(';')[0].trim().toLowerCase();
}

/** 種類が決まっていない（サーバーが分からなかった）ファイル。このときだけ拡張子で見る */
function isUnknownType(type: string): boolean {
	return type === '' || type === 'application/octet-stream';
}

/** CSV か。種類が CSV のものと、テキストか不明で拡張子が .csv のもの */
export function isCsvFile(file: FileLike): boolean {
	const type = mimeOf(file);
	if (type === 'text/csv' || type === 'application/csv') return true;
	// Excel の入った端末やサーバーは、.csv を application/vnd.ms-excel とすることがある
	if (!isUnknownType(type) && !type.startsWith('text/') && type !== 'application/vnd.ms-excel') return false;
	return /\.csv$/i.test(file.name);
}

/** GLB（バイナリの glTF）か */
export function isGlbFile(file: FileLike): boolean {
	const type = mimeOf(file);
	if (type === 'model/gltf-binary') return true;
	return isUnknownType(type) && /\.glb$/i.test(file.name);
}

/** 3MF か。中身は zip なので、zip と判定されたものも拡張子で見る */
export function is3mfFile(file: FileLike): boolean {
	const type = mimeOf(file);
	if (type === 'model/3mf' || type === 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml') return true;
	if (!isUnknownType(type) && type !== 'application/zip' && type !== 'application/x-zip-compressed') return false;
	return /\.3mf$/i.test(file.name);
}
