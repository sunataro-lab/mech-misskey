/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, test } from 'vitest';
import locales from 'i18n';

// 本番のビルドは文言をコードに埋め込む。i18n.tsx の部分木を変数に取るとき、その部分木に入れ子の節があると、
// 埋め込みの処理（frontend-builder の applyWithLocale）が節を文字列として読もうとして止まる。
// vitest も vue-tsc も通るので、ここで見つける。
const SRC = path.resolve(import.meta.dirname, '../../src');

type Tree = { [key: string]: string | Tree };

function subtree(keys: string[]): string | Tree | undefined {
	let current: string | Tree | undefined = locales['ja-JP'] as unknown as Tree;
	for (const key of keys) {
		if (current == null || typeof current === 'string') return undefined;
		current = current[key];
	}
	return current;
}

/** 入れ子の節を持つ部分木を i18n.tsx から取っている所 */
function nestedTsx(source: string): string[] {
	return [...source.matchAll(/\bi18n\.tsx((?:\.\w+)*)/g)].filter(match => {
		const tree = subtree(match[1].split('.').filter(x => x !== ''));
		return tree != null && typeof tree === 'object' && Object.values(tree).some(x => typeof x === 'object');
	}).map(match => match[0]);
}

describe('文言の部分木（本番のビルド）', () => {
	test('入れ子の節を持つ部分木を i18n.tsx から取らない', () => {
		const found: string[] = [];
		for (const file of fs.readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
			if (!/\.(?:vue|ts)$/.test(file)) continue;
			found.push(...nestedTsx(fs.readFileSync(path.join(SRC, file), 'utf8')).map(x => `${file}: ${x}`));
		}
		expect(found).toEqual([]);
	});

	test('見分け方: 節を持つ部分木だけを拾う', () => {
		expect(nestedTsx('const t = i18n.tsx._mech._matrix;')).toEqual(['i18n.tsx._mech._matrix']);
		expect(nestedTsx('i18n.tsx._mech._matrix.info({})')).toEqual([]);
		expect(nestedTsx('const t = i18n.tsx._mech._matrix.ops;')).toEqual([]);
	});
});
