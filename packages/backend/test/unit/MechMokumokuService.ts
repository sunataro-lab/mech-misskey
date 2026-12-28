/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import type * as Redis from 'ioredis';
import { GlobalModule } from '@/GlobalModule.js';
import { CoreModule } from '@/core/CoreModule.js';
import { CacheService } from '@/core/CacheService.js';
import { IdService } from '@/core/IdService.js';
import { MechMokumokuService, MOKUMOKU_LIST_MAX, MOKUMOKU_ROOM_MAX } from '@/core/MechMokumokuService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { advanceMokumokuTimer, startMokumokuTimer } from '@/misc/mech-mokumoku.js';
import { DI } from '@/di-symbols.js';
import { MiUser } from '@/models/_.js';
import type { BlockingsRepository, MutingsRepository, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { meta as showMeta } from '@/server/api/endpoints/mech/mokumoku/show.js';
import { meta as pingMeta, paramDef as pingParamDef } from '@/server/api/endpoints/mech/mokumoku/ping.js';
import { meta as leaveMeta } from '@/server/api/endpoints/mech/mokumoku/leave.js';
import PingEndpoint from '@/server/api/endpoints/mech/mokumoku/ping.js';

const MIN = 1000 * 60;
const T0 = Date.UTC(2026, 11, 28, 3, 0, 0);

describe('もくもく部屋のタイマー', () => {
	test('段の終わりは、サーバーの時刻に残りを足したもの', () => {
		expect(startMokumokuTimer('25-5', 'work', null, T0)).toEqual({ timer: '25-5', phase: 'work', phaseEndsAt: T0 + 25 * MIN });
		expect(startMokumokuTimer('50-10', 'break', 90, T0)).toEqual({ timer: '50-10', phase: 'break', phaseEndsAt: T0 + 90_000 });
		expect(startMokumokuTimer('none', 'work', 90, T0)).toEqual({ timer: 'none', phase: null, phaseEndsAt: null });
	});

	test('残りは、その段の長さを超えない', () => {
		expect(startMokumokuTimer('25-5', 'work', 3600, T0).phaseEndsAt).toBe(T0 + 25 * MIN);
		expect(startMokumokuTimer('25-5', 'break', 3600, T0).phaseEndsAt).toBe(T0 + 5 * MIN);
		expect(startMokumokuTimer('25-5', 'work', -5, T0).phaseEndsAt).toBe(T0);
	});

	test('終わりを過ぎたら、いまの段まで進む', () => {
		const state = startMokumokuTimer('25-5', 'work', null, T0);
		const at = (min: number) => {
			const s = advanceMokumokuTimer(state, T0 + min * MIN);
			return [s.phase, (s.phaseEndsAt! - T0) / MIN];
		};
		expect(at(24.9)).toEqual(['work', 25]);
		expect(at(25)).toEqual(['break', 30]);
		expect(at(29.9)).toEqual(['break', 30]);
		expect(at(30)).toEqual(['work', 55]);
		expect(at(55)).toEqual(['break', 60]);
		// 30 分で 1 周。300 分後は 10 周目の終わりで、次の作業の頭
		expect(at(300)).toEqual(['work', 325]);
		expect(at(326)).toEqual(['break', 330]);
	});
});

describe('もくもく部屋の API の決まり', () => {
	test.each([['show', showMeta], ['ping', pingMeta], ['leave', leaveMeta]])('%s は、ログインが要り、外部アプリから呼べず、1 分に 10 回まで', (_, meta) => {
		expect(meta.requireCredential).toBe(true);
		expect(meta.secure).toBe(true);
		expect(meta.limit).toEqual({ duration: MIN, max: 10 });
	});

	test('カテゴリは 8 個', () => {
		expect([...pingParamDef.properties.tag.enum].sort()).toEqual(['analysis', 'design', 'drafting', 'experiment', 'other', 'paper', 'programming', 'study']);
	});
});

describe('MechMokumokuService', () => {
	let app: TestingModule;
	let service: MechMokumokuService;
	let redis: Redis.Redis;
	let usersRepository: UsersRepository;
	let userProfilesRepository: UserProfilesRepository;
	let mutingsRepository: MutingsRepository;
	let blockingsRepository: BlockingsRepository;
	let cacheService: CacheService;
	let idService: IdService;

	let alice: MiUser;
	let bob: MiUser;
	let carol: MiUser;

	async function createUser(username: string) {
		const id = idService.gen();
		await usersRepository.insert({ id, username, usernameLower: username.toLowerCase() });
		await userProfilesRepository.insert({ userId: id });
		return await usersRepository.findOneByOrFail({ id });
	}

	/** 前の試験で読んだキャッシュを捨てる */
	async function refresh(...users: MiUser[]) {
		for (const { id } of users) {
			await cacheService.userMutingsCache.delete(id);
			await cacheService.userBlockingCache.delete(id);
			await cacheService.userBlockedCache.delete(id);
		}
	}

	const enter = (user: MiUser, params: Partial<Parameters<MechMokumokuService['enter']>[1]> = {}) =>
		service.enter(user, { tag: 'paper', timer: 'none', phase: 'work', remaining: null, ...params });
	const names = async (user: MiUser) => (await service.getList(user)).map(m => m.user.username);
	const setTime = (ms: number) => vi.setSystemTime(T0 + ms);

	beforeAll(async () => {
		app = await Test.createTestingModule({ imports: [GlobalModule, CoreModule] }).compile();
		await app.init();
		app.enableShutdownHooks();
		service = app.get(MechMokumokuService);
		redis = app.get(DI.redis);
		usersRepository = app.get(DI.usersRepository);
		userProfilesRepository = app.get(DI.userProfilesRepository);
		mutingsRepository = app.get(DI.mutingsRepository);
		blockingsRepository = app.get(DI.blockingsRepository);
		cacheService = app.get(CacheService);
		idService = app.get(IdService);
	});

	afterAll(async () => {
		await app.close();
	});

	beforeEach(async () => {
		alice = await createUser('alice');
		bob = await createUser('bob');
		carol = await createUser('carol');
		vi.useFakeTimers({ toFake: ['Date'], now: T0 });
	});

	afterEach(async () => {
		vi.useRealTimers();
		await usersRepository.createQueryBuilder().delete().execute();
		const prefix = redis.options.keyPrefix ?? '';
		const keys = await redis.keys(`${prefix}mechMokumoku:*`);
		if (keys.length > 0) await redis.del(keys.map(key => key.slice(prefix.length)));
	});

	test('入ると、自分が一覧に出る', async () => {
		await enter(alice, { tag: 'design', timer: '25-5' });
		const list = await service.getList(alice);
		expect(list).toHaveLength(1);
		expect(list[0]).toMatchObject({
			tag: 'design',
			timer: '25-5',
			phase: 'work',
			startedAt: new Date(T0).toISOString(),
			phaseEndsAt: new Date(T0 + 25 * MIN).toISOString(),
		});
		expect(list[0].user.id).toBe(alice.id);
	});

	test('自分が先頭で、あとは新しく入った順', async () => {
		await enter(alice);
		setTime(1000);
		await enter(bob);
		setTime(2000);
		await enter(carol);
		expect(await names(alice)).toEqual(['alice', 'carol', 'bob']);
		expect(await names(bob)).toEqual(['bob', 'carol', 'alice']);
	});

	test('部屋にいない人には、名前を返さない', async () => {
		await enter(alice);
		expect(await service.getList(bob)).toEqual([]);
		expect(JSON.stringify(await service.getSummary(bob))).not.toContain('alice');
	});

	test('カテゴリとタイマーを変えても、始めた時刻は変わらない', async () => {
		await enter(alice, { tag: 'paper' });
		setTime(MIN);
		await enter(alice, { tag: 'study', timer: '50-10' });
		const [me] = await service.getList(alice);
		expect(me).toMatchObject({ tag: 'study', timer: '50-10', startedAt: new Date(T0).toISOString(), phaseEndsAt: new Date(T0 + 51 * MIN).toISOString() });
		expect((await service.getSummary(alice)).usersCount).toBe(1);
	});

	test('続けるだけの呼び出しは、カテゴリとタイマーを変えない。段は進む', async () => {
		await enter(alice, { tag: 'paper', timer: '25-5' });
		setTime(26 * MIN);
		expect(await service.keep(alice)).toBe(true);
		const [me] = await service.getList(alice);
		expect(me).toMatchObject({ tag: 'paper', phase: 'break', phaseEndsAt: new Date(T0 + 30 * MIN).toISOString() });
	});

	test('途中で閉じた人は、ほかの人が続けていても 3 分で消える', async () => {
		await enter(alice);
		await enter(bob);
		setTime(3 * MIN);
		await service.keep(bob);
		expect(await names(bob)).toEqual(['bob', 'alice']);
		setTime(3 * MIN + 1);
		expect(await names(bob)).toEqual(['bob']);
		expect((await service.getSummary(bob)).usersCount).toBe(1);
		expect(await redis.zscore('mechMokumoku:room', alice.id)).toBeNull();
	});

	test('時間を過ぎた人が呼び直したのと同時に読んでも、その人は消えない', async () => {
		await enter(alice);
		await enter(bob);
		setTime(4 * MIN);
		await Promise.all([service.keep(bob), service.getSummary(bob), service.keep(alice), service.getSummary(alice), service.getSummary(carol)]);
		expect(new Set(await names(alice))).toEqual(new Set(['alice', 'bob']));
	});

	test('キーの期限は 3 分で、呼ぶたびに付け直す', async () => {
		await enter(alice);
		const keys = ['mechMokumoku:room', `mechMokumoku:member:${alice.id}`];
		for (const key of keys) await redis.pexpire(key, 1000);
		await service.keep(alice);
		for (const key of keys) {
			const ttl = await redis.pttl(key);
			expect(ttl).toBeGreaterThan(3 * MIN - 5000);
			expect(ttl).toBeLessThanOrEqual(3 * MIN);
		}
		for (const key of keys) await redis.pexpire(key, 1000);
		await enter(alice);
		for (const key of keys) expect(await redis.pttl(key)).toBeGreaterThan(3 * MIN - 5000);
	});

	test('出ると消える。いなくても失敗しない', async () => {
		await enter(alice);
		await enter(bob);
		await service.leave(alice);
		expect(await names(bob)).toEqual(['bob']);
		expect(await redis.exists(`mechMokumoku:member:${alice.id}`)).toBe(0);
		await service.leave(alice);
		await service.leave(carol);
	});

	test('片方の端末で出たら、もう片方の続ける呼び出しでは入り直さない', async () => {
		await enter(alice);
		await service.leave(alice);
		expect(await service.keep(alice)).toBe(false);
		expect((await service.getSummary(alice)).usersCount).toBe(0);
	});

	test('ブロックは、どちら向きでも互いに見えない', async () => {
		await blockingsRepository.insert({ id: idService.gen(), blockerId: alice.id, blockeeId: bob.id });
		await refresh(alice, bob, carol);
		for (const user of [alice, bob, carol]) await enter(user);
		expect(await names(alice)).toEqual(['alice', 'carol']);
		expect(await names(bob)).toEqual(['bob', 'carol']);
		expect(new Set(await names(carol))).toEqual(new Set(['carol', 'alice', 'bob']));
	});

	test('ミュートした人からだけ見えない', async () => {
		await mutingsRepository.insert({ id: idService.gen(), muterId: alice.id, muteeId: bob.id });
		await refresh(alice, bob);
		await enter(alice);
		await enter(bob);
		expect(await names(alice)).toEqual(['alice']);
		expect(await names(bob)).toEqual(['bob', 'alice']);
	});

	test('凍結された人と、消えたアカウントは、一覧にも人数にも入らない', async () => {
		const dave = await createUser('dave');
		for (const user of [alice, bob, carol, dave]) await enter(user);
		await usersRepository.update({ id: bob.id }, { isSuspended: true });
		await usersRepository.update({ id: carol.id }, { isDeleted: true });
		await usersRepository.delete({ id: dave.id });
		expect(await names(alice)).toEqual(['alice']);
		expect(await service.getSummary(alice)).toMatchObject({ usersCount: 1, tags: { paper: 1 } });
	});

	test('人数は、一覧に出る人だけを数える。差から、ブロックされていることが分からない', async () => {
		const dave = await createUser('dave');
		await blockingsRepository.insert({ id: idService.gen(), blockerId: alice.id, blockeeId: bob.id });
		await mutingsRepository.insert({ id: idService.gen(), muterId: carol.id, muteeId: dave.id });
		await refresh(alice, bob, carol, dave);
		await enter(alice, { tag: 'paper' });
		await enter(bob, { tag: 'paper' });
		await enter(carol, { tag: 'drafting' });
		await enter(dave, { tag: 'study' });
		for (const user of [alice, bob, carol, dave]) {
			const list = await service.getList(user);
			const summary = await service.getSummary(user);
			expect(summary.usersCount).toBe(list.length);
			for (const [tag, n] of Object.entries(summary.tags)) expect(list.filter(m => m.tag === tag)).toHaveLength(n);
		}
		const none = { paper: 0, design: 0, analysis: 0, experiment: 0, programming: 0, drafting: 0, study: 0, other: 0 };
		expect(await service.getSummary(bob)).toEqual({ usersCount: 3, tags: { ...none, paper: 1, drafting: 1, study: 1 } });
		expect(await service.getSummary(carol)).toEqual({ usersCount: 3, tags: { ...none, paper: 2, drafting: 1 } });
		expect(await service.getSummary(dave)).toEqual({ usersCount: 4, tags: { ...none, paper: 2, drafting: 1, study: 1 } });
		// 入る前の人にも、同じように数える
		await service.leave(bob);
		expect((await service.getSummary(bob)).usersCount).toBe(2);
	});

	test('1,000 人いても、人数は 1 回の問い合わせで数える', async () => {
		const ids = Array.from({ length: MOKUMOKU_ROOM_MAX }, () => idService.gen());
		await usersRepository.insert(ids.map((id, i) => ({ id, username: `m${i}`, usernameLower: `m${i}` })));
		const pipeline = redis.pipeline();
		for (const id of ids) {
			pipeline.zadd('mechMokumoku:room', T0, id);
			pipeline.set(`mechMokumoku:member:${id}`, JSON.stringify({ tag: 'study', startedAt: T0, timer: 'none', phase: null, phaseEndsAt: null }));
		}
		await pipeline.exec();
		const find = vi.spyOn(usersRepository, 'find');
		const start = performance.now();
		expect(await service.getSummary(alice)).toMatchObject({ usersCount: MOKUMOKU_ROOM_MAX, tags: { study: MOKUMOKU_ROOM_MAX } });
		expect(performance.now() - start).toBeLessThan(1000);
		expect(find).toHaveBeenCalledTimes(1);
		find.mockRestore();
	});

	test('一覧は、外したあとで 100 人まで。自分は必ず入る', async () => {
		await enter(alice);
		const ids: string[] = [];
		for (let i = 0; i < MOKUMOKU_LIST_MAX + 20; i++) {
			setTime(1000 + i);
			const user = await createUser(`u${i}`);
			ids.push(user.id);
			await enter(user);
		}
		// 新しいほうの 10 人を凍結する
		for (const id of ids.slice(-10)) await usersRepository.update({ id }, { isSuspended: true });
		const list = await names(alice);
		expect(list).toHaveLength(MOKUMOKU_LIST_MAX);
		expect(list[0]).toBe('alice');
		expect(list[1]).toBe(`u${MOKUMOKU_LIST_MAX + 9}`);
		expect((await service.getSummary(alice)).usersCount).toBe(1 + MOKUMOKU_LIST_MAX + 10);
	});

	test('部屋がいっぱいなら入れない。もういる人は続けられる', async () => {
		await enter(alice);
		for (let i = 1; i < MOKUMOKU_ROOM_MAX; i++) await redis.zadd('mechMokumoku:room', T0, `x${i}`);
		await expect(enter(bob)).rejects.toMatchObject({ id: '3a6e90a9-2705-47ff-8887-3817ea375ea2' });
		await enter(alice, { tag: 'study' });
		// 時間を過ぎた人は、数える前に外す
		setTime(4 * MIN);
		await enter(bob);
		expect(await names(bob)).toEqual(['bob']);
	});

	describe('ping', () => {
		const call = (params: Record<string, unknown>, user = alice) =>
			new PingEndpoint(service).exec(params, user as never, null);

		test('入った人の一覧とサーバーの時刻を返す', async () => {
			const res = await call({ tag: 'analysis', timer: '50-10', phase: 'break', remaining: 120 });
			expect(res).toMatchObject({
				joined: true,
				serverTime: new Date(T0).toISOString(),
				members: [{ tag: 'analysis', timer: '50-10', phase: 'break', phaseEndsAt: new Date(T0 + 2 * MIN).toISOString() }],
			});
		});

		test('部屋にいない人の続ける呼び出しは、名前を返さない', async () => {
			await enter(bob);
			expect(await call({ tag: 'paper', timer: 'none', keep: true })).toMatchObject({ joined: false, members: [] });
		});

		test.each([
			{ tag: 'game', timer: 'none' },
			{ tag: 'paper', timer: '90-15' },
			{ tag: 'paper' },
			{ timer: 'none' },
			{ tag: 'paper', timer: '25-5', phase: 'sleep' },
			{ tag: 'paper', timer: '25-5', remaining: 3601 },
			{ tag: 'paper', timer: '25-5', remaining: -1 },
			{ tag: 'paper', timer: '25-5', remaining: 1.5 },
		])('決まりの外の値は断る: %o', async (params) => {
			await expect(call(params)).rejects.toMatchObject({ code: 'INVALID_PARAM' });
			expect((await service.getSummary(alice)).usersCount).toBe(0);
		});
	});

	test('一覧に、本人だけが見る項目を含めない', async () => {
		await enter(alice);
		await enter(bob);
		const spy = await app.get(UserEntityService).packMany([bob], alice);
		const list = await service.getList(alice);
		expect(list[1].user).toEqual(spy[0]);
		expect(list[1].user).not.toHaveProperty('email');
		expect(list[1].user).not.toHaveProperty('token');
	});
});
