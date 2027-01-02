/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// クイズを作る画面の判定と、本文・アンケートの組み立て、投稿の前の確かめ（Mech-Misskey で追加）。投稿欄の「工学の道具」を使ったときだけ読み込む

import * as mfm from 'mfm-js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import type * as Misskey from 'misskey-js';
import type { PollEditorModelValue } from '@/components/MkPollEditor.vue';
import type { QuizAnswer } from '@/utility/mech-quiz.js';
import { extractUrlFromMfm } from '@/utility/extract-url-from-mfm.js';
import { QUIZ_MAX_CHOICES, QUIZ_MAX_EXPLANATION, decodeQuiz, lastQuizLink, quizCheck, quizLink } from '@/utility/mech-quiz.js';

export const QUIZ_MIN_CHOICES = 2;
/** 選択肢 1 つの長さの上限。サーバーと同じく、コードポイントで数える */
export const QUIZ_MAX_CHOICE_LENGTH = 50;
/** これを超えたノートは折りたたまれて、選択肢が隠れる（shouldCollapsed の決まり） */
const NOTE_MAX_LENGTH = 500;
const NOTE_MAX_LINES = 9;

export type QuizDraft = {
	question: string;
	choices: string[];
	/** 正解の選択肢（0 始まり）。選んでいなければ null */
	correct: number | null;
	explanation: string;
	expiresAt: number | null;
	expiredAfter: number | null;
};

export type QuizProblem =
	| 'noQuestion' | 'tooLong' | 'tooManyLines' | 'collapsed'
	| 'choiceCount' | 'emptyChoice' | 'longChoice' | 'sameChoice' | 'noCorrect'
	| 'longExplanation' | 'badDeadline';

/** 本文の全部。解説が長すぎて作れない間は、上限の長さのリンクが付くものとして数える */
function composeText(draft: QuizDraft, label: string): string {
	const explanation = draft.explanation.trim().slice(0, QUIZ_MAX_EXPLANATION);
	// 番号は何番でも 1 字なので、正解を選ぶ前でも長さは同じ
	return `${draft.question.trim()}\n${quizLink({ correct: draft.correct ?? 0, explanation, check: quizCheck(draft.choices) }, label)}`;
}

/** 折りたたまれるまでの残り。超えていれば負 */
export function quizRoom(draft: QuizDraft, label: string): { chars: number; lines: number } {
	const text = composeText(draft, label);
	return { chars: NOTE_MAX_LENGTH - text.length, lines: NOTE_MAX_LINES - text.split('\n').length };
}

/** 解説の残りの字数。超えていれば負 */
export function explanationRoom(explanation: string): number {
	return QUIZ_MAX_EXPLANATION - explanation.trim().length;
}

/** 作れない理由。作れるときは null */
export function quizProblem(draft: QuizDraft, label: string, now: number): QuizProblem | null {
	if (draft.question.trim() === '') return 'noQuestion';
	if (explanationRoom(draft.explanation) < 0) return 'longExplanation';
	const room = quizRoom(draft, label);
	if (room.chars < 0) return 'tooLong';
	if (room.lines < 0) return 'tooManyLines';
	const text = composeText(draft, label);
	if (shouldCollapsed({ text, cw: null } as Misskey.entities.Note, extractUrlFromMfm(mfm.parse(text)))) return 'collapsed';

	const choices = draft.choices.map(x => x.trim());
	if (choices.length < QUIZ_MIN_CHOICES || choices.length > QUIZ_MAX_CHOICES) return 'choiceCount';
	if (choices.includes('')) return 'emptyChoice';
	if (choices.some(x => [...x].length > QUIZ_MAX_CHOICE_LENGTH)) return 'longChoice';
	if (new Set(choices).size !== choices.length) return 'sameChoice';
	if (draft.correct == null || draft.correct < 0 || draft.correct >= choices.length) return 'noCorrect';

	const { expiresAt, expiredAfter } = draft;
	if (expiresAt != null && !(expiresAt > now)) return 'badDeadline';
	if (expiredAfter != null && !(expiredAfter >= 1 && Number.isFinite(new Date(now + expiredAfter).getTime()))) return 'badDeadline';
	return null;
}

/** 投稿欄に入れる本文とアンケート。quizProblem が null のときに呼ぶ */
export function buildQuiz(draft: QuizDraft, label: string): { text: string; poll: PollEditorModelValue } {
	return {
		text: composeText(draft, label),
		poll: {
			choices: draft.choices.map(x => x.trim()),
			multiple: false,
			expiresAt: draft.expiresAt,
			expiredAfter: draft.expiredAfter,
		},
	};
}

/** 本文を締めくくる答えのリンク。うしろに何か書いてあれば null */
function closingLink(trimmed: string): ReturnType<typeof lastQuizLink> {
	const link = lastQuizLink(trimmed);
	return link?.end === trimmed.length ? link : null;
}

/** 書きかけの本文を、問題と解説に分ける。答えのリンクで終わっていなければ、全部を問題にする */
export function splitQuizText(text: string): { question: string; explanation: string } {
	const trimmed = text.trim();
	const link = closingLink(trimmed);
	if (link == null) return { question: trimmed, explanation: '' };
	return { question: trimmed.slice(0, link.index).trimEnd(), explanation: decodeQuiz(link.data).quiz?.explanation ?? '' };
}

/** 投稿欄に入れたときのクイズの形 */
export type InsertedQuiz = {
	/** リンクの # のうしろ */
	data: string;
	choices: string[];
};

/** 入れたときの形を覚える。アンケートの編集は渡した配列をそのまま書き換えるので、写しを取る */
export function rememberQuiz({ text, poll }: { text: string; poll: PollEditorModelValue }): InsertedQuiz | null {
	const link = lastQuizLink(text);
	return link == null ? null : { data: link.data, choices: [...poll.choices] };
}

/** 選択肢が、クイズを作ったときのままか。照合用の文字の無いリンクでは分からないので、そのままとみなす */
function isSameChoices(quiz: QuizAnswer, choices: string[]): boolean {
	return quiz.check == null || quiz.check === quizCheck(choices);
}

export type RestoredQuiz = Pick<QuizDraft, 'choices' | 'correct' | 'expiresAt' | 'expiredAfter'>;

/**
 * 投稿欄にあるクイズの、選択肢・正解・期限。答えのリンクで終わる本文とアンケートがそろっていなければ null。
 * 選択肢が作ったときと違うときは、入れたときの形が分かれば同じ選択肢を正解にし、分からなければ選び直してもらう
 */
export function restoreQuiz(text: string, poll: PollEditorModelValue | null, inserted: InsertedQuiz | null): RestoredQuiz | null {
	const data = closingLink(text.trim())?.data;
	const { quiz } = decodeQuiz(data);
	if (poll == null || quiz == null) return null;
	const choices = [...poll.choices];
	const correct = isSameChoices(quiz, choices) ? quiz.correct
		: inserted != null && inserted.data === data ? choices.findIndex(x => x.trim() === inserted.choices[quiz.correct])
			: -1;
	return {
		choices,
		correct: correct >= 0 && correct < choices.length ? correct : null,
		expiresAt: poll.expiresAt,
		expiredAfter: poll.expiredAfter,
	};
}

export type QuizPostProblem =
	| { type: 'noPoll' }
	| { type: 'multiple' }
	/** 正解の番号（1 始まり）に当たる選択肢が無い */
	| { type: 'noChoice'; n: number }
	/** 作ったときと選択肢が違う。n と choice は、このまま投稿したときに正解になるもの */
	| { type: 'changed'; n: number; choice: string };

/** 投稿の前に知らせること。本文に読める答えのリンクが無いか、問題が無ければ null */
export function quizPostProblem(text: string, poll: PollEditorModelValue | null): QuizPostProblem | null {
	const { quiz } = decodeQuiz(lastQuizLink(text)?.data);
	if (quiz == null) return null;
	if (poll == null) return { type: 'noPoll' };
	const n = quiz.correct + 1;
	if (n > poll.choices.length) return { type: 'noChoice', n };
	if (poll.multiple) return { type: 'multiple' };
	return isSameChoices(quiz, poll.choices) ? null : { type: 'changed', n, choice: poll.choices[quiz.correct] };
}
