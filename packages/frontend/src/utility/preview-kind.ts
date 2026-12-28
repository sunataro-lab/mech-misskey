/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の CSV・GLB・3MF・図面・結晶構造・工学ノートブック・力学の砂場の見分けと、大きさの上限（Mech-Misskey で追加。mech.16）。
// 添付の一覧（MkMediaList.vue）がいつも読むので、ここには読み取りの芯を置かず、ほかのファイルも読み込まない

type FileLike = { type: string; name: string };

export const CSV_FILE_MAX_BYTES = 4 * 1024 * 1024;
export const GLB_MAX_BYTES = 32 * 1024 * 1024;
export const THREEMF_MAX_BYTES = 32 * 1024 * 1024;
/** 工学ノートブックの名前の末尾 */
export const NOTEBOOK_FILE_SUFFIX = '.mechnote.json';

/** 力学の砂場のファイルの名前の末尾 */
export const DYN_FILE_SUFFIX = '.mechdyn.json';

const GERBER_EXT_RE = /\.(?:gbr|ger|gtl|gbl|gts|gbs|gto|gbo|gko|gm1)$/i;
const DXF_TYPES = new Set(['image/vnd.dxf', 'image/x-dxf', 'application/dxf', 'application/x-dxf', 'drawing/x-dxf']);
const GERBER_TYPES = new Set(['application/vnd.gerber', 'application/x-gerber']);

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

/** DXF か。名前が .dxf で、種類が DXF のものか、テキスト・不明のときだけ */
export function isDxfFile(file: FileLike): boolean {
	const type = mimeOf(file);
	return /\.dxf$/i.test(file.name) && (DXF_TYPES.has(type) || isUnknownType(type) || type.startsWith('text/'));
}

/** 結晶構造（CIF）か。名前が .cif で、種類が CIF のものか、テキスト・不明のときだけ */
export function isCifFile(file: FileLike): boolean {
	const type = mimeOf(file);
	return /\.cif$/i.test(file.name) && (type === 'chemical/x-cif' || isUnknownType(type) || type.startsWith('text/'));
}

/** Gerber か。名前の拡張子が基板の層のもので、種類が Gerber のものか、テキスト・不明のときだけ */
export function isGerberFile(file: FileLike): boolean {
	const type = mimeOf(file);
	return GERBER_EXT_RE.test(file.name) && (GERBER_TYPES.has(type) || isUnknownType(type) || type.startsWith('text/'));
}

/** 独自の JSON のファイルか。名前の末尾で決める。種類は JSON・テキスト・不明のどれか */
function isMechJson(file: FileLike, suffix: string): boolean {
	const type = mimeOf(file);
	if (type !== 'application/json' && type !== 'text/plain' && !isUnknownType(type)) return false;
	return file.name.toLowerCase().endsWith(suffix);
}

/** 工学ノートブックか */
export function isNotebookFile(file: FileLike): boolean {
	return isMechJson(file, NOTEBOOK_FILE_SUFFIX);
}

/** 力学の砂場のファイルか */
export function isDynFile(file: FileLike): boolean {
	return isMechJson(file, DYN_FILE_SUFFIX);
}
