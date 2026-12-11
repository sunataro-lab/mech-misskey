/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3D 表示まわりの、three.js を使わない部分（Mech-Misskey で追加）

import type * as Misskey from 'misskey-js';

/** 3D で表示する大きさの上限。これより大きいものはダウンロードだけにする（スマホのメモリを考えて） */
export const STL_MAX_BYTES = 32 * 1024 * 1024;

/**
 * STL かどうか。サーバーが model/stl にしたもの（このサーバーで 2026.11.1-mech.2 から）のほか、
 * ほかのサーバーのファイルや、それより前に上げたファイル（application/octet-stream）は拡張子で見る。
 */
export function isStlFile(file: Pick<Misskey.entities.DriveFile, 'type' | 'name'>): boolean {
	const type = file.type.toLowerCase();
	if (type === 'model/stl' || type === 'model/x.stl-binary' || type === 'model/x.stl-ascii' || type === 'application/sla') return true;
	if (type !== 'application/octet-stream' && type !== 'text/plain' && type !== '') return false;
	return /\.stl$/i.test(file.name);
}

export class StlTooLargeError extends Error {
	constructor() {
		super('STL is too large');
	}
}

export class StlFormatError extends Error {
	constructor(reason: string) {
		super(`not an STL: ${reason}`);
	}
}

/** "solid" のバイト列 */
const SOLID = [0x73, 0x6f, 0x6c, 0x69, 0x64];

/**
 * 読む前に、STL の形が中身の大きさと合うかを見る（mech.5 の D。mech.2 の要修正 1）。
 * 見分け方は three.js の STLLoader（isBinary）と同じにする: 大きさが 84 + 50n とちょうど合えばバイナリ、
 * 先頭の 0〜4 バイト目のどこかから "solid" が始まれば ASCII、それ以外はバイナリ。
 * バイナリは、ヘッダーの三角形の数 n について 84 + 50n バイトが実際にあること（足りないのに n を信じると、
 * n に合わせた大きな配列を取ろうとする）。ASCII は、facet と endfacet の数が合い、endsolid があること
 * （endfacet の無い facet が並ぶと、STLLoader の読み方は二乗の時間がかかる）。
 * 合わなければ StlFormatError。返すのは見分けた形
 */
export function checkStl(buffer: ArrayBuffer): 'binary' | 'ascii' {
	const bytes = new Uint8Array(buffer);
	const n = buffer.byteLength >= 84 ? new DataView(buffer).getUint32(80, true) : -1;
	if (n >= 0 && 84 + 50 * n === buffer.byteLength) {
		if (n === 0) throw new StlFormatError('no triangles');
		return 'binary';
	}
	let ascii = false;
	for (let off = 0; off < 5 && !ascii; off++) {
		ascii = SOLID.every((b, k) => bytes[off + k] === b);
	}
	if (!ascii) {
		if (n < 0) throw new StlFormatError('too short');
		if (n === 0) throw new StlFormatError('no triangles');
		if (84 + 50 * n > buffer.byteLength) throw new StlFormatError('truncated');
		return 'binary';
	}
	// ASCII。STLLoader と同じく、大文字と小文字は分けて数える（STLLoader の正規表現は小文字だけを見る）
	const text = new TextDecoder('latin1').decode(bytes);
	const all = countOf(text, 'facet');
	const ends = countOf(text, 'endfacet');
	if (ends === 0) throw new StlFormatError('no facets');
	if (all - ends !== ends) throw new StlFormatError('unbalanced facets');
	if (!text.includes('endsolid')) throw new StlFormatError('no endsolid');
	return 'ascii';
}

function countOf(text: string, word: string): number {
	let count = 0;
	for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + word.length)) count++;
	return count;
}

/**
 * url の中身を、上限 maxBytes までで読む。超えたら途中でやめて StlTooLargeError。
 * Content-Length を偽る・付けない相手でも、読んだ量で止める。
 */
export async function fetchWithLimit(url: string, maxBytes: number, signal?: AbortSignal): Promise<ArrayBuffer> {
	const res = await window.fetch(url, { mode: 'cors', credentials: 'omit', signal });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const declared = Number(res.headers.get('content-length'));
	if (Number.isFinite(declared) && declared > maxBytes) {
		await res.body?.cancel();
		throw new StlTooLargeError();
	}
	if (res.body == null) {
		const buf = await res.arrayBuffer();
		if (buf.byteLength > maxBytes) throw new StlTooLargeError();
		return buf;
	}
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel();
			throw new StlTooLargeError();
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out.buffer;
}

/** 寸法の表示（有効数字 3 桁。STL に単位は無いので数だけ） */
export function formatDimensions(size: [number, number, number]): string {
	const fmt = (n: number) => {
		if (n === 0) return '0';
		const digits = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(n))));
		return Number(n.toFixed(Math.min(digits, 6))).toString();
	};
	return size.map(fmt).join(' × ');
}
