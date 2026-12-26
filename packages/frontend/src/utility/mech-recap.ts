/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 年末のふりかえり（/mech-recap。Mech-Misskey で追加。2026.12.0-mech.7）の集計。
// 画面には触れない関数だけを置く。ノートの一覧は呼び出し側が渡す関数で取る。
// 公開範囲がパブリックとホームのノートだけを数える。フォロワーと指名のノートは入口で落とし、数にも順位にも出さない

import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';

/** 1 回に取る件数（users/notes の上限） */
export const RECAP_PAGE_SIZE = 100;
/** 読み込むノートの上限。users/notes には回数の制限が無いので、画面の側で止める */
export const RECAP_MAX_NOTES = 5000;
/** 画面に出す MFM とノートの数 */
export const RECAP_TOP_MFM = 5;
export const RECAP_TOP_NOTES = 3;
/** 投稿の文に入れる MFM の数 */
export const RECAP_SHARE_MFM = 3;

const FIRST_YEAR = 2014;
const MECH_MFM_NAMES: ReadonlySet<string> = new Set(MFM_CATALOG.map(e => e.name));

/** ふりかえる年。1 月は前の年、ほかの月は今年。?year= がおかしな値や未来の年なら使わない */
export function recapYear(raw: string | undefined, now: Date): number {
	const current = now.getFullYear();
	if (raw != null && /^\d{4}$/.test(raw)) {
		const y = Number(raw);
		if (y >= FIRST_YEAR && y <= current) return y;
	}
	return now.getMonth() === 0 ? current - 1 : current;
}

/** 入口のカードを出す時期（12 月と 1 月） */
export function isRecapSeason(now: Date): boolean {
	return now.getMonth() === 11 || now.getMonth() === 0;
}

/** その年の始まりと、次の年の始まり（端末の時刻の帯で） */
export function recapRange(year: number): { since: number; until: number } {
	return { since: new Date(year, 0, 1).getTime(), until: new Date(year + 1, 0, 1).getTime() };
}

/** 本文と CW で使っている独自の MFM の名前。1 つのノートで何度使っても 1 回。コードの中は数えない */
export function mechMfmNames(note: Pick<Misskey.entities.Note, 'text' | 'cw'>): Set<string> {
	const names = new Set<string>();
	for (const source of [note.text, note.cw]) {
		if (source == null || !source.includes('$[')) continue;
		mfm.inspect(mfm.parse(source), node => {
			if (node.type === 'fn' && MECH_MFM_NAMES.has(node.props.name)) names.add(node.props.name);
		});
	}
	return names;
}

/**
 * 「過去のノートを非公開にする」設定の対象か。自分のノートは隠されずに返ってくるので、ここで見分ける。
 * 正の数はその時刻（秒）まで、0 以下は投稿からの経過（秒）。サーバーの should-hide-note-by-time.ts と同じ決まり
 */
export function isHiddenByTime(hiddenBefore: number | null | undefined, createdAt: number, now: number): boolean {
	if (hiddenBefore == null) return false;
	return hiddenBefore <= 0
		? (now - createdAt) / 1000 >= Math.abs(hiddenBefore)
		: createdAt / 1000 <= hiddenBefore;
}

/** 投稿の文にリンクを入れてよい公開範囲か。日時で隠す設定は、投稿の文を作るときに pickLink で見る */
export function isLinkable(note: Misskey.entities.Note): boolean {
	if (note.visibility !== 'public' || note.localOnly) return false;
	return note.channelId == null || note.channel?.isSensitive === false;
}

type Ranked = Pick<Misskey.entities.Note, 'id' | 'reactionCount' | 'renoteCount'>;

/** 反応の多い順。同じならリノートの多いほう、それも同じなら新しいほう */
function byReactions(a: Ranked, b: Ranked): number {
	return b.reactionCount - a.reactionCount
		|| b.renoteCount - a.renoteCount
		|| (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/** リンクの候補。公開範囲の設定はあとから変わるので、1 つに決めずに残しておく */
export type RecapLink = Ranked & { createdAt: number };

/** 投稿の文でリンクするノート。過去のノートを隠す設定は、呼んだときの値で見る */
export function pickLink(links: readonly RecapLink[], settings: {
	makeNotesHiddenBefore?: number | null;
	makeNotesFollowersOnlyBefore?: number | null;
}, now: number): RecapLink | null {
	return links
		.filter(l => !isHiddenByTime(settings.makeNotesHiddenBefore, l.createdAt, now) && !isHiddenByTime(settings.makeNotesFollowersOnlyBefore, l.createdAt, now))
		.sort(byReactions)
		.at(0) ?? null;
}

/** capped は上限で止めて、丸ごと読めた月だけを数えたとき。tooMany は丸ごと読めた月が無いとき */
export type RecapStatus = 'done' | 'capped' | 'tooMany' | 'aborted';

export type RecapPageParams = {
	limit: number;
	sinceDate: number;
	untilDate?: number;
	untilId?: string;
};

export type RecapResult = {
	/** パブリックとホームのノートの数 */
	count: number;
	/** 多い順の MFM */
	mfm: { name: string; count: number }[];
	topNotes: Misskey.entities.Note[];
	links: RecapLink[];
	/** 上限で止めたとき、数えた月の始まり。1 年分を読めたときは null */
	since: number | null;
};

/** その日時が入る月の始まり（端末の時刻の帯で） */
function monthStart(time: number): number {
	const d = new Date(time);
	return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

function nextMonth(start: number): number {
	const d = new Date(start);
	return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
}

/** 数えるノートの集計 */
class Tally {
	public count = 0;
	public mfm = new Map<string, number>();
	public topNotes: Misskey.entities.Note[] = [];
	public links: RecapLink[] = [];

	public add(note: Misskey.entities.Note): void {
		this.count++;
		for (const name of mechMfmNames(note)) this.addMfm(name, 1);
		if (note.reactionCount === 0) return;
		this.addTop([note]);
		if (isLinkable(note)) this.links.push({ id: note.id, reactionCount: note.reactionCount, renoteCount: note.renoteCount, createdAt: Date.parse(note.createdAt) });
	}

	public merge(other: Tally): void {
		this.count += other.count;
		for (const [name, n] of other.mfm) this.addMfm(name, n);
		this.addTop(other.topNotes);
		this.links = this.links.concat(other.links);
	}

	private addMfm(name: string, n: number): void {
		this.mfm.set(name, (this.mfm.get(name) ?? 0) + n);
	}

	private addTop(notes: Misskey.entities.Note[]): void {
		this.topNotes = [...this.topNotes, ...notes].sort(byReactions).slice(0, RECAP_TOP_NOTES);
	}
}

/**
 * 1 年分の集計。途中で止まっても、run をもう一度呼べば続きから読む。
 * 数は月ごとにまとめ、読み終えた月だけを結果に足す。上限の件数と投稿数の差から、数えないノートの件数が分からないようにするため
 */
export class RecapCollector {
	/** 読み込んだ件数。数えないノートも含むので、画面には出さない */
	public loaded = 0;
	/** いま読んでいる月の始まり */
	public month: number | null = null;
	/** 読み終えた月の合計と、いま読んでいる月の分 */
	private total = new Tally();
	private pending = new Tally();
	private hasFullMonth = false;
	private since: number | null = null;
	private untilId: string | null = null;
	private readonly range: { since: number; until: number };

	constructor(year: number, private readonly max = RECAP_MAX_NOTES) {
		this.range = recapRange(year);
	}

	private add(note: Misskey.entities.Note): void {
		const createdAt = Date.parse(note.createdAt);
		// id で切った範囲は端の 1 ミリ秒があいまいなので、日時で見直す
		if (!(createdAt >= this.range.since && createdAt < this.range.until)) return;
		const month = monthStart(createdAt);
		if (this.month != null && month < this.month) this.closeMonth();
		this.month = month;
		if (note.visibility !== 'public' && note.visibility !== 'home') return;
		if (Misskey.note.isPureRenote(note)) return;
		this.pending.add(note);
	}

	/** いまの月を読み終えたので、結果に足す */
	private closeMonth(): void {
		this.hasFullMonth = true;
		this.total.merge(this.pending);
		this.pending = new Tally();
	}

	/** 上限で止める。next は、まだ読んでいないいちばん新しいノート */
	private cap(next: Misskey.entities.Note): RecapStatus {
		if (this.month == null) return 'tooMany';
		if (Date.parse(next.createdAt) < this.month) {
			this.closeMonth();
			this.since = this.month;
		} else {
			this.pending = new Tally();
			this.since = nextMonth(this.month);
		}
		return this.hasFullMonth ? 'capped' : 'tooMany';
	}

	/** 新しいほうから 1 ページずつ、1 つ終わってから次を読む。失敗したら例外のまま返す（読めた分は残る） */
	public async run(opts: {
		fetchPage: (params: RecapPageParams) => Promise<Misskey.entities.Note[]>;
		signal: AbortSignal;
		onProgress?: () => void;
		/** 1 ページごとに画面へ処理を返す */
		pause?: () => Promise<void>;
	}): Promise<RecapStatus> {
		while (!opts.signal.aborted) {
			const rest = this.max - this.loaded;
			const page = await opts.fetchPage({
				// 上限まで読んだあとは、まだ残りがあるかだけを見る
				limit: rest > 0 ? Math.min(RECAP_PAGE_SIZE, rest) : 1,
				sinceDate: this.range.since - 1,
				...(this.untilId == null ? { untilDate: this.range.until } : { untilId: this.untilId }),
			});
			if (opts.signal.aborted) break;
			if (page.length === 0) {
				this.closeMonth();
				return 'done';
			}
			if (rest <= 0) return this.cap(page[0]);

			const last = page[page.length - 1].id;
			if (last === this.untilId) throw new Error('users/notes returned the same page');
			for (const note of page) this.add(note);
			this.loaded += page.length;
			this.untilId = last;
			opts.onProgress?.();
			await opts.pause?.();
		}
		return 'aborted';
	}

	public result(): RecapResult {
		const order = new Map(MFM_CATALOG.map((e, i) => [e.name, i]));
		return {
			count: this.total.count,
			mfm: [...this.total.mfm].map(([name, count]) => ({ name, count }))
				.sort((a, b) => b.count - a.count || (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0)),
			topNotes: this.total.topNotes,
			links: this.total.links,
			since: this.since,
		};
	}
}
