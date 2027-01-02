/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 期限つきワードミュート（Mech-Misskey で追加）の、ノートを出すときの判定に要る部分。
// 起動のときに読み込まれるので小さく保つ。サーバーとの読み書きは mech-timed-mute-store.ts に置き、あとから読み込む。
// アカウントを切り替えると画面を読み込み直すので、ここの中身はいつも 1 つのアカウントの分になる

import { shallowRef } from 'vue';
import { $i } from '@/i.js';
import { miLocalStorage } from '@/local-storage.js';

export type MutedWords = Array<string | string[]>;

export type TimedMute = {
	id: string;
	/** 設定に打つ 1 行のまま。空白で AND、スラッシュで囲むと正規表現 */
	words: string;
	/** 完全に隠すか */
	hard: boolean;
	/** 期限（ミリ秒） */
	until: number;
};

/** 保存する形の版。形を変えたら増やす */
export const FORMAT_VERSION = 1;
/** 期限が残っているものの上限 */
export const MAX_ACTIVE = 50;
/** 期限が過ぎたものを残す数の上限 */
export const MAX_EXPIRED = 50;
/** 1 件の字数の上限 */
export const MAX_WORDS_LENGTH = 200;
/** 日時として扱える最大の値 */
export const MAX_TIME = 8.64e15;
/** 起動の邪魔をしないように待つ時間 */
export const START_DELAY = 2000;
/** 画面に戻ったときに読み直す間隔 */
export const REFRESH_INTERVAL = 1000 * 60 * 10;

/** ワードミュートの設定と同じ、正規表現の見分け方 */
export const REGEXP_LINE = /^\/(.+)\/(.*)$/;

function isTimedMute(x: unknown): x is TimedMute {
	if (typeof x !== 'object' || x == null) return false;
	const { id, words, hard, until } = x as Record<string, unknown>;
	return typeof id === 'string' && id !== ''
		&& typeof words === 'string' && words.trim() !== '' && words.length <= MAX_WORDS_LENGTH
		&& typeof hard === 'boolean'
		&& typeof until === 'number' && Math.abs(until) <= MAX_TIME;
}

/** 保存された値を読む。1 か所でもおかしければ、全体を読めないものとして扱う */
export function parseTimedMutes(value: unknown): TimedMute[] | 'newer' | 'broken' {
	if (typeof value !== 'object' || value == null) return 'broken';
	const { v, items } = value as Record<string, unknown>;
	if (typeof v === 'number' && v > FORMAT_VERSION) return 'newer';
	if (v !== FORMAT_VERSION || !Array.isArray(items) || items.length > MAX_ACTIVE + MAX_EXPIRED) return 'broken';
	return items.every(isTimedMute) ? items : 'broken';
}

//#region 端末の写し

function copyKey(userId: string): `miux:${string}` {
	return `miux:mechTimedMute:${userId}`;
}

function readCopy(): TimedMute[] {
	if ($i == null) return [];
	try {
		const parsed = parseTimedMutes(miLocalStorage.getItemAsJson(copyKey($i.id)));
		return typeof parsed === 'string' ? [] : parsed;
	} catch {
		return [];
	}
}

/** いまの一覧。期限が過ぎたものも入っている */
export const timedMutes = shallowRef<readonly TimedMute[]>(readCopy());

/** サーバーの値に合わせ、端末の写しも替える */
export function setTimedMutes(items: readonly TimedMute[]): void {
	if (JSON.stringify(items) !== JSON.stringify(timedMutes.value)) timedMutes.value = items;
	if ($i == null) return;
	try {
		if (items.length === 0) miLocalStorage.removeItem(copyKey($i.id));
		else miLocalStorage.setItemAsJson(copyKey($i.id), { v: FORMAT_VERSION, items });
	} catch { /* 書けない端末では、次に開いたときにサーバーから読むまで効かない */ }
}

//#endregion

//#region 判定に渡す一覧

const KINDS = ['soft', 'hard', 'both'] as const;
type Kind = typeof KINDS[number];

type Prepared = {
	source: readonly TimedMute[];
	/** 期限が残っている集合が変わらない時刻の範囲 */
	from: number;
	to: number;
	lists: Record<Kind, {
		lines: string;
		words: MutedWords;
		byBase: WeakMap<MutedWords, MutedWords>;
	}>;
};

let prepared: Prepared | null = null;

function prepare(source: readonly TimedMute[], now: number): Prepared {
	const active = source.filter(x => now < x.until);
	const list = (kind: Kind) => {
		const lines = active.filter(x => kind === 'both' || x.hard === (kind === 'hard')).map(x => x.words);
		const key = JSON.stringify(lines);
		const previous = prepared?.lists[kind];
		// 中身が同じなら、作ってある一覧をそのまま使う
		return previous?.lines === key ? previous : {
			lines: key,
			words: lines.map(line => REGEXP_LINE.test(line) ? line : line.split(' ')),
			byBase: new WeakMap<MutedWords, MutedWords>(),
		};
	};
	return {
		source,
		from: Math.max(...source.filter(x => now >= x.until).map(x => x.until), -Infinity),
		to: Math.min(...active.map(x => x.until), Infinity),
		lists: { soft: list('soft'), hard: list('hard'), both: list('both') },
	};
}

/**
 * ミュートする言葉の一覧に、期限が残っている分を足す。足すものが無ければ base をそのまま返す。
 * ノートごとに呼ばれるので、期限が残っている集合が変わるまで同じ配列を返す
 */
export function mutedWordsWithTimed(base: MutedWords, kind: Kind): MutedWords {
	if ($i == null) return base;
	start();
	const source = timedMutes.value;
	if (source.length === 0) return base;
	try {
		const now = Date.now();
		// 端末の時計が戻ったときも作り直す
		if (prepared == null || prepared.source !== source || now < prepared.from || now >= prepared.to) prepared = prepare(source, now);
		const { words, byBase } = prepared.lists[kind];
		if (words.length === 0) return base;
		let merged = byBase.get(base);
		if (merged == null) {
			merged = [...base, ...words];
			byBase.set(base, merged);
		}
		return merged;
	} catch (err) {
		// ここで止まるとノートが出なくなる
		console.error(err);
		return base;
	}
}

//#endregion

//#region 裏での読み直し

let started = false;
let refreshedAt = 0;

function refresh(): void {
	refreshedAt = Date.now();
	import('@/utility/mech-timed-mute-store.js').then(x => x.loadTimedMutes()).catch(() => {});
}

/** はじめに使われたときに 1 回だけ、サーバーの値を読む用意をする */
function start(): void {
	if (started) return;
	started = true;
	refreshedAt = Date.now();
	window.setTimeout(refresh, START_DELAY);
	window.document.addEventListener('visibilitychange', () => {
		if (window.document.visibilityState !== 'visible') return;
		// 端末の時計が戻ったときに、ずっと読まなくなるのを防ぐ
		if (Math.abs(Date.now() - refreshedAt) >= REFRESH_INTERVAL) refresh();
	});
}

//#endregion
