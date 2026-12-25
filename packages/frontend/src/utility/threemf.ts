/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の 3MF（zip と XML）を読む（Mech-Misskey で追加。mech.16）。
// 描くのはコア仕様のメッシュ・部品・配置・単位だけ。色と、部品を別のファイルに分ける拡張は読まない。
// 仕様: 3MF Consortium, "3MF Core Specification"

import { Inflate } from 'three/addons/libs/fflate.module.js';
import { MESH_MAX_TRIANGLES, MESH_TICK, MeshFileError, buildMesh, overLimit } from '@/utility/mesh-file.js';
import type { MeshData, PutVertex } from '@/utility/mesh-file.js';
import type { FileSlicer } from '@/utility/preview-slicer.js';

export { is3mfFile } from '@/utility/preview-kind.js';

/** zip の項目の数の上限 */
export const THREEMF_MAX_ENTRIES = 1000;
/** 読む項目の、展開したあとの大きさの合計の上限 [byte] */
export const THREEMF_MAX_UNPACKED = 64 * 1024 * 1024;
/** 配置（部品を展開したあとの、メッシュと部品の数）の上限 */
export const THREEMF_MAX_PLACEMENTS = 10000;
/** 部品の深さの上限 */
export const THREEMF_MAX_DEPTH = 16;

function broken(detail: string): MeshFileError {
	return new MeshFileError('broken', detail);
}

// ---------------------------------------------------------------- zip

export type ZipEntry = {
	name: string;
	/** 展開後の大きさ（申告） */
	size: number;
	crc: number;
	method: 0 | 8;
	data: Uint8Array;
};

/** deflate に 1 回に渡す量 [byte]。膨らみ方に合わせて変える（deflate は最大で約 1,032 倍になるので、初めの 1 回は約 1 MB まで） */
const INFLATE_CHUNK_MIN = 1024;
const INFLATE_CHUNK_MAX = 16 * 1024;
/** 1 回に解く量の目安 [byte] */
const INFLATE_TARGET = 1024 * 1024;
/** 何も出てこないまま渡してよい量 [byte]。deflate の圧縮なしのまとまりは 64 KB までなので、正しいデータではその前に何か出る */
const INFLATE_IDLE_MAX = 512 * 1024;
/** 解いたデータを 1 回に渡す量 [byte] */
const OUTPUT_CHUNK = 256 * 1024;

/**
 * zip の目次を読む。中身はまだ解かない。暗号化と ZIP64 は断る
 * （ZIP64 の欄は読まない。大きさや数がふつうの欄に入りきらないものだけを断る）
 */
export function readZipEntries(buffer: ArrayBuffer): Map<string, ZipEntry> {
	const bytes = new Uint8Array(buffer);
	const view = new DataView(buffer);
	let end = -1;
	// 目次の終わりの印は、最後から 22 バイト + 注釈（65,535 バイトまで）の中にある
	for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 0xffff; i--) {
		if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) <= bytes.length) {
			end = i;
			break;
		}
	}
	if (end < 0) throw broken('not a zip');
	const count = view.getUint16(end + 10, true);
	const directorySize = view.getUint32(end + 12, true);
	const directoryAt = view.getUint32(end + 16, true);
	if (count === 0xffff || directorySize === 0xffffffff || directoryAt === 0xffffffff) throw new MeshFileError('unsupported', 'ZIP64');
	if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 8, true) !== count) throw new MeshFileError('unsupported', 'split zip');
	if (count > THREEMF_MAX_ENTRIES) throw overLimit('entries', THREEMF_MAX_ENTRIES, String(count));
	if (directoryAt + directorySize > end) throw broken('zip directory is out of range');

	const entries = new Map<string, ZipEntry>();
	const decoder = new TextDecoder();
	let at = directoryAt;
	for (let k = 0; k < count; k++) {
		if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) throw broken('zip directory');
		const flags = view.getUint16(at + 8, true);
		const method = view.getUint16(at + 10, true);
		const crc = view.getUint32(at + 16, true);
		const packed = view.getUint32(at + 20, true);
		const size = view.getUint32(at + 24, true);
		const nameLength = view.getUint16(at + 28, true);
		const next = at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
		const local = view.getUint32(at + 42, true);
		if (next > end) throw broken('zip directory');
		if (flags & 0x2041) throw new MeshFileError('encrypted', 'zip');
		if (packed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new MeshFileError('unsupported', 'ZIP64');
		if (method !== 0 && method !== 8) throw new MeshFileError('unsupported', `zip method ${method}`);
		if (method === 0 && packed !== size) throw broken('zip sizes');
		if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) throw broken('zip local header');
		const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
		if (dataAt + packed > bytes.length) throw broken('zip data is out of range');
		const name = normalizePartName(decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)));
		if (entries.has(name)) throw broken('zip has the same name twice');
		entries.set(name, { name, size, crc, method, data: bytes.subarray(dataAt, dataAt + packed) });
		at = next;
	}
	return entries;
}

/** 部品の名前（OPC では大文字と小文字を区別しない。先頭の / は付けたり付けなかったりする） */
function normalizePartName(name: string): string {
	return name.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

const CRC_TABLE = /* #__PURE__ */ (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c;
	}
	return table;
})();

function updateCrc(crc: number, data: Uint8Array): number {
	let c = crc;
	for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
	return c;
}

/**
 * 項目を少しずつ解いて sink に渡す。申告の大きさを信じず、実際に出た量が申告を超えたらそこで止める。
 * 最後に、量と CRC が申告と合うかを確かめる
 */
export async function unpackEntry(entry: ZipEntry, slicer: FileSlicer, sink: (data: Uint8Array) => void, onRatio: (ratio: number) => number = r => r): Promise<void> {
	let crc = 0xffffffff;
	let total = 0;
	const accept = async (data: Uint8Array, ratio: number) => {
		if (total + data.length > entry.size) throw broken('unpacked data is larger than declared');
		total += data.length;
		for (let i = 0; i < data.length; i += OUTPUT_CHUNK) {
			const part = data.subarray(i, i + OUTPUT_CHUNK);
			crc = updateCrc(crc, part);
			sink(part);
			if (slicer.due()) await slicer.pause(onRatio(ratio));
		}
	};
	if (entry.method === 0) {
		for (let i = 0; i < entry.data.length; i += OUTPUT_CHUNK) {
			await accept(entry.data.subarray(i, i + OUTPUT_CHUNK), i / entry.data.length);
		}
	} else {
		let out: Uint8Array = new Uint8Array(0);
		const inflate = new Inflate((data) => { out = data; });
		let idle = 0;
		let chunk = INFLATE_CHUNK_MIN;
		for (let i = 0; i < entry.data.length && total < entry.size;) {
			const next = Math.min(entry.data.length, i + chunk);
			try {
				inflate.push(entry.data.subarray(i, next), next === entry.data.length);
			} catch (err) {
				throw broken(`deflate: ${err instanceof Error ? err.message : String(err)}`);
			}
			idle = out.length === 0 ? idle + next - i : 0;
			if (idle > INFLATE_IDLE_MAX) throw broken('deflate: no output');
			await accept(out, i / entry.data.length);
			i = next;
			// 1 か所だけ大きく膨らむ形もあるので、これまでの平均と今回の、大きい方の倍率でみる
			const ratio = Math.max(total / i, out.length / chunk);
			chunk = Math.floor(Math.min(INFLATE_CHUNK_MAX, Math.max(INFLATE_CHUNK_MIN, INFLATE_TARGET / Math.max(1, ratio))));
			if (slicer.due()) await slicer.pause(onRatio(i / entry.data.length));
		}
	}
	if (total !== entry.size) throw broken('unpacked data is smaller than declared');
	if (((crc ^ 0xffffffff) >>> 0) !== entry.crc) throw broken('CRC mismatch');
}

// ---------------------------------------------------------------- XML

/** 1 つのタグの長さの上限（文字） */
const XML_MAX_TAG = 64 * 1024;
const XML_MAX_DEPTH = 100;
const XML_MAX_ATTRIBUTES = 64;

export type XmlHandler = {
	open(name: string, attribute: (key: string) => string | null, keys: readonly string[]): void;
	close(name: string): void;
};

const isSpace = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

/**
 * タグと属性だけを拾う、小さな XML の読み取り。文字を少しずつ渡せる。タグの間の文字は捨てる。
 * DOCTYPE は断る（実体の宣言で文が膨らむのを避けるため）。だから、実体参照は決まった 5 つと文字番号だけを戻し、ほかは断る。
 * 開いたタグと閉じたタグの対応は確かめる
 */
export class XmlReader {
	private buf = '';
	private mode: 'normal' | '-->' | ']]>' | '?>' = 'normal';
	private readonly stack: string[] = [];
	private seenRoot = false;
	private keys: string[] = [];
	private values: string[] = [];
	private readonly attribute = (key: string): string | null => {
		const i = this.keys.indexOf(key);
		return i < 0 ? null : decodeEntities(this.values[i]);
	};

	constructor(private readonly handler: XmlHandler) {}

	push(text: string): void {
		const s = this.buf + text;
		let i = 0;
		for (;;) {
			if (this.mode !== 'normal') {
				const j = s.indexOf(this.mode, i);
				if (j < 0) {
					// 終わりの印が切れ目にまたがるときのため、最後の 2 文字だけ残す
					this.buf = s.slice(Math.max(i, s.length - 2));
					return;
				}
				i = j + this.mode.length;
				this.mode = 'normal';
				continue;
			}
			const j = s.indexOf('<', i);
			if (j < 0) {
				this.buf = '';
				return;
			}
			const next = this.tag(s, j);
			if (next < 0) {
				if (s.length - j > XML_MAX_TAG) throw broken('XML tag is too long');
				this.buf = s.slice(j);
				return;
			}
			i = next;
		}
	}

	/** 全部渡し終えた。閉じていないタグが残っていれば断る */
	end(): void {
		if (this.mode !== 'normal' || this.buf !== '' || this.stack.length > 0 || !this.seenRoot) throw broken('XML is truncated');
	}

	/** s の j にある `<` から 1 つ読み、次の位置を返す。続きが足りなければ -1 */
	private tag(s: string, j: number): number {
		const n = s.length;
		const c = s.charCodeAt(j + 1);
		if (c !== c) return -1; // 続きがまだ無い（NaN）
		if (c === 0x3f) { // <?
			this.mode = '?>';
			return j + 2;
		}
		if (c === 0x21) { // <!
			if (s.startsWith('<!--', j)) {
				this.mode = '-->';
				return j + 4;
			}
			if (s.startsWith('<![CDATA[', j)) {
				this.mode = ']]>';
				return j + 9;
			}
			if (n - j < 9) return -1;
			throw new MeshFileError('unsupported', 'DOCTYPE');
		}
		if (c === 0x2f) { // </
			const e = s.indexOf('>', j);
			if (e < 0) return -1;
			const name = s.slice(j + 2, e).trimEnd();
			if (this.stack.pop() !== name) throw broken('XML tags do not match');
			this.handler.close(name);
			return e + 1;
		}
		let k = j + 1;
		while (k < n) {
			const d = s.charCodeAt(k);
			if (isSpace(d) || d === 0x2f || d === 0x3e) break;
			if (d === 0x3c) throw broken('XML tag');
			k++;
		}
		if (k >= n) return -1;
		const name = s.slice(j + 1, k);
		if (name === '') throw broken('XML tag');
		this.keys = [];
		this.values = [];
		for (;;) {
			while (k < n && isSpace(s.charCodeAt(k))) k++;
			if (k >= n) return -1;
			const d = s.charCodeAt(k);
			if (d === 0x3e || d === 0x2f) break;
			const eq = s.indexOf('=', k);
			// 値の無い属性が、離れた所の = を拾わないように、名前の長さを見る
			if (eq < 0 || eq - k > 256) {
				if (n - k <= 256) return -1;
				throw broken('XML attribute');
			}
			const key = s.slice(k, eq).trimEnd();
			if (key === '' || /[\s<>/"']/.test(key)) throw broken('XML attribute');
			let q = eq + 1;
			while (q < n && isSpace(s.charCodeAt(q))) q++;
			if (q >= n) return -1;
			const quote = s[q];
			if (quote !== '"' && quote !== '\'') throw broken('XML attribute');
			const e = s.indexOf(quote, q + 1);
			if (e < 0) return -1;
			if (this.keys.length >= XML_MAX_ATTRIBUTES) throw broken('too many XML attributes');
			this.keys.push(key);
			this.values.push(s.slice(q + 1, e));
			k = e + 1;
		}
		const empty = s.charCodeAt(k) === 0x2f;
		if (empty) {
			k++;
			if (k >= n) return -1;
			if (s.charCodeAt(k) !== 0x3e) throw broken('XML tag');
		}
		if (this.stack.length === 0 && this.seenRoot) throw broken('XML has two roots');
		if (this.stack.length >= XML_MAX_DEPTH) throw broken('XML is too deep');
		this.seenRoot = true;
		this.handler.open(name, this.attribute, this.keys);
		if (empty) this.handler.close(name);
		else this.stack.push(name);
		return k + 1;
	}
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };

function decodeEntities(raw: string): string {
	if (!raw.includes('&')) return raw;
	return raw.replace(/&([^;&]{0,16});|&/g, (_, body: string | undefined) => {
		if (body != null) {
			if (Object.hasOwn(ENTITIES, body)) return ENTITIES[body];
			const m = /^#(?:x([0-9a-f]{1,6})|([0-9]{1,7}))$/i.exec(body);
			const code = m == null ? -1 : m[1] != null ? parseInt(m[1], 16) : parseInt(m[2], 10);
			if (code > 0 && code <= 0x10ffff) return String.fromCodePoint(code);
		}
		throw broken('XML entity');
	});
}

/** 項目を解きながら XML として読む */
async function readXml(entry: ZipEntry, slicer: FileSlicer, handler: XmlHandler, onRatio?: (ratio: number) => number): Promise<void> {
	const xml = new XmlReader(handler);
	let decoder: TextDecoder | null = null;
	await unpackEntry(entry, slicer, data => {
		// 文字コードは UTF-8 か、BOM の付いた UTF-16（仕様で決まっている 2 つ）
		decoder ??= new TextDecoder(data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-8');
		xml.push(decoder.decode(data, { stream: true }));
	}, onRatio);
	xml.end();
}

// ---------------------------------------------------------------- 3MF

const UNIT_TO_MM: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

/** 必須と書かれていても、形を読むのに困らない拡張（色、三角形の組の名前、部品を別のファイルに分ける拡張。分けてあれば別に断る） */
const HARMLESS_EXTENSIONS = new Set([
	'http://schemas.microsoft.com/3dmanufacturing/material/2015/02',
	'http://schemas.microsoft.com/3dmanufacturing/production/2015/06',
	'http://schemas.microsoft.com/3dmanufacturing/trianglesets/2021/07',
]);

/** 4×3 の行列（3MF の並び。行ベクトルに右から掛ける） */
type Mat43 = number[];

const IDENTITY: Mat43 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** a を先、b を後に掛ける */
function multiply(a: Mat43, b: Mat43): Mat43 {
	const out = new Array<number>(12);
	for (let r = 0; r < 4; r++) {
		for (let c = 0; c < 3; c++) {
			out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c] + (r === 3 ? b[9 + c] : 0);
		}
	}
	return out;
}

const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

function toNumber(raw: string | null): number {
	if (raw == null) throw broken('missing number');
	const v = Number(raw);
	// Number は '' を 0、'0x10' を 16 と読むので、書き方も見る
	if (!Number.isFinite(v) || !NUMBER_RE.test(raw.trim())) throw broken('number');
	return v;
}

function toIndex(raw: string | null): number {
	if (raw == null || !/^\s*\d{1,10}\s*$/.test(raw)) throw broken('index');
	return Number(raw);
}

function toMatrix(raw: string | null): Mat43 {
	if (raw == null) return IDENTITY;
	const parts = raw.trim().split(/\s+/);
	if (parts.length !== 12) throw broken('transform');
	return parts.map(toNumber);
}

/** 数を継ぎ足していく配列。伸ばすたびに全部を写さないように、まとまりごとに持つ */
class Chunked<T extends Float64Array | Uint32Array> {
	private readonly chunks: T[] = [];
	public length = 0;

	constructor(private readonly make: (n: number) => T) {}

	push(v: number): void {
		const at = this.length & 0xffff;
		if (at === 0) this.chunks.push(this.make(0x10000));
		this.chunks[this.chunks.length - 1][at] = v;
		this.length++;
	}

	get(i: number): number {
		return this.chunks[i >>> 16][i & 0xffff];
	}
}

type Component = { object: ModelObject; matrix: Mat43 };

type ModelObject = {
	/** 頂点と三角形の始まり（全部の部品で 1 つの表を使う） */
	vertexAt: number;
	vertexCount: number;
	triangleAt: number;
	triangleCount: number;
	components: Component[];
	hasMesh: boolean;
	/** 部品を展開したあとの三角形と配置の数、部品の深さ */
	triangles: number;
	placements: number;
	depth: number;
};

const enum Tag { ignored, model, resources, object, mesh, vertices, triangles, components, build, leaf }

const CHILDREN: Partial<Record<Tag, Record<string, Tag>>> = {
	[Tag.model]: { resources: Tag.resources, build: Tag.build },
	[Tag.resources]: { object: Tag.object, basematerials: Tag.leaf },
	[Tag.object]: { mesh: Tag.mesh, components: Tag.components },
	[Tag.mesh]: { vertices: Tag.vertices, triangles: Tag.triangles },
	[Tag.vertices]: { vertex: Tag.leaf },
	[Tag.triangles]: { triangle: Tag.leaf },
	[Tag.components]: { component: Tag.leaf },
	[Tag.build]: { item: Tag.leaf },
};

class ModelReader implements XmlHandler {
	public readonly vertices = new Chunked(n => new Float64Array(n));
	public readonly indices = new Chunked(n => new Uint32Array(n));
	public readonly items: Component[] = [];
	public unit = 1;
	public skipped = false;
	private readonly objects = new Map<number, ModelObject>();
	private readonly tags: Tag[] = [];
	private prefix = '';
	private current: ModelObject | null = null;
	private currentId = 0;
	private componentCount = 0;

	open(name: string, attribute: (key: string) => string | null, keys: readonly string[]): void {
		const parent = this.tags.length === 0 ? null : this.tags[this.tags.length - 1];
		let tag = Tag.ignored;
		if (parent === null) {
			if (!/^(?:[^:]+:)?model$/.test(name)) throw broken('root is not a model');
			this.prefix = name.slice(0, -'model'.length);
			tag = Tag.model;
			this.model(attribute);
		} else if (parent !== Tag.ignored && name.startsWith(this.prefix)) {
			const local = this.prefix === '' ? name : name.slice(this.prefix.length);
			const children = CHILDREN[parent];
			if (children != null && Object.hasOwn(children, local)) tag = children[local];
		}
		this.tags.push(tag);
		switch (tag) {
			case Tag.leaf: this.leaf(parent!, attribute, keys); break;
			case Tag.object: this.beginObject(attribute); break;
			case Tag.mesh: {
				const o = this.current!;
				if (o.hasMesh || o.components.length > 0) throw broken('object has two bodies');
				o.hasMesh = true;
				break;
			}
			case Tag.components:
				if (this.current!.hasMesh) throw broken('object has two bodies');
				break;
			case Tag.ignored:
				// 色の表（m:colorgroup など）は描かないことを知らせる
				if (parent === Tag.resources) this.skipped = true;
				break;
		}
	}

	close(): void {
		const tag = this.tags.pop();
		if (tag === Tag.object && this.current != null) {
			this.objects.set(this.currentId, this.current);
			this.current = null;
		}
	}

	private model(attribute: (key: string) => string | null): void {
		const unit = attribute('unit') ?? 'millimeter';
		if (!Object.hasOwn(UNIT_TO_MM, unit)) throw broken('unit');
		this.unit = UNIT_TO_MM[unit];
		for (const prefix of (attribute('requiredextensions') ?? '').split(/\s+/)) {
			if (prefix === '') continue;
			const ns = attribute(`xmlns:${prefix}`);
			if (ns == null || !HARMLESS_EXTENSIONS.has(ns)) throw new MeshFileError('unsupported', `extension ${prefix.slice(0, 40)}`);
		}
	}

	private beginObject(attribute: (key: string) => string | null): void {
		const id = toIndex(attribute('id'));
		if (this.objects.has(id)) throw broken('object id is used twice');
		// 使われる物は、どれも 1 つ以上の配置になる
		if (this.objects.size >= THREEMF_MAX_PLACEMENTS) throw overLimit('placements', THREEMF_MAX_PLACEMENTS, 'objects');
		this.currentId = id;
		this.current = {
			vertexAt: this.vertices.length / 3, vertexCount: 0,
			triangleAt: this.indices.length / 3, triangleCount: 0,
			components: [], hasMesh: false,
			triangles: 0, placements: 1, depth: 1,
		};
	}

	private leaf(parent: Tag, attribute: (key: string) => string | null, keys: readonly string[]): void {
		switch (parent) {
			case Tag.resources:
				this.skipped = true;
				break;
			case Tag.vertices: {
				this.vertices.push(toNumber(attribute('x')));
				this.vertices.push(toNumber(attribute('y')));
				this.vertices.push(toNumber(attribute('z')));
				this.current!.vertexCount++;
				break;
			}
			case Tag.triangles: {
				const o = this.current!;
				for (const key of ['v1', 'v2', 'v3']) {
					const v = toIndex(attribute(key));
					if (v >= o.vertexCount) throw broken('vertex index is out of range');
					this.indices.push(v);
				}
				o.triangleCount++;
				o.triangles++;
				break;
			}
			case Tag.components: {
				if (++this.componentCount > THREEMF_MAX_PLACEMENTS) throw overLimit('placements', THREEMF_MAX_PLACEMENTS, 'components');
				const o = this.current!;
				const child = this.reference(attribute, keys);
				o.components.push(child);
				// 部品の中身は先に数え終わっているので、足すだけで展開したあとの数になる
				o.triangles += child.object.triangles;
				o.placements += child.object.placements;
				o.depth = Math.max(o.depth, 1 + child.object.depth);
				if (o.depth > THREEMF_MAX_DEPTH) throw overLimit('depth', THREEMF_MAX_DEPTH, String(o.depth));
				break;
			}
			case Tag.build:
				if (this.items.length >= THREEMF_MAX_PLACEMENTS) throw overLimit('placements', THREEMF_MAX_PLACEMENTS, 'items');
				this.items.push(this.reference(attribute, keys));
				break;
		}
	}

	/** 部品か配置が指す物。先に書き終わった物だけを指せるので、循環にはならない */
	private reference(attribute: (key: string) => string | null, keys: readonly string[]): Component {
		if (keys.some(k => k.endsWith(':path'))) throw new MeshFileError('split', 'component in another part');
		const object = this.objects.get(toIndex(attribute('objectid')));
		if (object == null) throw broken('object is not defined yet');
		return { object, matrix: toMatrix(attribute('transform')) };
	}
}

/** `_rels/.rels` に書かれた本体の名前。無ければ、よく使われる名前 */
async function findModelName(entries: Map<string, ZipEntry>, slicer: FileSlicer): Promise<string> {
	let target: string | null = null;
	const rels = entries.get('_rels/.rels');
	if (rels != null) {
		await readXml(rels, slicer, {
			open(name, attribute) {
				if (target == null && /(?:^|:)Relationship$/.test(name) && attribute('Type') === 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel') target = attribute('Target');
			},
			close() {},
		}, () => 0);
	}
	if (target == null) return '3d/3dmodel.model';
	try {
		return normalizePartName(decodeURIComponent(target));
	} catch {
		return normalizePartName(target);
	}
}

export async function read3mf(buffer: ArrayBuffer, slicer: FileSlicer): Promise<MeshData> {
	const entries = readZipEntries(buffer);
	const relsSize = entries.get('_rels/.rels')?.size ?? 0;
	// 本体を解く前に、申告の合計を見る。実際に出た量は、解きながら申告と比べる
	if (relsSize > THREEMF_MAX_UNPACKED) throw overLimit('unpacked', THREEMF_MAX_UNPACKED, String(relsSize));
	const entry = entries.get(await findModelName(entries, slicer));
	if (entry == null) throw broken('no model part');
	if (relsSize + entry.size > THREEMF_MAX_UNPACKED) throw overLimit('unpacked', THREEMF_MAX_UNPACKED, String(relsSize + entry.size));
	const model = new ModelReader();
	await readXml(entry, slicer, model, r => r * 0.8);

	// 展開する前に、展開したあとの数を見る
	let triangles = 0;
	let placements = 0;
	for (const { object } of model.items) {
		triangles += object.triangles;
		placements += object.placements;
	}
	if (placements > THREEMF_MAX_PLACEMENTS) throw overLimit('placements', THREEMF_MAX_PLACEMENTS, String(placements));
	if (triangles > MESH_MAX_TRIANGLES) throw overLimit('triangles', MESH_MAX_TRIANGLES, String(triangles));

	const draws: { object: ModelObject; matrix: Mat43 }[] = [];
	const expand = ({ object, matrix }: Component, parent: Mat43) => {
		const m = multiply(matrix, parent);
		if (object.triangleCount > 0) draws.push({ object, matrix: m });
		for (const c of object.components) expand(c, m);
	};
	for (const item of model.items) expand(item, IDENTITY);
	if (slicer.due()) await slicer.pause();

	const { vertices, indices, unit } = model;
	let done = 0;
	const walk = async (put: PutVertex) => {
		for (const { object, matrix: m } of draws) {
			for (let t = 0; t < object.triangleCount; t++) {
				for (let k = 0; k < 3; k++) {
					const i = (object.vertexAt + indices.get((object.triangleAt + t) * 3 + k)) * 3;
					const x = vertices.get(i);
					const y = vertices.get(i + 1);
					const z = vertices.get(i + 2);
					put(
						(x * m[0] + y * m[3] + z * m[6] + m[9]) * unit,
						(x * m[1] + y * m[4] + z * m[7] + m[10]) * unit,
						(x * m[2] + y * m[5] + z * m[8] + m[11]) * unit,
						1, 1, 1,
					);
				}
				if (++done % MESH_TICK === 0 && slicer.due()) await slicer.pause(0.8 + 0.1 * done / triangles);
			}
		}
	};
	return await buildMesh(triangles, false, model.skipped, walk);
}
