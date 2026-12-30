/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import Fastify from 'fastify';
import { mockDeep } from 'vitest-mock-extended';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type * as Redis from 'ioredis';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import { IdService } from '@/core/IdService.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type {
	ChannelsRepository, DriveFilesRepository, MiMeta, MiNote, MiUser, NotesRepository, PollsRepository, UserProfilesRepository, UsersRepository,
} from '@/models/_.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';
import { ClientLoggerService } from '@/server/web/ClientLoggerService.js';
import { ClientServerService } from '@/server/web/ClientServerService.js';
import type { HtmlTemplateService } from '@/server/web/HtmlTemplateService.js';
import { MechTtyService } from '@/server/web/MechTtyService.js';
import { createTtyBlock } from '@/server/web/mech-tty-text.js';

const ALLOWED_SGR = /\x1b\[(?:0|1|2|1;36|3[2356])m/g;
const NOT_FOUND = '見つかりません。';

describe('ClientServerService への登録', () => {
	async function request(enabled: boolean, url: string) {
		const htmlTemplateService = mockDeep<HtmlTemplateService>();
		htmlTemplateService.getCommonData.mockRejectedValue(new Error('base html'));
		const mechTtyService = {
			createServer: (fastify: FastifyInstance, _: unknown, done: () => void) => {
				fastify.get('/tty', async () => 'tty');
				done();
			},
		};
		const args = Array.from({ length: ClientServerService.length }, () => mockDeep());
		const service = new (ClientServerService as unknown as new (...args: unknown[]) => ClientServerService)(
			{ url: 'https://example.test', rootDir: process.cwd(), mechTty: { enabled } },
			{ name: 'Test', description: null },
			...args.slice(2, -3), htmlTemplateService, mockDeep(), mechTtyService,
		);
		const fastify = Fastify();
		try {
			fastify.register(service.createServer);
			return await fastify.inject({ method: 'GET', url });
		} finally {
			await fastify.close();
		}
	}

	test('設定がオンなら /tty を足し、オフなら普通の画面に任せる', async () => {
		expect((await request(true, '/tty')).body).toBe('tty');
		// 普通の画面は、ここでは HTML を作れずエラーになる
		const off = await request(false, '/tty');
		expect(off.statusCode).toBe(500);
		expect(off.headers['content-type']).toContain('text/html');
	});
});

describe('MechTtyService', () => {
	let app: TestingModule;
	let service: MechTtyService;
	let fastify: FastifyInstance;
	let config: Config;
	let meta: MiMeta;
	let initialMeta: MiMeta;
	let redis: Redis.Redis;
	let usersRepository: UsersRepository;
	let userProfilesRepository: UserProfilesRepository;
	let notesRepository: NotesRepository;
	let pollsRepository: PollsRepository;
	let channelsRepository: ChannelsRepository;
	let driveFilesRepository: DriveFilesRepository;
	let fanoutTimelineService: FanoutTimelineService;
	let noteEntityService: NoteEntityService;
	let idService: IdService;

	let alice: MiUser;
	let bob: MiUser;
	let remote: MiUser;

	async function createUser(username: string, data: Partial<MiUser> = {}) {
		const id = idService.gen();
		await usersRepository.insert({ id, username, usernameLower: username.toLowerCase(), ...data });
		await userProfilesRepository.insert({ userId: id });
		return await usersRepository.findOneByOrFail({ id });
	}

	async function createNote(user: MiUser, data: Partial<MiNote> = {}, createdAt?: number) {
		const id = idService.gen(createdAt);
		await notesRepository.insert({ id, userId: user.id, userHost: user.host, visibility: 'public', ...data });
		return await notesRepository.findOneByOrFail({ id });
	}

	const renote = (target: MiNote): Partial<MiNote> => ({ renoteId: target.id, renoteUserId: target.userId, renoteUserHost: target.userHost });
	const reply = (target: MiNote): Partial<MiNote> => ({ replyId: target.id, replyUserId: target.userId, replyUserHost: target.userHost });

	const get = (url: string, options: { headers?: Record<string, string>; method?: 'GET' | 'HEAD'; ip?: string } = {}) =>
		fastify.inject({ method: options.method ?? 'GET', url, headers: options.headers, remoteAddress: options.ip ?? '192.0.2.1' });
	/** 使い回しの影響を受けずに読む */
	const read = async (url: string) => {
		clearPages();
		return await get(`${url}?plain`);
	};
	const clearPages = () => { service['pages']['pages'].clear(); };

	function expectHeaders(res: LightMyRequestResponse) {
		expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
		expect(res.headers['cache-control']).toBe('private, no-store');
		expect(res.headers['x-content-type-options']).toBe('nosniff');
		expect(res.headers['x-robots-tag']).toBe('noindex, noai');
	}

	function expectNotFound(res: LightMyRequestResponse) {
		expect(res.statusCode).toBe(404);
		expect(res.body.split('\n')[0]).toBe(NOT_FOUND);
		expectHeaders(res);
	}

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [GlobalModule, CoreModule],
			providers: [MechTtyService, RateLimiterService, ClientLoggerService],
		}).compile();
		await app.init();
		app.enableShutdownHooks();
		service = app.get(MechTtyService);
		config = app.get(DI.config);
		meta = app.get(DI.meta);
		initialMeta = { ...meta };
		redis = app.get(DI.redisForTimelines);
		usersRepository = app.get(DI.usersRepository);
		userProfilesRepository = app.get(DI.userProfilesRepository);
		notesRepository = app.get(DI.notesRepository);
		pollsRepository = app.get(DI.pollsRepository);
		channelsRepository = app.get(DI.channelsRepository);
		driveFilesRepository = app.get(DI.driveFilesRepository);
		fanoutTimelineService = app.get(FanoutTimelineService);
		noteEntityService = app.get(NoteEntityService);
		idService = app.get(IdService);

		fastify = Fastify();
		// ClientServerService と同じく、残りの全部を受けるルートと並べる
		fastify.register((instance, _, done) => {
			instance.register(service.createServer);
			instance.get('*', async (_request, reply) => reply.header('Cache-Control', 'public, max-age=30').send('base'));
			done();
		});
		await fastify.ready();
	});

	beforeEach(async () => {
		Object.assign(meta, initialMeta, { name: 'テスト鯖', ugcVisibilityForVisitor: 'local', enableFanoutTimeline: false, blockedHosts: [], policies: {} });
		await redis.flushdb();
		clearPages();
		alice = await createUser('alice', { name: 'アリス' });
		bob = await createUser('Bob');
		remote = await createUser('remy', { host: 'remote.example', name: 'レミー' });
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await notesRepository.createQueryBuilder().delete().execute();
		await channelsRepository.createQueryBuilder().delete().execute();
		await driveFilesRepository.createQueryBuilder().delete().execute();
		await usersRepository.createQueryBuilder().delete().execute();
	});

	afterAll(async () => {
		await fastify.close();
		await app.close();
	});

	describe('ローカルタイムライン', () => {
		for (const fanout of [false, true]) {
			test(`公開のノートだけを、新しい順に出す (enableFanoutTimeline: ${fanout})`, async () => {
				meta.enableFanoutTimeline = fanout;
				const channel = await channelsRepository.insertOne({ id: idService.gen(), userId: alice.id, name: 'ch' });
				const signin = await createUser('signin', { requireSigninToViewContents: true });
				const suspended = await createUser('suspended', { isSuspended: true });
				const deleted = await createUser('deleted', { isDeleted: true });
				const target = await createNote(alice, { text: 'first note' });
				const notes = [
					target,
					await createNote(alice, { text: 'NG home', visibility: 'home' }),
					await createNote(alice, { text: 'NG followers', visibility: 'followers' }),
					await createNote(alice, { text: 'NG specified', visibility: 'specified', visibleUserIds: [bob.id] }),
					await createNote(alice, { text: 'NG channel', channelId: channel.id }),
					await createNote(signin, { text: 'NG signin' }),
					await createNote(suspended, { text: 'NG suspended' }),
					await createNote(deleted, { text: 'NG deleted' }),
					await createNote(remote, { text: 'NG remote' }),
					await createNote(bob, { text: 'local only note', localOnly: true }),
				];
				if (fanout) {
					const pipeline = redis.pipeline();
					for (const note of notes) fanoutTimelineService.push('localTimeline', note.id, 100, pipeline);
					await pipeline.exec();
				}

				const res = await read('/tty');
				expect(res.statusCode).toBe(200);
				expectHeaders(res);
				expect(res.body).toContain('テスト鯖 ローカルタイムライン');
				expect(res.body).not.toContain('NG');
				expect(res.body.indexOf('local only note')).toBeGreaterThan(0);
				expect(res.body.indexOf('first note')).toBeGreaterThan(res.body.indexOf('local only note'));
				expect(res.body).toContain('アリス @alice・');
				expect(res.body).toContain('Bob @Bob・');
				expect(res.body).toContain(`${config.url}/notes/${target.id}`);
			});
		}

		test('ほかの人への返信は出さず、自分への返信は出す', async () => {
			const base = await createNote(alice, { text: 'base' });
			await createNote(bob, { text: 'reply to other', ...reply(base) });
			await createNote(alice, { text: 'self reply', ...reply(base) });
			const { body } = await read('/tty');
			expect(body).not.toContain('reply to other');
			expect(body).toContain('self reply');
			expect(body).toContain(`返信先: アリス @alice\n    ${config.url}/notes/${base.id}`);
		});

		test('15 件まで', async () => {
			for (let i = 0; i < 16; i++) await createNote(alice, { text: `no${i}.` }, Date.now() - (20 - i) * 1000);
			const { body } = await read('/tty');
			expect(body.match(/no\d+\./g)).toEqual(Array.from({ length: 15 }, (_, i) => `no${15 - i}.`));
		});

		test('ロールか公開範囲の設定で見られないときは、断る', async () => {
			await createNote(alice, { text: 'hello' });
			await get('/tty');

			meta.policies = { ltlAvailable: false };
			const disabled = await get('/tty');
			expect(disabled.statusCode).toBe(403);
			expect(disabled.body).not.toContain('hello');
			expectHeaders(disabled);

			meta.policies = {};
			meta.ugcVisibilityForVisitor = 'none';
			const none = await get('/tty');
			expect(none.statusCode).toBe(403);
			expect(none.body).not.toContain('hello');
		});
	});

	describe('ユーザー', () => {
		test('公開とホームのノートを出し、ほかは出さない。自己紹介文も出さない', async () => {
			await userProfilesRepository.update({ userId: alice.id }, { description: 'NG bio' });
			const channel = await channelsRepository.insertOne({ id: idService.gen(), userId: alice.id, name: 'ch', isSensitive: true });
			await createNote(alice, { text: 'open public' });
			await createNote(alice, { text: 'open home', visibility: 'home' });
			await createNote(alice, { text: 'NG followers', visibility: 'followers' });
			await createNote(alice, { text: 'NG specified', visibility: 'specified' });
			await createNote(alice, { text: 'NG channel', channelId: channel.id });
			await createNote(bob, { text: 'NG other' });

			for (const url of ['/tty/@alice', '/tty/@ALICE']) {
				const res = await read(url);
				expect(res.statusCode).toBe(200);
				expectHeaders(res);
				expect(res.body).toContain('open public');
				expect(res.body).toContain('open home');
				expect(res.body).toContain('・ホーム');
				expect(res.body).not.toContain('NG');
			}
		});

		test('Redis のタイムラインから読むときも、公開とホームだけ', async () => {
			meta.enableFanoutTimeline = true;
			const channel = await channelsRepository.insertOne({ id: idService.gen(), userId: alice.id, name: 'ch' });
			const pipeline = redis.pipeline();
			for (const note of [
				await createNote(alice, { text: 'open public' }),
				await createNote(alice, { text: 'NG followers', visibility: 'followers' }),
				await createNote(alice, { text: 'NG specified', visibility: 'specified' }),
				await createNote(alice, { text: 'NG channel', channelId: channel.id }),
			]) fanoutTimelineService.push(`userTimeline:${alice.id}`, note.id, 100, pipeline);
			await pipeline.exec();
			const { body } = await read('/tty/@alice');
			expect(body).toContain('open public');
			expect(body).not.toContain('NG');
		});

		test('見せられない人は、いない人と区別が付かない', async () => {
			await createUser('signin', { requireSigninToViewContents: true });
			await createUser('suspended', { isSuspended: true });
			await createUser('deleted', { isDeleted: true });
			const nobody = await read('/tty/@nobody');
			expectNotFound(nobody);
			for (const path of ['@signin', '@suspended', '@deleted', '@remy', '@remy@remote.example', '@alice@remote.example', '@', '@a%0ab', '@alice/x', `@${'a'.repeat(300)}`]) {
				const res = await read(`/tty/${path}`);
				expectNotFound(res);
				expect(res.body).toBe(nobody.body);
			}
		});

		test('公開範囲の設定が「公開しない」なら、だれも見つからない', async () => {
			await createNote(alice, { text: 'hello' });
			meta.ugcVisibilityForVisitor = 'none';
			expectNotFound(await read('/tty/@alice'));
		});

		test('古いノートを隠す設定に従う', async () => {
			const old = Date.now() - 1000 * 60 * 60;
			for (const key of ['makeNotesHiddenBefore', 'makeNotesFollowersOnlyBefore'] as const) {
				const user = await createUser(key.slice(9, 25), { [key]: -60 });
				const oldNote = await createNote(user, { text: 'NG old' }, old);
				await createNote(user, { text: 'fresh' });
				const { body } = await read(`/tty/@${user.username}`);
				expect(body).toContain('fresh');
				expect(body).not.toContain('NG');
				expectNotFound(await read(`/tty/notes/${oldNote.id}`));
			}
			expect((await read('/tty')).body).not.toContain('NG');
		});
	});

	describe('ノート 1 件', () => {
		test('公開・ホーム・連合なしのノートは出す', async () => {
			for (const data of [{}, { visibility: 'home' }, { localOnly: true }] as Partial<MiNote>[]) {
				const note = await createNote(alice, { text: 'hello', ...data }, Date.UTC(2026, 11, 1, 2, 3, 4));
				const res = await read(`/tty/notes/${note.id}`);
				expect(res.statusCode).toBe(200);
				expectHeaders(res);
				expect(res.body).toContain('hello');
				expect(res.body).toContain('2026-12-01 02:03 UTC');
			}
		});

		test('見せてはいけないノートは、無いノートと区別が付かない', async () => {
			const channel = await channelsRepository.insertOne({ id: idService.gen(), userId: alice.id, name: 'ch' });
			const signin = await createUser('signin', { requireSigninToViewContents: true });
			const suspended = await createUser('suspended', { isSuspended: true });
			const deleted = await createUser('deleted', { isDeleted: true });
			const followersNote = await createNote(alice, { text: 'NG', visibility: 'followers' });
			const nothing = await read(`/tty/notes/${idService.gen()}`);
			expectNotFound(nothing);
			for (const note of [
				followersNote,
				await createNote(alice, { text: 'NG', visibility: 'specified', visibleUserIds: [bob.id] }),
				await createNote(alice, { text: 'NG', channelId: channel.id }),
				await createNote(signin, { text: 'NG' }),
				await createNote(suspended, { text: 'NG' }),
				await createNote(deleted, { text: 'NG' }),
				await createNote(remote, { text: 'NG' }),
				// リノートだけで、元が隠れている
				await createNote(bob, renote(followersNote)),
				await createNote(bob, renote(await createNote(signin, { text: 'NG' }))),
				await createNote(bob, renote(await createNote(suspended, { text: 'NG' }))),
				await createNote(bob, renote(await createNote(deleted, { text: 'NG' }))),
			]) {
				const res = await read(`/tty/notes/${note.id}`);
				expectNotFound(res);
				expect(res.body).toBe(nothing.body);
			}
			meta.ugcVisibilityForVisitor = 'none';
			expectNotFound(await read(`/tty/notes/${(await createNote(alice, { text: 'NG' })).id}`));
		});

		test('形の合わない ID では DB を見ない', async () => {
			const findOne = vi.spyOn(notesRepository, 'findOne');
			for (const path of ['notes', 'notes/', 'notes/a/b', 'notes/%27', `notes/${'a'.repeat(33)}`, 'nothing', 'help/', '%1b%5B2J']) {
				expectNotFound(await read(`/tty/${path}`));
			}
			expect(findOne).not.toHaveBeenCalled();
		});
	});

	describe('リノート・引用・返信', () => {
		test('このサーバーの公開のノートのリノートは、中身も出す', async () => {
			const target = await createNote(alice, { text: 'original text' });
			const { id } = await createNote(bob, renote(target));
			for (const url of ['/tty', `/tty/notes/${id}`, '/tty/@bob']) {
				const { body } = await read(url);
				expect(body).toContain('Bob @Bob がリノート');
				expect(body).toContain('アリス @alice・');
				expect(body).toContain('original text');
				expect(body).toContain(`/notes/${target.id}`);
			}
		});

		test('公開でない・チャンネルの・ほかのサーバーのノートのリノートは、名前とアドレスだけ', async () => {
			const channel = await channelsRepository.insertOne({ id: idService.gen(), userId: alice.id, name: 'ch' });
			for (const target of [
				await createNote(alice, { text: 'NG home', visibility: 'home' }),
				await createNote(alice, { text: 'NG channel', channelId: channel.id }),
				await createNote(remote, { text: 'NG remote', cw: null }),
			]) {
				const { id } = await createNote(bob, renote(target));
				const res = await read(`/tty/notes/${id}`);
				expect(res.statusCode).toBe(200);
				expect(res.body).toContain(`リノート元: ${target.userId === remote.id ? 'レミー @remy@remote.example' : 'アリス @alice'}\n    ${config.url}/notes/${target.id}`);
				expect(res.body).not.toContain('NG');
			}
		});

		test('隠れているノート・センシティブなチャンネルのノートのリノートは、並べない', async () => {
			const channel = await channelsRepository.insertOne({ id: idService.gen(), userId: alice.id, name: 'ch', isSensitive: true });
			for (const target of [
				await createNote(alice, { text: 'NG', visibility: 'followers' }),
				await createNote(alice, { text: 'NG', channelId: channel.id }),
			]) await createNote(bob, renote(target));
			const { body } = await read('/tty/@bob');
			expect(body).not.toContain('がリノート');
			expect(body).not.toContain('NG');
			expect(body).toContain('ノートはありません');
		});

		test('引用元と返信先は、名前とアドレスだけ', async () => {
			const target = await createNote(remote, { text: 'NG body' });
			const open = await createNote(alice, { text: 'NG open body' });
			const { id } = await createNote(bob, { text: 'my comment', ...renote(target), ...reply(open) });
			const { body } = await read(`/tty/notes/${id}`);
			expect(body).toContain('my comment');
			expect(body).toContain(`返信先: アリス @alice\n    ${config.url}/notes/${open.id}`);
			expect(body).toContain(`引用元: レミー @remy@remote.example\n    ${config.url}/notes/${target.id}`);
			expect(body).not.toContain('NG');
		});

		test('隠れている引用元と返信先は、名前もアドレスも出さない', async () => {
			const signin = await createUser('signin', { requireSigninToViewContents: true, name: 'NG name' });
			const suspended = await createUser('suspended', { isSuspended: true, name: 'NG name' });
			const hidden = await createNote(signin, { text: 'NG' });
			const gone = await createNote(suspended, { text: 'NG' });
			const { id } = await createNote(bob, { text: 'my comment', ...renote(hidden), ...reply(gone) });
			const { body } = await read(`/tty/notes/${id}`);
			expect(body).toContain('返信先: 表示できないノート');
			expect(body).toContain('引用元: 表示できないノート');
			expect(body).not.toContain('NG');
			expect(body).not.toContain(hidden.id);
			expect(body).not.toContain(gone.id);
		});

		test('リノートした引用ノートの、その先の引用元も同じ決まり', async () => {
			const suspended = await createUser('suspended', { isSuspended: true, name: 'NG name' });
			const gone = await createNote(suspended, { text: 'NG' });
			const quote = await createNote(alice, { text: 'quoting', ...renote(gone) });
			const { id } = await createNote(bob, renote(quote));
			const { body } = await read(`/tty/notes/${id}`);
			expect(body).toContain('quoting');
			expect(body).toContain('引用元: 表示できないノート');
			expect(body).not.toContain('NG');
		});
	});

	describe('中身', () => {
		async function createFile(data: { type: string; isSensitive?: boolean }) {
			const id = idService.gen();
			await driveFilesRepository.insert({
				id, userId: alice.id, md5: 'a'.repeat(32), name: 'NG-name.png', comment: 'NG comment', size: 1, storedInternal: true,
				url: 'https://files.example/NG-url', isLink: false, isSensitive: false, ...data,
			});
			return id;
		}

		test('閲覧の注意書きがあれば、注意書きだけ。注意書きの中のぼかしも伏せる', async () => {
			const fileId = await createFile({ type: 'image/png' });
			const target = await createNote(alice, { text: 'x' });
			const { id } = await createNote(bob, { cw: '注意 $[blur NG]', text: 'NG text', fileIds: [fileId], hasPoll: true, ...renote(target) });
			await pollsRepository.insert({ noteId: id, choices: ['NG choice'], votes: [0], multiple: false, noteVisibility: 'public', userId: bob.id, userHost: null });
			const { body } = await read(`/tty/notes/${id}`);
			expect(body).toContain('注意 ［ぼかし: ブラウザで見る］');
			expect(body).toContain('閲覧注意。続きはブラウザで');
			expect(body).not.toContain('NG');
			expect(body).not.toContain('添付');
		});

		test('添付は種類と数だけ', async () => {
			const fileIds = [
				await createFile({ type: 'image/png' }), await createFile({ type: 'image/webp', isSensitive: true }),
				await createFile({ type: 'video/mp4' }), await createFile({ type: 'model/stl' }),
			];
			const { id } = await createNote(alice, { fileIds });
			const { body } = await read(`/tty/notes/${id}`);
			expect(body).toContain('［添付: 画像 2、動画 1、ファイル 1、センシティブ］');
			expect(body).not.toContain('NG');
			const plain = await createNote(alice, { fileIds: fileIds.slice(0, 1) });
			expect((await read(`/tty/notes/${plain.id}`)).body).toContain('［添付: 画像 1］');
		});

		test('長すぎる本文は、解釈せずに省く', async () => {
			const max = await createNote(alice, { text: 'a'.repeat(3000) });
			expect((await read(`/tty/notes/${max.id}`)).body).toContain('aaa');
			const over = await createNote(alice, { text: 'a'.repeat(3001) });
			const { body } = await read(`/tty/notes/${over.id}`);
			expect(body).not.toContain('aaa');
			expect(body).toContain('長いため省略しました');
		});

		test('外から来るどの文字に制御文字を入れても、ESC は決めた形だけ', async () => {
			const evil = '\x1b]0;x\x07\x1b[2J\x9b1m\u202e\u2028\r';
			meta.name = `鯖${evil}`;
			const mallory = await createUser('mallory', { name: `名前${evil}` });
			const far = await createUser('far', { host: 'far.example', name: `遠く${evil}` });
			const target = await createNote(far, { text: 'x' });
			const body = await createNote(mallory, {
				text: `本文${evil} [${evil}](https://a.example/${evil}) https://a.example/%1b%c2%9b &#27; $[x2 ${evil}]`, hasPoll: true, ...renote(target), ...reply(target),
			});
			await pollsRepository.insert({ noteId: body.id, choices: [`選択肢${evil}`], votes: [2], multiple: false, noteVisibility: 'public', userId: mallory.id, userHost: null });
			const cw = await createNote(mallory, { cw: `注意${evil}`, text: 'x' });
			await createNote(mallory, renote(cw));

			for (const url of ['/tty', '/tty/@mallory', `/tty/notes/${body.id}`, `/tty/notes/${cw.id}`, '/tty/help', '/tty/notes/%1b%5B2J']) {
				clearPages();
				const colored = await get(url);
				expect(colored.body).toContain('\x1b[');
				const rest = colored.body.replace(ALLOWED_SGR, '');
				// eslint-disable-next-line no-control-regex
				expect(rest, url).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
				expect((await get(`${url}?plain`)).body).toBe(rest);
			}

			const { body: output } = await read(`/tty/notes/${body.id}`);
			for (const text of ['本文', '名前', '遠く', '選択肢', '（2票）', 'https://a.example/%1b%c2%9b', '&#27;']) expect(output).toContain(text);
			expect((await read(`/tty/notes/${cw.id}`)).body).toContain('注意');
			expect((await read('/tty')).body).toContain('鯖');
		});
	});

	test('設定ファイルに書かなければ、オン', () => {
		expect(config.mechTty).toEqual({ enabled: true });
	});

	describe('引数', () => {
		test('幅と色は、使い回した中身にも出すときに当てる。知らない引数は無視する', async () => {
			await createNote(alice, { text: `**${'あ'.repeat(100)}**` });
			const packMany = vi.spyOn(noteEntityService, 'packMany');
			const lines = async (url: string) => (await get(url)).body.split('\n').filter(line => line.includes('あ')).map(line => line.match(/あ/g)!.length);

			expect(await lines('/tty?plain')).toEqual([39, 39, 22]);
			expect(await lines('/tty?w=60')).toEqual([29, 29, 29, 13]);
			expect(await lines('/tty?w=10')).toEqual([29, 29, 29, 13]);
			expect(await lines('/tty?w=120&x=1')).toEqual([59, 41]);
			expect(await lines('/tty?w=1000&w=5&nosuch')).toEqual([39, 39, 22]);
			expect((await get('/tty?plain')).body).not.toContain('\x1b');
			expect((await get('/tty?unknown=1')).body).toBe((await get('/tty')).body);
			expect(packMany).toHaveBeenCalledTimes(1);
		});

		test('/tty/ は /tty と同じ。/ttyx は普通の画面に任せる', async () => {
			expect((await get('/tty/')).body).toBe((await get('/tty')).body);
			expect((await get('/ttyx')).body).toBe('base');
		});

		test('ActivityPub の Accept が付いていても、文字の画面を返す', async () => {
			const note = await createNote(alice, { text: 'hello' });
			for (const url of ['/tty', '/tty/@alice', `/tty/notes/${note.id}`]) {
				const res = await get(url, { headers: { accept: 'application/activity+json' } });
				expect(res.statusCode).toBe(200);
				expectHeaders(res);
				expect(res.body).toContain('hello');
			}
		});

		test('HEAD は、本文なしで同じヘッダーを返す', async () => {
			for (const [url, status] of [['/tty', 200], ['/tty/help', 200], ['/tty/@nobody', 404]] as const) {
				const res = await get(url, { method: 'HEAD' });
				expect(res.statusCode).toBe(status);
				expect(res.body).toBe('');
				expectHeaders(res);
			}
		});

		test('使い方', async () => {
			const res = await get('/tty/help?plain');
			expect(res.statusCode).toBe(200);
			expectHeaders(res);
			expect(res.body).toContain(`curl ${config.url}/tty`);
			expect(res.body).toContain('?w=60〜120');
		});
	});

	describe('使い回しと上限', () => {
		test('30 秒のあいだは同じ中身を返し、過ぎたら消えたノートは出ない', async () => {
			const note = await createNote(alice, { text: 'hello' });
			const url = `/tty/notes/${note.id}`;
			vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
			try {
				expect((await get(url)).statusCode).toBe(200);
				await notesRepository.delete({ id: note.id });
				vi.setSystemTime(Date.now() + 29_000);
				expect((await get(url)).statusCode).toBe(200);
				vi.setSystemTime(Date.now() + 1_000);
				expectNotFound(await get(url));
			} finally {
				vi.useRealTimers();
			}
		});

		test('使い回す中身は、合わせて 50 万字まで。画面の文字を数える', async () => {
			const { sizeOf, maxTotalSize } = service['pages']['options'];
			expect(maxTotalSize).toBe(500_000);
			expect(sizeOf([createTtyBlock([{ text: 'あいう', style: 'text' }, { text: '👍', style: 'text' }]), createTtyBlock([{ text: 'ab', style: 'dim' }])])).toBe(6);

			const [first, second] = [await createNote(alice, { text: 'a'.repeat(500) }), await createNote(alice, { text: 'b'.repeat(500) })];
			clearPages();
			service['pages']['options'].maxTotalSize = 1000;
			try {
				expect((await get(`/tty/notes/${first.id}`)).body).toContain('aaa');
				expect(service['pages'].size).toBe(1);
				expect((await get(`/tty/notes/${second.id}`)).body).toContain('bbb');
				expect(service['pages'].size).toBe(1);
			} finally {
				service['pages']['options'].maxTotalSize = maxTotalSize;
			}
		});

		test('同時に来た同じ要求は 1 回だけ作り、違うものは 4 つまで。超えたら 503', async () => {
			const notes: MiNote[] = [];
			for (let i = 0; i < 6; i++) notes.push(await createNote(alice, { text: `note ${i}` }));
			let release!: () => void;
			const gate = new Promise<void>(resolve => { release = resolve; });
			const pack = noteEntityService.pack;
			const spy = vi.spyOn(noteEntityService, 'pack').mockImplementation(async (...args) => {
				await gate;
				return await pack(...args);
			});

			const same = Array.from({ length: 5 }, () => get(`/tty/notes/${notes[0].id}`));
			const others = notes.slice(1, 4).map(note => get(`/tty/notes/${note.id}`));
			await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(4));

			const busy = await get(`/tty/notes/${notes[4].id}`);
			expect(busy.statusCode).toBe(503);
			expect(busy.body).toContain('混んでいます');
			expect(busy.headers['retry-after']).toBe('5');
			expectHeaders(busy);
			expect((await get('/tty/help')).statusCode).toBe(200);

			release();
			for (const res of await Promise.all([...same, ...others])) expect(res.statusCode).toBe(200);
			expect(spy).toHaveBeenCalledTimes(4);
			expect((await get(`/tty/notes/${notes[4].id}`)).statusCode).toBe(200);
		});

		test('途中で失敗したら 500。中身は出さず、次は作り直す', async () => {
			const note = await createNote(alice, { text: 'hello' });
			vi.spyOn(noteEntityService, 'pack').mockRejectedValueOnce(new Error('NG detail'));
			const failed = await get(`/tty/notes/${note.id}`);
			expect(failed.statusCode).toBe(500);
			expect(failed.body).not.toContain('NG');
			expectHeaders(failed);
			expect((await get(`/tty/notes/${note.id}`)).statusCode).toBe(200);
		});

		describe('回数', () => {
			let rateLimiterService: RateLimiterService;
			let mainRedis: Redis.Redis;

			beforeEach(async () => {
				// 開発と試験の環境では止まっているので、動かす
				rateLimiterService = app.get(RateLimiterService);
				rateLimiterService['disabled'] = false;
				mainRedis = app.get(DI.redis);
				await mainRedis.flushdb();
			});

			afterEach(() => {
				rateLimiterService['disabled'] = true;
				config.enableIpRateLimit = true;
			});

			test('接続元ごとに 1 分 20 回まで。どの画面も合わせて数える', async () => {
				const urls = ['/tty', '/tty/help', '/tty/@nobody', '/tty/@alice'];
				for (let i = 0; i < 20; i++) expect((await get(urls[i % 4])).statusCode).not.toBe(429);
				const res = await get('/tty/help');
				expect(res.statusCode).toBe(429);
				expect(res.headers['retry-after']).toBe('60');
				expectHeaders(res);
				expect((await get('/tty/help', { ip: '192.0.2.2' })).statusCode).toBe(200);
			});

			test('同時に来ても 20 回まで', async () => {
				const results = await Promise.all(Array.from({ length: 30 }, () => get('/tty/help')));
				expect(results.filter(res => res.statusCode === 200)).toHaveLength(20);
				expect(results.filter(res => res.statusCode === 429)).toHaveLength(10);
			});

			test('IP ごとの上限を設定で止めていれば、数えない', async () => {
				config.enableIpRateLimit = false;
				for (let i = 0; i < 25; i++) expect((await get('/tty/help')).statusCode).toBe(200);
			});
		});
	});
});
