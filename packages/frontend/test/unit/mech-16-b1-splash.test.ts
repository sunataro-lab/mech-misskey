/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 起動画面の CSS。本番では HTML の <style> に直に入り、引用符・小なり・アンパサンドが別の文字に置き換わる

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cssDataUri, splashImages } from '@/utility/mech-entrance-art.js';

const css = readFileSync(resolve(import.meta.dirname, '../../public/loader/style.css'), 'utf-8');
const added = css.slice(css.indexOf('/* Mech-Misskey:'));

describe('起動画面の CSS', () => {
	test('HTML で置き換わる文字を 1 つも使っていない', () => {
		expect(added.length).toBeGreaterThan(1000);
		expect(css.match(/["'<&]/g)).toBeNull();
	});

	test('足した分は圧縮して 2 KB 以内', () => {
		expect(gzipSync(added).length).toBeLessThanOrEqual(2048);
	});

	test('絵は splashImages() の結果と同じ', () => {
		const uris = [...added.matchAll(/url\(([^)]*)\)/g)].map(m => m[1]);
		const { gear, rocket } = splashImages();
		expect(uris).toEqual([cssDataUri(gear), cssDataUri(rocket)]);
		// 符号を戻すと元の SVG になる
		expect(uris.map(u => decodeURIComponent(u.slice('data:image/svg+xml,'.length)))).toEqual([gear, rocket]);
		for (const svg of [gear, rocket]) expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('path').length).toBeGreaterThan(0);
	});

	test('#splash の中だけに当て、!important を使わず、動きを減らす設定で止める', () => {
		const rules = added.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)/g, 'url()').replace(/@keyframes [^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
		const selectors = [...rules.matchAll(/([^{};]+)\{/g)].map(m => m[1].trim()).filter(s => !s.startsWith('@media')).flatMap(s => s.split(',')).map(s => s.trim());
		expect(selectors.length).toBeGreaterThan(5);
		for (const s of selectors) expect(s).toMatch(/^#splash(?:[ :.]|$)/);
		expect(added).not.toContain('!important');
		expect(added).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*animation: none;/);
	});
});

describe('起動画面を消す処理', () => {
	test('待ち時間は 1 秒のまま。設定か端末で動きを止めていれば飛ばさない', () => {
		const src = readFileSync(resolve(import.meta.dirname, '../../src/boot/common.ts'), 'utf-8');
		const body = src.slice(src.indexOf('function removeSplash()'));
		expect(body).toMatch(/setTimeout\(\(\) => \{\s*splash\.remove\(\);\s*\}, 1000\)/);
		expect(body).toMatch(/if \(prefer\.s\.animation && !window\.matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches\) splash\.classList\.add\('launch'\)/);
		expect(added).toContain('#splash.launch::after');
	});
});

describe('起動に失敗したとき', () => {
	const boot = readFileSync(resolve(import.meta.dirname, '../../public/loader/boot.js'), 'utf-8');

	afterEach(() => {
		window.localStorage.removeItem('forceError');
		window.onerror = null;
		window.onunhandledrejection = null;
		window.document.body.innerHTML = '';
		vi.restoreAllMocks();
	});

	test.each([
		['forceError', 'FORCED_ERROR'],
		['読み込んでいる途中の例外', 'SOMETHING_HAPPENED'],
	])('%s: エラーの画面に替わり、歯車の起動画面は残らない', async (kind, code) => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		window.document.body.innerHTML = '<div id="splash"></div><div id="misskey_app"></div>';
		if (kind === 'forceError') window.localStorage.setItem('forceError', '1');
		// 本体の読み込みは、終わらない形に置き換える
		const src = boot.replace(/await import\([\s\S]*?\n\t\t\t\.catch/, 'await new Promise(() => {}).catch');
		expect(src).not.toBe(boot);
		new Function('LANGS', 'CLIENT_ENTRY', src)(['ja-JP', 'en-US'], null);
		if (kind !== 'forceError') {
			expect(window.document.getElementById('splash')).not.toBeNull();
			window.onerror!('boom');
		}
		await vi.waitFor(() => expect(window.document.getElementById('errorInfo')?.textContent).toContain(code));
		expect(window.document.getElementById('splash')).toBeNull();
		expect(window.document.querySelector('h1')).not.toBeNull();
	});
});
