/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import { HtmlTemplateService, collectPreloads } from '@/server/web/HtmlTemplateService.js';
import { BasePage } from '@/server/web/views/base.js';
import type { Manifest } from 'vite';
import type { Config } from '@/config.js';
import type { MiMeta } from '@/models/_.js';
import type { MetaEntityService } from '@/core/entities/MetaEntityService.js';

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

describe('page HTML', () => {
	it('puts the preloader before the stylesheets, and lists what signed-in users need', async () => {
		const rootDir = fs.mkdtempSync(join(os.tmpdir(), 'html-'));
		try {
			const built = join(rootDir, 'built/_frontend_vite_');
			fs.mkdirSync(join(built, 'loader'), { recursive: true });
			fs.writeFileSync(join(built, 'manifest.json'), JSON.stringify({
				'src/_boot_.ts': { name: 'entry', file: 'scripts/entry.js', isEntry: true, imports: ['_a.js'] },
				'_a.js': { file: 'scripts/a.js', css: ['assets/a.css'] },
				'src/pages/timeline.vue': { file: 'scripts/timeline.js', imports: ['_a.js'], css: ['assets/timeline.css'] },
			} satisfies Manifest));
			for (const name of ['preload', 'boot']) fs.writeFileSync(join(built, `loader/${name}.js`), `/* ${name}.js */`);
			const metaEntityService = mockDeep<MetaEntityService>();
			metaEntityService.packDetailed.mockResolvedValue({} as never);
			const service = new HtmlTemplateService({ url: 'https://example.test', rootDir, version: '1', frontendManifestExists: true } as Config, {} as MiMeta, metaEntityService);
			const data = await service.getCommonData();
			expect(data.frontendPreloads).toEqual({ startup: ['scripts/entry.js', 'scripts/a.js'], entrance: [], signedIn: ['scripts/timeline.js', 'assets/timeline.css'] });
			const html = String(await BasePage(data));
			const at = ['const PRELOADS = {', '/* preload.js */', '<link rel="stylesheet" href="/vite/assets/a.css"', '/* boot.js */'].map(x => html.indexOf(x));
			expect(at.every(x => x >= 0)).toBe(true);
			expect(at).toEqual(at.toSorted((x, y) => x - y));
			// preload.js が読めなければ一覧も渡さない。渡すと、本家の先読み（boot.js）も動かない
			expect(String(await BasePage({ ...data, frontendPreloaderJs: null }))).toContain('const PRELOADS = null;');
		} finally {
			fs.rmSync(rootDir, { recursive: true, force: true });
		}
	});
});

describe('splash icon', () => {
	const config = { url: 'https://example.test', mediaProxy: 'https://example.test/proxy', rootDir: '/nonexistent' } as Config;

	// frontend の test/unit/mech-startup.test.ts と同じ組。変えるときは両方を直す
	it.each([
		['https://example.test/files/icon.png?v=1', 'https://example.test/proxy/image.webp?url=https%3A%2F%2Fexample.test%2Ffiles%2Ficon.png%3Fv%3D1&fallback=1&avatar=1&small=1'],
		['/files/icon.png', '/files/icon.png'],
		['https://example.test/icon.svg?v=1', 'https://example.test/icon.svg?v=1'],
		['https://example.test/proxy/image.webp?url=x', 'https://example.test/proxy/image.webp?url=x'],
		['https://example.test/client-assets/about-icon.png', 'https://example.test/client-assets/about-icon.png'],
		[null, null],
	])('%s', async (iconUrl, expected) => {
		const metaEntityService = mockDeep<MetaEntityService>();
		metaEntityService.packDetailed.mockResolvedValue({} as never);
		const service = new HtmlTemplateService(config, { iconUrl } as MiMeta, metaEntityService);
		expect((await service.getCommonData()).splashIcon).toBe(expected);
	});
});

describe('frontend preloads', () => {
	const config = { url: 'https://example.test', mediaProxy: 'https://example.test/proxy', rootDir: '/nonexistent' } as Config;
	const collect = (manifest: Manifest) => {
		const service = new HtmlTemplateService(config, {} as MiMeta, mockDeep<MetaEntityService>());
		return service['collectFrontendPreloads'](manifest);
	};

	it('picks the app entry even when i18n is also an entry', () => {
		expect(collect({
			'src/i18n.ts': { file: 'scripts/i18n.js', name: 'i18n', isEntry: true },
			'src/_boot_.ts': { file: 'scripts/entry.js', name: 'entry', isEntry: true, imports: ['_startup.js', 'src/i18n.ts'] },
			'_startup.js': { file: 'scripts/startup.js', name: 'startup', css: ['assets/startup.css'] },
		})).toEqual({ startup: ['scripts/entry.js', 'scripts/startup.js', 'assets/startup.css'], entrance: [], signedIn: [] });
	});

	it('returns null without the app entry', () => {
		expect(collect({ 'src/i18n.ts': { file: 'scripts/i18n.js', name: 'i18n', isEntry: true } })).toBeNull();
	});
});
