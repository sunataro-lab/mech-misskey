/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import { describe, expect, test } from 'vitest';
import { FORMULA_GROUPS, FORMULA_MAX, HOLE, MATH_PER_NOTE, countMath, findFormula, findHole, insertPiece, texError, writeFormula } from '@/utility/mech-formula.js';
import type { FormulaWrite } from '@/utility/mech-formula.js';

/** 入れたあとの本文 */
function insert(before: string, after: string, tex: string, display = false, open?: string) {
	const w = writeFormula(tex, display, before, after, open);
	if ('problem' in w) return w.problem;
	const text = before + w.text + after;
	return { ...w, text, picked: text.slice(w.start, w.end) } as FormulaWrite & { picked: string };
}

describe('パレット', () => {
	test('どの形も KaTeX で読める', async () => {
		for (const piece of FORMULA_GROUPS.flatMap(g => g.pieces)) {
			// ^{□} などは、前に文字があるときに使う
			expect(await texError(`x${piece.tex}`, false), piece.tex).toBeNull();
			if (piece.label != null) expect(await texError(piece.label, false), piece.label).toBeNull();
		}
	});

	test('□ を選んだ状態で入れ、次の □ へ進める', () => {
		const a = insertPiece('y=', 2, 2, '\\frac{□}{□}');
		expect(a).toEqual({ value: 'y=\\frac{□}{□}', start: 8, end: 9 });
		const filled = a.value.slice(0, a.start) + 'a' + a.value.slice(a.end);
		expect(findHole(filled, 9)).toEqual({ start: 11, end: 12 });
		expect(findHole('abc', 0)).toBeNull();
	});

	test('選んでいた文は 1 つ目の □ に入る', () => {
		expect(insertPiece('a+b', 0, 3, '\\frac{□}{□}')).toEqual({ value: '\\frac{a+b}{□}', start: 11, end: 12 });
		expect(insertPiece('a□b', 1, 2, '\\sqrt{□}').value).toBe('a\\sqrt{□}b');
	});

	test('命令のすぐ後ろに文字がつながらない', () => {
		expect(insertPiece('x', 0, 0, '\\alpha')).toEqual({ value: '\\alpha x', start: 7, end: 7 });
	});
});

describe('本文に入れる', () => {
	test('文中は $…$、別行立ては自分の行に置く', () => {
		expect(insert('式は', 'です', ' x^2 ')).toMatchObject({ text: '式は$x^2$です' });
		expect(insert('式は', 'です', 'x', true)).toMatchObject({ text: '式は\n$$\nx\n$$\nです' });
		expect(insert('', '', 'x', true)).toMatchObject({ text: '$$\nx\n$$' });
		expect(insert('a\n', '\nb', 'x', true)).toMatchObject({ text: 'a\n$$\nx\n$$\nb' });
	});

	test('最初の □ を選ぶ。無ければ式の後ろにカーソル', () => {
		expect(insert('ab', '', '\\frac{1}{□}')).toMatchObject({ picked: HOLE });
		const w = insert('ab', 'cd', 'x') as FormulaWrite & { text: string };
		expect(w.text.slice(0, w.start)).toBe('ab$x$');
	});

	test('すぐ後ろが数字で $…$ が閉じないときは \\(…\\) にする', () => {
		const w = insert('', '5 個', 'x') as { text: string };
		expect(w.text).toBe('\\(x\\)5 個');
		expect(mfm.parse(w.text)[0]).toMatchObject({ type: 'mathInline', props: { formula: 'x' } });
	});

	test('値段の $ のあとでも、式だけが数式になる', () => {
		const w = insert('価格は $5、式は ', '', 'x') as { text: string };
		expect(mfm.parse(w.text).filter(n => n.type === 'mathInline').map(n => n.props.formula)).toEqual(['x']);
	});

	test('文中の $ と改行は断り、別行立てなら入る', () => {
		expect(insert('', '', '\\text{$x$}')).toBe('dollar');
		expect(insert('', '', 'a\nb')).toBe('newline');
		expect(insert('', '', '\\text{$x$}', true)).toMatchObject({ text: '$$\n\\text{$x$}\n$$' });
		expect(insert('', '', 'a\\$b')).toMatchObject({ text: '$a\\$b$' });
	});

	test('長さは 2,000 字まで、数は 64 個まで。直すときは数が増えない', () => {
		expect(insert('', '', 'x'.repeat(FORMULA_MAX))).toMatchObject({ start: FORMULA_MAX + 4 });
		expect(insert('', '', 'x'.repeat(FORMULA_MAX + 1))).toBe('tooLong');
		expect(insert('', '', '  ')).toBe('empty');
		const many = Array.from({ length: MATH_PER_NOTE - 1 }, (_, i) => `$a_{${i}}$ `).join('');
		expect(countMath(many)).toBe(63);
		expect(insert(many, '', 'x')).toHaveProperty('text');
		expect(insert(`${many}$b$ `, '', 'x')).toBe('tooMany');
	});

	test('コードの中には入れない', () => {
		expect(insert('`a ', ' b`', 'x')).toBe('place');
	});

	test('誤りのある TeX でも入る', async () => {
		expect(await texError('\\frac{', false)).toMatch(/Unexpected end of input/);
		expect(insert('', '', '\\frac{')).toMatchObject({ text: '$\\frac{$' });
	});
});

describe('いまある式を開く', () => {
	const text = '値段は $5 と $6、式は $x+y$ と\n\\[\nE=mc^2\n\\]\nと \\(a\\) と `$z$` です';
	const at = (s: string) => text.indexOf(s) + 1;

	test('選択範囲が式そのもののとき', () => {
		const s = text.indexOf('$x+y$');
		expect(findFormula(text, s, s + 5)).toEqual({ start: s, end: s + 5, tex: 'x+y', display: false, open: '$' });
	});

	test('カーソルか選択範囲が式の中にあるとき', () => {
		expect(findFormula(text, at('x+y'), at('x+y'))).toMatchObject({ tex: 'x+y', display: false });
		expect(findFormula(text, at('mc'), at('mc') + 1)).toMatchObject({ tex: 'E=mc^2', display: true, open: '\\[' });
		expect(findFormula(text, at('a\\)'), at('a\\)'))).toMatchObject({ tex: 'a', open: '\\(' });
	});

	test('式の外・値段の $ のあいだ・コードの中では開かない', () => {
		expect(findFormula(text, 1, 1)).toBeNull();
		expect(findFormula(text, at('5 と'), at('5 と'))).toBeNull();
		expect(findFormula(text, at('z$'), at('z$'))).toBeNull();
		expect(findFormula(text, 0, text.length)).toBeNull();
	});

	test('直したあとも、元の書き方を使う', () => {
		const f = findFormula(text, at('mc'), at('mc'));
		expect(insert(text.slice(0, f!.start), text.slice(f!.end), 'F=ma', true, f!.open)).toMatchObject({ text: text.replace('E=mc^2', 'F=ma') });
	});

	test('開いて閉じない区切りが並んでも、すぐに返る', () => {
		const start = performance.now();
		findFormula('\\['.repeat(3000), 3000, 3000);
		findFormula('$a'.repeat(3000), 3000, 3000);
		expect(performance.now() - start).toBeLessThan(1000);
	});
});
