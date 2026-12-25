/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[ode …]（常微分方程式）の試験

import { describe, expect, test } from 'vitest';
import { MFM_TAGS } from '@@/js/const.js';
import { MECH_MFM_LIMITS } from '@@/js/mfm-extra.js';
import { MFM_CATALOG, builderForm, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { ODE_MAX_LENGTH, ODE_SAMPLES, OdeError, parseOde, solveOde as solveOdeTimed } from '@/utility/mech-ode.js';
import type { OdeInput, OdeOptions } from '@/utility/mech-ode.js';

// 時計を止めて解く。端末が混んでいるときに、画面用の時間の上限（100 ms）に先に当たって結果が変わらないように。上限の試験は now を渡す
const solveOde = (input: OdeInput, opts: OdeOptions = {}) => solveOdeTimed(input, { now: () => 0, ...opts });

function errCode(src: string): string {
	try {
		parseOde(src);
	} catch (err) {
		if (err instanceof OdeError) return err.code;
		throw err;
	}
	return 'ok';
}

/** 描いた点のうち時刻 t にいちばん近いものの値 */
function at(res: ReturnType<typeof solveOde>, k: number, t: number): number {
	let best = 0;
	for (let i = 1; i < res.t.length; i++) {
		if (Math.abs(res.t[i] - t) < Math.abs(res.t[best] - t)) best = i;
	}
	return res.y[k][best];
}

describe('$[ode] の読み方', () => {
	test('式と引数を読む', () => {
		const p = parseOde('x\'=v; v\'=-x-0.2*v x0=1 v0=0 t=0,20');
		expect(p.names).toEqual(['x', 'v']);
		expect(p.y0).toEqual([1, 0]);
		expect([p.t0, p.t1]).toEqual([0, 20]);
		expect(p.rtol).toBe(1e-6);
	});

	test('空白・改行・’ を受け入れる', () => {
		const p = parseOde('x’ = v\nv′ = -x  x0=2 rtol=1e-8 atol=1e-12');
		expect(p.names).toEqual(['x', 'v']);
		expect(p.y0).toEqual([2, 0]);
		expect(p.rtol).toBe(1e-8);
		expect(p.atol).toBe(1e-12);
		expect([p.t0, p.t1]).toEqual([0, 10]);
	});

	test('引数を改行で区切ってもよい', () => {
		const p = parseOde('x\'=v\nv\'=-x\nx0=1\nt=0,20');
		expect(p.names).toEqual(['x', 'v']);
		expect(p.y0).toEqual([1, 0]);
		expect([p.t0, p.t1]).toEqual([0, 20]);
		const q = parseOde('x\'=v\nv\'=-x\nx0=1 t=0,20');
		expect(q.exprs).toEqual(['v', '-x']);
		expect([q.t0, q.t1]).toEqual([0, 20]);
	});

	test('MFM の斜体になった * を掛け算に戻す', () => {
		const p = parseOde('y\'=-2<i>y</i>t y0=1');
		expect(p.exprs[0]).toBe('-2*y*t');
	});

	test('t・定数・関数の名前は状態に使えない', () => {
		for (const n of ['t', 'pi', 'e', 'sin', 'max', 'atan2', 'EXP']) {
			expect(errCode(`${n}'=1`)).toBe('reserved');
		}
	});

	test('読めない入力ははねる', () => {
		expect(errCode('')).toBe('syntax');
		expect(errCode('x=1')).toBe('noEquation');
		expect(errCode('x\'=1; x\'=2')).toBe('duplicate');
		expect(errCode('x\'=y')).toBe('expr');
		expect(errCode('x\'=')).toBe('expr');
		expect(errCode('x\'=1 foo=2')).toBe('option');
		expect(errCode('x\'=1 y0=2')).toBe('option');
		expect(errCode('x\'=1 x0=1 x0=2')).toBe('option');
		expect(errCode('x\'=1 x0=abc')).toBe('option');
		expect(errCode('x\'=1 t=5,1')).toBe('range');
		expect(errCode('x\'=1 t=0')).toBe('option');
		expect(errCode('x\'=1 rtol=0')).toBe('range');
		expect(errCode('a\'=1;b\'=1;c\'=1;d\'=1;f\'=1')).toBe('tooMany');
		expect(errCode(`x'=${'1+'.repeat(160)}1`)).toBe('tooLong');
		expect(errCode(`x'=1 ${'x0=1 '.repeat(ODE_MAX_LENGTH / 5)}`)).toBe('tooLong');
	});
});

describe('$[ode] の解き方', () => {
	test('減衰振動は解析解に合う', () => {
		const res = solveOde(parseOde('x\'=v; v\'=-x-0.2*v x0=1 v0=0 t=0,20'));
		expect(res.stop).toBeNull();
		expect(res.tEnd).toBe(20);
		expect(res.t.length).toBe(ODE_SAMPLES);
		const wd = Math.sqrt(1 - 0.01);
		const exact = (t: number) => Math.exp(-0.1 * t) * (Math.cos(wd * t) + 0.1 / wd * Math.sin(wd * t));
		let worst = 0;
		for (let i = 0; i < res.t.length; i++) worst = Math.max(worst, Math.abs(res.y[0][i] - exact(res.t[i])));
		// 描く点は Hermite の補間なので、刻みの中では 1e-4 ほどの誤差が残る
		expect(worst).toBeLessThan(1e-4);
	});

	test('ロジスティック方程式', () => {
		const res = solveOde(parseOde('y\'=y*(1-y) y0=0.1 t=0,10 rtol=1e-9'));
		expect(res.stop).toBeNull();
		expect(at(res, 0, 10)).toBeCloseTo(1 / (1 + 9 * Math.exp(-10)), 8);
		expect(at(res, 0, 0)).toBe(0.1);
	});

	test('段数の上限で止め、そこまでを返す', () => {
		const res = solveOde(parseOde('x\'=v; v\'=-x x0=1 t=0,1000'), { maxSteps: 50 });
		expect(res.stop).toBe('steps');
		expect(res.steps).toBe(50);
		expect(res.tEnd).toBeGreaterThan(0);
		expect(res.tEnd).toBeLessThan(1000);
		expect(res.t[res.t.length - 1]).toBe(res.tEnd);
	});

	test('時間の上限で止める', () => {
		let clock = 0;
		const res = solveOde(parseOde('x\'=v; v\'=-x x0=1 t=0,1000'), { now: () => (clock += 40), timeLimitMs: 200 });
		expect(res.stop).toBe('time');
		expect(res.tEnd).toBeLessThan(1000);
	});

	test('硬い方程式は止めて理由を返す', () => {
		// 刻みが安定の限界（h·λ ≈ 3.3）に張り付くと硬いと分かる。許容誤差が小さいと限界の手前に留まり、段数で止まる
		const tight = solveOde(parseOde('y\'=-1e5*(y-cos(t)) t=0,10'));
		expect(['stiff', 'steps']).toContain(tight.stop);
		const res = solveOde(parseOde('y\'=-1000*(y-cos(t)) t=0,10 rtol=1e-3 atol=1e-6'));
		expect(res.stop).toBe('stiff');
		expect(res.tEnd).toBeLessThan(10);
		// 止めたところまでの値は解に沿っている（y ≈ cos t）
		expect(Math.abs(at(res, 0, res.tEnd) - Math.cos(res.tEnd))).toBeLessThan(1e-2);
	});

	test('発散・定義域の外は止める', () => {
		const blow = solveOde(parseOde('y\'=y^2 y0=1 t=0,2'));
		expect(['diverged', 'hmin']).toContain(blow.stop);
		// 解は t = 1 で無限大になる
		expect(Math.abs(blow.tEnd - 1)).toBeLessThan(1e-3);
		const nan = solveOde(parseOde('y\'=sqrt(-1-y) y0=0'));
		expect(nan.stop).toBe('diverged');
		expect(nan.y[0].every(v => Number.isFinite(v))).toBe(true);
	});

	test('描く点はすべて有限', () => {
		const res = solveOde(parseOde('x\'=y; y\'=z; z\'=-x-y-z; w\'=sin(t) x0=1'));
		expect(res.stop).toBeNull();
		for (const row of res.y) expect(row.every(v => Number.isFinite(v))).toBe(true);
	});
});

describe('$[ode] の登録', () => {
	test('MFM_TAGS・上限・工房の一覧にあり、サンプルは硬くない', () => {
		expect(MFM_TAGS).toContain('ode');
		expect(MECH_MFM_LIMITS.ode).toBe(4);
		const e = MFM_CATALOG.find(x => x.name === 'ode')!;
		expect(e.field).toBe('common');
		expect(builderForm(e)).toBeNull();
		const res = solveOde(parseOde(exampleBody(e)!));
		expect(res.stop).toBeNull();
	});
});
