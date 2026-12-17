// Mech-Misskey: 数式の TeX / LaTeX の区切りの試験
import { describe, test } from 'vitest';
import assert from 'assert';
import * as mfm from '../src/index';
import {
	TEXT, FN, BOLD, INLINE_CODE, MATH_BLOCK, MATH_INLINE,
} from '../src/index';

const parse = (input: string) => mfm.parse(input);

describe('TeX math: $…$', () => {
	test('文中の数式', () => {
		assert.deepStrictEqual(parse('$E=mc^2$'), [MATH_INLINE('E=mc^2', '$')]);
		assert.deepStrictEqual(parse('質量 $m$ の物体'), [TEXT('質量 '), MATH_INLINE('m', '$'), TEXT(' の物体')]);
	});

	test('数式の中は MFM として読まない', () => {
		assert.deepStrictEqual(parse('$x_1 * y_2 @a #b :c: **d**$'), [MATH_INLINE('x_1 * y_2 @a #b :c: **d**', '$')]);
		const mentions = mfm.extract(parse('$@a$ @b'), node => node.type === 'mention');
		assert.strictEqual(mentions.length, 1);
	});

	test('値段の $ は数式にしない（Pandoc の規則）', () => {
		assert.deepStrictEqual(parse('$5 と $10'), [TEXT('$5 と $10')]);
		assert.deepStrictEqual(parse('$x$1'), [TEXT('$x$1')]);
		assert.deepStrictEqual(parse('$ x$'), [TEXT('$ x$')]);
		assert.deepStrictEqual(parse('$x $'), [TEXT('$x $')]);
		assert.deepStrictEqual(parse('$$'), [TEXT('$$')]);
		assert.deepStrictEqual(parse('$$$'), [TEXT('$$$')]);
	});

	test('閉じにならず次の開きになれる $ に出会ったら、いまの開きをあきらめる', () => {
		assert.deepStrictEqual(parse('$a $b$'), [TEXT('$a '), MATH_INLINE('b', '$')]);
		assert.deepStrictEqual(
			parse('値段は $5 と $10、式は $a^2+b^2=c^2$'),
			[TEXT('値段は $5 と $10、式は '), MATH_INLINE('a^2+b^2=c^2', '$')],
		);
	});

	test('閉じにならない $（直後が数字）は飛ばして先を探す', () => {
		assert.deepStrictEqual(parse('$a$1 b$'), [MATH_INLINE('a$1 b', '$')]);
	});

	test('改行をまたがない', () => {
		assert.deepStrictEqual(parse('$x\ny$'), [TEXT('$x\ny$')]);
	});

	test('\\$ は数式の外では文字の $、中では閉じにならない', () => {
		assert.deepStrictEqual(parse('\\$5'), [TEXT('$5')]);
		assert.deepStrictEqual(parse('\\$x\\$'), [TEXT('$x$')]);
		assert.deepStrictEqual(parse('$a\\$b$'), [MATH_INLINE('a\\$b', '$')]);
	});

	test('$[ の関数を優先する', () => {
		assert.deepStrictEqual(parse('$[tada abc]'), [FN('tada', {}, [TEXT('abc')])]);
		assert.deepStrictEqual(parse('$[naca 2412]'), [FN('naca', {}, [TEXT('2412')])]);
		assert.deepStrictEqual(parse('$[spin.speed=2s abc]'), [FN('spin', { speed: '2s' }, [TEXT('abc')])]);
	});

	test('関数の形でない $[ は数式（区間など）', () => {
		assert.deepStrictEqual(parse('$[0,1]$'), [MATH_INLINE('[0,1]', '$')]);
	});

	test('関数や太字の中の数式', () => {
		assert.deepStrictEqual(parse('$[x2 $a$]'), [FN('x2', {}, [MATH_INLINE('a', '$')])]);
		assert.deepStrictEqual(parse('**$a$**'), [BOLD([MATH_INLINE('a', '$')])]);
	});

	test('コードの中の $ は数式にしない', () => {
		assert.deepStrictEqual(parse('`$x$`'), [INLINE_CODE('$x$')]);
	});

	test('長すぎるものは数式にしない', () => {
		const long = '$' + 'a'.repeat(2000) + '$';
		assert.deepStrictEqual(parse(long), [TEXT(long)]);
	});

	test('$ の多い長い入力でも時間がかからない', () => {
		const input = '$a '.repeat(5000);
		const start = Date.now();
		parse(input);
		assert.ok(Date.now() - start < 2000);
	});
});

describe('TeX math: 別行立て', () => {
	test('$$…$$', () => {
		assert.deepStrictEqual(parse('$$x$$'), [MATH_BLOCK('x', '$$')]);
		assert.deepStrictEqual(
			parse('abc\n$$\n\\int_0^1 f(x)\\,dx\n$$\ndef'),
			[TEXT('abc'), MATH_BLOCK('\\int_0^1 f(x)\\,dx', '$$'), TEXT('def')],
		);
	});

	test('行の途中の $$…$$', () => {
		assert.deepStrictEqual(parse('a $$x$$ b'), [TEXT('a '), MATH_BLOCK('x', '$$'), TEXT(' b')]);
	});

	test('複数行の \\[…\\]', () => {
		assert.deepStrictEqual(parse('\\[\na\n\\\\\nb\n\\]'), [MATH_BLOCK('a\n\\\\\nb')]);
	});

	test('区切りの無い環境', () => {
		const align = '\\begin{align}a&=b\\\\c&=d\\end{align}';
		assert.deepStrictEqual(parse(align), [MATH_BLOCK(align, 'env')]);
		const eq = '\\begin{equation*}\nE=mc^2\n\\end{equation*}';
		assert.deepStrictEqual(parse(`前\n${eq}\n後`), [TEXT('前'), MATH_BLOCK(eq, 'env'), TEXT('後')]);
	});

	test('長すぎる環境と閉じの無い環境は文字のまま', () => {
		const long = `\\begin{align}${'a'.repeat(5000)}\\end{align}`;
		assert.deepStrictEqual(parse(long), [TEXT(long)]);
		assert.deepStrictEqual(parse('\\begin{align}x'), [TEXT('\\begin{align}x')]);
		assert.deepStrictEqual(parse(`\\begin{${'a'.repeat(40)}}x`), [TEXT(`\\begin{${'a'.repeat(40)}}x`)]);
	});

	test('閉じの無い \\begin が多くても止まらない', () => {
		const many = '\\begin{align}x '.repeat(5000);
		const t0 = Date.now();
		const out = parse(many);
		assert.strictEqual(out.length, 1);
		assert.ok(Date.now() - t0 < 2000);
	});

	test('数式でない環境は文字のまま', () => {
		assert.deepStrictEqual(parse('\\begin{itemize}x\\end{itemize}'), [TEXT('\\begin{itemize}x\\end{itemize}')]);
	});

	test('太字の中の $$…$$ は区切りを残して文中のノードに', () => {
		assert.deepStrictEqual(parse('**$$x$$**'), [BOLD([MATH_INLINE('x', '$$')])]);
	});

	test('閉じの無い $$ は文字のまま', () => {
		assert.deepStrictEqual(parse('$$x'), [TEXT('$$x')]);
	});
});

describe('TeX math: toString', () => {
	const roundTrip = (input: string) => assert.strictEqual(mfm.toString(mfm.parse(input)), input);
	test('元の区切りに戻る', () => {
		roundTrip('$a$');
		roundTrip('a $b$ c');
		roundTrip('\\(a\\)');
		roundTrip('$$\nx\n$$');
		roundTrip('\\[\nx\n\\]');
		roundTrip('\\begin{align}a\\end{align}');
		roundTrip('**$$x$$**');
	});
});
