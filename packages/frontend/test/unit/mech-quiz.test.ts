/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// クイズ: リンクの作り方・読み方、ノートから見つける決まり、作る画面の判定

import { describe, expect, test } from 'vitest';
import * as mfm from 'mfm-js';
import { url } from '@@/js/config.js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import type * as Misskey from 'misskey-js';
import type { QuizDraft } from '@/utility/mech-quiz-make.js';
import { decodeQuiz, encodeQuiz, noteQuiz, quizCheck, quizLink } from '@/utility/mech-quiz.js';
import { buildQuiz, explanationRoom, quizPostProblem, quizProblem, quizRoom, rememberQuiz, restoreQuiz, splitQuizText } from '@/utility/mech-quiz-make.js';
import { extractUrlFromMfm } from '@/utility/extract-url-from-mfm.js';

const LABEL = '答えと解説';
const link = (correct: number, explanation: string, choices?: string[]) => quizLink({ correct, explanation, ...(choices == null ? {} : { check: quizCheck(choices) }) }, LABEL)!;

describe('リンクの中身', () => {
	test('版・番号・照合用の 3 文字・解説の順。解説は上位のバイトから並べた UTF-16 の base64url', () => {
		expect(encodeQuiz({ correct: 2, explanation: 'A' })).toBe('12---AEE'); // 00 41
		expect(encodeQuiz({ correct: 0, explanation: 'あ' })).toBe('10---MEI'); // 30 42
		expect(encodeQuiz({ correct: 5, explanation: '' })).toBe('15---');
		expect(encodeQuiz({ correct: 2, explanation: 'A', check: 'abc' })).toBe('12abcAEE');
		// 全部のビットが立つと、ふつうの base64 では + と / が出る
		expect(encodeQuiz({ correct: 0, explanation: '\ufbff\uffff' })).toBe('10----____w'); // fb ff ff ff
	});

	test.each([
		['日本語と改行', '融点は 1538 ℃。\n\nγ 鉄は面心立方格子です'],
		['絵文字', '👩‍🔬🧪'],
		['対になっていないサロゲート', 'a\ud83db\udca1'],
		['MFM と URL の文字', '$[x4 **a**] https://example.com/?a=b#c :emoji: </script>'],
		['空', ''],
		['100 字', '解'.repeat(100)],
	])('作って読むと元に戻る: %s', (_, explanation) => {
		for (const correct of [0, 5]) {
			const data = encodeQuiz({ correct, explanation })!;
			expect(data).toMatch(/^[A-Za-z0-9_-]+$/);
			expect(decodeQuiz(data)).toEqual({ quiz: { correct, explanation }, error: null });
		}
	});

	test('照合用の文字は、選択肢の文・数・並びで変わり、前後の空白では変わらない', () => {
		const check = quizCheck(['a', 'b', 'c']);
		expect(check).toMatch(/^[0-9a-v]{3}$/);
		expect(quizCheck([' a', 'b ', 'c'])).toBe(check);
		for (const other of [['b', 'a', 'c'], ['a', 'b'], ['a', 'b', 'c', 'd'], ['a', 'B', 'c'], ['ab', 'c']]) expect(quizCheck(other)).not.toBe(check);
		const data = encodeQuiz({ correct: 1, explanation: '解説', check })!;
		expect(decodeQuiz(data)).toEqual({ quiz: { correct: 1, explanation: '解説', check }, error: null });
		expect(encodeQuiz({ correct: 1, explanation: '', check: 'toolong' })).toBeNull();
	});

	test('作れない番号と長さ', () => {
		for (const correct of [-1, 6, 1.5, NaN]) expect(encodeQuiz({ correct, explanation: '' })).toBeNull();
		expect(encodeQuiz({ correct: 0, explanation: 'a'.repeat(101) })).toBeNull();
	});

	test.each([
		[undefined, 'empty'],
		['', 'empty'],
		['20---MEI', 'version'],
		['1', 'broken'], // 番号が無い
		['10', 'broken'], // 照合用の文字が無い
		['10ab', 'broken'],
		['1x---MEI', 'broken'],
		['16---MEI', 'broken'], // 7 番目は無い
		['10---ME', 'broken'], // 1 バイトしかない
		['10---MEIA', 'broken'], // 3 バイト
		['10---M', 'broken'], // base64 として半端
		['10---MEJ', 'broken'], // 余ったビットが立っている
		['10---MEI=', 'broken'],
		['10---%E3%81%82', 'broken'],
		['10---あ', 'broken'],
		['10---' + 'AEEA'.repeat(67) + 'AA', 'tooLong'], // 101 字
		['10---' + 'A'.repeat(596), 'tooLong'],
	])('読めない: %s', (data, error) => {
		expect(decodeQuiz(data)).toEqual({ quiz: null, error });
	});
});

describe('ノートから見つける', () => {
	const poll = (n: number, multiple = false) => ({ multiple, expiresAt: null, choices: Array.from({ length: n }, (_, i) => ({ text: `${i}`, votes: 0, isVoted: false })) });
	const find = (text: string | null, n: number | null = 3) => noteQuiz({ text, poll: n == null ? undefined : poll(n) });
	const ok = { correct: 1, explanation: '解説' };

	test('本文のリンクを読む。うしろにハッシュタグがあってもよい', () => {
		expect(find(`問題\n${link(1, '解説')}`)).toEqual(ok);
		expect(find(`問題\n${link(1, '解説')} #クイズ`)).toEqual(ok);
		expect(find(`Q\n${quizLink(ok, 'Answer and explanation')}`)).toEqual(ok);
	});

	test('投票の無いノート、本文の無いノート、番号に当たる選択肢が無いノートでは何もしない', () => {
		expect(find(link(1, ''), null)).toBeNull();
		expect(find(null)).toBeNull();
		expect(find(link(2, ''), 3)).toEqual({ correct: 2, explanation: '' });
		expect(find(link(3, ''), 3)).toBeNull();
	});

	test('ほかのサーバーや、似ているだけのアドレスは読まない', () => {
		const other = (address: string) => `?[${LABEL}](${address}10---MEI)`;
		expect(find(other(`${url}/mech-quiz#`))).not.toBeNull();
		for (const address of ['https://example.com/mech-quiz#', `${url}.example.com/mech-quiz#`, `https://example.com/?${url}/mech-quiz#`, `${url}/mech-quiz?a#`, `${url}/mech-quiz/#`, `${url}/mech-quizzes#`, '/mech-quiz#']) {
			expect(find(other(address)), address).toBeNull();
		}
	});

	test('決まった形でなければ読まない', () => {
		expect(find(link(1, '').slice(1))).toBeNull(); // [ ]( ) はプレビューの出るリンク
		expect(find(`${url}/mech-quiz#10MEI`)).toBeNull();
		expect(find(link(1, '').slice(0, -1))).toBeNull();
		expect(find(link(1, '').replace(LABEL, ''))).toBeNull();
	});

	test('2 つあれば最後の 1 つ。最後が壊れていれば、前のものも使わない', () => {
		expect(find(`${link(0, '前')}\n${link(1, '解説')}`)).toEqual(ok);
		expect(find(`${link(1, '解説')}\n?[${LABEL}](${url}/mech-quiz#9)`)).toBeNull();
	});

	test('壊れたリンクがたくさん並んでも、すぐ終わる', () => {
		const started = performance.now();
		expect(find(`?[a](${url}/mech-quiz#`.repeat(5000))).toBeNull();
		expect(find(`${'?['.repeat(50000)}${url}/mech-quiz#`)).toBeNull();
		expect(performance.now() - started).toBeLessThan(1000);
	});

	test('MFM としても、プレビューの出ない 1 つのリンクになる', () => {
		const node = mfm.parse(`問題\n${link(1, '解'.repeat(100))}`).at(-1)!;
		expect(node.type).toBe('link');
		expect(node.props).toEqual({ silent: true, url: link(1, '解'.repeat(100)).slice(`?[${LABEL}](`.length, -1) });
		expect(extractUrlFromMfm([node])).toEqual([]);
	});
});

describe('作る画面の判定', () => {
	const NOW = Date.UTC(2027, 0, 2);
	const base: QuizDraft = { question: '鉄の密度は？', choices: ['7.87 g/cm³', '2.70 g/cm³'], correct: 0, explanation: '', expiresAt: null, expiredAfter: null };
	const problem = (change: Partial<QuizDraft>) => quizProblem({ ...base, ...change }, LABEL, NOW);
	const collapsed = (text: string) => shouldCollapsed({ text, cw: null } as Misskey.entities.Note, []);

	test('本文は、問題・改行・リンク。投票は 1 つだけ選ぶ形', () => {
		expect(problem({})).toBeNull();
		const draft = { ...base, question: '  鉄の密度は？\n', choices: [' 7.87 ', '2.70'], correct: 1, explanation: ' 解説\n', expiredAfter: 60000 };
		expect(buildQuiz(draft, LABEL)).toEqual({
			text: `鉄の密度は？\n${link(1, '解説', ['7.87', '2.70'])}`,
			poll: { choices: ['7.87', '2.70'], multiple: false, expiresAt: null, expiredAfter: 60000 },
		});
	});

	test('残りの字数がちょうど 0 なら折りたたまれず、1 字超えたら折りたたまれて、作れない', () => {
		const explanation = '解'.repeat(100);
		const room = quizRoom({ ...base, question: '', explanation }, LABEL).chars;
		expect(room).toBeGreaterThan(100);
		for (const [n, folded] of [[room, false], [room + 1, true]] as const) {
			const draft = { ...base, question: '問'.repeat(n), explanation };
			expect(quizRoom(draft, LABEL).chars).toBe(room - n);
			expect(collapsed(buildQuiz(draft, LABEL).text)).toBe(folded);
			expect(problem(draft)).toBe(folded ? 'tooLong' : null);
		}
	});

	test('問題は 8 行まで。9 行だとリンクと合わせて 10 行になり、折りたたまれる', () => {
		for (const [n, folded] of [[8, false], [9, true], [10, true]] as const) {
			const draft = { ...base, question: Array.from({ length: n }, () => '行').join('\n') };
			expect(quizRoom(draft, LABEL).lines).toBe(8 - n);
			expect(collapsed(buildQuiz(draft, LABEL).text)).toBe(folded);
			expect(problem(draft)).toBe(folded ? 'tooManyLines' : null);
		}
	});

	test('長さのほかの理由で折りたたまれる本文も断る', () => {
		expect(problem({ question: '$[x2 大きい]' })).toBe('collapsed');
		const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://example.com/${i}`).join(' ');
		expect(problem({ question: urls(3) })).toBeNull();
		expect(problem({ question: urls(4) })).toBe('collapsed');
	});

	test('空の問題、長すぎる解説', () => {
		expect(problem({ question: ' \n　' })).toBe('noQuestion');
		expect(problem({ explanation: 'a'.repeat(100) })).toBeNull();
		expect(problem({ explanation: 'a'.repeat(101) })).toBe('longExplanation');
		expect(explanationRoom('a'.repeat(101))).toBe(-1);
		expect(() => quizRoom({ ...base, explanation: 'a'.repeat(5000) }, LABEL)).not.toThrow();
	});

	test('選択肢の数・空白だけ・長さ・重複・正解', () => {
		const list = (n: number) => Array.from({ length: n }, (_, i) => `${i}`);
		expect(problem({ choices: list(1) })).toBe('choiceCount');
		expect(problem({ choices: list(6), correct: 5 })).toBeNull();
		expect(problem({ choices: list(7) })).toBe('choiceCount');
		expect(problem({ choices: ['a', ' 　'] })).toBe('emptyChoice');
		expect(problem({ choices: ['a', '😀'.repeat(50)] })).toBeNull();
		expect(problem({ choices: ['a', '😀'.repeat(51)] })).toBe('longChoice');
		expect(problem({ choices: ['a', 'a '] })).toBe('sameChoice');
		expect(problem({ correct: null })).toBe('noCorrect');
		expect(problem({ correct: 2 })).toBe('noCorrect');
	});

	test('期限は、これから先の正しい日時だけ', () => {
		expect(problem({ expiresAt: NOW + 1 })).toBeNull();
		for (const expiresAt of [NOW, NOW - 1, NaN]) expect(problem({ expiresAt })).toBe('badDeadline');
		expect(problem({ expiredAfter: 1000 })).toBeNull();
		for (const expiredAfter of [0, -1000, NaN, 1e20]) expect(problem({ expiredAfter })).toBe('badDeadline');
	});

	test('作ったクイズの本文で開き直すと、問題と解説に分かれる', () => {
		expect(splitQuizText('書きかけ\n')).toEqual({ question: '書きかけ', explanation: '' });
		expect(splitQuizText(`問題\n2 行目\n${link(1, '解説')}\n`)).toEqual({ question: '問題\n2 行目', explanation: '解説' });
		expect(splitQuizText(`${link(1, '解説')} のうしろ`)).toEqual({ question: `${link(1, '解説')} のうしろ`, explanation: '' });
	});
});

describe('投稿フォームに入れたあと', () => {
	const poll = (choices: string[], multiple = false) => ({ choices, multiple, expiresAt: null, expiredAfter: 60000 });
	const text = `問題\n${link(1, '解説', ['a', 'b', 'c'])}`;
	const abc = () => poll(['a', 'b', 'c']);
	const inserted = () => rememberQuiz({ text, poll: abc() });

	test('覚えた形は、渡した配列をあとで書き換えても変わらない', () => {
		const p = abc();
		const memory = rememberQuiz({ text, poll: p });
		p.choices[1] = 'x';
		expect(memory).toEqual({ data: link(1, '解説', ['a', 'b', 'c']).split('#')[1].slice(0, -1), choices: ['a', 'b', 'c'] });
		expect(rememberQuiz({ text: 'リンクなし', poll: p })).toBeNull();
	});

	test('入れたままなら知らせない。うしろにハッシュタグを足しても、問題を直しても、選択肢の前後に空白が付いても同じ', () => {
		expect(quizPostProblem(text, abc())).toBeNull();
		expect(quizPostProblem(`直した${text} #クイズ`, abc())).toBeNull();
		expect(quizPostProblem(text, poll(['a', 'b ', 'c']))).toBeNull();
	});

	test.each([
		['前を消した', ['b', 'c'], 'c'],
		['並びを変えた', ['b', 'a', 'c'], 'a'],
		['正解の文を変えた', ['a', 'B', 'c'], 'B'],
		['うしろに足した', ['a', 'b', 'c', 'd'], 'b'],
	])('選択肢が違えば、いま正解になるものを知らせる: %s', (_, choices, choice) => {
		expect(quizPostProblem(text, poll(choices))).toEqual({ type: 'changed', n: 2, choice });
	});

	test('アンケート無し・番号の外れ・複数回答可', () => {
		expect(quizPostProblem(text, null)).toEqual({ type: 'noPoll' });
		expect(quizPostProblem(text, poll(['a']))).toEqual({ type: 'noChoice', n: 2 });
		expect(quizPostProblem(text, poll(['a', 'b', 'c'], true))).toEqual({ type: 'multiple' });
	});

	test('読めるリンクが無い本文や、照合用の文字が無いリンクでは、選択肢を比べない', () => {
		expect(quizPostProblem('問題', poll(['x'], true))).toBeNull();
		expect(quizPostProblem(`?[${LABEL}](${url}/mech-quiz#9)`, null)).toBeNull();
		expect(quizPostProblem(`問題\n${link(0, '')}`, poll(['x', 'y']))).toBeNull();
	});

	test('開き直すときの選択肢・正解・期限', () => {
		expect(restoreQuiz(text, abc(), null)).toEqual({ choices: ['a', 'b', 'c'], correct: 1, expiresAt: null, expiredAfter: 60000 });
		// 入れたときの形が分かれば、正解は同じ選択肢を追う。分からなければ選び直してもらう
		expect(restoreQuiz(text, poll(['b', 'c']), inserted())?.correct).toBe(0);
		expect(restoreQuiz(text, poll(['b', 'c']), null)?.correct).toBeNull();
		expect(restoreQuiz(`問題\n${link(1, '')}`, poll(['b', 'c']), null)?.correct).toBe(1);
		// 正解が分からないときは、選び直してもらう
		expect(restoreQuiz(text, poll(['a', 'c']), inserted())?.correct).toBeNull();
		expect(restoreQuiz(text, poll(['a']), null)?.correct).toBeNull();
	});

	test('クイズとして開き直せないもの', () => {
		expect(restoreQuiz(text, null, inserted())).toBeNull();
		expect(restoreQuiz('問題', abc(), inserted())).toBeNull();
		expect(restoreQuiz(`${text} のうしろ`, abc(), inserted())).toBeNull();
		expect(restoreQuiz(`問題\n?[${LABEL}](${url}/mech-quiz#9)`, abc(), null)).toBeNull();
	});
});
