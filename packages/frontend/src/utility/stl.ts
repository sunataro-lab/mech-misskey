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

/** ASCII の STL で、最後の endsolid のあとに置いてよい solid の数（名前に含むもの。STLLoader の読み直しの回数） */
const STL_TAIL_SOLID_MAX = 8;

/** "solid" のバイト列 */
const SOLID = [0x73, 0x6f, 0x6c, 0x69, 0x64];

/**
 * 読む前に、STL の形が中身の大きさと合うかを見る（mech.5 の D。mech.2 の要修正 1）。
 * 見分け方は three.js の STLLoader（isBinary）と同じにする: 大きさが 84 + 50n とちょうど合えばバイナリ、
 * 先頭の 0〜4 バイト目のどこかから "solid" が始まれば ASCII、それ以外はバイナリ。
 * バイナリは、ヘッダーの三角形の数 n について 84 + 50n バイトが実際にあること（足りないのに n を信じると、
 * n に合わせた大きな配列を取ろうとする）。ASCII は、solid … endsolid と facet … endfacet が正しく入れ子になって
 * 閉じていること（STLLoader の読み方は、閉じの無い solid や facet が 1 つあるごとに終わりまで読み直すので、
 * 数が合っていても順が崩れていると二乗の時間がかかる）。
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
	// ASCII。STLLoader の正規表現（/solid…endsolid/・/facet…endfacet/）が見る語を、前から 1 回だけ拾って入れ子を確かめる。
	// STLLoader と同じく小文字だけを見る。endsolid・endfacet は solid・facet より先に当てる（中に含むので）
	const text = new TextDecoder('latin1').decode(bytes);
	// 最後の endsolid より後ろの solid（名前の `endsolid solid_part` など）は、STLLoader では閉じが無く読まれない。
	// ただし閉じの無い solid が 1 つあるごとに終わりまで読み直すので、その数を上限で抑え、solid を開いたとは見ない
	// （後ろの facet・endfacet は今までどおり solid の外として断る）
	const lastEnd = text.lastIndexOf('endsolid');
	const bodyEnd = lastEnd < 0 ? text.length : lastEnd + 'endsolid'.length;
	const tailSolid = /solid/g;
	tailSolid.lastIndex = bodyEnd;
	for (let count = 0; tailSolid.exec(text) != null;) {
		if (++count > STL_TAIL_SOLID_MAX) throw new StlFormatError('no endsolid');
	}
	const word = /endsolid|solid|endfacet|facet/g;
	let inSolid = false;
	let inFacet = false;
	let facets = 0;
	for (let m = word.exec(text); m != null; m = word.exec(text)) {
		if (m.index >= bodyEnd && m[0] === 'solid') continue;
		switch (m[0]) {
			case 'solid':
				// solid の中の solid（名前の `solid solidbody` など）は、STLLoader では最初の solid から次の endsolid までの
				// 1 つに入るだけなので、数えない（endsolid があることは閉じで確かめるので、読み直しにもならない）
				inSolid = true;
				break;
			case 'endsolid':
				if (!inSolid || inFacet) throw new StlFormatError('unexpected endsolid');
				inSolid = false;
				break;
			case 'facet':
				if (!inSolid || inFacet) throw new StlFormatError('unexpected facet');
				inFacet = true;
				break;
			case 'endfacet':
				if (!inFacet) throw new StlFormatError('unexpected endfacet');
				inFacet = false;
				facets++;
				break;
		}
	}
	if (inSolid) throw new StlFormatError('no endsolid');
	if (facets === 0) throw new StlFormatError('no facets');
	return 'ascii';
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
