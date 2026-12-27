/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の CSV の読み取り（utility/csv-file.ts）の試験（Mech-Misskey 2026.12.0-mech.9）

import { describe, expect, test } from 'vitest';
import { corrupt, seeded } from './lib/mech-16-b6-make.js';
import {
	CSV_FILE_MAX_CELL,
	CSV_FILE_MAX_COLUMNS,
	CSV_FILE_MAX_POINTS,
	CSV_FILE_MAX_ROWS,
	CSV_FILE_SHOWN_CELL,
	CSV_FILE_TABLE_ROWS,
	CsvBinaryError,
	CsvReader,
	csvAxis,
	csvNumber,
	csvPlot,
	decimate,
	decodeCsv,
	numericColumns,
	readCsv,
	shownCell,
	sniffDelimiter,
} from '@/utility/csv-file.js';
import type { CsvDelimiter } from '@/utility/csv-file.js';
import { isCsvFile } from '@/utility/preview-kind.js';
import { FileSlicer, PreviewAbortError } from '@/utility/preview-slicer.js';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const slicer = () => new FileSlicer({ yieldFn: () => Promise.resolve() });
const read = (text: string) => readCsv(text, slicer());

function all(text: string, delimiter: CsvDelimiter = ','): string[][] {
	const reader = new CsvReader(text, delimiter);
	const out: string[][] = [];
	for (let row = reader.next(); row != null; row = reader.next()) out.push(row);
	return out;
}

describe('isCsvFile', () => {
	test('種類と拡張子', () => {
		expect(isCsvFile({ type: 'text/csv', name: 'x' })).toBe(true);
		expect(isCsvFile({ type: 'application/octet-stream', name: 'A.CSV' })).toBe(true);
		expect(isCsvFile({ type: 'text/plain; charset=utf-8', name: 'a.csv' })).toBe(true);
		expect(isCsvFile({ type: 'text/plain', name: 'a.txt' })).toBe(false);
		expect(isCsvFile({ type: 'application/json', name: 'a.csv' })).toBe(false);
	});
});

describe('RFC 4180', () => {
	test('文書の 2 章の例', () => {
		const rows = [['aaa', 'bbb', 'ccc'], ['zzz', 'yyy', 'xxx']];
		expect(all('aaa,bbb,ccc\r\nzzz,yyy,xxx\r\n')).toEqual(rows);
		expect(all('aaa,bbb,ccc\r\nzzz,yyy,xxx')).toEqual(rows);
		expect(all('"aaa","bbb","ccc"\r\nzzz,yyy,xxx')).toEqual(rows);
		expect(all('"aaa","b\r\nbb","ccc"\r\nzzz,yyy,xxx')).toEqual([['aaa', 'b\r\nbb', 'ccc'], rows[1]]);
		expect(all('"aaa","b""bb","ccc"')).toEqual([['aaa', 'b"bb', 'ccc']]);
	});
	test('空のセル・空の行・行末・LF だけと CR だけ', () => {
		expect(all(',\na,\n,b')).toEqual([['', ''], ['a', ''], ['', 'b']]);
		expect(all('a,b\n\n\r\nc,d\n')).toEqual([['a', 'b'], ['c', 'd']]);
		expect(all('a\rb\r')).toEqual([['a'], ['b']]);
		expect(all('""\n"",""')).toEqual([[''], ['', '']]);
		expect(all('')).toEqual([]);
	});
	test('仕様に無い書き方は、断らずに文字として残す', () => {
		expect(all('5" pipe,2')).toEqual([['5" pipe', '2']]);
		expect(all('"a"b,c')).toEqual([['ab', 'c']]);
		const reader = new CsvReader('a,"b\nc,d\n', ',');
		expect(reader.next()).toEqual(['a', 'b\nc,d\n']);
		expect(reader.next()).toBeNull();
		expect(reader.unclosed).toBe(true);
	});
	test('セルは 1,000 字で切る。サロゲートの組の間では切らない', () => {
		for (const quote of ['', '"']) {
			const reader = new CsvReader(`${quote}${'x'.repeat(1000)}${quote},${quote}${'y'.repeat(1001)}${quote},${quote}${'z'.repeat(999)}😀${quote},end`, ',');
			const row = reader.next()!;
			expect(row.map(c => c.length)).toEqual([1000, CSV_FILE_MAX_CELL, 999, 3]);
			expect(reader.cellsCut).toBe(true);
		}
	});
	test('"" が続く長いセルでも遅くならない', () => {
		const t0 = performance.now();
		expect(all(`"${'""'.repeat(2_000_000)}"`)[0][0]).toBe('"'.repeat(1000));
		expect(performance.now() - t0).toBeLessThan(2000);
	});
});

describe('文字コード', () => {
	test('UTF-8、BOM、Shift_JIS、NUL', () => {
		expect(decodeCsv(enc('時刻,温度'))).toEqual({ text: '時刻,温度', encoding: 'utf-8' });
		expect(decodeCsv(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]).buffer).text).toBe('a');
		// 「温度」は Shift_JIS で 89 B7 93 78、「表」は 95 5C（2 バイト目が \）
		expect(decodeCsv(new Uint8Array([0x89, 0xb7, 0x93, 0x78, 0x2c, 0x95, 0x5c]).buffer)).toEqual({ text: '温度,表', encoding: 'shift_jis' });
		expect(() => decodeCsv(new Uint8Array([0x50, 0x4b, 3, 4, 0]).buffer)).toThrow(CsvBinaryError);
		// どちらでも読めないバイトがあっても、開ける
		expect(decodeCsv(new Uint8Array([0x61, 0xff, 0x2c, 0x62]).buffer).text).toContain(',b');
	});
});

describe('区切りと数', () => {
	test('区切りを見分ける', () => {
		expect(sniffDelimiter('a,b\n1,2\n')).toBe(',');
		expect(sniffDelimiter('a\tb\n1,5\t2,5\n')).toBe('\t');
		expect(sniffDelimiter('a;b\n1,5;2,5\n3,5;4,5')).toBe(';');
		expect(sniffDelimiter('"x;y;z",b\n"p;q;r",2')).toBe(',');
		expect(sniffDelimiter('one\ntwo\n')).toBe(',');
		expect(sniffDelimiter('')).toBe(',');
	});
	test('列の数が同じなら、数として読める方を選ぶ', () => {
		// , で切っても 3 列でそろう（0 | 5;1 | 5）
		expect(sniffDelimiter('0,5;1,5\n1,0;2,5\n')).toBe(';');
		expect(sniffDelimiter('0,5\t1,5\n1,0\t2,5\n')).toBe('\t');
		expect(sniffDelimiter('Zeit, s;Kraft, N\n0,5;1,5\n1,0;2,5\n')).toBe(';');
		expect(sniffDelimiter('1,234;5,678\n2,345;6,789\n')).toBe(';');
		expect(sniffDelimiter('1,foo,a;b\n2,bar,c;d\n')).toBe(',');
	});
	test('数の読み方', () => {
		expect(csvNumber(' -1.5e3 ', 'group')).toBe(-1500);
		expect(csvNumber('+.5', 'group')).toBe(0.5);
		expect(csvNumber('1,234,567.8', 'group')).toBe(1234567.8);
		expect(csvNumber('1,5', 'decimal')).toBe(1.5);
		expect(csvNumber('1.234.567,8', 'decimal')).toBe(1234567.8);
		expect(csvNumber('1,5e-3', 'decimal')).toBe(0.0015);
		expect(csvNumber('0,125', 'decimal')).toBe(0.125);
		// 0 で始まる 3 桁の区切りは無い
		expect(csvNumber('0,125', 'group')).toBeNaN();
		expect(csvNumber('1,234.5', 'decimal')).toBeNaN();
		for (const s of ['', ' ', '1,5', '12,34', '0x10', 'NaN', 'Infinity', '1e999', '1 2', '--1', '2026-12-25', '10%']) expect(csvNumber(s, 'group'), s).toBeNaN();
	});
	test('全角の数字と、マイナスの記号', () => {
		expect(csvNumber('１２．５', 'group')).toBe(12.5);
		expect(csvNumber('−３', 'group')).toBe(-3);
		expect(csvNumber('－1.5Ｅ＋2', 'group')).toBe(-150);
		expect(csvNumber('1，234', 'group')).toBe(1234);
		expect(csvNumber('一二', 'group')).toBeNaN();
	});
});

describe('小数点のコンマ', () => {
	const column = async (text: string, j: number) => {
		const t = await read(text);
		return { delimiter: t.delimiter, comma: t.commas[j], values: Array.from(t.values[j]).slice(t.header ? 1 : 0) };
	};
	test('3 桁の小数を 1000 倍に読まない', async () => {
		expect(await column('時間\t荷重\n0,000\t0,125\n0,100\t0,250\n', 1)).toEqual({ delimiter: '\t', comma: 'decimal', values: [0.125, 0.25] });
		// 荷重の列だけでは決まらないので、時間の列の 0,5 に合わせる
		expect(await column('時間\t荷重\n0,5\t1,234\n1,0\t2,345\n', 1)).toEqual({ delimiter: '\t', comma: 'decimal', values: [1.234, 2.345] });
		// ; の表では、決め手が無ければ小数点とみる
		expect(await column('t;P\n0;1,234\n1;12,345\n', 1)).toEqual({ delimiter: ';', comma: 'decimal', values: [1.234, 12.345] });
		expect(await column('x,y\n1,"1,5"\n2,"2,5"\n', 1)).toEqual({ delimiter: ',', comma: 'decimal', values: [1.5, 2.5] });
	});
	test('桁の区切りの表は、今までどおり', async () => {
		expect(await column('t,P\n0,"1,234"\n1,"12,345"\n', 1)).toEqual({ delimiter: ',', comma: 'group', values: [1234, 12345] });
		// 1 つの列に 1,234.5 と 1,234 が混じる
		expect(await column('t;P\n0;1,234.5\n1;1,234\n', 1)).toEqual({ delimiter: ';', comma: 'group', values: [1234.5, 1234] });
		expect(await column('t;P\n0;1.234,5\n1;1.234\n', 1)).toEqual({ delimiter: ';', comma: 'decimal', values: [1234.5, 1234] });
	});
	test('列ごとに決める。コンマの無い表は印も付けない', async () => {
		const t = await read('a;b;c\n1,5;1,234.5;7\n2,5;1,234;8\n');
		expect(t.commas).toEqual(['decimal', 'group', null]);
		expect(Array.from(t.values[1]).slice(1)).toEqual([1234.5, 1234]);
		const plain = await read('a,b\n1.234,0.5\n2.345,0.6\n');
		expect(plain.commas).toEqual([null, null]);
		expect(Array.from(plain.values[0]).slice(1)).toEqual([1.234, 2.345]);
	});
	test('行が多くても、広げる前と後の値がそろう', async () => {
		// 300 行目まで整数だけで、そのあとに小数点のコンマが出てくる（はじめの場所は 256 行分）
		const lines = Array.from({ length: 2000 }, (_, i) => i < 300 ? `${i}\t1` : `${i}\t${i % 10},${100 + i % 900}`);
		const t = await read(lines.join('\n'));
		expect(t.values[1].length).toBe(2000);
		expect([0, 299, 300, 511, 512, 1999].map(i => t.values[1][i])).toEqual([1, 1, 0.4, 1.611, 2.612, 9.299]);
	});
});

test('表に出す字は、長ければ切る', () => {
	expect(shownCell('x'.repeat(CSV_FILE_SHOWN_CELL))).toBe('x'.repeat(200));
	expect(shownCell('x'.repeat(201))).toBe(`${'x'.repeat(200)}…`);
	expect(shownCell(`${'x'.repeat(199)}😀y`)).toBe(`${'x'.repeat(199)}…`);
});

describe('readCsv', () => {
	test('見出しと列', async () => {
		const t = await read('time,temp,note\n0,20.5,start\n1,21,\n2,,end\n');
		expect(t).toMatchObject({ delimiter: ',', rows: 4, columns: 3, header: true, rowsCut: false, columnsCut: false, cellsCut: false, unclosed: false, timedOut: false });
		expect(numericColumns(t, true)).toEqual([0, 1]);
		expect(Array.from(t.values[1])).toEqual([Number.NaN, 20.5, 21, Number.NaN]);
	});
	test('見出しの見分け', async () => {
		expect((await read('0,1\n2,3')).header).toBe(false);
		expect((await read('名前,場所\n甲,東京\n乙,大阪')).header).toBe(true);
		expect((await read('甲,1\n乙,2')).header).toBe(false);
		expect((await read('a,b')).header).toBe(false);
		// 計測器が付ける前置きの行があっても読める
		expect((await read('Model,X-1\nt,v\n0,1\n1,2')).rows).toBe(4);
	});
	test('列の数がそろわない行', async () => {
		const t = await read('a,b\n1\n1,2,3\n4,5');
		expect(t.columns).toBe(3);
		expect(t.head).toEqual([['a', 'b'], ['1'], ['1', '2', '3'], ['4', '5']]);
		expect(Array.from(t.values[2])).toEqual([Number.NaN, Number.NaN, 3, Number.NaN]);
	});
	test('行と列は上限まで読んで知らせる', async () => {
		const at = await read('1\n'.repeat(CSV_FILE_MAX_ROWS));
		expect([at.rows, at.rowsCut]).toEqual([CSV_FILE_MAX_ROWS, false]);
		const over = await read('1\n'.repeat(CSV_FILE_MAX_ROWS + 1));
		expect([over.rows, over.rowsCut, over.head.length]).toEqual([CSV_FILE_MAX_ROWS, true, CSV_FILE_TABLE_ROWS + 1]);
		const wide = await read(Array.from({ length: 65 }, (_, i) => i).join(','));
		expect([wide.columns, wide.columnsCut]).toEqual([CSV_FILE_MAX_COLUMNS, true]);
		expect((await read(Array.from({ length: 64 }, (_, i) => i).join(','))).columnsCut).toBe(false);
	});
	test('時間の上限で、そこまでを返す。止めたら PreviewAbortError', async () => {
		const text = '1,2\n'.repeat(40000);
		let t = 0;
		const out = await readCsv(text, new FileSlicer({ now: () => t += 20, timeLimitMs: 200, yieldFn: () => Promise.resolve() }));
		expect(out.timedOut).toBe(true);
		expect(out.rows).toBeGreaterThan(0);
		expect(out.rows).toBeLessThan(40000);
		expect(out.values[0].length).toBe(out.rows);
		const ac = new AbortController();
		await expect(readCsv(text, new FileSlicer({ now: () => t += 20, timeLimitMs: 1e9, signal: ac.signal, yieldFn: async () => { ac.abort(); } }))).rejects.toBeInstanceOf(PreviewAbortError);
	});
});

describe('グラフ', () => {
	test('間引いても、1 点だけの山と谷が残る', () => {
		const points = Array.from({ length: 50000 }, (_, i) => [i, Math.sin(i / 500)] as [number, number]);
		points[12345][1] = 100;
		points[31111][1] = -100;
		const out = decimate(points);
		expect(out.length).toBeLessThanOrEqual(CSV_FILE_MAX_POINTS);
		expect(out).toContain(points[12345]);
		expect(out).toContain(points[31111]);
		expect(out[0]).toBe(points[0]);
		expect(out.at(-1)).toBe(points[49999]);
		expect(out.every((p, i) => i === 0 || p[0] > out[i - 1][0])).toBe(true);
		expect(decimate(points.slice(0, 1000))).toHaveLength(1000);
		expect(decimate(points.slice(0, 1001)).length).toBeLessThanOrEqual(1000);
	});
	test('列を選ぶ。数でないセルはとばす', async () => {
		const t = await read('t,a,b\n0,1,5\n2,x,6\n4,3,7\n');
		const v = csvPlot(t, true, 0, [1, 2])!;
		expect(v.series).toEqual([[[0, 1], [4, 3]], [[0, 5], [2, 6], [4, 7]]]);
		expect(v.missing).toBe(1);
		expect(v.decimated).toBe(false);
		expect(csvPlot(t, true, null, [2])!.series).toEqual([[[1, 5], [2, 6], [3, 7]]]);
		expect(csvPlot(t, true, 0, [])).toBeNull();
	});
	test('大きくて幅の狭い値（UNIX 時刻）は、きりのよい値を引く', () => {
		const a = csvAxis(1766620805, 1766620895, 0, 5);
		expect(a.offset).toBe(1766620800);
		expect(a.ticks.map(t => t.label)).toEqual(['20', '40', '60', '80']);
		expect(a.ticks[0].v).toBe(1766620820);
		expect(csvAxis(0, 100, 0, 5).offset).toBe(0);
	});
	test('どんな範囲でも、目盛りの字が重ならず、数が収まる', () => {
		for (const [lo, hi] of [[0, 1], [1e-15, 3e-15], [-1e90, 1e90], [5, 5], [0, 0], [1e12, 1e12 + 1], [99.99, 100.01], [-1234567, 2345678], [1e-300, 2e-300], [98000, 99999]]) {
			const a = csvAxis(lo, hi, 0.08, 4);
			expect(a.range[0]).toBeLessThan(a.range[1]);
			expect(a.ticks.length).toBeGreaterThan(1);
			expect(a.ticks.length).toBeLessThan(12);
			const labels = a.ticks.map(t => t.label);
			expect(new Set(labels).size, labels.join(' ')).toBe(labels.length);
			expect(Math.max(...labels.map(l => l.length)), labels.join(' ')).toBeLessThanOrEqual(9);
		}
	});
});

test('乱れた入力 1,000 個', async () => {
	const source = enc('時刻,"温度, 炉",x;y\r\n0,"1,234.5",a\r\n1,"q""r\nz",b\r\n2,3e5,\r\n');
	const random = seeded(7);
	const t0 = performance.now();
	let binary = 0;
	for (let i = 0; i < 1000; i++) {
		let text: string;
		try {
			text = decodeCsv(corrupt(source, random)).text;
		} catch (err) {
			expect(err).toBeInstanceOf(CsvBinaryError);
			binary++;
			continue;
		}
		const t = await read(text);
		const ys = numericColumns(t, t.header);
		csvPlot(t, t.header, null, ys);
	}
	expect(binary).toBeLessThan(200);
	expect(performance.now() - t0).toBeLessThan(10000);
});
