/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// CAE の計算（2 次元と 3 次元）の順番待ち（Mech-Misskey で追加）。同時に走らせるのは画面全体で 1 つだけで、あとは押した順に待つ
// （1 つで数百 MB を使うことがあり、並べて走らせるとスマートフォンで落ちうるため）

const waiting: (() => void)[] = [];
let busy = false;

/** begin をすぐ始めるか、列に並べる。並べたら true。始めた計算は、終わったら必ず 1 回だけ finishTurn を呼ぶ */
export function takeTurn(begin: () => void): boolean {
	if (busy) {
		waiting.push(begin);
		return true;
	}
	busy = true;
	begin();
	return false;
}

/** 走っていた計算が終わった。次に待っているものを始める */
export function finishTurn(): void {
	const start = waiting.shift();
	busy = start != null;
	start?.();
}

/** 待っていたものを、始める前に列から外す */
export function leaveQueue(begin: () => void): void {
	const i = waiting.indexOf(begin);
	if (i >= 0) waiting.splice(i, 1);
}
