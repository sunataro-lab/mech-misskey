/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 起動画面の CSS。本番では HTML の <style> に直に入り、引用符・小なり・アンパサンドが別の文字に置き換わる

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cssDataUri, gearSize, gearTrain, splashImages } from '@/utility/mech-entrance-art.js';

const css = readFileSync(resolve(import.meta.dirname, '../../public/loader/style.css'), 'utf-8');
const added = css.slice(css.indexOf('/* Mech-Misskey:'));

describe('起動画面の CSS', () => {
	test('HTML で置き換わる文字を 1 つも使っていない', () => {
		expect(added.length).toBeGreaterThan(1000);
		expect(css.match(/["'<&]/g)).toBeNull();
	});

	test('足した分は圧縮して 5 KB 以内', () => {
		expect(gzipSync(added).length).toBeLessThanOrEqual(5120);
	});

	test('絵は splashImages() の結果と同じ', () => {
		const uris = [...added.matchAll(/url\(([^)]*)\)/g)].map(m => m[1]);
		const images = Object.values(splashImages());
		expect(images).toHaveLength(15);
		expect(uris).toEqual(images.map(cssDataUri));
		// 符号を戻すと元の SVG になる
		expect(uris.map(u => decodeURIComponent(u.slice('data:image/svg+xml,'.length)))).toEqual(images);
		for (const source of images) {
			const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
			expect(parsed.querySelector('parsererror')).toBeNull();
			expect(parsed.querySelectorAll('path, circle').length).toBeGreaterThan(0);
		}
	});

	/** コメント・url の中身・@keyframes を除いた規則。reduced は、動きを減らす設定のときだけの規則 */
	const rules: { selector: string; body: string; reduced: boolean; order: number }[] = [];
	const plain = added.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)/g, 'url()').replace(/@keyframes [^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
	const collect = (source: string, reduced: boolean, offset: number): void => {
		for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
			for (const selector of m[1].split(',')) rules.push({ selector: selector.trim(), body: m[2], reduced, order: offset + m.index });
		}
	};
	const media = /@media \(prefers-reduced-motion: reduce\) \{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g;
	collect(plain.replace(media, m => ' '.repeat(m.length)), false, 0);
	for (const m of plain.matchAll(media)) collect(m[1], true, m.index);

	test('#splash の中だけに当て、!important を使わない', () => {
		expect(rules.length).toBeGreaterThan(30);
		for (const { selector } of rules) expect(selector).toMatch(/^(?:html\[data-color-scheme=dark\] |html:not\(\[data-mech-splash=gears\]\) )?#splash(?:Spinner|Icon)?(?:[ :.]|$)/);
		expect(added).not.toContain('!important');
	});

	test('動きを減らす設定では、動くものを 1 つ残らず止める', () => {
		const animated = rules.filter(r => !r.reduced && /(?:^|[\s;])animation: (?!none)/.test(r.body));
		expect(animated.length).toBeGreaterThan(5);
		for (const { selector, order } of animated) {
			// 同じセレクタで、あとから止める（弱いセレクタで止めても、animation の一括指定に負ける）
			const stop = rules.filter(r => r.reduced && r.selector === selector && r.order > order && /animation: none|animation-play-state: paused/.test(r.body));
			expect(stop, selector).toHaveLength(1);
		}
	});

	test('歯車の置き方と速さは、かみ合いの計算と同じ', () => {
		const module = 7.6; // 1 モジュールの長さ [px]
		// 歯車（色付き）と設計図は、大きい歯車の歯数だけが違う
		for (const [z, prefix] of [[42, ''], [28, 'html:not([data-mech-splash=gears]) ']] as const) {
			const get = (selector: string, name: string): number[] => {
				// あとの規則が前の規則に勝つ。設計図に無い項目は、共通の規則を使う
				const found = rules.filter(r => !r.reduced && [selector, prefix + selector].includes(r.selector) && (prefix !== '' || !r.selector.startsWith('html')))
					.flatMap(r => [...r.body.matchAll(new RegExp(`(?:^|\\s)${name}: ([^;]*);`, 'g'))].map(m => m[1]));
				return [...found[found.length - 1].matchAll(/-?\d+(?:\.\d+)?(?=px|deg|s\b)/g)].map(m => Number(m[0]));
			};
			const spinner = '#splash #splashSpinner > .spinner';
			const [main, small, bg, fg] = gearTrain({ z: 22, period: 9 }, [{ z: 14, direction: 62 }, { z, direction: 143 }, { z, direction: -42 }]);
			for (const [gear, selector] of [[main, '#splashSpinner::after'], [small, '#splashSpinner::before'], [bg, `${spinner}.bg`], [fg, `${spinner}.fg`]] as const) {
				const [x, y] = get(selector, 'translate');
				expect(x).toBeCloseTo(gear.x * module, 0);
				expect(y).toBeCloseTo(gear.y * module, 0);
				expect(Math.abs(get(selector, 'rotate')[0] - gear.rotation)).toBeLessThan(0.02);
				const width = get(prefix !== '' && selector.startsWith(spinner) ? spinner : selector, 'width')[0];
				expect(Math.abs(width - gearSize(gear.z) * module)).toBeLessThan(0.2);
				const duration = prefix !== '' && selector.startsWith(spinner) ? get(selector, 'animation-duration') : get(selector, 'animation');
				expect(duration[0]).toBeCloseTo(Math.abs(gear.period), 1);
				// 回る向き。設計図は周期だけを上書きし、向きは共通の規則のまま
				const turn = rules.find(r => r.selector === selector && /animation: splash/.test(r.body))!.body;
				expect(turn).toMatch(gear.period > 0 ? /animation: splashTurn / : /animation: splashBack /);
			}
		}
	});

	test('設計図は、テーマの色が決まる前でも、色を置き換える設定でも見える', () => {
		const uses = added.match(/var\(--MI_THEME-accent[^)]*\)/g);
		expect(uses).toEqual(['var(--MI_THEME-accent, #4f97d6)']);
		expect(rules.filter(r => r.body.includes('--MI_THEME-accent')).every(r => r.body.includes('forced-color-adjust: none;'))).toBe(true);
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

/** boot.js を動かす。本体の読み込みは、終わらない形に置き換える */
function runBoot(): void {
	const boot = readFileSync(resolve(import.meta.dirname, '../../public/loader/boot.js'), 'utf-8');
	const src = boot.replace(/await import\([\s\S]*?\n\t\t\t\.catch/, 'await new Promise(() => {}).catch');
	expect(src).not.toBe(boot);
	new Function('LANGS', 'CLIENT_ENTRY', src)(['ja-JP', 'en-US'], null);
}

describe('起動画面の選び方', () => {
	const root = window.document.documentElement;

	afterEach(() => {
		for (const key of ['miux:mechSplash', 'colorScheme']) window.localStorage.removeItem(key);
		delete root.dataset.mechSplash;
		delete root.dataset.colorScheme;
		root.style.removeProperty('color-scheme');
		window.onerror = null;
		window.onunhandledrejection = null;
	});

	test('選んでいなければ、何も付けない（設計図になる）', () => {
		runBoot();
		expect([root.hasAttribute('data-mech-splash'), root.hasAttribute('data-color-scheme')]).toEqual([false, false]);
	});

	test.each([['gears', 'gears'], ['draft', undefined], ['', undefined]])('保存した値が「%s」のとき、data-mech-splash は %s', (saved, expected) => {
		window.localStorage.setItem('miux:mechSplash', saved);
		runBoot();
		expect(root.dataset.mechSplash).toBe(expected);
	});

	test.each(['dark', 'light'])('前に開いたときの明暗（%s）を、起動画面にも付ける', (scheme) => {
		window.localStorage.setItem('colorScheme', scheme);
		runBoot();
		expect(root.dataset.colorScheme).toBe(scheme);
		expect(root.style.getPropertyValue('color-scheme')).toBe(scheme);
	});
});

describe('起動に失敗したとき', () => {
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
		runBoot();
		if (kind !== 'forceError') {
			expect(window.document.getElementById('splash')).not.toBeNull();
			window.onerror!('boom');
		}
		await vi.waitFor(() => expect(window.document.getElementById('errorInfo')?.textContent).toContain(code));
		expect(window.document.getElementById('splash')).toBeNull();
		expect(window.document.querySelector('h1')).not.toBeNull();
	});
});
