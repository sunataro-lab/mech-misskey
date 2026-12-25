/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の GLB（glTF 2.0 のバイナリ）を読む（Mech-Misskey で追加。mech.16）。
// 描くのは三角形のメッシュの形と、材料の色・頂点の色だけ。テクスチャ・アニメーション・スキンは読まない。
// ファイルに書かれた uri は断り、外へは取りに行かない。数と範囲は、配列を作る前に全部確かめる。
// 仕様: Khronos, "glTF 2.0 Specification"

import { MESH_MAX_TRIANGLES, MESH_TICK, MeshFileError, buildMesh, overLimit } from '@/utility/mesh-file.js';
import type { MeshData, PutVertex } from '@/utility/mesh-file.js';
import type { FileSlicer } from '@/utility/preview-slicer.js';

export { isGlbFile } from '@/utility/preview-kind.js';

/** JSON の部分の大きさの上限 [byte] */
export const GLB_MAX_JSON_BYTES = 4 * 1024 * 1024;
export const GLB_MAX_NODES = 5000;
export const GLB_MAX_DEPTH = 64;
/** 描くまとまり（配置したあとの primitive）の数の上限 */
export const GLB_MAX_DRAWS = 5000;

const MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
/** glTF の長さは m */
const M_TO_MM = 1000;

/** 無いと形が変わる拡張のうち、読めるもの。見た目だけの拡張（KHR_materials_* など）は無くても形が変わらない */
const SUPPORTED_REQUIRED = /^(?:KHR_mesh_quantization|KHR_materials_.+|KHR_texture_.+|EXT_texture_.+|KHR_lights_punctual|KHR_xmp.*)$/;

type Json = Record<string, unknown>;

function broken(detail: string): MeshFileError {
	return new MeshFileError('broken', detail);
}

function asObject(v: unknown, what: string): Json {
	if (typeof v !== 'object' || v === null || Array.isArray(v)) throw broken(`${what} is not an object`);
	return v as Json;
}

/** 無ければ空の配列 */
function asArray(v: unknown, what: string): unknown[] {
	if (v === undefined) return [];
	if (!Array.isArray(v)) throw broken(`${what} is not an array`);
	return v;
}

/** 0 以上の整数。def があれば、無いときにそれを返す */
function asUint(v: unknown, what: string, def?: number): number {
	if (v === undefined && def !== undefined) return def;
	if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw broken(`${what} is not a non-negative integer`);
	return v;
}

/** 有限の数 n 個。無ければ null */
function asNumbers(v: unknown, n: number, what: string): number[] | null {
	if (v === undefined) return null;
	if (!Array.isArray(v) || v.length !== n || !v.every(x => typeof x === 'number' && Number.isFinite(x))) throw broken(`${what} is not ${n} numbers`);
	return v as number[];
}

function itemOf(list: unknown[], index: number, what: string): Json {
	if (index >= list.length) throw broken(`${what} ${index} is out of range`);
	return asObject(list[index], `${what} ${index}`);
}

const COMPONENT_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_SIZE: Record<string, number> = { SCALAR: 1, VEC3: 3, VEC4: 4 };

type Accessor = {
	count: number;
	/** i 番目の k 個目の値 */
	get(i: number, k: number): number;
};

type Primitive = {
	triangles: number;
	mode: 4 | 5 | 6;
	position: Accessor;
	indices: Accessor | null;
	color: Accessor | null;
	/** 材料の色（線形） */
	base: [number, number, number];
};

type Mesh = { primitives: Primitive[]; triangles: number };

/** 列優先の 4×4 */
type Mat4 = number[];

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a: Mat4, b: Mat4): Mat4 {
	const out = new Array<number>(16);
	for (let c = 0; c < 4; c++) {
		for (let r = 0; r < 4; r++) {
			out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
		}
	}
	return out;
}

function localMatrix(node: Json): Mat4 {
	const m = asNumbers(node.matrix, 16, 'matrix');
	if (m != null) return m;
	const t = asNumbers(node.translation, 3, 'translation') ?? [0, 0, 0];
	const q = asNumbers(node.rotation, 4, 'rotation') ?? [0, 0, 0, 1];
	const s = asNumbers(node.scale, 3, 'scale') ?? [1, 1, 1];
	const len = Math.hypot(...q);
	if (!(len > 0 && len < Infinity)) throw broken('rotation is not a quaternion');
	const [x, y, z, w] = q.map(v => v / len);
	return [
		(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
		2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
		2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
		t[0], t[1], t[2], 1,
	];
}

class GlbDocument {
	private readonly accessors: unknown[];
	private readonly views: unknown[];
	private readonly buffers: unknown[];
	private readonly materials: unknown[];
	private readonly meshes: unknown[];
	private readonly nodes: unknown[];
	private readonly quantized: boolean;
	/** 描かなかったもの（点・線・テクスチャ・スキン・アニメーションなど）がある */
	public skipped = false;
	public hasColor = false;

	constructor(private readonly json: Json, private readonly bin: Uint8Array) {
		this.accessors = asArray(json.accessors, 'accessors');
		this.views = asArray(json.bufferViews, 'bufferViews');
		this.buffers = asArray(json.buffers, 'buffers');
		this.materials = asArray(json.materials, 'materials');
		this.meshes = asArray(json.meshes, 'meshes');
		this.nodes = asArray(json.nodes, 'nodes');
		const images = asArray(json.images, 'images');
		if (!/^2\./.test(String(asObject(json.asset, 'asset').version))) throw new MeshFileError('unsupported', 'glTF version');
		for (const item of [...this.buffers, ...images]) {
			if (asObject(item, 'buffer or image').uri !== undefined) throw new MeshFileError('external', 'uri');
		}
		const required = asArray(json.extensionsRequired, 'extensionsRequired');
		for (const name of required) {
			if (typeof name !== 'string' || !SUPPORTED_REQUIRED.test(name)) throw new MeshFileError('unsupported', `extension ${String(name).slice(0, 80)}`);
		}
		this.quantized = [...required, ...asArray(json.extensionsUsed, 'extensionsUsed')].includes('KHR_mesh_quantization');
		if (images.length > 0 || asArray(json.animations, 'animations').length > 0 || asArray(json.skins, 'skins').length > 0) this.skipped = true;
	}

	private accessor(index: number, what: string, type: string[], components: number[], normalizedOnly: boolean): Accessor {
		const a = itemOf(this.accessors, index, 'accessor');
		if (a.sparse !== undefined) throw new MeshFileError('unsupported', 'sparse accessor');
		// 圧縮されたメッシュ（Draco）は、accessor に bufferView が無い。0 で埋めた形は描かない
		if (a.bufferView === undefined) throw new MeshFileError('unsupported', 'accessor without data');
		if (typeof a.type !== 'string' || !type.includes(a.type)) throw broken(`${what} type`);
		const componentType = asUint(a.componentType, 'componentType');
		if (!components.includes(componentType)) throw broken(`${what} componentType`);
		const normalized = a.normalized === true;
		if (normalizedOnly && componentType !== 5126 && !normalized) throw broken(`${what} is not normalized`);
		const count = asUint(a.count, 'count');
		const width = TYPE_SIZE[a.type];
		const size = COMPONENT_SIZE[componentType];
		const view = itemOf(this.views, asUint(a.bufferView, 'bufferView'), 'bufferView');
		if (view.extensions !== undefined && asObject(view.extensions, 'extensions').EXT_meshopt_compression !== undefined) throw new MeshFileError('unsupported', 'meshopt');
		// GLB の中にデータがあるのは 0 番の buffer だけ
		if (asUint(view.buffer, 'buffer') !== 0) throw broken('buffer without data');
		const buffer = itemOf(this.buffers, 0, 'buffer');
		const available = Math.min(asUint(buffer.byteLength, 'byteLength'), this.bin.byteLength);
		const viewOffset = asUint(view.byteOffset, 'byteOffset', 0);
		const viewLength = asUint(view.byteLength, 'byteLength');
		if (viewOffset + viewLength > available) throw broken('bufferView is out of range');
		const stride = asUint(view.byteStride, 'byteStride', width * size);
		if (stride < width * size || stride > 252) throw broken('byteStride');
		const offset = asUint(a.byteOffset, 'byteOffset', 0);
		if (count > 0 && offset + stride * (count - 1) + width * size > viewLength) throw broken(`${what} is out of range`);
		const data = new DataView(this.bin.buffer, this.bin.byteOffset + viewOffset + offset, count > 0 ? stride * (count - 1) + width * size : 0);
		const read = ((): (at: number) => number => {
			switch (componentType) {
				case 5120: return normalized ? at => Math.max(data.getInt8(at) / 127, -1) : at => data.getInt8(at);
				case 5121: return normalized ? at => data.getUint8(at) / 255 : at => data.getUint8(at);
				case 5122: return normalized ? at => Math.max(data.getInt16(at, true) / 32767, -1) : at => data.getInt16(at, true);
				case 5123: return normalized ? at => data.getUint16(at, true) / 65535 : at => data.getUint16(at, true);
				case 5125: return at => data.getUint32(at, true);
				default: return at => data.getFloat32(at, true);
			}
		})();
		return { count, get: (i, k) => read(i * stride + k * size) };
	}

	private primitive(raw: unknown): Primitive | null {
		const p = asObject(raw, 'primitive');
		const mode = asUint(p.mode, 'mode', 4);
		if (mode > 6) throw broken('mode');
		if (mode < 4) {
			this.skipped = true;
			return null;
		}
		const attributes = asObject(p.attributes, 'attributes');
		// POSITION の無いまとまりは、仕様では描かない
		if (attributes.POSITION === undefined) {
			this.skipped = true;
			return null;
		}
		const position = this.accessor(asUint(attributes.POSITION, 'POSITION'), 'POSITION', ['VEC3'], this.quantized ? [5120, 5121, 5122, 5123, 5126] : [5126], false);
		const indices = p.indices === undefined ? null : this.accessor(asUint(p.indices, 'indices'), 'indices', ['SCALAR'], [5121, 5123, 5125], false);
		const color = attributes.COLOR_0 === undefined ? null : this.accessor(asUint(attributes.COLOR_0, 'COLOR_0'), 'COLOR_0', ['VEC3', 'VEC4'], [5121, 5123, 5126], true);
		if (color != null && color.count < position.count) throw broken('COLOR_0 is shorter than POSITION');
		let base: [number, number, number] = [1, 1, 1];
		if (p.material !== undefined) {
			const material = itemOf(this.materials, asUint(p.material, 'material'), 'material');
			const pbr = material.pbrMetallicRoughness === undefined ? {} : asObject(material.pbrMetallicRoughness, 'pbrMetallicRoughness');
			const factor = asNumbers(pbr.baseColorFactor, 4, 'baseColorFactor');
			if (factor != null) base = [factor[0], factor[1], factor[2]];
			this.hasColor = true;
		}
		if (color != null) this.hasColor = true;
		const n = indices?.count ?? position.count;
		return {
			triangles: mode === 4 ? Math.floor(n / 3) : Math.max(0, n - 2),
			mode: mode as 4 | 5 | 6,
			position, indices, color, base,
		};
	}

	/**
	 * ノードを上からたどり、描くまとまりを並べる。親が 2 つあるノードと循環は断る
	 * （どのノードも親が高々 1 つで、親の無いノードから全部に届けば、循環は無い）
	 */
	draws(): { draws: { primitive: Primitive; matrix: Mat4 }[]; triangles: number } {
		const n = this.nodes.length;
		if (n > GLB_MAX_NODES) throw overLimit('nodes', GLB_MAX_NODES, String(n));
		const children: number[][] = [];
		const hasParent = new Uint8Array(n);
		for (let i = 0; i < n; i++) {
			const list = asArray(asObject(this.nodes[i], 'node').children, 'children').map(c => asUint(c, 'child'));
			for (const c of list) {
				if (c >= n) throw broken('child is out of range');
				if (hasParent[c]) throw broken('node has two parents');
				hasParent[c] = 1;
			}
			children.push(list);
		}
		let queue: number[] = [];
		for (let i = 0; i < n; i++) if (!hasParent[i]) queue.push(i);
		let reached = queue.length;
		for (let level = 1; queue.length > 0; level++) {
			if (level > GLB_MAX_DEPTH) throw overLimit('depth', GLB_MAX_DEPTH, String(level));
			const next: number[] = [];
			for (const i of queue) next.push(...children[i]);
			reached += next.length;
			queue = next;
		}
		if (reached !== n) throw broken('nodes have a cycle');

		const scenes = asArray(this.json.scenes, 'scenes');
		let roots: number[];
		if (scenes.length > 0) {
			const scene = itemOf(scenes, asUint(this.json.scene, 'scene', 0), 'scene');
			roots = asArray(scene.nodes, 'scene.nodes').map(i => asUint(i, 'scene node'));
			if (new Set(roots).size !== roots.length) throw broken('scene has the same node twice');
			for (const i of roots) {
				if (i >= n) throw broken('scene node is out of range');
				if (hasParent[i]) throw broken('scene node is not a root');
			}
		} else {
			roots = [];
			for (let i = 0; i < n; i++) if (!hasParent[i]) roots.push(i);
		}

		const meshes = new Map<number, Mesh>();
		const draws: { primitive: Primitive; matrix: Mat4 }[] = [];
		let triangles = 0;
		const stack = roots.reverse().map(i => ({ i, parent: IDENTITY }));
		for (;;) {
			const at = stack.pop();
			if (at == null) break;
			const node = this.nodes[at.i] as Json;
			if (node.extensions !== undefined && asObject(node.extensions, 'extensions').EXT_mesh_gpu_instancing !== undefined) this.skipped = true;
			const matrix = multiply(at.parent, localMatrix(node));
			if (node.mesh !== undefined) {
				const index = asUint(node.mesh, 'mesh');
				let mesh = meshes.get(index);
				if (mesh == null) {
					mesh = this.mesh(index);
					meshes.set(index, mesh);
				}
				// 並べる前に数える
				if (draws.length + mesh.primitives.length > GLB_MAX_DRAWS) throw overLimit('draws', GLB_MAX_DRAWS, String(draws.length + mesh.primitives.length));
				triangles += mesh.triangles;
				if (triangles > MESH_MAX_TRIANGLES) throw overLimit('triangles', MESH_MAX_TRIANGLES, String(triangles));
				for (const primitive of mesh.primitives) draws.push({ primitive, matrix });
			}
			const list = children[at.i];
			for (let k = list.length - 1; k >= 0; k--) stack.push({ i: list[k], parent: matrix });
		}
		return { draws, triangles };
	}

	private mesh(index: number): Mesh {
		const raw = asArray(itemOf(this.meshes, index, 'mesh').primitives, 'primitives');
		if (raw.length > GLB_MAX_DRAWS) throw overLimit('draws', GLB_MAX_DRAWS, String(raw.length));
		const primitives = raw.map(p => this.primitive(p)).filter(p => p != null);
		return { primitives, triangles: primitives.reduce((sum, p) => sum + p.triangles, 0) };
	}
}

/** ヘッダーとまとまりを確かめて、JSON とバイナリに分ける */
function splitGlb(buffer: ArrayBuffer): { json: Json; bin: Uint8Array } {
	const view = new DataView(buffer);
	if (buffer.byteLength < 20 || view.getUint32(0, true) !== MAGIC) throw broken('not a GLB');
	if (view.getUint32(4, true) !== 2) throw new MeshFileError('unsupported', 'GLB version');
	const length = view.getUint32(8, true);
	if (length > buffer.byteLength || length < 20) throw broken('truncated');
	const jsonLength = view.getUint32(12, true);
	if (view.getUint32(16, true) !== CHUNK_JSON) throw broken('no JSON chunk');
	if (jsonLength > GLB_MAX_JSON_BYTES) throw overLimit('json', GLB_MAX_JSON_BYTES, String(jsonLength));
	if (20 + jsonLength > length) throw broken('JSON chunk is out of range');
	let json: unknown;
	try {
		json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
	} catch {
		throw broken('JSON');
	}
	let bin = new Uint8Array(0);
	const at = 20 + jsonLength;
	if (at + 8 <= length && view.getUint32(at + 4, true) === CHUNK_BIN) {
		const binLength = view.getUint32(at, true);
		if (at + 8 + binLength > length) throw broken('BIN chunk is out of range');
		bin = new Uint8Array(buffer, at + 8, binLength);
	}
	return { json: asObject(json, 'root'), bin };
}

export async function readGlb(buffer: ArrayBuffer, slicer: FileSlicer): Promise<MeshData> {
	const { json, bin } = splitGlb(buffer);
	if (slicer.due()) await slicer.pause();
	const doc = new GlbDocument(json, bin);
	const { draws, triangles } = doc.draws();
	if (slicer.due()) await slicer.pause();

	let done = 0;
	const walk = async (put: PutVertex) => {
		for (const { primitive, matrix: m } of draws) {
			const { position, indices, color, base, mode } = primitive;
			const vertex = (k: number) => {
				const i = indices == null ? k : indices.get(k, 0);
				if (i >= position.count) throw broken('index is out of range');
				const x = position.get(i, 0);
				const y = position.get(i, 1);
				const z = position.get(i, 2);
				const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
				const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
				const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
				// glTF は Y が上で前が +Z。Z を上にして、前を −Y（はじめの視点の側）に向ける
				if (color == null) {
					put(wx * M_TO_MM, -wz * M_TO_MM, wy * M_TO_MM, base[0], base[1], base[2]);
				} else {
					put(wx * M_TO_MM, -wz * M_TO_MM, wy * M_TO_MM, base[0] * color.get(i, 0), base[1] * color.get(i, 1), base[2] * color.get(i, 2));
				}
			};
			for (let t = 0; t < primitive.triangles; t++) {
				if (mode === 4) {
					vertex(t * 3);
					vertex(t * 3 + 1);
					vertex(t * 3 + 2);
				} else if (mode === 5) {
					// 帯は 1 つおきに向きが逆になる
					vertex(t);
					vertex(t + 1 + (t % 2));
					vertex(t + 2 - (t % 2));
				} else {
					vertex(t + 1);
					vertex(t + 2);
					vertex(0);
				}
				if (++done % MESH_TICK === 0 && slicer.due()) await slicer.pause(done / (2 * triangles));
			}
		}
	};
	return await buildMesh(triangles, doc.hasColor, doc.skipped, walk);
}
