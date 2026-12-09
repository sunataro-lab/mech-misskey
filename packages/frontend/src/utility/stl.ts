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
