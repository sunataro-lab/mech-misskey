/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の帯から 3 次元 CAE のページへの受け渡し（Mech-Misskey で追加）。
// STL は sessionStorage に入らない大きさなので、どのファイルを開くかだけを、この画面の中で渡す（アドレスの引数には何も書かない）。
// 添付の一覧がいつも読むので、ほかのファイルを読み込まない

import type { Cae3Model } from '@/utility/cae3/model.js';

/** 開くファイル。url は、サーバーが返した添付のもの */
export type Cae3FileRef = { url: string; name: string; size: number };

export type Cae3Handoff = {
	/** 条件のファイルから開くときの条件。STL から開くときは null */
	model: Cae3Model | null;
	/** STL から開くときはその 1 つ、条件から開くときは同じノートに付いた STL */
	stls: Cae3FileRef[];
};

let held: Cae3Handoff | null = null;

export function putCae3Handoff(handoff: Cae3Handoff): void {
	held = handoff;
}

/** 渡されたものを 1 回だけ受け取る */
export function takeCae3Handoff(): Cae3Handoff | null {
	const h = held;
	held = null;
	return h;
}

export function cae3FileRef(file: Cae3FileRef): Cae3FileRef {
	return { url: file.url, name: file.name, size: file.size };
}
