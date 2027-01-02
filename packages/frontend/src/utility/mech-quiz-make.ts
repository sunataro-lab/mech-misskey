/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// クイズを作る画面の判定と、本文・投票の組み立て（Mech-Misskey で追加）。作る画面を開いたときだけ読み込む

import * as mfm from 'mfm-js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import type * as Misskey from 'misskey-js';
import type { PollEditorModelValue } from '@/components/MkPollEditor.vue';
import { extractUrlFromMfm } from '@/utility/extract-url-from-mfm.js';
import { QUIZ_MAX_CHOICES, QUIZ_MAX_EXPLANATION, decodeQuiz, lastQuizLink, quizLink } from '@/utility/mech-quiz.js';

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
	return `${draft.question.trim()}\n${quizLink({ correct: draft.correct ?? 0, explanation }, label)}`;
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

/** 投稿欄に入れる本文と投票。quizProblem が null のときに呼ぶ */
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

/** 書きかけの本文を、問題と解説に分ける。答えのリンクで終わっていなければ、全部を問題にする */
export function splitQuizText(text: string): { question: string; explanation: string } {
	const trimmed = text.trim();
	const link = lastQuizLink(trimmed);
	if (link == null || link.end !== trimmed.length) return { question: trimmed, explanation: '' };
	return { question: trimmed.slice(0, link.index).trimEnd(), explanation: decodeQuiz(link.data).quiz?.explanation ?? '' };
}
