/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[inertia] の計算の芯（inertia.ts）の試験（Mech-Misskey 2026.12.0-mech.7）

import { describe, expect, test } from 'vitest';
import { InertiaError, inertiaCurve, loadAccel, matchedRatio, optimalRatio, parseInertia, solveInertia, INERTIA_PLOT_POINTS } from '@/utility/inertia.js';

function code(src: string): string | null {
	try {
		parseInertia(src);
		return null;
	} catch (err) {
		return err instanceof InertiaError ? `${err.code}${err.detail !== '' ? ` ${err.detail}` : ''}` : 'other';
	}
}

describe('読む', () => {
	test('例の 2 つ', () => {
		expect(parseInertia('Jm=1e-4 JL=0.01 N=5')).toEqual({ Jm: 1e-4, JL: 0.01, N: 5, eff: 1, Tm: null, TL: 0 });
		expect(parseInertia('Jm=2e-5 JL=4e-3 N=10 eff=0.9 Tm=0.5 TL=0.2')).toEqual({ Jm: 2e-5, JL: 4e-3, N: 10, eff: 0.9, Tm: 0.5, TL: 0.2 });
	});

	test('必ず書く引数が無い', () => {
		expect(code('JL=0.01 N=5')).toBe('missing Jm');
		expect(code('Jm=1e-4 N=5')).toBe('missing JL');
		expect(code('Jm=1e-4 JL=0.01')).toBe('missing N');
		expect(code('')).toBe('missing Jm');
	});

	test('負・0 は 0 より大きくの理由', () => {
		expect(code('Jm=0 JL=0.01 N=5')).toBe('positive Jm');
		expect(code('Jm=1e-4 JL=-1 N=5')).toBe('positive JL');
		expect(code('Jm=1e-4 JL=0.01 N=0')).toBe('positive N');
		expect(code('Jm=1e-4 JL=0.01 N=5 eff=0')).toBe('positive eff');
		expect(code('Jm=1e-4 JL=0.01 N=5 Tm=-0.1')).toBe('positive Tm');
	});

	test('範囲の外', () => {
		expect(code('Jm=1e-4 JL=0.01 N=5 eff=1.1')).toBe('range eff');
		expect(code('Jm=1e-4 JL=0.01 N=5 Tm=1 TL=-1')).toBe('range TL');
		expect(code('Jm=1e-20 JL=0.01 N=5')).toBe('range Jm');
		expect(code('Jm=1e-4 JL=0.01 N=1e7')).toBe('range N');
	});

	test('NaN・Infinity・知らない名前・形の崩れ', () => {
		expect(code('Jm=NaN JL=0.01 N=5')).toBe('option Jm');
		expect(code('Jm=1e-4 JL=Infinity N=5')).toBe('option JL');
		expect(code('Jm=1e-4 JL=0.01 N=abc')).toBe('option N');
		expect(code('Jm=1e-4 JL=0.01 N=5 x=1')).toBe('option x');
		expect(code('Jm=1e-4 JL=0.01 N=5 N=6')).toBe('syntax');
		expect(code('Jm=1e-4 JL=0.01 N=5 hello')).toBe('syntax');
		expect(code('x'.repeat(401))).toBe('tooLong');
	});

	test('TL だけで Tm が無い', () => {
		expect(code('Jm=1e-4 JL=0.01 N=5 TL=0.1')).toBe('tlNeedsTm');
	});
});

describe('換算と慣性比', () => {
	test('N = N* で JL/N² = Jm（慣性比 1）', () => {
		const Jm = 1e-4; const JL = 0.01;
		const nStar = matchedRatio(Jm, JL);
		expect(nStar).toBeCloseTo(10, 12);
		const r = solveInertia({ Jm, JL, N: nStar, eff: 1, Tm: null, TL: 0 });
		expect(r.reflected).toBeCloseTo(Jm, 15);
		expect(r.ratio).toBeCloseTo(1, 12);
		expect(r.jeq).toBeCloseTo(2 * Jm, 15);
	});

	test('例 1 の値', () => {
		const r = solveInertia(parseInertia('Jm=1e-4 JL=0.01 N=5'));
		expect(r.reflected).toBeCloseTo(4e-4, 15);
		expect(r.ratio).toBeCloseTo(4, 12);
		expect(r.nStar).toBeCloseTo(10, 12);
		expect(r.accel).toBeNull();
	});

	test('eff = 1 なら加速のときの換算も JL/N²、eff < 1 なら JL/(ηN²)。慣性比には η を入れない', () => {
		const r1 = solveInertia({ Jm: 1e-4, JL: 0.01, N: 5, eff: 1, Tm: null, TL: 0 });
		expect(r1.reflectedAcc).toBe(r1.reflected);
		const r9 = solveInertia({ Jm: 1e-4, JL: 0.01, N: 5, eff: 0.8, Tm: null, TL: 0 });
		expect(r9.reflected).toBeCloseTo(4e-4, 15);
		expect(r9.reflectedAcc).toBeCloseTo(4e-4 / 0.8, 15);
		expect(r9.jeq).toBeCloseTo(1e-4 + 5e-4, 15);
		expect(r9.ratio).toBeCloseTo(4, 12);
	});
});

describe('角加速度と最適な減速比', () => {
	test('TL = 0・η = 1 では N* で αL が最大（近くと比べる）', () => {
		const p = { Jm: 1e-4, JL: 0.01, eff: 1, Tm: 0.2, TL: 0 };
		const nStar = matchedRatio(p.Jm, p.JL);
		expect(optimalRatio(p)).toBeCloseTo(nStar, 12);
		const a0 = loadAccel(p, nStar);
		for (const f of [0.9, 0.99, 0.999, 1.001, 1.01, 1.1]) expect(loadAccel(p, nStar * f)).toBeLessThan(a0);
		// N* での値は Tm / (2 √(JL Jm))
		expect(a0).toBeCloseTo(p.Tm / (2 * Math.sqrt(p.JL * p.Jm)), 10);
	});

	test('運動方程式との一致（モーター軸で見た形と負荷側の形）', () => {
		const p = { Jm: 2e-5, JL: 4e-3, eff: 0.9, Tm: 0.5, TL: 0.2 };
		const N = 10;
		const aL = loadAccel(p, N);
		// (Jm + JL/(ηN²)) αm = Tm − TL/(ηN)、αm = N αL
		const am = (p.Tm - p.TL / (p.eff * N)) / (p.Jm + p.JL / (p.eff * N * N));
		expect(N * aL).toBeCloseTo(am, 10);
	});

	test('TL > 0 の最適な N は 2 次方程式の解で、数値で探した最大と一致し、N* と違う', () => {
		const p = { Jm: 2e-5, JL: 4e-3, eff: 0.9, Tm: 0.5, TL: 0.2 };
		const nOpt = optimalRatio(p);
		// η Jm Tm N² − 2 Jm TL N − JL Tm = 0
		const resid = p.eff * p.Jm * p.Tm * nOpt * nOpt - 2 * p.Jm * p.TL * nOpt - p.JL * p.Tm;
		expect(Math.abs(resid)).toBeLessThan(1e-12);
		// 対数で細かく刻んで最大を探す
		let best = 0; let bestN = 0;
		for (let i = 0; i <= 200000; i++) {
			const n = 10 ** (-1 + 4 * i / 200000);
			const a = loadAccel(p, n);
			if (a > best) { best = a; bestN = n; }
		}
		expect(bestN / nOpt).toBeCloseTo(1, 3);
		expect(loadAccel(p, nOpt)).toBeGreaterThanOrEqual(best - 1e-9);
		expect(Math.abs(nOpt - matchedRatio(p.Jm, p.JL))).toBeGreaterThan(1);
	});

	test('η < 1・TL = 0 なら N_opt = √(JL/(ηJm))', () => {
		const p = { Jm: 1e-4, JL: 0.01, eff: 0.81, Tm: 1, TL: 0 };
		expect(optimalRatio(p)).toBeCloseTo(10 / 0.9, 10);
	});

	test('solveInertia の加速の項', () => {
		const r = solveInertia(parseInertia('Jm=2e-5 JL=4e-3 N=10 eff=0.9 Tm=0.5 TL=0.2'));
		expect(r.accel).not.toBeNull();
		const a = r.accel!;
		expect(a.accelerates).toBe(true);
		expect(a.alphaL).toBeCloseTo((0.9 * 10 * 0.5 - 0.2) / (4e-3 + 0.9 * 100 * 2e-5), 10);
		expect(a.alphaM).toBeCloseTo(10 * a.alphaL, 10);
		expect(a.tlReflected).toBeCloseTo(0.2 / 9, 12);
		expect(a.alphaOpt).toBeGreaterThanOrEqual(a.alphaL);
	});

	test('ηNTm ≤ TL では加速しない', () => {
		const r = solveInertia(parseInertia('Jm=1e-4 JL=0.01 N=2 eff=0.5 Tm=0.1 TL=0.15'));
		expect(r.accel!.accelerates).toBe(false);
		expect(r.accel!.alphaL).toBeLessThan(0);
		// ちょうど等しいときも加速しない
		const r3 = solveInertia({ Jm: 1e-4, JL: 0.01, N: 4, eff: 0.5, Tm: 0.1, TL: 0.2 });
		expect(r3.accel!.alphaL).toBe(0);
		expect(r3.accel!.accelerates).toBe(false);
		// それでも N_opt では加速する
		expect(r3.accel!.alphaOpt).toBeGreaterThan(0);
	});
});

describe('図の曲線', () => {
	test('Tm が無ければ慣性比（log10）で、N* のまわり 1 桁ずつ以上', () => {
		const inp = parseInertia('Jm=1e-4 JL=0.01 N=5');
		const r = solveInertia(inp);
		const c = inertiaCurve(inp, r);
		expect(c.kind).toBe('ratio');
		expect(c.points.length).toBe(INERTIA_PLOT_POINTS + 1);
		expect(c.xRange[0]).toBeLessThanOrEqual(0 + 1e-12);
		expect(c.xRange[1]).toBeGreaterThanOrEqual(2 - 1e-12);
		// 傾き −2 の直線
		const [p0, p1] = [c.points[0], c.points[c.points.length - 1]];
		expect((p1[1] - p0[1]) / (p1[0] - p0[0])).toBeCloseTo(-2, 10);
	});

	test('Tm があれば αL で、どの点も有限', () => {
		const inp = parseInertia('Jm=2e-5 JL=4e-3 N=10 eff=0.9 Tm=0.5 TL=0.2');
		const c = inertiaCurve(inp, solveInertia(inp));
		expect(c.kind).toBe('accel');
		expect(c.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
	});

	test('端の値でもあふれない・範囲は 8 桁まで', () => {
		for (const src of [
			'Jm=1e-12 JL=1e9 N=1e-3 eff=0.01 Tm=1e-9 TL=1e9',
			'Jm=1e6 JL=1e-12 N=1e6 eff=1 Tm=1e9 TL=0',
			'Jm=1e-12 JL=1e9 N=1e6',
		]) {
			const inp = parseInertia(src);
			const r = solveInertia(inp);
			for (const v of [r.reflected, r.reflectedAcc, r.jeq, r.ratio, r.nStar]) expect(Number.isFinite(v)).toBe(true);
			if (r.accel != null) {
				for (const v of [r.accel.alphaL, r.accel.alphaM, r.accel.nOpt, r.accel.alphaOpt, r.accel.tlReflected]) expect(Number.isFinite(v)).toBe(true);
			}
			const c = inertiaCurve(inp, r);
			expect(c.xRange[1] - c.xRange[0]).toBeLessThanOrEqual(8 + 1e-9);
			expect(c.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
		}
	});
});
