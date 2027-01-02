/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// フォローの整理（Mech-Misskey で追加）。フォローしている人を上限まで読み、並べ替えと絞り込みをする。
// 一覧はページの中だけに持ち、どこにも保存しない

import type * as Misskey from 'misskey-js';

const MINUTE = 1000 * 60;
const DAY = MINUTE * 60 * 24;

/** 1 回に読む人数（サーバーの上限） */
export const FOLLOWING_PAGE_SIZE = 100;
/** 読む人数の上限 */
export const FOLLOWING_MAX = 5000;
/** 一度に描く人数 */
export const FOLLOWING_SHOW = 100;
/** 最後のノートの古さで絞る日数 */
export const FOLLOWING_DAYS = [30, 90, 180, 365] as const;

export type FollowingRow = {
	/** フォローの id。ユーザーの id とは別 */
	id: string;
	followedAt: number;
	/** このサーバーに届いた最後のノートの日時。無ければ null */
	lastNoteAt: number | null;
	user: Misskey.entities.UserLite;
	isFollowed: boolean;
	isLocked: boolean;
};

export type FollowingRead = {
	rows: readonly FollowingRow[];
	/** ここより前にフォローした人が、まだ読んでいない分 */
	cursor: string | null;
	/** 最後の人まで読んだ */
	ended: boolean;
	/** 上限に達し、まだ残りがある */
	capped: boolean;
};

export const EMPTY_FOLLOWING: FollowingRead = { rows: [], cursor: null, ended: false, capped: false };

export type FollowingPageParams = { limit: number; untilId?: string };

/** 自己紹介なども入って返るので、一覧に要る分だけを持つ */
export function toFollowingRow(following: Misskey.entities.Following): FollowingRow | null {
	const u = following.followee;
	if (u == null) return null;
	const lastNoteAt = u.updatedAt == null ? NaN : Date.parse(u.updatedAt);
	return {
		id: following.id,
		followedAt: Date.parse(following.createdAt),
		lastNoteAt: Number.isNaN(lastNoteAt) ? null : lastNoteAt,
		user: {
			id: u.id,
			name: u.name,
			username: u.username,
			host: u.host,
			avatarUrl: u.avatarUrl,
			avatarBlurhash: u.avatarBlurhash,
			avatarDecorations: u.avatarDecorations,
			isBot: u.isBot,
			isCat: u.isCat,
			instance: u.instance,
			emojis: u.emojis,
			onlineStatus: u.onlineStatus,
		},
		isFollowed: u.isFollowed === true,
		isLocked: u.isLocked,
	};
}

/**
 * base の続きから、1 ページずつ順番に読む。サーバーはフォローした日の新しい順に返す。
 * 止めたときと失敗したときも、そこまで読んだ分を返す
 */
export async function readFollowing(base: FollowingRead, opts: {
	fetchPage: (params: FollowingPageParams) => Promise<Misskey.entities.Following[]>;
	signal: AbortSignal;
	onProgress?: (count: number) => void;
	/** 続けて要求しないための間 */
	pause?: () => Promise<void>;
}): Promise<{ read: FollowingRead; status: 'done' | 'aborted' | 'failed' }> {
	const rows = [...base.rows];
	let cursor = base.cursor;
	const result = (status: 'done' | 'aborted' | 'failed', end: { ended?: boolean; capped?: boolean } = {}) => ({
		read: { rows, cursor, ended: end.ended ?? false, capped: end.capped ?? false },
		status,
	});
	if (base.ended || base.capped) return { read: base, status: 'done' };
	try {
		while (!opts.signal.aborted) {
			const full = rows.length >= FOLLOWING_MAX;
			// 上限まで読んだら、残りがあるかだけを見る
			const limit = full ? 1 : Math.min(FOLLOWING_PAGE_SIZE, FOLLOWING_MAX - rows.length);
			const page = await opts.fetchPage({ limit, ...(cursor == null ? {} : { untilId: cursor }) });
			if (opts.signal.aborted) break;
			if (full) return result('done', page.length > 0 ? { capped: true } : { ended: true });
			for (const following of page) {
				const row = toFollowingRow(following);
				if (row != null) rows.push(row);
			}
			const last = page.at(-1)?.id;
			if (last == null || last === cursor || page.length < limit) return result('done', { ended: true });
			cursor = last;
			opts.onProgress?.(rows.length);
			await opts.pause?.();
		}
		return result('aborted');
	} catch {
		return result(opts.signal.aborted ? 'aborted' : 'failed');
	}
}

export type FollowingSort = 'oldest' | 'newest' | 'followed';

export type FollowingFilter = {
	sort: FollowingSort;
	/** 最後のノートがこの日数より前の人だけ。0 なら絞らない */
	days: number;
	notFollowedOnly: boolean;
	host: 'all' | 'local' | 'remote';
};

/** ノートの日時がある人と無い人に分けて、絞って並べる。日時の無い人は、日数では絞らず、フォローした順に並べる */
export function selectFollowing(rows: readonly FollowingRow[], filter: FollowingFilter, now: number): { dated: FollowingRow[]; undated: FollowingRow[] } {
	const dated: FollowingRow[] = [];
	const undated: FollowingRow[] = [];
	for (const row of rows) {
		if (filter.notFollowedOnly && row.isFollowed) continue;
		if (filter.host !== 'all' && (row.user.host == null) !== (filter.host === 'local')) continue;
		if (row.lastNoteAt == null) {
			undated.push(row);
		} else if (filter.days === 0 || row.lastNoteAt < now - filter.days * DAY) {
			dated.push(row);
		}
	}
	// 同じ日時のときも、いつも同じ順に並べる
	const byFollowed = (a: FollowingRow, b: FollowingRow) => a.followedAt - b.followedAt || (a.id < b.id ? -1 : 1);
	const sign = filter.sort === 'newest' ? -1 : 1;
	dated.sort(filter.sort === 'followed' ? byFollowed : (a, b) => sign * (a.lastNoteAt! - b.lastNoteAt!) || byFollowed(a, b));
	undated.sort(byFollowed);
	return { dated, undated };
}

function errorCode(err: unknown): string | null {
	return typeof err === 'object' && err != null && 'code' in err && typeof err.code === 'string' ? err.code : null;
}

/** 解除に失敗した理由。もうフォローしていないときは、解除できたのと同じに扱える */
export function unfollowFailure(err: unknown): 'limited' | 'notFollowing' | 'other' {
	const code = errorCode(err);
	if (code === 'RATE_LIMIT_EXCEEDED') return 'limited';
	return code === 'NOT_FOLLOWING' ? 'notFollowing' : 'other';
}

/** 回数の上限に当たったときの、次に解除できる時刻。サーバーと端末の時計のずれに備えて、1 分から 1 時間までに収める */
export function limitedUntil(err: unknown, now: number): number {
	const info = typeof err === 'object' && err != null && 'info' in err ? err.info : null;
	const reset = typeof info === 'object' && info != null && 'resetMs' in info && typeof info.resetMs === 'number' ? info.resetMs : Infinity;
	return now + Math.min(Math.max(reset - now, MINUTE), MINUTE * 60);
}

export function minutesUntil(time: number, now: number): number {
	return Math.max(1, Math.ceil((time - now) / MINUTE));
}
