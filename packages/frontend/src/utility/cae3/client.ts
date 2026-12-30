/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE の計算を Web Worker で走らせる（Mech-Misskey で追加）。2 次元の CAE と同じ列に並び、画面全体で同時に 1 つ。
// Worker が使えなければ解かずに知らせる（画面の側で解くと、終わるまで画面が固まり、止めることもできないため）

import { finishTurn, leaveQueue, takeTurn } from '@/utility/cae-queue.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import type { Cae3Progress, Cae3Request, Cae3Result, Cae3Success } from '@/utility/cae3/run.js';
import Cae3Solver from '@/workers/cae3-solver?worker';

export type Cae3Job = {
	promise: Promise<Cae3Result>;
	/** 止める。粗い格子の結果があればそれを残し（stop が 'cancelled'）、無ければ { ok: false, code: 'cancelled' } になる */
	cancel: () => void;
};

export function startCae3(req: Cae3Request, onProgress?: (p: Cae3Progress) => void): Cae3Job {
	if (typeof Worker === 'undefined') {
		return { promise: Promise.resolve<Cae3Result>({ ok: false, code: 'unsupported' }), cancel: () => {} };
	}
	// Vue の reactive が付いたままだと送れないので、素のデータにして送る。待つ間に変わらないよう、押したときの値を写す
	const data: Cae3Request = { triangles: Float32Array.from(req.triangles), model: JSON.parse(JSON.stringify(req.model)) as Cae3Request['model'] };
	let settle: ((r: Cae3Result) => void) | null = null;
	const promise = new Promise<Cae3Result>(resolve => {
		settle = resolve;
	});
	let stop: (() => void) | null = null;
	/** 粗い格子の結果。時間切れ・中止・失敗でも、これを結果にする */
	let partial: Cae3Success | null = null;
	const finish = (r: Cae3Result) => {
		if (settle == null) return;
		settle(!r.ok && partial != null && (r.code === 'timeout' || r.code === 'cancelled' || r.code === 'failed') ? { ...partial, stop: r.code } : r);
		settle = null;
		if (stop != null) {
			stop();
			finishTurn();
		} else {
			leaveQueue(begin);
		}
	};
	const begin = () => {
		let w: Worker;
		try {
			w = new Cae3Solver();
		} catch {
			stop = () => {};
			finish({ ok: false, code: 'unsupported' });
			return;
		}
		const timer = window.setTimeout(() => finish({ ok: false, code: 'timeout' }), CAE3_LIMITS.timeout);
		stop = () => {
			window.clearTimeout(timer);
			w.terminate();
		};
		w.onmessage = (ev: MessageEvent<{ type: 'progress'; progress: Cae3Progress } | { type: 'done'; result: Cae3Result }>) => {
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
		w.postMessage(data, [data.triangles.buffer as ArrayBuffer]);
	};
	if (takeTurn(begin)) onProgress?.({ p: 0, waiting: true });
	return { promise, cancel: () => finish({ ok: false, code: 'cancelled' }) };
}
