/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付のプレビューの試験で使う、GLB と 3MF を作る道具（Mech-Misskey 2026.12.0-mech.9）

import { crc32, deflateRawSync } from 'node:zlib';

export type GlbJson = Record<string, unknown>;

const pad4 = (n: number) => (4 - n % 4) % 4;

/** JSON とバイナリから GLB を組み立てる */
export function makeGlb(json: unknown, bin: Uint8Array = new Uint8Array(0)): ArrayBuffer {
	const text = new TextEncoder().encode(typeof json === 'string' ? json : JSON.stringify(json));
	const jsonLength = text.length + pad4(text.length);
	const binLength = bin.length + pad4(bin.length);
	const total = 12 + 8 + jsonLength + (bin.length > 0 ? 8 + binLength : 0);
	const out = new Uint8Array(total);
	const view = new DataView(out.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, total, true);
	view.setUint32(12, jsonLength, true);
	view.setUint32(16, 0x4e4f534a, true);
	out.fill(0x20, 20, 20 + jsonLength);
	out.set(text, 20);
	if (bin.length > 0) {
		view.setUint32(20 + jsonLength, binLength, true);
		view.setUint32(24 + jsonLength, 0x004e4942, true);
		out.set(bin, 28 + jsonLength);
	}
	return out.buffer;
}

/** 数の並びを bufferView と accessor にしながら、バイナリを組み立てる */
export class GlbBuilder {
	public readonly accessors: GlbJson[] = [];
	public readonly bufferViews: GlbJson[] = [];
	private readonly parts: Uint8Array[] = [];
	private length = 0;

	add(data: Float32Array | Uint32Array | Uint16Array | Uint8Array | Int16Array, type: 'SCALAR' | 'VEC3' | 'VEC4', normalized = false): number {
		const width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
		const componentType = data instanceof Float32Array ? 5126 : data instanceof Uint32Array ? 5125 : data instanceof Uint16Array ? 5123 : data instanceof Int16Array ? 5122 : 5121;
		const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		this.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.length });
		this.parts.push(bytes, new Uint8Array(pad4(bytes.length)));
		this.length += bytes.length + pad4(bytes.length);
		this.accessors.push({ bufferView: this.bufferViews.length - 1, componentType, count: data.length / width, type, ...(normalized ? { normalized: true } : {}) });
		return this.accessors.length - 1;
	}

	bin(): Uint8Array {
		const out = new Uint8Array(this.length);
		let at = 0;
		for (const p of this.parts) {
			out.set(p, at);
			at += p.length;
		}
		return out;
	}

	json(rest: GlbJson): GlbJson {
		return { asset: { version: '2.0' }, buffers: [{ byteLength: this.length }], bufferViews: this.bufferViews, accessors: this.accessors, ...rest };
	}

	build(rest: GlbJson): ArrayBuffer {
		return makeGlb(this.json(rest), this.bin());
	}
}

/** 直方体の頂点 8 個（原点から a × b × c） */
export function boxVertices(a: number, b: number, c: number): number[][] {
	return [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]];
}

/** 直方体の三角形 12 枚（外から見て反時計回り） */
export const BOX_TRIANGLES = [
	[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
	[1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
];

export type ZipItem = {
	name: string;
	data: Uint8Array | string;
	stored?: boolean;
	/** 目次に書く、展開後の大きさ（偽るとき） */
	size?: number;
	crc?: number;
	flags?: number;
	method?: number;
};

/** zip を作る */
export function makeZip(items: ZipItem[], comment = ''): ArrayBuffer {
	const encoder = new TextEncoder();
	const chunks: Uint8Array[] = [];
	const directory: Uint8Array[] = [];
	let at = 0;
	for (const item of items) {
		const raw = typeof item.data === 'string' ? encoder.encode(item.data) : item.data;
		const packed = item.stored ? raw : new Uint8Array(deflateRawSync(raw));
		const name = encoder.encode(item.name);
		const write = (view: DataView, o: number) => {
			view.setUint16(o, 20, true);
			view.setUint16(o + 2, item.flags ?? 0, true);
			view.setUint16(o + 4, item.method ?? (item.stored ? 0 : 8), true);
			view.setUint32(o + 10, item.crc ?? crc32(raw), true);
			view.setUint32(o + 14, packed.length, true);
			view.setUint32(o + 18, item.size ?? raw.length, true);
			view.setUint16(o + 22, name.length, true);
		};
		const local = new Uint8Array(30 + name.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		write(lv, 4);
		local.set(name, 30);
		const central = new Uint8Array(46 + name.length);
		const cv = new DataView(central.buffer);
		cv.setUint32(0, 0x02014b50, true);
		write(cv, 6);
		cv.setUint32(42, at, true);
		central.set(name, 46);
		directory.push(central);
		chunks.push(local, packed);
		at += local.length + packed.length;
	}
	const directorySize = directory.reduce((sum, d) => sum + d.length, 0);
	const note = encoder.encode(comment);
	const end = new Uint8Array(22 + note.length);
	const ev = new DataView(end.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, items.length, true);
	ev.setUint16(10, items.length, true);
	ev.setUint32(12, directorySize, true);
	ev.setUint32(16, at, true);
	ev.setUint16(20, note.length, true);
	end.set(note, 22);
	const all = [...chunks, ...directory, end];
	const out = new Uint8Array(all.reduce((sum, c) => sum + c.length, 0));
	let o = 0;
	for (const c of all) {
		out.set(c, o);
		o += c.length;
	}
	return out.buffer;
}

export const RELS = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';

const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';

export function modelXml(resources: string, build: string, attributes = 'unit="millimeter"'): string {
	return `<?xml version="1.0" encoding="UTF-8"?>\n<model ${attributes} xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n<resources>${resources}</resources>\n<build>${build}</build>\n</model>`;
}

export function meshXml(vertices: number[][], triangles: number[][]): string {
	return `<mesh><vertices>${vertices.map(v => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('')}</vertices><triangles>${triangles.map(t => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles></mesh>`;
}

export function boxObject(id: number, a: number, b: number, c: number): string {
	return `<object id="${id}" type="model">${meshXml(boxVertices(a, b, c), BOX_TRIANGLES)}</object>`;
}

export function make3mf(xml: string | Uint8Array, model: Partial<ZipItem> = {}, extra: ZipItem[] = []): ArrayBuffer {
	return makeZip([
		{ name: '[Content_Types].xml', data: CONTENT_TYPES },
		{ name: '_rels/.rels', data: RELS },
		{ name: '3D/3dmodel.model', data: xml, ...model },
		...extra,
	]);
}

/** 種から決まる乱数（0 以上 1 未満） */
export function seeded(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** 1〜8 か所のバイトを変えるか、途中で切ったもの */
export function corrupt(source: ArrayBuffer, random: () => number): ArrayBuffer {
	const out = new Uint8Array(source.slice(0));
	const n = 1 + Math.floor(random() * 8);
	for (let i = 0; i < n; i++) out[Math.floor(random() * out.length)] = Math.floor(random() * 256);
	return random() < 0.2 ? out.slice(0, Math.floor(random() * out.length)).buffer : out.buffer;
}
