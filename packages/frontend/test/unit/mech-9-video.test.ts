/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した粒子法の動画の書き出し（mech.9）の試験。録画はブラウザでしか動かないので、WebM の長さの書き足しとコマの数だけ

import { describe, expect, test } from 'vitest';
import { VIDEO_FPS, VIDEO_MAX_SECONDS, fixWebmDuration, videoExtension, videoFrameCount } from '@/utility/sph-video.js';

/** EBML の要素（ID のバイト列・中身）。大きさは 1 バイトか、len を指定したバイト数 */
function el(id: number[], body: Uint8Array | number[], len = 1): number[] {
	const data = Array.from(body);
	const size: number[] = [];
	let v = data.length;
	for (let k = 0; k < len; k++) { size.unshift(v % 256); v = Math.floor(v / 256); }
	size[0] |= 0x80 >> (len - 1);
	return [...id, ...size, ...data];
}

const EBML = [0x1A, 0x45, 0xDF, 0xA3];
const SEGMENT = [0x18, 0x53, 0x80, 0x67];
const INFO = [0x15, 0x49, 0xA9, 0x66];
const TIMECODESCALE = [0x2A, 0xD7, 0xB1];
const DURATION = [0x44, 0x89];
const TRACKS = [0x16, 0x54, 0xAE, 0x6B];
const CLUSTER = [0x1F, 0x43, 0xB6, 0x75];
const SEEKHEAD = [0x11, 0x4D, 0x9B, 0x74];
const MUXER = [0x4D, 0x80];

const head = el(EBML, [0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6D]);
const scale = el(TIMECODESCALE, [0x0F, 0x42, 0x40]);
const info = el(INFO, [...scale, ...el(MUXER, [0x61, 0x62])]);
const tracks = el(TRACKS, [0xAE, 0x80]);
const cluster = el(CLUSTER, [0xE7, 0x81, 0x00]);

/** 中身を順にたどって [ID, 中身の始まり, 大きさ] を返す（1 段だけ） */
function walk(b: Uint8Array, from: number, to: number): [number, number, number][] {
	const out: [number, number, number][] = [];
	let at = from;
	while (at < to) {
		let idLen = 1;
		while ((b[at] & (0x80 >> (idLen - 1))) === 0) idLen++;
		let id = 0;
		for (let k = 0; k < idLen; k++) id = id * 256 + b[at + k];
		let sLen = 1;
		while ((b[at + idLen] & (0x80 >> (sLen - 1))) === 0) sLen++;
		let size = b[at + idLen] & (0xFF >> sLen);
		for (let k = 1; k < sLen; k++) size = size * 256 + b[at + idLen + k];
		const data = at + idLen + sLen;
		out.push([id, data, size]);
		at = data + size;
	}
	return out;
}

function durationOf(b: Uint8Array): number | null {
	const top = walk(b, 0, b.length);
	const seg = top[1];
	const inSeg = walk(b, seg[1], seg[1] + seg[2]);
	const inf = inSeg.find(e => e[0] === 0x1549A966)!;
	const d = walk(b, inf[1], inf[1] + inf[2]).find(e => e[0] === 0x4489);
	if (d == null) return null;
	return new DataView(b.buffer, b.byteOffset + d[1], d[2]).getFloat64(0);
}

describe('WebM の長さの書き足し', () => {
	test('大きさのわかる Segment: Duration を Info に足し、Info と Segment の大きさを直す', () => {
		const body = [...info, ...tracks, ...cluster];
		const src = new Uint8Array([...head, ...el(SEGMENT, body, 4)]);
		const out = fixWebmDuration(src, 5000)!;
		expect(out).not.toBeNull();
		expect(out.length).toBe(src.length + 11);
		expect(durationOf(out)).toBe(5000);
		// 1 段目の要素はちょうど終わりまで並ぶ
		const top = walk(out, 0, out.length);
		expect(top.length).toBe(2);
		expect(top[1][1] + top[1][2]).toBe(out.length);
		// Segment の中の Tracks と Cluster はそのまま
		const inSeg = walk(out, top[1][1], top[1][1] + top[1][2]).map(e => e[0]);
		expect(inSeg).toEqual([0x1549A966, 0x1654AE6B, 0x1F43B675]);
	});

	test('大きさ不明の Segment（MediaRecorder の出す形）', () => {
		const body = [...info, ...tracks, ...cluster];
		const src = new Uint8Array([...head, ...SEGMENT, 0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, ...body]);
		const out = fixWebmDuration(src, 1234.5)!;
		expect(out.length).toBe(src.length + 11);
		// Segment の大きさは不明のまま
		expect(Array.from(out.subarray(head.length + 4, head.length + 12))).toEqual([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);
		const top = walk(out, head.length + 12, out.length);
		expect(top.map(e => e[0])).toEqual([0x1549A966, 0x1654AE6B, 0x1F43B675]);
	});

	test('TimecodeScale に合わせ、もうある Duration は書き換える', () => {
		const withDur = el(INFO, [...el(TIMECODESCALE, [0x01]), ...el(DURATION, new Uint8Array(8))]);
		const src = new Uint8Array([...head, ...el(SEGMENT, [...withDur, ...cluster], 4)]);
		const out = fixWebmDuration(src, 2)!;
		expect(out.length).toBe(src.length);
		// スケール 1 ns なので 2 ms は 2e6
		expect(durationOf(out)).toBe(2e6);
	});

	test('想定と違う形は null（元のまま使う）', () => {
		expect(fixWebmDuration(new Uint8Array([...head, ...el(SEGMENT, [...el(SEEKHEAD, [0xEC, 0x80]), ...info], 4)]), 1000)).toBeNull();
		expect(fixWebmDuration(new Uint8Array([...head, ...el(SEGMENT, [...cluster, ...info], 4)]), 1000)).toBeNull();
		expect(fixWebmDuration(new Uint8Array([0x00, 0x01, 0x02]), 1000)).toBeNull();
		expect(fixWebmDuration(new Uint8Array([...head, ...el(SEGMENT, [...info], 4)]), 0)).toBeNull();
		expect(fixWebmDuration(new Uint8Array([...head, ...el(SEGMENT, [...info], 4)]), Number.NaN)).toBeNull();
		// 途中で切れた Info
		const cut = new Uint8Array([...head, ...el(SEGMENT, [...info], 4)]);
		expect(fixWebmDuration(cut.subarray(0, cut.length - 3), 1000)).toBeNull();
	});
});

describe('コマの数と拡張子', () => {
	test('20 秒を超えない', () => {
		expect(videoFrameCount(241)).toBeLessThanOrEqual(VIDEO_FPS * VIDEO_MAX_SECONDS);
		expect(videoFrameCount(2)).toBeGreaterThanOrEqual(2);
		expect(videoFrameCount(100_000)).toBeLessThanOrEqual(VIDEO_FPS * VIDEO_MAX_SECONDS);
	});

	test('拡張子', () => {
		expect(videoExtension('video/webm;codecs=vp9')).toBe('webm');
		expect(videoExtension('video/mp4')).toBe('mp4');
	});
});
