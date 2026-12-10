/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した製図の記号の MFM（$[ra …] 表面粗さ・$[gdt …] 幾何公差）の試験

import { assert, describe, test } from 'vitest';
import { GDT_KINDS, gdtSymbol, inRaSeries, oldJisFinish, parseGdt, parseRa } from '@/utility/drawing-symbols.js';
import type { GdtKind } from '@/utility/drawing-symbols.js';

describe('$[ra …] の中身', () => {
	test('書き方', () => {
		assert.deepEqual(parseRa('1.6'), { param: 'Ra', value: '1.6', process: 'remove' });
		assert.deepEqual(parseRa('Ra 1.6'), { param: 'Ra', value: '1.6', process: 'remove' });
		assert.deepEqual(parseRa('Rz6.3 any'), { param: 'Rz', value: '6.3', process: 'any' });
		assert.deepEqual(parseRa('rq 0.8'), { param: 'Rq', value: '0.8', process: 'remove' });
		assert.deepEqual(parseRa('3.2 除去しない'), { param: 'Ra', value: '3.2', process: 'noremove' });
		assert.deepEqual(parseRa('noremove'), { param: 'Ra', value: '', process: 'noremove' });
	});

	test('読めないもの', () => {
		assert.isNull(parseRa(''));
		assert.isNull(parseRa('Ra'));
		assert.isNull(parseRa('Ra 1.6 3.2'));
		assert.isNull(parseRa('1.6 any remove'));
		assert.isNull(parseRa('0'));
		assert.isNull(parseRa('5000'));
		assert.isNull(parseRa('Rx 1.6'));
	});

	test('標準数列と旧 JIS の目安', () => {
		assert.isTrue(inRaSeries(parseRa('1.6')!));
		assert.isFalse(inRaSeries(parseRa('1.5')!));
		assert.isTrue(inRaSeries(parseRa('Rz 800')!));
		assert.equal(oldJisFinish(parseRa('0.2')!), '▽▽▽▽');
		assert.equal(oldJisFinish(parseRa('1.6')!), '▽▽▽');
		assert.equal(oldJisFinish(parseRa('3.2')!), '▽▽');
		assert.equal(oldJisFinish(parseRa('25')!), '▽');
		assert.isNull(oldJisFinish(parseRa('50')!));
		assert.isNull(oldJisFinish(parseRa('Rz 6.3')!));
		assert.equal(oldJisFinish(parseRa('noremove')!), '〜');
	});
});

describe('$[gdt …] の中身', () => {
	test('書き方', () => {
		assert.deepEqual(parseGdt('position dia0.05(M) A B C'), {
			params: { kind: 'position', diameter: true, tolerance: '0.05', modifier: 'M', datums: [{ label: 'A', modifier: null }, { label: 'B', modifier: null }, { label: 'C', modifier: null }] },
		});
		assert.deepEqual(parseGdt('平面度 0.01'), { params: { kind: 'flatness', diameter: false, tolerance: '0.01', modifier: null, datums: [] } });
		assert.deepEqual(parseGdt('Perpendicularity Ø0.02 (M) A (M)'), {
			params: { kind: 'perpendicularity', diameter: true, tolerance: '0.02', modifier: 'M', datums: [{ label: 'A', modifier: 'M' }] },
		});
		assert.deepEqual(parseGdt('runout 0.1 A-B'), {
			params: { kind: 'runout', diameter: false, tolerance: '0.1', modifier: null, datums: [{ label: 'A-B', modifier: null }] },
		});
		assert.equal((parseGdt('位置度 φ0.1') as { params: { kind: string } }).params.kind, 'position');
	});

	test('データムの要否', () => {
		assert.deepEqual(parseGdt('flatness 0.01 A'), { error: 'datumNotAllowed' });
		assert.deepEqual(parseGdt('parallelism 0.01'), { error: 'datumRequired' });
		assert.deepEqual(parseGdt('totalrunout 0.05'), { error: 'datumRequired' });
		// 輪郭度と位置度はどちらでもよい
		assert.isTrue('params' in parseGdt('surface 0.1'));
		assert.isTrue('params' in parseGdt('surface 0.1 A'));
	});

	test('読めないもの', () => {
		assert.deepEqual(parseGdt('wobble 0.1'), { error: 'unknownKind' });
		assert.deepEqual(parseGdt('flatness'), { error: 'invalid' });
		assert.deepEqual(parseGdt('flatness abc'), { error: 'invalid' });
		assert.deepEqual(parseGdt('position 0.1 A B C D'), { error: 'invalid' });
		assert.deepEqual(parseGdt('position 0.1 A A'), { error: 'invalid' });
		assert.deepEqual(parseGdt('position 0.1 a'), { error: 'invalid' });
	});

	test('14 種類すべてに記号がある', () => {
		const kinds = Object.keys(GDT_KINDS) as GdtKind[];
		assert.equal(kinds.length, 14);
		for (const kind of kinds) {
			const parts = gdtSymbol(kind);
			assert.isTrue(parts.length > 0 && parts.every(p => p.d.startsWith('M ')), kind);
		}
	});
});
