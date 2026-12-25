/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元 CAE の計算の入口（自動の細分化・座屈）と、画面全体で同時に 1 つの順番待ち（2026.12.0-mech.8）

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CaeProgress, CaeRequest, CaeResult, CaeStaticResult } from '@/utility/cae-run.js';
import { CAE_MAX_NODES, runCae } from '@/utility/cae-run.js';
import { analysisProblem, parseCaeMfm } from '@/utility/cae-presets.js';
import { setBody, setPressure } from '@/utility/cae-edit.js';
import { startCae } from '@/utility/cae-client.js';

const workers = vi.hoisted(() => [] as { onmessage: ((ev: { data: unknown }) => void) | null; onerror: (() => void) | null; sent: unknown[]; dead: boolean }[]);

vi.mock('@/workers/cae-solver?worker', () => ({
	default: class {
		public onmessage = null;
		public onerror = null;
		public sent: unknown[] = [];
		public dead = false;
		constructor() {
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

function model(src: string) {
	const p = parseCaeMfm(src);
	if (p == null) throw new Error(src);
	return p.model;
}

describe('自動の細分化', () => {
	test('途中の結果を回ごとに渡し、最後の結果に記録が残る', () => {
		const seen: CaeProgress[] = [];
		const r = runCae({ analysis: 'static', model: model('l-bracket'), refine: true }, p => seen.push(p));
		if (!r.ok || r.analysis !== 'static') throw new Error('static');
		const a = r.adapt!;
		expect(a.rounds.length).toBeGreaterThan(1);
		expect(a.stop).not.toBeNull();
		expect(a.rounds.at(-1)!.nodes).toBe(r.mesh.xy.length / 2);
		expect(a.rounds.at(-1)!.nodes).toBeLessThanOrEqual(CAE_MAX_NODES.static);
		expect(a.rounds.at(-1)!.peak).toBe(r.field.maxMises);
		// 誤差の目安は回ごとに減る
		for (let i = 1; i < a.rounds.length; i++) expect(a.rounds[i].eta).toBeLessThan(a.rounds[i - 1].eta);
		// L 字の入り隅（頂点 3）
		expect(a.sharp).toEqual([3]);
		const partials = seen.flatMap(p => (p.partial == null ? [] : [p.partial]));
		expect(partials.map(p => p.adapt!.rounds.length)).toEqual(a.rounds.map((_, i) => i + 1));
		expect(partials.every(p => p.adapt!.stop == null)).toBe(true);
		for (let i = 1; i < seen.length; i++) expect(seen[i].p).toBeGreaterThanOrEqual(seen[i - 1].p);
	}, 60_000);

	test('細分化しない静解析は、細分化の 0 回目と同じで、誤差の目安が付く', () => {
		const m = model('cantilever');
		const r = runCae({ analysis: 'static', model: m });
		if (!r.ok || r.analysis !== 'static') throw new Error('static');
		expect(r.adapt).toBeUndefined();
		expect(r.error.element).toHaveLength(r.mesh.tri.length / 6);
		expect(r.error.eta).toBeGreaterThan(0);
		let first: CaeStaticResult | null = null;
		runCae({ analysis: 'static', model: { ...m, meshSize: 4 }, refine: true }, p => { first ??= p.partial ?? null; });
		const plain = runCae({ analysis: 'static', model: { ...m, meshSize: 4 } });
		if (!plain.ok || plain.analysis !== 'static') throw new Error('static');
		expect(first!.field.maxMises).toBe(plain.field.maxMises);
		expect(first!.error.eta).toBe(plain.error.eta);
	}, 60_000);

	test('熱伝導の温度を使っているとき・解けない形は断る', () => {
		const m = model('plate-hole');
		expect(runCae({ analysis: 'static', model: m, refine: true, temp: { dT: [], fingerprint: '' } })).toEqual({ ok: false, code: 'refineTemp' });
		expect(runCae({ analysis: 'static', model: { ...m, supports: [] }, refine: true })).toEqual({ ok: false, code: 'noSupport' });
		expect(runCae({ analysis: 'static', model: { ...m, meshSize: 0.5 }, refine: true })).toEqual({ ok: false, code: 'tooMany' });
	});
});

describe('座屈', () => {
	test('柱のひな形の倍率は、オイラーの荷重（せん断の補正あり）と合う', () => {
		// 片持ちの柱 l = 200、h = 10、t = 1、E = 200 GPa: Pe = π²EI/(4l²)
		const pe = Math.PI ** 2 * 200000 * (10 ** 3 / 12) / (4 * 200 ** 2);
		const ga = 200000 / 2.6 * 10 * 5 / 6;
		const p = pe / (1 + pe / ga);
		const r = runCae({ analysis: 'buckling', model: model('column mode=buckling') });
		if (!r.ok || r.analysis !== 'buckling') throw new Error('buckling');
		expect(Math.abs(r.buckling.modes[0].factor * 500 / p - 1)).toBeLessThan(0.003);
		expect(r.buckling.modes.every(m => m.converged)).toBe(true);
	});

	test('圧力・回転があるモデルは入口で断る。重力は使える', () => {
		const m = model('column');
		const pressed = setPressure(m, { kind: 'edge', i: 1 }, 1);
		expect(analysisProblem(pressed, 'buckling')).toBe('bucklingFollower');
		expect(runCae({ analysis: 'buckling', model: pressed })).toEqual({ ok: false, code: 'bucklingFollower' });
		expect(runCae({ analysis: 'buckling', model: setBody(m, { omega: 10 }) })).toEqual({ ok: false, code: 'bucklingFollower' });
		expect(analysisProblem(setBody(m, { ay: -9.8 }), 'buckling')).toBeNull();
	});
});

describe('順番待ち', () => {
	const req: CaeRequest = { analysis: 'static', model: model('cantilever') };
	const done: CaeResult = { ok: false, code: 'noLoad' };

	beforeEach(() => {
		workers.length = 0;
		vi.stubGlobal('Worker', class {});
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	test('同時に走るのは 1 つで、終わると次が始まる', async () => {
		const waits: boolean[] = [];
		const a = startCae(req);
		const b = startCae(req, p => waits.push(p.waiting === true));
		const c = startCae(req);
		expect(workers).toHaveLength(1);
		expect(waits).toEqual([true]);
		// 待っている間に止めたものは始まらない
		c.cancel();
		await expect(c.promise).resolves.toEqual({ ok: false, code: 'cancelled' });
		workers[0].onmessage!({ data: { type: 'done', result: done } });
		await expect(a.promise).resolves.toEqual(done);
		expect(workers[0].dead).toBe(true);
		expect(workers).toHaveLength(2);
		expect(waits).toEqual([true, false]);
		// 時間の上限は、始まってから数える
		vi.advanceTimersByTime(119_000);
		expect(workers[1].dead).toBe(false);
		vi.advanceTimersByTime(1_000);
		await expect(b.promise).resolves.toEqual({ ok: false, code: 'timeout' });
		// 列が空になったあとも、また始められる
		const d = startCae(req);
		expect(workers).toHaveLength(3);
		workers[2].onerror!();
		await expect(d.promise).resolves.toEqual({ ok: false, code: 'failed' });
	});

	test('細分化の途中の結果は、時間切れ・中止でも残る', async () => {
		const partial = { ok: true, analysis: 'static', adapt: { rounds: [{ nodes: 1, eta: 0.1, peak: 1 }], stop: null, sharp: [], singular: null } } as unknown as CaeStaticResult;
		for (const how of ['timeout', 'cancelled', 'failed'] as const) {
			const j = startCae({ ...req, refine: true });
			const w = workers.at(-1)!;
			w.onmessage!({ data: { type: 'progress', progress: { p: 0.1, partial } } });
			w.onmessage!({ data: { type: 'progress', progress: { p: 0.2 } } });
			if (how === 'timeout') vi.advanceTimersByTime(120_000);
			else if (how === 'cancelled') j.cancel();
			else w.onerror!();
			const r = await j.promise;
			expect(r).toEqual({ ...partial, adapt: { ...partial.adapt, stop: how } });
		}
		// 途中の結果が無ければ、理由だけ
		const j = startCae({ ...req, refine: true });
		j.cancel();
		await expect(j.promise).resolves.toEqual({ ok: false, code: 'cancelled' });
	});
});
