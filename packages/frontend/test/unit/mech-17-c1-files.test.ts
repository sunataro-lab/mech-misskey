/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// .csv の数の読み方、.cif の番号つきの対称操作、ノートブックの取り分けの試験（Mech-Misskey で追加）

import { beforeEach, describe, expect, test } from 'vitest';
import { readCif } from '@/utility/cif.js';
import { CifError } from '@/utility/cif-limits.js';
import { readCsv } from '@/utility/csv-file.js';
import { serializeNotebook } from '@/utility/notebook-file.js';
import { NOTEBOOK_KEPT_MAX, loadNotebook, readKept, saveNotebook } from '@/utility/notebook-store.js';
import { FileSlicer } from '@/utility/preview-slicer.js';

const slicer = () => new FileSlicer({ yieldFn: () => Promise.resolve() });
const N = Number.NaN;

/** 見出しのある表の、列ごとの値と、読み方の印 */
async function table(rows: string[]) {
	const t = await readCsv(`${rows.join('\n')}\n`, slicer());
	return t.values.map((v, j) => [[...v].slice(1), t.commas[j]]);
}

describe('範囲の列', () => {
	test.each([
		['続きの範囲', ['0,25', '25,50', '50,75']],
		['1 つずつずれる範囲', ['0,24', '25,49', '50,74']],
		['3 桁になる範囲', ['0,50', '50,100', '100,150']],
		['順に並ばない・繰り返す範囲', ['25,50', '0,25', '25,50', '50,75']],
	])('%sの隣の 1.234 は、小数のまま', async (_, ranges) => {
		const got = await table(['range,v', ...ranges.map((r, i) => `"${r}",${i + 1}.234`)]);
		expect(got[1]).toEqual([ranges.map((_r, i) => i + 1.234), null]);
	});

	test('タブと ; の区切りの表でも同じ', async () => {
		for (const d of ['\t', ';']) expect((await table([`range${d}v`, `0,25${d}1.234`, `25,50${d}2.345`, `50,75${d}3.456`]))[1]).toEqual([[1.234, 2.345, 3.456], null]);
	});

	test('0,99・1,49 や 0,07・0,19 の列は小数なので、隣の 1.234 は桁の区切り', async () => {
		for (const prices of [['0,99', '1,49', '2,99'], ['0,07', '0,19', '0,25'], ['0,25', '0,25', '0,25']]) {
			const got = await table(['v,p', ...prices.map((p, i) => `${i + 1}.234,"${p}"`)]);
			expect(got[0]).toEqual([[1234, 2234, 3234], 'decimal']);
			expect(got[1]).toEqual([prices.map(p => Number(p.replace(',', '.'))), 'decimal']);
		}
	});
});

describe('範囲に見えることのある小数の列', () => {
	test.each([
		['続きになる 2 つ', [['1,5', '1.050'], ['5,8', '2.310']], [1.5, 5.8], [1050, 2310]],
		['0.1 からの 1.1 刻み', [['0,1', '1.100'], ['1,2', '1.200'], ['2,3', '1.300'], ['3,4', '1.400']], [0.1, 1.2, 2.3, 3.4], [1100, 1200, 1300, 1400]],
		['幅が 9 より狭い続き', [['0,5', '1.100'], ['5,10', '1.200'], ['10,15', '1.300']], [0.5, 5.1, 10.15], [1100, 1200, 1300]],
		['0 から始まらない続き', [['10,20', '1.100'], ['20,30', '1.200'], ['30,40', '1.300']], [10.2, 20.3, 30.4], [1100, 1200, 1300]],
		['幅のそろわない続き', [['0,10', '1.100'], ['10,30', '1.200'], ['30,60', '1.300']], [0.1, 10.3, 30.6], [1100, 1200, 1300]],
	])('%sは小数で、隣の 1.050 は桁の区切り（; とタブ）', async (_, rows, x, y) => {
		for (const d of [';', '\t']) expect(await table([`x${d}kraft`, ...rows.map(r => r.join(d))])).toEqual([[x, 'decimal'], [y, 'decimal']]);
	});

	test('タブの 1,2・2,3・3,4 の隣の 1,234 は、小数のまま', async () => {
		expect(await table(['x\ty', '1,2\t1,234', '2,3\t1,345', '3,4\t1,456'])).toEqual([[[1.2, 2.3, 3.4], 'decimal'], [[1.234, 1.345, 1.456], 'decimal']]);
	});

	test('幅 9 の 0,9・10,19・20,29 は範囲。2 つだけなら小数', async () => {
		expect((await table(['a;v', '0,9;1.234', '10,19;2.345', '20,29;3.456']))[1]).toEqual([[1.234, 2.345, 3.456], null]);
		expect((await table(['a;v', '0,9;1.234', '10,19;2.345']))[1]).toEqual([[1234, 2345], 'decimal']);
	});
});

describe('100.200.300 の列', () => {
	test(', 区切りの表では、数にしない', async () => {
		expect((await table(['name,ver', 'a,100.200.300', 'b,100.200.301']))[1]).toEqual([[N, N], null]);
		// 数の組の列は、小数点の決め手にしない
		expect((await table(['name,ver,x', 'a,100.200.300,"1,5"', 'b,100.200.301,"2,5"']))[1]).toEqual([[N, N], null]);
	});

	test('676.463 が混じるか、ほかの列に 0,25 があれば、桁の区切り', async () => {
		expect((await table(['Land,n', 'a,3.677.472', 'b,676.463']))[1]).toEqual([[3677472, 676463], 'decimal']);
		expect((await table(['Land,n,x', 'a,3.677.472,"0,25"', 'b,1.676.463,"0,50"']))[1]).toEqual([[3677472, 1676463], 'decimal']);
	});

	test('32,498 を桁の区切りと読む表では、1.234.567 は文字', async () => {
		expect(await table(['a\tb\tc', '1.234.567\t32,498\t1.234', '1.234.568\t32,499\t2.345'])).toEqual([[[N, N], null], [[32498, 32499], 'group'], [[1.234, 2.345], null]]);
	});

	test('3.677.472 と 676.463 の混じった列があれば、32,498 の , は小数点', async () => {
		expect(await table(['a\tb', '3.677.472\t32,498', '676.463\t32,499'])).toEqual([[[3677472, 676463], 'decimal'], [[32.498, 32.499], 'decimal']]);
	});

	test('先頭の組が 3 桁でない 12.783.634 が混じれば数', async () => {
		expect((await table(['name,n', 'a,12.783.634', 'b,3.641.602']))[1]).toEqual([[12783634, 3641602], 'decimal']);
	});
});

describe('番号つきの対称操作', () => {
	const atoms = async (ops: string) => {
		const text = `data_x\n${['a', 'b', 'c'].map(s => `_cell_length_${s} 4\n`).join('')}_symmetry_space_group_name_H-M 'P -1'\nloop_\n${ops}\nloop_\n_atom_site_label\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\nNa1 0.1 0.2 0.3\n`;
		try {
			return (await readCif(new TextEncoder().encode(text).buffer as ArrayBuffer, slicer())).atoms.length;
		} catch (err) {
			if (err instanceof CifError) return err.reason;
			throw err;
		}
	};
	const tag = '_symmetry_equiv_pos_as_xyz\n';

	// P -1 の一般の位置の多重度は 2
	test.each([0, 1])('%d から始まる番号', async (n) => {
		expect(await atoms(`${tag}'${n} x,y,z'\n'${n + 1} -x,-y,-z'`)).toBe(2);
		expect(await atoms(`${tag}${n} x,y,z\n${n + 1} -x,-y,-z`)).toBe(2);
		expect(await atoms(`_space_group_symop_id\n_space_group_symop_operation_xyz\n${n} x,y,z\n${n + 1} -x,-y,-z`)).toBe(2);
	});

	test('順に並ばない番号は、番号とみない', async () => {
		expect(await atoms(`${tag}0 x,y,z\n2 -x,-y,-z`)).toBe('symop');
		expect(await atoms(`${tag}'0 x,y,z'\n'0 -x,-y,-z'`)).toBe('symop');
		expect(await atoms(`${tag}2 x,y,z\n3 -x,-y,-z`)).toBe('symop');
	});
});

describe('取り分けの上限', () => {
	const json = (title: string, text = 'a') => serializeNotebook({ type: 'mech-notebook', version: 1, title, cells: [{ kind: 'text', text }] });
	const kept = () => readKept().map((k) => {
		const book = JSON.parse(k.json);
		return `${book.title}:${book.cells[0].text}`;
	});

	beforeEach(() => { window.localStorage.clear(); });

	test('2 つのタブで同じノートブックを交互に保存しても、ほかの取り分けは残る', () => {
		saveNotebook(json('別'), null, 'z');
		saveNotebook(json('', '題なし'), null, 'y');
		saveNotebook(json('はり', 'v0'), null, 'a0');
		for (let i = 1; i <= 6; i++) {
			const a = loadNotebook();
			const b = loadNotebook();
			saveNotebook(json('はり', `A${i}`), a.json, `a${i}`, a.writer);
			saveNotebook(json('はり', `B${i}`), b.json, `b${i}`, b.writer);
		}
		expect(kept()).toEqual(['別:a', ':題なし', 'はり:A4', 'はり:A5', 'はり:A6']);
	});

	test('題の無いものどうしは、同じノートブックとみない。同じ題が無ければ古い順', () => {
		for (let i = 0; i <= NOTEBOOK_KEPT_MAX + 1; i++) saveNotebook(json(i % 2 === 0 ? '' : `t${i}`, `${i}`), null, `n${i}`);
		expect(kept()).toEqual(['t1:1', ':2', 't3:3', ':4', 't5:5']);
	});
});
