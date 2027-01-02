/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 投稿欄の「続けて投稿」と「クイズ」: 道具のメニューから出し終えるまで、止まったとき、投稿欄の後始末

import { cleanup, fireEvent, render } from '@testing-library/vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Fragment, defineComponent, h, nextTick } from 'vue';
import type { PostFormProps } from '@/types/post-form.js';
import type { Thread } from '@/utility/mech-thread-post.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { globalEvents } from '@/events.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { popups } from '@/os.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';

const network = vi.hoisted(() => {
	const holder = { respond: null as null | ((input: string, init: { body: string }) => Promise<Response>) };
	// 読み込みの途中からの問い合わせには、返事をしない
	window.fetch = ((input: string, init: { body: string }) => holder.respond?.(input, init) ?? new Promise(() => {})) as never;
	return holder;
});

type Sent = Record<string, unknown> & { text: string };
const server = { creates: [] as Sent[], deletes: [] as string[], notes: [] as Record<string, unknown>[], refuse: [] as number[], calls: 0 };
network.respond = async (input, init) => {
	const endpoint = input.split('/api/')[1];
	const body = JSON.parse(init.body);
	if (endpoint === 'users/notes' || endpoint === 'notes/replies') return Response.json(server.notes);
	if (endpoint === 'notes/delete') {
		server.deletes.push(body.noteId);
		return new Response(null, { status: 204 });
	}
	if (endpoint !== 'notes/create') return await new Promise(() => {});
	if (server.refuse.includes(++server.calls)) return Response.json({ error: { code: 'CONTAINS_PROHIBITED_WORDS', message: 'no good', id: 'x' } }, { status: 400 });
	server.creates.push(body);
	return Response.json({ createdNote: { id: `n${server.creates.length}`, userId: 'me', text: body.text, createdAt: '2027-01-01T00:00:00.000Z' } });
};

const accounts = vi.hoisted(() => ({ choose: null as null | ((account: unknown) => void) }));
vi.mock('@/accounts.js', () => ({
	getAccounts: async () => [{ id: 'other', token: 'token-of-other' }],
	getAccountMenu: async (opts: { onChoose: (account: unknown) => void }) => {
		accounts.choose = opts.onChoose;
		return [];
	},
}));
vi.mock('@/i.js', async importOriginal => {
	const me = { id: 'me', username: 'me', host: null, token: 't', policies: { scheduledNoteLimit: 1 }, emojis: [], avatarUrl: 'x' };
	return { ...await importOriginal<typeof import('@/i.js')>(), $i: me, ensureSignin: () => me };
});
vi.mock('@/utility/achievements.js', () => ({ claimAchievement: () => {} }));

const { default: MkPostForm } = await import('@/components/MkPostForm.vue');
const ts = i18n.ts._mech._thread;
const tsx = i18n.tsx._mech._thread;

const global = { components, directives: { ...directives, panel: {} }, stubs: { MkNoteSimple: true } };
/** 続けて投稿の画面だけを実際に描く。ほかの窓（メニュー・確認）は popups を直接押す */
const Host = defineComponent(() => () => h(Fragment, popups.value.filter(p => 'accountId' in p.props).map(p => h(p.component, {
	key: p.id, ...p.props, ...Object.fromEntries(Object.entries(p.events).map(([name, f]) => [`on${name[0].toUpperCase()}${name.slice(1)}`, f])),
}))));

let posted = 0;
const noted: string[] = [];
const onNote = (note: { id: string }) => { noted.push(note.id); };

const settle = () => new Promise(resolve => window.setTimeout(resolve, 20));
const button = (label: string) => {
	const found = [...window.document.querySelectorAll('button')].find(b => b.textContent!.trim() === label);
	if (found == null) throw new Error(`${label} が無い: ${[...window.document.querySelectorAll('button')].map(b => b.textContent!.trim()).filter(x => x).join(' / ')}`);
	return found;
};
const press = async (label: string) => {
	await fireEvent.click(button(label));
	await settle();
};
const parts = () => [...window.document.querySelectorAll<HTMLTextAreaElement>('ol textarea')].map(t => t.value);
const status = () => window.document.querySelector('[role=status]')!.textContent!.trim();
const formText = () => window.document.querySelector<HTMLTextAreaElement>('[data-testid=post-form-text]')!.value;
const waitFor = (f: () => void) => vi.waitFor(f, { timeout: 10_000 });
/** いちばん新しい確認の窓に答える */
const answer = async (result: string | null) => {
	await waitFor(() => expect('actions' in popups.value.at(-1)!.props || 'text' in popups.value.at(-1)!.props).toBe(true));
	const dialog = popups.value.at(-1)!;
	(dialog.events as { done: (x: unknown) => void; closed: () => void }).done({ canceled: result == null, result: result ?? undefined });
	(dialog.events as { closed: () => void }).closed();
	await settle();
};

type Item = { text?: string; caption?: string; action?: () => void };

async function openMenu(): Promise<Item[]> {
	const before = popups.value.length;
	window.document.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.ts._mech._postTools.title}"]`)!.click();
	await waitFor(() => expect(popups.value).toHaveLength(before + 1));
	const menu = popups.value.pop()!;
	return (menu.props as { items: Item[] }).items;
}

async function choose(label: string) {
	(await openMenu()).find(item => item.text === label)!.action!();
	// 「読み込み中」の窓は数えない
	await waitFor(() => expect(popups.value.filter(p => !('showing' in p.props)).length).toBeGreaterThan(0));
	await settle();
}

async function open(props: PostFormProps) {
	render(Host, { global });
	render(MkPostForm, { props: { instant: true, ...props, onPosted: () => { posted++; } } as never, global });
	await settle();
}

beforeEach(() => {
	instance.maxNoteTextLength = 3000;
	Object.assign(prefer.s, { defaultNoteLocalOnly: false, defaultNoteVisibility: 'public', rememberNoteVisibility: false, animation: false });
	store.set('postFormWithHashtags', false);
	store.set('postFormHashtags', '');
	Object.assign(server, { creates: [], deletes: [], notes: [], refuse: [], calls: 0 });
	posted = 0;
	noted.length = 0;
	globalEvents.on('notePosted', onNote as never);
});
afterEach(() => {
	globalEvents.off('notePosted', onNote as never);
	cleanup();
	popups.value = [];
	window.localStorage.removeItem('miux:mechThread:me');
	window.localStorage.removeItem('miux:mechThread:other');
});

const TEXT = 'first\n---\nsecond\n---\nthird';
const stored = (id = 'me') => JSON.parse(window.localStorage.getItem(`miux:mechThread:${id}`) ?? 'null') as Thread | null;

describe('出し終えるまで', () => {
	test('分けた結果を見せ、順に出し、投稿欄の後始末は 1 回だけ', async () => {
		store.set('postFormWithHashtags', true);
		store.set('postFormHashtags', 'mech');
		await open({ initialText: TEXT, initialCw: 'w', initialFiles: [{ id: 'f1', name: 'f', type: 'x' }] as never });
		await choose(ts.title);
		expect(parts()).toEqual(['first', 'second', 'third']);
		expect(window.document.body.textContent).toContain(ts.firstOnly);
		await press(tsx.submit({ n: 3 }));
		await waitFor(() => expect(status()).toBe(tsx.done({ n: 3 })));
		const common = { cw: 'w', poll: null, localOnly: false, reactionAcceptance: 'nonSensitiveOnly', i: 't' };
		expect(server.creates).toEqual([
			{ ...common, text: 'first\n1/3 #mech', fileIds: ['f1'], visibility: 'public' },
			{ ...common, text: 'second\n2/3 #mech', replyId: 'n1', visibility: 'home' },
			{ ...common, text: 'third\n3/3 #mech', replyId: 'n2', visibility: 'home' },
		]);
		await waitFor(() => expect(posted).toBe(1));
		expect(noted).toEqual(['n1', 'n2', 'n3']);
		expect(formText()).toBe('');
		expect(stored()).toBeNull();
	}, 30_000);

	test('番号を外し、2 件目からも同じ公開範囲にできる。直した文が出る', async () => {
		await open({ initialText: TEXT });
		await choose(ts.title);
		await fireEvent.click([...window.document.querySelectorAll('[role=checkbox]')].find(x => x.textContent!.includes(ts.followingSame))!);
		await fireEvent.click([...window.document.querySelectorAll('span')].find(x => x.textContent === ts.numbered && x.children.length === 0)!);
		await settle();
		const area = window.document.querySelectorAll<HTMLTextAreaElement>('ol textarea')[1];
		await fireEvent.update(area, 'changed');
		await press(tsx.submit({ n: 3 }));
		await waitFor(() => expect(server.creates).toHaveLength(3));
		expect(server.creates.map(c => [c.text, c.visibility])).toEqual([['first', 'public'], ['changed', 'public'], ['third', 'public']]);
	}, 30_000);

	test('1 件の上限を超えた本文は、普通には出せないが、続けて投稿なら出せる', async () => {
		await open({ initialText: 'あ'.repeat(4000) });
		expect(window.document.querySelector<HTMLButtonElement>('[data-testid=post-form-submit]')!.disabled).toBe(true);
		await choose(ts.title);
		expect(parts()).toHaveLength(9);
		await press(tsx.submit({ n: 9 }));
		await waitFor(() => expect(status()).toBe(tsx.done({ n: 9 })));
		expect(server.creates.every(c => c.text.length <= 500)).toBe(true);
	}, 30_000);

	test('10 件に収まらない・1 件に収まる・3,000 字を超えるものは、出す前に止める', async () => {
		await open({ initialText: 'あ'.repeat(6000) });
		await choose(ts.title);
		expect(status()).toBe(tsx.tooMany({ max: 10 }));
		expect(button(tsx.submit({ n: 0 })).disabled).toBe(true);
		cleanup();
		popups.value = [];
		await open({ initialText: 'short' });
		await choose(ts.title);
		expect(status()).toBe(ts.single);
		cleanup();
		popups.value = [];
		await open({ initialText: `a\n\n$$\n${'x'.repeat(3000)}\n$$` });
		await choose(ts.title);
		expect(status()).toBe(tsx.tooLong({ max: 3000 }));
		expect(button(tsx.submit({ n: 2 })).disabled).toBe(true);
	}, 30_000);

	test('すべて削除は、件数を見せて確かめてから', async () => {
		await open({ initialText: 'a\n---\nb' });
		await choose(ts.title);
		await press(tsx.submit({ n: 2 }));
		await waitFor(() => expect(status()).toBe(tsx.done({ n: 2 })));
		await press(tsx.deleteAll({ n: 2 }));
		expect(popups.value.at(-1)!.props).toMatchObject({ text: tsx.deleteConfirm({ n: 2 }) });
		await answer(null);
		expect(server.deletes).toEqual([]);
		await press(tsx.deleteAll({ n: 2 }));
		await answer('ok');
		await waitFor(() => expect(status()).toBe(ts.deleted));
		expect(server.deletes).toEqual(['n2', 'n1']);
	}, 30_000);
});

describe('始める前', () => {
	test('予約が入っているときと、本文が無いときと、投票が途中のときは始めない', async () => {
		const alerted = async (text: string) => {
			await choose(ts.title);
			expect(popups.value.at(-1)!.props).toMatchObject({ text });
			popups.value = [];
		};
		await open({ initialNote: { text: 'a\n---\nb', visibility: 'public', poll: { choices: [{ text: 'x' }], multiple: false, expiresAt: null } } as never });
		await alerted(ts.notReady);
		cleanup();
		await open({});
		await alerted(ts.empty);
		cleanup();
		window.localStorage.setItem('drafts', JSON.stringify({ 'note:me': { data: { text: TEXT, useCw: false, cw: null, visibility: 'public', localOnly: false, files: [], poll: null, quoteId: null, reactionAcceptance: null, scheduledAt: 9e12 } } }));
		await open({ instant: false });
		await alerted(ts.scheduled);
		window.localStorage.removeItem('drafts');
	}, 30_000);

	test('投稿の前の確認でやめたら、何も出さずに直せる画面へ戻る。「ホームに」を選ぶと 1 件目もホーム', async () => {
		await open({ initialText: '$[x2 a]\n---\nb' });
		await choose(ts.title);
		await press(tsx.submit({ n: 2 }));
		await answer('cancel');
		expect(server.creates).toEqual([]);
		expect(button(tsx.submit({ n: 2 })).disabled).toBe(false);
		await press(tsx.submit({ n: 2 }));
		await answer('home');
		await waitFor(() => expect(server.creates).toHaveLength(2));
		expect(server.creates.map(c => c.visibility)).toEqual(['home', 'home']);
	}, 30_000);
});

describe('止まったとき', () => {
	test('1 件目で断られたら、閉じても投稿欄の文が残り、残りは置かない', async () => {
		server.refuse = [1];
		await open({ initialText: TEXT });
		await choose(ts.title);
		await press(tsx.submit({ n: 3 }));
		await waitFor(() => expect(status()).toBe(`${tsx.refused({ message: 'no good' })} ${ts.nothingPosted}`));
		window.document.querySelector<HTMLButtonElement>('[data-testid=modal-window-close]')!.click();
		await settle();
		expect(formText()).toBe(TEXT);
		expect(stored()).toBeNull();
		expect(posted).toBe(0);
		expect(window.document.querySelector<HTMLButtonElement>('[data-testid=post-form-submit]')!.disabled).toBe(false);
	}, 30_000);

	test('途中で断られたら、その場で直して続きから出せる', async () => {
		server.refuse = [2];
		await open({ initialText: TEXT });
		await choose(ts.title);
		await press(tsx.submit({ n: 3 }));
		await waitFor(() => expect(status()).toContain(tsx.stopped({ n: 1, left: 2 })));
		expect(parts()).toEqual(['second', 'third']);
		await fireEvent.update(window.document.querySelector<HTMLTextAreaElement>('ol textarea')!, 'better');
		await press(ts.resume);
		await waitFor(() => expect(status()).toBe(tsx.done({ n: 3 })));
		expect(server.creates.map(c => [c.text, c.replyId])).toEqual([['first\n1/3', undefined], ['better\n2/3', 'n1'], ['third\n3/3', 'n2']]);
		await waitFor(() => expect(posted).toBe(1));
		expect(noted).toEqual(['n1', 'n2', 'n3']);
	}, 30_000);

	test('止まったところで出した分を消すと、初めから出し直せる', async () => {
		server.refuse = [3];
		await open({ initialText: TEXT });
		await choose(ts.title);
		await press(tsx.submit({ n: 3 }));
		await waitFor(() => expect(status()).toContain(tsx.stopped({ n: 2, left: 1 })));
		await press(tsx.deleteAll({ n: 2 }));
		await answer('ok');
		await waitFor(() => expect(status()).toBe(ts.nothingPosted));
		expect(server.deletes).toEqual(['n2', 'n1']);
		expect(stored()).toMatchObject({ noteIds: [] });
		expect(parts()).toEqual(['first', 'second', 'third']);
		await press(ts.resume);
		await waitFor(() => expect(status()).toBe(tsx.done({ n: 3 })));
		expect(server.creates.slice(2).map(c => c.replyId)).toEqual([undefined, 'n3', 'n4']);
		await waitFor(() => expect(posted).toBe(1));
	}, 30_000);

	test('途中で閉じたら投稿欄は片付き、次に開いたメニューから残りを出せる。別のアカウントには出ない', async () => {
		server.refuse = [2];
		await open({ initialText: TEXT });
		await choose(ts.title);
		await press(tsx.submit({ n: 3 }));
		await waitFor(() => expect(status()).toContain(tsx.stopped({ n: 1, left: 2 })));
		window.document.querySelector<HTMLButtonElement>('[data-testid=modal-window-close]')!.click();
		await waitFor(() => expect(posted).toBe(1));
		expect(formText()).toBe('');
		expect(noted).toEqual(['n1']);
		expect(stored()).toMatchObject({ noteIds: ['n1'], parts: ['first', 'second', 'third'] });
		popups.value = [];

		window.document.querySelector<HTMLButtonElement>('header button:nth-of-type(2)')!.click();
		await waitFor(() => expect(popups.value).toHaveLength(1));
		popups.value = [];
		accounts.choose!({ id: 'other', username: 'other', host: null, avatarUrl: 'x' });
		expect((await openMenu()).some(item => item.text === ts.resume)).toBe(false);
		accounts.choose!({ id: 'me' });

		expect((await openMenu())[0]).toMatchObject({ text: ts.resume, caption: tsx.resumeCaption({ n: 2 }) });
		await choose(ts.resume);
		expect(parts()).toEqual(['second', 'third']);
		await press(ts.resume);
		await waitFor(() => expect(status()).toBe(tsx.done({ n: 3 })));
		expect(server.creates.map(c => c.text)).toEqual(['first\n1/3', 'second\n2/3', 'third\n3/3']);
		expect(noted).toEqual(['n1', 'n2', 'n3']);
		expect(posted).toBe(1);
		expect(stored()).toBeNull();
	}, 30_000);

	test('出ているか分からないときは、選ぶまで次を出さない。選んだノートにつなぐ', async () => {
		const rest = { v: 1, id: 'z', accountId: 'me', parts: ['a', 'b'], base: { text: null, visibility: 'public', cw: null }, tags: null, numbered: false, following: 'home', noteIds: [], sending: { text: 'a', seen: null } };
		window.localStorage.setItem('miux:mechThread:me', JSON.stringify(rest));
		server.notes = [{ id: 'mine', userId: 'me', text: 'a', replyId: null, createdAt: '2027-01-01T00:00:00.000Z' }];
		await open({});
		await choose(ts.resume);
		await waitFor(() => expect(status()).toBe(tsx.unknown({ n: 1 })));
		expect(server.creates).toEqual([]);
		await press(tsx.isThis({ n: 1 }));
		await waitFor(() => expect(status()).toBe(tsx.done({ n: 2 })));
		expect(server.creates).toMatchObject([{ text: 'b', replyId: 'mine', visibility: 'home' }]);
	}, 30_000);

	test('前の残りがあるまま新しく始めると、どうするかを聞く', async () => {
		const rest = { v: 1, id: 'z', accountId: 'me', parts: ['a', 'b'], base: { text: null, visibility: 'public', cw: null }, tags: null, numbered: false, following: 'home', noteIds: ['n0'], sending: null };
		window.localStorage.setItem('miux:mechThread:me', JSON.stringify(rest));
		await open({ initialText: TEXT });
		await choose(ts.title);
		expect(popups.value.at(-1)!.props).toMatchObject({ text: tsx.existing({ n: 1 }) });
		await answer('cancel');
		expect(stored()).not.toBeNull();
		await choose(ts.title);
		await answer('discard');
		await waitFor(() => expect(parts()).toEqual(['first', 'second', 'third']));
		expect(stored()).toBeNull();
	}, 30_000);
});

describe('クイズ', () => {
	test('できた本文と投票を投稿欄に入れる。投票があるときは、置き換えてよいかを聞く', async () => {
		await open({ initialText: 'question?' });
		const poll = (x: string) => ({ choices: [x, 'y'], multiple: false, expiresAt: null, expiredAfter: null });
		const make = async (text: string, x: string) => {
			await waitFor(() => expect(popups.value.at(-1)!.props).toHaveProperty('initialText'));
			const { events } = popups.value.at(-1)! as unknown as { events: { done: (quiz: unknown) => void; closed: () => void } };
			events.done({ text, poll: poll(x) });
			events.closed();
			await nextTick();
			await settle();
		};
		await choose(i18n.ts._mech._quiz.title);
		expect(popups.value.at(-1)!.props).toEqual({ initialText: 'question?' });
		await make('made', 'x');
		expect(formText()).toBe('made');
		(await openMenu()).find(item => item.text === i18n.ts._mech._quiz.title)!.action!();
		await settle();
		expect(popups.value.at(-1)!.props).toMatchObject({ text: ts.replacePoll });
		await answer('ok');
		await make('again', 'z');
		window.document.querySelector<HTMLButtonElement>('[data-testid=post-form-submit]')!.click();
		await waitFor(() => expect(server.creates).toHaveLength(1));
		expect(server.creates[0]).toMatchObject({ text: 'again', poll: poll('z') });
	}, 30_000);
});
