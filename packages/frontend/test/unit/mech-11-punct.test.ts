/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 独自の画面部品のテンプレートに、全角の括弧・読点・範囲の記号を直に書いていないこと（英語の表示でも全角で出てしまう）。
// 使うときは i18n.ts._mech._punct のキーを通す

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const SRC = resolve(import.meta.dirname, '../../src');

function files(dir: string, pattern: RegExp): string[] {
	return readdirSync(resolve(SRC, dir)).filter(f => pattern.test(f)).map(f => `${dir}/${f}`);
}

describe('テンプレートの約物', () => {
	const targets = [...files('components', /^Mk(Mfm|Mech|Cae).+\.vue$/), ...files('pages', /^mech-.+\.vue$/)];

	test('調べるファイルがある', () => {
		expect(targets.length).toBeGreaterThan(80);
	});

	test('全角の（）、〜 を直に書いていない', () => {
		const bad = targets.filter((f) => {
			const text = readFileSync(resolve(SRC, f), 'utf-8');
			const start = text.indexOf('<template>');
			const template = text.slice(start, text.lastIndexOf('\n</template>')).replace(/<!--[\s\S]*?-->/g, '');
			return start >= 0 && /[（）、〜]/.test(template);
		});
		expect(bad).toEqual([]);
	});
});
