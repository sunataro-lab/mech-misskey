/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import promiseLimit from 'promise-limit';

/**
 * 相手のホストごとに、同時に走らせるダウンロードの数を絞る。
 * 全体で 1 つの上限にすると、応答しないホストの分で枠が埋まり、ほかのホストの画像まで止まるため、ホストごとに数える
 */
export class HostDownloadLimiter {
	/** 走っているものと待っているものがあるホストだけを持つ */
	private readonly hosts = new Map<string, { limit: ReturnType<typeof promiseLimit>; pending: number }>();

	/**
	 * @param maxConcurrent 1 ホストあたりの同時の数
	 * @param maxWaitMs 順番を待つ時間の上限。過ぎたものは、順番が来ても始めずに失敗にする（応答しないホストの待ちが、際限なく溜まるのを防ぐ）
	 */
	constructor(
		private readonly maxConcurrent: number,
		private readonly maxWaitMs: number,
	) {}

	public async run<T>(host: string, fn: () => Promise<T>): Promise<T> {
		let entry = this.hosts.get(host);
		if (entry == null) {
			entry = { limit: promiseLimit(this.maxConcurrent), pending: 0 };
			this.hosts.set(host, entry);
		}

		entry.pending++;
		const queuedAt = performance.now();
		try {
			// promise-limit は、同期的に投げられると次の待ちを再帰で始めるので、async にして返す
			return await entry.limit(async () => {
				if (performance.now() - queuedAt > this.maxWaitMs) {
					throw new Error('Timed out while waiting for a download slot');
				}
				return await fn();
			}) as T;
		} finally {
			entry.pending--;
			if (entry.pending === 0) this.hosts.delete(host);
		}
	}
}
