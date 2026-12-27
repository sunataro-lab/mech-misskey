/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'assert';
import * as mfm from 'mfm-js';
import { beforeAll, describe, test } from 'vitest';
import { Test } from '@nestjs/testing';

import { CoreModule } from '@/core/CoreModule.js';
import { MfmService } from '@/core/MfmService.js';
import { GlobalModule } from '@/GlobalModule.js';
import {factory} from "typescript";

describe('MfmService', () => {
	let mfmService: MfmService;

	beforeAll(async () => {
		const app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
		}).compile();
		mfmService = app.get<MfmService>(MfmService);
	});

	describe('toHtml', () => {
		test('br', () => {
			const input = 'foo\nbar\nbaz';
			const output = 'foo<br />bar<br />baz';
			assert.equal(mfmService.toHtml(mfm.parse(input)), output);
		});

		test('br alt', () => {
			const input = 'foo\r\nbar\rbaz';
			const output = 'foo<br />bar<br />baz';
			assert.equal(mfmService.toHtml(mfm.parse(input)), output);
		});

		test('Do not generate unnecessary span', () => {
			const input = 'foo $[tada bar]';
			const output = 'foo <i>bar</i>';
			assert.equal(mfmService.toHtml(mfm.parse(input)), output);
		});

		test('escape', () => {
			const input = '```\n<p>Hello, world!</p>\n```';
			const output = '<pre><code>&lt;p&gt;Hello, world!&lt;/p&gt;</code></pre>';
			assert.equal(mfmService.toHtml(mfm.parse(input)), output);
		});

		// Mech-Misskey
		test('TeX の $…$ / $$…$$ は式の原文を code で', () => {
			assert.equal(mfmService.toHtml(mfm.parse('式 $a<b$ です')), '式 <code>a&lt;b</code> です');
			assert.equal(mfmService.toHtml(mfm.parse('$$x$$')), '<pre><code>x</code></pre>');
		});

		test('naca は「NACA 2412」の文字', () => {
			assert.equal(mfmService.toHtml(mfm.parse('翼型 $[naca 2412]')), '翼型 NACA 2412');
			assert.equal(mfmService.toHtml(mfm.parse('$[naca 2012]')), '<i>2012</i>');
		});

		test('countdown は time 要素', () => {
			assert.equal(
				mfmService.toHtml(mfm.parse('$[countdown 2026-12-10T21:00+09:00]')),
				'<time datetime="2026-12-10T12:00:00.000Z">2026-12-10T12:00:00.000Z</time>',
			);
			assert.equal(mfmService.toHtml(mfm.parse('$[countdown 2026-12-10T21:00]')), '<i>2026-12-10T21:00</i>');
			// 暦に無い日は読まない
			assert.equal(mfmService.toHtml(mfm.parse('$[countdown 2026-02-31T21:00+09:00]')), '<i>2026-02-31T21:00+09:00</i>');
		});

		test('linkage は書いた長さの文字のまま（ほかの関数と同じ扱い）', () => {
			assert.equal(
				mfmService.toHtml(mfm.parse('$[linkage ground=100 crank=40 coupler=120 rocker=80]')),
				'<i>ground=100 crank=40 coupler=120 rocker=80</i>',
			);
		});

		test('bode / step / pid は伝達関数の文字のまま', () => {
			assert.equal(mfmService.toHtml(mfm.parse('$[bode (s+1)/(s^2+2s+10)]')), '<i>(s+1)/(s^2+2s+10)</i>');
			assert.equal(mfmService.toHtml(mfm.parse('$[step 10/(s^2+2s+10)]')), '<i>10/(s^2+2s+10)</i>');
			assert.equal(mfmService.toHtml(mfm.parse('$[pid 1/(s(s+1)) kp=2]')), '<i>1/(s(s+1)) kp=2</i>');
		});

		test('windtunnel は書いた翼型と迎角の文字のまま（ほかの関数と同じ扱い）', () => {
			assert.equal(mfmService.toHtml(mfm.parse('$[windtunnel 2412 aoa=4]')), '<i>2412 aoa=4</i>');
		});
	});

	describe('fromHtml', () => {
		test('p', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a</p><p>b</p>'), 'a\n\nb');
		});

		test('block element', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<div>a</div><div>b</div>'), 'a\nb');
		});

		test('inline element', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<ul><li>a</li><li>b</li></ul>'), 'a\nb');
		});

		test('block code', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<pre><code>a\nb</code></pre>'), '```\na\nb\n```');
		});

		test('inline code', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<code>a</code>'), '`a`');
		});

		test('quote', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<blockquote>a\nb</blockquote>'), '> a\n> b');
		});

		test('br', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>abc<br><br/>d</p>'), 'abc\n\nd');
		});

		test('link with different text', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a href="https://example.com/b">c</a> d</p>'), 'a [c](https://example.com/b) d');
		});

		test('link with different text, but not encoded', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a href="https://example.com/ä">c</a> d</p>'), 'a [c](<https://example.com/ä>) d');
		});

		test('link with same text', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a href="https://example.com/b">https://example.com/b</a> d</p>'), 'a https://example.com/b d');
		});

		test('link with same text, but not encoded', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a href="https://example.com/ä">https://example.com/ä</a> d</p>'), 'a <https://example.com/ä> d');
		});

		test('link with no url', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a href="b">c</a> d</p>'), 'a [c](b) d');
		});

		test('link without href', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a>c</a> d</p>'), 'a c d');
		});

		test('link without text', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a href="https://example.com/b"></a> d</p>'), 'a https://example.com/b d');
		});

		test('link without both', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a></a> d</p>'), 'a  d');
		});

		test('ruby', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <ruby>Misskey<rp>(</rp><rt>ミスキー</rt><rp>)</rp></ruby> b</p>'), 'a $[ruby Misskey ミスキー] b');
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <ruby>Misskey<rp>(</rp><rt>ミスキー</rt><rp>)</rp>Misskey<rp>(</rp><rt>ミスキー</rt><rp>)</rp></ruby> b</p>'), 'a $[ruby Misskey ミスキー]$[ruby Misskey ミスキー] b');
		});

		test('ruby with spaces', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <ruby>Miss key<rp>(</rp><rt>ミスキー</rt><rp>)</rp> b</ruby> c</p>'), 'a Miss key(ミスキー) b c');
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <ruby>Misskey<rp>(</rp><rt>ミス キー</rt><rp>)</rp> b</ruby> c</p>'), 'a Misskey(ミス キー) b c');
			assert.deepStrictEqual(
				mfmService.fromHtml('<p>a <ruby>Misskey<rp>(</rp><rt>ミスキー</rt><rp>)</rp>Misskey<rp>(</rp><rt>ミス キー</rt><rp>)</rp>Misskey<rp>(</rp><rt>ミスキー</rt><rp>)</rp></ruby> b</p>'),
				'a Misskey(ミスキー)Misskey(ミス キー)Misskey(ミスキー) b',
			);
		});

		test('ruby with other inline tags', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <ruby><strong>Misskey</strong><rp>(</rp><rt>ミスキー</rt><rp>)</rp> b</ruby> c</p>'), 'a **Misskey**(ミスキー) b c');
		});

		test('ruby with tags in rt', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <ruby>Misskey<rp>(</rp><rt><b>ミスキー</b></rt><rp>)</rp></ruby> b</p>'), 'a Misskey(**ミスキー**) b');
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <ruby>Miss<rt><ruby>key<rt>キー</rt></ruby></rt></ruby> b</p>'), 'a Miss$[ruby key キー] b');
			assert.deepStrictEqual(mfmService.fromHtml('<ruby>作者<rp>(</rp><rt><a href="/users/alice">@alice</a></rt><rp>)</rp></ruby>'), '作者(@alice)');
		});

		test('mention', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a href="https://example.com/@user" class="u-url mention">@user</a> d</p>'), 'a @user@example.com d');
		});

		test('hashtag', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <a href="https://example.com/tags/a">#a</a> d</p>', { hashtagNames: ['#a'] }), 'a #a d');
		});

		test('quote-like but misskey does not recognize', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p class="quote-inline">RE: <a href="https://example.com/notes/id">https://example.com/notes/id</a></p><p>Note Content</p>', { hasQuote: false }), 'RE: https://example.com/notes/id\n\nNote Content');
		});

		test('quote that misskey recognizes', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<p class="quote-inline">RE: <a href="https://example.com/notes/id">https://example.com/notes/id</a></p><p>Note Content</p>', { hasQuote: true }), 'Note Content');
		});

		test('quote (real mastodon toot)', () => {
			// mastodon quotes their toot https://mstdn.virtecam.net/@YTJVDCM/117512986116956890
			assert.deepStrictEqual(mfmService.fromHtml('<p class="quote-inline">RE: <a href="https://mstdn.virtecam.net/@YTJVDCM/117512985585506708" target="_blank" rel="nofollow noopener" translate="no"><span class="invisible">https://</span><span class="ellipsis">mstdn.virtecam.net/@YTJVDCM/11</span><span class="invisible">7512985585506708</span></a></p><p>ここに引用先を挿入</p>', { hasQuote: true }), 'ここに引用先を挿入');
		});

		test('malformed html', () => {
			// ブラウザと同じく、壊れた HTML も解釈する
			assert.deepStrictEqual(mfmService.fromHtml('<p><A HREF="https://example.com/b">c</A></p>'), '[c](https://example.com/b)');
			assert.deepStrictEqual(mfmService.fromHtml('<p>a</br>b</p>'), 'a\nb');
			assert.deepStrictEqual(mfmService.fromHtml('<p>a<!-- c -->b<![CDATA[x]]>c</p>'), 'abc');
			assert.deepStrictEqual(mfmService.fromHtml('<p>a <!-- b <b>c</b></p>'), 'a');
		});

		test('pre without code', () => {
			assert.deepStrictEqual(mfmService.fromHtml('<pre>a <b>b</b> &lt;c&gt;</pre>'), 'a **b** <c>');
			// エスケープされた <code> は文字列として扱う
			assert.deepStrictEqual(mfmService.fromHtml('<pre>&lt;code&gt;a&lt;/code&gt;</pre>'), '<code>a</code>');
		});
	});
});
