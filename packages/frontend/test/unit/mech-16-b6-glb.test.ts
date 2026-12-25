/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の GLB の読み取り（utility/glb.ts）の試験（Mech-Misskey 2026.12.0-mech.9）

import { describe, expect, test } from 'vitest';
import { BOX_TRIANGLES, GlbBuilder, boxVertices, corrupt, makeGlb, seeded } from './lib/mech-16-b6-make.js';
import type { GlbJson } from './lib/mech-16-b6-make.js';
import { readGlb } from '@/utility/glb.js';
import { isGlbFile } from '@/utility/preview-kind.js';
import { MeshFileError } from '@/utility/mesh-file.js';
import type { MeshData } from '@/utility/mesh-file.js';
import { FileSlicer, PreviewAbortError, PreviewTimeoutError } from '@/utility/preview-slicer.js';

const read = (buffer: ArrayBuffer) => readGlb(buffer, new FileSlicer({ yieldFn: () => Promise.resolve() }));

async function reasonOf(buffer: ArrayBuffer): Promise<string> {
	try {
		await read(buffer);
		return 'ok';
	} catch (err) {
		if (!(err instanceof MeshFileError)) throw err;
		return err.limit ?? err.reason;
	}
}

/** 頂点を mm（外形の真ん中が原点）に戻す */
function vertices(m: MeshData): number[][] {
	const r = Math.hypot(...m.size) / 2;
	return Array.from({ length: m.triangles * 3 }, (_, i) => [0, 1, 2].map(k => m.positions[i * 3 + k] * r));
}

/** 直方体 [m] を 1 つ持つ組み立て器。rest で足す・上書きする */
function box(a: number, b: number, c: number): { builder: GlbBuilder; position: number; indices: number } {
	const builder = new GlbBuilder();
	const position = builder.add(new Float32Array(boxVertices(a, b, c).flat()), 'VEC3');
	const indices = builder.add(new Uint16Array(BOX_TRIANGLES.flat()), 'SCALAR');
	return { builder, position, indices };
}

function boxGlb(node: GlbJson = {}, extra: GlbJson = {}): ArrayBuffer {
	const { builder, position, indices } = box(0.01, 0.02, 0.03);
	return builder.build({
		meshes: [{ primitives: [{ attributes: { POSITION: position }, indices }] }],
		nodes: [{ mesh: 0, ...node }], scenes: [{ nodes: [0] }], scene: 0, ...extra,
	});
}

function near(actual: number[], expected: number[], digits = 3) {
	expected.forEach((v, k) => expect(actual[k]).toBeCloseTo(v, digits));
}

describe('isGlbFile', () => {
	test('種類と拡張子', () => {
		expect(isGlbFile({ type: 'model/gltf-binary', name: 'x' })).toBe(true);
		expect(isGlbFile({ type: 'application/octet-stream', name: 'A.GLB' })).toBe(true);
		expect(isGlbFile({ type: '', name: 'a.glb' })).toBe(true);
		expect(isGlbFile({ type: 'text/plain', name: 'a.glb' })).toBe(false);
		expect(isGlbFile({ type: 'application/octet-stream', name: 'a.glb.zip' })).toBe(false);
		expect(isGlbFile({ type: 'model/stl', name: 'a.stl' })).toBe(false);
	});
});

describe('形', () => {
	test('10 × 20 × 30 mm の直方体。Y が上なので、寸法は X 10・Y 30・Z 20', async () => {
		const m = await read(boxGlb());
		expect(m.triangles).toBe(12);
		near(m.size, [10, 30, 20]);
		expect(m.colors).toBeNull();
		expect(m.skipped).toBe(false);
	});

	test('平行移動は寸法を変えず、拡大は倍になる', async () => {
		near((await read(boxGlb({ translation: [100, -50, 3] }))).size, [10, 30, 20]);
		near((await read(boxGlb({ scale: [2, 3, 0.5] }))).size, [20, 15, 60]);
	});

	test('Z まわりに 90° 回すと、X と上下が入れ替わる', async () => {
		// glTF の (x, y, z) → (−y, x, z)。寸法は 20 × 10 × 30、Z を上にして 20 × 30 × 10
		const s = Math.SQRT1_2;
		near((await read(boxGlb({ rotation: [0, 0, s, s] }))).size, [20, 30, 10]);
	});

	test('1 点の位置。拡大 → 回転 → 移動の順で、親は後に掛ける', async () => {
		const builder = new GlbBuilder();
		// 1 つ目の三角形は原点の近く、2 つ目は動かす側
		const p = builder.add(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 'VEC3');
		const s = Math.SQRT1_2;
		const m = await read(builder.build({
			meshes: [{ primitives: [{ attributes: { POSITION: p } }] }],
			nodes: [
				{ children: [1], translation: [0, 0, 10] },
				// (1,0,0) は 2 倍で (2,0,0)、Z まわり 90° で (0,2,0)、移動で (5,2,0)、親で (5,2,10)
				{ mesh: 0, scale: [2, 1, 1], rotation: [0, 0, s, s], translation: [5, 0, 0] },
			],
			scenes: [{ nodes: [0] }],
		}));
		// 3 点は (5,0,10)、(5,2,10)、(4,0,10) [m]。Z を上にすると (5,−10,0)、(5,−10,2)、(4,−10,0)
		near(m.size, [1000, 0, 2000]);
		const v = vertices(m);
		near(v[0], [500, 0, -1000], 1);
		near(v[1], [500, 0, 1000], 1);
		near(v[2], [-500, 0, -1000], 1);
	});

	test('matrix は列優先で、移動は 13〜15 番目', async () => {
		const { builder, position, indices } = box(1, 1, 1);
		const m = await read(builder.build({
			meshes: [{ primitives: [{ attributes: { POSITION: position }, indices }] }],
			nodes: [{ mesh: 0 }, { mesh: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 9, 0, 0, 1] }],
			scenes: [{ nodes: [0, 1] }],
		}));
		expect(m.triangles).toBe(24);
		near(m.size, [10000, 1000, 1000]);
	});

	test('原点から遠い形でも、寸法と頂点が崩れない', async () => {
		// 単精度では 1e6 m の近くの刻みは 0.0625 m。移動はノードにあるので倍精度で計算できる
		const m = await read(boxGlb({ translation: [1e6, 1e6, 1e6] }));
		near(m.size, [10, 30, 20], 2);
		const v = vertices(m);
		expect(new Set(v.map(p => p[0].toFixed(1))).size).toBe(2);
	});

	test('帯と扇', async () => {
		const builder = new GlbBuilder();
		const p = builder.add(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 2, 0]), 'VEC3');
		const strip = await read(builder.build({ meshes: [{ primitives: [{ attributes: { POSITION: p }, mode: 5 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] }));
		expect(strip.triangles).toBe(3);
		// 帯は、どの三角形も同じ側を向く（glTF の Z、直したあとは −Y）
		const v = vertices(strip);
		for (let t = 0; t < 3; t++) {
			const [a, b, c] = v.slice(t * 3, t * 3 + 3);
			const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
			expect(ny).toBeLessThan(0);
		}
		const fan = await read(builder.build({ meshes: [{ primitives: [{ attributes: { POSITION: p }, mode: 6 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] }));
		expect(fan.triangles).toBe(3);
		near(fan.size, [1000, 0, 2000]);
	});

	test('byteStride で間を空けた頂点', async () => {
		const data = new Float32Array([0, 0, 0, 99, 1, 0, 0, 99, 0, 1, 0, 99]);
		const bin = new Uint8Array(data.buffer);
		const json = (stride: number, length = 48) => ({
			asset: { version: '2.0' }, buffers: [{ byteLength: 48 }],
			bufferViews: [{ buffer: 0, byteLength: length, byteStride: stride }],
			accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
			meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
		});
		near((await read(makeGlb(json(16), bin))).size, [1000, 0, 1000]);
		// 最後の点の後ろの空きは無くてよい（44 バイト）が、1 バイトでも足りなければ断る
		near((await read(makeGlb(json(16, 44), bin))).size, [1000, 0, 1000]);
		expect(await reasonOf(makeGlb(json(16, 43), bin))).toBe('broken');
		expect(await reasonOf(makeGlb(json(8), bin))).toBe('broken');
	});

	test('整数の座標（KHR_mesh_quantization）は、使うと書いてあるときだけ', async () => {
		const builder = new GlbBuilder();
		const p = builder.add(new Int16Array([0, 0, 0, 32767, 0, 0, 0, -32767, 0]), 'VEC3', true);
		const rest = { meshes: [{ primitives: [{ attributes: { POSITION: p } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] };
		expect(await reasonOf(builder.build(rest))).toBe('broken');
		near((await read(builder.build({ ...rest, extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'] }))).size, [1000, 0, 1000]);
	});

	test('点と線は描かず、知らせる', async () => {
		const { builder, position, indices } = box(1, 1, 1);
		const m = await read(builder.build({
			meshes: [{ primitives: [{ attributes: { POSITION: position }, indices }, { attributes: { POSITION: position }, mode: 1 }] }],
			nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
		}));
		expect(m.triangles).toBe(12);
		expect(m.skipped).toBe(true);
	});
});

describe('色', () => {
	test('材料の色と頂点の色を掛ける', async () => {
		const builder = new GlbBuilder();
		const p = builder.add(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 'VEC3');
		const c = builder.add(new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 51, 51, 51, 255]), 'VEC4', true);
		const m = await read(builder.build({
			materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.5, 1, 0, 1] } }],
			meshes: [{ primitives: [{ attributes: { POSITION: p, COLOR_0: c }, material: 0 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
		}));
		// 51/255 = 0.2
		const got = Array.from(m.colors!).map(v => v / 65535);
		near(got, [0.5, 0, 0, 0, 1, 0, 0.1, 0.2, 0], 4);
	});

	test('正規化していない整数の色と、位置より短い色は断る', async () => {
		const builder = new GlbBuilder();
		const p = builder.add(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 'VEC3');
		const raw = builder.add(new Uint8Array(12), 'VEC4');
		const short = builder.add(new Uint8Array(8), 'VEC4', true);
		for (const c of [raw, short]) {
			expect(await reasonOf(builder.build({ meshes: [{ primitives: [{ attributes: { POSITION: p, COLOR_0: c } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] }))).toBe('broken');
		}
	});
});

describe('断る', () => {
	test('uri のあるファイル（buffer と画像。data: も）', async () => {
		const { builder, position, indices } = box(1, 1, 1);
		const rest = { meshes: [{ primitives: [{ attributes: { POSITION: position }, indices }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] };
		const json = builder.json(rest);
		for (const uri of ['https://example.com/a.bin', 'a.bin', 'data:application/octet-stream;base64,AAAA', '']) {
			expect(await reasonOf(makeGlb({ ...json, buffers: [{ byteLength: 10, uri }] }, builder.bin()))).toBe('external');
			expect(await reasonOf(makeGlb({ ...json, buffers: [...json.buffers as unknown[], { byteLength: 10, uri }] }, builder.bin()))).toBe('external');
			expect(await reasonOf(makeGlb({ ...json, images: [{ uri }] }, builder.bin()))).toBe('external');
		}
	});

	test('範囲の外の accessor と、大きすぎる count', async () => {
		const { builder, position, indices } = box(1, 1, 1);
		const rest = { meshes: [{ primitives: [{ attributes: { POSITION: position }, indices }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] };
		const change = (f: (j: { accessors: GlbJson[]; bufferViews: GlbJson[]; buffers: GlbJson[] }) => void) => {
			const j = structuredClone(builder.json(rest)) as never;
			f(j);
			return makeGlb(j, builder.bin());
		};
		expect(await reasonOf(change(j => { j.accessors[0].count = 9; }))).toBe('broken');
		expect(await reasonOf(change(j => { j.accessors[0].count = 4294967295; }))).toBe('broken');
		expect(await reasonOf(change(j => { j.accessors[1].count = 1e15; }))).toBe('broken');
		expect(await reasonOf(change(j => { j.accessors[1].count = 1e300; }))).toBe('broken');
		expect(await reasonOf(change(j => { j.accessors[1].count = -3; }))).toBe('broken');
		expect(await reasonOf(change(j => { j.accessors[0].byteOffset = 4; }))).toBe('broken');
		expect(await reasonOf(change(j => { j.bufferViews[0].byteOffset = 1000; }))).toBe('broken');
		// 申告だけ大きくしても、実際のデータの長さで見る
		expect(await reasonOf(change(j => { j.buffers[0].byteLength = 1e9; j.bufferViews[0].byteLength = 1e8; j.accessors[0].count = 1e6; }))).toBe('broken');
		// データの無い accessor（0 で埋めると、count だけで大きな配列になる）
		expect(await reasonOf(change(j => { delete j.accessors[0].bufferView; j.accessors[0].count = 1e8; }))).toBe('unsupported');
		expect(await reasonOf(change(j => { j.accessors[0].sparse = { count: 1 }; }))).toBe('unsupported');
	});

	test('範囲の外の頂点の番号', async () => {
		const builder = new GlbBuilder();
		const p = builder.add(new Float32Array(9), 'VEC3');
		const i = builder.add(new Uint8Array([0, 1, 3]), 'SCALAR');
		expect(await reasonOf(builder.build({ meshes: [{ primitives: [{ attributes: { POSITION: p }, indices: i }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] }))).toBe('broken');
	});

	test('ノードの循環・2 つの親・自分が子', async () => {
		const nodes = (n: unknown[], roots = [0]) => boxGlb({}, { nodes: n, scenes: [{ nodes: roots }] });
		expect(await reasonOf(nodes([{ mesh: 0 }, { children: [2] }, { children: [1] }]))).toBe('broken');
		expect(await reasonOf(nodes([{ mesh: 0 }, { children: [1] }]))).toBe('broken');
		expect(await reasonOf(nodes([{ children: [2] }, { children: [2] }, { mesh: 0 }], [0, 1]))).toBe('broken');
		expect(await reasonOf(nodes([{ children: [1, 1] }, { mesh: 0 }]))).toBe('broken');
		expect(await reasonOf(nodes([{ children: [1] }, { mesh: 0 }], [0, 1]))).toBe('broken');
		expect(await reasonOf(nodes([{ mesh: 0 }], [0, 0]))).toBe('broken');
		expect(await reasonOf(nodes([{ children: [7], mesh: 0 }]))).toBe('broken');
	});

	test('深さは 64 まで、ノードは 5,000 まで', async () => {
		const chain = (n: number) => boxGlb({}, { nodes: Array.from({ length: n }, (_, i) => i === n - 1 ? { mesh: 0 } : { children: [i + 1] }) });
		expect(await reasonOf(chain(64))).toBe('ok');
		expect(await reasonOf(chain(65))).toBe('depth');
		const many = (n: number) => boxGlb({}, { nodes: Array.from({ length: n }, (_, i) => i === 0 ? { mesh: 0 } : {}) });
		expect(await reasonOf(many(5000))).toBe('ok');
		expect(await reasonOf(many(5001))).toBe('nodes');
	});

	test('描くまとまりは、配置したあとで 5,000 まで', async () => {
		const { builder, position, indices } = box(1, 1, 1);
		const primitive = { attributes: { POSITION: position }, indices };
		const glb = (nodes: number, primitives: number) => builder.build({
			meshes: [{ primitives: Array.from({ length: primitives }, () => primitive) }],
			nodes: Array.from({ length: nodes }, () => ({ mesh: 0 })), scenes: [{ nodes: Array.from({ length: nodes }, (_, i) => i) }],
		});
		expect(await reasonOf(glb(50, 100))).toBe('ok');
		expect(await reasonOf(glb(51, 100))).toBe('draws');
	});

	test('三角形は、配置したあとで 70 万まで。1 つの大きな頂点の表をたくさんのまとまりが使っても膨らまない', async () => {
		const builder = new GlbBuilder();
		// 頂点 20 万個の表を、三角形 1 枚のまとまり 5,000 個が使う（全部を写すと 12 GB になる）
		const table = new Float32Array(600000).map((_, i) => i % 7);
		const p = builder.add(table, 'VEC3');
		const one = builder.add(new Uint32Array([0, 1, 5]), 'SCALAR');
		const m = await read(builder.build({
			meshes: [{ primitives: Array.from({ length: 5000 }, () => ({ attributes: { POSITION: p }, indices: one })) }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
		}));
		expect(m.triangles).toBe(5000);
		expect(m.positions.length).toBe(45000);
		// 10 万枚を 7 回・8 回置く
		const many = builder.add(new Uint32Array(300000), 'SCALAR');
		const placed = (n: number) => builder.build({
			meshes: [{ primitives: [{ attributes: { POSITION: p }, indices: many }, { attributes: { POSITION: p }, indices: one }] }],
			nodes: Array.from({ length: n }, () => ({ mesh: 0 })), scenes: [{ nodes: Array.from({ length: n }, (_, i) => i) }],
		});
		expect(await reasonOf(placed(6))).toBe('ok');
		expect(await reasonOf(placed(7))).toBe('triangles');
	});

	test('JSON は 4 MB まで', async () => {
		const big = (n: number) => boxGlb({}, { extras: 'x'.repeat(n) });
		expect(await reasonOf(big(4 * 1024 * 1024 - 2000))).toBe('ok');
		expect(await reasonOf(big(4 * 1024 * 1024))).toBe('json');
	});

	test('数でない座標と、大きすぎる座標', async () => {
		for (const bad of [Number.NaN, Infinity, 1e30]) {
			const builder = new GlbBuilder();
			const p = builder.add(new Float32Array([0, 0, 0, 1, 0, 0, 0, bad, 0]), 'VEC3');
			expect(await reasonOf(builder.build({ meshes: [{ primitives: [{ attributes: { POSITION: p } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] }))).toBe('coord');
		}
		expect(await reasonOf(boxGlb({ scale: [1e200, 1, 1] }))).toBe('coord');
	});

	test('圧縮したメッシュと、知らない必須の拡張', async () => {
		for (const name of ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'EXT_mesh_gpu_instancing', 'ACME_x']) {
			expect(await reasonOf(boxGlb({}, { extensionsRequired: [name], extensionsUsed: [name] }))).toBe('unsupported');
		}
		expect(await reasonOf(boxGlb({}, { extensionsRequired: ['KHR_materials_unlit'] }))).toBe('ok');
	});

	test('空・別の形式・途中で切れた・描くものが無い', async () => {
		expect(await reasonOf(new ArrayBuffer(0))).toBe('broken');
		expect(await reasonOf(new TextEncoder().encode('solid cube\nendsolid cube and more').buffer)).toBe('broken');
		const good = boxGlb();
		expect(await reasonOf(good.slice(0, good.byteLength - 4))).toBe('broken');
		expect(await reasonOf(makeGlb('{"asset":'))).toBe('broken');
		expect(await reasonOf(makeGlb('[]'))).toBe('broken');
		expect(await reasonOf(makeGlb({ asset: { version: '1.0' } }))).toBe('unsupported');
		expect(await reasonOf(makeGlb({ asset: { version: '2.0' } }))).toBe('empty');
		const old = new Uint8Array(good.slice(0));
		old[4] = 1;
		expect(await reasonOf(old.buffer)).toBe('unsupported');
	});
});

describe('区切り', () => {
	const large = () => {
		const builder = new GlbBuilder();
		const p = builder.add(new Float32Array(9 * 20000).map((_, i) => i % 11), 'VEC3');
		return builder.build({ meshes: [{ primitives: [{ attributes: { POSITION: p } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] });
	};

	test('時間の上限で止まる。途中で止められる。進み具合は増えていく', async () => {
		let t = 0;
		await expect(readGlb(large(), new FileSlicer({ now: () => t += 20, chunkMs: 30, timeLimitMs: 100, yieldFn: () => Promise.resolve() }))).rejects.toBeInstanceOf(PreviewTimeoutError);
		const ac = new AbortController();
		let n = 0;
		await expect(readGlb(large(), new FileSlicer({ now: () => t += 20, chunkMs: 1, timeLimitMs: 1e9, signal: ac.signal, yieldFn: async () => { if (++n === 3) ac.abort(); } }))).rejects.toBeInstanceOf(PreviewAbortError);
		const seen: number[] = [];
		await readGlb(large(), new FileSlicer({ now: () => t += 20, chunkMs: 1, timeLimitMs: 1e9, yieldFn: () => Promise.resolve(), onProgress: r => seen.push(r) }));
		expect(seen.length).toBeGreaterThan(10);
		expect(seen.every((r, i) => r <= 1 && (i === 0 || r >= seen[i - 1]))).toBe(true);
	});
});

test('乱れた入力 1,000 個で、決めた誤りのほかは出ない', async () => {
	const s = Math.SQRT1_2;
	const source = boxGlb({ rotation: [0, 0, s, s], scale: [1, 2, 1] }, { materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }] });
	const random = seeded(16);
	const seen = new Set<string>();
	const t0 = performance.now();
	for (let i = 0; i < 1000; i++) seen.add(await reasonOf(corrupt(source, random)));
	expect(performance.now() - t0).toBeLessThan(10000);
	expect(seen.has('ok') && seen.has('broken')).toBe(true);
});
