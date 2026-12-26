/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 起動を速くするための作り（先読み・文言や絵文字を待たない表示・使うときに読む部品）が崩れていないこと

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { computed, nextTick } from 'vue';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import type * as Misskey from 'misskey-js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkCustomEmoji from '@/components/global/MkCustomEmoji.vue';
import { customEmojis, customEmojisMap, findCustomEmoji } from '@/custom-emojis.js';
import { instance } from '@/instance.js';
import { getInstanceIconUrl } from '@/utility/instance-icon.js';
import { isCaeFile } from '@/utility/cae-file.js';

const src = (path: string) => readFileSync(resolve(import.meta.dirname, '../../', path), 'utf-8');
const emoji = (name: string) => ({ name, category: null, aliases: [], url: `https://example.test/${name}.webp` }) as unknown as Misskey.entities.EmojiSimple;

afterEach(() => {
	cleanup();
	customEmojis.value = [];
	window.document.head.querySelectorAll('link').forEach(el => el.remove());
	vi.restoreAllMocks();
	localStorage.clear();
});

describe('起動に要るファイルの先読み（loader/boot.js）', () => {
	function boot(preloads: { startup: string[]; entrance: string[] } | null) {
		// 本体の import まで進めない
		vi.spyOn(window.document, 'readyState', 'get').mockReturnValue('loading');
		localStorage.setItem('lang', 'ja-JP');
		// eslint-disable-next-line @typescript-eslint/no-implied-eval
		new Function('VERSION', 'CLIENT_ENTRY', 'LANGS', 'PRELOADS', src('public/loader/boot.js'))('test', 'scripts/entry.js', ['ja-JP', 'en-US'], preloads);
		return [...window.document.head.querySelectorAll('link')].map(el => [el.getAttribute('rel'), el.getAttribute('as'), el.getAttribute('href'), el.crossOrigin]);
	}

	const preloads = { startup: ['scripts/a.js', 'assets/b.css', 'assets/c.woff2'], entrance: ['scripts/d.js'] };
	const startup = [
		['modulepreload', null, '/vite/ja-JP/a.js'],
		['preload', 'style', '/vite/assets/b.css'],
		['preload', 'font', '/vite/assets/c.woff2'],
	];

	test('選ばれた言語のファイルを、種類に合わせて先読みする', () => {
		localStorage.setItem('account', '{}');
		const links = boot(preloads);
		expect(links.map(l => l.slice(0, 3))).toEqual(startup);
		// フォントは crossorigin が無いと二重に読まれる
		expect(links[2][3]).toBe('anonymous');
	});

	test('ログインしていない人のトップでは、入口の分も読む', () => {
		window.history.replaceState(null, '', '/');
		expect(boot(preloads).map(l => l.slice(0, 3))).toEqual([...startup, ['modulepreload', null, '/vite/ja-JP/d.js']]);
	});

	test('ログインしていない人でも、トップ以外では入口の分を読まない', () => {
		window.history.replaceState(null, '', '/about');
		expect(boot(preloads)).toHaveLength(3);
		window.history.replaceState(null, '', '/');
	});

	test('一覧が無いとき（開発サーバー）は何もしない', () => {
		expect(boot(null)).toEqual([]);
	});
});

describe('絵文字の一覧を待たない表示', () => {
	test('一覧が届くと、見つからなかった絵文字を引き直す', () => {
		const url = computed(() => findCustomEmoji('gear')?.url ?? null);
		expect(url.value).toBeNull();
		customEmojis.value = [emoji('gear')];
		expect(customEmojisMap.has('gear')).toBe(true);
		expect(url.value).toBe('https://example.test/gear.webp');
	});

	test('先に描いた絵文字も、一覧が届くと画像になる', async () => {
		const { container } = render(MkCustomEmoji, { global: { components, directives }, props: { name: 'gear' } });
		expect(container.querySelector('img')).toBeNull();
		expect(container.textContent).toBe(':gear:');
		customEmojis.value = [emoji('gear')];
		await nextTick();
		await nextTick();
		expect(container.querySelector('img')?.getAttribute('src')).toContain('gear.webp');
	});
});

describe('サーバーのアイコン', () => {
	const mediaProxy = 'https://example.test/proxy';

	test.each([
		// 起動画面（backend の HtmlTemplateService）と同じ文字列。変えるときは両方を直す
		['https://example.test/files/icon.png?v=1', `${mediaProxy}/image.webp?url=https%3A%2F%2Fexample.test%2Ffiles%2Ficon.png%3Fv%3D1&fallback=1&avatar=1`],
		['/files/icon.png', '/files/icon.png'],
		[null, '/favicon.ico'],
	])('%s', (iconUrl, expected) => {
		Object.assign(instance, { iconUrl, mediaProxy });
		expect(getInstanceIconUrl()).toBe(expected);
	});
});

describe('起動のときに読まない部品', () => {
	test('機械の MFM は、文の中に並ぶ小さなものだけを最初に読む', () => {
		const names = [...src('src/components/global/MkMfm.ts').matchAll(/^import (MkMfm\w+) from/gm)].map(m => m[1]);
		expect(names.sort()).toEqual(['MkMfmCountdown', 'MkMfmGdt', 'MkMfmRa', 'MkMfmUnit']);
	});

	test('添付の一覧は、CAE の計算の部品を持ち込まない', () => {
		const list = src('src/components/MkMediaList.vue');
		expect(list).not.toMatch(/^import .*(cae-model|MkMediaModel|MkMediaCae|MkMediaSph|MkMediaGcode)/m);
		expect(src('src/utility/cae-file.ts')).not.toMatch(/^import /m);
		expect(isCaeFile({ type: 'application/json', name: 'plate.MechCAE.json' })).toBe(true);
		expect(isCaeFile({ type: 'image/png', name: 'plate.mechcae.json' })).toBe(false);
	});
});
