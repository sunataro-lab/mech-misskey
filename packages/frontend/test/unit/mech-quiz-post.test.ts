/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// クイズを入れたあとの投稿フォーム: アンケートを直したときの確認、もう一度「クイズ」で開いたときの中身、続けて投稿

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import locales from 'i18n';
import type { PollEditorModelValue } from '@/components/MkPollEditor.vue';
import type { PostFormProps } from '@/types/post-form.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { quizCheck, quizLink } from '@/utility/mech-quiz.js';
import { i18n, updateI18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { popups } from '@/os.js';
import { prefer } from '@/preferences.js';

const creates = vi.hoisted(() => {
	const sent: Record<string, unknown>[] = [];
	// notes/create のほかには返事をしない
	window.fetch = (async (input: string, init: { body: string }) => {
		if (!String(input).endsWith('/api/notes/create')) return await new Promise(() => {});
		sent.push(JSON.parse(init.body));
		return Response.json({ createdNote: { id: `n${sent.length}`, userId: 'me', text: '', createdAt: '2027-01-01T00:00:00.000Z' } });
	}) as never;
	return sent;
});
vi.mock('@/i.js', async importOriginal => {
	const me = { id: 'me', username: 'me', host: null, token: 't', policies: {}, emojis: [], avatarUrl: 'x' };
	return { ...await importOriginal<typeof import('@/i.js')>(), $i: me, ensureSignin: () => me };
});
vi.mock('@/utility/achievements.js', () => ({ claimAchievement: () => {} }));

const { default: MkPostForm } = await import('@/components/MkPostForm.vue');

const settle = () => new Promise(resolve => window.setTimeout(resolve, 20));
const waitFor = (f: () => void) => vi.waitFor(f, { timeout: 10_000 });
const props = () => popups.value.at(-1)!.props as Record<string, unknown>;
const SPEEDS = ['Mach 1', 'Mach 2', 'Mach 3'];
const link = (correct: number, choices = SPEEDS) => quizLink({ correct, explanation: '', check: quizCheck(choices) }, 'answer')!;
const poll = (choices: string[], o: Partial<PollEditorModelValue> = {}): PollEditorModelValue => ({ choices, multiple: false, expiresAt: null, expiredAfter: null, ...o });

async function open(o: Partial<PostFormProps> = {}) {
	render(MkPostForm, { props: { instant: true, ...o } as never, global: { components, directives: { ...directives, panel: {} }, stubs: { MkNoteSimple: true } } });
	await settle();
}

async function chooseTool(label: string) {
	const before = popups.value.length;
	window.document.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts._mech._postTools.title}"]`)!.click();
	await waitFor(() => expect(popups.value).toHaveLength(before + 1));
	const { items } = popups.value.pop()!.props as unknown as { items: { text?: string; action?: () => void }[] };
	items.find(item => item.text === label)!.action!();
}

/** 「クイズ」を開き、作る画面に渡したものを返す */
async function openQuiz() {
	await chooseTool(i18n.ts._mech._quiz.title);
	await waitFor(() => expect(props()).toHaveProperty('initialText'));
	const dialog = popups.value.at(-1)!;
	const events = dialog.events as unknown as { done: (quiz: unknown) => void; closed: () => void };
	return {
		given: dialog.props as Record<string, unknown>,
		close: async (quiz?: { text: string; poll: PollEditorModelValue }) => {
			if (quiz != null) events.done(quiz);
			events.closed();
			await settle();
		},
	};
}

async function insertQuiz(correct = 1, choices = SPEEDS) {
	await (await openQuiz()).close({ text: `How fast?\n${link(correct, choices)}`, poll: poll([...choices]) });
	// アンケートの編集は、初めて出すときに読み込まれる
	await waitFor(() => expect(choiceInputs().map(x => x.value)).toEqual(choices));
}

const choiceInputs = () => [...window.document.querySelectorAll<HTMLInputElement>('ul li input:not([type=checkbox])')];
const removeChoice = async (i: number) => {
	await fireEvent.click(window.document.querySelectorAll('ul li')[i].querySelector('button')!);
	await settle();
};
const textarea = () => window.document.querySelector<HTMLTextAreaElement>('[data-testid=post-form-text]')!;
const submit = async () => {
	window.document.querySelector<HTMLButtonElement>('[data-testid=post-form-submit]')!.click();
	await settle();
};
const answer = async (label: string) => {
	const dialog = popups.value.at(-1)!;
	(dialog.props.actions as unknown as { text: string; callback: () => void }[]).find(x => x.text === label)!.callback();
	(dialog.events as unknown as { closed: () => void }).closed();
	await settle();
};
const POST = () => i18n.ts._mech._captionPrompt.post;
const FIX = '<fix>';

beforeEach(() => {
	const base = locales['en-US'] as any;
	updateI18n({ ...base, _mech: { ...base._mech, _quiz: { ...base._mech._quiz, postNoPoll: '<noPoll>', postMultiple: '<multiple>', postNoChoice: '<noChoice {n}>', postChanged: '<changed {n} {choice}>', postFix: FIX } } });
	Object.assign(prefer.s, { defaultNoteLocalOnly: false, defaultNoteVisibility: 'public', rememberNoteVisibility: false, animation: false });
	instance.maxNoteTextLength = 3000;
	creates.length = 0;
});
afterEach(() => {
	cleanup();
	popups.value = [];
	window.localStorage.removeItem('drafts');
	updateI18n(locales['en-US']);
});

describe('投稿の前の確認', () => {
	test('入れたまま投稿するときは、何も聞かない', async () => {
		await open();
		await insertQuiz();
		await submit();
		await waitFor(() => expect(creates).toHaveLength(1));
		expect(popups.value).toHaveLength(0);
		expect(creates[0]).toMatchObject({ text: `How fast?\n${link(1)}`, poll: poll(SPEEDS) });
	}, 30_000);

	test('正解より前の選択肢を消すと、正解になるものを示して聞く。やめると投稿せず、もう一度押すとまた聞く', async () => {
		await open();
		await insertQuiz(1);
		await removeChoice(0);
		await submit();
		await waitFor(() => expect(props()).toMatchObject({ type: 'warning', text: `<changed 2 Mach 3>\n${FIX}` }));
		await answer(i18n.ts.cancel);
		expect(creates).toHaveLength(0);
		await submit();
		await waitFor(() => expect(popups.value).toHaveLength(1));
		await answer(POST());
		await waitFor(() => expect(creates).toHaveLength(1));
		expect(creates[0]).toMatchObject({ poll: { choices: ['Mach 2', 'Mach 3'] } });
	}, 30_000);

	test('選択肢の文をその場で書き換えても気づく', async () => {
		await open();
		await insertQuiz(0);
		await fireEvent.update(choiceInputs()[0], 'Mach 3');
		await fireEvent.update(choiceInputs()[2], 'Mach 1');
		await submit();
		await waitFor(() => expect(props()).toMatchObject({ text: `<changed 1 Mach 3>\n${FIX}` }));
	}, 30_000);

	test('アンケートを消したとき、番号に当たる選択肢が無くなったとき', async () => {
		await open();
		await insertQuiz(2);
		await removeChoice(0);
		await submit();
		await waitFor(() => expect(props()).toMatchObject({ text: `<noChoice 3>\n${FIX}` }));
		await answer(i18n.ts.cancel);
		[...window.document.querySelectorAll('button')].find(x => x.querySelector('.ti-chart-arrows'))!.click();
		await settle();
		expect(choiceInputs()).toHaveLength(0);
		await submit();
		await waitFor(() => expect(props()).toMatchObject({ text: `<noPoll>\n${FIX}` }));
		expect(creates).toHaveLength(0);
	}, 30_000);

	test('答えのリンクを消せば、ふつうのアンケートなので聞かない', async () => {
		await open();
		await insertQuiz(1);
		await removeChoice(0);
		await fireEvent.update(textarea(), 'How fast?');
		await submit();
		await waitFor(() => expect(creates).toHaveLength(1));
		expect(popups.value).toHaveLength(0);
	}, 30_000);

	test('下書きから開き直し、道具を一度も開かずに投稿しても確かめる。続けて押しても 1 回だけ', async () => {
		window.localStorage.setItem('drafts', JSON.stringify({ 'note:me': { data: { text: `How fast?\n${link(1)}`, useCw: false, cw: null, visibility: 'public', localOnly: false, files: [], poll: poll([...SPEEDS], { multiple: true }), quoteId: null, reactionAcceptance: null, scheduledAt: null } } }));
		await open({ instant: false });
		await waitFor(() => expect(choiceInputs().map(x => x.value)).toEqual(SPEEDS));
		void submit();
		await submit();
		await waitFor(() => expect(props()).toMatchObject({ text: `<multiple>\n${FIX}` }));
		expect(popups.value).toHaveLength(1);
		expect(creates).toHaveLength(0);
		await answer(POST());
		await waitFor(() => expect(creates).toHaveLength(1));
	}, 30_000);

	test('下書きから開き直して選択肢を消しても、正解のずれに気づく', async () => {
		window.localStorage.setItem('drafts', JSON.stringify({ 'note:me': { data: { text: `How fast?\n${link(1)}`, useCw: false, cw: null, visibility: 'public', localOnly: false, files: [], poll: poll([...SPEEDS]), quoteId: null, reactionAcceptance: null, scheduledAt: null } } }));
		await open({ instant: false });
		await waitFor(() => expect(choiceInputs().map(x => x.value)).toEqual(SPEEDS));
		await removeChoice(0);
		await submit();
		await waitFor(() => expect(props()).toMatchObject({ text: `<changed 2 Mach 3>\n${FIX}` }));
		expect(creates).toHaveLength(0);
	}, 30_000);

	test('答えのリンクがある本文は、続けて投稿で分けない', async () => {
		await open();
		await insertQuiz(1);
		await chooseTool(i18n.ts._mech._thread.title);
		await waitFor(() => expect(props()).toMatchObject({ text: i18n.ts._mech._thread.quiz }));
	}, 30_000);
});

describe('もう一度「クイズ」を開く', () => {
	test('選択肢・正解・期限を渡し、置き換えるかは聞かない。並びを変えたあとでも、正解は同じ選択肢', async () => {
		await open();
		await insertQuiz(1);
		await removeChoice(0);
		const { given, close } = await openQuiz();
		expect(given).toEqual({ initialText: `How fast?\n${link(1)}`, restored: { choices: ['Mach 2', 'Mach 3'], correct: 0, expiresAt: null, expiredAfter: null } });
		// 入れ直せば、もう聞かない
		await close({ text: `How fast?\n${link(0, ['Mach 2', 'Mach 3'])}`, poll: poll(['Mach 2', 'Mach 3']) });
		await submit();
		await waitFor(() => expect(creates).toHaveLength(1));
		expect(popups.value).toHaveLength(0);
	}, 30_000);

	test('クイズでないアンケートがあるときは、これまでどおり置き換えてよいかを聞く', async () => {
		await open({ initialText: 'plain' });
		[...window.document.querySelectorAll('button')].find(x => x.querySelector('.ti-chart-arrows'))!.click();
		await nextTick();
		await chooseTool(i18n.ts._mech._quiz.title);
		await waitFor(() => expect(props()).toMatchObject({ text: i18n.ts._mech._thread.replacePoll }));
	}, 30_000);
});
