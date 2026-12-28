/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 最後に使った時刻を、デッキやタイムライン以外のページでも書くこと。そのために起動で読むものを増やさないこと

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

test('起動の少しあとに、動的に読み込んで始める', () => {
	const source = readFileSync(resolve(import.meta.dirname, '../../src/boot/main-boot.ts'), 'utf-8');
	expect(source).toMatch(/window\.setTimeout\(\(\) => import\('@\/utility\/mech-catchup\.js'\)\.then\(x => x\.recordLastSeen\(\$i!\)\)/);
	expect(source).not.toMatch(/^import .*mech-catchup/m);
});
