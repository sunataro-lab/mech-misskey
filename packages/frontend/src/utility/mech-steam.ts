/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 蒸気機関の日（Mech-Misskey で追加）。4 月 1 日だけ、タイムラインの新着が蒸気の圧力で流れる。
// 圧力は時刻から出す。時間を進めるのは画面の部品（MkMechSteam.vue）なので、部品が読み込めなければ新着は止まらない

import { computed, ref } from 'vue';

const SEC = 1000;

/** 満タンから空になるまで */
export const FULL = 180 * SEC;
/** 石炭を 1 回くべて戻る分 */
export const COAL = 60 * SEC;

/** この端末の日付が 4 月 1 日か */
export function isSteamDay(now: Date): boolean {
	return now.getMonth() === 3 && now.getDate() === 1;
}

/** 次に日付が変わる時刻（この端末の時計で） */
export function nextMidnight(now: Date): number {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
}

/** 圧力。0（空）から 1（満タン） */
export function pressureAt(emptyAt: number, now: number): number {
	return Math.min(1, Math.max(0, (emptyAt - now) / FULL));
}

/** 石炭をくべたあとの、空になる時刻。満タンを超えない */
export function addCoal(emptyAt: number, now: number): number {
	return Math.min(now + FULL, Math.max(now, emptyAt) + COAL);
}

let emptyAt: number | null = null;
const running = ref(false);
const pressure = ref(1);

export const steamPressure = computed(() => pressure.value);
/** 新着を溜めておくか */
export const steamHalted = computed(() => running.value && pressure.value <= 0);

/** 時計が戻ったときは、満タンで始め直す */
export function tickSteam(now = Date.now()): void {
	if (!running.value || emptyAt == null) return;
	if (emptyAt - now > FULL) emptyAt = now + FULL;
	pressure.value = pressureAt(emptyAt, now);
}

/** ほかのページから戻ったときは、続きから */
export function startSteam(now = Date.now()): void {
	emptyAt ??= now + FULL;
	running.value = true;
	tickSteam(now);
}

export function stopSteam(): void {
	running.value = false;
}

export function shovelCoal(now = Date.now()): void {
	if (!running.value || emptyAt == null) return;
	emptyAt = addCoal(emptyAt, now);
	tickSteam(now);
}

/** 初めの状態に戻す（切ったとき） */
export function resetSteam(): void {
	running.value = false;
	emptyAt = null;
	pressure.value = 1;
}
