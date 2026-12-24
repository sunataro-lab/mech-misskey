/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ギア比のパズル（/mech-drag?puzzle=…。Mech-Misskey で追加。2026.12.0-mech.8）の課題と判定。
// 変えられる値だけを変えて、条件を満たしながら記録を目標に入れる。変速はいつも自動（決めた回転数）。
// 目安（★）は、0.01 と 10 min⁻¹ の刻みで探した最良の値から決めた（値が 1 つの問題は総当たり、ほかは座標ごとの探索と差分進化の 2 通り）。
// 並びは、目標と ★ に届く設定の割合がだいたい小さくなる順。
// 時間は最良の値の 1.02 倍以上、最高速は 0.98 倍以下で、届く設定の例（example）を試験で確かめる。

import {
	DRAG_CARS, DRAG_DRIVES, dragRunCar, measure, roundSetup, setupProblem, shiftAt,
} from '@/utility/drag-game.js';
import type { DragCarKey, DragConditions, DragCourse, DragOutcome, DragSetup, DragSetupProblem } from '@/utility/drag-game.js';
import type { DriveType, RunCar } from '@/utility/vehicle.js';

/** 遊ぶ人の答え（drive は駆動方式を選ぶ課題だけ） */
export type DragAnswer = DragSetup & { drive?: DriveType };

/** 満たす条件（時間は limit 秒以内、最高速は limit km/h 以上） */
export type DragLimit = { course: DragCourse; limit: number };

export type DragPuzzle = {
	/** 翻訳の _mech._drag._puzzles の題と説明の鍵 */
	key: string;
	car: DragCarKey;
	/** 車から変えた条件（路面の摩擦係数・坂の勾配） */
	cond?: Omit<DragConditions, 'drive'>;
	/** 変えられる値。ig は段ごと */
	edit: { fd?: boolean; ig?: readonly boolean[]; shift?: boolean; drive?: boolean };
	start: DragAnswer;
	/** 競う記録。goal に入れば解けた、par に入れば ★ */
	course: DragCourse;
	goal: number;
	par: number;
	/** ほかに満たす条件 */
	limits: readonly DragLimit[];
	/** ★ に届く設定の例 */
	example: DragAnswer;
};

const all = (n: number): boolean[] => Array.from({ length: n }, () => true);
const only = (n: number, ...gears: number[]): boolean[] => Array.from({ length: n }, (_, k) => gears.includes(k + 1));

export const DRAG_PUZZLES: DragPuzzle[] = [
	// 変速の回転数だけ。出力の山を過ぎてから変速すると、次の段の駆動力と入れ替わる所に近い
	{ key: 'shift', car: 'light', edit: { shift: true },
		start: { fd: 4, ig: [3.4, 2, 1.4, 1, 0.8], shift: 4000 },
		course: 'm400', goal: 19.2, par: 18.7, limits: [],
		example: { fd: 4, ig: [3.4, 2, 1.4, 1, 0.8], shift: 6600 } },
	// いちばん上の段の比だけ。最高速は、出力の山の近くで走行抵抗と釣り合わせる
	{ key: 'top', car: 'light', edit: { ig: only(5, 5) },
		start: { fd: 4.6, ig: [3.4, 2.2, 1.6, 1.25, 0.5], shift: 6500 },
		course: 'top', goal: 160, par: 168, limits: [],
		example: { fd: 4.6, ig: [3.4, 2.2, 1.6, 1.25, 0.8], shift: 6500 } },
	// 最終減速比だけ。大きいほど力は出るが、変速が増える。変速が 1 回増える手前と先に、良い所が 2 つある
	{ key: 'fd', car: 'light', edit: { fd: true },
		start: { fd: 2.6, ig: [3.2, 1.9, 1.3, 1, 0.8], shift: 6500 },
		course: 'kmh100', goal: 12.2, par: 11.95, limits: [],
		example: { fd: 5, ig: [3.2, 1.9, 1.3, 1, 0.8], shift: 6500 } },
	// 濡れた路面。タイヤの限界にある間は、比を大きくしても加速は変わらず、変速が早まる分だけ遅くなる
	{ key: 'wet', car: 'sports', cond: { mu: 0.6 }, edit: { ig: only(6, 1) },
		start: { fd: 4, ig: [3.6, 1.2, 1.05, 0.9, 0.8, 0.7], shift: 7000 },
		course: 'kmh100', goal: 9.2, par: 8.8, limits: [],
		example: { fd: 4, ig: [1.8, 1.2, 1.05, 0.9, 0.8, 0.7], shift: 7000 } },
	// 変速しない電気自動車。発進の力と、回転の上限で決まる最高速の取り合い
	{ key: 'single', car: 'ev', edit: { fd: true },
		start: { fd: 6, ig: [1], shift: 14000 },
		course: 'kmh100', goal: 8, par: 7.25, limits: [{ course: 'top', limit: 180 }],
		example: { fd: 9.6, ig: [1], shift: 14000 } },
	// 雪の坂。駆動方式で、路面に伝えられる力の限界が違う
	{ key: 'drive', car: 'light', cond: { mu: 0.32, grade: 0.15 }, edit: { fd: true, drive: true },
		start: { fd: 2.6, ig: [3.2, 1.9, 1.3, 1, 0.8], shift: 6500, drive: 'fwd' },
		course: 'hill', goal: 20.5, par: 17.9, limits: [],
		example: { fd: 5, ig: [3.2, 1.9, 1.3, 1, 0.8], shift: 6500, drive: 'awd' } },
	// 2 段変速の電気自動車。変速の時間を払っても得になる比と回転数
	{ key: 'two', car: 'ev', edit: { ig: all(2), shift: true },
		start: { fd: 8, ig: [1.1, 1], shift: 6000 },
		course: 'm400', goal: 15.2, par: 14.65, limits: [{ course: 'top', limit: 230 }],
		example: { fd: 8, ig: [2.3, 0.9], shift: 11600 } },
	// 荷を積んだトラックの急な坂。登れる段を続けて使う
	{ key: 'climb', car: 'truck', cond: { grade: 0.2 }, edit: { fd: true, ig: only(6, 1, 2) },
		start: { fd: 3, ig: [5, 3.4, 2.3, 1.5, 1, 0.75], shift: 2200 },
		course: 'hill', goal: 46, par: 40.9, limits: [],
		example: { fd: 4.4, ig: [6.4, 5, 2.3, 1.5, 1, 0.75], shift: 2200 } },
	// トラックの 0–400 m。急な坂で発進できて、最高速も落とさない
	{ key: 'haul', car: 'truck', cond: { grade: 0.25 }, edit: { ig: all(6), shift: true },
		start: { fd: 4, ig: [5, 3.5, 2.5, 1.8, 1.3, 1], shift: 2000 },
		course: 'm400', goal: 31.2, par: 30.4, limits: [{ course: 'hill', limit: 60 }, { course: 'top', limit: 95 }],
		example: { fd: 4, ig: [6.15, 2.9, 1.75, 1, 0.8, 0.6], shift: 2700 } },
	// 5 つの段を全部決める。100 km/h までの変速の回数と最高速を両立する
	{ key: 'master', car: 'light', edit: { ig: all(5), shift: true },
		start: { fd: 4, ig: [3.6, 2.4, 1.7, 1.3, 1], shift: 5500 },
		course: 'kmh100', goal: 12.5, par: 11.95, limits: [{ course: 'top', limit: 170 }],
		example: { fd: 4, ig: [4.3, 2.5, 1.7, 1.2, 0.9], shift: 6800 } },
];

/** 課題の鍵の一覧（翻訳の _mech._drag._puzzles.<鍵>.title / .desc に使う） */
export const DRAG_PUZZLE_KEYS = DRAG_PUZZLES.map(p => p.key);

/** 時間は小さいほど、最高速は大きいほど良い */
export function meets(course: DragCourse, value: number | null, limit: number): boolean {
	if (value == null) return false;
	return course === 'top' ? value >= limit : value <= limit;
}

export function startAnswer(p: DragPuzzle): DragAnswer {
	return { ...p.start, ig: [...p.start.ig] };
}

export function roundAnswer(a: DragAnswer): DragAnswer {
	return { ...roundSetup(a), drive: a.drive };
}

export type DragAnswerProblem = DragSetupProblem | { code: 'fixed' };

/** 答えがだめな理由（変えられない値が変わっているのも断る） */
export function answerProblem(p: DragPuzzle, a: DragAnswer): DragAnswerProblem | null {
	const setup = setupProblem(p.car, a);
	if (setup != null) return setup;
	const { edit, start } = p;
	if (a.ig.length !== start.ig.length
		|| (!edit.fd && a.fd !== start.fd)
		|| (!edit.shift && a.shift !== start.shift)
		|| a.ig.some((v, k) => !edit.ig?.[k] && v !== start.ig[k])
		|| (edit.drive ? !DRAG_DRIVES.includes(a.drive as DriveType) : a.drive !== start.drive)) return { code: 'fixed' };
	return null;
}

export function puzzleCar(p: DragPuzzle, a: DragAnswer, course: DragCourse = p.course): RunCar {
	return dragRunCar(p.car, a, course, { ...p.cond, drive: a.drive });
}

export type DragPuzzleResult = {
	/** 答えが範囲の外なら計算しない */
	outcome: DragOutcome | null;
	limits: { course: DragCourse; limit: number; value: number | null; ok: boolean }[];
	/** 記録が目標に入り、条件も満たした */
	solved: boolean;
	star: boolean;
};

export function runDragPuzzle(p: DragPuzzle, answer: DragAnswer): DragPuzzleResult {
	const a = roundAnswer(answer);
	if (answerProblem(p, a) != null) return { outcome: null, limits: [], solved: false, star: false };
	const rule = shiftAt(a.shift);
	const outcome = measure(puzzleCar(p, a), p.course, rule);
	const limits = p.limits.map(({ course, limit }) => {
		const { value } = measure(puzzleCar(p, a, course), course, rule);
		return { course, limit, value, ok: meets(course, value, limit) };
	});
	const ok = limits.every(l => l.ok);
	return { outcome, limits, solved: ok && meets(p.course, outcome.value, p.goal), star: ok && meets(p.course, outcome.value, p.par) };
}

/** URL の ?puzzle= の鍵（無ければ -1、知らない鍵は 1 問目） */
export function dragPuzzleIndex(key: string | undefined): number {
	if (key == null) return -1;
	const i = DRAG_PUZZLES.findIndex(p => p.key === key);
	return i >= 0 ? i : 0;
}
