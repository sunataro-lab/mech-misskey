/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 格子法の CFD の「流す・止める」（Worker の片付け）と、発散の判定だけの試験。流体は解かない

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { defineComponent, h, nextTick, shallowRef } from 'vue';
import { useCfdRun } from '@/utility/cfd-run.js';
import { startCfd } from '@/utility/sph-client.js';
import { CFD_MAX_MS, createCfdRun, parseCfd, prepareCfd } from '@/utility/cfd-cases.js';
import type { CfdSnapshot } from '@/utility/cfd-cases.js';

const env = vi.hoisted(() => {
	class FakeWorker {
		onmessage: ((ev: { data: unknown }) => void) | null = null;
		onerror: (() => void) | null = null;
		terminated = 0;
		posted: unknown[] = [];
		constructor() {
			state.workers.push(this);
		}
		postMessage(v: unknown) {
			this.posted.push(v);
		}
		terminate() {
			this.terminated++;
		}
	}
	const state = {
		workers: [] as FakeWorker[],
		/** 差し替えた計算の芯が 1 段ごとに返す値。null なら本物を使う */
		script: null as ((step: number) => { uMax: number; rhoDev: number }) | null,
		steps: 0,
	};
	return { FakeWorker, state };
});

vi.mock('@/workers/cfd-solver?worker', () => ({ default: env.FakeWorker }));

vi.mock('@/utility/cfd-lbm.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('@/utility/cfd-lbm.js')>();
	return {
		...original,
		createLbm: (cfg: Parameters<typeof original.createLbm>[0]) => {
			const script = env.state.script;
			if (script == null) return original.createLbm(cfg);
			let step = 0;
			return {
				get step() {
					return step;
				},
				advance: () => {
					step++;
					env.state.steps = step;
					return { fx: 0, fy: 0, ...script(step) };
				},
				velocity: () => ({ ux: new Float32Array(cfg.nx * cfg.ny), uy: new Float32Array(cfg.nx * cfg.ny) }),
			};
		},
	};
});

let intersect: ((on: boolean) => void) | null = null;
let observing = 0;
let visibility = 'visible';

beforeEach(() => {
	env.state.workers.length = 0;
	env.state.script = null;
	env.state.steps = 0;
	intersect = null;
	observing = 0;
	visibility = 'visible';
	vi.stubGlobal('Worker', env.FakeWorker);
	vi.stubGlobal('IntersectionObserver', class {
		constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
			intersect = on => cb([{ isIntersecting: on }]);
		}
		observe() {
			observing++;
		}
		disconnect() {
			observing--;
		}
	});
	vi.spyOn(window.document, 'visibilityState', 'get').mockImplementation(() => visibility as DocumentVisibilityState);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

const input = parseCfd('cylinder re=100 res=8 t=5')!;

function mount() {
	let api!: ReturnType<typeof useCfdRun>;
	const frames: CfdSnapshot[] = [];
	const r = render(defineComponent({
		setup() {
			const el = shallowRef<Element | null>(null);
			api = useCfdRun(el, () => input, s => frames.push(s));
			return () => h('div', { ref: el });
		},
	}));
	return { api, frames, unmount: r.unmount };
}

/** 流し始めて、初めの様子が届いたところまで */
async function running() {
	const m = mount();
	await nextTick();
	m.api.start();
	const worker = env.state.workers[0];
	const first = prepareCfd(input)!;
	worker.onmessage!({ data: { type: 'info', info: first.info, snapshot: first.snapshot } });
	expect(m.api.state.value).toBe('running');
	expect(worker.terminated).toBe(0);
	return { ...m, worker, first };
}

describe('startCfd', () => {
	const handlers = () => ({ onInfo: vi.fn(), onFrame: vi.fn() });

	test('Worker が無い・作れない環境では、流さずに unsupported', async () => {
		vi.stubGlobal('Worker', undefined);
		const a = handlers();
		const job = startCfd(input, CFD_MAX_MS, a);
		await expect(job.promise).resolves.toBe('unsupported');
		expect(env.state.workers).toHaveLength(0);
		expect(a.onInfo).not.toHaveBeenCalled();
		expect(() => job.cancel()).not.toThrow();
	});

	test('流せないときは、走っているほかの計算を止めない', async () => {
		const other = startCfd(input, CFD_MAX_MS, handlers());
		vi.stubGlobal('Worker', undefined);
		await expect(startCfd(input, CFD_MAX_MS, handlers()).promise).resolves.toBe('unsupported');
		expect(env.state.workers[0].terminated).toBe(0);
		other.cancel();
		await expect(other.promise).resolves.toBe('cancelled');
		expect(env.state.workers[0].terminated).toBe(1);
	});

	test('新しく流すと、前のものは replaced で止まり Worker も終わる', async () => {
		const a = startCfd(input, CFD_MAX_MS, handlers());
		const b = startCfd(input, CFD_MAX_MS, handlers());
		await expect(a.promise).resolves.toBe('replaced');
		expect(env.state.workers.map(w => w.terminated)).toEqual([1, 0]);
		b.cancel();
	});

	test('Worker が何も返さなければ、上限の 5 秒後に timeout で終わらせる', async () => {
		vi.useFakeTimers();
		const job = startCfd(input, CFD_MAX_MS, handlers());
		vi.advanceTimersByTime(CFD_MAX_MS + 4_999);
		expect(env.state.workers[0].terminated).toBe(0);
		vi.advanceTimersByTime(1);
		await expect(job.promise).resolves.toBe('timeout');
		expect(env.state.workers[0].terminated).toBe(1);
	});
});

describe('useCfdRun', () => {
	test('Worker が無ければ state が unsupported になり、初めの形は残る', async () => {
		vi.stubGlobal('Worker', undefined);
		const { api, frames } = mount();
		api.prepare();
		const before = api.snapshot.value;
		api.start();
		await nextTick();
		expect(api.state.value).toBe('unsupported');
		expect(api.snapshot.value).toBe(before);
		expect(before).not.toBeNull();
		expect(frames).toHaveLength(0);
	});

	test('届いた様子を渡し、終わりの知らせで Worker を終わらせる', async () => {
		const { api, worker, first, frames } = await running();
		const next = { ...first.snapshot, step: 10, t: 1 };
		worker.onmessage!({ data: { type: 'frame', snapshot: next } });
		expect(api.snapshot.value).toBe(next);
		expect(frames).toEqual([first.snapshot, next]);
		worker.onmessage!({ data: { type: 'done', result: 'diverged' } });
		await nextTick();
		expect(api.state.value).toBe('diverged');
		expect(worker.terminated).toBe(1);
	});

	test('stop で止め、最後の様子は残す。止めたあとに届いたものは使わない', async () => {
		const { api, worker, first } = await running();
		api.stop();
		expect(api.state.value).toBe('cancelled');
		expect(worker.terminated).toBe(1);
		worker.onmessage!({ data: { type: 'frame', snapshot: { ...first.snapshot, step: 99 } } });
		await nextTick();
		expect(api.snapshot.value).toBe(first.snapshot);
		expect(api.state.value).toBe('cancelled');
	});

	test('画面の外に出ると止める', async () => {
		const { api, worker } = await running();
		intersect!(true);
		expect(worker.terminated).toBe(0);
		intersect!(false);
		expect(api.state.value).toBe('hidden');
		expect(worker.terminated).toBe(1);
	});

	test('タブを隠すと止める', async () => {
		const { api, worker } = await running();
		window.document.dispatchEvent(new Event('visibilitychange'));
		expect(worker.terminated).toBe(0);
		visibility = 'hidden';
		window.document.dispatchEvent(new Event('visibilitychange'));
		expect(api.state.value).toBe('hidden');
		expect(worker.terminated).toBe(1);
	});

	test('部品が消えると止め、見張りも外す', async () => {
		const { worker, unmount } = await running();
		expect(observing).toBe(1);
		const remove = vi.spyOn(window.document, 'removeEventListener');
		unmount();
		expect(worker.terminated).toBe(1);
		expect(observing).toBe(0);
		expect(remove.mock.calls.map(c => c[0])).toContain('visibilitychange');
	});

	test('入力が変わって prepare を呼ぶと止め、流す前に戻る', async () => {
		const { api, worker } = await running();
		api.prepare();
		expect(worker.terminated).toBe(1);
		expect(api.state.value).toBe('idle');
		await nextTick();
		expect(api.state.value).toBe('idle');
	});
});

describe('発散の判定（計算の芯を差し替えて、値だけを渡す）', () => {
	const OK = { uMax: 0.1, rhoDev: 0.01 };

	function advance(script: (step: number, stepsPerT: number) => { uMax: number; rhoDev: number }) {
		let perT = 1;
		env.state.script = step => script(step, perT);
		const run = createCfdRun(input)!;
		perT = run.info.steps / run.info.tEnd;
		return { result: run.advance(1e9, () => 0), stopped: env.state.steps, perT, run };
	}

	test('値が範囲の中なら、終わりまで進む', () => {
		const a = advance(() => OK);
		expect(a.result).toBe('end');
		expect(a.stopped).toBe(a.run.info.steps);
	});

	test.each([
		['速さが 0.3 以上', { uMax: 0.3, rhoDev: 0.01 }],
		['速さが NaN', { uMax: NaN, rhoDev: 0.01 }],
		['密度が NaN', { uMax: 0.1, rhoDev: NaN }],
		['密度が無限大', { uMax: 0.1, rhoDev: Infinity }],
	])('%s になった段で止まり、そのあとは進まない', (_, broken) => {
		const a = advance(step => step === 7 ? broken : OK);
		expect(a.result).toBe('diverged');
		expect(a.stopped).toBe(7);
		expect(a.run.advance(1e9, () => 0)).toBe('diverged');
		expect(env.state.steps).toBe(7);
	});

	test('速さが 0.3 の手前なら止まらない', () => {
		expect(advance(() => ({ uMax: 0.299, rhoDev: 0.01 })).result).toBe('end');
	});

	test('密度のずれ 0.1 は、流し始め（t* < 2）の圧力の波では止めず、t* = 2 から止める', () => {
		const a = advance((step, perT) => step < 2 * perT ? { uMax: 0.1, rhoDev: 0.5 } : OK);
		expect(a.result).toBe('end');
		const b = advance(() => ({ uMax: 0.1, rhoDev: 0.1 }));
		expect(b.result).toBe('diverged');
		expect(b.stopped).toBe(Math.ceil(2 * b.perT));
		expect(advance(() => ({ uMax: 0.1, rhoDev: 0.099 })).result).toBe('end');
	});
});
