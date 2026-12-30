/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	createTtyBlock, formatTtyAgo, formatTtyDate, getTtyCharWidth, mfmToTtySpans, parseTtyWidth, renderTtyPage, stripTtyControls, toTtyLine,
	TTY_BODY_MAX_CHARS, TTY_BODY_MAX_LINES, TTY_DECORATION_FNS,
} from '@/server/web/mech-tty-text.js';
import { MechTtyBusyError, MechTtyPageCache } from '@/server/web/MechTtyPageCache.js';

/** 出してよい色の列 */
const ALLOWED_SGR = /\x1b\[(?:0|1|2|1;36|3[2356])m/g;

const render = (text: string, options: { width?: number; color?: boolean; maxChars?: number; maxLines?: number; indent?: number } = {}) =>
	renderTtyPage([createTtyBlock(mfmToTtySpans(text), options)], { width: options.width ?? 80, color: options.color ?? false }).replace(/\n$/, '');
const plain = (text: string, options: { width: number; indent?: number }) =>
	renderTtyPage([createTtyBlock([{ text, style: 'text' }], options)], { width: options.width, color: false }).replace(/\n$/, '');
const widthOf = (line: string) => Array.from(line).reduce((sum, char) => sum + getTtyCharWidth(char), 0);

describe('制御文字', () => {
	test.each([
		['ESC で始まる色と画面の消去', 'a\x1b[31mb\x1b[2Jc', 'a[31mb[2Jc'],
		['OSC (題名・リンク)', 'a\x1b]0;title\x07b\x1b]8;;http://x.example\x1b\\c', 'a]0;titleb]8;;http://x.example\\c'],
		['8 ビットの CSI と OSC', 'a\x9b31mb\x9d0;t\x9cc', 'a31mb0;tc'],
		['ベル・後退・DEL・NUL', 'a\x07b\x08c\x7fd\x00e', 'abcde'],
		['改行ではない縦の移動', 'a\x0bb\x0cc\x85d', 'abcd'],
		['行と段落の区切り', 'a\u2028b\u2029c', 'abc'],
		['文字の向き', 'a\u202eb\u202cc\u2066d\u2069e\u200ff\u061cg', 'abcdefg'],
		['ゼロ幅と目に見えない文字', 'a\u200bb\u200cc\u200dd\u2060e\ufefff\u00adg\u3164h', 'abcdefgh'],
		['タグ文字', 'a\u{e0001}\u{e0041}\u{e007f}b', 'ab'],
		['対になっていないサロゲート', 'a\ud83db\udc4dc', 'abc'],
		['文字ではない符号位置', 'a\uffffb\ufffec', 'abc'],
		['異体字セレクタ', '葛\u{e0100}城 \u2764\ufe0f', '葛城 \u2764'],
		['ZWJ でつないだ絵文字は並べる', '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', '\u{1f468}\u{1f469}\u{1f467}'],
	])('%s', (_, input, expected) => {
		expect(stripTtyControls(input)).toBe(expected);
	});

	test('改行は LF にそろえ、タブは空白にする', () => {
		expect(stripTtyControls('a\r\nb\rc\nd\te')).toBe('a\nb\nc\nd    e');
	});

	test('1 行のものには改行を残さず、長ければ切る', () => {
		expect(toTtyLine('a\nb\r\nc', 10)).toBe('a b c');
		expect(toTtyLine('あいうえお', 5)).toBe('あいうえお');
		expect(toTtyLine('あいうえおか', 5)).toBe('あいうえ…');
	});

	test('重ねる記号は 1 字に 2 個まで。段落をまたいでも数える', () => {
		expect(render(`a${'\u0301'.repeat(2)}`)).toBe('a\u0301\u0301');
		expect(render(`a${'\u0301'.repeat(30)}b`)).toBe('a\u0301\u0301b');
		expect(render(`<b>a${'\u0301'.repeat(2)}</b>${'\u0302'.repeat(5)}b`)).toBe('a\u0301\u0301b');
	});

	test('付く相手の無い記号は除く', () => {
		expect(render('\u0301a\n\u0301b')).toBe('a\nb');
	});

	test('符号化したリンクと文字参照は、もとの文字のまま', () => {
		const output = render('https://example.com/%1b%5B31m?q=%c2%9b &#27;31m &#x9b; [a](https://example.com/%1b)');
		expect(output).toContain('https://example.com/%1b%5B31m?q=%c2%9b');
		expect(output).toContain('&#27;31m &#x9b;');
		expect(output).toMatch(/a\s<https:\/\/example\.com\/%1b>/);
		expect(output).not.toMatch(/[\x1b\x9b]/);
	});

	test('MFM のどこに制御文字を入れても、ESC は決めた形だけ', () => {
		const evil = '\x1b]0;x\x07\x1b[2J\x9b1m\u202e';
		const texts = [
			evil, `<b>${evil}</b>`, `<i>${evil}</i>`, `~~${evil}~~`, `<small>${evil}</small>`, `<center>${evil}</center>`, `<plain>${evil}</plain>`,
			`\`${evil}\``, `\`\`\`\n${evil}\n\`\`\``, `> ${evil}`, `$a${evil}b$`, `$$${evil}$$`, `\\begin{align}${evil}\\end{align}`,
			`#a${evil}`, `@a${evil}@b.example`, `:a${evil}:`, `[${evil}](https://a.example/${evil})`, `https://a.example/${evil}`, `<https://a.example/${evil}>`,
			`$[x2 ${evil}]`, `$[beam ${evil}]`, `$[ruby a${evil} b${evil}]`, `$[unixtime ${evil}]`, `$[blur ${evil}]`, `${evil} 検索`,
		];
		for (const text of [...texts, texts.join('\n')]) {
			const output = render(text, { color: true });
			const rest = output.replace(ALLOWED_SGR, '');
			// eslint-disable-next-line no-control-regex
			expect(rest).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
			expect(render(text)).toBe(rest);
		}
	});
});

describe('MFM を文字にする', () => {
	test.each([
		['飾りは中の文字だけ', '**a** <i>b</i> $[x2 $[fg.color=f00 c]] $[tada.speed=1s d]', 'a b c d'],
		['取り消し線は記号を残す', '~~a~~', '~~a~~'],
		['ぼかしは伏せる', 'a $[blur secret] b', 'a ［ぼかし: ブラウザで見る］ b'],
		['飾りの中のぼかしも伏せる', '$[x2 **$[blur secret]**] [$[blur secret]](https://a.example)', '［ぼかし: ブラウザで見る］ ［ぼかし: ブラウザで見る］ <https://a.example>'],
		['引用の中のぼかしも伏せる', '> $[blur secret]\n> b', '> ［ぼかし: ブラウザで見る］\n> b'],
		['ふりがなの中のぼかしも伏せる', '$[ruby $[blur secret] よみ]', '［ぼかし: ブラウザで見る］（よみ）'],
		['独自の MFM は名前だけ', '$[beam L=1,P=100] $[circuit R1 1k]', '［beam: ブラウザで見る］ ［circuit: ブラウザで見る］'],
		['知らない MFM も名前だけ', '$[nosuch $[blur secret] x]', '［nosuch: ブラウザで見る］'],
		['ふりがな', '$[ruby 応力 おうりょく]', '応力（おうりょく）'],
		['時刻', '$[unixtime 0]', '1970-01-01 00:00 UTC'],
		['数式は TeX のまま', '$E=mc^2$ \\(a\\)', '$E=mc^2$ $a$'],
		['絵文字', ':misskey: 👍', ':misskey: 👍'],
		['メンションとハッシュタグ', '@a@b.example #tag', '@a@b.example #tag'],
	])('%s', (_, input, expected) => {
		expect(render(input)).toBe(expected);
	});

	test('時刻にならない unixtime でも落ちない', () => {
		expect(render('$[unixtime abc] $[unixtime 99999999999999999]')).toBe('abc 99999999999999999');
	});

	test('コードは行と字下げを保つ', () => {
		expect(render('a\n```\nif (x) {\n\ty();\n}\n```\nb')).toBe('a\nif (x) {\n    y();\n}\nb');
	});

	test('飾りの MFM の一覧は、画面の側の一覧と食い違わない', () => {
		const source = fs.readFileSync(new URL('../../../../../frontend-shared/js/const.ts', import.meta.url), 'utf8');
		const tags = [.../MFM_TAGS = \[([^\]]*)\]/.exec(source)![1].matchAll(/'(\w+)'/g)].map(m => m[1]);
		// 独自の MFM は、本家の名前のあとに並んでいる
		const upstream = tags.slice(0, tags.indexOf('naca'));
		const mech = tags.slice(tags.indexOf('naca'));
		expect(upstream.length).toBeGreaterThan(20);
		const others = ['blur', 'ruby', 'unixtime'];
		for (const name of upstream) expect(TTY_DECORATION_FNS.has(name) || others.includes(name), name).toBe(true);
		for (const name of mech) expect(render(`$[${name} secret]`)).toBe(`［${name}: ブラウザで見る］`);
	});
});

describe('切る・折り返す', () => {
	test.each([
		['a', 1], ['é', 1], ['ｱ', 1], ['あ', 2], ['漢', 2], ['Ａ', 2], ['。', 2], ['ー', 2], ['가', 2], ['𠮷', 2], ['👍', 2], ['⌚', 2], ['…', 1], ['\u0301', 0], ['\u3099', 0],
	] as const)('%s は %i マス', (char, width) => {
		expect(getTtyCharWidth(char)).toBe(width);
	});

	test('全角は 2 マスと数えて折り返す', () => {
		expect(plain('あ'.repeat(31), { width: 60 })).toBe(`${'あ'.repeat(30)}\nあ`);
		// 残り 1 マスには全角を入れない
		expect(plain(`a${'あ'.repeat(30)}`, { width: 60 })).toBe(`a${'あ'.repeat(29)}\nあ`);
	});

	test('半角の語は途中で切らない。幅より長い語は切る', () => {
		expect(plain(`${'a'.repeat(50)} ${'b'.repeat(20)}`, { width: 60 })).toBe(`${'a'.repeat(50)}\n${'b'.repeat(20)}`);
		expect(plain('a'.repeat(130), { width: 60 })).toBe(`${'a'.repeat(60)}\n${'a'.repeat(60)}\n${'a'.repeat(10)}`);
		expect(plain(`  ${'a'.repeat(60)}`, { width: 60 })).toBe(`  ${'a'.repeat(58)}\naa`);
	});

	test('字下げを含めて幅に収まる', () => {
		const text = 'ASTM D3039 の引張試験、CFRP (T800S/epoxy) 👍 https://example.com/a/very/long/path?query=value '.repeat(6);
		for (const width of [60, 61, 80, 119, 120]) {
			const lines = plain(text, { width, indent: 2 }).split('\n');
			expect(lines.length).toBeGreaterThan(1);
			for (const line of lines) {
				expect(line.startsWith('  ')).toBe(true);
				expect(widthOf(line)).toBeLessThanOrEqual(width);
			}
			expect(lines.map(line => line.slice(2)).join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''));
		}
	});

	test('旗の 2 字の間では折り返さない', () => {
		expect(plain(`${'a'.repeat(59)}🇯🇵`, { width: 60 })).toBe(`${'a'.repeat(59)}\n🇯🇵`);
	});

	test('空行は続けて 1 行まで、前後の空行は出さない', () => {
		expect(plain('\n\na\n\n\n\n\nb\nc\n\n', { width: 60 })).toBe('a\n\nb\nc');
	});

	test('字数の上限の前後', () => {
		const options = { maxChars: TTY_BODY_MAX_CHARS, width: 120 };
		expect(render('あ'.repeat(500), options)).not.toContain('続きはブラウザで');
		const over = render('あ'.repeat(501), options);
		expect(over.match(/あ/g)).toHaveLength(500);
		expect(over.split('\n').at(-1)).toBe('… 続きはブラウザで');
	});

	test('行数の上限の前後。折り返したあとの行で数える', () => {
		const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join('\n');
		expect(render(lines(12), { maxLines: TTY_BODY_MAX_LINES }).split('\n')).toHaveLength(12);
		const over = render(lines(13), { maxLines: TTY_BODY_MAX_LINES }).split('\n');
		expect(over).toHaveLength(13);
		expect(over.slice(-2)).toEqual(['l11', '… 続きはブラウザで']);
		// 400 字の全角は、幅 60 で 14 行、幅 120 で 7 行
		expect(render('あ'.repeat(400), { maxLines: 12, width: 60 })).toContain('続きはブラウザで');
		expect(render('あ'.repeat(400), { maxLines: 12, width: 120 })).not.toContain('続きはブラウザで');
	});

	test('上限の字をまたぐぼかしの中身は、出ない', () => {
		for (const before of [480, 490, 495, 499, 500]) {
			const output = render(`${'あ'.repeat(before)}$[blur ${'秘'.repeat(100)}]`, { maxChars: 500 });
			expect(output).not.toContain('秘');
			expect(output).not.toContain('$[');
		}
	});

	test('色は切ったあとに付け、行ごとに閉じる', () => {
		const output = render(`<b>${'あ'.repeat(600)}</b>`, { maxChars: 500, color: true });
		const lines = output.split('\n');
		expect(lines).toHaveLength(14);
		for (const line of lines) expect(line).toMatch(/^\x1b\[(?:1|33)m[^\x1b]+\x1b\[0m$/);
		expect(output.replace(ALLOWED_SGR, '')).toBe(render(`<b>${'あ'.repeat(600)}</b>`, { maxChars: 500 }));
	});

	test.each([
		[undefined, 80], ['', 80], ['abc', 80], ['-5', 80], ['1e9', 80], ['80.5', 80], [['70', '90'], 80],
		['59', 60], ['0', 60], ['60', 60], ['61', 61], ['120', 120], ['121', 120], ['999999999', 120],
	])('?w=%s は幅 %i', (value, expected) => {
		expect(parseTtyWidth(value)).toBe(expected);
	});
});

describe('時刻', () => {
	const now = Date.UTC(2026, 11, 30, 12, 0, 0);
	test.each([
		[-5, 'たった今'], [9, 'たった今'], [10, '10秒前'], [59, '59秒前'], [60, '1分前'], [3599, '59分前'], [3600, '1時間前'], [86399, '23時間前'],
		[86400, '1日前'], [86400 * 7 - 1, '6日前'], [86400 * 7, '2026-12-23 12:00 UTC'],
	])('%i 秒前は %s', (sec, expected) => {
		expect(formatTtyAgo(new Date(now - sec * 1000), now)).toBe(expected);
	});

	test('日付', () => {
		expect(formatTtyDate(new Date(now))).toBe('2026-12-30 12:00 UTC');
	});
});

describe('MechTtyPageCache', () => {
	const create = (maxPages = 3, maxBuilding = 2, maxTotalSize = 1000) => new MechTtyPageCache<string>({ lifetime: 30_000, maxPages, maxBuilding, sizeOf: x => x.length, maxTotalSize });
	const deferred = () => {
		let resolve!: (value: string | null) => void;
		let reject!: (err: Error) => void;
		const promise = new Promise<string | null>((res, rej) => { resolve = res; reject = rej; });
		return { promise, resolve, reject };
	};

	beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
	afterEach(() => { vi.useRealTimers(); });

	test('30 秒のあいだ使い回す。作り始めた時刻から数える', async () => {
		const cache = create();
		const build = vi.fn(async () => {
			vi.setSystemTime(Date.now() + 10_000);
			return 'x';
		});
		await cache.get('a', build);
		vi.setSystemTime(Date.now() + 19_999);
		expect(await cache.get('a', build)).toBe('x');
		expect(build).toHaveBeenCalledTimes(1);
		vi.setSystemTime(Date.now() + 1);
		await cache.get('a', build);
		expect(build).toHaveBeenCalledTimes(2);
	});

	test('同じ中身を作っている間は 1 つにまとめる', async () => {
		const cache = create();
		const d = deferred();
		const build = vi.fn(() => d.promise);
		const results = Array.from({ length: 10 }, () => cache.get('a', build));
		d.resolve('x');
		expect(await Promise.all(results)).toEqual(Array(10).fill('x'));
		expect(build).toHaveBeenCalledTimes(1);
	});

	test('違う中身を同時に作る数を絞る。空いたらまた作れる', async () => {
		const cache = create(3, 2);
		const a = deferred();
		const b = deferred();
		const pa = cache.get('a', () => a.promise);
		const pb = cache.get('b', () => b.promise);
		await expect(cache.get('c', async () => 'c')).rejects.toThrow(MechTtyBusyError);
		// 作っている途中のものは、いっぱいでも待てる
		const pa2 = cache.get('a', () => a.promise);
		a.resolve('a');
		expect(await pa).toBe('a');
		expect(await pa2).toBe('a');
		expect(await cache.get('c', async () => 'c')).toBe('c');
		b.reject(new Error('failed'));
		await expect(pb).rejects.toThrow('failed');
	});

	test('失敗は残さず、枠も空く', async () => {
		const cache = create(3, 1);
		await expect(cache.get('a', async () => { throw new Error('failed'); })).rejects.toThrow('failed');
		await expect(cache.get('a', () => { throw new Error('failed'); })).rejects.toThrow('failed');
		expect(await cache.get('a', async () => 'x')).toBe('x');
	});

	test('見つからなかったものは残さず、あるものを追い出さない', async () => {
		const cache = create();
		await cache.get('a', async () => 'x');
		for (let i = 0; i < 10; i++) expect(await cache.get(`none${i}`, async () => null)).toBeNull();
		expect(cache.size).toBe(1);
		const build = vi.fn(async () => 'y');
		expect(await cache.get('a', build)).toBe('x');
		expect(build).not.toHaveBeenCalled();
	});

	test('数の上限を超えたら、しばらく使っていないものから捨てる', async () => {
		const cache = create(3);
		for (const key of ['a', 'b', 'c']) await cache.get(key, async () => key);
		await cache.get('a', async () => 'new');
		await cache.get('d', async () => 'd');
		expect(cache.size).toBe(3);
		expect(await cache.get('a', async () => 'new')).toBe('a');
		expect(await cache.get('b', async () => 'new')).toBe('new');
	});

	describe('大きさの合計の上限', () => {
		const text = (length: number) => async () => 'x'.repeat(length);
		const has = (cache: MechTtyPageCache<string>, key: string) => cache['pages'].has(key);

		test('ちょうどまでは残し、超えたら、しばらく使っていないものから捨てる', async () => {
			const cache = create(10, 2, 100);
			await cache.get('a', text(40));
			await cache.get('b', text(30));
			await cache.get('c', text(30));
			expect(cache.size).toBe(3);
			// 使ったものは後ろに回る。b だけを捨てれば、ちょうど 100 に収まる
			await cache.get('a', text(1));
			await cache.get('d', text(30));
			expect(['a', 'b', 'c', 'd'].map(key => has(cache, key))).toEqual([true, false, true, true]);
			// 1 つでは足りなければ、続けて捨てる
			await cache.get('e', text(31));
			expect(['a', 'c', 'd', 'e'].map(key => has(cache, key))).toEqual([false, false, true, true]);
		});

		test('1 つで上限を超えるものは、返すだけで残さず、ほかも捨てない', async () => {
			const cache = create(10, 2, 100);
			await cache.get('a', text(100));
			expect(await cache.get('b', text(101))).toHaveLength(101);
			expect(['a', 'b'].map(key => has(cache, key))).toEqual([true, false]);
		});

		test('期限の過ぎたものを作り直しても、二重に数えない', async () => {
			const cache = create(10, 2, 100);
			await cache.get('a', text(50));
			for (let i = 0; i < 3; i++) {
				vi.setSystemTime(Date.now() + 30_000);
				await cache.get('b', text(50));
			}
			expect(['a', 'b'].map(key => has(cache, key))).toEqual([true, true]);
		});

		test('同時に作っても、合計は上限を超えない', async () => {
			const cache = create(100, 50, 100);
			await Promise.all(Array.from({ length: 50 }, (_, i) => cache.get(`k${i}`, text(30))));
			expect(cache.size).toBe(3);
		});
	});
});
