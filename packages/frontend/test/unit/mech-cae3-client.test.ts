/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE を Web Worker で走らせる所: 2 次元の CAE と同じ列・中止・時間切れ・粗い格子の結果（Mech-Misskey で追加）

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { box } from './mech-cae3-shapes.js';
import { CAE_MATERIALS } from '@/utility/cae-model.js';
import { startCae } from '@/utility/cae-client.js';
import { parseCaeMfm } from '@/utility/cae-presets.js';
import { startCae3 } from '@/utility/cae3/client.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { runCae3, transferables } from '@/utility/cae3/run.js';
import type { Cae3Progress, Cae3Request, Cae3Success } from '@/utility/cae3/run.js';

const workers = vi.hoisted(() => [] as { kind: string; onmessage: ((ev: { data: unknown }) => void) | null; onerror: (() => void) | null; sent: unknown[]; dead: boolean }[]);
const broken = vi.hoisted(() => ({ value: false }));
const fake = vi.hoisted(() => (kind: string) => ({
	default: class {
		public kind = kind;
		public onmessage = null;
		public onerror = null;
		public sent: unknown[] = [];
		public dead = false;
		constructor() {
			if (broken.value) throw new Error('no worker');
			workers.push(this);
		}
		postMessage(v: unknown) {
			this.sent.push(v);
		}
		terminate() {
			this.dead = true;
		}
	},
}));

vi.mock('@/workers/cae-solver?worker', () => fake('2d'));
vi.mock('@/workers/cae3-solver?worker', () => fake('3d'));

const face = (tri: number) => ({ tri, angle: 10 });
const request = (): Cae3Request => ({
	triangles: Float32Array.from(box(40, 10, 10).out),
	model: { unit: 'mm', material: CAE_MATERIALS.steel, supports: [{ face: face(0), fix: 'all' }], loads: [{ kind: 'force', face: face(2), f: [0, 0, -1] }], gravity: null, cells: CAE3_LIMITS.cellsMin },
});
const partial = { ok: true, solution: { cells: 1 }, coarse: null, stop: null } as unknown as Cae3Success;
const flat = () => startCae({ analysis: 'static', model: parseCaeMfm('l-bracket')!.model });

beforeEach(() => {
	workers.length = 0;
	broken.value = false;
	vi.stubGlobal('Worker', class {});
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('順番待ち', () => {
	test('2 次元と 3 次元を合わせて、同時に 1 つ。押した順に始まる', async () => {
		const seen: Cae3Progress[] = [];
		const a = flat();
		const b = startCae3(request(), p => seen.push(p));
		const c = flat();
		const d = startCae3(request());
		expect(workers.map(w => w.kind)).toEqual(['2d']);
		expect(seen).toEqual([{ p: 0, waiting: true }]);
		workers[0].onmessage!({ data: { type: 'done', result: { ok: false, code: 'mesh' } } });
		expect((await a.promise).ok).toBe(false);
		expect(workers[0].dead).toBe(true);
		expect(workers.map(w => w.kind)).toEqual(['2d', '3d']);
		expect(seen.at(-1)).toEqual({ p: 0 });
		// 待っているものを止めると、始まらずに列から外れる
		c.cancel();
		expect(await c.promise).toEqual({ ok: false, code: 'cancelled' });
		b.cancel();
		expect(await b.promise).toEqual({ ok: false, code: 'cancelled' });
		expect(workers.map(w => w.kind)).toEqual(['2d', '3d', '3d']);
		workers[2].onerror!();
		expect(await d.promise).toEqual({ ok: false, code: 'failed' });
	});

	test('待つ間に条件を変えても、押したときの値で解く。もとの三角形の列は残る', async () => {
		const first = flat();
		const req = request();
		const job = startCae3(req);
		req.model.cells = 999;
		req.triangles[0] = 5;
		first.cancel();
		const sent = workers[1].sent[0] as Cae3Request;
		expect(sent.model.cells).toBe(CAE3_LIMITS.cellsMin);
		expect(sent.triangles[0]).toBe(0);
		expect(req.triangles).toHaveLength(12 * 9);
		job.cancel();
		await job.promise;
	});
});

describe('途中で終わるとき', () => {
	test('時間切れは 180 秒。待つ時間は入れない。粗い格子の結果があれば残す', async () => {
		const first = flat();
		const job = startCae3(request());
		vi.advanceTimersByTime(60_000);
		first.cancel();
		vi.advanceTimersByTime(CAE3_LIMITS.timeout - 1);
		expect(workers[1].dead).toBe(false);
		workers[1].onmessage!({ data: { type: 'progress', progress: { p: 0.25, partial } } });
		vi.advanceTimersByTime(1);
		expect(CAE3_LIMITS.timeout).toBe(180_000);
		expect(await job.promise).toEqual({ ...partial, stop: 'timeout' });
		expect(workers[1].dead).toBe(true);

		const none = startCae3(request());
		vi.advanceTimersByTime(CAE3_LIMITS.timeout);
		expect(await none.promise).toEqual({ ok: false, code: 'timeout' });
	});

	test('中止・Worker の失敗でも、粗い格子の結果は残す。終わったあとの中止は何も変えない', async () => {
		for (const stop of ['cancelled', 'failed'] as const) {
			const job = startCae3(request());
			const w = workers.at(-1)!;
			w.onmessage!({ data: { type: 'progress', progress: { p: 0.25, partial } } });
			w.onmessage!({ data: { type: 'progress', progress: { p: 0.5 } } });
			if (stop === 'cancelled') job.cancel(); else w.onerror!();
			expect(await job.promise).toEqual({ ...partial, stop });
			job.cancel();
		}
		const next = startCae3(request());
		expect(workers).toHaveLength(3);
		next.cancel();
		await next.promise;
	});

	test('Worker が使えなければ、解かずに知らせ、列も詰まらない', async () => {
		broken.value = true;
		expect(await startCae3(request()).promise).toEqual({ ok: false, code: 'unsupported' });
		broken.value = false;
		const job = startCae3(request());
		expect(workers).toHaveLength(1);
		job.cancel();
		await job.promise;
		vi.stubGlobal('Worker', undefined);
		expect(await startCae3(request()).promise).toEqual({ ok: false, code: 'unsupported' });
	});
});

test('結果は、大きな配列を写さずに渡せる', () => {
	const r = runCae3(request());
	if (!r.ok) throw new Error(r.code);
	const list = transferables(r) as ArrayBuffer[];
	expect(new Set(list).size).toBe(list.length);
	const peak = r.solution.max.disp.value;
	const count = r.solution.u.length;
	const moved = structuredClone(r, { transfer: list });
	expect(moved.solution.u).toHaveLength(count);
	expect(r.solution.u).toHaveLength(0);
	expect(moved.solution.max.disp.value).toBe(peak);
	expect(transferables({ ok: false, code: 'failed' })).toEqual([]);
});
