/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import type * as Redis from 'ioredis';
import type { Config } from '@/config.js';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { IdService } from '@/core/IdService.js';
import { HITOKOTO_LIST_MAX, HITOKOTO_USERS_MAX, hitokotoErrors, MechHitokotoService } from '@/core/MechHitokotoService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { NoteCreateService } from '@/core/NoteCreateService.js';
import { DEFAULT_POLICIES, RoleService } from '@/core/RoleService.js';
import { MetaEntityService } from '@/core/entities/MetaEntityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { DI } from '@/di-symbols.js';
import type { BlockingsRepository, FollowingsRepository, MiMeta, MiUser, ModerationLogsRepository, MutingsRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import AdminDeleteEndpoint, { meta as adminDeleteMeta } from '@/server/api/endpoints/admin/mech/hitokoto/delete.js';
import AdminShowEndpoint, { meta as adminShowMeta } from '@/server/api/endpoints/admin/mech/hitokoto/show.js';
import DeleteEndpoint, { meta as deleteMeta } from '@/server/api/endpoints/mech/hitokoto/delete.js';
import ListEndpoint, { meta as listMeta } from '@/server/api/endpoints/mech/hitokoto/list.js';
import ShowEndpoint, { meta as showMeta } from '@/server/api/endpoints/mech/hitokoto/show.js';
import UpdateEndpoint, { meta as updateMeta } from '@/server/api/endpoints/mech/hitokoto/update.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';

const MIN = 1000 * 60;
const HOUR = MIN * 60;
const DAY = HOUR * 24;
const T0 = Date.UTC(2026, 11, 30, 3, 0, 0);

describe('ひとことの API の決まり', () => {
	test.each(Object.entries({ update: updateMeta, delete: deleteMeta, list: listMeta, show: showMeta, adminShow: adminShowMeta, adminDelete: adminDeleteMeta }))('%s は、ログインが要り、外部アプリから呼べない', (_, meta) => {
		expect(meta.requireCredential).toBe(true);
		expect(meta.secure).toBe(true);
	});

	test('引っ越した人は、書けないが、消せる', () => {
		expect(updateMeta.prohibitMoved).toBe(true);
		expect(deleteMeta).not.toHaveProperty('prohibitMoved');
	});

	test('管理用の 2 つは、モデレーターだけ', () => {
		expect(adminShowMeta.requireModerator).toBe(true);
		expect(adminDeleteMeta.requireModerator).toBe(true);
	});
});

describe('MechHitokotoService', () => {
	let app: TestingModule;
	let service: MechHitokotoService;
	let config: Config;
	let meta: MiMeta;
	let redis: Redis.Redis;
	let roleService: RoleService;
	let idService: IdService;
	let users: UsersRepository;
	let profiles: UserProfilesRepository;
	let followings: FollowingsRepository;
	let mutings: MutingsRepository;
	let blockings: BlockingsRepository;
	let moderationLogs: ModerationLogsRepository;

	let alice: MiUser;
	let bob: MiUser;
	let carol: MiUser;

	async function createUser(username: string) {
		const id = idService.gen();
		await users.insert({ id, username, usernameLower: username.toLowerCase() });
		await profiles.insert({ userId: id });
		return await users.findOneByOrFail({ id });
	}

	const follow = (follower: MiUser, followee: MiUser) => followings.insert({ id: idService.gen(), followerId: follower.id, followeeId: followee.id });
	const mute = (muter: MiUser, mutee: MiUser) => mutings.insert({ id: idService.gen(), muterId: muter.id, muteeId: mutee.id });
	const block = (blocker: MiUser, blockee: MiUser) => blockings.insert({ id: idService.gen(), blockerId: blocker.id, blockeeId: blockee.id });
	const write = (user: MiUser, text = `${user.username} です`, visibility: 'followers' | 'everyone' = 'everyone') => service.write(user, { text, visibility });
	const names = async (user: MiUser) => (await service.getList(user)).map(x => x.user.username);
	const setTime = (ms: number) => vi.setSystemTime(T0 + ms);

	/** 一覧と 1 人を読む形の両方で、見えるか */
	async function canSee(viewer: MiUser, owner: MiUser) {
		const inList = (await service.getList(viewer)).some(x => x.user.id === owner.id);
		const alone = await service.getVisible(viewer, owner.id) != null;
		expect(alone).toBe(inList);
		return inList;
	}

	const exec = (endpoint: { exec: (params: any, user: never, token: null) => Promise<any> }, user: MiUser, params: Record<string, unknown> = {}) =>
		endpoint.exec(params, user as never, null);
	const update = (user: MiUser, params: Record<string, unknown>) => exec(new UpdateEndpoint(service), user, params);
	const show = (user: MiUser, target: MiUser) => exec(new ShowEndpoint(service), user, { userId: target.id });

	beforeAll(async () => {
		app = await Test.createTestingModule({ imports: [GlobalModule, CoreModule] }).compile();
		await app.init();
		app.enableShutdownHooks();
		service = app.get(MechHitokotoService);
		config = app.get(DI.config);
		meta = app.get(DI.meta);
		redis = app.get(DI.redis);
		roleService = app.get(RoleService);
		idService = app.get(IdService);
		users = app.get(DI.usersRepository);
		profiles = app.get(DI.userProfilesRepository);
		followings = app.get(DI.followingsRepository);
		mutings = app.get(DI.mutingsRepository);
		blockings = app.get(DI.blockingsRepository);
		moderationLogs = app.get(DI.moderationLogsRepository);
	});

	afterAll(async () => {
		await app.close();
	});

	beforeEach(async () => {
		[alice, bob, carol] = [await createUser('alice'), await createUser('bob'), await createUser('carol')];
		config.mechHitokoto.enabled = true;
		vi.useFakeTimers({ toFake: ['Date'], now: T0 });
	});

	afterEach(async () => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		meta.prohibitedWords = [];
		await users.createQueryBuilder().delete().execute();
		const prefix = redis.options.keyPrefix ?? '';
		const keys = (await Promise.all(['mechHitokoto:*', 'limit:*'].map(pattern => redis.keys(`${prefix}${pattern}`)))).flat();
		if (keys.length > 0) await redis.del(keys.map(key => key.slice(prefix.length)));
	});

	test.each([
		['update', updateMeta, 20, HOUR],
		['delete', deleteMeta, 10, MIN],
		['list', listMeta, 10, MIN],
		['show', showMeta, 10, MIN],
	] as const)('%s は、決まった回数を超えると断り、決まった時間のあとにまた使える', async (name, { limit }, max, duration) => {
		const limiter = new RateLimiterService(redis, app.get(LoggerService));
		limiter['disabled'] = false;
		const call = () => limiter.limit({ key: `mech/hitokoto/${name}`, ...limit }, alice.id);
		for (let i = 0; i < max; i++) expect(await call()).toBeNull();
		const refused = await call();
		expect(refused?.code).toBe('RATE_LIMIT_EXCEEDED');
		// 回数を数える側は、試験で止めた時計を使わない
		vi.useRealTimers();
		expect(Math.abs(refused!.info.resetMs! - Date.now() - duration)).toBeLessThan(10 * 1000);
	});

	test.each([true, false])('公開のサーバー情報に、使えるかどうかを出す: %s', async (enabled) => {
		config.mechHitokoto.enabled = enabled;
		const metaEntityService = app.get(MetaEntityService);
		expect((await metaEntityService.pack()).mechHitokotoAvailable).toBe(enabled);
		expect((await metaEntityService.packDetailed()).mechHitokotoAvailable).toBe(enabled);
	});

	describe('書く・消す', () => {
		test('整えた文と、書いた時刻と、24 時間後の時刻を返す', async () => {
			expect(await update(alice, { text: ' 風洞\n実験中 ' })).toEqual({
				serverTime: '2026-12-30T03:00:00.000Z',
				text: '風洞 実験中',
				// 省くと、フォロワーだけ
				visibility: 'followers',
				writtenAt: '2026-12-30T03:00:00.000Z',
				expiresAt: '2026-12-31T03:00:00.000Z',
			});
		});

		test.each([
			['空', { text: '' }, 'HITOKOTO_IS_EMPTY'],
			['見えない文字だけ', { text: '\u200b\u2800' }, 'HITOKOTO_IS_EMPTY'],
			['61 字', { text: 'a'.repeat(61) }, 'HITOKOTO_IS_TOO_LONG'],
			['ずっと長い', { text: 'a'.repeat(257) }, 'INVALID_PARAM'],
			['知らない範囲', { text: 'a', visibility: 'public' }, 'INVALID_PARAM'],
			['文が無い', {}, 'INVALID_PARAM'],
		])('決まりの外は断り、前の分は残る: %s', async (_, params, code) => {
			await write(alice, '前の文');
			await expect(update(alice, params)).rejects.toMatchObject({ code });
			expect(await service.get(alice.id)).toMatchObject({ text: '前の文' });
		});

		test('60 字は書ける', async () => {
			expect(await update(alice, { text: '😀'.repeat(60) })).toMatchObject({ text: '😀'.repeat(60) });
		});

		test('禁止ワードに当たる文は書けない', async () => {
			meta.prohibitedWords = ['だめ', '/\\bng\\b/i', 'example.com'];
			for (const text of ['それはだめです', 'NG', 'https://EXAMPLE.com/', 'だ\u200bめ']) {
				await expect(update(alice, { text })).rejects.toMatchObject({ code: 'CONTAINS_PROHIBITED_WORDS' });
			}
			expect(await service.get(alice.id)).toBeNull();
			await update(alice, { text: 'よい' });
		});

		test('禁止ワードの判定は、投稿と同じ結果になる', async () => {
			meta.prohibitedWords = ['shit', '死ね', 'foo bar', '/^ng$/', 'example.com 購入'];
			const noteCreateService = app.get(NoteCreateService);
			const cases: [string, boolean][] = [
				['push it', false],
				['Is this hit song good', false],
				['必死 ねこを探す', false],
				['必死\u3000ねこを探す', false],
				['holy shit', true],
				['死ね', true],
				['bar と foo', true],
				['foo だけ', false],
				['ng', false],
				['https://EXAMPLE.com/ で購入', true],
			];
			for (const [text, prohibited] of cases) {
				expect(noteCreateService.checkProhibitedWordsContain({ text })).toBe(prohibited);
				expect(await update(alice, { text }).then(() => false, err => err.code === 'CONTAINS_PROHIBITED_WORDS')).toBe(prohibited);
			}
		});

		test.each(['sh\u200bit', 's\u00adh\u2060i\ufe0ft', 'sh\u{e0061}it'])('幅の無い文字をはさんでも、禁止ワードに当たる: %j', async (text) => {
			meta.prohibitedWords = ['shit'];
			await expect(update(alice, { text })).rejects.toMatchObject({ code: 'CONTAINS_PROHIBITED_WORDS' });
		});

		test('公開の投稿ができない人が全員を選んでも、フォロワーだけになる', async () => {
			vi.spyOn(roleService, 'getUserPolicies').mockResolvedValue({ ...DEFAULT_POLICIES, canPublicNote: false });
			expect(await update(alice, { text: 'a', visibility: 'everyone' })).toMatchObject({ visibility: 'followers' });
			expect(await canSee(bob, alice)).toBe(false);
		});

		test('書き直すと、文と範囲が替わり、そこから 24 時間になる', async () => {
			await write(alice, '1 つ目', 'everyone');
			setTime(DAY - 1);
			await write(alice, '2 つ目', 'followers');
			expect(await names(alice)).toEqual(['alice']);
			expect(await canSee(bob, alice)).toBe(false);
			setTime(DAY - 1 + DAY - 1);
			expect(await service.get(alice.id)).toEqual({ text: '2 つ目', visibility: 'followers', writtenAt: T0 + DAY - 1 });
			setTime(DAY - 1 + DAY);
			expect(await service.get(alice.id)).toBeNull();
		});

		test('同じ時刻に書き直しても、書いた時刻は前より大きくなる', async () => {
			const first = await write(alice, 'a');
			const second = await write(alice, 'b');
			expect(second.writtenAt).toBeGreaterThan(first.writtenAt);
			expect(await service.get(alice.id)).toEqual(second);
		});

		test('Redis のキーは、24 時間で消える', async () => {
			await write(alice);
			for (const key of [`mechHitokoto:item:${alice.id}`, 'mechHitokoto:index']) {
				const ttl = await redis.pttl(key);
				expect(ttl).toBeGreaterThan(DAY - MIN);
				expect(ttl).toBeLessThanOrEqual(DAY);
			}
		});

		test('消すと、すぐに見えなくなる。無くても失敗しない', async () => {
			await write(alice);
			await write(bob);
			const endpoint = new DeleteEndpoint(service);
			await exec(endpoint, alice);
			expect(await names(bob)).toEqual(['bob']);
			expect(await redis.exists(`mechHitokoto:item:${alice.id}`)).toBe(0);
			expect(await redis.zscore('mechHitokoto:index', alice.id)).toBeNull();
			await exec(endpoint, alice);
		});
	});

	describe('見える範囲', () => {
		test('まだ書いていない人にも、一覧が見える', async () => {
			await write(alice);
			expect(await names(bob)).toEqual(['alice']);
		});

		test('フォロワーだけの分は、フォローしている人と本人にだけ見える', async () => {
			await follow(bob, alice);
			// 逆向きのフォローでは見えない
			await follow(alice, carol);
			await write(alice, 'a', 'followers');
			expect(await canSee(alice, alice)).toBe(true);
			expect(await canSee(bob, alice)).toBe(true);
			expect(await canSee(carol, alice)).toBe(false);
		});

		test('フォローを外すと、すぐに見えなくなる', async () => {
			await follow(bob, alice);
			await write(alice, 'a', 'followers');
			expect(await canSee(bob, alice)).toBe(true);
			await followings.delete({ followerId: bob.id });
			expect(await canSee(bob, alice)).toBe(false);
		});

		test.each(['followers', 'everyone'] as const)('ブロックは、どちら向きでも互いに見えない (%s)', async (visibility) => {
			await follow(alice, bob);
			await follow(bob, alice);
			await write(alice, 'a', visibility);
			await write(bob, 'b', visibility);
			expect(await canSee(alice, bob)).toBe(true);
			expect(await canSee(bob, alice)).toBe(true);
			await block(alice, bob);
			expect(await canSee(alice, bob)).toBe(false);
			expect(await canSee(bob, alice)).toBe(false);
		});

		test('ミュートした人からだけ見えない', async () => {
			await write(alice);
			await write(bob);
			await mute(alice, bob);
			expect(await canSee(alice, bob)).toBe(false);
			expect(await canSee(bob, alice)).toBe(true);
		});

		test('凍結された人・退会中の人・退会した人は見えない。凍結が解ければまた見える', async () => {
			const dave = await createUser('dave');
			for (const user of [alice, bob, carol, dave]) await write(user);
			await users.update({ id: bob.id }, { isSuspended: true });
			await users.update({ id: carol.id }, { isDeleted: true });
			await users.delete({ id: dave.id });
			for (const user of [bob, carol, dave]) expect(await canSee(alice, user)).toBe(false);
			expect(await names(alice)).toEqual(['alice']);
			await users.update({ id: bob.id }, { isSuspended: false });
			expect(await canSee(alice, bob)).toBe(true);
		});

		test('24 時間の直前までは見え、過ぎると消える', async () => {
			await write(alice);
			setTime(DAY - 1);
			expect(await canSee(bob, alice)).toBe(true);
			setTime(DAY);
			expect(await canSee(bob, alice)).toBe(false);
		});

		test('見えないときと、書いていないときで、返事が同じ', async () => {
			await write(alice, 'a', 'followers');
			const hidden = await show(carol, alice);
			const none = await show(carol, bob);
			expect(hidden).toEqual({ serverTime: new Date(T0).toISOString(), hitokoto: null });
			expect(none).toEqual(hidden);
			expect(await show(alice, alice)).toMatchObject({ hitokoto: { text: 'a', visibility: 'followers' } });
		});

		test('見えないときと、書いていないときで、同じ問い合わせをする', async () => {
			const spies = [
				vi.spyOn(redis, 'get'),
				vi.spyOn(users, 'findBy'),
				vi.spyOn(followings, 'find'),
				vi.spyOn(mutings, 'find'),
				vi.spyOn(blockings, 'find'),
				vi.spyOn(roleService, 'getUserPolicies'),
			];
			const count = async (target: MiUser) => {
				for (const spy of spies) spy.mockClear();
				expect(await service.getVisible(carol, target.id)).toBeNull();
				return spies.map(spy => spy.mock.calls.length);
			};
			const none = await count(bob);
			await write(alice, 'a', 'followers');
			const outOfRange = await count(alice);
			await write(alice, 'a', 'everyone');
			await block(alice, carol);
			const blocked = await count(alice);
			expect(none).toEqual([1, 1, 1, 1, 2, 1]);
			expect(outOfRange).toEqual(none);
			expect(blocked).toEqual(none);
		});

		test('いない人の ID でも、無いときと同じ', async () => {
			expect(await service.getVisible(alice, idService.gen())).toBeNull();
		});

		test('全員に書いたあとで公開の投稿ができなくなった人の分は、フォロワーだけの扱いになる。戻ればまた見える', async () => {
			await follow(bob, alice);
			await write(alice, 'a', 'everyone');
			await write(bob, 'b', 'everyone');
			expect(await canSee(carol, alice)).toBe(true);
			const policies = vi.spyOn(roleService, 'getUserPolicies').mockImplementation(async id => ({ ...DEFAULT_POLICIES, canPublicNote: id !== alice.id }));
			expect(await canSee(carol, alice)).toBe(false);
			expect(await canSee(carol, bob)).toBe(true);
			for (const viewer of [alice, bob]) {
				expect(await service.getVisible(viewer, alice.id)).toMatchObject({ visibility: 'followers' });
				expect((await service.getList(viewer)).find(x => x.user.id === alice.id)).toMatchObject({ visibility: 'followers' });
			}
			policies.mockRestore();
			expect(await canSee(carol, alice)).toBe(true);
		});

		test('モデレーターでも、普通の一覧には、見えない人の分は混ざらない', async () => {
			vi.spyOn(roleService, 'isModerator').mockResolvedValue(true);
			await write(alice, 'a', 'followers');
			expect(await canSee(carol, alice)).toBe(false);
		});
	});

	describe('一覧', () => {
		test('自分、フォロー中の新しい順、ほかの人の新しい順', async () => {
			const [dave, erin] = [await createUser('dave'), await createUser('erin')];
			await follow(alice, bob);
			await follow(alice, dave);
			for (const [i, user] of [alice, bob, carol, dave, erin].entries()) {
				setTime(i * 1000);
				await write(user);
			}
			const res = await exec(new ListEndpoint(service), alice);
			expect(res.items.map((x: any) => [x.user.username, x.isFollowing])).toEqual([['alice', false], ['dave', true], ['bob', true], ['erin', false], ['carol', false]]);
			expect(res.serverTime).toBe(new Date(T0 + 4000).toISOString());
			expect(res.items[1]).toMatchObject({ text: 'dave です', writtenAt: new Date(T0 + 3000).toISOString(), expiresAt: new Date(T0 + 3000 + DAY).toISOString() });
		});

		test('外したあとで 100 人まで。フォロー中の人が先に入る', async () => {
			await write(alice);
			await follow(alice, bob);
			await write(bob);
			const rows = Array.from({ length: HITOKOTO_LIST_MAX + 20 }, (_, i) => ({ id: idService.gen(), username: `u${i}`, usernameLower: `u${i}` }));
			await users.insert(rows);
			for (const [i, row] of rows.entries()) {
				setTime(1000 + i);
				await service.write(row, { text: 'a', visibility: 'everyone' });
			}
			// 新しいほうの 10 人を凍結する
			for (const { id } of rows.slice(-10)) await users.update({ id }, { isSuspended: true });
			const list = await names(alice);
			expect(list).toHaveLength(HITOKOTO_LIST_MAX);
			expect(list.slice(0, 3)).toEqual(['alice', 'bob', `u${HITOKOTO_LIST_MAX + 9}`]);
		});

		test('公開の投稿ができなくなった人を外したあとで 100 人まで。許可はキャッシュから読む', async () => {
			const rows = Array.from({ length: HITOKOTO_LIST_MAX + 5 }, (_, i) => ({ id: idService.gen(), username: `u${i}`, usernameLower: `u${i}` }));
			await users.insert(rows);
			for (const [i, row] of rows.entries()) {
				setTime(1000 + i);
				await service.write(row, { text: 'a', visibility: 'everyone' });
			}
			const newest = new Set(rows.slice(-5).map(x => x.id));
			await names(alice);
			const assignments = vi.spyOn(roleService['roleAssignmentsRepository'], 'findBy');
			expect(await names(alice)).toHaveLength(HITOKOTO_LIST_MAX);
			expect(assignments).not.toHaveBeenCalled();
			vi.spyOn(roleService, 'getUserPolicies').mockImplementation(async id => ({ ...DEFAULT_POLICIES, canPublicNote: !newest.has(id!) }));
			const list = await names(alice);
			expect(list).toHaveLength(HITOKOTO_LIST_MAX);
			expect(list[0]).toBe(`u${HITOKOTO_LIST_MAX - 1}`);
		});

		test('本人だけが見る項目を含めない', async () => {
			await write(bob);
			const [item] = await service.getList(alice);
			expect(item.user).toEqual((await app.get(UserEntityService).packMany([bob], alice))[0]);
			expect(item.user).not.toHaveProperty('token');
		});

		test('普通のユーザー情報には、ひとことが入らない', async () => {
			await write(alice, 'とくべつな文');
			const packed = await app.get(UserEntityService).pack(alice.id, alice, { schema: 'MeDetailed', includeSecrets: true });
			expect(JSON.stringify(packed)).not.toContain('とくべつな文');
		});
	});

	describe('全体の上限', () => {
		const fill = async (count: number, at = T0) => {
			const pipeline = redis.pipeline();
			for (let i = 0; i < count; i++) pipeline.zadd('mechHitokoto:index', at, `x${i}`);
			await pipeline.exec();
		};

		test('いっぱいなら書けない。書いている人は書き直せる', async () => {
			await write(alice);
			await fill(HITOKOTO_USERS_MAX - 1);
			await expect(update(bob, { text: 'b' })).rejects.toMatchObject({ code: 'HITOKOTO_IS_FULL' });
			expect(await service.get(bob.id)).toBeNull();
			expect(await update(alice, { text: '書き直し' })).toMatchObject({ text: '書き直し' });
			await service.remove(alice.id);
			await update(bob, { text: 'b' });
		});

		test('同時に書いても、上限を超えない', async () => {
			await write(alice);
			await fill(HITOKOTO_USERS_MAX - 6);
			// 空きは 5 つ
			const results = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => service.write({ id: `y${i}` }, { text: 'a', visibility: 'followers' })));
			expect(results.filter(x => x.status === 'fulfilled')).toHaveLength(5);
			for (const x of results) if (x.status === 'rejected') expect(x.reason).toMatchObject({ id: hitokotoErrors.full });
			expect(await redis.zcard('mechHitokoto:index')).toBe(HITOKOTO_USERS_MAX);
		});

		test('24 時間を過ぎた人は、数える前に外す', async () => {
			await fill(HITOKOTO_USERS_MAX);
			setTime(DAY - 1);
			await expect(write(alice)).rejects.toMatchObject({ id: hitokotoErrors.full });
			setTime(DAY);
			await write(alice);
			expect(await redis.zcard('mechHitokoto:index')).toBe(1);
		});
	});

	describe('モデレーター', () => {
		test('範囲によらず読める', async () => {
			await write(alice, 'a', 'followers');
			await block(alice, bob);
			expect(await exec(new AdminShowEndpoint(service), bob, { userId: alice.id })).toMatchObject({ hitokoto: { text: 'a', visibility: 'followers' } });
			expect(await exec(new AdminShowEndpoint(service), bob, { userId: carol.id })).toMatchObject({ hitokoto: null });
		});

		test('消すと記録に残る。文は残らない。無ければ記録しない', async () => {
			const endpoint = new AdminDeleteEndpoint(users, service, app.get(ModerationLogService));
			await write(alice, 'ひどい文');
			await exec(endpoint, bob, { userId: alice.id });
			expect(await service.get(alice.id)).toBeNull();
			await vi.waitFor(async () => expect(await moderationLogs.count()).toBe(1));
			await exec(endpoint, bob, { userId: alice.id });
			await exec(endpoint, bob, { userId: carol.id });
			await redis.ping();
			const logs = await moderationLogs.find();
			expect(logs).toHaveLength(1);
			expect(logs[0]).toMatchObject({ userId: bob.id, type: 'deleteHitokoto' });
			expect(logs[0].info).toEqual({ userId: alice.id, userUsername: 'alice', userHost: null });
		});
	});

	test('オフのときは、どの API も専用のエラーを返す', async () => {
		await write(alice);
		config.mechHitokoto.enabled = false;
		const disabled = { code: 'HITOKOTO_DISABLED' };
		await expect(update(bob, { text: 'b' })).rejects.toMatchObject(disabled);
		await expect(show(bob, alice)).rejects.toMatchObject(disabled);
		await expect(exec(new ListEndpoint(service), bob)).rejects.toMatchObject(disabled);
		await expect(exec(new DeleteEndpoint(service), alice)).rejects.toMatchObject(disabled);
		await expect(exec(new AdminShowEndpoint(service), bob, { userId: alice.id })).rejects.toMatchObject(disabled);
		await expect(exec(new AdminDeleteEndpoint(users, service, app.get(ModerationLogService)), bob, { userId: alice.id })).rejects.toMatchObject(disabled);
		expect(await service.get(bob.id)).toBeNull();
	});
});
