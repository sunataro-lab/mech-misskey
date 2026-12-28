/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// -mech.10 のつなぎ込み: 添付の見分けと、画面の入口
import { describe, expect, test } from 'vitest';
import { isCifFile, isCsvFile, isDxfFile, isDynFile, isGerberFile, isNotebookFile } from '@/utility/preview-kind.js';
import { isCaeFile } from '@/utility/cae-file.js';
import { isSphFile } from '@/utility/sph-file.js';
// 道の一覧は router.js と輪になって読み合うので、router.js から先に読む
import '@/router.js';
import { ROUTE_DEF } from '@/router.definition.js';

const f = (name: string, type: string) => ({ name, type });

describe('添付の見分け', () => {
	test.each([
		['quartz.cif', 'text/plain'],
		['QUARTZ.CIF', 'text/plain; charset=utf-8'],
		['a.cif', 'chemical/x-cif'],
		['a.cif', 'application/octet-stream'],
		['a.cif', ''],
	])('CIF: %s（%s）', (name, type) => {
		expect(isCifFile(f(name, type))).toBe(true);
		expect([isCsvFile, isDxfFile, isGerberFile, isNotebookFile, isDynFile].some(fn => fn(f(name, type)))).toBe(false);
	});

	test.each([
		['a.cif', 'image/png'],
		['a.cif', 'video/mp4'],
		['a.cif.txt', 'text/plain'],
		['cif', 'text/plain'],
		['a.txt', 'chemical/x-cif'],
	])('CIF ではない: %s（%s）', (name, type) => {
		expect(isCifFile(f(name, type))).toBe(false);
	});

	test.each([
		['a.mechdyn.json', 'application/json'],
		['A.MECHDYN.JSON', 'text/plain'],
		['a.mechdyn.json', 'application/octet-stream'],
	])('力学の砂場: %s（%s）', (name, type) => {
		const file = f(name, type);
		expect(isDynFile(file)).toBe(true);
		expect(isNotebookFile(file) || isCaeFile(file as never) || isSphFile(file as never)).toBe(false);
	});

	test.each([
		['a.json', 'application/json'],
		['a.mechnote.json', 'application/json'],
		['a.mechcae.json', 'application/json'],
		['a.mechsph.json', 'application/json'],
		['a.mechdyn.json', 'text/html'],
	])('力学の砂場ではない: %s（%s）', (name, type) => {
		expect(isDynFile(f(name, type))).toBe(false);
	});
});

test('新しいページの道と、受け取る値', () => {
	const of = (path: string) => ROUTE_DEF.find(r => r.path === path) as { query?: Record<string, string>; loginRequired?: boolean } | undefined;
	expect(of('/mech-dynamics')).toMatchObject({ query: { open: 'open' }, loginRequired: false });
	expect(of('/mech-glider')).toMatchObject({ query: { wing: 'wing' }, loginRequired: false });
	expect(of('/mech-mokumoku')).toMatchObject({ loginRequired: true });
});
