/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の 3MF の読み取り（utility/threemf.ts）の試験（Mech-Misskey 2026.12.0-mech.9）

import { describe, expect, test } from 'vitest';
import { RELS, boxObject, boxVertices, BOX_TRIANGLES, corrupt, make3mf, makeZip, meshXml, modelXml, seeded } from './lib/mech-16-b6-make.js';
import { XmlReader, read3mf, readZipEntries, unpackEntry } from '@/utility/threemf.js';
import { is3mfFile } from '@/utility/preview-kind.js';
import { MeshFileError } from '@/utility/mesh-file.js';
import type { MeshData } from '@/utility/mesh-file.js';
import { FileSlicer, PreviewAbortError, PreviewTimeoutError } from '@/utility/preview-slicer.js';

const slicer = () => new FileSlicer({ yieldFn: () => Promise.resolve() });
const read = (buffer: ArrayBuffer) => read3mf(buffer, slicer());

async function reasonOf(buffer: ArrayBuffer): Promise<string> {
	try {
		await read(buffer);
		return 'ok';
	} catch (err) {
		if (!(err instanceof MeshFileError)) throw err;
		return err.limit ?? err.reason;
	}
}

const xmlReason = (resources: string, build: string, attributes?: string) => reasonOf(make3mf(modelXml(resources, build, attributes)));

function near(actual: number[], expected: number[], digits = 3) {
	expected.forEach((v, k) => expect(actual[k]).toBeCloseTo(v, digits));
}

/** 頂点を mm（外形の真ん中が原点）に戻す */
function vertices(m: MeshData): number[][] {
	const r = Math.hypot(...m.size) / 2;
	return Array.from({ length: m.triangles * 3 }, (_, i) => [0, 1, 2].map(k => m.positions[i * 3 + k] * r));
}

describe('is3mfFile', () => {
	test('種類と拡張子', () => {
		expect(is3mfFile({ type: 'model/3mf', name: 'x' })).toBe(true);
		expect(is3mfFile({ type: 'application/zip', name: 'A.3MF' })).toBe(true);
		expect(is3mfFile({ type: 'application/octet-stream', name: 'a.3mf' })).toBe(true);
		expect(is3mfFile({ type: 'application/zip', name: 'a.zip' })).toBe(false);
		expect(is3mfFile({ type: 'text/plain', name: 'a.3mf' })).toBe(false);
	});
});

describe('形', () => {
	test('10 × 20 × 30 mm の直方体', async () => {
		const m = await read(make3mf(modelXml(boxObject(1, 10, 20, 30), '<item objectid="1"/>')));
		expect(m.triangles).toBe(12);
		near(m.size, [10, 20, 30]);
		expect(m.colors).toBeNull();
		expect(m.skipped).toBe(false);
	});

	test('単位（仕様の 6 つ）を mm に直す。書いていなければ mm', async () => {
		const mm: Record<string, number> = { micron: 1e-3, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
		for (const [unit, k] of Object.entries(mm)) {
			near((await read(make3mf(modelXml(boxObject(1, 1, 2, 3), '<item objectid="1"/>', `unit="${unit}"`)))).size, [k, 2 * k, 3 * k], 6);
		}
		near((await read(make3mf(modelXml(boxObject(1, 1, 2, 3), '<item objectid="1"/>', '')))).size, [1, 2, 3], 6);
		expect(await xmlReason(boxObject(1, 1, 2, 3), '<item objectid="1"/>', 'unit="yard"')).toBe('broken');
	});

	test('入れ子の部品。行ベクトルに右から掛けるので、部品の変換が先で、配置の変換が後', async () => {
		// 1 辺 1 の立方体を、部品で X に 10 動かし、配置で Z まわりに 90° 回す（x' = −y、y' = x）
		const rot = '0 1 0 -1 0 0 0 0 1 0 0 0';
		const resources = `${boxObject(1, 1, 1, 1)}<object id="2"><components><component objectid="1"/><component objectid="1" transform="1 0 0 0 1 0 0 0 1 10 0 0"/></components></object>`;
		const m = await read(make3mf(modelXml(resources, `<item objectid="2" transform="${rot}"/>`)));
		expect(m.triangles).toBe(24);
		near(m.size, [1, 11, 1]);
		// 逆の順（回してから動かす）なら 11 × 1 × 1 になる
		const v = vertices(m);
		expect(Math.max(...v.map(p => p[1]))).toBeCloseTo(5.5, 3);
	});

	test('配置を 2 つ', async () => {
		const m = await read(make3mf(modelXml(boxObject(7, 2, 2, 2), '<item objectid="7"/><item objectid="7" transform="2 0 0 0 1 0 0 0 1 0 0 8"/>')));
		expect(m.triangles).toBe(24);
		near(m.size, [4, 2, 10]);
	});

	test('原点から遠い配置でも頂点が崩れない', async () => {
		const m = await read(make3mf(modelXml(boxObject(1, 0.1, 0.1, 0.1), '<item objectid="1" transform="1 0 0 0 1 0 0 0 1 1e8 1e8 1e8"/>')));
		near(m.size, [0.1, 0.1, 0.1], 5);
		expect(new Set(vertices(m).map(p => p[0].toFixed(3))).size).toBe(2);
	});

	test('接頭辞の付いたコアの要素を読み、ほかの名前空間の同じ名前は読まない', async () => {
		const ns = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
		const inner = boxObject(1, 1, 1, 1).replace(/<(\/?)(\w+)/g, '<$1c:$2');
		const xml = `<c:model unit="inch" xmlns:c="${ns}"><c:resources>${inner}</c:resources><c:build><c:item objectid="1"/></c:build></c:model>`;
		near((await read(make3mf(xml))).size, [25.4, 25.4, 25.4]);
		const mixed = boxObject(1, 1, 1, 1).replace('<vertices>', '<vertices><s:vertex x="99" y="99"/>');
		near((await read(make3mf(modelXml(mixed, '<item objectid="1"/>', 'xmlns:s="urn:slice"')))).size, [1, 1, 1]);
	});

	test('色の表があれば、描かないことを知らせる', async () => {
		const m = await read(make3mf(modelXml(`<basematerials id="5"><base name="red" displaycolor="#FF0000"/></basematerials>${boxObject(1, 1, 1, 1)}`, '<item objectid="1"/>')));
		expect(m.skipped).toBe(true);
	});

	test('本体の名前は .rels から読む。.rels が無ければ 3D/3dmodel.model', async () => {
		const xml = modelXml(boxObject(1, 1, 2, 3), '<item objectid="1"/>');
		const named = makeZip([{ name: '_rels/.rels', data: RELS.replace('/3D/3dmodel.model', '/3D/my%20part.model') }, { name: '3D/My Part.model', data: xml }, { name: '3D/3dmodel.model', data: 'x' }]);
		near((await read(named)).size, [1, 2, 3]);
		near((await read(makeZip([{ name: '3D/3dmodel.model', data: xml }]))).size, [1, 2, 3]);
		expect(await reasonOf(makeZip([{ name: 'a.txt', data: 'x' }]))).toBe('broken');
	});

	test('BOM の付いた UTF-16', async () => {
		const xml = modelXml(boxObject(1, 1, 2, 3), '<item objectid="1"/>');
		const units = new Uint16Array(xml.length + 1);
		units[0] = 0xfeff;
		for (let i = 0; i < xml.length; i++) units[i + 1] = xml.charCodeAt(i);
		near((await read(make3mf(new Uint8Array(units.buffer)))).size, [1, 2, 3]);
	});
});

describe('上限', () => {
	const doubling = (body: string, levels: number) => {
		// 物 1 が body、物 k は物 k−1 を 2 回呼ぶ
		let out = `<object id="1">${body}</object>`;
		for (let k = 2; k <= levels; k++) out += `<object id="${k}"><components><component objectid="${k - 1}"/><component objectid="${k - 1}"/></components></object>`;
		return out;
	};

	test('部品の倍々。配置の数は 2^段 − 1', async () => {
		const mesh = meshXml(boxVertices(1, 1, 1), BOX_TRIANGLES);
		// 13 段で 8,191、14 段で 16,383
		expect(await xmlReason(doubling(mesh, 13), '<item objectid="13"/>')).toBe('ok');
		expect(await xmlReason(doubling(mesh, 14), '<item objectid="14"/>')).toBe('placements');
	});

	test('中身が空の部品の倍々も、配置の数で止まる', async () => {
		expect(await xmlReason(doubling('', 14), '<item objectid="14"/>')).toBe('placements');
		expect(await xmlReason(doubling('<components></components>', 14), '<item objectid="14"/>')).toBe('placements');
		expect(await xmlReason(doubling('', 5), '<item objectid="5"/>')).toBe('empty');
	});

	test('部品の深さは 16 まで', async () => {
		const chain = (levels: number) => {
			let out = boxObject(1, 1, 1, 1);
			for (let k = 2; k <= levels; k++) out += `<object id="${k}"><components><component objectid="${k - 1}"/></components></object>`;
			return xmlReason(out, `<item objectid="${levels}"/>`);
		};
		expect(await chain(16)).toBe('ok');
		expect(await chain(17)).toBe('depth');
	});

	test('配置は 1 万まで、三角形は展開したあとで 70 万まで', async () => {
		const tri = `<object id="1">${meshXml([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 2]])}</object>`;
		expect(await xmlReason(tri, '<item objectid="1"/>'.repeat(10000))).toBe('ok');
		expect(await xmlReason(tri, '<item objectid="1"/>'.repeat(10001))).toBe('placements');
		const hundred = `<object id="1">${meshXml([[0, 0, 0], [1, 0, 0], [0, 1, 0]], Array.from({ length: 100 }, () => [0, 1, 2]))}</object>`;
		expect(await xmlReason(hundred, '<item objectid="1"/>'.repeat(7000))).toBe('ok');
		expect(await xmlReason(hundred, '<item objectid="1"/>'.repeat(7001))).toBe('triangles');
	});

	test('zip の項目は 1,000 まで', async () => {
		const xml = modelXml(boxObject(1, 1, 1, 1), '<item objectid="1"/>');
		const extra = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Metadata/${i}.txt`, data: '', stored: true }));
		expect(await reasonOf(make3mf(xml, {}, extra(997)))).toBe('ok');
		expect(await reasonOf(make3mf(xml, {}, extra(998)))).toBe('entries');
	});
});

describe('部品の参照', () => {
	test('後ろの物・自分・互いの参照（循環）・無い物', async () => {
		const comp = (id: number, ref: number) => `<object id="${id}"><components><component objectid="${ref}"/></components></object>`;
		expect(await xmlReason(comp(1, 2) + boxObject(2, 1, 1, 1), '<item objectid="1"/>')).toBe('broken');
		expect(await xmlReason(comp(1, 1), '<item objectid="1"/>')).toBe('broken');
		expect(await xmlReason(comp(1, 2) + comp(2, 1), '<item objectid="1"/>')).toBe('broken');
		expect(await xmlReason(boxObject(1, 1, 1, 1), '<item objectid="3"/>')).toBe('broken');
		expect(await xmlReason(boxObject(1, 1, 1, 1) + boxObject(1, 1, 1, 1), '<item objectid="1"/>')).toBe('broken');
	});

	test('部品が別のファイルにある 3MF は、分けて断る', async () => {
		const p = 'xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"';
		expect(await xmlReason('<object id="1"><components><component p:path="/3D/Objects/a.model" objectid="1"/></components></object>', '<item objectid="1"/>', p)).toBe('split');
		// 必須と書いてあっても、分けていなければ読める
		expect(await xmlReason(boxObject(1, 1, 1, 1), '<item objectid="1" p:UUID="x"/>', p)).toBe('ok');
		expect(await xmlReason(boxObject(1, 1, 1, 1), '<item objectid="1"/>', 'xmlns:b="http://schemas.microsoft.com/3dmanufacturing/beamlattice/2017/02" requiredextensions="b"')).toBe('unsupported');
	});

	test('範囲の外の頂点・数でない座標・大きすぎる座標', async () => {
		const mesh = (x: string, v3: string) => `<object id="1"><mesh><vertices><vertex x="${x}" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="${v3}"/></triangles></mesh></object>`;
		expect(await xmlReason(mesh('0', '2'), '<item objectid="1"/>')).toBe('ok');
		expect(await xmlReason(mesh('-1.5E+1', '2'), '<item objectid="1"/>')).toBe('ok');
		for (const v of ['3', '-1', '4294967296', '99999999999', '1.5', '']) expect(await xmlReason(mesh('0', v), '<item objectid="1"/>')).toBe('broken');
		for (const x of ['NaN', 'Infinity', '', '0x10', '1e999', '1,5', '&#x31;x']) expect(await xmlReason(mesh(x, '2'), '<item objectid="1"/>')).toBe('broken');
		expect(await xmlReason(mesh('1e20', '2'), '<item objectid="1"/>')).toBe('coord');
		expect(await xmlReason(mesh('0', '2'), '<item objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0"/>')).toBe('broken');
	});
});

describe('zip', () => {
	const xml = modelXml(boxObject(1, 1, 1, 1), '<item objectid="1"/>');

	test('圧縮なしと、注釈の付いた zip', async () => {
		expect(await reasonOf(make3mf(xml, { stored: true }))).toBe('ok');
		expect(await reasonOf(makeZip([{ name: '3D/3dmodel.model', data: xml }], 'コメント'))).toBe('ok');
	});

	test('暗号化・ZIP64・知らない圧縮・目次の無いファイル', async () => {
		expect(await reasonOf(make3mf(xml, { flags: 1 }))).toBe('encrypted');
		expect(await reasonOf(make3mf(xml, { size: 0xffffffff }))).toBe('unsupported');
		expect(await reasonOf(make3mf(xml, { method: 14 }))).toBe('unsupported');
		expect(await reasonOf(new TextEncoder().encode(xml).buffer)).toBe('broken');
		expect(await reasonOf(new ArrayBuffer(0))).toBe('broken');
		const good = make3mf(xml);
		expect(await reasonOf(good.slice(0, good.byteLength - 10))).toBe('broken');
		expect(await reasonOf(good.slice(30))).toBe('broken');
	});

	test('申告が 64 MB を超えれば、解く前に断る', async () => {
		expect(await reasonOf(make3mf(xml, { size: 64 * 1024 * 1024 }))).toBe('unpacked');
		// .rels と合わせて数える。小さい方の申告なら、解き始めて、足りないと分かる
		expect(await reasonOf(make3mf(xml, { size: 60 * 1024 * 1024 }))).toBe('broken');
	});

	test('約 1,000 倍に膨らむ zip で展開後の大きさを偽っても、申告を超えた所で止まる', async () => {
		// 0x20 を 200 MB。deflate で約 1,029 倍
		const bomb = new Uint8Array(200 * 1024 * 1024).fill(0x20);
		for (const size of [1000, 1024 * 1024, 60 * 1024 * 1024]) {
			const zip = make3mf(bomb, { size });
			expect(bomb.length / zip.byteLength).toBeGreaterThan(1000);
			const entry = readZipEntries(zip).get('3d/3dmodel.model')!;
			let out = 0;
			await expect(unpackEntry(entry, slicer(), (d) => { out += d.length; })).rejects.toMatchObject({ reason: 'broken' });
			// 外に出るのは、申告の大きさまで
			expect(out).toBeLessThanOrEqual(size);
			expect(await reasonOf(zip)).toBe('broken');
		}
	}, 30000);

	test('申告より短い・CRC が合わない', async () => {
		expect(await reasonOf(make3mf(xml, { size: xml.length + 1000 }))).toBe('broken');
		expect(await reasonOf(make3mf(xml, { crc: 1 }))).toBe('broken');
	});

	test('終わりの印の後ろに大きなごみがあっても、長く止まらない', async () => {
		const packed = new Uint8Array(readZipEntries(make3mf('short')).get('3d/3dmodel.model')!.data);
		const data = new Uint8Array(24 * 1024 * 1024).fill(0x55);
		data.set(packed);
		const t0 = performance.now();
		await expect(unpackEntry({ name: 'x', size: 1000, crc: 0, method: 8, data }, slicer(), () => {})).rejects.toMatchObject({ reason: 'broken' });
		expect(performance.now() - t0).toBeLessThan(2000);
	});
});

describe('XmlReader', () => {
	const run = (text: string, step = text.length) => {
		const log: string[] = [];
		const xml = new XmlReader({
			open: (name, attribute, keys) => log.push(`<${name}${keys.map(k => ` ${k}=${attribute(k)}`).join('')}`),
			close: name => log.push(`>${name}`),
		});
		for (let i = 0; i < text.length; i += step) xml.push(text.slice(i, i + step));
		xml.end();
		return log;
	};
	const sample = '<?xml version="1.0"?><!-- <a> --><r a="1 > 0" b=\'"x"\'>text<c d = "&amp;&#65;&#x42;&lt;"/><![CDATA[<z>]]><e></e >\n</r>\n';

	test('どこで切って渡しても同じ', () => {
		const whole = run(sample);
		expect(whole).toEqual(['<r a=1 > 0 b="x"', '<c d=&AB<', '>c', '<e', '>e', '>r']);
		for (let step = 1; step < 20; step++) expect(run(sample, step)).toEqual(whole);
	});

	test('DOCTYPE を断る（どこで切っても）', () => {
		const text = '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><r x="&b;"/>';
		for (const step of [1, 5, text.length]) expect(() => run(text, step)).toThrow(MeshFileError);
	});

	test('知らない実体参照・閉じ方の誤り・途中で切れた・長すぎるタグ', () => {
		for (const bad of ['<r a="&b;"/>', '<r a="a & b"/>', '<r a="&#0;"/>', '<r a="&#x110000;"/>', '<r><a></r></a>', '<r>', '<r', '</r>', '<r/><r/>', '', '<r a=1/>', '<r a/>', '<r <a/>', '< r/>', `<r a="${'x'.repeat(70000)}`, `${'<a>'.repeat(200)}`]) {
			expect(() => run(bad), bad.slice(0, 40)).toThrow(MeshFileError);
		}
	});

	test('3MF の本体の DOCTYPE も断る', async () => {
		expect(await reasonOf(make3mf(`<!DOCTYPE model [<!ENTITY x SYSTEM "https://example.com/x">]>${modelXml(boxObject(1, 1, 1, 1), '<item objectid="1"/>').replace(/^<\?.*\?>\n/, '')}`))).toBe('unsupported');
	});
});

describe('区切り', () => {
	test('時間の上限で止まる。途中で止められる。進み具合は増えていく', async () => {
		const tri = `<object id="1">${meshXml([[0, 0, 0], [1, 0, 0], [0, 1, 0]], Array.from({ length: 30000 }, () => [0, 1, 2]))}</object>`;
		const zip = make3mf(modelXml(tri, '<item objectid="1"/>'));
		let t = 0;
		await expect(read3mf(zip, new FileSlicer({ now: () => t += 20, timeLimitMs: 100, yieldFn: () => Promise.resolve() }))).rejects.toBeInstanceOf(PreviewTimeoutError);
		const ac = new AbortController();
		let n = 0;
		await expect(read3mf(zip, new FileSlicer({ now: () => t += 20, chunkMs: 1, timeLimitMs: 1e9, signal: ac.signal, yieldFn: async () => { if (++n === 3) ac.abort(); } }))).rejects.toBeInstanceOf(PreviewAbortError);
		const seen: number[] = [];
		await read3mf(zip, new FileSlicer({ now: () => t += 20, chunkMs: 1, timeLimitMs: 1e9, yieldFn: () => Promise.resolve(), onProgress: r => seen.push(r) }));
		expect(seen.length).toBeGreaterThan(5);
		expect(seen.every((r, i) => r <= 1 && (i === 0 || r >= seen[i - 1]))).toBe(true);
	});
});

test('乱れた入力。zip のバイトと、XML のバイトを変えたもの各 1,000 個', async () => {
	const xml = modelXml(`${boxObject(1, 1, 2, 3)}<object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0"/><component objectid="1"/></components></object>`, '<item objectid="2"/>');
	const random = seeded(3);
	const t0 = performance.now();
	const outer = new Set<string>();
	const zip = make3mf(xml);
	for (let i = 0; i < 1000; i++) outer.add(await reasonOf(corrupt(zip, random)));
	const inner = new Set<string>();
	const bytes = new TextEncoder().encode(xml).buffer as ArrayBuffer;
	for (let i = 0; i < 1000; i++) inner.add(await reasonOf(make3mf(new Uint8Array(corrupt(bytes, random)))));
	expect(performance.now() - t0).toBeLessThan(10000);
	for (const s of [outer, inner]) expect(s.has('ok') && s.has('broken')).toBe(true);
}, 20000);
