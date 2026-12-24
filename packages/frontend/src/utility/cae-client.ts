/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の計算を Web Worker で走らせる（Mech-Misskey で追加。mech.5）。
// Worker が使えなければ解かずに知らせる（画面の側で解くと、終わるまで画面が固まり、止めることもできないため）

import CaeSolver from '@/workers/cae-solver?worker';
import type { CaeProgress, CaeRequest, CaeResult, CaeStaticResult } from '@/utility/cae-run.js';

export type CaeJob = {
	promise: Promise<CaeResult>;
	/** 止める（結果は { ok: false, code: 'cancelled' } になる） */
	cancel: () => void;
};

/** 長くかかりすぎたら止める [ms]（順番を待つ時間は入れない） */
const TIMEOUT = 120_000;

/**
 * 順番を待つ計算（2026.12.0-mech.8）。同時に走らせるのは画面全体で 1 つだけで、あとは押した順に待つ
 * （1 つで数百 MB を使うことがあり、並べて走らせるとスマートフォンで落ちうるため）
 */
const waiting: (() => void)[] = [];
let busy = false;

function next(): void {
	const start = waiting.shift();
	busy = start != null;
	start?.();
}

export function startCae(req: CaeRequest, onProgress?: (p: CaeProgress) => void): CaeJob {
	if (typeof Worker === 'undefined') {
		return { promise: Promise.resolve<CaeResult>({ ok: false, code: 'unsupported' }), cancel: () => {} };
	}
	// Vue の reactive が付いたままだと送れないので、素のデータにして送る。待つ間に変わらないよう、押したときの値を写す
	const data = JSON.parse(JSON.stringify(req)) as CaeRequest;
	let settle: ((r: CaeResult) => void) | null = null;
	const promise = new Promise<CaeResult>(resolve => {
		settle = resolve;
	});
	let stop: (() => void) | null = null;
	/** 自動の細分化の、済んだ回までの結果。時間切れ・中止・失敗でも、これを結果にする */
	let partial: CaeStaticResult | null = null;
	const finish = (r: CaeResult) => {
		if (settle == null) return;
		if (!r.ok && partial?.adapt != null && (r.code === 'timeout' || r.code === 'cancelled' || r.code === 'failed')) {
			settle({ ...partial, adapt: { ...partial.adapt, stop: r.code } });
		} else {
			settle(r);
		}
		settle = null;
		if (stop != null) {
			// 走っていたもの: 片付けて、次に待っているものを始める
			stop();
			next();
		} else {
			// 待っていたもの: 列から外す
			const i = waiting.indexOf(begin);
			if (i >= 0) waiting.splice(i, 1);
		}
	};
	const begin = () => {
		let w: Worker;
		try {
			w = new CaeSolver();
		} catch {
			stop = () => {};
			finish({ ok: false, code: 'unsupported' });
			return;
		}
		const timer = window.setTimeout(() => finish({ ok: false, code: 'timeout' }), TIMEOUT);
		stop = () => {
			window.clearTimeout(timer);
			w.terminate();
		};
		w.onmessage = (ev: MessageEvent<{ type: 'progress'; progress: CaeProgress } | { type: 'done'; result: CaeResult }>) => {
			if (settle == null) return;
			if (ev.data.type === 'progress') {
				partial = ev.data.progress.partial ?? partial;
				onProgress?.(ev.data.progress);
			} else {
				finish(ev.data.result);
			}
		};
		w.onerror = () => finish({ ok: false, code: 'failed' });
		onProgress?.({ p: 0 });
		w.postMessage(data);
	};
	if (busy) {
		waiting.push(begin);
		onProgress?.({ p: 0, waiting: true });
	} else {
		busy = true;
		begin();
	}
	return { promise, cancel: () => finish({ ok: false, code: 'cancelled' }) };
}
