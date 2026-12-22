/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の G コードの 3D 表示のうち、three.js を使わない部分（utility/gcode-file.ts）の試験（Mech-Misskey 2026.12.0-mech.7）

import { describe, expect, test } from 'vitest';
import {
	GCODE_FILE_MAX_BYTES,
	GCODE_FILE_MAX_SEGMENTS,
	GCODE_FILE_RAPID,
	GcodeBinaryError,
	checkGcodeText,
	decodeGcode,
	isGcodeFile,
	readGcodeChunked,
} from '@/utility/gcode-file.js';
import { GCODE_DEFAULT_RAPID, GcodeInterpreter, interpretGcode } from '@/utility/gcode.js';

const enc = (s: string) => new TextEncoder().encode(s);
const noYield = () => Promise.resolve();

/** 円弧と直線を混ぜた長めのプログラム（読み飛ばす命令も入れる） */
function program(loops: number): string {
	const out = ['%', 'O1000', '(sample)', 'G21 G90 G17 G54', 'T1 M6', 'S12000 M3', 'G0 X0 Y0 Z5', 'F600'];
	for (let i = 0; i < loops; i++) {
		const z = -(i % 5) * 0.2;
		out.push(`G1 Z${z.toFixed(1)}`);
		out.push('G1 X10 Y0');
		out.push('G2 X20 Y10 I0 J10');
		out.push('G3 X10 Y20 R10');
		out.push('G1 X0 Y20');
		out.push('Y10 ; モーダルの直線');
		out.push('X0 Y0');
		out.push('G0 Z5');
	}
	out.push('M5', 'M30', 'G0 X999');
	return out.join('\n');
}

function sameResult(a: ReturnType<typeof interpretGcode>, b: ReturnType<typeof interpretGcode>) {
	expect(a.lines).toBe(b.lines);
	expect(a.stoppedAt).toBe(b.stoppedAt);
	expect(a.truncated).toBe(b.truncated);
	expect(a.units).toBe(b.units);
	expect(a.cutLength).toBe(b.cutLength);
	expect(a.rapidLength).toBe(b.rapidLength);
	expect(a.timeMin).toBe(b.timeMin);
	expect(a.notices).toEqual(b.notices);
	expect(a.bounds).toEqual(b.bounds);
	expect(Array.from(a.cut)).toEqual(Array.from(b.cut));
	expect(Array.from(a.rapid)).toEqual(Array.from(b.rapid));
}

describe('isGcodeFile', () => {
	test('拡張子と種類の組', () => {
		for (const name of ['a.nc', 'b.gcode', 'c.ngc', 'd.tap', 'E.NC', 'part.GCode']) {
			for (const type of ['application/octet-stream', 'text/plain', 'text/x-gcode', '', 'text/plain; charset=utf-8', 'TEXT/PLAIN']) {
				expect(isGcodeFile({ name, type })).toBe(true);
			}
		}
	});
	test('ほかの種類は見ない', () => {
		for (const type of ['application/x-netcdf', 'application/json', 'image/png', 'model/stl', 'application/zip']) {
			expect(isGcodeFile({ name: 'a.nc', type })).toBe(false);
		}
	});
	test('ほかの拡張子は見ない', () => {
		for (const name of ['a.stl', 'a.txt', 'a.nc.txt', 'nc', 'a.gcode.bak', 'a.tape', 'a.ngcx']) {
			expect(isGcodeFile({ name, type: 'text/plain' })).toBe(false);
		}
	});
});

describe('checkGcodeText', () => {
	test('普通の G コードは通る（タブ・CRLF・改ページ・EOF の 0x1A も）', () => {
		expect(() => checkGcodeText(enc('%\r\nG0 X0\tY0\r\n\fM30\r\n\x1a'))).not.toThrow();
		expect(() => checkGcodeText(new Uint8Array(0))).not.toThrow();
	});
	test('Shift_JIS や UTF-8 の注釈は通る', () => {
		const sjis = new Uint8Array([0x28, 0x83, 0x65, 0x83, 0x58, 0x83, 0x67, 0x29, 0x0a, 0x47, 0x30, 0x20, 0x58, 0x31, 0x0a]);
		expect(() => checkGcodeText(sjis)).not.toThrow();
		expect(() => checkGcodeText(enc('(テスト) G0 X1\n'))).not.toThrow();
	});
	test('NUL があれば断る', () => {
		expect(() => checkGcodeText(enc('G0 X0\n\0G1 X1\n'))).toThrow(GcodeBinaryError);
		// UTF-16 の文字も NUL を含む
		const u16 = new Uint8Array([0xff, 0xfe, 0x47, 0x00, 0x30, 0x00]);
		expect(() => checkGcodeText(u16)).toThrow(GcodeBinaryError);
	});
	test('NetCDF と HDF5 の頭は断る', () => {
		for (const head of [[0x43, 0x44, 0x46, 0x01], [0x43, 0x44, 0x46, 0x02], [0x43, 0x44, 0x46, 0x05], [0x89, 0x48, 0x44, 0x46]]) {
			const buf = new Uint8Array(64).fill(0x41);
			buf.set(head, 0);
			try {
				checkGcodeText(buf.buffer);
				expect.unreachable();
			} catch (err) {
				expect(err).toBeInstanceOf(GcodeBinaryError);
				expect((err as GcodeBinaryError).reason).toBe('magic');
			}
		}
	});
	test('制御文字が多ければ断る・少しなら通す（紙テープの DC2・DC4）', () => {
		const few = enc(`\x12%\n${'G1 X1 Y1\n'.repeat(50)}%\x14\n`);
		expect(() => checkGcodeText(few)).not.toThrow();
		const many = new Uint8Array(200);
		for (let i = 0; i < many.length; i++) many[i] = i % 4 === 0 ? 0x03 : 0x47;
		expect(() => checkGcodeText(many)).toThrow(GcodeBinaryError);
	});
	test('見るのは先頭だけ（8 KB より後ろの NUL は見ない）', () => {
		const buf = new Uint8Array(20000).fill(0x0a);
		buf[15000] = 0;
		expect(() => checkGcodeText(buf)).not.toThrow();
		buf[100] = 0;
		expect(() => checkGcodeText(buf)).toThrow(GcodeBinaryError);
	});
});

describe('decodeGcode', () => {
	test('BOM を除き、読めないバイトがあっても語は読める', () => {
		const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...enc('G0 X1\n('), 0x83, 0x65, 0xff, ...enc(')G1 X2 F100\n')]);
		const text = decodeGcode(bytes);
		expect(text.startsWith('G0')).toBe(true);
		const r = interpretGcode(text, { rapid: 5000, maxSegments: 1000 });
		expect(r.stoppedAt).toBeNull();
		expect(r.cutLength).toBeCloseTo(1, 9);
	});
});

describe('readGcodeChunked', () => {
	test('上限の値', () => {
		expect(GCODE_FILE_MAX_BYTES).toBe(4 * 1024 * 1024);
		expect(GCODE_FILE_MAX_SEGMENTS).toBe(200000);
		expect(GCODE_FILE_RAPID).toBe(GCODE_DEFAULT_RAPID);
	});

	test('区切って読んでも、全体を一度に読むのと同じ結果', async () => {
		const src = program(300);
		const opts = { rapid: GCODE_FILE_RAPID, maxSegments: GCODE_FILE_MAX_SEGMENTS };
		const whole = interpretGcode(src, opts);
		expect(whole.stoppedAt).toBeNull();
		expect(whole.cut.length).toBeGreaterThan(0);
		expect(whole.notices.some(n => n.kind === 'skipped')).toBe(true);
		for (const chunkLines of [1, 7, 100, 2000]) {
			let yields = 0;
			const out = await readGcodeChunked(src, { chunkLines, yieldFn: () => { yields++; return Promise.resolve(); } });
			expect(out).not.toBeNull();
			sameResult(out!.result, whole);
			expect(out!.timedOut).toBe(false);
			if (chunkLines < 100) expect(yields).toBeGreaterThan(0);
		}
		// M30 で終わり、そのあとの行は読まない
		expect(whole.lines).toBeLessThan(src.split('\n').length);
	});

	test('止める命令・読めない行でも同じ所で止まる', async () => {
		for (const src of ['G0 X0\nG1 X5 F100\nG41 D1\nG1 X10', 'G0 X1\nG1 X2 F10\nG1 X#1\nG1 X3', 'G20\nG0 X1\nG1 Y1 F2\nG81 Z-1 R1']) {
			const whole = interpretGcode(src, { rapid: GCODE_FILE_RAPID, maxSegments: 1000 });
			const out = await readGcodeChunked(src, { chunkLines: 1, maxSegments: 1000, yieldFn: noYield });
			sameResult(out!.result, whole);
			expect(out!.result.stoppedAt).not.toBeNull();
		}
	});

	test('動きの一覧も interpreter と同じ', async () => {
		const src = program(20);
		const interp = new GcodeInterpreter({ rapid: GCODE_FILE_RAPID, maxSegments: GCODE_FILE_MAX_SEGMENTS });
		const lines = src.split('\n');
		for (let i = 0; i < lines.length; i++) {
			if (interp.line(lines[i], i + 1) !== 'ok' || interp.finished) break;
		}
		const out = await readGcodeChunked(src, { chunkLines: 13, yieldFn: noYield });
		expect(out!.moves).toEqual(interp.moves());
	});

	test('時間の上限で止まり、そこまでを返す', async () => {
		const src = program(500);
		// 時計を 1 回呼ぶごとに 1 ms 進める（1 区切りで少なくとも 2 回呼ぶ）
		let t = 0;
		const now = () => t++;
		const out = await readGcodeChunked(src, { chunkLines: 50, timeLimitMs: 20, now, yieldFn: noYield });
		expect(out).not.toBeNull();
		expect(out!.timedOut).toBe(true);
		expect(out!.lastLine).toBeLessThan(out!.totalLines);
		expect(out!.result.lines).toBe(out!.lastLine);
		// 途中まで読んだ結果は、同じ行までを一度に読んだものと同じ
		const head = src.split('\n').slice(0, out!.lastLine).join('\n');
		sameResult(out!.result, interpretGcode(head, { rapid: GCODE_FILE_RAPID, maxSegments: GCODE_FILE_MAX_SEGMENTS }));
	});

	test('時間で区切る（重い行が続いても画面に返す）', async () => {
		let t = 0;
		const now = () => (t += 5);
		let yields = 0;
		const out = await readGcodeChunked(program(100), { chunkLines: 100000, chunkMs: 10, timeLimitMs: 1e9, now, yieldFn: () => { yields++; return Promise.resolve(); } });
		expect(out!.timedOut).toBe(false);
		expect(yields).toBeGreaterThan(1);
	});

	test('時間は毎行の後に見る（重い行が数行続けば画面に返す）', async () => {
		// 1 行で 20 周（1,440 本）の円。時計は 1 回呼ぶごとに 1 ms 進め、区切りは 3 ms
		const src = ['G0 X10', 'F1000', ...Array.from({ length: 120 }, () => 'G2 I-10 P20')].join('\n');
		let t = 0;
		let yields = 0;
		const out = await readGcodeChunked(src, { chunkLines: 100000, chunkMs: 3, timeLimitMs: 1e9, now: () => t++, yieldFn: () => { yields++; return Promise.resolve(); } });
		expect(out!.timedOut).toBe(false);
		expect(out!.result.truncated).toBe(false);
		// 4 行ほどごとに返す（64 行ごとに見ていたときは 2 回だった）
		expect(yields).toBeGreaterThan(20);
	});

	test('keepMoves が false なら動きの一覧を作らない（結果は同じ）', async () => {
		const src = program(20);
		const a = await readGcodeChunked(src, { chunkLines: 13, yieldFn: noYield });
		const b = await readGcodeChunked(src, { chunkLines: 13, yieldFn: noYield, keepMoves: false });
		expect(a!.moves.length).toBeGreaterThan(0);
		expect(b!.moves).toEqual([]);
		sameResult(b!.result, a!.result);
	});

	test('改行の無いとても長い 1 行は、中を見ずに 1 行目で止める', async () => {
		const src = 'G1 X1 F100 '.repeat(400000);
		const out = await readGcodeChunked(src, { yieldFn: noYield });
		expect(out!.totalLines).toBe(1);
		expect(out!.result.stoppedAt).toBe(1);
		expect(out!.result.notices).toEqual([{ line: 1, code: 'range:line', kind: 'syntax' }]);
	});

	test('線分の上限で打ち切る', async () => {
		const src = program(200);
		const whole = interpretGcode(src, { rapid: GCODE_FILE_RAPID, maxSegments: 500 });
		const out = await readGcodeChunked(src, { maxSegments: 500, chunkLines: 31, yieldFn: noYield });
		expect(out!.result.truncated).toBe(true);
		expect(out!.result.cut.length / 6 + out!.result.rapid.length / 6).toBeLessThanOrEqual(500);
		sameResult(out!.result, whole);
		expect(out!.timedOut).toBe(false);
	});

	test('既定の上限 20 万本でも打ち切る', async () => {
		// 1 行で 360° の円を 100 回（1 回 360 本ほど）。600 行で 20 万本を超える
		const src = ['G0 X10 Y0', 'F1000', ...Array.from({ length: 600 }, () => 'G2 X10 Y0 I-10 J0 P100')].join('\n');
		const out = await readGcodeChunked(src, { yieldFn: noYield });
		expect(out!.result.truncated).toBe(true);
		expect(out!.result.cut.length / 6 + out!.result.rapid.length / 6).toBeLessThanOrEqual(GCODE_FILE_MAX_SEGMENTS);
	});

	test('進み具合は 0〜1 で増え、最後は 1', async () => {
		const ps: number[] = [];
		await readGcodeChunked(program(100), { chunkLines: 50, yieldFn: noYield, onProgress: p => ps.push(p) });
		expect(ps.length).toBeGreaterThan(2);
		expect(ps[ps.length - 1]).toBe(1);
		for (let i = 1; i < ps.length; i++) expect(ps[i]).toBeGreaterThanOrEqual(ps[i - 1]);
		expect(ps.every(p => p >= 0 && p <= 1)).toBe(true);
	});

	test('止めたら null', async () => {
		const ac = new AbortController();
		let n = 0;
		const out = await readGcodeChunked(program(300), {
			chunkLines: 10,
			signal: ac.signal,
			yieldFn: () => { if (++n === 3) ac.abort(); return Promise.resolve(); },
		});
		expect(out).toBeNull();
		const ac2 = new AbortController();
		ac2.abort();
		expect(await readGcodeChunked('G0 X1', { signal: ac2.signal, yieldFn: noYield })).toBeNull();
	});

	test('空・空白だけ・描くものが無い', async () => {
		for (const src of ['', '\n\n', '(only comment)\n%\n']) {
			const out = await readGcodeChunked(src, { yieldFn: noYield });
			expect(out!.result.cut.length).toBe(0);
			expect(out!.result.rapid.length).toBe(0);
			expect(out!.result.bounds).toBeNull();
		}
	});
});
