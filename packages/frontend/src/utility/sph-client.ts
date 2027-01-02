/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// SPH の計算を Web Worker で走らせる（Mech-Misskey で追加。mech.9）。
// 同時に走るのは画面全体で 1 つだけ（新しく始めると、前のものは 'replaced' で止まる）。流体の MFM と工房の衝突の題材も合わせて 1 つ（衝突は Worker が無ければ流さない）。
// Worker が使えない環境では、画面の側でコマごとに少しずつ（8 ms まで）進める。どちらも決めた時間（流体 30 秒、衝突 180 秒）で止める
// 2026.12.0-mech.6: 格子法の CFD も同じ 1 つの枠で走らせる（始めるとほかの SPH の計算は 'replaced' で止まる）。CFD は Worker が無ければ流さない（'unsupported'）

import SphSolver from '@/workers/sph-solver?worker';
import ImpactSolver from '@/workers/sph-impact-solver?worker';
import { createRun, SPH_MAX_MS } from '@/utility/sph-cases.js';
import type { SphInfo, SphRequest, SphSnapshot } from '@/utility/sph-cases.js';
import type { ImpactInfo, ImpactInput, ImpactSnapshot } from '@/utility/sph-impact.js';
import type { ImpactFrame } from '@/utility/sph-impact-common.js';
import CfdSolver from '@/workers/cfd-solver?worker';
import type { CfdInfo, CfdInput, CfdSnapshot } from '@/utility/cfd-cases.js';
import type { SketchFlowInput } from '@/utility/cfd-sketch-plan.js';

/** 終わり方: end（決めた時刻・水位に着いた）、diverged（計算が壊れた）、timeout（時間の上限）、cancelled（止めた）、replaced（ほかの計算を始めた）、invalid（読めない）、failed（Worker が落ちた）、unsupported（Worker が無いので流さない。衝突と CFD） */
export type SphEnd = 'end' | 'diverged' | 'timeout' | 'cancelled' | 'replaced' | 'invalid' | 'failed' | 'unsupported';

export type SphJob = {
	promise: Promise<SphEnd>;
	cancel: () => void;
};

type Handlers<I, S> = {
	onInfo: (info: I, first: S) => void;
	onFrame: (snapshot: S) => void;
	/** 動画のためのコマ（衝突の題材だけ） */
	onRec?: (frames: ImpactFrame[]) => void;
};

type LocalRun<I, S> = {
	info: I;
	advance: (budgetMs: number, now: () => number) => 'running' | 'end' | 'diverged';
	snapshot: () => S;
	takeFrames?: () => ImpactFrame[];
};

/** 画面の側で進めるときの、1 コマあたりの時間 [ms] */
const FALLBACK_BUDGET = 8;
/** Worker が何も返さないまま、上限にこの時間を足して過ぎたら止める [ms] */
const WATCHDOG_EXTRA = 5_000;

let current: { stop: (end: SphEnd) => void } | null = null;

function startJob<R, I, S>(
	req: R,
	makeWorker: () => Worker,
	/** Worker が無いときに画面の側で進めるもの。null なら流さない（'unsupported'） */
	makeRun: ((req: R) => LocalRun<I, S> | null) | null,
	maxMs: number,
	handlers: Handlers<I, S>,
): SphJob {
	let worker: Worker | null = null;
	try {
		worker = typeof Worker === 'undefined' ? null : makeWorker();
	} catch {
		worker = null;
	}
	// Worker が使えず画面の側でも流せないときは、ほかの計算を止めずに返す
	if (worker == null && makeRun == null) {
		return { promise: Promise.resolve<SphEnd>('unsupported'), cancel: () => {} };
	}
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

	if (worker != null) {
		const w = worker;
		const timer = window.setTimeout(() => me.stop('timeout'), maxMs + WATCHDOG_EXTRA);
		cleanup = () => {
			window.clearTimeout(timer);
			w.terminate();
		};
		w.onmessage = (ev: MessageEvent<{ type: 'info'; info: I; snapshot: S } | { type: 'frame'; snapshot: S } | { type: 'rec'; frames: ImpactFrame[] } | { type: 'done'; result: SphEnd }>) => {
			if (settle == null) return;
			if (ev.data.type === 'info') handlers.onInfo(ev.data.info, ev.data.snapshot);
			else if (ev.data.type === 'frame') handlers.onFrame(ev.data.snapshot);
			else if (ev.data.type === 'rec') handlers.onRec?.(ev.data.frames);
			else me.stop(ev.data.result);
		};
		w.onerror = () => me.stop('failed');
		// Vue の reactive が付いたままだと送れないので、素のデータにして送る
		w.postMessage(JSON.parse(JSON.stringify(req)));
		return { promise, cancel: () => me.stop('cancelled') };
	}

	// Worker が無い環境（とても古いブラウザなど）。makeRun が null のときは上で返しているが、型のために残す
	if (makeRun == null) {
		me.stop('unsupported');
		return { promise, cancel: () => {} };
	}
	const run = makeRun(JSON.parse(JSON.stringify(req)) as R);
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
		if (run.takeFrames != null) {
			const frames = run.takeFrames();
			if (frames.length > 0) handlers.onRec?.(frames);
		}
		handlers.onFrame(run.snapshot());
		if (r !== 'running') me.stop(r);
		else if (used > maxMs) me.stop('timeout');
		else raf = window.requestAnimationFrame(frame);
	};
	cleanup = () => {
		if (raf != null) window.cancelAnimationFrame(raf);
		raf = null;
	};
	raf = window.requestAnimationFrame(frame);
	return { promise, cancel: () => me.stop('cancelled') };
}

export function startSph(req: SphRequest, handlers: Handlers<SphInfo, SphSnapshot>): SphJob {
	return startJob(req, () => new SphSolver(), createRun, SPH_MAX_MS, handlers);
}

/**
 * 工房の衝突の題材（バードストライク・デブリの衝突）。押してから始める。Worker が無ければ流さない。
 * maxMs は impactMaxMs（流体の MFM の塊に衝突の計算の芯を入れないよう、呼ぶ側から渡す）
 */
export function startImpact(input: ImpactInput, maxMs: number, handlers: Handlers<ImpactInfo, ImpactSnapshot>): SphJob {
	return startJob(input, () => new ImpactSolver(), null, maxMs, handlers);
}

/** 格子法の CFD（2026.12.0-mech.6）。押してから始める。Worker が無ければ流さない。maxMs は CFD_MAX_MS（SPH の塊に CFD の芯を入れないよう、呼ぶ側から渡す） */
export function startCfd(input: CfdInput | SketchFlowInput, maxMs: number, handlers: Handlers<CfdInfo, CfdSnapshot>): SphJob {
	return startJob(input, () => new CfdSolver(), null, maxMs, handlers);
}
