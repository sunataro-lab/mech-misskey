/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL のファイルから、三角形の頂点の列を読む（Mech-Misskey で追加）。three.js を使わないので、試験でも Worker でも同じに動く

import { StlFormatError, StlTooLargeError, checkStl } from '@/utility/stl.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';

/** 三角形が多すぎて解析できない（表示はできる） */
export class StlTooManyTrianglesError extends Error {
	constructor(public readonly triangles: number) {
		super(`too many triangles: ${triangles}`);
	}
}

/**
 * 三角形ごとに 9 つの数（3 頂点の x・y・z）。順はファイルのまま。法線の欄は使わない（頂点の順から決める）。
 * 壊れていれば StlFormatError、大きすぎれば StlTooLargeError、三角形が多すぎれば StlTooManyTrianglesError
 */
export function readStlTriangles(buffer: ArrayBuffer): Float32Array {
	if (buffer.byteLength > CAE3_LIMITS.stlBytes) throw new StlTooLargeError();
	const out = checkStl(buffer) === 'binary' ? readBinary(buffer) : readAscii(buffer);
	for (let i = 0; i < out.length; i++) {
		if (!Number.isFinite(out[i])) throw new StlFormatError('not a finite number');
	}
	return out;
}

function readBinary(buffer: ArrayBuffer): Float32Array {
	const view = new DataView(buffer);
	const n = view.getUint32(80, true);
	if (n > CAE3_LIMITS.triangles) throw new StlTooManyTrianglesError(n);
	const out = new Float32Array(9 * n);
	for (let t = 0; t < n; t++) {
		const at = 84 + 50 * t + 12;
		for (let k = 0; k < 9; k++) out[9 * t + k] = view.getFloat32(at + 4 * k, true);
	}
	return out;
}

function readAscii(buffer: ArrayBuffer): Float32Array {
	const text = new TextDecoder('latin1').decode(buffer);
	const word = /\bvertex\s+(\S+)\s+(\S+)\s+(\S+)|\bendfacet\b/g;
	const values: number[] = [];
	let inFacet = 0;
	let facets = 0;
	for (let m = word.exec(text); m != null; m = word.exec(text)) {
		if (m[1] == null) {
			if (inFacet !== 3) throw new StlFormatError('a facet must have 3 vertices');
			inFacet = 0;
			if (++facets > CAE3_LIMITS.triangles) throw new StlTooManyTrianglesError(facets);
			continue;
		}
		if (++inFacet > 3) throw new StlFormatError('a facet must have 3 vertices');
		values.push(Number(m[1]), Number(m[2]), Number(m[3]));
	}
	if (inFacet !== 0 || facets === 0) throw new StlFormatError('no facets');
	return Float32Array.from(values);
}

/** ファイルの SHA-256（16 進の小文字 64 字）。暗号の部品が使えない所（https でないページ）では null */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string | null> {
	const subtle = globalThis.crypto?.subtle as SubtleCrypto | undefined;
	if (subtle == null) return null;
	const digest = new Uint8Array(await subtle.digest('SHA-256', buffer));
	return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}
