/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// クイズの画面: ノートの中で開く条件、票を二重に数えないこと、解説の出し方、答えのページ、作る画面

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { computed, defineComponent, h, nextTick, reactive, ref } from 'vue';
import locales from 'i18n';
import type * as Misskey from 'misskey-js';
import type { RestoredQuiz } from '@/utility/mech-quiz-make.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkNote from '@/components/MkNote.vue';
import MkNoteDetailed from '@/components/MkNoteDetailed.vue';
import MkSubNoteContent from '@/components/MkSubNoteContent.vue';
import MkMechQuizAnswer from '@/components/MkMechQuizAnswer.vue';
import MkMechQuizDialog from '@/components/MkMechQuizDialog.vue';
import MechQuizPage from '@/pages/mech-quiz.vue';
import { noteEvents, useNoteCapture } from '@/composables/use-note-capture.js';
import { encodeQuiz, quizCheck, quizLink } from '@/utility/mech-quiz.js';
import { setTimedMutes } from '@/utility/mech-timed-mute.js';
import { formatDateTimeString } from '@/utility/format-time-string.js';
import { Nirax } from '@/lib/nirax.js';
import { updateI18n } from '@/i18n.js';
import { store } from '@/store.js';
import 'intersection-observer';

const { api, confirm, login, me, stream } = vi.hoisted(() => ({
	// 設定などの読み込みでも呼ばれる
	api: vi.fn(async (_endpoint: string, _params?: unknown): Promise<unknown> => []),
	confirm: vi.fn(async () => ({ canceled: false })),
	login: { on: true },
	me: { id: 'me', username: 'me', host: null, mutedWords: [] as (string | string[])[], hardMutedWords: [] as (string | string[])[], policies: {} },
	stream: { send: vi.fn(), on: vi.fn(), off: vi.fn(), useChannel: vi.fn() },
}));
vi.mock('@/i.js', () => ({ get $i() { return login.on ? me : null; }, iAmModerator: false, iAmAdmin: false, ensureSignin: () => me }));
vi.mock('@/stream.js', () => ({ useStream: () => stream }));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: api }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), confirm }));

// 10 秒ごとに進む共通の時計。試験では手で進める
const clock = ref(0);
vi.mock('@@/js/use-lowres-time.js', async importOriginal => ({ ...await importOriginal<object>(), useLowresTime: () => {
	const start = Date.now();
	return computed(() => Math.max(clock.value, start));
} }));

const MIN = 60 * 1000;
const names = ['title', 'question', 'choices', 'correct', 'explanation', 'linkLabel', 'answer', 'showAnswer', 'right', 'wrong', 'opened', 'mutedExplanation', 'showExplanation', 'insert', 'notice',
	'noQuestion', 'tooLong', 'tooManyLines', 'collapsed', 'emptyChoice', 'sameChoice', 'noCorrect', 'longExplanation', 'badDeadline', 'pageWarning', 'pageHint', 'errorEmpty', 'errorTooLong', 'errorVersion', 'errorBroken'];
const withNumber = ['correctChoice', 'charsLeft', 'linesLeft', 'markCorrect', 'removeChoice', 'longChoice', 'tooManyChoices'];

beforeEach(() => {
	const base = locales['en-US'] as any;
	updateI18n({ ...base, _mech: { ...base._mech, _quiz: Object.fromEntries([...names.map(x => [x, `<${x}>`]), ...withNumber.map(x => [x, `<${x} {n}>`])]) } });
	clock.value = 0;
	login.on = true;
	me.mutedWords = [];
	me.hardMutedWords = [];
	setTimedMutes([]);
	api.mockImplementation(async () => []);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	updateI18n(locales['en-US']);
});

const user = (id: string, host: string | null = null) => ({ id, username: id, host, name: id, avatarUrl: '/a.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'online' });

type PollOption = { correct?: number; explanation?: string; voted?: number[]; multiple?: boolean; expiresAt?: number | null; age?: number; text?: string; userId?: string; host?: string | null };

function quizNote(o: PollOption = {}): Misskey.entities.Note {
	return {
		id: 'n1', createdAt: new Date(Date.now() - (o.age ?? 0)).toISOString(), userId: o.userId ?? 'you', user: user(o.userId ?? 'you', o.host),
		text: o.text ?? `Q\n${quizLink({ correct: o.correct ?? 1, explanation: o.explanation ?? 'because' }, 'answer')}`,
		cw: null, visibility: 'public', reactions: {}, reactionEmojis: {}, reactionCount: 0, renoteCount: 0, repliesCount: 0, emojis: {}, files: [], fileIds: [], replyId: null, renoteId: null,
		poll: { multiple: o.multiple ?? false, expiresAt: o.expiresAt == null ? null : new Date(o.expiresAt).toISOString(), choices: ['zero', 'one', 'two'].map((text, i) => ({ text, votes: 3, isVoted: o.voted?.includes(i) ?? false })) },
	} as unknown as Misskey.entities.Note;
}

const stubs = Object.fromEntries(['MkAvatar', 'MkNoteHeader', 'MkReactionsViewer', 'MkMediaList', 'MkUrlPreview', 'MkInstanceTicker', 'MkNoteSub', 'MkTime', 'MkA', 'MkUserName', 'MkAcct', 'MkPagination'].map(x => [x, defineComponent({ inheritAttrs: false, render() { return h('span', this.$slots.default?.()); } })]));
const mount = (component: object, props: Record<string, unknown>) => render(component as never, { props, global: { directives, components, stubs } } as never);
const settle = async () => {
	for (let i = 0; i < 5; i++) await nextTick();
};
const live = (root: Element) => root.querySelector('[role="status"]')!.textContent;
const panel = (root: Element) => root.querySelector('[role="group"][aria-label="<answer>"]');
const showButton = (root: Element) => [...root.querySelectorAll('button')].find(x => x.textContent?.includes('<showAnswer>'));
const vote = async (root: Element, i: number) => {
	await fireEvent.click(root.querySelectorAll('ul > li')[i]);
	await vi.waitFor(() => expect(api).toHaveBeenCalledWith('notes/polls/vote', { noteId: 'n1', choice: i }));
	await settle();
};

describe('ノートの中の正解と解説', () => {
	const answer = (o: PollOption = {}) => {
		const note = quizNote(o);
		const props = reactive({ note, choices: note.poll!.choices, quiz: { correct: o.correct ?? 1, explanation: o.explanation ?? 'because' } });
		return { ...mount(defineComponent({ render: () => h(MkMechQuizAnswer, props) }), {}), props };
	};

	test('選ぶ前はボタンだけ。押すと開き、正解・不正解は出さず、フォーカスが移り、知らせは 1 回', async () => {
		const { container } = answer();
		expect(panel(container)).toBeNull();
		expect(container.textContent).not.toContain('because');
		await fireEvent.click(showButton(container)!);
		await settle();
		expect(panel(container)!.textContent).toContain('<correctChoice 2>');
		expect(panel(container)!.textContent).toContain('one');
		expect(panel(container)!.textContent).toContain('because');
		expect(container.textContent).not.toMatch(/<right>|<wrong>/);
		expect(window.document.activeElement).toBe(panel(container));
		expect(live(container)).toBe('<opened>');
		// あとから選んでも、もう一度は知らせない
		noteEvents.emit('pollVoted:n1', { userId: 'me', choice: 1 });
		await settle();
		expect(container.textContent).toContain('<right>');
		expect(live(container)).toBe('<opened>');
	});

	test.each([[1, '<right>', 'ti-circle-check'], [0, '<wrong>', 'ti-circle-x']])('選んであれば開いていて、文字とアイコンで示す（選択肢 %i）', async (voted, word, icon) => {
		const { container } = answer({ voted: [voted] });
		expect(panel(container)!.textContent).toContain(word);
		expect(panel(container)!.querySelector(`.${icon}`)).not.toBeNull();
		await settle();
		expect(live(container)).toBe('');
	});

	test('自分の票の知らせで開く。ほかの人の票と、ほかのノートの票では開かない', async () => {
		const { container } = answer();
		noteEvents.emit('pollVoted:n1', { userId: 'other', choice: 1 });
		noteEvents.emit('pollVoted:n2', { userId: 'me', choice: 1 });
		await settle();
		expect(panel(container)).toBeNull();
		noteEvents.emit('pollVoted:n1', { userId: 'me', choice: 2 });
		await settle();
		expect(panel(container)!.textContent).toContain('<wrong>');
		expect(live(container)).toBe('<wrong> <opened>');
	});

	test('開いたまま締め切りを過ぎると開く', async () => {
		const end = Date.now() + 1 * MIN;
		const { container } = answer({ expiresAt: end });
		clock.value = end - 1000;
		await settle();
		expect(panel(container)).toBeNull();
		clock.value = end;
		await settle();
		expect(panel(container)).not.toBeNull();
		expect(container.textContent).not.toMatch(/<right>|<wrong>/);
		expect(live(container)).toBe('<opened>');
	});

	test('締め切りを過ぎたあとに見たノートは、はじめから開いている', () => {
		const { container } = answer({ expiresAt: Date.now() - 1 });
		expect(panel(container)).not.toBeNull();
		expect(live(container)).toBe('');
	});

	test('複数選べる投票は、選んでも締め切りを過ぎても「答えを見る」だけ', async () => {
		const { container } = answer({ multiple: true, voted: [1], expiresAt: Date.now() - MIN });
		noteEvents.emit('pollVoted:n1', { userId: 'me', choice: 0 });
		await settle();
		expect(panel(container)).toBeNull();
		await fireEvent.click(showButton(container)!);
		expect(panel(container)!.textContent).toContain('because');
		expect(container.textContent).not.toMatch(/<right>|<wrong>/);
	});

	test('ログインしていなくても「答えを見る」で開ける', async () => {
		login.on = false;
		const { container } = answer();
		await fireEvent.click(showButton(container)!);
		expect(panel(container)!.textContent).toContain('because');
	});

	test('解説は文字だけ。改行は残り、リンクや飾りにならない', () => {
		const explanation = '**a**\nhttps://example.com/ [b](https://example.com) $[x4 c] <b>d</b> @me';
		const { container } = answer({ voted: [1], explanation });
		const text = panel(container)!.querySelector('[dir="auto"]')!;
		expect(text.textContent).toBe(explanation);
		expect(text.children).toHaveLength(0);
	});

	test.each(['mutedWords', 'hardMutedWords'] as const)('%s に当たる解説は隠し、押すと出す。自分の解説は隠さない', async key => {
		me[key] = [['secret']];
		const { container, unmount } = answer({ voted: [1], explanation: 'a secret' });
		expect(container.textContent).not.toContain('a secret');
		expect(container.textContent).toContain('<mutedExplanation>');
		await fireEvent.click([...container.querySelectorAll('button')].find(x => x.textContent?.includes('<showExplanation>'))!);
		expect(container.textContent).toContain('a secret');
		unmount();
		expect(answer({ voted: [1], explanation: 'a secret', userId: 'me' }).container.textContent).toContain('a secret');
	});

	test.each([false, true])('期限つきワードミュートに当たる解説も隠す。期限が過ぎたものでは隠さない（完全に隠す: %s）', hard => {
		const mute = (until: number) => setTimedMutes([{ id: 'a', words: 'secret', hard, until }]);
		mute(Date.now() + MIN);
		const { container, unmount } = answer({ voted: [1], explanation: 'a secret' });
		expect(container.textContent).not.toContain('a secret');
		expect(container.textContent).toContain('<mutedExplanation>');
		unmount();
		mute(Date.now() - MIN);
		expect(answer({ voted: [1], explanation: 'a secret' }).container.textContent).toContain('a secret');
	});
});

describe('ノートに足す所', () => {
	const mounted = async (component: object, note: Misskey.entities.Note) => {
		const view = mount(component, { note });
		await vi.waitFor(() => expect(view.container.querySelector('[role="status"]')).not.toBeNull());
		return view;
	};

	test.each([
		['5 分より前のノート', MkNote, 6 * MIN, true],
		['リアルタイムの更新を切ったとき', MkNote, 0, false],
		['リアルタイムの更新があるとき', MkNote, 0, true],
		['詳しい画面', MkNoteDetailed, 6 * MIN, true],
	])('選ぶと、答えが開いて票が 1 つだけ増える: %s', async (_, component, age, realtime) => {
		store.s.realtimeMode = realtime;
		const { container } = await mounted(component, quizNote({ age }));
		expect(panel(container)).toBeNull();
		await vote(container, 1);
		expect(panel(container)!.textContent).toContain('<right>');
		const votes = () => [...container.querySelectorAll('ul > li')].slice(0, 3).map(x => x.textContent?.match(/\((\d+)/)?.[1]);
		expect(votes()).toEqual(['3', '4', '3']);
		// ほかの人の票のあとに、サーバーからも自分の票が届く
		noteEvents.emit('pollVoted:n1', { userId: 'other', choice: 0 });
		noteEvents.emit('pollVoted:n1', { userId: 'me', choice: 1 });
		await settle();
		expect(votes()).toEqual(['4', '4', '3']);
		store.s.realtimeMode = true;
	});

	test('投票に失敗したら開かない', async () => {
		const { container } = await mounted(MkNote, quizNote());
		api.mockImplementation(async (endpoint: string) => {
			if (endpoint === 'notes/polls/vote') throw Object.assign(new Error(), { code: 'ALREADY_EXPIRED' });
		});
		const failed = vi.fn();
		process.once('unhandledRejection', failed);
		await vote(container, 1);
		await vi.waitFor(() => expect(failed).toHaveBeenCalled());
		expect(panel(container)).toBeNull();
	});

	test('引用や返信の中でも、選ぶと開く', async () => {
		const { container } = await mounted(MkSubNoteContent, quizNote({ age: 6 * MIN }));
		await vote(container, 0);
		expect(panel(container)!.textContent).toContain('<wrong>');
		// 本家の作りでは choices が書き換わらないので、投票の部品は結果の表示になるだけで「投票済み」にはならない
		expect(container.textContent).toContain('(3 votes)');
		expect(container.textContent).not.toContain(locales['en-US']._poll.voted);
	});

	test('よそのサーバーの人のノートでも、リンクがこのサーバーのものなら出す', async () => {
		const { container } = await mounted(MkNote, quizNote({ host: 'example.com' }));
		expect(showButton(container)).toBeDefined();
	});

	test.each([
		['壊れたリンク', quizNote({ text: `Q\n${quizLink({ correct: 1, explanation: '' }, 'a')!.replace('#1', '#x')}` })],
		['番号の外れ', quizNote({ correct: 3 })],
		['リンクの無い投票', quizNote({ text: 'Q' })],
		['投票の無いノート', { ...quizNote(), poll: undefined } as Misskey.entities.Note],
	])('何も足さない: %s', async (_, note) => {
		for (const component of [MkNote, MkNoteDetailed, MkSubNoteContent]) {
			const { container, unmount } = mount(component, { note });
			await settle();
			expect(container.textContent).toContain(note.text!.slice(0, 1));
			expect(container.querySelector('[role="status"]')).toBeNull();
			expect(showButton(container)).toBeUndefined();
			unmount();
		}
	});
});

describe('票を二重に数えない', () => {
	const capture = (o: PollOption = {}) => {
		let data: ReturnType<typeof useNoteCapture>['$note'];
		const view = render(defineComponent({ setup() {
			data = useNoteCapture({ note: quizNote({ age: 6 * MIN, ...o }), parentNote: null }).$note;
			return () => null;
		} }));
		const emit = (userId: string, choice: number) => noteEvents.emit('pollVoted:n1', { userId, choice });
		return { ...view, emit, votes: () => data.pollChoices.map(x => x.votes), voted: () => data.pollChoices.map(x => x.isVoted) };
	};

	test('自分の票が 2 回届いても、間にほかの人の票が入っても 1 つ', () => {
		const { emit, votes, voted } = capture();
		emit('me', 1);
		emit('me', 1);
		emit('a', 1);
		emit('b', 0);
		emit('me', 1);
		expect(votes()).toEqual([4, 5, 3]);
		expect(voted()).toEqual([false, true, false]);
	});

	test('複数選べる投票では、別の選択肢は 1 つずつ数える', () => {
		const { emit, votes, voted } = capture({ multiple: true });
		emit('me', 0);
		emit('me', 2);
		emit('me', 0);
		emit('me', 2);
		expect(votes()).toEqual([4, 3, 4]);
		expect(voted()).toEqual([true, false, true]);
	});

	test('読み込んだ時点で投票済みなら、遅れて届いた知らせを足さない。ほかの人の票は数える', () => {
		const { emit, votes } = capture({ voted: [1] });
		emit('me', 1);
		emit('a', 1);
		expect(votes()).toEqual([3, 4, 3]);
	});

	test('ログインしていないときは、これまでどおり', () => {
		login.on = false;
		const { emit, votes } = capture();
		emit('a', 1);
		emit('a', 1);
		expect(votes()).toEqual([3, 4, 3]);
	});
});

describe('答えのページ', () => {
	const page = (data: string | undefined) => render(MechQuizPage, { props: { data }, global: { directives, components: { ...components, PageWithHeader: { template: '<div><slot/></div>' } } } } as never);

	test('注意・正解の番号・解説を出す。# のうしろが変わると中身も変わる', async () => {
		const { container, rerender } = page(encodeQuiz({ correct: 2, explanation: 'first\n**b**' })!);
		expect(container.textContent).toContain('<pageWarning>');
		expect(container.textContent).toContain('<correctChoice 3>');
		expect(container.querySelector('[dir="auto"]')!.textContent).toBe('first\n**b**');
		await rerender({ data: encodeQuiz({ correct: 0, explanation: 'second' })! });
		expect(container.textContent).toContain('<correctChoice 1>');
		expect(container.textContent).toContain('second');
		expect(container.textContent).not.toContain('first');
	});

	test.each([[undefined, 'errorEmpty'], ['2abc', 'errorVersion'], ['10M', 'errorBroken'], ['1'.repeat(601), 'errorTooLong']])('読めないリンクでは理由を出し、注意も残す（%s）', (data, error) => {
		const { container } = page(data);
		expect(container.querySelector('[role="alert"]')!.textContent).toBe(`<${error}>`);
		expect(container.textContent).toContain('<pageWarning>');
		expect(container.textContent).not.toContain('<correctChoice');
	});

	test('ミュートした言葉の入った解説は隠す。別のリンクに替えたら、また隠す', async () => {
		me.mutedWords = [['secret']];
		const { container, rerender } = page(encodeQuiz({ correct: 0, explanation: 'secret 1' })!);
		await fireEvent.click(container.querySelector('button')!);
		expect(container.textContent).toContain('secret 1');
		await rerender({ data: encodeQuiz({ correct: 0, explanation: 'secret 2' })! });
		expect(container.textContent).not.toContain('secret 2');
	});

	test('ルーターは # のうしろを data として渡し、そこだけが変わったときも渡し直す', () => {
		const router = new Nirax([{ path: '/mech-quiz', component: {} as never, hash: 'data', loginRequired: false }, { path: '/:(*)', component: {} as never }], '/mech-quiz#10MEI', false, {} as never);
		expect(router.current.props.get('data')).toBe('10MEI');
		const changed = vi.fn();
		router.addListener('change', ctx => changed(ctx.resolved?.props.get('data')));
		router.replaceByPath('/mech-quiz#12AEE');
		expect(changed).toHaveBeenCalledWith('12AEE');
	});
});

describe('作る画面', () => {
	const open = (initialText = '', restored?: RestoredQuiz) => {
		const view = render(MkMechQuizDialog, { props: { initialText, restored }, global: { directives, components, stubs: {
			MkModalWindow: { emits: ['close', 'esc', 'closed'], template: '<div><button data-close @click="$emit(\'close\')"/><slot name="header"/><slot/><slot name="footer"/></div>', methods: { close(this: { $emit: (name: string) => void }) { this.$emit('closed'); } } },
			MkSelect: { props: ['modelValue', 'items'], emits: ['update:modelValue'], template: '<select :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><option v-for="x in items" :key="x.value" :value="x.value"/></select>' },
		} } } as never);
		const root = view.container;
		const areas = () => root.querySelectorAll('textarea');
		const inputs = () => [...root.querySelectorAll<HTMLInputElement>('li input:not([type="radio"])')];
		const radios = () => [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
		const button = (label: string) => [...root.querySelectorAll('button')].find(x => x.textContent?.includes(label) || x.getAttribute('aria-label') === label)!;
		const type = async (el: Element, value: string) => {
			await fireEvent.update(el, value);
			await settle();
		};
		return { ...view, root, areas, inputs, radios, button, type, problem: () => root.querySelector('[role="status"]')!.textContent };
	};

	test('足りないものを 1 つずつ知らせ、そろうと本文と投票を渡して閉じる', async () => {
		const { areas, inputs, radios, button, type, problem, emitted } = open();
		expect(problem()).toBe('<noQuestion>');
		await type(areas()[0], 'Q?');
		expect(problem()).toBe('<emptyChoice>');
		await type(inputs()[0], 'same');
		await type(inputs()[1], 'same');
		expect(problem()).toBe('<sameChoice>');
		await type(inputs()[1], 'other');
		expect(problem()).toBe('<noCorrect>');
		await fireEvent.click(button('<insert>'));
		expect(emitted('done')).toBeUndefined();
		await fireEvent.click(radios()[1]);
		await type(areas()[1], 'why');
		expect(problem()).toBe('');
		await fireEvent.click(button('<insert>'));
		await fireEvent.click(button('<insert>'));
		expect(emitted('done')).toEqual([[{
			text: `Q?\n${quizLink({ correct: 1, explanation: 'why', check: quizCheck(['same', 'other']) }, '<linkLabel>')}`,
			poll: { choices: ['same', 'other'], multiple: false, expiresAt: null, expiredAfter: null },
		}]]);
		expect(emitted('closed')).toHaveLength(1);
	});

	test('選択肢は 2 つから 6 つ。消しても正解の印は同じ選択肢に残り、正解を消すと選び直しになる', async () => {
		const { inputs, radios, button } = open();
		expect(button('<removeChoice 1>').disabled).toBe(true);
		for (let i = 0; i < 4; i++) await fireEvent.click(button('Add'));
		expect(inputs()).toHaveLength(6);
		await settle();
		expect(window.document.activeElement).toBe(inputs()[5]);
		expect(radios().map(x => x.getAttribute('aria-label'))).toContain('<markCorrect 6>');
		await fireEvent.click(button('You can'));
		expect(inputs()).toHaveLength(6);
		await fireEvent.click(radios()[2]);
		await fireEvent.click(button('<removeChoice 1>'));
		expect(radios().map(x => x.checked)).toEqual([false, true, false, false, false]);
		await fireEvent.click(button('<removeChoice 2>'));
		expect(radios().some(x => x.checked)).toBe(false);
	});

	test('書きかけの本文を問題に入れる。期限は投票の編集と同じ形で渡す', async () => {
		const { root, areas, inputs, radios, button, type, problem, emitted } = open('draft');
		expect(areas()[0].value).toBe('draft');
		await type(inputs()[0], 'a');
		await type(inputs()[1], 'b');
		await fireEvent.click(radios()[0]);
		const select = (i: number, value: string) => fireEvent.update(root.querySelectorAll('select')[i], value);
		await select(0, 'at');
		await type(root.querySelector('input[type="date"]')!, '2000-01-01');
		expect(problem()).toBe('<badDeadline>');
		await select(0, 'after');
		await select(1, 'hour');
		await type(root.querySelector('input[type="number"]')!, '0');
		expect(problem()).toBe('<badDeadline>');
		await type(root.querySelector('input[type="number"]')!, '3');
		await fireEvent.click(button('<insert>'));
		expect((emitted('done') as any)[0][0].poll).toMatchObject({ expiresAt: null, expiredAfter: 3 * 60 * MIN });
	});

	test('書いたあとで閉じるときは確かめる。何も書いていなければ、そのまま閉じる', async () => {
		const first = open('draft');
		await fireEvent.click(first.root.querySelector('[data-close]')!);
		expect(confirm).not.toHaveBeenCalled();
		expect(first.emitted('closed')).toHaveLength(1);
		cleanup();
		const { root, areas, type, emitted } = open();
		await type(areas()[0], 'Q');
		confirm.mockResolvedValueOnce({ canceled: true });
		await fireEvent.click(root.querySelector('[data-close]')!);
		await settle();
		expect(emitted('closed')).toBeUndefined();
		await fireEvent.click(root.querySelector('[data-close]')!);
		await settle();
		expect(confirm).toHaveBeenCalledTimes(2);
		expect(emitted('closed')).toHaveLength(1);
	});

	const restored = (o: Partial<RestoredQuiz> = {}): RestoredQuiz => ({ choices: ['a', 'b', 'c'], correct: 2, expiresAt: null, expiredAfter: null, ...o });
	const made = `Q\n${quizLink({ correct: 2, explanation: 'why', check: quizCheck(['a', 'b', 'c']) }, '<linkLabel>')}`;

	test('選択肢の行に、番号の名前が付く', async () => {
		const { root, button } = open();
		const rows = () => [...root.querySelectorAll('[role="group"]')];
		expect(rows().map(x => x.getAttribute('aria-label'))).toEqual(['Choice 1', 'Choice 2']);
		await fireEvent.click(button('Add'));
		expect(rows()[2].getAttribute('aria-label')).toBe('Choice 3');
		expect(rows()[2].querySelectorAll('input, button')).toHaveLength(3);
	});

	test.each([
		['無期限', {}, { expiresAt: null, expiredAfter: null }],
		['日時指定', { expiresAt: new Date(2099, 4, 6, 7, 8).getTime() }, { expiresAt: new Date(2099, 4, 6, 7, 8).getTime(), expiredAfter: null }],
		['経過指定', { expiredAfter: 90 * MIN }, { expiresAt: null, expiredAfter: 90 * MIN }],
	])('作ったクイズを開き直すと、そのまま同じものを渡せる: %s', async (_, o, deadline) => {
		const { areas, inputs, radios, button, problem, emitted } = open(made, restored(o));
		expect([...areas()].map(x => x.value)).toEqual(['Q', 'why']);
		expect(inputs().map(x => x.value)).toEqual(['a', 'b', 'c']);
		expect(radios().map(x => x.checked)).toEqual([false, false, true]);
		expect(problem()).toBe('');
		await fireEvent.click(button('<insert>'));
		expect(emitted('done')).toEqual([[{ text: made, poll: { choices: ['a', 'b', 'c'], multiple: false, ...deadline } }]]);
	});

	test('開き直した期限は、日時ならその日時、経過なら割り切れる大きい単位で出す', () => {
		const at = new Date(2099, 4, 6, 7, 8);
		const first = open(made, restored({ expiresAt: at.getTime() }));
		expect(first.root.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe(formatDateTimeString(at, 'yyyy-MM-dd'));
		expect(first.root.querySelector<HTMLInputElement>('input[type="time"]')!.value).toBe('07:08');
		cleanup();
		for (const [ms, n, unit] of [[2 * 24 * 60 * MIN, '2', 'day'], [36 * 60 * MIN, '36', 'hour'], [90 * MIN, '90', 'minute'], [61000, '61', 'second']] as const) {
			const { root, unmount } = open(made, restored({ expiredAfter: ms }));
			expect(root.querySelector<HTMLInputElement>('input[type="number"]')!.value).toBe(n);
			expect(root.querySelectorAll('select')[1].value).toBe(unit);
			unmount();
		}
	});

	test('正解が分からない、選択肢が 1 つしかない・多すぎるときは、直すところを知らせる', () => {
		const show = (o: Partial<RestoredQuiz>) => {
			const view = open(made, restored(o));
			const seen = [view.inputs().length, view.problem()];
			view.unmount();
			return seen;
		};
		expect(show({ correct: null })).toEqual([3, '<noCorrect>']);
		expect(show({ choices: ['a'], correct: 0 })).toEqual([2, '<emptyChoice>']);
		expect(show({ choices: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).toEqual([7, '<tooManyChoices 6>']);
	});

	test('開き直しただけなら、確かめずに閉じる。選択肢や正解を変えたら確かめる', async () => {
		const close = async (change?: (view: ReturnType<typeof open>) => unknown) => {
			confirm.mockClear();
			const view = open(made, restored({ expiredAfter: 90 * MIN }));
			await change?.(view);
			await fireEvent.click(view.root.querySelector('[data-close]')!);
			await settle();
			view.unmount();
			return confirm.mock.calls.length;
		};
		expect(await close()).toBe(0);
		expect(await close(view => fireEvent.click(view.button('Add')))).toBe(0);
		expect(await close(view => fireEvent.click(view.radios()[0]))).toBe(1);
		expect(await close(view => fireEvent.click(view.button('<removeChoice 1>')))).toBe(1);
	});
});
