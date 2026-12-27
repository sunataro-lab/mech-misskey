/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// .csv のプレビューの、桁の区切りと小数点の見分けの試験（Mech-Misskey 2026.12.0-mech.9）

import { describe, expect, test } from 'vitest';
import { csvNumber, readCsv } from '@/utility/csv-file.js';
import { FileSlicer } from '@/utility/preview-slicer.js';

/** 見出しのある表の、j 列目の値と、読み方の印 */
async function column(text: string, j: number) {
	const t = await readCsv(text, new FileSlicer({ yieldFn: () => Promise.resolve() }));
	return [Array.from(t.values[j]).slice(1), t.commas[j]];
}

const N = Number.NaN;

describe('ピリオドの桁区切りだけの列', () => {
	test.each([
		['; ', 'Land;Einwohner\nBerlin;3.677.472\nBremen;676.463\nSaarland;982.348\n', [3677472, 676463, 982348]],
		['タブ', 'Land\tEinwohner\nBerlin\t3.677.472\nBremen\t676.463\n', [3677472, 676463]],
		[', ', 'Land,Einwohner\nBerlin,3.677.472\nBremen,676.463\n', [3677472, 676463]],
		['全部が百万以上', 'Land;Einwohner\nBerlin;3.677.472\nBayern;13.176.989\n', [3677472, 13176989]],
	])('%s', async (_, text, want) => {
		// 読み方を知らせる注記も出す
		expect(await column(text, 1)).toEqual([want, 'decimal']);
	});

	test('3 桁の小数だけの列と、1.5 の混じる列は、小数のまま', async () => {
		expect(await column('t;v\n0;1.234\n1;2.345\n', 1)).toEqual([[1.234, 2.345], null]);
		expect(await column('t;v\n0;1.5\n1;2.345\n', 1)).toEqual([[1.5, 2.345], null]);
		// , 区切りの表では、ほかの列に 1.234.567 があっても変えない（電話や版の番号のことがある）
		expect(await column('tel,v\n123.456.789,1.234\n234.567.890,2.345\n', 1)).toEqual([[1.234, 2.345], null]);
	});

	test(', 区切りの表でも、ほかの列で , が小数点と分かれば、ピリオドは桁の区切り', async () => {
		for (const [a, b] of [['1.234,50', '2.345,10'], ['0,07', '0,19']]) {
			const text = `M,U,Q\nJan,3.677,"${a}"\nFeb,4.120,"${b}"\n`;
			expect(await column(text, 1)).toEqual([[3677, 4120], 'decimal']);
		}
		// 数の組の列や、ピリオドの小数の列があれば、小数のまま
		expect(await column('v,p\n1.234,"0,1"\n2.345,"1,2"\n', 0)).toEqual([[1.234, 2.345], null]);
		expect(await column('v,p,x\n1.234,"0,07",0.5\n2.345,"0,19",1.5\n', 0)).toEqual([[1.234, 2.345], null]);
	});

	test.each([';', '\t'])('「%s」区切りの表の 3.677 だけの列は、ほかの列に 1.234.567 があれば桁の区切り', async (d) => {
		const table = (text: string) => column(text.replaceAll(';', d), 2);
		expect(await table('Land;Einwohner;Flaeche\nBayern;13.369.393;70.542\nBerlin;3.755.251;891\n')).toEqual([[70542, 891], 'decimal']);
		expect(await table('Jahr;Umsatz;Stueck\n2023;1.234.567;3.677\n2024;1.345.678;4.120\n')).toEqual([[3677, 4120], 'decimal']);
	});

	test('部品番号のような 1.234.567 は、1,234 の列の決め手にしない', async () => {
		expect(await column('no\tv\n100.200.300\t1,234\n100.200.301\t2,345\n', 1)).toEqual([[1234, 2345], 'group']);
	});

	test('IP アドレスは数にしない', async () => {
		expect(await column('ip;ms\n192.168.100.200;0,5\n10.0.0.1;1,5\n', 0)).toEqual([[N, N], null]);
		expect(csvNumber('192.168.100.200', 'decimal')).toBeNaN();
		expect(csvNumber('1.250.000.000', 'decimal')).toBe(1.25e9);
		expect(csvNumber('1.234.567.890', 'decimal')).toBe(1234567890);
		expect(csvNumber('192.168.100', 'decimal')).toBe(192168100);
	});
});

describe('コンマが 1 つの列', () => {
	test(', 区切りの表では、数の組の列に引きずられない', async () => {
		expect(await column('No,数量,座席\n1,"1,234","1,2"\n2,"2,345","3,4"\n', 1)).toEqual([[1234, 2345], 'group']);
		// 0,5 や 2,2994 は組には見えないので、小数点とみる
		expect(await column('x,y\n"0,5","1,234"\n"1,5","2,345"\n', 1)).toEqual([[1.234, 2.345], 'decimal']);
		expect(await column('x,y\n"2,2994","1,234"\n"1,5","2,345"\n', 1)).toEqual([[1.234, 2.345], 'decimal']);
		// その列だけで決まるときは、今までどおり
		expect(await column('x,y\n1,"1,5"\n2,"1,234"\n', 1)).toEqual([[1.5, 1.234], 'decimal']);
	});

	test('; の表の 999 と 1,234 は、桁の区切り', async () => {
		expect(await column('品名;数量\nA;999\nB;1,234\nC;12,500\n', 1)).toEqual([[999, 1234, 12500], 'group']);
		for (const [v, want] of [
			// 小数とみて大きさがそろうもの、0 と −999（欠測）だけのもの、区切りの無い 1000 以上があるもの
			['1;1,125;1,375', [1, 1.125, 1.375]],
			['0;1,234;12,345', [0, 1.234, 12.345]],
			['-999;1,234;2,345', [-999, 1.234, 2.345]],
			['1500;1,234;2,345', [1500, 1.234, 2.345]],
		] as const) expect(await column(`n;v\n${v.split(';').map((s, i) => `r${i};${s}`).join('\n')}\n`, 1), v).toEqual([want, 'decimal']);
		// ほかの列に小数点のコンマがあれば、それに合わせる
		expect(await column('t;v\n0,5;999\n1,5;1,234\n', 1)).toEqual([[999, 1.234], 'decimal']);
	});
});
