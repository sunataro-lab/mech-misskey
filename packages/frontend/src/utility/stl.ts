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

/** ASCII の STL の、最初の何バイトまでで ASCII かどうかを見るか */
const ASCII_PROBE = 1024;

/**
 * 読む前に、STL の形が中身の大きさと合うかを見る（mech.5 の D。mech.2 の要修正 1）。
 * バイナリは、ヘッダーの三角形の数 n について 84 + 50n バイトが実際にあること（足りないのに n を信じると、
 * 読み出しが範囲の外に出るか、n に合わせた大きな配列を取ろうとする）。ASCII は solid で始まり endsolid があること。
 * three.js の STLLoader と同じく、大きさがちょうど合えばバイナリ、solid で始まらなければバイナリと見る。
 * 合わなければ StlFormatError。返すのは見分けた形
 */
export function checkStl(buffer: ArrayBuffer): 'binary' | 'ascii' {
	const bytes = new Uint8Array(buffer);
	const n = buffer.byteLength >= 84 ? new DataView(buffer).getUint32(80, true) : -1;
	if (n >= 0 && 84 + 50 * n === buffer.byteLength) {
		if (n === 0) throw new StlFormatError('no triangles');
		return 'binary';
	}
	const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, ASCII_PROBE)));
	if (!/^\s*solid/.test(head)) {
		if (n < 0) throw new StlFormatError('too short');
		if (n === 0) throw new StlFormatError('no triangles');
		if (84 + 50 * n > buffer.byteLength) throw new StlFormatError('truncated');
		return 'binary';
	}
	// ASCII。末尾の近くに endsolid があること（途中で切れたものは読まない）
	const tail = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, bytes.length - ASCII_PROBE)));
	if (!/endsolid/i.test(tail)) throw new StlFormatError('no endsolid');
	const body = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 64 * 1024)));
	if (!/facet/i.test(body)) throw new StlFormatError('no facets');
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
