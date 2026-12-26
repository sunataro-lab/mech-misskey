/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 目録の見本を全部、ノートと同じ入口（MkMfm）で実際に描く。
// 部品の初めの読み込みの誤り（宣言の前に触れるなど）と、図の中のボタンやリンクの Enter がノートに届く誤りを、部品ごとの試験が無くても見つける

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkMfm from '@/components/global/MkMfm.js';
import { i18n } from '@/i18n.js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';

const global = { directives, components };

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('目録の見本を描く', () => {
	test('どの見本も警告や誤りなしに描け、中のボタンとリンクの Enter は外に届かない', async () => {
		// 見えたとすぐ知らせる（見えてから計算する部品も動かす）
		vi.stubGlobal('IntersectionObserver', class {
			constructor(private cb: (entries: { isIntersecting: boolean; target: Element }[]) => void) {}
			observe(target: Element) { window.setTimeout(() => this.cb([{ isIntersecting: true, target }]), 0); }
			unobserve() {}
			disconnect() {}
		});
		let current = '';
		const problems: string[] = [];
		const note = (...args: unknown[]) => {
			const text = args.map(a => a instanceof Error ? a.message : String(a)).join(' ');
			if (/Vue warn|Unhandled error|Cannot access|is not a function|is not defined|undefined/.test(text)) problems.push(`${current}: ${text.slice(0, 200)}`);
		};
		vi.spyOn(console, 'warn').mockImplementation(note);
		vi.spyOn(console, 'error').mockImplementation(note);

		const shown = MFM_CATALOG.map(({ name, example }) => {
			current = name;
			return { name, container: render(MkMfm, { global, props: { text: `a ${example} b` } }).container };
		});
		current = '(描いたあと)';
		// 部品は使うときに読み込むので、どれも原文のままの字でなくなるまで待つ
		await vi.waitFor(() => {
			const blank = shown.filter(({ container }) => container.querySelector('svg, canvas, button, [role]') == null && (container.textContent ?? '').trim().length <= 4);
			expect(blank.map(x => x.name)).toEqual([]);
		}, { timeout: 60_000, interval: 200 });
		await new Promise(resolve => window.setTimeout(resolve, 1000));

		const leaked: string[] = [];
		let buttons = 0;
		for (const { name, container } of shown) {
			// 見本は読める（書いたままの字に戻っていない）
			if ((container.textContent ?? '').includes(`$[${name}`)) problems.push(`${name}: 原文のまま`);
			if ((container.textContent ?? '').includes(i18n.ts.cannotLoad) || container.querySelector('[aria-busy]') != null) problems.push(`${name}: 部品を読めていない`);
			let reached = false;
			container.addEventListener('keydown', () => { reached = true; });
			for (const b of container.querySelectorAll('button, a[href], [role=slider], [role=application]')) {
				buttons++;
				reached = false;
				b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
				if (reached) leaked.push(`${name}: ${b.textContent?.trim() || b.getAttribute('aria-label')}`);
			}
		}
		expect(problems).toEqual([]);
		expect(leaked).toEqual([]);
		expect(buttons).toBeGreaterThan(20);
	}, 120_000);
});
