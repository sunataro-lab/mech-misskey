/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 続けて投稿の送り方: 送る中身、失敗と続きから、返事が届かなかったときに二重に出ないこと、タブとアカウント、消す間隔

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { NotePostData } from '@/utility/mech-post-data.js';
import type { Thread, ThreadDecision, ThreadOutcome, ThreadRunOptions } from '@/utility/mech-thread-post.js';

type Posted = { id: string; userId: string; text: string | null; replyId: string | null; renoteId: string | null; channelId: string | null; at: number };
type Reply = 'ok' | 'lost-posted' | 'lost-late' | 'lost' | 'hang-posted' | 'html' | 'internal-posted' | { code: string };

/** 投稿と返信の一覧だけを持つサーバー。返事の返し方を 1 件ずつ決められる。本物と同じく、後から出したものほど id が大きい */
const server = {
	notes: [] as Posted[],
	plan: [] as Reply[],
	requests: [] as { endpoint: string; body: Record<string, unknown>; at: number }[],
	lookFails: false,
	nextId: 0,
	deletePlan: [] as (Reply | undefined)[],
};

const error = (code: string, status = 400) => Response.json({ error: { code, message: `message of ${code}`, id: 'x', kind: 'client' } }, { status });

async function respond(input: string, init: { body: string; signal?: AbortSignal }): Promise<Response> {
	const endpoint = input.split('/api/')[1];
	const body = JSON.parse(init.body);
	server.requests.push({ endpoint, body, at: Date.now() });
	const visible = () => server.notes.filter(n => n.at <= Date.now()).reverse();
	const userId = body.i === 'token-of-other' ? 'other' : 'me';
	if (endpoint === 'users/notes') {
		if (server.lookFails) throw new TypeError('Failed to fetch');
		return Response.json(visible().filter(n => n.userId === body.userId).slice(0, body.limit));
	}
	if (endpoint === 'notes/replies') {
		if (server.lookFails) throw new TypeError('Failed to fetch');
		return Response.json(visible().filter(n => n.replyId === body.noteId));
	}
	if (endpoint === 'notes/delete') {
		const plan = server.deletePlan.shift() ?? 'ok';
		if (typeof plan === 'object') return error(plan.code);
		if (plan === 'lost') throw new TypeError('Failed to fetch');
		if (!server.notes.some(n => n.id === body.noteId)) return error('NO_SUCH_NOTE');
		server.notes = server.notes.filter(n => n.id !== body.noteId);
		if (plan === 'lost-posted') throw new TypeError('Failed to fetch');
		return new Response(null, { status: 204 });
	}
	if (endpoint !== 'notes/create') throw new Error(endpoint);
	const plan = server.plan.shift() ?? 'ok';
	if (typeof plan === 'object') return error(plan.code);
	const note = { id: `n${++server.nextId}`, userId, text: body.text?.trim() ?? null, replyId: body.replyId ?? null, renoteId: body.renoteId ?? null, channelId: body.channelId ?? null, at: Date.now() };
	if (plan !== 'lost') server.notes.push(note);
	if (plan === 'lost-late') note.at += 5000;
	if (plan === 'html') return new Response('<html>', { status: 502 });
	if (plan === 'internal-posted') return error('INTERNAL_ERROR', 500);
	if (plan === 'hang-posted') {
		return await new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
	}
	if (plan !== 'ok') throw new TypeError('Failed to fetch');
	return Response.json({ createdNote: note });
}

vi.spyOn(window, 'fetch').mockImplementation(respond as never);

const plugin = vi.hoisted(() => ({ handlers: [] as { handler: (note: Record<string, unknown>) => unknown }[] }));
vi.mock('@/plugin.js', () => ({ getPluginHandlers: () => plugin.handlers }));
vi.mock('@/i.js', () => ({ $i: { id: 'me', token: 't' } }));

const { createThread, clearThread, deleteThreadNotes, followingVisibility, loadThread, rewindThread, runThread, saveEditedThread, threadNoteData } = await import('@/utility/mech-thread-post.js');

const base: NotePostData = { text: null, poll: null, cw: null, localOnly: false, visibility: 'public', reactionAcceptance: null };
const thread = (init: Partial<Parameters<typeof createThread>[0]> = {}) => createThread({ accountId: 'me', parts: ['a', 'b', 'c'], base, tags: null, numbered: false, following: 'home', ...init });
const KEY = 'miux:mechThread:me';

let posted: string[] = [];

async function run(t: Thread, options: Partial<ThreadRunOptions> = {}, decision: ThreadDecision | null = null): Promise<ThreadOutcome> {
	const result = runThread(t, { token: undefined, stored: true, onPosted: note => { posted.push(note.id); }, onLooking: () => {}, shouldStop: () => false, ...options }, decision);
	await vi.runAllTimersAsync();
	return await result;
}

const creates = () => server.requests.filter(r => r.endpoint === 'notes/create').map(r => r.body);
const texts = () => server.notes.map(n => n.text);

beforeEach(() => {
	vi.useFakeTimers({ now: 1_000_000 });
	Object.assign(server, { notes: [], plan: [], requests: [], lookFails: false, nextId: 0, deletePlan: [] });
	plugin.handlers = [];
	posted = [];
	window.localStorage.removeItem(KEY);
	window.localStorage.removeItem('miux:mechThread:other');
});
afterEach(() => {
	vi.useRealTimers();
	Reflect.deleteProperty(window.navigator, 'locks');
});

describe('送る中身', () => {
	test('1 つ目の公開範囲と、2 つ目からの公開範囲', () => {
		expect(followingVisibility('public', 'home', false)).toBe('home');
		expect(followingVisibility('public', 'same', false)).toBe('public');
		for (const choice of ['home', 'same'] as const) {
			expect(followingVisibility('home', choice, false)).toBe('home');
			expect(followingVisibility('followers', choice, false)).toBe('followers');
			expect(followingVisibility('specified', choice, false)).toBe('specified');
			expect(followingVisibility('public', choice, true)).toBe('public');
		}
	});

	test('添付・投票・引用は 1 つ目だけ。返信先は前の自分のノート。ほかは全部に付く', async () => {
		const poll = { choices: ['x', 'y'], multiple: false, expiresAt: null, expiredAfter: null };
		const t = thread({
			base: { ...base, fileIds: ['f'], replyId: 'r', renoteId: 'q', poll, cw: 'w', localOnly: true, visibility: 'specified', visibleUserIds: ['u'], reactionAcceptance: 'likeOnly' },
			tags: 'tag', numbered: true,
		});
		expect(await run(t)).toEqual({ type: 'done' });
		const common = { cw: 'w', localOnly: true, visibility: 'specified', visibleUserIds: ['u'], reactionAcceptance: 'likeOnly', i: 't' };
		expect(creates()).toEqual([
			{ ...common, text: 'a\n1/3 #tag', fileIds: ['f'], replyId: 'r', renoteId: 'q', poll },
			{ ...common, text: 'b\n2/3 #tag', replyId: 'n1', poll: null },
			{ ...common, text: 'c\n3/3 #tag', replyId: 'n2', poll: null },
		]);
	});

	test('チャンネルでは、全部がそのチャンネルに出る', () => {
		const t = thread({ base: { ...base, channelId: 'c', localOnly: true } });
		t.noteIds = ['n1'];
		expect(threadNoteData(t, 1)).toMatchObject({ channelId: 'c', replyId: 'n1', visibility: 'public', localOnly: true });
	});

	test('プラグインは 1 つごとに通る', async () => {
		plugin.handlers = [{ handler: data => ({ ...data, text: `${data.text as string}!` }) }];
		await run(thread());
		expect(texts()).toEqual(['a!', 'b!', 'c!']);
	});
});

describe('順番と、止まったとき', () => {
	test('1 つずつ返事を待って順に出し、終わったら残りを消す', async () => {
		const t = thread();
		expect(await run(t)).toEqual({ type: 'done' });
		expect(texts()).toEqual(['a', 'b', 'c']);
		expect(posted).toEqual(['n1', 'n2', 'n3']);
		expect(window.localStorage.getItem(KEY)).toBeNull();
	});

	test('断られたら止まり、残りを置く。続きから出すと、残りだけが出る。トークンは置かない', async () => {
		server.plan = ['ok', { code: 'RATE_LIMIT_EXCEEDED' }];
		expect(await run(thread())).toMatchObject({ type: 'refused', error: { code: 'RATE_LIMIT_EXCEEDED', message: 'message of RATE_LIMIT_EXCEEDED' } });
		const rest = loadThread('me')!;
		expect(rest).toMatchObject({ parts: ['a', 'b', 'c'], noteIds: ['n1'], sending: null });
		expect(window.localStorage.getItem(KEY)).not.toContain('"i"');
		expect(await run(rest)).toEqual({ type: 'done' });
		expect(texts()).toEqual(['a', 'b', 'c']);
		expect(server.notes.map(n => n.replyId)).toEqual([null, 'n1', 'n2']);
	});

	test('「止める」を押すと、いまの 1 つを出し終えてから止まる', async () => {
		expect(await run(thread(), { shouldStop: () => posted.length === 2 })).toEqual({ type: 'stopped' });
		expect(texts()).toEqual(['a', 'b']);
		expect(loadThread('me')!.noteIds).toEqual(['n1', 'n2']);
	});

	test('端末に置けなくても、そのまま出せる', async () => {
		const full = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
		server.plan = ['ok', { code: 'X' }];
		const t = thread();
		expect(await run(t)).toMatchObject({ type: 'refused' });
		expect(await run(t, { stored: false })).toEqual({ type: 'done' });
		expect(texts()).toEqual(['a', 'b', 'c']);
		full.mockRestore();
	});
});

describe('返事が届かなかったとき', () => {
	const cases: [string, Reply][] = [['すぐ出ていた', 'lost-posted'], ['遅れて出た', 'lost-late'], ['時間切れ', 'hang-posted'], ['途中の機械が返したエラー', 'html'], ['サーバーの内部エラー', 'internal-posted']];
	test.each(cases)('%s: 1 つ目でも 2 つ目からでも、出し直さずに進む', async (_, reply) => {
		for (const at of [0, 1, 2]) {
			Object.assign(server, { notes: [], requests: [], nextId: 0, plan: [...Array(at).fill('ok'), reply] });
			posted = [];
			expect(await run(thread())).toEqual({ type: 'done' });
			expect(texts()).toEqual(['a', 'b', 'c']);
			expect(server.notes.map(n => n.replyId)).toEqual([null, 'n1', 'n2']);
			expect(posted).toEqual(['n1', 'n2', 'n3']);
			expect(creates()).toHaveLength(3);
		}
	});

	test('出ていなければ、数秒あけて 2 回見てから、本人に聞く。自動では出し直さない', async () => {
		for (const at of [0, 1]) {
			Object.assign(server, { notes: [], requests: [], nextId: 0, plan: [...Array(at).fill('ok'), 'lost'] });
			window.localStorage.removeItem(KEY);
			const t = thread();
			const outcome = await run(t);
			expect(outcome).toMatchObject({ type: 'unknown' });
			expect((outcome as unknown as { notes: Posted[] }).notes).toEqual([]);
			expect(creates()).toHaveLength(at + 1);
			const looks = server.requests.slice(server.requests.findIndex(r => r.endpoint === 'notes/create' && r.body.text === (at === 0 ? 'a' : 'b')) + 1);
			expect(looks.map(r => r.endpoint)).toEqual(at === 0 ? ['users/notes', 'users/notes'] : ['notes/replies', 'notes/replies']);
			expect(looks[1].at - looks[0].at).toBeGreaterThanOrEqual(3000);
			expect(loadThread('me')!.sending).toMatchObject({ text: at === 0 ? 'a' : 'b' });
			expect(await run(t, {}, { type: 'resend' })).toEqual({ type: 'done' });
			expect(texts()).toEqual(['a', 'b', 'c']);
		}
	});

	test('見ることもできなければ、聞く', async () => {
		server.plan = ['ok', 'lost-posted'];
		const t = thread();
		expect(await run(t, { onPosted: () => { server.lookFails = true; } })).toEqual({ type: 'unknown', notes: null });
		expect(creates()).toHaveLength(2);
		server.lookFails = false;
		expect(await run(t)).toEqual({ type: 'done' });
		expect(texts()).toEqual(['a', 'b', 'c']);
	});

	test('前から同じ本文のノートがあっても、それを 1 つ目と取り違えない', async () => {
		server.notes = [{ id: 'm-old', userId: 'me', text: 'a', replyId: null, renoteId: null, channelId: null, at: 0 }];
		server.plan = ['lost'];
		expect(await run(thread())).toMatchObject({ type: 'unknown' });
		Object.assign(server, { requests: [], plan: ['lost-posted'] });
		window.localStorage.removeItem(KEY);
		expect(await run(thread())).toEqual({ type: 'done' });
		expect(server.notes.filter(n => n.text === 'b')[0].replyId).not.toBe('m-old');
	});

	describe('本人に見せる候補', () => {
		const note = (id: string, extra: Partial<Posted> = {}): Posted => ({ id, userId: 'me', text: `text of ${id}`, replyId: null, renoteId: null, channelId: null, at: 0, ...extra });
		/** 送った 1 つの応答が無くなり、そのあとに notes が増えている */
		const candidates = async (t: Thread, notes: Posted[]) => {
			const outcome = run(t, { onLooking: looking => { if (looking) server.notes.push(...notes); } });
			expect(await outcome).toMatchObject({ type: 'unknown' });
			return ((await outcome) as unknown as { notes: Posted[] }).notes.map(n => n.id);
		};

		test('2 つ目からは、直前に出したノートへの、自分の返信だけ。出したものとして持っているものは入れない', async () => {
			server.plan = ['ok', 'ok', 'lost'];
			const t = thread();
			expect(await candidates(t, [note('n8'), note('n7', { replyId: 'n1' }), note('n6', { replyId: 'n2' }), note('n5', { replyId: 'n2', userId: 'other' }), note('n2', { replyId: 'n2' })])).toEqual(['n6']);
			expect(t.noteIds).toEqual(['n1', 'n2']);
		});

		test('返信の一覧に、ほかのノートへの返信が混じっていても入れない', async () => {
			server.plan = ['ok', 'lost'];
			const list = vi.spyOn(window, 'fetch').mockImplementation((async (input: string, init: { body: string }) =>
				input.endsWith('notes/replies') ? Response.json([note('n9', { replyId: 'n1' }), note('n8', { replyId: 'x' }), note('n7')]) : await respond(input, init)) as never);
			const outcome = await run(thread());
			list.mockImplementation(respond as never);
			expect((outcome as unknown as { notes: Posted[] }).notes.map(n => n.id)).toEqual(['n9']);
		});

		test('1 つ目は、送る前に見たどれよりも新しく、返信先・引用元・チャンネルが同じものだけ', async () => {
			const targets = { replyId: 'r', renoteId: 'q', channelId: 'c' };
			server.plan = ['lost'];
			server.notes = [note('m1', targets), note('m3', targets)];
			expect(await candidates(thread({ base: { ...base, ...targets } }), [
				note('n9', targets),
				note('n8', { ...targets, replyId: null }), note('n7', { ...targets, renoteId: null }), note('n6', { ...targets, channelId: null }),
				// 送る前の一覧からは漏れていた、古いノート
				note('m2', targets),
				note('n5', { ...targets, userId: 'other' }),
			])).toEqual(['n9']);
		});
	});

	test('送る前に自分のノートを読めなかったら、後で見分けられないので、1 つ目を送らない。読めるようになれば出せる', async () => {
		server.lookFails = true;
		const t = thread();
		expect(await run(t)).toEqual({ type: 'cannotLook' });
		expect(creates()).toEqual([]);
		expect(t.sending).toBeNull();
		server.lookFails = false;
		expect(await run(t)).toEqual({ type: 'done' });
		expect(texts()).toEqual(['a', 'b', 'c']);
	});

	test('送ったあとで読めなかったら、候補なしとは言わない', async () => {
		server.plan = ['ok', 'lost-posted'];
		expect(await run(thread(), { onLooking: () => { server.lookFails = true; } })).toEqual({ type: 'unknown', notes: null });
	});

	test('返信先の違う同じ本文や、ほかの人の返信は、自分の 1 つと見ない', async () => {
		server.plan = ['ok', 'lost'];
		const other = { renoteId: null, channelId: null, at: 0 };
		server.notes = [{ id: 'x', userId: 'other', text: 'b', replyId: 'n1', ...other }, { id: 'y', userId: 'me', text: 'b', replyId: 'z', ...other }];
		expect(await run(thread())).toMatchObject({ type: 'unknown' });
	});

	test('本文は、プラグインを通したあとの、前後の空白を削ったもので比べる', async () => {
		plugin.handlers = [{ handler: data => ({ ...data, text: ` ${data.text as string}? \n` }) }];
		server.plan = ['lost-posted', 'lost-posted'];
		expect(await run(thread())).toEqual({ type: 'done' });
		expect(texts()).toEqual(['a?', 'b?', 'c?']);
	});

	test('送っている途中で閉じた続きは、先に出ているかを見る', async () => {
		server.notes = [
			{ id: 'n1', userId: 'me', text: 'a', replyId: null, renoteId: null, channelId: null, at: 0 },
			{ id: 'n2', userId: 'me', text: 'b', replyId: 'n1', renoteId: null, channelId: null, at: 0 },
		];
		server.nextId = 2;
		const t = { ...thread(), noteIds: ['n1'], sending: { text: 'b', seen: null } };
		window.localStorage.setItem(KEY, JSON.stringify(t));
		expect(await run(loadThread('me')!)).toEqual({ type: 'done' });
		expect(creates().map(c => c.text)).toEqual(['c']);
	});

	test('別のアカウントでは、そのトークンで出し、見るのも同じトークン', async () => {
		server.plan = ['lost-posted', 'lost-posted'];
		expect(await run(thread({ accountId: 'other' }), { token: 'token-of-other' })).toEqual({ type: 'done' });
		expect(new Set(server.requests.map(r => r.body.i))).toEqual(new Set(['token-of-other']));
		expect(server.notes.every(n => n.userId === 'other')).toBe(true);
	});
});

describe('送る途中の思わぬ失敗', () => {
	beforeEach(() => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => {
		vi.mocked(console.error).mockRestore();
	});

	test.each([null, undefined, 1, 'x', []].map(x => [JSON.stringify(x) ?? 'undefined', x] as const))('プラグインが %s を返したら、その 1 つは断られた扱い。直せば続きから出せる', async (_, value) => {
		for (const at of [0, 1]) {
			Object.assign(server, { notes: [], requests: [], nextId: 0 });
			window.localStorage.removeItem(KEY);
			plugin.handlers = [{ handler: data => (data.text as string) === 'abc'[at] ? value : data }];
			const t = thread();
			expect(await run(t)).toEqual({ type: 'refused', error: null });
			expect(creates()).toHaveLength(at);
			expect(t).toMatchObject({ sending: null, noteIds: ['n1'].slice(0, at) });
			plugin.handlers = [];
			expect(await run(t)).toEqual({ type: 'done' });
			expect(texts()).toEqual(['a', 'b', 'c']);
		}
	});

	test('プラグインが本文を文字でないものにしても、止まった理由が返る', async () => {
		plugin.handlers = [{ handler: data => ({ ...data, text: 5 }) }];
		server.plan = [{ code: 'INVALID_PARAM' }];
		expect(await run(thread())).toMatchObject({ type: 'refused', error: { code: 'INVALID_PARAM' } });
	});

	test('例外は投げずに、理由として返す。送りかけなら、出ているか分からない扱い', async () => {
		const broken = new Error('broken');
		expect(await run(thread(), { shouldStop: () => { throw broken; } })).toEqual({ type: 'failed', error: broken });
		server.plan = ['ok', 'lost'];
		const t = thread();
		expect(await run(t, { onLooking: () => { throw broken; } })).toEqual({ type: 'unknown', notes: null });
		expect(t).toMatchObject({ noteIds: ['n1'], sending: { text: 'b' } });
	});

	test('出したこと・消したことの知らせが失敗しても、数え間違えずに続ける', async () => {
		const fail = () => { throw new Error('listener'); };
		const t = thread();
		expect(await run(t, { onPosted: fail })).toEqual({ type: 'done' });
		expect(texts()).toEqual(['a', 'b', 'c']);
		const removed = deleteThreadNotes(t.noteIds, undefined, fail);
		await vi.runAllTimersAsync();
		expect(await removed).toEqual({ left: [], error: null });
	});
});

describe('番号の分母', () => {
	test('出したあとで残りを減らしても変えない。続きから読み直しても同じ', async () => {
		server.plan = ['ok', { code: 'X' }];
		const t = thread({ parts: ['a', 'b', 'c', 'd'], numbered: true });
		await run(t);
		t.parts = ['a', 'c', 'd'];
		saveEditedThread(t);
		expect(await run(loadThread('me')!)).toEqual({ type: 'done' });
		expect(texts()).toEqual(['a\n1/4', 'c\n2/4', 'd\n3/4']);
	});

	test('1 つも出していなければ、減らした数に合わせる。全部消して出し直すときも同じ', async () => {
		server.plan = ['ok', { code: 'X' }];
		const t = thread({ parts: ['a', 'b', 'c', 'd'], numbered: true });
		await run(t);
		const rewound = rewindThread(t, { token: undefined, stored: true, onPosted: () => {}, onLooking: () => {}, shouldStop: () => false }, () => {});
		await vi.runAllTimersAsync();
		expect(await rewound).toEqual({ left: [], error: null });
		t.parts = ['a', 'c', 'd'];
		saveEditedThread(t);
		expect(await run(t)).toEqual({ type: 'done' });
		expect(texts()).toEqual(['a\n1/3', 'c\n2/3', 'd\n3/3']);
	});
});

describe('タブとアカウント', () => {
	test('残りは、置いたアカウントだけに出る', async () => {
		server.plan = ['ok', { code: 'X' }];
		await run(thread());
		expect(loadThread('me')).not.toBeNull();
		expect(loadThread('other')).toBeNull();
		window.localStorage.setItem('miux:mechThread:other', window.localStorage.getItem(KEY)!);
		expect(loadThread('other')).toBeNull();
		clearThread('me');
		expect(loadThread('me')).toBeNull();
	});

	test('壊れた残りは無いものとして扱う', () => {
		for (const broken of ['{', 'null', '1', '{}', '{"v":1}', JSON.stringify({ ...thread(), parts: 'abc' }), JSON.stringify({ ...thread(), parts: Array(11).fill('a') }), JSON.stringify({ ...thread(), base: null }), JSON.stringify({ ...thread(), noteIds: ['1', '2', '3'] }), JSON.stringify({ ...thread(), v: 2 })]) {
			window.localStorage.setItem(KEY, broken);
			expect(loadThread('me')).toBeNull();
		}
	});

	test('本文と出した id のほかは、形が違っても捨てず、広く届かない側の値にして読む', () => {
		const t = { ...thread(), noteIds: ['n1'] };
		const read = (x: object) => {
			window.localStorage.setItem(KEY, JSON.stringify({ ...t, ...x }));
			return loadThread('me')!;
		};
		expect(read({ tags: 5, numbered: 'no', following: 'all', total: '3', sending: 'x' })).toMatchObject({ tags: null, numbered: true, following: 'home', total: 3, sending: { text: null, seen: null } });
		expect(read({ tags: 'x', numbered: false, following: 'same', total: 5, sending: { text: 'b', seen: ['m'] } })).toMatchObject({ tags: 'x', numbered: false, following: 'same', total: 5, sending: { text: 'b', seen: ['m'] } });
		for (const total of [2, 99, 3.5, null]) expect(read({ total }).total).toBe(3);
		const broken = { text: 1, fileIds: [1], replyId: 1, renoteId: {}, channelId: [], poll: { choices: 'x' }, cw: 1, localOnly: 'x', visibility: 'all', visibleUserIds: 'u', reactionAcceptance: 'x' };
		expect(JSON.parse(JSON.stringify(read({ base: broken }).base))).toEqual({ text: null, poll: null, cw: null, localOnly: true, visibility: 'specified', reactionAcceptance: null });
		const whole = { ...base, fileIds: ['f'], replyId: 'r', renoteId: 'q', channelId: 'c', poll: { choices: ['x', 'y'], multiple: false, expiresAt: null, expiredAfter: null }, cw: 'w', visibility: 'followers', visibleUserIds: ['u'], reactionAcceptance: 'likeOnly' };
		expect(read({ base: whole }).base).toEqual(whole);
	});

	test('同時に動くのは片方だけ', async () => {
		const held = new Set<string>();
		Object.defineProperty(window.navigator, 'locks', {
			configurable: true,
			value: {
				request: async (name: string, _: unknown, work: (lock: unknown) => Promise<unknown>) => {
					if (held.has(name)) return await work(null);
					held.add(name);
					try {
						return await work({});
					} finally {
						held.delete(name);
					}
				},
			},
		});
		server.plan = ['ok', { code: 'X' }];
		await run(thread());
		const [a, b] = [loadThread('me')!, loadThread('me')!];
		const first = run(a);
		const second = run(b);
		expect([await first, await second]).toEqual([{ type: 'done' }, { type: 'busy' }]);
		expect(texts()).toEqual(['a', 'b', 'c']);
		// 別のタブの画面に残っていた古い残りは、もう出せない
		expect(await run(b)).toEqual({ type: 'moved' });
		expect(texts()).toEqual(['a', 'b', 'c']);
	});

	test('別のタブで進んだあとは、選び直し・編集・消すのどれでも、残りを書き戻さない', async () => {
		server.plan = ['ok', 'lost'];
		const t = thread();
		expect(await run(t)).toMatchObject({ type: 'unknown' });
		expect(await run(loadThread('me')!, {}, { type: 'resend' })).toEqual({ type: 'done' });
		const count = creates().length;
		expect(await run(structuredClone(t), {}, { type: 'resend' })).toEqual({ type: 'moved' });
		expect(await run(structuredClone(t), {}, { type: 'adopt', note: { id: 'n2' } as never })).toEqual({ type: 'moved' });
		saveEditedThread(t);
		const rewound = rewindThread(t, { token: undefined, stored: true, onPosted: () => {}, onLooking: () => {}, shouldStop: () => false }, () => {});
		await vi.runAllTimersAsync();
		expect(await rewound).toEqual({ type: 'moved' });
		expect(creates()).toHaveLength(count);
		expect(texts()).toEqual(['a', 'b', 'c']);
		expect(window.localStorage.getItem(KEY)).toBeNull();
	});

	test('別のタブが置いた残りを、新しい投稿で上書きしない', async () => {
		server.plan = ['ok', { code: 'X' }];
		await run(thread());
		expect(await run(thread({ parts: ['x', 'y'] }))).toEqual({ type: 'moved' });
		expect(loadThread('me')!.parts).toEqual(['a', 'b', 'c']);
	});
});

describe('出した分を消す', () => {
	const remove = async (ids: string[]) => {
		const left: number[] = [];
		const result = deleteThreadNotes(ids, undefined, (_, n) => left.push(n));
		await vi.runAllTimersAsync();
		return { ...await result, progress: left };
	};
	beforeEach(async () => {
		await run(thread());
		server.requests = [];
	});

	test('後ろから 1 件ずつ、1 秒より長くあける', async () => {
		expect(await remove(['n1', 'n2', 'n3'])).toEqual({ left: [], error: null, progress: [2, 1, 0] });
		expect(server.requests.map(r => r.body.noteId)).toEqual(['n3', 'n2', 'n1']);
		for (let i = 1; i < 3; i++) expect(server.requests[i].at - server.requests[i - 1].at).toBeGreaterThan(1000);
		expect(server.notes).toEqual([]);
	});

	test('急ぎすぎと言われたら待って 1 回だけやり直す。もう無いノートは消えたと数える', async () => {
		server.deletePlan = [{ code: 'RATE_LIMIT_EXCEEDED' }, 'ok', 'lost-posted'];
		expect(await remove(['n1', 'n2', 'n3'])).toMatchObject({ left: [], error: null });
		expect(server.requests.map(r => r.body.noteId)).toEqual(['n3', 'n3', 'n2', 'n2', 'n1']);
	});

	test('消せなければ止まり、前からの続きが残る', async () => {
		server.deletePlan = ['ok', { code: 'ACCESS_DENIED' }];
		expect(await remove(['n1', 'n2', 'n3'])).toMatchObject({ left: ['n1', 'n2'], error: { code: 'ACCESS_DENIED' } });
		expect(server.requests).toHaveLength(2);
	});
});
