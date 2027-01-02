/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 投稿欄が notes/create に送る中身。本文の組み立てを関数に分けても、送る JSON が 1 字も変わらないこと

import { cleanup, render } from '@testing-library/vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PostFormProps } from '@/types/post-form.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { popups } from '@/os.js';
import { store } from '@/store.js';
import { instance } from '@/instance.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';

const sent = vi.hoisted(() => [] as { endpoint: string; body: string }[]);
const answer = vi.hoisted(() => ({ create: null as null | (() => Response) }));
vi.hoisted(() => {
	window.fetch = (async (input: string, init: { body: string }) => {
		const endpoint = String(input).split('/api/')[1];
		if (endpoint !== 'notes/create') return new Promise(() => {});
		sent.push({ endpoint, body: init.body });
		return answer.create?.() ?? Response.json({ createdNote: { id: 'created', text: 'x' } });
	}) as unknown as typeof window.fetch;
});

const plugin = vi.hoisted(() => ({ handlers: [] as { handler: (note: Record<string, unknown>) => unknown }[] }));
vi.mock('@/plugin.js', () => ({
	getPluginHandlers: (type: string) => type === 'note_post_interruptor' ? plugin.handlers : [],
}));

const other = { id: 'other', username: 'other', host: null, avatarUrl: 'x' };
const accounts = vi.hoisted(() => ({ list: [] as { id: string; token: string | null }[], choose: null as null | ((account: unknown) => void) }));
vi.mock('@/accounts.js', () => ({
	getAccounts: async () => accounts.list,
	getAccountMenu: async (opts: { onChoose: (account: unknown) => void }) => {
		accounts.choose = opts.onChoose;
		return [];
	},
}));
vi.mock('@/i.js', async importOriginal => {
	const me = { id: 'me', username: 'me', host: null, token: 't', policies: {}, emojis: [], avatarUrl: 'x' };
	return { ...await importOriginal<typeof import('@/i.js')>(), $i: me, ensureSignin: () => me };
});
vi.mock('@/utility/achievements.js', () => ({ claimAchievement: () => {} }));

const { default: MkPostForm } = await import('@/components/MkPostForm.vue');

const file = (id: string) => ({ id, name: id, type: 'application/zip', isSensitive: false });
const user = { id: 'u1', username: 'alice', host: null, avatarUrl: 'x', emojis: {}, badgeRoles: [] };
const note = (extra: object = {}) => ({ id: 'n1', userId: 'u1', user, text: 'hello', cw: null, visibility: 'public', files: [], fileIds: [], createdAt: '2027-01-01T00:00:00.000Z', reactions: {}, reactionEmojis: {}, ...extra }) as unknown as NonNullable<PostFormProps['reply']>;

async function post(props: PostFormProps, before?: (view: ReturnType<typeof render>) => void | Promise<void>): Promise<string> {
	const view = render(MkPostForm, {
		props: { instant: true, ...props },
		global: { components, directives: { ...directives, panel: {} }, stubs: { MkNoteSimple: true, MkPostFormAttaches: true } },
	});
	// 下書きや「削除して編集」は、次の描画のあとに入る
	await new Promise(resolve => window.setTimeout(resolve, 10));
	await before?.(view);
	await new Promise(resolve => window.setTimeout(resolve, 0));
	view.getByTestId('post-form-submit').click();
	await vi.waitFor(() => expect(sent).toHaveLength(1));
	return sent[0].body;
}

const PLAIN = '"poll":null,"cw":null,"localOnly":false,"visibility":"public","reactionAcceptance":"nonSensitiveOnly","i":"t"}';

beforeEach(() => {
	instance.maxNoteTextLength = 3000;
	Object.assign(prefer.s, { defaultNoteLocalOnly: false, defaultNoteVisibility: 'public', rememberNoteVisibility: false, animation: false });
	store.set('postFormWithHashtags', false);
	store.set('postFormHashtags', '');
	window.localStorage.removeItem('drafts');
});
afterEach(() => {
	cleanup();
	popups.value = [];
	sent.length = 0;
	plugin.handlers = [];
	accounts.list = [];
	answer.create = null;
});

describe('送る中身', () => {
	test('普通の投稿。前後の空白も改行もそのまま', async () => {
		expect(await post({ initialText: ' a\n\n---\nb  ' })).toBe(`{"text":" a\\n\\n---\\nb  ",${PLAIN}`);
	});

	test('返信', async () => {
		expect(await post({ reply: note({ text: null }) })).toBe(`{"text":"@alice ","replyId":"n1",${PLAIN}`);
	});

	test('本文の無いリノートと、引用', async () => {
		expect(await post({ renote: note() })).toBe(`{"text":null,"renoteId":"n1",${PLAIN}`);
		cleanup();
		sent.length = 0;
		expect(await post({ renote: note(), initialText: 'q' })).toBe(`{"text":"q","renoteId":"n1",${PLAIN}`);
	});

	test('チャンネル。公開で連合なし', async () => {
		const channel = { id: 'c1', name: 'c', color: '#000', isSensitive: false, allowRenoteToExternal: true, userId: null };
		expect(await post({ channel, initialText: 'a', initialVisibility: 'home' })).toBe('{"text":"a","channelId":"c1","poll":null,"cw":null,"localOnly":true,"visibility":"public","reactionAcceptance":"nonSensitiveOnly","i":"t"}');
	});

	test('指名。連合なしは外れ、宛先が付く', async () => {
		expect(await post({ specified: user as never, initialText: 'a', initialLocalOnly: true })).toBe('{"text":"a","poll":null,"cw":null,"localOnly":false,"visibility":"specified","visibleUserIds":["u1"],"reactionAcceptance":"nonSensitiveOnly","i":"t"}');
	});

	test('連合なし・フォロワー限定・CW', async () => {
		expect(await post({ initialText: 'a', initialLocalOnly: true, initialVisibility: 'followers', initialCw: 'w' })).toBe('{"text":"a","poll":null,"cw":"w","localOnly":true,"visibility":"followers","reactionAcceptance":"nonSensitiveOnly","i":"t"}');
	});

	test('添付だけ', async () => {
		expect(await post({ initialFiles: [file('f1'), file('f2')] as never })).toBe(`{"text":null,"fileIds":["f1","f2"],${PLAIN}`);
	});

	test('投票', async () => {
		const poll = { choices: [{ text: 'x' }, { text: 'y' }], multiple: true, expiresAt: null };
		expect(await post({ initialNote: note({ text: 'a', poll, reactionAcceptance: 'likeOnly' }) }))
			.toBe('{"text":"a","poll":{"choices":["x","y"],"multiple":true,"expiresAt":null,"expiredAfter":null},"cw":null,"localOnly":false,"visibility":"public","reactionAcceptance":"likeOnly","i":"t"}');
	});

	describe('ハッシュタグの欄', () => {
		const withTags = (tags: string, text: string) => {
			store.set('postFormWithHashtags', true);
			store.set('postFormHashtags', tags);
			return post(text === '' ? { initialFiles: [file('f1')] as never } : { initialText: text });
		};
		test('末尾の行に文があれば、空白をはさむ', async () => {
			expect(await withTags(' a #b ', 'x\ny')).toBe(`{"text":"x\\ny #a #b",${PLAIN}`);
		});
		test('末尾の行が空なら、そこに書く。空白だけの行なら、その空白は残る', async () => {
			expect(await withTags('a', 'x\n')).toBe(`{"text":"x\\n#a",${PLAIN}`);
			cleanup();
			sent.length = 0;
			expect(await withTags('a', 'x\n ')).toBe(`{"text":"x\\n #a",${PLAIN}`);
		});
		test('本文が無ければ、タグだけになる', async () => {
			expect(await withTags('a  b', '')).toBe(`{"text":"#a # #b","fileIds":["f1"],${PLAIN}`);
		});
		test('欄が空白だけなら、何も足さない', async () => {
			expect(await withTags('  ', 'x')).toBe(`{"text":"x",${PLAIN}`);
		});
	});

	test('プラグイン。前から順に通り、失敗したものは飛ばす。タグを足したあとの中身を渡す', async () => {
		store.set('postFormWithHashtags', true);
		store.set('postFormHashtags', 'a');
		const given: unknown[] = [];
		plugin.handlers = [
			{ handler: data => { given.push(structuredClone(data)); data.text += '1'; return data; } },
			{ handler: data => { data.text = 'broken'; throw new Error('x'); } },
			{ handler: async data => ({ ...data, text: `${data.text as string}3`, extra: 1 }) },
		];
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(await post({ initialText: 'x' })).toBe(`{"text":"x #a13",${PLAIN.replace('"i"', '"extra":1,"i"')}`);
		expect(error).toHaveBeenCalledTimes(1);
		error.mockRestore();
		expect(given).toEqual([expect.objectContaining({ text: 'x #a', visibility: 'public' })]);
	});

	test('別のアカウントを選んだら、そのトークンで送る', async () => {
		accounts.list = [{ id: 'other', token: 'token-of-other' }];
		const body = await post({ initialText: 'a' }, async view => {
			view.container.querySelector<HTMLButtonElement>('header button:nth-of-type(2)')!.click();
			await vi.waitFor(() => expect(accounts.choose).not.toBeNull());
			accounts.choose!(other);
		});
		expect(body).toBe(`{"text":"a",${PLAIN.replace('"t"', '"token-of-other"')}`);
	});
});

describe('送ったあと', () => {
	test('うまくいったら知らせて、下書きを消し、タグを覚える', async () => {
		window.localStorage.setItem('hashtags', '["old"]');
		window.localStorage.setItem('drafts', '{"note:me":{},"reply:x":{}}');
		let posted = 0;
		const { globalEvents } = await import('@/events.js');
		const notes: string[] = [];
		const listen = (created: { id: string }) => { notes.push(created.id); };
		globalEvents.on('notePosted', listen as never);
		await post({ initialText: '#new x', onPosted: () => posted++ } as never);
		await vi.waitFor(() => expect(posted).toBe(1));
		globalEvents.off('notePosted', listen as never);
		expect(notes).toEqual(['created']);
		expect(window.localStorage.getItem('hashtags')).toBe('["new","old"]');
		expect(window.localStorage.getItem('drafts')).toBe('{"reply:x":{}}');
	});

	test('断られたら文を残し、理由を出して、もう一度押せる', async () => {
		answer.create = () => Response.json({ error: { message: 'no', code: 'X', id: 'e1' } }, { status: 400 });
		let view!: ReturnType<typeof render>;
		await post({ initialText: 'keep' }, v => { view = v; });
		await vi.waitFor(() => expect(popups.value).toHaveLength(1));
		expect(popups.value[0].props).toMatchObject({ type: 'error', text: 'no\ne1' });
		expect((view.getByTestId('post-form-text') as HTMLTextAreaElement).value).toBe('keep');
		expect((view.getByTestId('post-form-submit') as HTMLButtonElement).disabled).toBe(false);
		expect(view.getByLabelText(i18n.ts._mech._postTools.title)).toBeTruthy();
	});
});
