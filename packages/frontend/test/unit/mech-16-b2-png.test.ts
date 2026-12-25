/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { inflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { bitDepthFor, buildPalette, countColors, crc32, encodeIndexedPng, toIndexed } from '@/utility/png-palette.js';

/** 書き出しとは別に、PNG の仕様どおりに読む（フィルタなしのパレットの PNG だけ） */
function decode(bytes: Uint8Array): { width: number; height: number; depth: number; types: string[]; rgb: number[] } {
	expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
	const view = new DataView(bytes.buffer, bytes.byteOffset);
	const types: string[] = [];
	const chunks = new Map<string, Uint8Array>();
	for (let p = 8; p < bytes.length;) {
		const length = view.getUint32(p);
		const type = String.fromCharCode(...bytes.slice(p + 4, p + 8));
		types.push(type);
		chunks.set(type, bytes.slice(p + 8, p + 8 + length));
		p += 12 + length;
	}
	const ihdr = chunks.get('IHDR')!;
	const head = new DataView(ihdr.buffer, ihdr.byteOffset);
	const width = head.getUint32(0);
	const height = head.getUint32(4);
	const depth = ihdr[8];
	expect([...ihdr.slice(9)]).toEqual([3, 0, 0, 0]);
	const plte = chunks.get('PLTE')!;
	// zlib の見出しと Adler-32 も、ここで確かめられる
	const raw = inflateSync(chunks.get('IDAT')!);
	const stride = Math.ceil(width * depth / 8);
	expect(raw.length).toBe((stride + 1) * height);
	const rgb: number[] = [];
	for (let y = 0; y < height; y++) {
		expect(raw[y * (stride + 1)]).toBe(0);
		for (let x = 0; x < width; x++) {
			const byte = raw[y * (stride + 1) + 1 + Math.floor(x * depth / 8)];
			const i = (byte >> (8 - depth - (x * depth) % 8)) & ((1 << depth) - 1);
			rgb.push((plte[i * 3] << 16) | (plte[i * 3 + 1] << 8) | plte[i * 3 + 2]);
		}
	}
	return { width, height, depth, types, rgb };
}

function rgbaOf(colors: number[]): Uint8ClampedArray {
	const out = new Uint8ClampedArray(colors.length * 4);
	colors.forEach((c, i) => out.set([c >> 16, (c >> 8) & 255, c & 255, 255], i * 4));
	return out;
}

describe('256 色の PNG', () => {
	test('CRC-32 は、仕様の確かめの値と、空の IEND の値に合う', () => {
		// 「123456789」の CRC-32 は 0xCBF43926（ISO 3309 の確かめの値）、IEND は 0xAE426082
		expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
		expect(crc32(new TextEncoder().encode('IEND'))).toBe(0xae426082);
	});

	test('色の数で 1 画素のビット数が決まる', () => {
		expect([1, 2, 3, 4, 5, 16, 17, 256].map(bitDepthFor)).toEqual([1, 1, 2, 2, 4, 4, 8, 8]);
	});

	test.each([2, 4, 16, 17, 256])('%i 色の絵は、書いて読むと同じ（幅はバイトの境目に合わせない）', (n) => {
		const width = 37;
		const height = 11;
		const pixels = Array.from({ length: width * height }, (_, i) => (i % n) * 0x010305 & 0xffffff);
		const png = decode(encodeIndexedPng(toIndexed(rgbaOf(pixels), width, height)));
		expect([png.width, png.height]).toEqual([width, height]);
		expect(png.types).toEqual(['IHDR', 'PLTE', 'IDAT', 'IEND']);
		expect(png.rgb).toEqual(pixels);
	});

	test('大きさの合わない画素と、色が多すぎる表は書かない', () => {
		expect(() => encodeIndexedPng({ width: 2, height: 2, palette: [0], indices: new Uint8Array(3) })).toThrow();
		expect(() => encodeIndexedPng({ width: 1, height: 1, palette: Array.from({ length: 257 }, (_, i) => i), indices: new Uint8Array(1) })).toThrow();
		expect(() => encodeIndexedPng({ width: 1, height: 1, palette: [], indices: new Uint8Array(1) })).toThrow();
	});
});

describe('色の選び出し', () => {
	test('画素の数を、離れた所の同じ色も合わせて数える', () => {
		expect([...countColors(rgbaOf([1, 1, 2, 1, 3, 3]))]).toEqual([[1, 3], [2, 1], [3, 2]]);
	});

	test('256 色を超えたら 256 色までにし、残す色は 1 画素でもそのまま残る', () => {
		const pixels = Array.from({ length: 4000 }, (_, i) => 0x101010 + i * 37);
		pixels.push(0xffffff, 0x676767);
		const counts = countColors(rgbaOf(pixels));
		// 使われていない色（0x00ff00）は、表に入れない
		const palette = buildPalette(counts, [0xffffff, 0x676767, 0x00ff00]);
		expect(palette.length).toBeLessThanOrEqual(256);
		expect(palette).toContain(0xffffff);
		expect(palette).toContain(0x676767);
		expect(palette).not.toContain(0x00ff00);
		expect(new Set(palette).size).toBe(palette.length);
	});

	test('灰色の 256 段に色を足しても、まとめたあとのずれは小さい', () => {
		// 灰色 256 色と、赤 200 色。456 色を 256 色にするので、同じ軸の 2〜3 段をまとめる程度で済む
		const pixels = [...Array.from({ length: 256 }, (_, i) => i * 0x010101), ...Array.from({ length: 200 }, (_, i) => (i + 40) << 16)];
		const image = toIndexed(rgbaOf(pixels), pixels.length, 1);
		const worst = Math.max(...pixels.map((c, i) => {
			const d = image.palette[image.indices[i]];
			return Math.max(...[16, 8, 0].map(s => Math.abs(((c >> s) & 255) - ((d >> s) & 255))));
		}));
		expect(worst).toBeLessThanOrEqual(4);
	});

	test('1 画素ずつ別の色でも、すぐ終わる', () => {
		const n = 400 * 400;
		const pixels = Array.from({ length: n }, (_, i) => (i * 104729) & 0xffffff);
		const start = performance.now();
		const image = toIndexed(rgbaOf(pixels), 400, 400);
		expect(image.palette.length).toBeLessThanOrEqual(256);
		expect(performance.now() - start).toBeLessThan(3000);
	});
});
