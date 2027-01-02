/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 期限つきワードミュート（Mech-Misskey で追加）の、サーバーとの読み書き。
// サーバーへの保存は丸ごとの置き換えなので、書く前に必ず読み、読んだ値に 1 つの操作だけを当てて書く。
// 端末の写しは合わせるのに使わない

import { FORMAT_VERSION, MAX_ACTIVE, MAX_EXPIRED, MAX_TIME, MAX_WORDS_LENGTH, REGEXP_LINE, parseTimedMutes, setTimedMutes } from '@/utility/mech-timed-mute.js';
import type { TimedMute } from '@/utility/mech-timed-mute.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const HOUR = 1000 * 60 * 60;
const DAY = HOUR * 24;

/** 期限が過ぎたものを、もう一度使えるように残す時間 */
export const KEEP_EXPIRED = 7 * DAY;

export const PERIODS = { oneHour: HOUR, oneDay: DAY, threeDays: 3 * DAY, oneWeek: 7 * DAY, oneMonth: 30 * DAY } as const;

export type TimedMuteOp =
	| { type: 'add'; item: TimedMute }
	/** いまの期限から延ばす。過ぎていれば、いまから数える */
	| { type: 'extend'; id: string; by: number }
	| { type: 'setUntil'; id: string; until: number; atLeast?: boolean }
	| { type: 'remove'; id: string };

export type OpError = 'tooMany' | 'exists' | 'gone';
type ReadError = 'failed' | 'broken' | 'newer';
/** unverified: 保存したあとの確かめだけができなかった。lost: やり直しても、ほかの端末の変更に消された */
export type SaveResult = 'ok' | 'unverified' | 'lost' | OpError | ReadError;

/** 打った 1 行を、保存する形にそろえる */
export function normalizeWords(line: string): { words: string } | { error: 'empty' | 'tooLong' } | { error: 'regexp'; message: string } {
	let words = line.replace(/\s*[\r\n]+\s*/g, ' ').trim();
	const regexp = words.match(REGEXP_LINE);
	if (regexp != null) {
		try {
			new RegExp(regexp[1], regexp[2]);
		} catch (err) {
			return { error: 'regexp', message: String(err) };
		}
	} else {
		words = words.split(' ').filter(x => x !== '').join(' ');
	}
	if (words === '') return { error: 'empty' };
	return words.length > MAX_WORDS_LENGTH ? { error: 'tooLong' } : { words };
}

/** 期限が過ぎたもののうち、まだ出すもの。過ぎたのが新しい順 */
export function recentlyExpired(items: readonly TimedMute[], now: number): TimedMute[] {
	return items.filter(x => x.until <= now && now - x.until < KEEP_EXPIRED).sort((a, b) => b.until - a.until);
}

/** 期限が過ぎて、もう出さないものを外す */
function tidy(items: TimedMute[], now: number): TimedMute[] {
	const kept = new Set(recentlyExpired(items, now).slice(0, MAX_EXPIRED));
	return items.filter(x => now < x.until || kept.has(x));
}

/** 読んだ一覧に、操作を 1 つだけ当てる */
export function applyOp(items: readonly TimedMute[], op: TimedMuteOp, now: number): TimedMute[] | OpError {
	let next: TimedMute[];
	switch (op.type) {
		case 'add': {
			const same = (x: TimedMute) => x.words === op.item.words && x.hard === op.item.hard;
			if (items.some(x => same(x) && now < x.until)) return 'exists';
			// 期限が過ぎた同じ言葉は、新しいものに置き換わる
			next = [...items.filter(x => !same(x)), op.item];
			break;
		}
		case 'extend':
		case 'setUntil': {
			const item = items.find(x => x.id === op.id);
			if (item == null) return 'gone';
			const until = Math.min(MAX_TIME, op.type === 'extend' ? Math.max(item.until, now) + op.by : op.atLeast ? Math.max(item.until, op.until) : op.until);
			next = items.map(x => x.id === op.id ? { ...x, until } : x);
			break;
		}
		case 'remove':
			next = items.filter(x => x.id !== op.id);
			break;
	}
	const active = (list: readonly TimedMute[]) => list.filter(x => now < x.until).length;
	if (active(next) > MAX_ACTIVE && active(next) > active(items)) return 'tooMany';
	return tidy(next, now);
}

/** 書いたあとに読み直した一覧に、操作が残っているか */
function isApplied(items: readonly TimedMute[], op: Exclude<TimedMuteOp, { type: 'extend' }>): boolean {
	const item = items.find(x => x.id === (op.type === 'add' ? op.item.id : op.id));
	switch (op.type) {
		case 'add': return item != null;
		case 'setUntil': return item != null && (op.atLeast ? item.until >= op.until : item.until === op.until);
		case 'remove': return item == null;
	}
}

const REGISTRY = { scope: ['client', 'mech'], key: 'timedMute' };

/** 空とみなすのは、まだ項目が無いとサーバーが答えたときだけ */
async function readRemote(): Promise<TimedMute[] | ReadError> {
	try {
		return parseTimedMutes(await misskeyApi('i/registry/get', REGISTRY));
	} catch (err) {
		return typeof err === 'object' && err != null && 'code' in err && err.code === 'NO_SUCH_KEY' ? [] : 'failed';
	}
}

/** サーバーの値を読み、判定に使う一覧に映す。読み取れない値は無いものとして扱い、通信の失敗では今の一覧を残す */
async function load(): Promise<TimedMute[] | ReadError> {
	const items = await readRemote();
	if (items !== 'failed') setTimedMutes(typeof items === 'string' ? [] : items);
	return items;
}

async function save(op: TimedMuteOp): Promise<SaveResult> {
	let current = op;
	for (let i = 0; i < 2; i++) {
		const items = await load();
		if (typeof items === 'string') return items;
		const now = Date.now();
		const next = applyOp(items, current, now);
		if (typeof next === 'string') return next;
		if (current.type === 'remove' && isApplied(items, current)) return 'ok';
		// やり直したときに二重に延ばさないよう、延ばす先の期限を決めておく
		if (current.type === 'extend') {
			const { id } = current;
			current = { type: 'setUntil', id, until: next.find(x => x.id === id)!.until, atLeast: true };
		}
		try {
			await misskeyApi('i/registry/set', { ...REGISTRY, value: { v: FORMAT_VERSION, items: next } });
		} catch {
			return 'failed';
		}
		const saved = await load();
		if (saved === 'failed') {
			setTimedMutes(next);
			return 'unverified';
		}
		if (typeof saved === 'string') return saved;
		if (isApplied(saved, current)) return 'ok';
	}
	return 'lost';
}

// 読み書きは 1 つずつ。書く前に読み始めたものが、書いたあとの一覧を古いほうに戻さないように
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(run: () => Promise<T>): Promise<T> {
	const result = queue.then(run);
	queue = result.catch(() => {});
	return result;
}

export function loadTimedMutes(): Promise<'ok' | ReadError> {
	return enqueue(load).then(x => typeof x === 'string' ? x : 'ok');
}

export function saveTimedMute(op: TimedMuteOp): Promise<SaveResult> {
	return enqueue(() => save(op));
}
