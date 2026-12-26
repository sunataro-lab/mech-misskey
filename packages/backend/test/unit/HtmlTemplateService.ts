/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import { collectPreloads } from '@/server/web/HtmlTemplateService.js';
import type { Manifest } from 'vite';

describe('collectPreloads', () => {
	const manifest: Manifest = {
		'src/_boot_.ts': { file: 'scripts/entry.js', isEntry: true, imports: ['_a.js', '_i18n.js'], dynamicImports: ['src/page.vue'], css: ['assets/entry.css'] },
		'_a.js': { file: 'scripts/a.js', imports: ['_b.js'], css: ['assets/a.css'] },
		// 循環していても止まる
		'_b.js': { file: 'scripts/b.js', imports: ['_a.js'] },
		'_i18n.js': { file: 'scripts/i18n.js', name: 'i18n', imports: ['_only-i18n.js'] },
		'_only-i18n.js': { file: 'scripts/only-i18n.js' },
		'src/page.vue': { file: 'scripts/page.js', imports: ['_a.js', '_c.js'], css: ['assets/page.css'] },
		'_c.js': { file: 'scripts/c.js' },
	};

	it('follows nested static imports but not dynamic ones, and skips the inlined i18n chunk', () => {
		expect(collectPreloads(manifest, ['src/_boot_.ts'], new Set(['assets/entry.css'])))
			.toEqual(['scripts/entry.js', 'scripts/a.js', 'assets/a.css', 'scripts/b.js']);
	});

	it('leaves out what is already preloaded, and ignores entries missing from the manifest', () => {
		const startup = collectPreloads(manifest, ['src/_boot_.ts']);
		expect(collectPreloads(manifest, ['src/page.vue', 'src/missing.vue', 'toString'], new Set(startup)))
			.toEqual(['scripts/page.js', 'assets/page.css', 'scripts/c.js']);
	});
});
