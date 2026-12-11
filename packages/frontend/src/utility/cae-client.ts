/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の計算を Web Worker で走らせる（Mech-Misskey で追加。mech.5）。Worker が使えなければ画面の側で計算する

import CaeSolver from '@/workers/cae-solver?worker';
import { runCae } from '@/utility/cae-run.js';
import type { CaeProgress, CaeRequest, CaeResult } from '@/utility/cae-run.js';

export type CaeJob = {
	promise: Promise<CaeResult>;
	/** 止める（結果は { ok: false, code: 'cancelled' } になる） */
	cancel: () => void;
};

/** 長くかかりすぎたら止める [ms] */
const TIMEOUT = 120_000;

export function startCae(req: CaeRequest, onProgress?: (p: CaeProgress) => void): CaeJob {
	let worker: Worker | null = null;
	try {
		worker = new CaeSolver();
	} catch {
		worker = null;
	}
	if (worker == null) {
		// Worker が無い環境（とても古いブラウザなど）。一度にまとめて計算する
		const promise = new Promise<CaeResult>(resolve => {
			window.setTimeout(() => resolve(runCae(JSON.parse(JSON.stringify(req)), onProgress)), 0);
		});
		return { promise, cancel: () => {} };
	}
	const w = worker;
	let settle: ((r: CaeResult) => void) | null = null;
	const promise = new Promise<CaeResult>(resolve => {
		settle = resolve;
	});
	const finish = (r: CaeResult) => {
		window.clearTimeout(timer);
		w.terminate();
		settle?.(r);
		settle = null;
	};
	const timer = window.setTimeout(() => finish({ ok: false, code: 'timeout' }), TIMEOUT);
	w.onmessage = (ev: MessageEvent<{ type: 'progress'; progress: CaeProgress } | { type: 'done'; result: CaeResult }>) => {
		if (ev.data.type === 'progress') onProgress?.(ev.data.progress);
		else finish(ev.data.result);
	};
	w.onerror = () => finish({ ok: false, code: 'failed' });
	// Vue の reactive が付いたままだと送れないので、素のデータにして送る
	w.postMessage(JSON.parse(JSON.stringify(req)));
	return { promise, cancel: () => finish({ ok: false, code: 'cancelled' }) };
}
