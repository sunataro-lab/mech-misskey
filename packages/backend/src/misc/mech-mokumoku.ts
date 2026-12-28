/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で追加: もくもく部屋のカテゴリとタイマー

export const mokumokuTags = ['paper', 'design', 'analysis', 'experiment', 'programming', 'drafting', 'study', 'other'] as const;
export const mokumokuTimers = ['25-5', '50-10', 'none'] as const;
export const mokumokuPhases = ['work', 'break'] as const;

export type MokumokuTag = typeof mokumokuTags[number];
export type MokumokuTimer = typeof mokumokuTimers[number];
export type MokumokuPhase = typeof mokumokuPhases[number];

/** 段の長さ (ミリ秒) */
const PHASE_LENGTH: Record<Exclude<MokumokuTimer, 'none'>, Record<MokumokuPhase, number>> = {
	'25-5': { work: 1000 * 60 * 25, break: 1000 * 60 * 5 },
	'50-10': { work: 1000 * 60 * 50, break: 1000 * 60 * 10 },
};

export type MokumokuTimerState = {
	timer: MokumokuTimer;
	phase: MokumokuPhase | null;
	phaseEndsAt: number | null;
};

/**
 * クライアントの言う段と残りの秒から、段の終わりを決める
 * 残りは、その段の長さを超えない
 */
export function startMokumokuTimer(timer: MokumokuTimer, phase: MokumokuPhase, remainingSec: number | null, now: number): MokumokuTimerState {
	if (timer === 'none') return { timer, phase: null, phaseEndsAt: null };
	const length = PHASE_LENGTH[timer][phase];
	const remaining = remainingSec == null ? length : Math.min(length, Math.max(0, remainingSec * 1000));
	return { timer, phase, phaseEndsAt: now + remaining };
}

/**
 * 終わりの時刻を過ぎた段を、いまの段まで進める
 */
export function advanceMokumokuTimer(state: MokumokuTimerState, now: number): MokumokuTimerState {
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
