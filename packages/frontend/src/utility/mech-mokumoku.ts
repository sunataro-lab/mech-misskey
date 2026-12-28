/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// もくもく部屋（/mech-mokumoku。Mech-Misskey で追加）の状態。
// ほかのページを見ている間も続くように、呼び出しとタイマーは画面から切り離してここに 1 つだけ置く。
// 「出る」を押すか、タブを閉じるか、読み込み直す（ログアウトとアカウントの切り替えを含む）まで続く

import { computed, ref, shallowRef } from 'vue';
import type * as Misskey from 'misskey-js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { playMisskeySfxFile } from '@/utility/sound.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

export const MOKUMOKU_TAGS = ['paper', 'design', 'analysis', 'experiment', 'programming', 'drafting', 'study', 'other'] as const;
export const MOKUMOKU_TIMERS = ['25-5', '50-10', 'none'] as const;

export type MokumokuTag = typeof MOKUMOKU_TAGS[number];
export type MokumokuTimer = typeof MOKUMOKU_TIMERS[number];
export type MokumokuPhase = 'work' | 'break';

const SEC = 1000;
const MIN = 60 * SEC;

/** 部屋にい続けるために呼ぶ間隔 */
export const PING_INTERVAL = 1 * MIN;
/** 失敗したときに呼び直すまでの時間 */
const RETRY_INTERVAL = 15 * SEC;
/** 続けて呼ぶときに空ける時間（サーバーの回数の制限は 1 分に 10 回） */
const MIN_INTERVAL = 8 * SEC;
/** 返事を待つ時間 */
const CALL_TIMEOUT = 20 * SEC;
/** サーバーは 3 分で部屋から外す。行き違いを避けるため、少し早めに外れたとみなす */
const EXPIRED_AFTER = 170 * SEC;
/** 段が変わってからこの時間を過ぎていたら、音と通知を出さない（しばらく隠れていたタブに戻ったとき） */
const ANNOUNCE_WITHIN = 2 * MIN;
/** 呼び出しがこれより長く途切れていたら、端末が眠っていたとみなし、その間を作業の時間に入れない。短いときは、伏せて作業していたとみなす */
export const AWAY_AFTER = 60 * MIN;
/** サーバーのタイマーとの差がこれより小さければ、同じタイマーとみなす */
const SAME_TIMER = 5 * SEC;

//#region タイマーの計算

/** 段の長さ（ミリ秒） */
export const PHASE_LENGTH: Record<Exclude<MokumokuTimer, 'none'>, Record<MokumokuPhase, number>> = {
	'25-5': { work: 25 * MIN, break: 5 * MIN },
	'50-10': { work: 50 * MIN, break: 10 * MIN },
};

/** タイマーの形と、いまの段・その終わりの時刻。測るだけのときは null */
export type TimerState = {
	timer: MokumokuTimer;
	phase: MokumokuPhase | null;
	phaseEndsAt: number | null;
};

export function startTimer(timer: MokumokuTimer, now: number): TimerState {
	return timer === 'none'
		? { timer, phase: null, phaseEndsAt: null }
		: { timer, phase: 'work', phaseEndsAt: now + PHASE_LENGTH[timer].work };
}

/** いまの段まで進める。何段過ぎていてもよい */
export function advanceTimer(state: TimerState, now: number): TimerState {
	if (state.timer === 'none' || state.phase == null || state.phaseEndsAt == null || now < state.phaseEndsAt) return state;
	const length = PHASE_LENGTH[state.timer];
	const cycle = length.work + length.break;
	let { phase, phaseEndsAt } = state;
	phaseEndsAt += Math.floor((now - phaseEndsAt) / cycle) * cycle;
	while (phaseEndsAt <= now) {
		phase = phase === 'work' ? 'break' : 'work';
		phaseEndsAt += length[phase];
	}
	return { timer: state.timer, phase, phaseEndsAt };
}

/** いまの段の残り（ミリ秒） */
export function remainingOf(state: TimerState, now: number): number {
	const { phaseEndsAt } = advanceTimer(state, now);
	return phaseEndsAt == null ? 0 : phaseEndsAt - now;
}

/** 1 周（作業と休憩）の始まり */
function cycleStart(state: TimerState): number | null {
	if (state.timer === 'none' || state.phase == null || state.phaseEndsAt == null) return null;
	const length = PHASE_LENGTH[state.timer];
	return state.phaseEndsAt - length.work - (state.phase === 'break' ? length.break : 0);
}

/** 同じ形で、周の始まりがほぼ同じか */
export function isSameTimer(a: TimerState, b: TimerState): boolean {
	if (a.timer !== b.timer) return false;
	const startA = cycleStart(a);
	const startB = cycleStart(b);
	if (a.timer === 'none' || startA == null || startB == null) return startA === startB;
	const cycle = PHASE_LENGTH[a.timer].work + PHASE_LENGTH[a.timer].break;
	const diff = Math.abs(startA - startB) % cycle;
	return Math.min(diff, cycle - diff) <= SAME_TIMER;
}

/** from から to までの、休憩を除いた時間（ミリ秒）。state は from のときのもの */
export function workedTime(state: TimerState, from: number, to: number): number {
	if (to <= from) return 0;
	if (state.timer === 'none' || state.phase == null || state.phaseEndsAt == null) return to - from;
	let current = advanceTimer(state, from);
	let time = from;
	let worked = 0;
	while (time < to) {
		const end = Math.min(current.phaseEndsAt!, to);
		if (current.phase === 'work') worked += end - time;
		time = end;
		current = advanceTimer(current, time);
	}
	return worked;
}

/** カテゴリとタイマーを変えるまでを 1 つにした記録。この画面の中にだけ置く */
export type WorkSegment = {
	tag: MokumokuTag;
	timer: TimerState;
	from: number;
	/** 続いている間は null */
	to: number | null;
};

/** from から to までを、記録から除く。続いている記録は、続いたまま残す */
export function withoutSpan(log: readonly WorkSegment[], from: number, to: number): WorkSegment[] {
	return log.flatMap(s => {
		if (s.from >= to || (s.to != null && s.to <= from)) return [s];
		return [
			...(s.from < from ? [{ ...s, to: from }] : []),
			...(s.to == null || s.to > to ? [{ ...s, from: to }] : []),
		];
	});
}

/** 記録の長さ（ミリ秒）。休憩も入れる */
export function loggedTime(log: readonly WorkSegment[], now: number): number {
	return log.reduce((sum, s) => sum + Math.max(0, (s.to ?? now) - s.from), 0);
}

/** カテゴリごとの作業の時間（分）。はじめに使った順で、1 分に満たないものは出さない */
export function workedMinutes(log: readonly WorkSegment[], now: number): { tag: MokumokuTag; minutes: number }[] {
	const total = new Map<MokumokuTag, number>();
	for (const s of log) {
		total.set(s.tag, (total.get(s.tag) ?? 0) + workedTime(s.timer, s.from, s.to ?? now));
	}
	return [...total]
		.map(([tag, ms]) => ({ tag, minutes: Math.floor(ms / MIN) }))
		.filter(x => x.minutes > 0);
}

//#endregion

export type MokumokuMember = {
	user: Misskey.entities.UserLite;
	tag: MokumokuTag;
	/** 時刻は、この端末の時計に直したもの */
	startedAt: number;
	timer: TimerState;
};

/** 自分で押さずに部屋から出たわけ */
export type EndReason = 'left' | 'full' | 'refused';

type Session = {
	tag: MokumokuTag;
	timer: TimerState;
};

const session = shallowRef<Session | null>(null);
/** 入るボタンを押して、サーバーの返事を待っている */
export const entering = ref(false);
export const members = shallowRef<MokumokuMember[]>([]);
/** 2 回続けて呼べなかった */
export const disconnected = ref(false);
export const endReason = ref<EndReason | null>(null);
/** 段が変わったときだけ替える、読み上げ用の文 */
export const announcement = ref('');
/** 作業の記録。出たあとも、次に入るまで残す */
export const workLog = shallowRef<WorkSegment[]>([]);

export const joined = computed(() => session.value != null);
export const myTag = computed(() => session.value?.tag ?? null);
export const myTimer = computed(() => session.value?.timer ?? null);

let pingTimer: number | null = null;
let phaseTimer: number | null = null;
/** 出たり入り直したりしたあとに届いた返事を捨てるための番号 */
let generation = 0;
let inflight: Promise<void> | null = null;
let leaving: Promise<unknown> | null = null;
/** カテゴリかタイマーを変えたが、まだ伝えていない */
let dirty = false;
let failures = 0;
let lastSentAt = -Infinity;
let lastSucceededAt = -Infinity;

/** 返事が来ないまま止まると、次を呼べない */
function timeoutSignal(): AbortSignal {
	const controller = new AbortController();
	window.setTimeout(() => controller.abort(), CALL_TIMEOUT);
	return controller.signal;
}

type PingResponse = Misskey.entities.MechMokumokuPingResponse;

async function call(s: Session, keep: boolean): Promise<{ res: PingResponse; offset: number }> {
	const sentAt = Date.now();
	lastSentAt = sentAt;
	const timer = advanceTimer(s.timer, sentAt);
	const res = await misskeyApi('mech/mokumoku/ping', {
		tag: s.tag,
		timer: s.timer.timer,
		...(timer.phase == null ? {} : { phase: timer.phase, remaining: Math.round(remainingOf(timer, sentAt) / SEC) }),
		keep,
	}, undefined, timeoutSignal());
	// サーバーの時計との差。返事までの時間の半分をずれとみなす
	return { res, offset: Date.parse(res.serverTime) - (sentAt + Date.now()) / 2 };
}

function toMembers(res: PingResponse, offset: number): MokumokuMember[] {
	return res.members.map(m => ({
		user: m.user,
		tag: m.tag,
		startedAt: Date.parse(m.startedAt) - offset,
		timer: { timer: m.timer, phase: m.phase, phaseEndsAt: m.phaseEndsAt == null ? null : Date.parse(m.phaseEndsAt) - offset },
	}));
}

/** 長く途切れていたら、その間を作業の記録から除く。タイマーが動き出すより先に押せるので、記録を使う前に呼ぶ */
export function dropAwayTime(): void {
	const now = Date.now();
	if (session.value != null && now - lastSentAt > AWAY_AFTER) workLog.value = withoutSpan(workLog.value, lastSentAt, now);
}

/** カテゴリとタイマーを替えて、作業の記録を区切る */
function setSession(next: Session, now: number): void {
	const closed = workLog.value.map(s => s.to == null ? { ...s, to: now } : s);
	workLog.value = [...closed, { tag: next.tag, timer: next.timer, from: now, to: null }];
	session.value = next;
	schedulePhase();
}

function accept(res: PingResponse, offset: number): void {
	lastSucceededAt = Date.now();
	failures = 0;
	disconnected.value = false;
	members.value = toMembers(res, offset);
	// ほかの端末でカテゴリやタイマーを変えていたら、それに合わせる
	const me = members.value.at(0);
	const s = session.value;
	if (me == null || s == null || dirty) return;
	if (me.tag !== s.tag || !isSameTimer(me.timer, advanceTimer(s.timer, lastSucceededAt))) {
		setSession({ tag: me.tag, timer: me.timer }, lastSucceededAt);
	}
}

const END_BY_ERROR: Partial<Record<string, EndReason>> = {
	ROOM_IS_FULL: 'full',
	ACCESS_DENIED: 'refused',
	AUTHENTICATION_FAILED: 'refused',
	CREDENTIAL_REQUIRED: 'refused',
	YOUR_ACCOUNT_SUSPENDED: 'refused',
	YOUR_ACCOUNT_MOVED: 'refused',
};

function errorCode(err: unknown): string {
	return typeof err === 'object' && err != null && 'code' in err && typeof err.code === 'string' ? err.code : '';
}

/** 続けるための呼び出し。長く呼べていなければ、入り直す */
async function ping(): Promise<void> {
	const s = session.value;
	if (s == null) return;
	dropAwayTime();
	const current = generation;
	const expired = Date.now() - lastSucceededAt > EXPIRED_AFTER;
	const keep = !dirty && !expired;
	dirty = false;
	try {
		const { res, offset } = await call(s, keep);
		if (current !== generation) return;
		if (!res.joined) {
			end('left');
			return;
		}
		accept(res, offset);
		if (expired) os.toast(i18n.ts._mech._mokumoku.rejoined);
	} catch (err) {
		if (current !== generation) return;
		if (!keep) dirty = true;
		const reason = END_BY_ERROR[errorCode(err)];
		if (reason != null) {
			end(reason);
			return;
		}
		failures++;
		if (failures === 2) {
			disconnected.value = true;
			os.toast(i18n.ts._mech._mokumoku.disconnected);
		}
	}
}

/** 次に呼ぶ時刻を決める。前の呼び出しが終わってから、間を空けて呼ぶ */
function schedulePing(delay: number): void {
	if (pingTimer != null) window.clearTimeout(pingTimer);
	pingTimer = null;
	if (session.value == null) return;
	const wait = Math.max(delay, lastSentAt + MIN_INTERVAL - Date.now());
	pingTimer = window.setTimeout(() => {
		pingTimer = null;
		if (inflight != null) {
			schedulePing(SEC);
			return;
		}
		const current = generation;
		inflight = ping().finally(() => {
			inflight = null;
			if (current !== generation) return;
			// 待っている間に変えたカテゴリは、すぐ伝える
			schedulePing(failures > 0 ? RETRY_INTERVAL : dirty ? 0 : PING_INTERVAL);
		});
	}, Math.max(0, wait));
}

/** 段の終わりに合わせて、次の段へ進める */
function schedulePhase(): void {
	if (phaseTimer != null) window.clearTimeout(phaseTimer);
	phaseTimer = null;
	const endsAt = session.value?.timer.phaseEndsAt;
	if (endsAt == null) return;
	phaseTimer = window.setTimeout(syncPhase, Math.max(0, endsAt - Date.now()));
}

function syncPhase(): void {
	const s = session.value;
	if (s == null || s.timer.timer === 'none') return;
	const now = Date.now();
	const next = advanceTimer(s.timer, now);
	if (next !== s.timer) {
		session.value = { ...s, timer: next };
		const passed = PHASE_LENGTH[s.timer.timer][next.phase!] - remainingOf(next, now);
		if (passed < ANNOUNCE_WITHIN) announce(next.phase!);
	}
	schedulePhase();
}

function announce(phase: MokumokuPhase): void {
	const text = phase === 'work' ? i18n.ts._mech._mokumoku.workStarts : i18n.ts._mech._mokumoku.breakStarts;
	announcement.value = text;
	os.toast(text);
	// 音を鳴らすかどうかは、サウンドの設定に従う
	playMisskeySfxFile({ type: phase === 'work' ? 'syuilo/up' : 'syuilo/down', volume: 1 });
}

/** 画面に戻った・通信が戻った。止められていたタイマーを追いつかせて、呼び直す */
function resume(): void {
	if (session.value == null || window.document.visibilityState === 'hidden') return;
	syncPhase();
	if (failures > 0 || Date.now() - lastSentAt > PING_INTERVAL / 2) schedulePing(0);
}

function listen(): void {
	window.document.addEventListener('visibilitychange', resume);
	window.addEventListener('online', resume);
}

/** この端末の側だけを止める */
function end(reason: EndReason | null): void {
	dropAwayTime();
	generation++;
	if (pingTimer != null) window.clearTimeout(pingTimer);
	if (phaseTimer != null) window.clearTimeout(phaseTimer);
	pingTimer = null;
	phaseTimer = null;
	window.document.removeEventListener('visibilitychange', resume);
	window.removeEventListener('online', resume);
	const now = Date.now();
	workLog.value = workLog.value.map(s => s.to == null ? { ...s, to: now } : s);
	session.value = null;
	members.value = [];
	dirty = false;
	failures = 0;
	disconnected.value = false;
	announcement.value = '';
	endReason.value = reason;
	if (reason != null) os.toast(endReasonText(reason));
}

export function endReasonText(reason: EndReason): string {
	switch (reason) {
		case 'left': return i18n.ts._mech._mokumoku.endLeft;
		case 'full': return i18n.ts._mech._mokumoku.endFull;
		case 'refused': return i18n.ts._mech._mokumoku.endRefused;
	}
}

/** 部屋に入る。入れなければ、わけを返す */
export async function enterRoom(tag: MokumokuTag, timer: MokumokuTimer): Promise<EndReason | 'failed' | null> {
	if (entering.value || session.value != null) return null;
	entering.value = true;
	endReason.value = null;
	const current = ++generation;
	try {
		// 出る呼び出しに追い越されると、入ってすぐ外れる
		await leaving;
		const next: Session = { tag, timer: startTimer(timer, Date.now()) };
		const { res, offset } = await call(next, false);
		if (current !== generation) return null;
		workLog.value = [];
		listen();
		setSession(next, Date.now());
		accept(res, offset);
		schedulePing(PING_INTERVAL);
		return null;
	} catch (err) {
		return END_BY_ERROR[errorCode(err)] ?? 'failed';
	} finally {
		entering.value = false;
	}
}

/** カテゴリかタイマーを変える。続けて変えたときは、最後の形だけを伝える */
export function changeRoom(change: { tag?: MokumokuTag; timer?: MokumokuTimer }): void {
	const s = session.value;
	if (s == null) return;
	const now = Date.now();
	const tag = change.tag ?? s.tag;
	const timer = change.timer == null || change.timer === s.timer.timer ? advanceTimer(s.timer, now) : startTimer(change.timer, now);
	if (tag === s.tag && timer.timer === s.timer.timer) return;
	dirty = true;
	setSession({ tag, timer }, now);
	if (inflight == null) schedulePing(0);
}

/** 部屋を出る。サーバーに伝わらなくても、この端末では出たことにする（サーバーの側は 3 分で消える） */
export async function leaveRoom(): Promise<boolean> {
	if (session.value == null) return true;
	const pending = inflight;
	end(null);
	// 先に送った呼び出しがあとから届いて、入り直した形にならないように待つ
	await pending;
	// 待つ間に入り直した
	if (joined.value || entering.value) return true;
	const request = misskeyApi('mech/mokumoku/leave', {}).then(() => true, () => false);
	leaving = request;
	const succeeded = await request;
	if (leaving === request) leaving = null;
	return succeeded;
}
