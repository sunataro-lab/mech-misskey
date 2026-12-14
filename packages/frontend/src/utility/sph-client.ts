/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// SPH の計算を Web Worker で走らせる（Mech-Misskey で追加。mech.9）。
// 同時に走るのは画面全体で 1 つだけ（新しく始めると、前のものは 'replaced' で止まる）。
// Worker が使えない環境では、画面の側でコマごとに少しずつ（8 ms まで）進める。どちらも 30 秒で止める

import SphSolver from '@/workers/sph-solver?worker';
import { createRun, SPH_MAX_MS } from '@/utility/sph-cases.js';
import type { SphInfo, SphRequest, SphSnapshot } from '@/utility/sph-cases.js';

/** 終わり方: end（決めた時刻・水位に着いた）、diverged（計算が壊れた）、timeout（30 秒）、cancelled（止めた）、replaced（ほかの計算を始めた）、invalid（読めない）、failed（Worker が落ちた） */
export type SphEnd = 'end' | 'diverged' | 'timeout' | 'cancelled' | 'replaced' | 'invalid' | 'failed';

export type SphJob = {
	promise: Promise<SphEnd>;
	cancel: () => void;
};

type Handlers = {
	onInfo: (info: SphInfo, first: SphSnapshot) => void;
	onFrame: (snapshot: SphSnapshot) => void;
};

/** 画面の側で進めるときの、1 コマあたりの時間 [ms] */
const FALLBACK_BUDGET = 8;
/** Worker が何も返さないまま、この時間を過ぎたら止める [ms]（Worker の中の 30 秒に少し足す） */
const WATCHDOG = SPH_MAX_MS + 5_000;

let current: { stop: (end: SphEnd) => void } | null = null;

export function startSph(req: SphRequest, handlers: Handlers): SphJob {
	current?.stop('replaced');
	current = null;

	let settle: ((r: SphEnd) => void) | null = null;
	const promise = new Promise<SphEnd>(resolve => {
		settle = resolve;
	});
	let cleanup: () => void = () => {};
	const me = {
		stop: (end: SphEnd) => {
			cleanup();
			cleanup = () => {};
			if (current === me) current = null;
			settle?.(end);
			settle = null;
		},
	};
	current = me;

	let worker: Worker | null = null;
	try {
		worker = new SphSolver();
	} catch {
		worker = null;
	}

	if (worker != null) {
		const w = worker;
		const timer = window.setTimeout(() => me.stop('timeout'), WATCHDOG);
		cleanup = () => {
			window.clearTimeout(timer);
			w.terminate();
		};
		w.onmessage = (ev: MessageEvent<{ type: 'info'; info: SphInfo; snapshot: SphSnapshot } | { type: 'frame'; snapshot: SphSnapshot } | { type: 'done'; result: SphEnd }>) => {
			if (settle == null) return;
			if (ev.data.type === 'info') handlers.onInfo(ev.data.info, ev.data.snapshot);
			else if (ev.data.type === 'frame') handlers.onFrame(ev.data.snapshot);
			else me.stop(ev.data.result);
		};
		w.onerror = () => me.stop('failed');
		// Vue の reactive が付いたままだと送れないので、素のデータにして送る
		w.postMessage(JSON.parse(JSON.stringify(req)));
		return { promise, cancel: () => me.stop('cancelled') };
	}

	// Worker が無い環境（とても古いブラウザなど）
	const run = createRun(JSON.parse(JSON.stringify(req)) as SphRequest);
	if (run == null) {
		me.stop('invalid');
		return { promise, cancel: () => {} };
	}
	handlers.onInfo(run.info, run.snapshot());
	let used = 0;
	let raf: number | null = null;
	const frame = () => {
		raf = null;
		const t0 = performance.now();
		const r = run.advance(FALLBACK_BUDGET, () => performance.now());
		used += performance.now() - t0;
		handlers.onFrame(run.snapshot());
		if (r !== 'running') me.stop(r);
		else if (used > SPH_MAX_MS) me.stop('timeout');
		else raf = window.requestAnimationFrame(frame);
	};
	cleanup = () => {
		if (raf != null) window.cancelAnimationFrame(raf);
		raf = null;
	};
	raf = window.requestAnimationFrame(frame);
	return { promise, cancel: () => me.stop('cancelled') };
}
