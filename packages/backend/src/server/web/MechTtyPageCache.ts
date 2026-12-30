/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** 同時に作る数の上限に達している */
export class MechTtyBusyError extends Error {
	public name = 'MechTtyBusyError';
}

/**
 * /tty の中身の使い回し (Mech-Misskey で追加)。
 * 同じ中身を作っている間は 1 つにまとめ、違う中身を同時に作る数を絞る。
 * 見つからなかったもの (null) は残さない
 */
export class MechTtyPageCache<T> {
	private readonly pages = new Map<string, { value: T; expiresAt: number }>();
	private readonly building = new Map<string, Promise<T | null>>();

	constructor(private readonly options: {
		lifetime: number;
		maxPages: number;
		maxBuilding: number;
	}) {
	}

	public get size(): number {
		return this.pages.size;
	}

	public get(key: string, build: () => Promise<T | null>): Promise<T | null> {
		const page = this.pages.get(key);
		if (page != null) {
			this.pages.delete(key);
			if (page.expiresAt > Date.now()) {
				// 最近使ったものを後ろに置き、あふれたら前から捨てる
				this.pages.set(key, page);
				return Promise.resolve(page.value);
			}
		}

		const current = this.building.get(key);
		if (current != null) return current;

		if (this.building.size >= this.options.maxBuilding) return Promise.reject(new MechTtyBusyError());

		const promise = this.build(key, build).finally(() => this.building.delete(key));
		this.building.set(key, promise);
		return promise;
	}

	private async build(key: string, build: () => Promise<T | null>): Promise<T | null> {
		// 読み始めた時刻から数える
		const expiresAt = Date.now() + this.options.lifetime;
		const value = await build();
		if (value != null) {
			this.pages.set(key, { value, expiresAt });
			for (const oldest of this.pages.keys()) {
				if (this.pages.size <= this.options.maxPages) break;
				this.pages.delete(oldest);
			}
		}
		return value;
	}
}
