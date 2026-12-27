/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 起動を速くするための作り（先読み・文言や絵文字を待たない表示・使うときに読む部品）が崩れていないこと

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { computed, h, nextTick } from 'vue';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import type { Component } from 'vue';
import type * as Misskey from 'misskey-js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkCustomEmoji from '@/components/global/MkCustomEmoji.vue';
import { addCustomEmoji, customEmojis, customEmojisMap, findCustomEmoji } from '@/custom-emojis.js';
import { instance } from '@/instance.js';
import { url as localUrl } from '@@/js/config.js';
import MkNoteHeader from '@/components/MkNoteHeader.vue';
import { defineMfmComponent } from '@/utility/define-mfm-component.js';
import { getInstanceIconUrl, getSmallIconUrl } from '@/utility/small-icon.js';
import { i18n } from '@/i18n.js';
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
	function boot(preloads: { startup: string[]; entrance: string[] } | null, clientEntry: string | null = 'scripts/entry.js') {
		// 本体の import まで進めない
		vi.spyOn(window.document, 'readyState', 'get').mockReturnValue('loading');
		localStorage.setItem('lang', 'ja-JP');
		// eslint-disable-next-line @typescript-eslint/no-implied-eval
		new Function('VERSION', 'CLIENT_ENTRY', 'CLIENT_MODULE_PRELOADS', 'LANGS', 'PRELOADS', src('public/loader/boot.js'))('test', clientEntry, ['scripts/m.js'], ['ja-JP', 'en-US'], preloads);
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
		// CSS（Vite が crossorigin 付きで読む）とフォントは、crossorigin が無いと二重に読まれる
		expect(links.slice(1).map(l => l[3])).toEqual(['anonymous', 'anonymous']);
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

	test('一覧が無いときは、本家の一覧（CLIENT_MODULE_PRELOADS）で先読みする', () => {
		expect(boot(null).map(l => l.slice(0, 3))).toEqual([
			['modulepreload', null, '/vite/ja-JP/entry.js'],
			['modulepreload', null, '/vite/ja-JP/m.js'],
		]);
	});

	test('開発サーバーでは何もしない', () => {
		expect(boot(null, null)).toEqual([]);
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

	test('前の一覧にあった絵文字も、画像の差し替えと削除に追従する', () => {
		customEmojis.value = [emoji('gear')];
		const url = computed(() => findCustomEmoji('gear')?.url ?? null);
		expect(url.value).toBe('https://example.test/gear.webp');
		customEmojis.value = [{ ...emoji('gear'), url: 'https://example.test/new.webp' }];
		expect(url.value).toBe('https://example.test/new.webp');
		customEmojis.value = [];
		expect(url.value).toBeNull();
	});

	test('取得中に届いた追加が一覧にも入っていても、2 つにならない', () => {
		customEmojis.value = [emoji('gear'), emoji('nut')];
		addCustomEmoji(emoji('gear'));
		expect(customEmojis.value.map(x => x.name)).toEqual(['gear', 'nut']);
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
		// プロキシを通すと出なくなる・粗くなるものは、元のまま
		['/files/icon.png', '/files/icon.png'],
		['https://example.test/icon.svg?v=1', 'https://example.test/icon.svg?v=1'],
		[`${mediaProxy}/image.webp?url=x`, `${mediaProxy}/image.webp?url=x`],
		[`${localUrl}/client-assets/about-icon.png`, `${localUrl}/client-assets/about-icon.png`],
		[null, '/favicon.ico'],
	])('%s', (iconUrl, expected) => {
		Object.assign(instance, { iconUrl, mediaProxy });
		expect(getInstanceIconUrl()).toBe(expected);
	});

	test('アイコンの無いロールのバッジがあっても、ノートの見出しは消えない', () => {
		Object.assign(instance, { mediaProxy });
		const note = {
			id: 'a', createdAt: '2026-12-26T00:00:00.000Z', visibility: 'public', localOnly: false,
			user: { id: 'u', username: 'alice', name: 'Alice', host: null, badgeRoles: [{ name: 'A', iconUrl: null }, { name: 'B', iconUrl: 'https://example.test/files/b.png' }] },
		} as unknown as Misskey.entities.Note;
		const { container } = render(MkNoteHeader, { global: { components, directives }, props: { note } });
		expect(container.textContent).toContain('alice');
		expect([...container.querySelectorAll('img')].map(el => el.getAttribute('src'))).toEqual([null, getSmallIconUrl('https://example.test/files/b.png', 'emoji')]);
	});
});

describe('起動のときに読まない部品', () => {
	test('機械の MFM は、文の中に並ぶ小さなものだけを最初に読む', () => {
		const names = [...src('src/components/global/MkMfm.ts').matchAll(/^import (MkMfm\w+) from/gm)].map(m => m[1]);
		expect(names.sort()).toEqual(['MkMfmCountdown', 'MkMfmGdt', 'MkMfmRa', 'MkMfmUnit']);
	});

	test('届くまでは場所を取り、読めないときはそう書く', async () => {
		const show = (component: Component) => render({ render: () => h('div', [h(component, { source: 'd=4 D=32', params: { a: 1 } })]) }, { global: { components, directives } });
		const pending = show(defineMfmComponent(() => new Promise(() => { /* 届かない */ })));
		expect(pending.container.querySelector<HTMLElement>('[aria-busy]')?.style.minHeight).toBe('140px');
		vi.spyOn(console, 'error').mockImplementation(() => { /* Vue の知らせを出さない */ });
		vi.spyOn(console, 'warn').mockImplementation(() => { /* 同上 */ });
		const failed = show(defineMfmComponent(() => Promise.reject(new Error('404'))));
		await vi.waitFor(() => expect(failed.container.textContent).toContain(i18n.ts.cannotLoad));
		expect(failed.container.querySelector('code')?.textContent).toBe('d=4 D=32');
		expect(failed.container.querySelector('[source], [params]')).toBeNull();
	});

	test('添付の一覧は、CAE の計算の部品を持ち込まない', () => {
		const list = src('src/components/MkMediaList.vue');
		expect(list).not.toMatch(/^import .*(cae-model|MkMediaCae|MkMediaSph|MkMediaGcode)/m);
		expect(src('src/utility/cae-file.ts')).not.toMatch(/^import /m);
		expect(isCaeFile({ type: 'application/json', name: 'plate.MechCAE.json' })).toBe(true);
		expect(isCaeFile({ type: 'image/png', name: 'plate.mechcae.json' })).toBe(false);
	});
});
