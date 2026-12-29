/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** window のキーを受けられる画面（本体とウィンドウなど）。最後に触ったものが末尾で、末尾の 1 つだけが受ける */
const screens: symbol[] = [];

/**
 * window でキーを受ける画面どうしの譲り合い（Mech-Misskey で追加）。
 * 同じ window の受け手は stopPropagation では止まらないので、受けてよいかを isMine で確かめる。
 * open と close は、受け手を付け外しするときに呼ぶ（KeepAlive で残っているだけのページは受けない）
 */
export function useKeyScreen() {
	const self = Symbol();
	let opened = false;

	function release(): void {
		const i = screens.indexOf(self);
		if (i >= 0) screens.splice(i, 1);
	}

	/** 触ったか開いたので、キーをこの画面で受ける */
	function claim(): void {
		if (!opened || isMine()) return;
		release();
		screens.push(self);
	}

	function isMine(): boolean {
		return screens.at(-1) === self;
	}

	return {
		open(): void {
			opened = true;
			claim();
		},
		/** 残った画面のうち、最後に触ったものが受ける */
		close(): void {
			opened = false;
			release();
		},
		claim,
		isMine,
	};
}
