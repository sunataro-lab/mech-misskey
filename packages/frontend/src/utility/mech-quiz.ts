/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// クイズの正解と解説を入れるリンク /mech-quiz#… を作る・読む（Mech-Misskey で追加）
// 先頭に版の 1 字、次に正解の番号（0 始まり）の 1 字、残りは解説。解説は UTF-16 の 1 単位を 2 バイトにして base64url で書く。
// 読む側はタイムラインのノートごとに呼ぶので、ここには重い部品を足さない。作る画面の判定は mech-quiz-make.ts に置く。

import { defineAsyncComponent } from 'vue';
import { url as local } from '@@/js/config.js';
import type * as Misskey from 'misskey-js';

export type QuizAnswer = {
	/** 正解の選択肢（0 始まり） */
	correct: number;
	explanation: string;
	/** 作ったときの選択肢の照合用の文字（quizCheck）。アンケートを直したために正解がずれたことに、投稿の前に気づくため */
	check?: string;
};

/** リンクの中身が読めない理由 */
export type QuizLinkError = 'empty' | 'tooLong' | 'version' | 'broken';

const VERSION = '1';
/** クイズの選択肢の数の上限 */
export const QUIZ_MAX_CHOICES = 6;
/** 解説の長さの上限（UTF-16 の単位。多くの絵文字は 2 字に数える） */
export const QUIZ_MAX_EXPLANATION = 100;
/** リンクの # のうしろの長さの上限 */
const MAX_DATA = 600;

/** 照合用の文字が無いことを表す。長さはそろえる */
const NO_CHECK = '---';

const PAGE = `${local}/mech-quiz#`;
const LINK = new RegExp(`\\?\\[[^\\[\\]\\n]{1,100}\\]\\(${PAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\s()]*)\\)`, 'g');

/** 選択肢と並びから作る 3 文字。正解は読み取れない */
export function quizCheck(choices: string[]): string {
	// FNV-1a
	let hash = 0x811c9dc5;
	const source = choices.map(x => x.trim()).join('\n');
	for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 0x01000193) >>> 0;
	return ((hash ^ hash >>> 15) & 0x7fff).toString(32).padStart(3, '0');
}

/** 番号が範囲の外か、解説が長すぎるときは null */
export function encodeQuiz({ correct, explanation, check = NO_CHECK }: QuizAnswer): string | null {
	if (check.length !== NO_CHECK.length) return null;
	if (!Number.isInteger(correct) || correct < 0 || correct >= QUIZ_MAX_CHOICES || explanation.length > QUIZ_MAX_EXPLANATION) return null;
	let bytes = '';
	// 対になっていないサロゲートもそのまま通す
	for (let i = 0; i < explanation.length; i++) {
		const unit = explanation.charCodeAt(i);
		bytes += String.fromCharCode(unit >> 8, unit & 0xff);
	}
	return VERSION + correct + check + window.btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeQuiz(data: string | null | undefined): { quiz: QuizAnswer; error: null } | { quiz: null; error: QuizLinkError } {
	const fail = (error: QuizLinkError) => ({ quiz: null, error });
	if (data == null || data === '') return fail('empty');
	if (data.length > MAX_DATA) return fail('tooLong');
	if (!/^[A-Za-z0-9_-]+$/.test(data)) return fail('broken');
	if (data[0] !== VERSION) return fail('version');

	let bytes: string;
	try {
		bytes = window.atob(data.slice(2 + NO_CHECK.length).replace(/-/g, '+').replace(/_/g, '/'));
	} catch {
		return fail('broken');
	}
	let explanation = '';
	for (let i = 0; i + 1 < bytes.length; i += 2) {
		explanation += String.fromCharCode(bytes.charCodeAt(i) << 8 | bytes.charCodeAt(i + 1));
	}
	if (explanation.length > QUIZ_MAX_EXPLANATION) return fail('tooLong');

	const check = data.slice(2, 2 + NO_CHECK.length);
	const quiz = { correct: data.length < 2 ? NaN : Number(data[1]), explanation, ...(check === NO_CHECK ? {} : { check }) };
	// 番号の外れ、半端なバイトや余ったビットは、作り直した文字と合わないことで分かる
	return encodeQuiz(quiz) === data ? { quiz, error: null } : fail('broken');
}

/** 本文に入れる「答えと解説」のリンク */
export function quizLink(answer: QuizAnswer, label: string): string | null {
	const data = encodeQuiz(answer);
	return data == null ? null : `?[${label}](${PAGE}${data})`;
}

/** 本文の最後にある、このサーバーの決まった形のリンク */
export function lastQuizLink(text: string): { index: number; end: number; data: string } | null {
	if (!text.includes(PAGE)) return null;
	const found = [...text.matchAll(LINK)].at(-1);
	return found == null ? null : { index: found.index, end: found.index + found[0].length, data: found[1] };
}

/** ノートの中に出す部品。クイズのあるノートを初めて出すときに 1 回だけ読む */
export const MkMechQuizAnswer = defineAsyncComponent(() => import('@/components/MkMechQuizAnswer.vue'));

/** ノートに付いたクイズの答え。アンケートが無い、リンクが無い・読めない、番号に当たる選択肢が無いときは null */
export function noteQuiz(note: Pick<Misskey.entities.Note, 'text' | 'poll'>): QuizAnswer | null {
	if (note.poll == null || note.text == null) return null;
	const link = lastQuizLink(note.text);
	if (link == null) return null;
	const { quiz } = decodeQuiz(link.data);
	return quiz != null && quiz.correct < note.poll.choices.length ? quiz : null;
}
