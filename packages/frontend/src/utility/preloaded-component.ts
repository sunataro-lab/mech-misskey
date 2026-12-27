/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Component } from 'vue';

/**
 * 起動の最初のまとまりには入れず、ログインしている人だけが起動のときに読んでおく部品（Mech-Misskey で追加）。
 * 届いていればその場で開けるので、iOS で操作の直後に入力欄へフォーカスできる。defineAsyncComponent では、それができない
 */
export class PreloadedComponent<T extends Component> {
	/** 届いた部品。まだのときと、読めなかったときは null */
	public component: T | null = null;
	/** 読み直しを待っているあいだの二重押しを受けないための印 */
	public opening = false;
	private loading: Promise<T> | null = null;

	constructor(private loader: () => Promise<{ default: T }>) {
	}

	/** 読む。何度呼んでも 1 回だけ読み、失敗したときは次に呼んだときに読み直す */
	public load(): Promise<T> {
		return this.loading ??= this.loader().then(x => this.component = x.default).catch(err => {
			this.loading = null;
			throw err;
		});
	}
}

export const postFormDialog = new PreloadedComponent(() => import('@/components/MkPostFormDialog.vue'));
export const emojiPickerDialog = new PreloadedComponent(() => import('@/components/MkEmojiPickerDialog.vue'));

/** ログインしている人が使うものを読む。読めなくても起動は続ける（開くときに読み直す） */
export async function preloadSignedInComponents(): Promise<void> {
	await Promise.allSettled([postFormDialog.load(), emojiPickerDialog.load()]);
}
