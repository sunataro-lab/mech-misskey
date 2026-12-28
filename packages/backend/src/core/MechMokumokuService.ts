/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { advanceMokumokuTimer, mokumokuTags, startMokumokuTimer } from '@/misc/mech-mokumoku.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import type { MokumokuPhase, MokumokuTag, MokumokuTimer, MokumokuTimerState } from '@/misc/mech-mokumoku.js';
import type { MiUser, UsersRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';

/** 最後に呼んでから、部屋にいるとみなす時間 */
export const MOKUMOKU_TIMEOUT_MS = 1000 * 60 * 3;
/** 一覧に出す人数 (自分を含む) */
export const MOKUMOKU_LIST_MAX = 100;
/** 部屋に入れる人数。Redis に置く量を抑えるため */
export const MOKUMOKU_ROOM_MAX = 1000;

// 人の ID を、最後に呼んだ時刻の順に並べた sorted set
const ROOM_KEY = 'mechMokumoku:room';
// 人ごとのカテゴリとタイマー
const memberKey = (userId: MiUser['id']) => `mechMokumoku:member:${userId}`;

// 凍結された人と、消えたアカウントを外す
const ACTIVE = { isSuspended: false, isDeleted: false };

type MemberData = MokumokuTimerState & {
	tag: MokumokuTag;
	startedAt: number;
};

export type MokumokuMember = {
	user: Packed<'UserLite'>;
	tag: MokumokuTag;
	startedAt: string;
	timer: MokumokuTimer;
	phase: MokumokuPhase | null;
	phaseEndsAt: string | null;
};

/**
 * Mech-Misskey で追加: もくもく部屋
 * いまいる人だけを Redis に置き、DB には何も書かない
 */
@Injectable()
export class MechMokumokuService {
	constructor(
		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private cacheService: CacheService,
		private userEntityService: UserEntityService,
	) {
	}

	/** 部屋に入る。もう入っていれば、カテゴリとタイマーだけを変える */
	@bindThis
	public async enter(me: { id: MiUser['id'] }, params: {
		tag: MokumokuTag;
		timer: MokumokuTimer;
		phase: MokumokuPhase;
		remaining: number | null;
	}): Promise<void> {
		const now = Date.now();
		const current = this.parse(await this.redisClient.get(memberKey(me.id)));
		if (current == null) {
			await this.removeExpired(now);
			if (await this.redisClient.zcard(ROOM_KEY) >= MOKUMOKU_ROOM_MAX) {
				throw new IdentifiableError('3a6e90a9-2705-47ff-8887-3817ea375ea2', 'The room is full.');
			}
		}

		const data: MemberData = {
			tag: params.tag,
			startedAt: current?.startedAt ?? now,
			...startMokumokuTimer(params.timer, params.phase, params.remaining, now),
		};

		await this.redisClient.multi()
			.set(memberKey(me.id), JSON.stringify(data), 'PX', MOKUMOKU_TIMEOUT_MS)
			.zadd(ROOM_KEY, now, me.id)
			.pexpire(ROOM_KEY, MOKUMOKU_TIMEOUT_MS)
			.exec();
	}

	/**
	 * 部屋にい続ける。部屋にいなければ何もせず false を返す
	 * (ほかの端末で出たのに、開いたままの端末の呼び出しで入り直さないように)
	 */
	@bindThis
	public async keep(me: { id: MiUser['id'] }): Promise<boolean> {
		if (await this.redisClient.pexpire(memberKey(me.id), MOKUMOKU_TIMEOUT_MS) === 0) return false;
		await this.redisClient.multi()
			.zadd(ROOM_KEY, Date.now(), me.id)
			.pexpire(ROOM_KEY, MOKUMOKU_TIMEOUT_MS)
			.exec();
		return true;
	}

	/** 部屋を出る。いなくてもよい */
	@bindThis
	public async leave(me: { id: MiUser['id'] }): Promise<void> {
		await this.redisClient.multi()
			.del(memberKey(me.id))
			.zrem(ROOM_KEY, me.id)
			.exec();
	}

	/**
	 * 人数と、カテゴリごとの数
	 * 一覧との差から、自分をブロックしている人がいると知られないように、一覧と同じ人だけを数える
	 */
	@bindThis
	public async getSummary(me: { id: MiUser['id'] }): Promise<{ usersCount: number; tags: Record<MokumokuTag, number> }> {
		const members = await this.excludeHidden(me, await this.getMembers(Date.now()));
		const ids = members.size === 0 ? [] : await this.usersRepository.find({
			where: { id: In([...members.keys()]), ...ACTIVE },
			select: { id: true },
		});

		const tags = Object.fromEntries(mokumokuTags.map(tag => [tag, 0])) as Record<MokumokuTag, number>;
		for (const { id } of ids) {
			tags[members.get(id)!.tag]++;
		}
		return { usersCount: ids.length, tags };
	}

	/** いまいる人。自分が先頭で、あとは新しく入った順。自分がいなければ空 */
	@bindThis
	public async getList(me: { id: MiUser['id'] }): Promise<MokumokuMember[]> {
		const now = Date.now();
		const all = await this.getMembers(now);
		if (!all.has(me.id)) return [];

		const members = await this.excludeHidden(me, all);
		const ids = [...members]
			.filter(([id]) => id !== me.id)
			.sort(([aId, a], [bId, b]) => b.startedAt - a.startedAt || (aId < bId ? 1 : -1))
			.map(([id]) => id);
		ids.unshift(me.id);

		// 凍結された人などを外したあとで数えるので、上限に届くまで少しずつ読む
		const users: MiUser[] = [];
		for (let i = 0; i < ids.length && users.length < MOKUMOKU_LIST_MAX; i += MOKUMOKU_LIST_MAX) {
			users.push(...await this.findActiveUsers(ids.slice(i, i + MOKUMOKU_LIST_MAX)));
		}

		const packed = await this.userEntityService.packMany(users.slice(0, MOKUMOKU_LIST_MAX), me);
		return packed.map(user => {
			const member = members.get(user.id)!;
			const { timer, phase, phaseEndsAt } = advanceMokumokuTimer(member, now);
			return {
				user,
				tag: member.tag,
				startedAt: new Date(member.startedAt).toISOString(),
				timer,
				phase,
				phaseEndsAt: phaseEndsAt == null ? null : new Date(phaseEndsAt).toISOString(),
			};
		});
	}

	/** 時間を過ぎた人を外す。時刻で消すので、同時に呼び直した人は消えない */
	@bindThis
	private async removeExpired(now: number): Promise<void> {
		await this.redisClient.zremrangebyscore(ROOM_KEY, '-inf', `(${now - MOKUMOKU_TIMEOUT_MS}`);
	}

	@bindThis
	private async getMembers(now: number): Promise<Map<MiUser['id'], MemberData>> {
		await this.removeExpired(now);
		const ids = await this.redisClient.zrange(ROOM_KEY, 0, -1);
		if (ids.length === 0) return new Map();

		const values = await this.redisClient.mget(ids.map(memberKey));
		const members = new Map<MiUser['id'], MemberData>();
		for (const [i, id] of ids.entries()) {
			const data = this.parse(values[i]);
			if (data != null) members.set(id, data);
		}
		return members;
	}

	/** ブロックした人・された人と、ミュートした人を外す */
	@bindThis
	private async excludeHidden(me: { id: MiUser['id'] }, members: Map<MiUser['id'], MemberData>): Promise<Map<MiUser['id'], MemberData>> {
		const [muting, blocking, blocked] = await Promise.all([
			this.cacheService.userMutingsCache.fetch(me.id),
			this.cacheService.userBlockingCache.fetch(me.id),
			this.cacheService.userBlockedCache.fetch(me.id),
		]);
		return new Map([...members].filter(([id]) => !muting.has(id) && !blocking.has(id) && !blocked.has(id)));
	}

	/** 渡した順のまま、消えたアカウントと凍結された人を外す */
	@bindThis
	private async findActiveUsers(ids: MiUser['id'][]): Promise<MiUser[]> {
		if (ids.length === 0) return [];
		const users = new Map((await this.usersRepository.findBy({ id: In(ids), ...ACTIVE })).map(user => [user.id, user]));
		return ids.flatMap(id => users.get(id) ?? []);
	}

	@bindThis
	private parse(value: string | null | undefined): MemberData | null {
		return value == null ? null : JSON.parse(value) as MemberData;
	}
}
