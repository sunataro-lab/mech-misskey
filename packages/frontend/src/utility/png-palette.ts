/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 256 色までの PNG（カラータイプ 3）の書き出しと、色の選び出し（Mech-Misskey で追加。mech.16）。
// 図は同じ色が広く続くので、たいてい見た目を変えずに小さくなる。ディザ（色を混ぜた点）は、にじんで見えて縮みも悪いので掛けない。
// 透明は扱わない（図は不透明な地の上に描く）

import { zlibSync } from 'three/addons/libs/fflate.module.js';

export const PNG_PALETTE_MAX = 256;
/** 数えて多い順に、そのまま残す色の数。地・字・線の芯の色は、ここに入る */
const KEEP_FREQUENT = 48;
/** 色がこれより多いとき（写真のような絵）は、近い色をまとめて数える（1 画素ずつ別の色でも、時間が膨らまないように） */
const MANY_COLORS = 8192;

/** 0xRRGGBB */
export type Rgb = number;

export type IndexedImage = {
	width: number;
	height: number;
	/** 色の表。256 個まで */
	palette: Rgb[];
	/** 画素ごとの、色の表の番号（左上から横に） */
	indices: Uint8Array;
};

/** 使われている色と、その画素の数 */
export function countColors(rgba: ArrayLike<number>): Map<Rgb, number> {
	const counts = new Map<Rgb, number>();
	let last = -1;
	let run = 0;
	// 同じ色が続くので、続いた分をまとめて足す
	for (let i = 0; i < rgba.length; i += 4) {
		const c = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
		if (c === last) {
			run++;
			continue;
		}
		if (run > 0) counts.set(last, (counts.get(last) ?? 0) + run);
		last = c;
		run = 1;
	}
	if (run > 0) counts.set(last, (counts.get(last) ?? 0) + run);
	return counts;
}

function channel(c: Rgb, k: number): number {
	return (c >> (16 - 8 * k)) & 255;
}

/** 各色の上の 5 ビットだけを見た番号 */
function coarse(c: Rgb): number {
	return ((c >> 9) & 0x7c00) | ((c >> 6) & 0x3e0) | ((c >> 3) & 0x1f);
}

type Box = { colors: [Rgb, number][]; axis: number; range: number; weight: number };

function boxOf(colors: [Rgb, number][]): Box {
	let axis = 0;
	let range = -1;
	for (let k = 0; k < 3; k++) {
		let min = 255;
		let max = 0;
		for (const [c] of colors) {
			const v = channel(c, k);
			if (v < min) min = v;
			if (v > max) max = v;
		}
		if (max - min > range) {
			range = max - min;
			axis = k;
		}
	}
	return { colors, axis, range, weight: colors.reduce((a, b) => a + b[1], 0) };
}

/** 中央値で箱を割っていく方法（median cut）で、n 色までにまとめる */
function medianCut(colors: [Rgb, number][], n: number): Rgb[] {
	if (n <= 0 || colors.length === 0) return [];
	const boxes = [boxOf(colors)];
	while (boxes.length < n) {
		// 広がりと画素の数の両方が大きい箱から割る（少ない画素の色も、離れていれば残る）
		let target = -1;
		let best = 0;
		for (let i = 0; i < boxes.length; i++) {
			const score = boxes[i].colors.length > 1 ? boxes[i].range * Math.sqrt(boxes[i].weight) : 0;
			if (score > best) {
				best = score;
				target = i;
			}
		}
		if (target < 0) break;
		const box = boxes[target];
		const sorted = [...box.colors].sort((a, b) => channel(a[0], box.axis) - channel(b[0], box.axis));
		let acc = 0;
		let cut = 1;
		for (let i = 0; i < sorted.length - 1; i++) {
			acc += sorted[i][1];
			cut = i + 1;
			if (acc >= box.weight / 2) break;
		}
		boxes.splice(target, 1, boxOf(sorted.slice(0, cut)), boxOf(sorted.slice(cut)));
	}
	return boxes.map((box) => {
		const mean = (k: number) => Math.round(box.colors.reduce((a, [c, w]) => a + channel(c, k) * w, 0) / box.weight);
		return (mean(0) << 16) | (mean(1) << 8) | mean(2);
	});
}

/**
 * 色の表を作る。256 色までならそのまま。超えるときは、keep の色（白・字・軸など。使われているものだけ）と、
 * 画素の多い色をそのまま残し、残りをまとめる
 */
export function buildPalette(counts: ReadonlyMap<Rgb, number>, keep: readonly Rgb[] = [], max = PNG_PALETTE_MAX): Rgb[] {
	const byCount = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
	if (byCount.length <= max) return byCount.map(([c]) => c);
	const fixed = new Set<Rgb>();
	for (const c of keep) if (counts.has(c) && fixed.size < max) fixed.add(c);
	for (const [c] of byCount.slice(0, KEEP_FREQUENT)) if (fixed.size < max) fixed.add(c);
	let rest = byCount.filter(([c]) => !fixed.has(c));
	if (rest.length > MANY_COLORS) {
		const bins = new Map<number, [Rgb, number]>();
		for (const [c, n] of rest) {
			const bin = bins.get(coarse(c));
			// 多い順に並んでいるので、箱の色はその中でいちばん多い色になる
			if (bin == null) bins.set(coarse(c), [c, n]);
			else bin[1] += n;
		}
		rest = [...bins.values()];
	}
	return [...new Set([...fixed, ...medianCut(rest, max - fixed.size)])];
}

/** いちばん近い色の番号（緑に敏感な目に合わせて重みを付けた距離） */
function nearest(palette: readonly Rgb[], c: Rgb): number {
	let best = 0;
	let bestD = Infinity;
	for (let i = 0; i < palette.length; i++) {
		const dr = channel(palette[i], 0) - channel(c, 0);
		const dg = channel(palette[i], 1) - channel(c, 1);
		const db = channel(palette[i], 2) - channel(c, 2);
		const d = 3 * dr * dr + 6 * dg * dg + db * db;
		if (d < bestD) {
			bestD = d;
			best = i;
		}
	}
	return best;
}

/** RGBA の画素を、256 色までの絵にする（透明度は見ない） */
export function toIndexed(rgba: ArrayLike<number>, width: number, height: number, keep: readonly Rgb[] = []): IndexedImage {
	const counts = countColors(rgba);
	const palette = buildPalette(counts, keep);
	const cache = new Map<Rgb, number>(palette.map((c, i) => [c, i]));
	const bins = counts.size > MANY_COLORS ? new Map<number, number>() : null;
	const indices = new Uint8Array(width * height);
	let last = -1;
	let lastIndex = 0;
	for (let i = 0, p = 0; i < indices.length; i++, p += 4) {
		const c = (rgba[p] << 16) | (rgba[p + 1] << 8) | rgba[p + 2];
		if (c !== last) {
			last = c;
			let index = cache.get(c);
			if (index == null) {
				index = bins?.get(coarse(c)) ?? nearest(palette, c);
				if (bins != null) bins.set(coarse(c), index);
				else cache.set(c, index);
			}
			lastIndex = index;
		}
		indices[i] = lastIndex;
	}
	return { width, height, palette, indices };
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

export function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** 長さ・種類・中身・CRC の 1 まとまり */
function chunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}

/** 色の数で決まる、1 画素のビット数 */
export function bitDepthFor(colors: number): 1 | 2 | 4 | 8 {
	return colors <= 2 ? 1 : colors <= 4 ? 2 : colors <= 16 ? 4 : 8;
}

/** 256 色までの絵を PNG のバイトにする（フィルタなし。同じ色が続く図では、これがいちばん縮む） */
export function encodeIndexedPng(image: IndexedImage): Uint8Array<ArrayBuffer> {
	const { width, height, palette, indices } = image;
	if (palette.length === 0 || palette.length > PNG_PALETTE_MAX) throw new Error('palette size');
	if (indices.length !== width * height) throw new Error('pixel count');
	const depth = bitDepthFor(palette.length);
	const stride = Math.ceil(width * depth / 8);
	const raw = new Uint8Array((stride + 1) * height);
	for (let y = 0; y < height; y++) {
		const row = y * (stride + 1) + 1;
		for (let x = 0; x < width; x++) {
			const bit = x * depth;
			raw[row + (bit >> 3)] |= indices[y * width + x] << (8 - depth - (bit & 7));
		}
	}

	const ihdr = new Uint8Array(13);
	const view = new DataView(ihdr.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	ihdr.set([depth, 3, 0, 0, 0], 8);
	const plte = new Uint8Array(palette.length * 3);
	palette.forEach((c, i) => plte.set([channel(c, 0), channel(c, 1), channel(c, 2)], i * 3));

	const parts = [
		new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('PLTE', plte),
		chunk('IDAT', zlibSync(raw, { level: 9 })),
		chunk('IEND', new Uint8Array(0)),
	];
	const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
	let offset = 0;
	for (const p of parts) {
		out.set(p, offset);
		offset += p.length;
	}
	return out;
}
