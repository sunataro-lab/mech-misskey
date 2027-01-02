/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 続けて投稿の分け方: 構文の途中で切れないこと、つなぐと元に戻ること、長さと行数

import { describe, expect, test } from 'vitest';
import * as mfm from 'mfm-js';
import { OPEN_LINES, findSpans, isFolded, joinThread, splitThread, threadNoteText } from '@/utility/mech-thread-split.js';
import type { SplitOptions } from '@/utility/mech-thread-split.js';

const split = (text: string, options: Partial<SplitOptions> = {}) => splitThread(text, { size: 500, numbered: false, tags: null, hasCw: true, max: 1000, ...options })!;
/** 空白と、区切りの行を除いた中身 */
const bare = (text: string) => text.replace(/^---[ \t]*$/gm, '').replace(/\s/g, '');
const squash = (text: string) => text.replace(/\s/g, '');
/** 文字でないノードの並び */
const nodes = (text: string) => mfm.parse(text).filter(n => n.type !== 'text').map(n => squash(JSON.stringify(n)));
const sentence = (n: number) => `${'あ'.repeat(n - 1)}。`;

describe('構文木のノードの場所', () => {
	test.each([
		['a **b** c', ['**b**']],
		['a <b>b</b> c', ['<b>b</b>']],
		['<i>x</i> *y* _z_ __w__', ['<i>x</i>', '*y*', '_z_', '__w__']],
		['\\$5 と $x$、$$\ny\n$$ と \\(z\\)', ['$x$', '$$\ny\n$$', '\\(z\\)']],
		['a\n\\[\nx\n\\]\nb', ['\\[\nx\n\\]']],
		['a\n```js\nx\n---\n```\nb `c`', ['```js\nx\n---\n```', '`c`']],
		['a\n> b\n>c\n\nd', ['> b\n>c']],
		['$[x2.a=1,a=2 $[spin b] [c]] d', ['$[x2.a=1,a=2 $[spin b] [c]']],
		['[a **b**](<https://x.example/(y)>) https://a.example/b. 終', ['[a **b**](<https://x.example/(y)>)', 'https://a.example/b']],
		['@a@b.example #タグ :emoji: 👨‍👩‍👧 x', ['@a@b.example', '#タグ', ':emoji:', '👨‍👩‍👧']],
		['<center>a</center>\n<plain>**b**</plain>', ['<center>a</center>', '<plain>**b**</plain>']],
		['a\nMFM 検索\nb', ['MFM 検索']],
		['\\begin{align}\nx\n\\end{align}', ['\\begin{align}\nx\n\\end{align}']],
	])('%j', (text, expected) => {
		expect(findSpans(text).map(s => text.slice(s.start, s.end))).toEqual(expected);
	});
});

describe('切れ目の順番', () => {
	test('収まるなら分けない。前後の空白は落とす', () => {
		expect(split(' \n a\n\nb \n')).toEqual(['a\n\nb']);
		expect(split(' \n\u3000')).toEqual([]);
	});

	test('「---」だけの行は、短くても必ず分け、本文から消す', () => {
		expect(split('a\n---\nb\n\n--- \n\nc\n----\n--- d\n---')).toEqual(['a', 'b', 'c\n----\n--- d']);
		expect(split('a\r\n---\r\nb')).toEqual(['a', 'b']);
		expect(split('---\n---\n')).toEqual([]);
	});

	test('コード・数式・MFM の中の「---」は区切りにしない', () => {
		for (const text of ['```\na\n---\nb\n```', '$$\na\n---\nb\n$$', '$[x2 a\n---\nb]', '<center>a\n---\nb</center>']) expect(split(text)).toEqual([text]);
	});

	test('段落 → 行 → 文の終わり → 読点 → 空白', () => {
		const [a, b] = [sentence(200), sentence(200)];
		expect(split(`${a}${a}\n${b}\n\n${b}`, { size: 650 })).toEqual([`${a}${a}\n${b}`, b]);
		expect(split(`${a}\n${a}${b}`, { size: 500 })).toEqual([a, a + b]);
		expect(split(`${a}${'い'.repeat(199)}、${b}`, { size: 500 })).toEqual([a, `${'い'.repeat(199)}、${b}`]);
		expect(split(`${'い'.repeat(299)}、${'い'.repeat(299)}`, { size: 500 })).toEqual([`${'い'.repeat(299)}、`, 'い'.repeat(299)]);
		expect(split(`${'abcd '.repeat(150)}`, { size: 300 })).toEqual(['abcd '.repeat(60).trim(), 'abcd '.repeat(60).trim(), 'abcd '.repeat(30).trim()]);
	});

	test('小数点・URL の点・「？」のあとのかっこでは、文の終わりと見ない', () => {
		const head = 'あ'.repeat(290);
		expect(split(`${head} 3.14159265358979`, { size: 300 })).toEqual([head, '3.14159265358979']);
		expect(split(`${'あ'.repeat(200)}「いい？」${'い'.repeat(200)}`, { size: 300 })[0]).toBe(`${'あ'.repeat(200)}「いい？」`);
	});

	test('切れ目の無い文は長さで切る。句読点を行の頭に置かない', () => {
		expect(split('あ'.repeat(700), { size: 300 }).map(p => p.length)).toEqual([300, 300, 100]);
		expect(split(`${'あ'.repeat(300)}ーい`, { size: 300 })).toEqual(['あ'.repeat(299), 'あーい']);
	});
});

describe('途中で切らないもの', () => {
	const long = 'x'.repeat(40);
	test.each([
		`$${long}$`, `\\(${long}\\)`, `$$\n${long}\n$$`, `\\[${long}\\]`, `\`${long}\``, `\`\`\`\n${long}\n${long}\n\`\`\``,
		`$[x2 $[spin ${long}] ${long}]`, `**${long} ${long}**`, `<b>${long}。${long}</b>`, `https://example.com/${long}?a=b,c`, `[${long}、${long}](https://example.com)`,
		`@${long}@example.com`, `#${long}`, `:${long}:`, `<plain>${long}。${long}</plain>`, `<center>${long}\n${long}</center>`,
	])('%j', atom => {
		// ブロックは行の頭から、メンションやタグは英数字の後ろに来ないように置く
		for (let lead = 240; lead <= 300; lead += 3) {
			const text = `${'あ'.repeat(lead)}\n${atom}\n${'い'.repeat(290)}`;
			const parts = split(text, { size: 300 });
			expect(parts.some(p => p.includes(atom))).toBe(true);
			expect(parts.flatMap(nodes)).toEqual(nodes(text));
			expect(bare(parts.join(''))).toBe(bare(text));
			expect(parts.every(p => p.length <= 300)).toBe(true);
		}
	});

	test('絵文字・サロゲートペア・結合文字', () => {
		for (const c of ['👨‍👩‍👧', '🇯🇵', '𠮷', 'が', '👍🏽', 'é̂']) {
			for (let lead = 290; lead < 300; lead++) {
				const parts = split('あ'.repeat(lead) + c.repeat(20), { size: 300 });
				expect(parts[0].slice(lead)).toBe(c.repeat(Math.floor((300 - lead) / c.length)));
				expect(parts.join('')).toBe('あ'.repeat(lead) + c.repeat(20));
			}
		}
	});

	test('長さを超える 3,000 字の数式は、その 1 つだけ長くする', () => {
		const math = `$$\n${'x+'.repeat(1497)}\n$$`;
		expect(math).toHaveLength(3000);
		expect(split(`${sentence(100)}\n${math}\n${sentence(100)}`)).toEqual([sentence(100), math, sentence(100)]);
	});

	test('切ったことで引用・メンション・検索・絵文字に変わる所では切らない', () => {
		for (const tail of [' > いい', 'x@bob い', 'x#tag い', '\u3000検索 いい', 'a:smile:b い', 'a > b い']) {
			for (let lead = 285; lead <= 300; lead++) {
				const text = 'あ'.repeat(lead) + tail + 'い'.repeat(50);
				const parts = split(text, { size: 300 });
				expect(parts.flatMap(nodes)).toEqual(nodes(text));
				expect(bare(parts.join(''))).toBe(bare(text));
			}
		}
	});
});

describe('長さと行数', () => {
	test('番号とハッシュタグを付けても、選んだ長さを超えない', () => {
		for (const size of [300, 500, 1000]) {
			for (const tags of [null, 'mech #misskey']) {
				const format = { numbered: true, tags };
				const parts = split(sentence(50).repeat(size / 10), { size, ...format });
				const texts = parts.map((p, i) => threadNoteText(p, i, parts.length, format));
				expect(Math.max(...texts.map(t => t.length))).toBeLessThanOrEqual(size);
				expect(Math.min(...texts.slice(0, -1).map(t => t.length))).toBeGreaterThan(size * 0.4);
			}
		}
	});

	test('注釈が無ければ、番号の行も入れて 9 行まで。注釈があるときと 1,000 字では数えない', () => {
		const text = Array.from({ length: 30 }, (_, i) => `${i}`).join('\n');
		const parts = split(text, { numbered: true, hasCw: false });
		expect(parts.map(p => p.split('\n').length)).toEqual([8, 8, 8, 6]);
		expect(parts.every((p, i) => !isFolded(threadNoteText(p, i, 4, { numbered: true, tags: null }), false))).toBe(true);
		expect(split(text, { numbered: false, hasCw: false }).map(p => p.split('\n').length)).toEqual([OPEN_LINES, 9, 9, 3]);
		expect(split(text)).toHaveLength(1);
		expect(split(text, { hasCw: false, size: 1000 })).toHaveLength(1);
	});

	test('段落で切ると 10 件を超えるなら、詰めて 10 件に収める', () => {
		const text = Array.from({ length: 14 }, () => sentence(58).repeat(5)).join('\n\n');
		expect(split(text, { size: 500 }).length).toBeGreaterThan(10);
		expect(splitThread(text, { size: 500, numbered: false, tags: null, hasCw: true })!.length).toBeLessThanOrEqual(10);
	});

	test('どう詰めても 10 件を超えるなら null', () => {
		const options = { numbered: true, tags: null, hasCw: true };
		expect(splitThread('あ'.repeat(10 * 294), { ...options, size: 300 })).toHaveLength(10);
		expect(splitThread('あ'.repeat(10 * 294 + 1), { ...options, size: 300 })).toBeNull();
		expect(splitThread('a\n---\n'.repeat(11), { ...options, size: 300 })).toBeNull();
	});

	test('折りたたみの決まりは本家と同じ', () => {
		expect(isFolded('あ'.repeat(500), false)).toBe(false);
		expect(isFolded('あ'.repeat(501), false)).toBe(true);
		expect(isFolded('\n'.repeat(8), false)).toBe(false);
		expect(isFolded('\n'.repeat(9), false)).toBe(true);
		expect(isFolded('$[x2 a]', false)).toBe(true);
		expect(isFolded('あ'.repeat(501), true)).toBe(false);
	});
});

describe('番号とハッシュタグ', () => {
	test('番号は別の行。タグはその行に続ける。1 つだけなら番号は付けない', () => {
		expect(threadNoteText('> a', 0, 5, { numbered: true, tags: null })).toBe('> a\n1/5');
		expect(threadNoteText('a', 4, 5, { numbered: true, tags: 'x' })).toBe('a\n5/5 #x');
		expect(threadNoteText('a', 0, 1, { numbered: true, tags: null })).toBe('a');
	});
	test('番号が無いとき、タグはコードや引用の行に続けない', () => {
		expect(threadNoteText('a', 0, 2, { numbered: false, tags: 'x' })).toBe('a #x');
		expect(threadNoteText('```\na\n```', 0, 2, { numbered: false, tags: 'x' })).toBe('```\na\n```\n#x');
		expect(threadNoteText('> a', 0, 2, { numbered: false, tags: 'x' })).toBe('> a\n#x');
		expect(threadNoteText('a', 0, 2, { numbered: false, tags: ' ' })).toBe('a');
	});
});

test('つないだものは、もう一度同じに分かれる', () => {
	const parts = split(`${sentence(200)}\n\n> 引用\n\n\`\`\`\nx\n\`\`\`\n${sentence(200)}${sentence(300)}`, { size: 300 });
	expect(parts.length).toBeGreaterThan(2);
	expect(split(joinThread(parts), { size: 300 })).toEqual(parts);
});

// 検索の行と、行の終わりの空白は、切れ目の空白を消すだけで読まれ方が変わることがあるので入れない
test('乱数で組んだ文でも、ノードが壊れず、つなぐと元に戻る', () => {
	let seed = 1;
	const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
	const pieces = [
		'あいうえお。', '文、', '\n', '\n\n', ' ', '\u3000', '\n---\n', 'word ', 'a', '5', '$x+1$', '\\$', '$', '**太字**', '**', '*', '_a_', '`c`', '`', '\n```\ncode\n---\n```\n', '```',
		'\n> 引用\n', '> ', '>', '\n$$\ny\n$$\n', '$$', '$[x2 a b]', '$[', ']', '[', '[l](https://example.com)', 'https://example.com/a(b)?c ', '@alice', '@', '#tag ', '#', ':smile:', ':', '😀', '👨‍👩‍👧', '𠮷',
		'<b>x</b>', '<b>', '<center>\nc\n</center>', '<plain>p</plain>', '」', '「', '！？', '\\(z\\)', '\\[', '\\begin{align}a\\end{align}',
	];
	for (let n = 0; n < 1500; n++) {
		const text = Array.from({ length: 5 + random(40) }, () => pieces[random(pieces.length)]).join('').replace(/[^\S\n]+$/gm, '').trim();
		const spans = findSpans(text);
		const found = (x: string) => findSpans(x).map(s => squash(x.slice(s.start, s.end)));
		const parts = split(text, { size: 20 + random(40) });
		expect(squash(parts.join('\n')), JSON.stringify(text)).toBe(text.split('\n').reduce((out, line, i, all) => {
			const start = all.slice(0, i).reduce((sum, l) => sum + l.length + 1, 0);
			const inside = spans.some(s => s.start < start + line.length && s.end > start);
			return out + (/^---[ \t]*$/.test(line) && !inside ? '' : line);
		}, '').replace(/\s/g, ''));
		expect(parts.flatMap(found), JSON.stringify({ text, parts })).toEqual(found(text));
		// 閉じていない「**」などが無ければ、読まれ方も同じ
		if (spans.length === nodes(text).length) expect(parts.flatMap(nodes), JSON.stringify({ text, parts })).toEqual(nodes(text));
	}
}, 30_000);
