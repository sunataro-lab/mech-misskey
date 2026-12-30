/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { RoleService } from '@/core/RoleService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { extractUrlsForKeyWordCheck } from '@/misc/extract-urls-for-keyword-check.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import {
	checkHitokotoText,
	HITOKOTO_LIFETIME_MS,
	isHitokotoAlive,
	isInHitokotoRange,
	normalizeHitokotoText,
	sortHitokotos,
	stripZeroWidth,
} from '@/misc/mech-hitokoto.js';
import type { Hitokoto, HitokotoVisibility } from '@/misc/mech-hitokoto.js';
import type { BlockingsRepository, FollowingsRepository, MiMeta, MiUser, MutingsRepository, UsersRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';

/** 一覧に出す人数 (自分を含む) */
export const HITOKOTO_LIST_MAX = 100;
/** ひとことを置ける人数。Redis に置く量を抑えるため */
export const HITOKOTO_USERS_MAX = 1000;

export const hitokotoErrors = {
	empty: '35b51504-d69c-47fd-a489-3321f0699608',
	tooLong: '5b052288-ba3b-444a-92be-22ed04a1e0c3',
	prohibitedWords: '64f92486-69c5-4f24-8fac-c9ef3f17d067',
	full: '50329469-a2b0-4b96-b76b-e2db4ff2c370',
} as const;

// 人の ID を、書いた時刻の順に並べた sorted set
const INDEX_KEY = 'mechHitokoto:index';
// 人ごとの、書いた時刻と文と範囲
const itemKey = (userId: MiUser['id']) => `mechHitokoto:item:${userId}`;

// 期限の過ぎた人を外してから数え、空きがあるか、もう書いている人なら置く。いっぱいなら 0 を返す
// 書いた時刻は、書き直すと必ず大きくなるようにする
const WRITE_SCRIPT = `
local now = tonumber(ARGV[2])
local lifetime = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - lifetime)
local previous = redis.call('ZSCORE', KEYS[2], ARGV[1])
if previous then
	if tonumber(previous) >= now then now = tonumber(previous) + 1 end
elseif redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[4]) then
	return 0
end
redis.call('SET', KEYS[1], string.format('%.0f', now) .. ' ' .. ARGV[5], 'PX', lifetime)
redis.call('ZADD', KEYS[2], now, ARGV[1])
redis.call('PEXPIRE', KEYS[2], lifetime)
return now
`;

export type HitokotoListItem = Hitokoto & {
	user: Packed<'UserLite'>;
	isFollowing: boolean;
};

/**
 * Mech-Misskey で追加: 24 時間のひとこと
 *
 * Redis だけに置き、DB には何も書かない。見える人かどうかは、読むたびに確かめる
 */
@Injectable()
export class MechHitokotoService {
	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		@Inject(DI.mutingsRepository)
		private mutingsRepository: MutingsRepository,

		@Inject(DI.blockingsRepository)
		private blockingsRepository: BlockingsRepository,

		private roleService: RoleService,
		private utilityService: UtilityService,
		private userEntityService: UserEntityService,
	) {
	}

	/** 設定ファイルで使えるようにしているか */
	public get isEnabled(): boolean {
		return this.config.mechHitokoto.enabled;
	}

	/** 書く。もう書いていれば、書き直す。公開の投稿ができない人の分は、フォロワーだけにする */
	@bindThis
	public async write(me: { id: MiUser['id'] }, params: { text: string; visibility: HitokotoVisibility }): Promise<Hitokoto> {
		const text = normalizeHitokotoText(params.text);
		const problem = checkHitokotoText(text);
		if (problem != null) throw new IdentifiableError(hitokotoErrors[problem], `The text is ${problem}.`);

		if ([text, stripZeroWidth(text)].some(target => this.isProhibited(target))) {
			throw new IdentifiableError(hitokotoErrors.prohibitedWords, 'The text contains prohibited words.');
		}

		const visibility = await this.getAllowedVisibility(me.id, params.visibility);

		const writtenAt = await this.redisClient.eval(
			WRITE_SCRIPT, 2, itemKey(me.id), INDEX_KEY,
			me.id, Date.now(), HITOKOTO_LIFETIME_MS, HITOKOTO_USERS_MAX, JSON.stringify({ text, visibility }),
		) as number;
		if (writtenAt === 0) throw new IdentifiableError(hitokotoErrors.full, 'Too many users have written.');

		return { text, visibility, writtenAt };
	}

	/** 消す。無くてもよい。あったかどうかを返す */
	@bindThis
	public async remove(userId: MiUser['id']): Promise<boolean> {
		const results = await this.redisClient.multi()
			.del(itemKey(userId))
			.zrem(INDEX_KEY, userId)
			.exec();
		const failed = results?.find(([err]) => err != null);
		if (results == null || failed != null) throw failed?.[0] ?? new Error('Failed to delete the hitokoto.');
		return results[0][1] === 1;
	}

	/** 見える範囲によらず読む。モデレーターの画面で使う */
	@bindThis
	public async get(userId: MiUser['id']): Promise<Hitokoto | null> {
		return this.parse(await this.redisClient.get(itemKey(userId)), Date.now());
	}

	/** 1 人の分を読む。見えないときも、無いときと同じ問い合わせをして、同じ null を返す */
	@bindThis
	public async getVisible(me: { id: MiUser['id'] }, userId: MiUser['id']): Promise<Hitokoto | null> {
		const [item, { following, hidden }, users] = await Promise.all([
			this.get(userId),
			this.getRelations(me.id, [userId]),
			this.findActiveUsers([userId]),
		]);
		if (users.length === 0) return null;
		const visibility = await this.getAllowedVisibility(userId, item?.visibility ?? 'followers');
		if (item == null || hidden.has(userId)) return null;
		if (!isInHitokotoRange({ visibility }, { isMe: userId === me.id, isFollowing: following.has(userId) })) return null;
		return { ...item, visibility };
	}

	/** 見える人の一覧。自分が先頭で、フォロー中の人、ほかの人が続く */
	@bindThis
	public async getList(me: { id: MiUser['id'] }): Promise<HitokotoListItem[]> {
		const all = await this.getAll(Date.now());
		if (all.length === 0) return [];

		const { following, hidden } = await this.getRelations(me.id, all.map(item => item.userId));
		const isVisible = (item: Pick<Hitokoto, 'visibility'> & { userId: MiUser['id'] }) => !hidden.has(item.userId) &&
			isInHitokotoRange(item, { isMe: item.userId === me.id, isFollowing: following.has(item.userId) });
		const candidates = sortHitokotos(all.filter(isVisible), me.id, following);
		const byUserId = new Map(candidates.map(item => [item.userId, item]));

		// 凍結された人などを外したあとで数えるので、上限に届くまで少しずつ読む
		const items: (typeof candidates[number] & { owner: MiUser })[] = [];
		for (let i = 0; i < candidates.length && items.length < HITOKOTO_LIST_MAX; i += HITOKOTO_LIST_MAX) {
			const owners = await this.findActiveUsers(candidates.slice(i, i + HITOKOTO_LIST_MAX).map(item => item.userId));
			const current = await Promise.all(owners.map(async owner => {
				const item = byUserId.get(owner.id)!;
				const visibility = item.visibility === 'everyone' ? await this.getAllowedVisibility(owner.id, item.visibility) : item.visibility;
				return { ...item, owner, visibility };
			}));
			items.push(...current.filter(isVisible));
		}
		items.splice(HITOKOTO_LIST_MAX);

		const users = await this.userEntityService.packMany(items.map(item => item.owner), me);
		return items.map(({ userId, text, visibility, writtenAt }, i) => ({ user: users[i], text, visibility, writtenAt, isFollowing: following.has(userId) }));
	}

	/** 公開の投稿ができない人の分は、フォロワーだけにする。ロールは RoleService のキャッシュから読む */
	@bindThis
	private async getAllowedVisibility(userId: MiUser['id'], visibility: HitokotoVisibility): Promise<HitokotoVisibility> {
		const { canPublicNote } = await this.roleService.getUserPolicies(userId);
		return canPublicNote ? visibility : 'followers';
	}

	/** 投稿と同じ形にして、禁止ワードを調べる */
	@bindThis
	private isProhibited(text: string): boolean {
		return this.utilityService.isKeyWordIncluded(
			this.utilityService.concatNoteContentsForKeyWordCheck({ text, others: extractUrlsForKeyWordCheck(text) }),
			this.meta.prohibitedWords,
		);
	}

	@bindThis
	private async getAll(now: number): Promise<(Hitokoto & { userId: MiUser['id'] })[]> {
		const ids = await this.redisClient.zrange(INDEX_KEY, `(${now - HITOKOTO_LIFETIME_MS}`, '+inf', 'BYSCORE');
		if (ids.length === 0) return [];
		const values = await this.redisClient.mget(ids.map(itemKey));
		return ids.flatMap((userId, i) => {
			const item = this.parse(values[i], now);
			return item == null ? [] : [{ userId, ...item }];
		});
	}

	/** フォローしている人と、ブロックした人・された人・ミュートした人。外した直後にも合うように、DB から読む */
	@bindThis
	private async getRelations(meId: MiUser['id'], userIds: MiUser['id'][]): Promise<{ following: Set<MiUser['id']>; hidden: Set<MiUser['id']> }> {
		const [followings, mutings, blockings, blockeds] = await Promise.all([
			this.followingsRepository.find({ where: { followerId: meId, followeeId: In(userIds) }, select: { followeeId: true } }),
			this.mutingsRepository.find({ where: { muterId: meId, muteeId: In(userIds) }, select: { muteeId: true } }),
			this.blockingsRepository.find({ where: { blockerId: meId, blockeeId: In(userIds) }, select: { blockeeId: true } }),
			this.blockingsRepository.find({ where: { blockerId: In(userIds), blockeeId: meId }, select: { blockerId: true } }),
		]);
		return {
			following: new Set(followings.map(x => x.followeeId)),
			hidden: new Set([
				...mutings.map(x => x.muteeId),
				...blockings.map(x => x.blockeeId),
				...blockeds.map(x => x.blockerId),
			]),
		};
	}

	/** 渡した順のまま、退会した人・退会中の人・凍結された人を外す */
	@bindThis
	private async findActiveUsers(ids: MiUser['id'][]): Promise<MiUser[]> {
		const users = new Map((await this.usersRepository.findBy({ id: In(ids), isSuspended: false, isDeleted: false })).map(user => [user.id, user]));
		return ids.flatMap(id => users.get(id) ?? []);
	}

	@bindThis
	private parse(value: string | null | undefined, now: number): Hitokoto | null {
		if (value == null) return null;
		const separator = value.indexOf(' ');
		const writtenAt = Number(value.slice(0, separator));
		if (!isHitokotoAlive({ writtenAt }, now)) return null;
		return { ...JSON.parse(value.slice(separator + 1)) as Omit<Hitokoto, 'writtenAt'>, writtenAt };
	}
}
